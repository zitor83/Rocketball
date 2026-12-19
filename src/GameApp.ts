import { BotTeamCoordinator } from './ai/BotAI';
import { SoundFX } from './audio/SoundFX';
import { KICKOFF_SLOTS } from './config/constants';
import { BoostSystem } from './gameplay/BoostSystem';
import { MatchController } from './gameplay/MatchController';
import { InputManager } from './input/InputManager';
import { ArenaWorld } from './physics/ArenaWorld';
import { CarEntity, registerCarBallImpulses } from './physics/CarPhysics';
import { CameraRig } from './render/CameraRig';
import { SceneRenderer } from './render/SceneRenderer';
import type { MatchSnapshot } from './types/game';
import { HudOverlay } from './ui/HudOverlay';

export class GameApp {
  private readonly arena: ArenaWorld;
  private readonly cars: CarEntity[];
  private readonly humanCar: CarEntity;
  private readonly boostSystem: BoostSystem;
  private readonly match: MatchController;
  private readonly ai: BotTeamCoordinator;
  private readonly input: InputManager;
  private readonly cameraRig: CameraRig;
  private readonly renderer: SceneRenderer;
  private readonly sfx: SoundFX;
  private readonly hud: HudOverlay;

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private readonly onResizeBound: () => void;

  constructor(private readonly root: HTMLElement) {
    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'game-canvas-wrap';
    root.appendChild(canvasWrap);

    this.arena = new ArenaWorld();
    this.cars = this.createCars();
    this.humanCar = this.cars[0];
    this.boostSystem = new BoostSystem();
    this.ai = new BotTeamCoordinator();
    this.input = new InputManager();
    this.cameraRig = new CameraRig();
    this.sfx = new SoundFX();
    this.renderer = new SceneRenderer(canvasWrap);

    this.match = new MatchController(this.arena, this.cars, this.boostSystem, {
      onCountdownTick: (_value, isGo) => {
        this.sfx.playCountdownBeep(isGo);
      },
      onGoalScored: (team) => {
        this.sfx.playGoalHorn();
        this.renderer.triggerGoalExplosionFX(team);
      },
    });

    registerCarBallImpulses(this.arena, this.cars, (car, intensity) => {
      this.match.recordBallTouch(car);
      this.sfx.playBallHit(intensity);
    });

    this.hud = new HudOverlay(root, this.input, {
      onStartMatch: () => this.handleStartMatch(),
      onRestartMatch: () => this.handleStartMatch(),
      onToggleCamera: () => this.toggleCamera(),
      onTogglePause: () => this.togglePause(),
      onToggleMute: () => {
        const next = !this.sfx.isMuted();
        this.sfx.setMuted(next);
        return next;
      },
    });

    this.onResizeBound = () => {
      this.renderer.resize(this.root.clientWidth, this.root.clientHeight);
    };
    window.addEventListener('resize', this.onResizeBound);
  }

  private createCars(): CarEntity[] {
    const blueLabels = ['Lucas', 'Rayo', 'Escudo'];
    const orangeLabels = ['Fuego', 'Cometa', 'Muro'];
    const cars: CarEntity[] = [];

    blueLabels.forEach((label, idx) => {
      const slot = KICKOFF_SLOTS[idx];
      cars.push(
        new CarEntity(this.arena, {
          id: `blue-${idx}`,
          label,
          team: 'blue',
          isHuman: idx === 0,
          x: slot.x,
          z: slot.z,
          yaw: slot.yaw,
        }),
      );
    });

    orangeLabels.forEach((label, idx) => {
      const slot = KICKOFF_SLOTS[idx];
      cars.push(
        new CarEntity(this.arena, {
          id: `orange-${idx}`,
          label,
          team: 'orange',
          isHuman: false,
          x: -slot.x,
          z: -slot.z,
          yaw: slot.yaw + Math.PI,
        }),
      );
    });

    return cars;
  }

  private handleStartMatch(): void {
    this.sfx.unlock();
    this.requestFullscreenIfPossible();
    this.input.resetAllInputs();
    this.match.startMatch();
    this.cameraRig.reset(this.humanCar.yaw);
  }

  private requestFullscreenIfPossible(): void {
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    if (!document.fullscreenElement) {
      if (typeof el.requestFullscreen === 'function') {
        void el.requestFullscreen().catch(() => {});
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        void el.webkitRequestFullscreen();
      }
    }
  }

  private toggleCamera(): void {
    const snap = this.match.getSnapshot();
    this.match.setBallCam(!snap.ballCamEnabled);
  }

  private togglePause(): void {
    this.match.togglePause();
    this.input.resetAllInputs();
    this.sfx.setBoostLoop(false);
  }

  tickSimulation(dt: number): MatchSnapshot {
    const humanInput = this.input.poll(
      () => this.toggleCamera(),
      () => this.togglePause(),
    );

    const beforeSnap = this.match.getSnapshot();
    const canMove = this.match.canCarsMove();

    if (!beforeSnap.isPaused && beforeSnap.phase !== 'MENU' && beforeSnap.phase !== 'FINISHED') {
      const carStates = this.cars.map((c) => c.getState());
      const ballState = this.arena.getBallState();
      const padStates = this.boostSystem.getPads();

      const botInputs = this.ai.updateRolesAndComputeInputs(carStates, ballState, padStates, dt);
      const assignedRoles = this.ai.getAssignedRoles();

      if (canMove && humanInput.jumpPressed) {
        this.sfx.playJump();
      }

      for (const car of this.cars) {
        car.role = assignedRoles.get(car.id) ?? car.role;
        const cmd = car.isHuman
          ? humanInput
          : (botInputs.get(car.id) ?? {
              throttle: 0,
              steer: 0,
              jumpPressed: false,
              boostHeld: false,
            });
        car.update(cmd, dt, canMove);
      }

      this.arena.step(dt);
      if (canMove) {
        this.boostSystem.update(this.cars, dt, (car, isBig) => {
          if (car.isHuman) {
            this.sfx.playBoostPickup(isBig);
          }
        });
      }
      this.match.update(dt);
    }

    const afterSnap = this.match.getSnapshot();
    const humanState = this.humanCar.getState();
    this.sfx.setBoostLoop(canMove && !afterSnap.isPaused && humanState.isBoosting);

    const ballState = this.arena.getBallState();
    const cameraPose = this.cameraRig.computePose(
      humanState,
      ballState,
      afterSnap.ballCamEnabled,
      dt,
    );

    this.renderer.syncState(
      this.cars.map((c) => c.getState()),
      ballState,
      this.boostSystem.getPads(),
      cameraPose,
      dt,
    );
    this.renderer.render();
    this.hud.render(afterSnap, humanState.boost);

    return afterSnap;
  }

  start(): void {
    this.lastFrameMs = performance.now();
    const loop = (nowMs: number) => {
      const dt = Math.min(0.1, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      this.tickSimulation(dt);
      this.rafId = window.requestAnimationFrame(loop);
    };
    this.rafId = window.requestAnimationFrame(loop);
  }

  dispose(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResizeBound);
    this.input.dispose();
    this.sfx.dispose();
    this.renderer.dispose();
  }
}
