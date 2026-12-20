import * as CANNON from 'cannon-es';
import { BOOST, CAR } from '../config/constants';
import type { AIRole, CarInput, CarState, Team } from '../types/game';
import type { ArenaWorld } from './ArenaWorld';

export interface CarSpawnConfig {
  id: string;
  label: string;
  team: Team;
  isHuman: boolean;
  x: number;
  z: number;
  yaw: number;
}

export class CarEntity {
  readonly id: string;
  readonly label: string;
  readonly team: Team;
  readonly isHuman: boolean;
  readonly body: CANNON.Body;

  boost: number = BOOST.initial;
  role: AIRole = 'SUPPORT';
  yaw = 0;
  private lastSteer = 0;

  private airTime = 0;
  private groundedGraceTimer = 0;
  private jumpBufferTimer = 0;
  private canFlip = false;
  private isFlipping = false;
  private flipTimer = 0;
  private isBoosting = false;
  private isGrounded = true;

  constructor(arena: ArenaWorld, config: CarSpawnConfig) {
    this.id = config.id;
    this.label = config.label;
    this.team = config.team;
    this.isHuman = config.isHuman;

    this.body = new CANNON.Body({
      mass: CAR.mass,
      material: arena.carMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(CAR.width / 2, CAR.height / 2, CAR.length / 2)),
      position: new CANNON.Vec3(config.x, CAR.height / 2, config.z),
      linearDamping: 0.08,
      angularDamping: 0.9,
      angularFactor: new CANNON.Vec3(0, 1, 0),
    });

