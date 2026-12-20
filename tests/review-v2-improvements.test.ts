// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ArenaWorld } from '../src/physics/ArenaWorld';
import { CarEntity, registerCarBallImpulses } from '../src/physics/CarPhysics';
import { BoostSystem } from '../src/gameplay/BoostSystem';
import { MatchController } from '../src/gameplay/MatchController';
import { buildCarMeshGroup } from '../src/render/SceneRenderer';
import { InputManager } from '../src/input/InputManager';
import { HudOverlay } from '../src/ui/HudOverlay';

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

describe('Review v2 improvements (120Hz jump, dribbling, PBR, training mode)', () => {
  it('exposes physical ball quaternion in ArenaWorld.getBallState()', () => {
    const arena = new ArenaWorld();
    arena.ballBody.quaternion.setFromEuler(0.4, 0.7, 0.2);
    const state = arena.getBallState();
    expect(state.quaternion).toBeDefined();
    expect(state.quaternion!.w).toBeCloseTo(arena.ballBody.quaternion.w, 5);
    expect(state.quaternion!.y).toBeCloseTo(arena.ballBody.quaternion.y, 5);
  });

  it('allows soft dribble touches at low speed without forced 12 m/s clears', () => {
    const arena = new ArenaWorld();
    const car = new CarEntity(arena, { id: 'b0', label: 'Lucas', team: 'blue', isHuman: true, x: 0, z: -4.2, yaw: 0 });
    const onTouch = vi.fn();
    registerCarBallImpulses(arena, [car], onTouch);

    // Gentle nudge (~2.5 m/s)
    arena.ballBody.position.set(0, 2.2, 0);
    car.body.velocity.set(0, 0, 2.5);
    for (let i = 0; i < 40; i++) {
      car.update({ throttle: 0.1, steer: 0, jumpPressed: false, boostHeld: false }, 1 / 60, true);
      arena.step(1 / 60);
      if (onTouch.mock.calls.length > 0) break;
    }

    expect(onTouch).toHaveBeenCalled();
    const speed = Math.hypot(arena.ballBody.velocity.x, arena.ballBody.velocity.z);
    expect(speed).toBeLessThan(8.5);
  });

  it('uses MeshPhysicalMaterial with clearcoat for glossy car paint', () => {
    const mesh = buildCarMeshGroup('blue', true);
    const paint = mesh.userData.paintMat as THREE.MeshPhysicalMaterial;
    expect(paint).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(paint.clearcoat).toBeGreaterThanOrEqual(0.8);
  });

  it('supports training mode lifecycle: startTraining, resetTrainingBall and returnToMenu', () => {
    const arena = new ArenaWorld();
    const cars = createRoster(arena);
    const boostSys = new BoostSystem();
    const match = new MatchController(arena, cars, boostSys) as MatchController & {
      startTraining: () => void;
      resetTrainingBall: () => void;
      returnToMenu: () => void;
    };

    match.startTraining();
    let snap = match.getSnapshot() as ReturnType<MatchController['getSnapshot']> & { mode?: string };
    expect(snap.phase).toBe('PLAYING');
    expect(snap.mode).toBe('training');
    expect(cars[0].boost).toBe(100);

    // Ball moved far away; resetTrainingBall restores positions immediately
    arena.ballBody.position.set(20, 4, 35);
    cars[0].body.position.set(-15, 0.65, 22);
    match.resetTrainingBall();
    expect(arena.ballBody.position.x).toBeCloseTo(0, 4);
    expect(arena.ballBody.position.z).toBeCloseTo(0, 4);
    expect(cars[0].body.position.z).toBeCloseTo(-20, 4);
    expect(cars[0].boost).toBe(100);

    // Goal in training celebrates briefly then keeps playing (never finishes match)
    arena.ballBody.position.set(0, 2.2, 53);
    match.update(1 / 60);
    expect(match.getSnapshot().phase).toBe('GOAL_SCORED');
    match.update(2.0);
    expect(match.getSnapshot().phase).toBe('PLAYING');

    match.returnToMenu();
    snap = match.getSnapshot() as ReturnType<MatchController['getSnapshot']> & { mode?: string };
    expect(snap.phase).toBe('MENU');
  });

  it('renders training, reset-ball and return-to-menu buttons in HudOverlay', () => {
    const root = document.createElement('div');
    const input = new InputManager();
    const onStartTraining = vi.fn();
    const onResetTrainingBall = vi.fn();
    const onReturnToMenu = vi.fn();

    const hud = new HudOverlay(root, input, {
      onStartMatch: () => {},
      onRestartMatch: () => {},
      onToggleCamera: () => {},
      onTogglePause: () => {},
      onToggleMute: () => false,
      onSelectCarColor: () => {},
      onToggleGraphicsQuality: () => 'high',
      onStartTraining,
      onResetTrainingBall,
      onReturnToMenu,
    } as never);

    const trainBtn = root.querySelector('[data-training]') as HTMLButtonElement;
    expect(trainBtn).not.toBeNull();
    trainBtn.click();
    expect(onStartTraining).toHaveBeenCalledTimes(1);

    const resetBtn = root.querySelector('[data-reset-ball]') as HTMLButtonElement;
    expect(resetBtn).not.toBeNull();
    resetBtn.click();
    expect(onResetTrainingBall).toHaveBeenCalledTimes(1);

    const menuBtn = root.querySelector('[data-menu]') as HTMLButtonElement;
    expect(menuBtn).not.toBeNull();
    menuBtn.click();
    expect(onReturnToMenu).toHaveBeenCalledTimes(1);

    hud.render(
      {
        phase: 'PLAYING',
        mode: 'training',
        timeRemainingSec: 300,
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
      } as never,
      100,
      false,
    );
    expect(root.textContent).toContain('ENTRENAMIENTO');
    expect(resetBtn.classList.contains('hidden')).toBe(false);

    hud.dispose();
    input.dispose();
  });
});
