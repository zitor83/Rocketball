// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ArenaWorld } from '../src/physics/ArenaWorld';
import { CarEntity } from '../src/physics/CarPhysics';
import { InputManager, mapTouchJoystickToDrive } from '../src/input/InputManager';
import { HudOverlay } from '../src/ui/HudOverlay';

describe('Improved car handling & mobile/tablet touch ergonomics', () => {
  it('brakes sharply when reversing from forward motion compared to coasting', () => {
    const arenaA = new ArenaWorld();
    const brakingCar = new CarEntity(arenaA, {
      id: 'b0',
      label: 'Lucas',
      team: 'blue',
      isHuman: true,
      x: 0,
      z: -20,
      yaw: 0,
    });
    const arenaB = new ArenaWorld();
    const coastingCar = new CarEntity(arenaB, {
      id: 'b1',
      label: 'Lucas',
      team: 'blue',
      isHuman: true,
      x: 0,
      z: -20,
      yaw: 0,
    });

    brakingCar.body.velocity.set(0, 0, 22);
    coastingCar.body.velocity.set(0, 0, 22);

    for (let i = 0; i < 15; i++) {
      brakingCar.update({ throttle: -1, steer: 0, jumpPressed: false, boostHeld: false }, 1 / 60, true);
      arenaA.step(1 / 60);
      coastingCar.update({ throttle: 0, steer: 0, jumpPressed: false, boostHeld: false }, 1 / 60, true);
      arenaB.step(1 / 60);
    }

    expect(brakingCar.body.velocity.z).toBeLessThan(coastingCar.body.velocity.z - 8);
  });

  it('turns noticeably sharper when holding drift', () => {
    const arenaA = new ArenaWorld();
    const normalCar = new CarEntity(arenaA, {
      id: 'b0',
      label: 'Lucas',
      team: 'blue',
      isHuman: true,
      x: 0,
      z: -20,
      yaw: 0,
    });
    const arenaB = new ArenaWorld();
    const driftCar = new CarEntity(arenaB, {
      id: 'b1',
      label: 'Lucas',
      team: 'blue',
      isHuman: true,
      x: 0,
      z: -20,
      yaw: 0,
    });

    normalCar.body.velocity.set(0, 0, 18);
    driftCar.body.velocity.set(0, 0, 18);

    for (let i = 0; i < 20; i++) {
      normalCar.update({ throttle: 1, steer: 1, jumpPressed: false, boostHeld: false, driftHeld: false }, 1 / 60, true);
      arenaA.step(1 / 60);
      driftCar.update({ throttle: 1, steer: 1, jumpPressed: false, boostHeld: false, driftHeld: true }, 1 / 60, true);
      arenaB.step(1 / 60);
    }

    expect(driftCar.yaw).toBeGreaterThan(normalCar.yaw + 0.4);
  });

  it('buffers a jump pressed right before landing and executes it on touchdown', () => {
    const arena = new ArenaWorld();
    const car = new CarEntity(arena, {
      id: 'b0',
      label: 'Lucas',
      team: 'blue',
      isHuman: true,
      x: 0,
      z: 0,
      yaw: 0,
    });

    // Position car just above ground falling down, after flip window expired
    car.body.position.set(0, 0.92, 0);
    car.body.velocity.set(0, -4.0, 0);
    // Exhaust initial coyote grace so jump must be buffered until touchdown
    for (let i = 0; i < 10; i++) {
      car.update({ throttle: 0, steer: 0, jumpPressed: false, boostHeld: false }, 1 / 60, true);
      car.body.position.set(0, 0.92, 0);
      car.body.velocity.set(0, -4.0, 0);
    }

    car.update({ throttle: 0, steer: 0, jumpPressed: true, boostHeld: false }, 1 / 60, true);

    let peakVy = -Infinity;
    for (let i = 0; i < 10; i++) {
      arena.step(1 / 60);
      car.update({ throttle: 0, steer: 0, jumpPressed: false, boostHeld: false }, 1 / 60, true);
      if (car.body.velocity.y > peakVy) peakVy = car.body.velocity.y;
    }

    expect(peakVy).toBeGreaterThan(8.5);
  });

  it('applies a progressive steering curve for fine control near center and full turn at edge', () => {
    const gentle = mapTouchJoystickToDrive(0.3, 1.0);
    const full = mapTouchJoystickToDrive(1.0, 1.0);
    expect(Math.abs(gentle.steer)).toBeLessThan(0.25);
    expect(Math.abs(full.steer)).toBeCloseTo(1.0, 4);
  });

  it('supports touch drift button, switches jump label to FLIP when airborne, and resets drift on blur', () => {
    const root = document.createElement('div');
    const input = new InputManager();
    const hud = new HudOverlay(root, input, {
      onStartMatch: () => {},
      onRestartMatch: () => {},
      onToggleCamera: () => {},
      onTogglePause: () => {},
      onToggleMute: () => false,
      onSelectCarColor: () => {},
      onToggleGraphicsQuality: () => 'high',
    });

    const driftBtn = root.querySelector('[data-drift]') as HTMLButtonElement;
    expect(driftBtn).not.toBeNull();

    const makePointerEvt = (type: string, pointerId: number) => {
      const evt = new Event(type, { bubbles: true });
      Object.defineProperty(evt, 'pointerId', { value: pointerId });
      return evt;
    };

    driftBtn.dispatchEvent(makePointerEvt('pointerdown', 4));
    expect(driftBtn.classList.contains('pressed')).toBe(true);
    expect(input.poll(() => {}, () => {}).driftHeld).toBe(true);

    window.dispatchEvent(new Event('blur'));
    expect(driftBtn.classList.contains('pressed')).toBe(false);
    expect(input.poll(() => {}, () => {}).driftHeld).toBe(false);

    // Re-engaging drift with a new pointer must work
    driftBtn.dispatchEvent(makePointerEvt('pointerdown', 5));
    expect(driftBtn.classList.contains('pressed')).toBe(true);

    // Jump button flips dynamically to FLIP when player canFlip is true
    const jumpBtn = root.querySelector('[data-jump]') as HTMLButtonElement;
    hud.render(
      {
        phase: 'PLAYING',
        timeRemainingSec: 200,
        overtimeElapsedSec: 0,
        isOvertime: false,
        isPaused: false,
        scoreBlue: 0,
        scoreOrange: 0,
        countdownValue: 0,
        lastScorerTeam: null,
        lastGoalByHuman: false,
        humanGoals: 0,
        ballCamEnabled: true,
      },
      50,
      true,
    );
    expect(jumpBtn.textContent).toContain('FLIP');
    expect(jumpBtn.classList.contains('flip-ready')).toBe(true);

    hud.dispose();
    input.dispose();
  });
});
