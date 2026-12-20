import { describe, expect, it } from 'vitest';
import * as CANNON from 'cannon-es';
import { ArenaWorld } from '../src/physics/ArenaWorld';
import { CarEntity, registerCarBallImpulses } from '../src/physics/CarPhysics';

describe('Realism polish & continuous ball touch physics', () => {
  it('produces a smooth continuous impulse across 5.9 -> 6.1 m/s and softer glancing touches', () => {
    const measureShotSpeed = (
      approachSpeed: number,
      lateralOffsetX = 0,
      posZ = -3.8,
    ): number => {
      const arena = new ArenaWorld();
      const car = new CarEntity(arena, {
        id: 'b0',
        label: 'Lucas',
        team: 'blue',
        isHuman: true,
        x: lateralOffsetX,
        z: posZ,
        yaw: 0,
      });
      registerCarBallImpulses(arena, [car]);
      arena.ballBody.position.set(0, 2.2, 0);
      arena.ballBody.velocity.set(0, 0, 0);
      car.body.velocity.set(0, 0, approachSpeed);
      arena.ballBody.dispatchEvent({ type: 'collide', body: car.body });
      return arena.ballBody.velocity.length();
    };

    const at59 = measureShotSpeed(5.9);
    const at61 = measureShotSpeed(6.1);
    expect(Math.abs(at61 - at59)).toBeLessThan(1.5);

    const frontal = measureShotSpeed(18, 0, -3.8);
    const glancing = measureShotSpeed(18, 3.6, -1.2);
    expect(glancing).toBeLessThan(frontal * 0.6);
  });

  it('keeps static bots from falling under gravity during training mode', () => {
    const arena = new ArenaWorld();
    const bot = new CarEntity(arena, {
      id: 'b1',
      label: 'Bot',
      team: 'blue',
      isHuman: false,
      x: 0,
      z: -40,
      yaw: 0,
    });
    bot.body.type = CANNON.Body.STATIC;
    bot.body.mass = 0;
    bot.body.updateMassProperties();
    bot.body.collisionResponse = false;
    bot.body.position.set(0, -40, 0);
    bot.body.velocity.set(0, 0, 0);

    for (let i = 0; i < 60; i++) {
      arena.step(1 / 60);
    }
    expect(bot.body.position.y).toBe(-40);
  });
});
