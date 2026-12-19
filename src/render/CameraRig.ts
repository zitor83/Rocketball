import { ARENA } from '../config/constants';
import type { BallState, CarState, Vec3 } from '../types/game';

export interface CameraPose {
  position: Vec3;
  lookAt: Vec3;
}

const CAM_DISTANCE = 9.5;
const CAM_HEIGHT = 4.2;

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class CameraRig {
  private currentAngle = 0;
  private initialized = false;
  private smoothPos: Vec3 = { x: 0, y: CAM_HEIGHT, z: -30 };
  private smoothLook: Vec3 = { x: 0, y: 1.5, z: 0 };

  reset(yaw: number): void {
    this.currentAngle = yaw;
    this.initialized = false;
  }

  computePose(car: CarState, ball: BallState, ballCam: boolean, dt: number): CameraPose {
    const safeDt = Math.max(0.001, Math.min(dt, 0.1));

    let desiredAngle = car.yaw;
    let lookTarget: Vec3;

    if (ballCam) {
      const dx = ball.position.x - car.position.x;
      const dz = ball.position.z - car.position.z;
      const horizDist = Math.hypot(dx, dz);

      if (horizDist >= 0.01) {
        desiredAngle = Math.atan2(dx, dz);
      } else {
        // Ball is directly above/below car: preserve last valid heading to prevent NaN or 180-deg whip
        desiredAngle = this.initialized ? this.currentAngle : car.yaw;
      }

      if (!this.initialized) {
        this.currentAngle = desiredAngle;
      } else {
        // Slow angle tracking when ball passes close overhead
        const turnSpeed = horizDist < 4.0 ? 2.0 : 8.0;
        const alpha = 1 - Math.exp(-turnSpeed * safeDt);
        this.currentAngle = lerpAngle(this.currentAngle, desiredAngle, alpha);
      }

      lookTarget = {
        x: car.position.x * 0.45 + ball.position.x * 0.55,
        y: clamp(car.position.y * 0.35 + ball.position.y * 0.55 + 1.0, 1.5, 10),
        z: car.position.z * 0.45 + ball.position.z * 0.55,
      };
    } else {
      desiredAngle = car.yaw;
      if (!this.initialized) {
        this.currentAngle = desiredAngle;
      } else {
        const alpha = 1 - Math.exp(-9.0 * safeDt);
        this.currentAngle = lerpAngle(this.currentAngle, desiredAngle, alpha);
      }

      lookTarget = {
        x: car.position.x + Math.sin(this.currentAngle) * 10,
        y: car.position.y + 1.6,
        z: car.position.z + Math.cos(this.currentAngle) * 10,
      };
    }

    const desiredPos: Vec3 = {
      x: car.position.x - Math.sin(this.currentAngle) * CAM_DISTANCE,
      y: Math.max(2.2, car.position.y + CAM_HEIGHT),
      z: car.position.z - Math.cos(this.currentAngle) * CAM_DISTANCE,
    };

    // Keep camera strictly inside arena walls
    desiredPos.x = clamp(desiredPos.x, -ARENA.cameraMarginX, ARENA.cameraMarginX);
    desiredPos.z = clamp(desiredPos.z, -ARENA.cameraMarginZ, ARENA.cameraMarginZ);
    desiredPos.y = clamp(desiredPos.y, 1.8, ARENA.height - 1.5);

    if (!this.initialized) {
      this.smoothPos = { ...desiredPos };
      this.smoothLook = { ...lookTarget };
      this.initialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-10.0 * safeDt);
      const lookAlpha = 1 - Math.exp(-12.0 * safeDt);
      this.smoothPos.x += (desiredPos.x - this.smoothPos.x) * posAlpha;
      this.smoothPos.y += (desiredPos.y - this.smoothPos.y) * posAlpha;
      this.smoothPos.z += (desiredPos.z - this.smoothPos.z) * posAlpha;
      this.smoothLook.x += (lookTarget.x - this.smoothLook.x) * lookAlpha;
      this.smoothLook.y += (lookTarget.y - this.smoothLook.y) * lookAlpha;
      this.smoothLook.z += (lookTarget.z - this.smoothLook.z) * lookAlpha;

      // Re-clamp after interpolation to guarantee hard wall invariant
      this.smoothPos.x = clamp(this.smoothPos.x, -ARENA.cameraMarginX, ARENA.cameraMarginX);
      this.smoothPos.z = clamp(this.smoothPos.z, -ARENA.cameraMarginZ, ARENA.cameraMarginZ);
    }

    return {
      position: { ...this.smoothPos },
      lookAt: { ...this.smoothLook },
    };
  }
}
