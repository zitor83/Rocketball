import { describe, expect, it } from 'vitest';
import { InputManager, mapTouchJoystickToDrive } from '../src/input/InputManager';
import { CameraRig } from '../src/render/CameraRig';
import type { BallState, CarState } from '../src/types/game';

describe('InputManager & CameraRig', () => {
  it('assists forward throttle when pushing touch stick sideways and reverses only when pulled down', () => {
    const side = mapTouchJoystickToDrive(0.8, 0.0);
    expect(side.throttle).toBeGreaterThan(0.4);
    expect(side.steer).toBeLessThan(-0.7);

    const rev = mapTouchJoystickToDrive(0, -0.8);
    expect(rev.throttle).toBeLessThan(-0.5);
  });

  it('clears stuck throttle and boost on resetAllInputs / pointercancel / blur (Review Focus #1)', () => {
    const input = new InputManager();
    input.setTouchStick(0.5, 1.0);
    input.setTouchBoost(true);
    input.resetAllInputs();
    const state = input.poll(
      () => {},
      () => {},
    );
    expect(state).toEqual({
      throttle: 0,
      steer: 0,
      jumpPressed: false,
      boostHeld: false,
      driftHeld: false,
    });
    input.dispose();
  });

  it('clamps camera inside stadium walls and avoids NaN when ball is directly above car (Review Focus #4)', () => {
    const rig = new CameraRig();
    const car: CarState = {
      id: 'b0',
      label: 'Lucas',
      team: 'blue',
      isHuman: true,
      position: { x: 32, y: 0.65, z: -47 },
      velocity: { x: 0, y: 0, z: 0 },
      yaw: 0,
      steerAngle: 0,
      boost: 33,
      isGrounded: true,
      canFlip: false,
      isFlipping: false,
      flipProgress: 0,
      isBoosting: false,
      role: 'STRIKER',
    };
    const overheadBall: BallState = {
      position: { x: 32, y: 12, z: -47 },
      velocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    };
    const pose = rig.computePose(car, overheadBall, true, 1 / 60);
    expect(Number.isFinite(pose.position.x)).toBe(true);
    expect(Number.isFinite(pose.position.z)).toBe(true);
    expect(Math.abs(pose.position.x)).toBeLessThanOrEqual(32.51);
    expect(Math.abs(pose.position.z)).toBeLessThanOrEqual(48.51);
  });
});