    arena.world.addBody(this.body);
    this.reset(config.x, config.z, config.yaw, BOOST.initial);
  }

  reset(x: number, z: number, yaw: number, boostAmount: number = BOOST.initial): void {
    this.yaw = yaw;
    this.boost = Math.max(0, Math.min(BOOST.max, boostAmount));
    this.body.position.set(x, CAR.height / 2, z);
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.quaternion.setFromEuler(0, yaw, 0);
    this.airTime = 0;
    this.groundedGraceTimer = CAR.coyoteTimeSec;
    this.jumpBufferTimer = 0;
    this.canFlip = false;
    this.isFlipping = false;
    this.flipTimer = 0;
    this.isBoosting = false;
    this.isGrounded = true;
    this.lastSteer = 0;
  }

  private computeGrounded(): boolean {
    return this.body.position.y <= CAR.height / 2 + 0.14 && Math.abs(this.body.velocity.y) < 1.8;
  }

  update(input: CarInput, dt: number, canMove: boolean): void {
    this.body.angularFactor.set(0, 1, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.quaternion.setFromEuler(0, this.yaw, 0);

    this.isGrounded = this.computeGrounded();

    if (this.isGrounded) {
      this.airTime = 0;
      this.groundedGraceTimer = CAR.coyoteTimeSec;
      this.canFlip = false;
      if (this.isFlipping && this.flipTimer > 0.15) {
        this.isFlipping = false;
        this.flipTimer = 0;
      }
    } else {
      this.airTime += dt;
      this.groundedGraceTimer = Math.max(0, this.groundedGraceTimer - dt);
      if (this.airTime > CAR.flipWindowSec) {
        this.canFlip = false;
      }
    }

    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }

    if (this.isFlipping) {
      this.flipTimer += dt;
      if (this.flipTimer >= CAR.flipDurationSec) {
        this.isFlipping = false;
        this.flipTimer = 0;
      }
    }

    if (!canMove) {
      this.isBoosting = false;
      this.lastSteer = 0;
      this.jumpBufferTimer = 0;
      this.body.velocity.x *= 0.85;
      this.body.velocity.z *= 0.85;
      return;
    }

    const throttle = Math.max(-1, Math.min(1, input.throttle));
    const steer = Math.max(-1, Math.min(1, input.steer));
    const driftHeld = Boolean(input.driftHeld);
    this.lastSteer = steer;

    // Boosting
    this.isBoosting = input.boostHeld && this.boost > 0;
    if (this.isBoosting) {
      this.boost = Math.max(0, this.boost - BOOST.consumptionPerSec * dt);
    }

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const leftX = Math.cos(this.yaw);
    const leftZ = -Math.sin(this.yaw);

    const v = this.body.velocity;
    let forwardSpeed = v.x * fwdX + v.z * fwdZ;
    let lateralSpeed = v.x * leftX + v.z * leftZ;

    // Turning (responsive at low speed + tighter powerslide when holding drift)
    const speedRatio = Math.min(1, Math.abs(forwardSpeed) / 10);
    const baseTurnRate = CAR.minTurnRate + (CAR.maxTurnRate - CAR.minTurnRate) * speedRatio;
    const turnRate =
      this.isGrounded && driftHeld ? baseTurnRate * CAR.driftTurnMultiplier : baseTurnRate;
    const steerSign = forwardSpeed < -1.0 ? -1 : 1;
    if (Math.abs(steer) > 0.01) {
      const airScale = this.isGrounded ? 1 : 0.72;
      this.yaw += steer * steerSign * turnRate * airScale * dt;
      this.body.quaternion.setFromEuler(0, this.yaw, 0);
    }

    // Recompute basis after yaw update
    const nfX = Math.sin(this.yaw);
    const nfZ = Math.cos(this.yaw);
    const nlX = Math.cos(this.yaw);
    const nlZ = -Math.sin(this.yaw);

    if (this.isGrounded) {
      if (this.isBoosting) {
        forwardSpeed += CAR.boostAcceleration * dt;
        forwardSpeed = Math.min(forwardSpeed, CAR.boostMaxSpeed);
      } else if (throttle > 0.05 && forwardSpeed < -0.8) {
        // Sharp braking when reversing direction
        forwardSpeed = Math.min(0, forwardSpeed + CAR.brakeDeceleration * dt);
      } else if (throttle < -0.05 && forwardSpeed > 0.8) {
        forwardSpeed = Math.max(0, forwardSpeed - CAR.brakeDeceleration * dt);
      } else if (throttle > 0.01) {
        forwardSpeed += CAR.acceleration * throttle * dt;
        forwardSpeed = Math.min(forwardSpeed, CAR.maxSpeed);
      } else if (throttle < -0.01) {
        forwardSpeed += CAR.reverseAcceleration * throttle * dt;
        forwardSpeed = Math.max(forwardSpeed, -CAR.reverseMaxSpeed);
      } else {
        // Gentle rolling friction when coasting so the car glides smoothly
        forwardSpeed *= Math.max(0, 1 - 1.0 * dt);
      }

      // Strong lateral grip normally; controlled slide while drifting
      const grip = driftHeld ? CAR.driftLateralGrip : CAR.normalLateralGrip;
      lateralSpeed *= Math.max(0, 1 - grip * dt);
    } else {
      // Airborne boost provides forward thrust and partial gravity lift
      if (this.isBoosting) {
        forwardSpeed += CAR.airBoostForwardAccel * dt;
        forwardSpeed = Math.min(forwardSpeed, CAR.boostMaxSpeed);
        v.y += CAR.airBoostVerticalAccel * dt;
      }
      lateralSpeed *= Math.max(0, 1 - 1.2 * dt);
    }

    v.x = nfX * forwardSpeed + nlX * lateralSpeed;
    v.z = nfZ * forwardSpeed + nlZ * lateralSpeed;

    const executeJump = () => {
      v.y = CAR.jumpSpeed;
      this.isGrounded = false;
      this.groundedGraceTimer = 0;
      this.jumpBufferTimer = 0;
      this.airTime = 0;
      this.canFlip = true;
    };

    // Execute buffered jump automatically on touchdown
    if (this.isGrounded && this.jumpBufferTimer > 0) {
      executeJump();
      return;
    }

    // Jump (with coyote time) & Flip (dodge)
    if (input.jumpPressed) {
      if (this.isGrounded || (!this.canFlip && this.groundedGraceTimer > 0)) {
        executeJump();
      } else if (this.canFlip && this.airTime <= CAR.flipWindowSec) {
        this.canFlip = false;
        this.isFlipping = true;
        this.flipTimer = 0;

        // Flip direction: forward by default, or angled with steer input
        const hasDir = Math.abs(throttle) > 0.1 || Math.abs(steer) > 0.1;
        let dirX = nfX;
        let dirZ = nfZ;
        if (hasDir) {
          const localFwd = Math.abs(throttle) > 0.1 ? throttle : 0.7;
          const localLeft = steer * 0.85;
          dirX = nfX * localFwd + nlX * localLeft;
          dirZ = nfZ * localFwd + nlZ * localLeft;
          const len = Math.hypot(dirX, dirZ) || 1;
          dirX /= len;
          dirZ /= len;
        }
        v.x += dirX * CAR.flipImpulse;
        v.z += dirZ * CAR.flipImpulse;
        v.y = Math.max(v.y, 2.0);
      } else {
        // Buffer jump pressed slightly before landing
        this.jumpBufferTimer = CAR.jumpBufferSec;
      }
    }
  }

  getState(): CarState {
    const p = this.body.position;
    const v = this.body.velocity;
    return {
      id: this.id,
      label: this.label,
      team: this.team,
      isHuman: this.isHuman,
      position: { x: p.x, y: p.y, z: p.z },
      velocity: { x: v.x, y: v.y, z: v.z },
      yaw: this.yaw,
      steerAngle: this.lastSteer,
      boost: this.boost,
      isGrounded: this.isGrounded,
      canFlip: this.canFlip,
      isFlipping: this.isFlipping,
      flipProgress: this.isFlipping
        ? Math.min(1, this.flipTimer / CAR.flipDurationSec)
        : 0,
      isBoosting: this.isBoosting,
      role: this.role,
    };
  }
}

