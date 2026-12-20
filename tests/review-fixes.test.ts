// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { ArenaWorld } from '../src/physics/ArenaWorld';
import { BotTeamCoordinator } from '../src/ai/BotAI';
import { InputManager } from '../src/input/InputManager';
import { HudOverlay } from '../src/ui/HudOverlay';
import type { BallState, CarState } from '../src/types/game';

function mockCar(
  id: string,
  team: 'blue' | 'orange',
  x: number,
  z: number,
  yaw = 0,
): CarState {
  return {
    id,
    label: id,
    team,
    isHuman: false,
    position: { x, y: 0.65, z },
    velocity: { x: 0, y: 0, z: 0 },
    yaw,
    steerAngle: 0,
    boost: 33,
    isGrounded: true,
    canFlip: false,
    isFlipping: false,
    flipProgress: 0,
    isBoosting: false,
    role: 'SUPPORT',
  };
}

describe('Final review critical & important fixes', () => {
  it('Critical #2: ignores unrelated pointercancel on window so active touch boost and keyboard stay alive', () => {
    const input = new InputManager();
    input.setTouchStick(0, 1);
    input.setTouchBoost(true);

    // Simulate a stray third finger being cancelled on window
    window.dispatchEvent(new Event('pointercancel'));

    const state = input.poll(() => {}, () => {});
    expect(state.throttle).toBe(1);
    expect(state.boostHeld).toBe(true);
    input.dispose();
  });

  it('Critical #1: unlocks joystick and boost pointers when resetTouchControls runs (blur/pause/finish)', () => {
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

    const boostBtn = root.querySelector('[data-boost]') as HTMLButtonElement;
    const makePointerEvt = (type: string, pointerId: number) => {
      const evt = new Event(type, { bubbles: true });
      Object.defineProperty(evt, 'pointerId', { value: pointerId });
      return evt;
    };

    boostBtn.dispatchEvent(makePointerEvt('pointerdown', 1));
    expect(boostBtn.classList.contains('pressed')).toBe(true);

    // App pauses / blurs without pointerup firing
    window.dispatchEvent(new Event('blur'));
    expect(boostBtn.classList.contains('pressed')).toBe(false);

    // Next touch with a different pointerId MUST work (not permanently locked!)
    boostBtn.dispatchEvent(makePointerEvt('pointerdown', 2));
    expect(boostBtn.classList.contains('pressed')).toBe(true);
    expect(input.poll(() => {}, () => {}).boostHeld).toBe(true);

    hud.dispose?.();
    input.dispose();
  });

  it('Important #1: detects fast 48 m/s shot inside goal via substep callback before it bounces back out', () => {
    const arena = new ArenaWorld();
    arena.ballBody.position.set(0, 2.2, 51.4);
    arena.ballBody.velocity.set(0, 0, 48);

    const onSubstepGoal = vi.fn();
    // 3 substeps at 1/60s = 0.05s: enters > 52.2 and bounces back inside before end of 0.08s
    arena.step(0.08, onSubstepGoal);
    expect(onSubstepGoal).toHaveBeenCalledWith('blue');
  });

  it('Important #2: BotTeamCoordinator.reset() clears stuck reverse timers so bots accelerate forward at kickoff', () => {
    const ai = new BotTeamCoordinator();
    const ball: BallState = {
      position: { x: 0, y: 2.2, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    };
    const bot = mockCar('b1', 'blue', 0, -20, 0);
    // Drive stuck timer over 1.0s
    ai.updateRolesAndComputeInputs([bot], ball, [], 1.1);
    expect(ai.updateRolesAndComputeInputs([bot], ball, [], 0.05).get('b1')!.throttle).toBeLessThan(0);

    // Reset on kickoff
    ai.reset();
    expect(ai.updateRolesAndComputeInputs([bot], ball, [], 1 / 60).get('b1')!.throttle).toBeGreaterThan(0);
  });
});
