import { describe, expect, it, vi } from 'vitest';
import { ArenaWorld } from '../src/physics/ArenaWorld';
import { CarEntity, registerCarBallImpulses } from '../src/physics/CarPhysics';

describe('CarEntity arcade physics', () => {
  it('accelerates up to 24 m/s normally and up to 34 m/s with boost while never rolling upside down', () => {
    const arena = new ArenaWorld();
    const car = new CarEntity(arena, {
      id: 'blue-0',
      label: 'Lucas',
      team: 'blue',
      isHuman: true,
      x: 0,
      z: -20,
      yaw: 0,
    });
    car.boost = 100;
    for (let i = 0; i < 120; i++) {
      car.update({ throttle: 1, steer: 0, jumpPressed: false, boostHeld: false }, 1 / 60, true);
      arena.step(1 / 60);
    }
    expect(car.body.velocity.z).toBeGreaterThan(22);
    expect(car.body.velocity.z).toBeLessThanOrEqual(24.5);

    for (let i = 0; i < 60; i++) {
      car.update({ throttle: 1, steer: 0.4, jumpPressed: false, boostHeld: true }, 1 / 60, true);
      arena.step(1 / 60);
    }
    expect(car.body.velocity.length()).toBeGreaterThan(28);
    expect(car.body.angularFactor.x).toBe(0);
    expect(car.body.angularFactor.z).toBe(0);
  });

  it('jumps once from ground and performs one horizontal flip within 1.2s window', () => {
    const arena = new ArenaWorld();
    const car = new CarEntity(arena, {
      id: 'blue-0',
      label: 'Lucas',
      team: 'blue',
      isHuman: true,
      x: 0,
      z: 0,
      yaw: 0,
    });
    arena.step(1 / 60);
    car.update({ throttle: 1, steer: 0, jumpPressed: true, boostHeld: false }, 1 / 60, true);
    arena.step(1 / 60);
    expect(car.body.velocity.y).toBeGreaterThan(8.5);

    for (let i = 0; i < 10; i++) {
      car.update({ throttle: 1, steer: 0, jumpPressed: false, boostHeld: false }, 1 / 60, true);
      arena.step(1 / 60);
    }
    const speedBeforeFlip = car.body.velocity.z;
    car.update({ throttle: 1, steer: 0, jumpPressed: true, boostHeld: false }, 1 / 60, true);
    expect(car.body.velocity.z).toBeGreaterThan(speedBeforeFlip + 9);
    expect(car.getState().isFlipping).toBe(true);
  });

  it('imparts upward arcade shot impulse and notifies last toucher on ball collision', () => {
    const arena = new ArenaWorld();
    const car = new CarEntity(arena, {
      id: 'blue-0',
      label: 'Lucas',
      team: 'blue',
      isHuman: true,
      x: 0,
      z: -6,
      yaw: 0,
    });
    const onTouch = vi.fn();
    registerCarBallImpulses(arena, [car], onTouch);
    let peakBallVy = -Infinity;
    for (let i = 0; i < 45; i++) {
      car.update({ throttle: 1, steer: 0, jumpPressed: false, boostHeld: true }, 1 / 60, true);
      arena.step(1 / 60);
      if (onTouch.mock.calls.length > 0 && arena.ballBody.velocity.y > peakBallVy) {
        peakBallVy = arena.ballBody.velocity.y;
      }
    }
    expect(onTouch).toHaveBeenCalledWith(car, expect.any(Number));
    expect(arena.ballBody.velocity.z).toBeGreaterThan(15);
    expect(peakBallVy).toBeGreaterThan(1.5);
  });
});
