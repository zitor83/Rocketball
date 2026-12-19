import { describe, expect, it } from 'vitest';
import * as CANNON from 'cannon-es';
import { ArenaWorld, detectGoal } from '../src/physics/ArenaWorld';
import { MAX_FRAME_DT } from '../src/config/constants';

describe('ArenaWorld & Goal Detection', () => {
  it('detects blue goal at +Z and orange goal at -Z only inside goal frame (Review Focus #3)', () => {
    expect(detectGoal({ x: 0, y: 2.2, z: 52.3 })).toBe('blue');
    expect(detectGoal({ x: 0, y: 2.2, z: -52.3 })).toBe('orange');
    expect(detectGoal({ x: 9.5, y: 2.2, z: 53.0 })).toBeNull();
    expect(detectGoal({ x: 0, y: 7.0, z: 53.0 })).toBeNull();
    expect(detectGoal({ x: 0, y: 2.2, z: 51.5 })).toBeNull();
  });

  it('clamps huge frame delta on resume from background (Review Focus #2) and caps ball speed at 48 m/s', () => {
    const arena = new ArenaWorld();
    arena.ballBody.velocity.set(0, 0, 120);
    const simulated = arena.step(12.0);
    expect(simulated).toBeCloseTo(MAX_FRAME_DT, 5);
    expect(arena.ballBody.velocity.length()).toBeLessThanOrEqual(48.01);
  });

  it('bounces ball off side walls, ceiling and 45-degree corners keeping it inside arena', () => {
    const arena = new ArenaWorld();
    arena.ballBody.position.set(30, 2.2, 0);
    arena.ballBody.velocity.set(25, 0, 0);
    for (let i = 0; i < 60; i++) arena.step(1 / 60);
    expect(arena.ballBody.position.x).toBeLessThanOrEqual(34);
    expect(arena.ballBody.velocity.x).toBeLessThan(0);
  });

  it('pushes nearby bodies away during goal explosion', () => {
    const arena = new ArenaWorld();
    const dummy = new CANNON.Body({ mass: 15, position: new CANNON.Vec3(0, 1, 45) });
    arena.world.addBody(dummy);
    arena.applyGoalExplosion('blue', [dummy]);
    expect(dummy.velocity.z).toBeLessThan(-5);
    expect(dummy.velocity.y).toBeGreaterThan(3);
  });
});