export function registerCarBallImpulses(
  arena: ArenaWorld,
  cars: CarEntity[],
  onCarTouchBall?: (car: CarEntity, intensity: number) => void,
): void {
  const byBodyId = new Map<number, CarEntity>();
  const lastTouchMs = new Map<string, number>();

  for (const car of cars) {
    byBodyId.set(car.body.id, car);
  }

  arena.ballBody.addEventListener('collide', (event: { body: CANNON.Body }) => {
    const car = byBodyId.get(event.body.id);
    if (!car) return;

    const now = performance.now();
    const prev = lastTouchMs.get(car.id) ?? -Infinity;
    if (now - prev < CAR.ballTouchCooldownSec * 1000) {
      return;
    }
    lastTouchMs.set(car.id, now);

    const bp = arena.ballBody.position;
    const cp = car.body.position;
    const carSpeed = car.body.velocity.length();
    const isFlipping = car.getState().isFlipping;
    const isSoftTouch = carSpeed < 6 && !isFlipping;

    let dx = bp.x - cp.x;
    let dy = bp.y - cp.y;
    let dz = bp.z - cp.z;
    const dist = Math.hypot(dx, dy, dz) || 1;
    dx /= dist;
    dy = dy / dist + (isSoftTouch ? 0.04 : CAR.ballHitUpBias);
    dz /= dist;
    const norm = Math.hypot(dx, dy, dz) || 1;
    dx /= norm;
    dy /= norm;
    dz /= norm;

    if (isSoftTouch) {
      // Soft dribbling touch: no forced 12 m/s clear, preserves existing ball momentum
      const touchSpeed = carSpeed * 0.85 + 0.8;
      arena.ballBody.velocity.set(
        arena.ballBody.velocity.x * 0.7 + dx * touchSpeed,
        Math.max(arena.ballBody.velocity.y * 0.7, 0) + dy * touchSpeed,
        arena.ballBody.velocity.z * 0.7 + dz * touchSpeed,
      );
      onCarTouchBall?.(car, Math.min(0.45, touchSpeed / 18));
      return;
    }

    const flipMult = isFlipping ? CAR.ballHitFlipMultiplier : 1;
    const shotSpeed = Math.min(44, (carSpeed * 1.15 + 3.5) * flipMult);

    arena.ballBody.velocity.set(
      arena.ballBody.velocity.x * 0.4 + dx * shotSpeed,
      Math.max(arena.ballBody.velocity.y * 0.4, 0) + dy * shotSpeed,
      arena.ballBody.velocity.z * 0.4 + dz * shotSpeed,
    );

    const intensity = Math.min(1, shotSpeed / 40);
    onCarTouchBall?.(car, intensity);
  });
}
