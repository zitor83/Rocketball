import { ARENA } from '../config/constants';
import type { AIRole, BallState, BoostPadState, CarInput, CarState, Team } from '../types/game';

const ROLE_REFRESH_SEC = 0.25;
const STUCK_SPEED_THRESHOLD = 1.5;
const STUCK_TRIGGER_SEC = 1.0;
const REVERSE_DURATION_SEC = 0.5;
const STRIKER_APPROACH_OFFSET = 2.5;
const FLIP_DIST_THRESHOLD = 6.0;
const BOOST_ANGLE_THRESHOLD_RAD = (18 * Math.PI) / 180;

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function dist2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class BotTeamCoordinator {
  private readonly roles = new Map<string, AIRole>();
  private readonly stuckTimers = new Map<string, number>();
  private readonly reverseTimers = new Map<string, number>();
  private readonly reverseSteer = new Map<string, number>();
  private readonly flipCooldowns = new Map<string, number>();
  private roleTimer = ROLE_REFRESH_SEC;

  updateRolesAndComputeInputs(
    cars: CarState[],
    ball: BallState,
    pads: BoostPadState[],
    dt: number,
  ): Map<string, CarInput> {
    this.roleTimer += dt;
    if (this.roleTimer >= ROLE_REFRESH_SEC || this.roles.size === 0) {
      this.roleTimer = 0;
      this.assignTeamRoles('blue', cars, ball);
      this.assignTeamRoles('orange', cars, ball);
    }

    const inputs = new Map<string, CarInput>();
    for (const car of cars) {
      if (car.isHuman) continue;
      const role = this.roles.get(car.id) ?? 'SUPPORT';
      const input = this.computeBotInput(car, role, ball, pads, dt);
      inputs.set(car.id, input);
    }
    return inputs;
  }

  reset(): void {
    this.roles.clear();
    this.stuckTimers.clear();
    this.reverseTimers.clear();
    this.reverseSteer.clear();
    this.flipCooldowns.clear();
    this.roleTimer = ROLE_REFRESH_SEC;
  }

  getAssignedRoles(): Map<string, AIRole> {
    return new Map(this.roles);
  }

  private assignTeamRoles(team: Team, allCars: CarState[], ball: BallState): void {
    const teamCars = allCars.filter((c) => c.team === team);
    if (teamCars.length === 0) return;

    const ownGoalZ = team === 'blue' ? -ARENA.halfLength : ARENA.halfLength;
    const human = teamCars.find((c) => c.isHuman);

    if (human) {
      const bots = teamCars.filter((c) => !c.isHuman);
      const distHumanToBall = dist2D(human.position.x, human.position.z, ball.position.x, ball.position.z);
      const distHumanToGoal = dist2D(human.position.x, human.position.z, 0, ownGoalZ);

      const closestBotToBall = bots.reduce<CarState | null>(
        (best, c) =>
          !best ||
          dist2D(c.position.x, c.position.z, ball.position.x, ball.position.z) <
            dist2D(best.position.x, best.position.z, ball.position.x, ball.position.z)
            ? c
            : best,
        null,
      );

      let humanRole: AIRole = 'SUPPORT';
      if (!closestBotToBall || distHumanToBall <= dist2D(closestBotToBall.position.x, closestBotToBall.position.z, ball.position.x, ball.position.z) + 4) {
        humanRole = 'STRIKER';
      } else if (distHumanToGoal < 18 && bots.every((b) => dist2D(b.position.x, b.position.z, 0, ownGoalZ) > distHumanToGoal)) {
        humanRole = 'GOALIE';
      }
      this.roles.set(human.id, humanRole);

      const remainingRoles: AIRole[] = (['STRIKER', 'SUPPORT', 'GOALIE'] as AIRole[]).filter(
        (r) => r !== humanRole,
      );

      if (bots.length === 2) {
        const [a, b] = bots;
        if (remainingRoles.includes('GOALIE')) {
          const aGoal = dist2D(a.position.x, a.position.z, 0, ownGoalZ);
          const bGoal = dist2D(b.position.x, b.position.z, 0, ownGoalZ);
          const goalie = aGoal <= bGoal ? a : b;
          const other = goalie === a ? b : a;
          const otherRole = remainingRoles.find((r) => r !== 'GOALIE') ?? 'SUPPORT';
          this.roles.set(goalie.id, 'GOALIE');
          this.roles.set(other.id, otherRole);
        } else {
          // STRIKER & SUPPORT
          const aBall = dist2D(a.position.x, a.position.z, ball.position.x, ball.position.z);
          const bBall = dist2D(b.position.x, b.position.z, ball.position.x, ball.position.z);
          const striker = aBall <= bBall ? a : b;
          const support = striker === a ? b : a;
          this.roles.set(striker.id, 'STRIKER');
          this.roles.set(support.id, 'SUPPORT');
        }
      } else {
        bots.forEach((bot, i) => {
          this.roles.set(bot.id, remainingRoles[i % remainingRoles.length]);
        });
      }
      return;
    }

    // All-AI team (Orange)
    const sortedByGoal = [...teamCars].sort(
      (a, b) =>
        dist2D(a.position.x, a.position.z, 0, ownGoalZ) -
        dist2D(b.position.x, b.position.z, 0, ownGoalZ),
    );
    const goalie = sortedByGoal[0];
    this.roles.set(goalie.id, 'GOALIE');

    const outfield = sortedByGoal.slice(1);
    if (outfield.length === 0) return;

    const sortedByBall = [...outfield].sort(
      (a, b) =>
        dist2D(a.position.x, a.position.z, ball.position.x, ball.position.z) -
        dist2D(b.position.x, b.position.z, ball.position.x, ball.position.z),
    );
    this.roles.set(sortedByBall[0].id, 'STRIKER');
    for (let i = 1; i < sortedByBall.length; i++) {
      this.roles.set(sortedByBall[i].id, 'SUPPORT');
    }
  }

  private computeBotInput(
    car: CarState,
    role: AIRole,
    ball: BallState,
    pads: BoostPadState[],
    dt: number,
  ): CarInput {
    // Flip cooldown decay
    const flipCd = Math.max(0, (this.flipCooldowns.get(car.id) ?? 0) - dt);
    this.flipCooldowns.set(car.id, flipCd);

    // Check active reverse unstuck maneuver
    const revLeft = this.reverseTimers.get(car.id) ?? 0;
    if (revLeft > 0) {
      this.reverseTimers.set(car.id, Math.max(0, revLeft - dt));
      return {
        throttle: -1,
        steer: this.reverseSteer.get(car.id) ?? 0.6,
        jumpPressed: false,
        boostHeld: false,
      };
    }

    // Update stuck detection
    const speed = Math.hypot(car.velocity.x, car.velocity.z);
    if (speed < STUCK_SPEED_THRESHOLD) {
      const nextStuck = (this.stuckTimers.get(car.id) ?? 0) + dt;
      if (nextStuck >= STUCK_TRIGGER_SEC) {
        this.stuckTimers.set(car.id, 0);
        this.reverseTimers.set(car.id, REVERSE_DURATION_SEC);
        this.reverseSteer.set(car.id, car.position.x >= 0 ? 0.7 : -0.7);
        return {
          throttle: -1,
          steer: this.reverseSteer.get(car.id) ?? 0.7,
          jumpPressed: false,
          boostHeld: false,
        };
      }
      this.stuckTimers.set(car.id, nextStuck);
    } else {
      this.stuckTimers.set(car.id, 0);
    }

    const oppGoalZ = car.team === 'blue' ? ARENA.halfLength : -ARENA.halfLength;
    const ownGoalZ = car.team === 'blue' ? -ARENA.halfLength : ARENA.halfLength;
    const attackDirZ = car.team === 'blue' ? 1 : -1;

    let effectiveRole: AIRole = role;
    if (role === 'GOALIE') {
      const ballInOwnBox =
        car.team === 'blue' ? ball.position.z < -32 : ball.position.z > 32;
      if (ballInOwnBox) {
        effectiveRole = 'STRIKER';
      }
    }

    let targetX = ball.position.x;
    let targetZ = ball.position.z;
    let allowBoost = false;
    let allowFlip = false;

    if (effectiveRole === 'STRIKER') {
      // Approach 2.5m behind the ball along the shot line toward opponent goal
      let lineX = oppGoalZ === ARENA.halfLength ? -ball.position.x : -ball.position.x;
      let lineZ = oppGoalZ - ball.position.z;
      const lineLen = Math.hypot(lineX, lineZ) || 1;
      lineX /= lineLen;
      lineZ /= lineLen;

      const ballDist = dist2D(car.position.x, car.position.z, ball.position.x, ball.position.z);
      if (ballDist > 6.5) {
        targetX = clamp(ball.position.x - lineX * STRIKER_APPROACH_OFFSET, -ARENA.halfWidth + 4, ARENA.halfWidth - 4);
        targetZ = clamp(ball.position.z - lineZ * STRIKER_APPROACH_OFFSET, -ARENA.halfLength + 4, ARENA.halfLength - 4);
      } else {
        targetX = ball.position.x;
        targetZ = ball.position.z;
      }
      allowBoost = true;
      allowFlip =
        ballDist < FLIP_DIST_THRESHOLD &&
        ball.position.y < 3.6 &&
        flipCd <= 0;
    } else if (effectiveRole === 'SUPPORT') {
      if (car.boost < 30 && pads.length > 0) {
        let bestPad: BoostPadState | null = null;
        let bestDist = Infinity;
        for (const pad of pads) {
          if (!pad.active) continue;
          const d = dist2D(car.position.x, car.position.z, pad.x, pad.z);
          if (d < bestDist && d < 26) {
            bestDist = d;
            bestPad = pad;
          }
        }
        if (bestPad) {
          targetX = bestPad.x;
          targetZ = bestPad.z;
        } else {
          targetX = clamp(ball.position.x > 0 ? -12 : 12, -24, 24);
          targetZ = clamp(ball.position.z - attackDirZ * 18, -38, 38);
        }
      } else {
        targetX = clamp(ball.position.x > 0 ? -12 : 12, -24, 24);
        targetZ = clamp(ball.position.z - attackDirZ * 18, -38, 38);
      }
      allowBoost = dist2D(car.position.x, car.position.z, targetX, targetZ) > 16;
    } else {
      // GOALIE
      targetX = clamp(ball.position.x, -7, 7);
      targetZ = ownGoalZ + attackDirZ * 3.0; // ±47
      allowBoost = dist2D(car.position.x, car.position.z, targetX, targetZ) > 12;
    }

    const dx = targetX - car.position.x;
    const dz = targetZ - car.position.z;
    const targetDist = Math.hypot(dx, dz);

    if (effectiveRole === 'GOALIE' && targetDist < 2.2) {
      // Stop and face the ball
      const faceErr = normalizeAngle(Math.atan2(ball.position.x - car.position.x, ball.position.z - car.position.z) - car.yaw);
      return {
        throttle: 0,
        steer: clamp(faceErr * 1.5, -1, 1),
        jumpPressed: false,
        boostHeld: false,
      };
    }

    const desiredYaw = Math.atan2(dx, dz);
    const angleErr = normalizeAngle(desiredYaw - car.yaw);
    const steer = clamp(angleErr * 2.2, -1, 1);

    let throttle = 1;
    if (Math.abs(angleErr) > Math.PI * 0.72 && targetDist < 10) {
      throttle = -0.8;
    } else if (targetDist < 4 && effectiveRole === 'SUPPORT') {
      throttle = 0.2;
    }

    const boostHeld =
      allowBoost &&
      car.boost > 5 &&
      throttle > 0.5 &&
      Math.abs(angleErr) < BOOST_ANGLE_THRESHOLD_RAD &&
      targetDist > 8;

    let jumpPressed = false;
    if (allowFlip && Math.abs(angleErr) < 0.45) {
      if (car.isGrounded) {
        jumpPressed = true;
        this.flipCooldowns.set(car.id, 1.4);
      } else if (car.canFlip) {
        jumpPressed = true;
        this.flipCooldowns.set(car.id, 1.4);
      }
    }

    return { throttle, steer, jumpPressed, boostHeld };
  }
}
