import * as CANNON from 'cannon-es';
import {
  ARENA,
  BALL,
  FIXED_DT,
  MAX_FRAME_DT,
  MAX_SUBSTEPS,
} from '../config/constants';
import type { BallState, Team, Vec3 } from '../types/game';

export function detectGoal(ballPos: Vec3): Team | null {
  if (Math.abs(ballPos.x) >= ARENA.goalHalfWidth) {
    return null;
  }
  if (ballPos.y >= ARENA.goalHeight || ballPos.y < 0) {
    return null;
  }
  if (ballPos.z > BALL.goalTriggerZ) {
    return 'blue';
  }
  if (ballPos.z < -BALL.goalTriggerZ) {
    return 'orange';
  }
  return null;
}

export class ArenaWorld {
  readonly world: CANNON.World;
  readonly ballBody: CANNON.Body;
  readonly carMaterial: CANNON.Material;
  readonly stadiumMaterial: CANNON.Material;
  readonly ballMaterial: CANNON.Material;

  constructor() {
    this.world = new CANNON.World({
      gravity: new CANNON.Vec3(0, -20, 0),
    });
    this.world.allowSleep = false;
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);

    this.stadiumMaterial = new CANNON.Material('stadium');
    this.ballMaterial = new CANNON.Material('ball');
    this.carMaterial = new CANNON.Material('car');

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.ballMaterial, this.stadiumMaterial, {
        restitution: BALL.restitution,
        friction: 0.15,
      }),
    );

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.carMaterial, this.stadiumMaterial, {
        restitution: 0.05,
        friction: 0.0,
      }),
    );

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.carMaterial, this.ballMaterial, {
        restitution: 0.45,
        friction: 0.1,
      }),
    );

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.carMaterial, this.carMaterial, {
        restitution: 0.25,
        friction: 0.1,
      }),
    );

    this.buildStadiumColliders();

    this.ballBody = new CANNON.Body({
      mass: BALL.mass,
      material: this.ballMaterial,
      shape: new CANNON.Sphere(BALL.radius),
      position: new CANNON.Vec3(0, BALL.kickoffY, 0),
      linearDamping: BALL.linearDamping,
      angularDamping: BALL.angularDamping,
    });
    this.world.addBody(this.ballBody);
  }

  private addStaticBox(
    hx: number,
    hy: number,
    hz: number,
    px: number,
    py: number,
    pz: number,
    rotX = 0,
    rotY = 0,
    rotZ = 0,
  ): void {
    const body = new CANNON.Body({
      mass: 0,
      material: this.stadiumMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(hx, hy, hz)),
      position: new CANNON.Vec3(px, py, pz),
    });
    if (rotX !== 0 || rotY !== 0 || rotZ !== 0) {
      body.quaternion.setFromEuler(rotX, rotY, rotZ);
    }
    this.world.addBody(body);
  }

  private buildStadiumColliders(): void {
    const hw = ARENA.halfWidth; // 34
    const hl = ARENA.halfLength; // 50
    const h = ARENA.height; // 18
    const gh = ARENA.goalHeight; // 6.5
    const ghw = ARENA.goalHalfWidth; // 8
    const gd = ARENA.goalDepth; // 5
    const wallThick = 2;

    // Floor & ceiling
    const floorBody = new CANNON.Body({
      mass: 0,
      material: this.stadiumMaterial,
      shape: new CANNON.Plane(),
    });
    floorBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(floorBody);

    const ceilBody = new CANNON.Body({
      mass: 0,
      material: this.stadiumMaterial,
      shape: new CANNON.Plane(),
      position: new CANNON.Vec3(0, h, 0),
    });
    ceilBody.quaternion.setFromEuler(Math.PI / 2, 0, 0);
    this.world.addBody(ceilBody);

    // Side walls (X = ±34)
    this.addStaticBox(wallThick, h / 2, hl + gd, -hw - wallThick, h / 2, 0);
    this.addStaticBox(wallThick, h / 2, hl + gd, hw + wallThick, h / 2, 0);

    // End walls with goal cutout (Z = ±50)
    const sideBackHalfW = (hw - ghw) / 2; // 13
    const sideBackCenterX = ghw + sideBackHalfW; // 21
    const upperWallHalfH = (h - gh) / 2; // 5.75
    const upperWallCenterY = gh + upperWallHalfH; // 12.25

    for (const sign of [-1, 1] as const) {
      const zWall = sign * (hl + wallThick);
      // Left & right of goal mouth
      this.addStaticBox(sideBackHalfW, h / 2, wallThick, -sideBackCenterX, h / 2, zWall);
      this.addStaticBox(sideBackHalfW, h / 2, wallThick, sideBackCenterX, h / 2, zWall);
      // Above crossbar
      this.addStaticBox(ghw, upperWallHalfH, wallThick, 0, upperWallCenterY, zWall);

      // Goal interior box (back, sides, roof)
      const zMid = sign * (hl + gd / 2);
      this.addStaticBox(ghw + wallThick, gh / 2 + 1, wallThick, 0, gh / 2, sign * (hl + gd + wallThick));
      this.addStaticBox(wallThick, gh / 2 + 1, gd / 2 + wallThick, -ghw - wallThick, gh / 2, zMid);
      this.addStaticBox(wallThick, gh / 2 + 1, gd / 2 + wallThick, ghw + wallThick, gh / 2, zMid);
      this.addStaticBox(ghw + wallThick, wallThick, gd / 2 + wallThick, 0, gh + wallThick, zMid);
    }

    // 4 vertical 45-degree corner chamfers (10m x 10m)
    const c = ARENA.cornerChamfer;
    const cornerLen = Math.hypot(c, c);
    const cornerOffset = c / 2;
    const cornerConfigs: Array<[number, number, number]> = [
      [-hw + cornerOffset, -hl + cornerOffset, Math.PI / 4],
      [hw - cornerOffset, -hl + cornerOffset, -Math.PI / 4],
      [-hw + cornerOffset, hl - cornerOffset, -Math.PI / 4],
      [hw - cornerOffset, hl - cornerOffset, Math.PI / 4],
    ];
    for (const [cx, cz, ry] of cornerConfigs) {
      // Shift outward slightly along the normal so the inner face connects (hw-c, hl) to (hw, hl-c)
      const nx = Math.sign(cx) * (wallThick / Math.SQRT2);
      const nz = Math.sign(cz) * (wallThick / Math.SQRT2);
      this.addStaticBox(cornerLen / 2, h / 2, wallThick, cx + nx, h / 2, cz + nz, 0, ry, 0);
    }

    // Soft 45-degree lower perimeter ramps along side walls (1.5m)
    const fc = ARENA.floorChamfer;
    const rampHalfW = Math.hypot(fc, fc) / 2;
    const rampThick = 0.5;
    const rampY = fc / 2 - rampThick / Math.SQRT2;
    this.addStaticBox(
      rampHalfW,
      rampThick,
      hl - c,
      -hw + fc / 2 - rampThick / Math.SQRT2,
      rampY,
      0,
      0,
      0,
      -Math.PI / 4,
    );
    this.addStaticBox(
      rampHalfW,
      rampThick,
      hl - c,
      hw - fc / 2 + rampThick / Math.SQRT2,
      rampY,
      0,
      0,
      0,
      Math.PI / 4,
    );
  }

  step(elapsedSeconds: number, onSubstepGoal?: (team: Team) => void): number {
    const clamped = Math.max(0, Math.min(elapsedSeconds, MAX_FRAME_DT));
    if (clamped === 0) {
      return 0;
    }

    // Run explicit FIXED_DT substeps so fast shots cannot enter and bounce out undetected between frames
    let remaining = clamped;
    let steps = 0;
    let goalReported = false;
    while (remaining >= FIXED_DT - 1e-6 && steps < MAX_SUBSTEPS) {
      this.world.step(FIXED_DT);
      this.clampBallVelocity();
      this.clampBallInsideSafetyBox();
      if (!goalReported && onSubstepGoal) {
        const scorer = detectGoal(this.ballBody.position);
        if (scorer !== null) {
          goalReported = true;
          onSubstepGoal(scorer);
        }
      }
      remaining -= FIXED_DT;
      steps += 1;
    }

    if (steps === 0) {
      this.world.step(FIXED_DT, clamped, MAX_SUBSTEPS);
      this.clampBallVelocity();
      this.clampBallInsideSafetyBox();
      if (onSubstepGoal) {
        const scorer = detectGoal(this.ballBody.position);
        if (scorer !== null) {
          onSubstepGoal(scorer);
        }
      }
    }

    return clamped;
  }

  private clampBallVelocity(): void {
    const v = this.ballBody.velocity;
    const speedSq = v.x * v.x + v.y * v.y + v.z * v.z;
    const maxSq = BALL.maxSpeed * BALL.maxSpeed;
    if (speedSq > maxSq) {
      const scale = BALL.maxSpeed / Math.sqrt(speedSq);
      v.set(v.x * scale, v.y * scale, v.z * scale);
    }
  }

  private clampBallInsideSafetyBox(): void {
    const p = this.ballBody.position;
    if (p.y < BALL.radius * 0.5) {
      p.y = BALL.radius;
      if (this.ballBody.velocity.y < 0) this.ballBody.velocity.y *= -BALL.restitution;
    }
    if (p.y > ARENA.height - BALL.radius * 0.5) {
      p.y = ARENA.height - BALL.radius;
      if (this.ballBody.velocity.y > 0) this.ballBody.velocity.y *= -BALL.restitution;
    }
  }

  resetBall(pos: Vec3 = { x: 0, y: BALL.kickoffY, z: 0 }): void {
    this.ballBody.position.set(pos.x, pos.y, pos.z);
    this.ballBody.velocity.set(0, 0, 0);
    this.ballBody.angularVelocity.set(0, 0, 0);
    this.ballBody.quaternion.set(0, 0, 0, 1);
  }

  getBallState(): BallState {
    const p = this.ballBody.position;
    const v = this.ballBody.velocity;
    const w = this.ballBody.angularVelocity;
    const q = this.ballBody.quaternion;
    return {
      position: { x: p.x, y: p.y, z: p.z },
      velocity: { x: v.x, y: v.y, z: v.z },
      angularVelocity: { x: w.x, y: w.y, z: w.z },
      quaternion: { x: q.x, y: q.y, z: q.z, w: q.w },
    };
  }

  applyGoalExplosion(scoringTeam: Team, bodies: CANNON.Body[]): void {
    const originZ = scoringTeam === 'blue' ? ARENA.halfLength + 2 : -ARENA.halfLength - 2;
    const origin = new CANNON.Vec3(0, 2, originZ);
    for (const body of bodies) {
      const dx = body.position.x - origin.x;
      const dy = body.position.y - origin.y;
      const dz = body.position.z - origin.z;
      const dist = Math.max(2, Math.hypot(dx, dy, dz));
      const power = Math.max(12, 46 - dist * 0.45);
      const nx = dx / dist;
      const nz = dz / dist;
      body.velocity.set(
        body.velocity.x + nx * power,
        Math.max(body.velocity.y, 6) + power * 0.35,
        body.velocity.z + nz * power,
      );
    }
  }
}
