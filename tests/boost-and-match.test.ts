import { describe, expect, it } from 'vitest';
import { ArenaWorld } from '../src/physics/ArenaWorld';
import { CarEntity } from '../src/physics/CarPhysics';
import { BoostSystem } from '../src/gameplay/BoostSystem';
import { MatchController } from '../src/gameplay/MatchController';

function createRoster(arena: ArenaWorld): CarEntity[] {
  return [
    new CarEntity(arena, { id: 'b0', label: 'Lucas', team: 'blue', isHuman: true, x: 0, z: -20, yaw: 0 }),
    new CarEntity(arena, { id: 'b1', label: 'Aliado 1', team: 'blue', isHuman: false, x: -10, z: -20, yaw: 0 }),
    new CarEntity(arena, { id: 'b2', label: 'Aliado 2', team: 'blue', isHuman: false, x: 10, z: -20, yaw: 0 }),
    new CarEntity(arena, { id: 'o0', label: 'Rival 1', team: 'orange', isHuman: false, x: 0, z: 20, yaw: Math.PI }),
    new CarEntity(arena, { id: 'o1', label: 'Rival 2', team: 'orange', isHuman: false, x: -10, z: 20, yaw: Math.PI }),
    new CarEntity(arena, { id: 'o2', label: 'Rival 3', team: 'orange', isHuman: false, x: 10, z: 20, yaw: Math.PI }),
  ];
}

describe('BoostSystem & MatchController', () => {
  it('picks up boost pad within 2.8m, caps at 100, and respawns after exact cooldown', () => {
    const arena = new ArenaWorld();
    const [car] = createRoster(arena);
    const boostSys = new BoostSystem();
    const bigPad = boostSys.getPads().find((p) => p.isBig)!;
    car.boost = 20;
    car.body.position.set(bigPad.x + 1.0, 0.65, bigPad.z);
    boostSys.update([car], 0.1);
    expect(car.boost).toBe(100);
    expect(boostSys.getPads().find((p) => p.id === bigPad.id)!.active).toBe(false);
    boostSys.update([car], 9.5);
    expect(boostSys.getPads().find((p) => p.id === bigPad.id)!.active).toBe(false);
    car.body.position.set(0, 0.65, 0);
    boostSys.update([car], 0.6);
    expect(boostSys.getPads().find((p) => p.id === bigPad.id)!.active).toBe(true);
  });

  it('tracks Lucas goals, keeps match alive at 0:00 while ball is airborne, and enters Golden Goal overtime on buzzer-beater tie (Review Focus #5)', () => {
    const arena = new ArenaWorld();
    const cars = createRoster(arena);
    const boostSys = new BoostSystem();
    const match = new MatchController(arena, cars, boostSys);
    match.startMatch();
    expect(match.canCarsMove()).toBe(false);
    match.update(3.1);
    expect(match.getSnapshot().phase).toBe('PLAYING');

    // Orange leads 1-0, clock hits 0:00 while ball is in the air, then Lucas scores buzzer-beater tie 1-1!
    arena.ballBody.position.set(0, 2.2, -53);
    match.update(1 / 60); // Orange 1 - Blue 0
    match.update(2.6);    // Kickoff
    match.update(3.1);    // Playing again

    arena.ballBody.position.set(0, 6.0, 48); // Airborne!
    match.update(300); // Clock reaches 0:00, ball still airborne (y = 6.0 > 2.35)
    expect(match.getSnapshot().phase).toBe('PLAYING');

    match.recordBallTouch(cars[0]); // Lucas touches it
    arena.ballBody.position.set(0, 4.0, 53); // Goal at 0:00!
    match.update(1 / 60);
    expect(match.getSnapshot().scoreBlue).toBe(1);
    expect(match.getSnapshot().lastGoalByHuman).toBe(true);
    expect(match.getSnapshot().humanGoals).toBe(1);

    match.update(2.6); // Celebration finishes -> must transition to OVERTIME kickoff, not FINISHED!
    expect(match.getSnapshot().isOvertime).toBe(true);
    match.update(3.1);
    expect(match.getSnapshot().phase).toBe('OVERTIME');

    // Golden goal immediately ends match after celebration/score
    arena.ballBody.position.set(0, 2.2, 53);
    match.update(1 / 60);
    match.update(2.6);
    expect(match.getSnapshot().phase).toBe('FINISHED');
  });
});
