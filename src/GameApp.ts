import * as CANNON from 'cannon-es';
import { BotTeamCoordinator } from './ai/BotAI';
import { SoundFX } from './audio/SoundFX';
import {
  CAR,
  FIXED_DT,
  getCarColorPreset,
  KICKOFF_SLOTS,
  MAX_FRAME_DT,
  MAX_SUBSTEPS,
} from './config/constants';
import { BoostSystem } from './gameplay/BoostSystem';
import { MatchController } from './gameplay/MatchController';
import { InputManager } from './input/InputManager';
import { ArenaWorld } from './physics/ArenaWorld';
import { CarEntity, registerCarBallImpulses } from './physics/CarPhysics';
import { CameraRig } from './render/CameraRig';
import { SceneRenderer } from './render/SceneRenderer';
import type { GraphicsQuality, MatchSnapshot } from './types/game';
import { HudOverlay } from './ui/HudOverlay';

const STORAGE_COLOR_KEY = 'rocketball_car_color';
const STORAGE_GFX_KEY = 'rocketball_graphics_quality';

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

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
  private simAccumulator = 0;
  private queuedJump = false;
  private prevPhase = 'MENU';
  private graphicsQuality: GraphicsQuality;
  private menuOrbitAngle = 0;
  private unbindResetJump: (() => void) | null = null;
  private readonly onResizeBound: () => void;
  private readonly onTrainingKeyBound: (e: KeyboardEvent) => void;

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

    const savedColor = getCarColorPreset(readStorage(STORAGE_COLOR_KEY) ?? 'blue');
    this.graphicsQuality = readStorage(STORAGE_GFX_KEY) === 'normal' ? 'normal' : 'high';
    this.renderer.setHumanCarColor(savedColor.body, savedColor.accent);
    this.renderer.setGraphicsQuality(this.graphicsQuality);

    this.match = new MatchController(this.arena, this.cars, this.boostSystem, {
      onCountdownTick: (_value, isGo) => {
        this.sfx.playCountdownBeep(isGo);
      },
      onGoalScored: (team) => {
        this.sfx.playGoalHorn();
        this.renderer.triggerGoalExplosionFX(team);
        try {
          navigator.vibrate?.(35);
        } catch {
          // Ignore unsupported haptics
        }
      },
    });

    registerCarBallImpulses(this.arena, this.cars, (car, intensity) => {
      this.match.recordBallTouch(car);
      this.sfx.playBallHit(intensity);
      this.renderer.setLastBallTouchTeam(car.team);
      this.renderer.triggerBallHitSparks(this.arena.ballBody.position, car.team);
    });

    this.hud = new HudOverlay(
      root,
      this.input,
      {
        onStartMatch: () => this.handleStartMatch(),
        onStartTraining: () => this.handleStartTraining(),
        onResetTrainingBall: () => this.handleResetTrainingBall(),
        onReturnToMenu: () => this.handleReturnToMenu(),
        onRestartMatch: () => this.handleRestart(),
        onToggleCamera: () => this.toggleCamera(),
        onTogglePause: () => this.togglePause(),
        onToggleMute: () => {
          const next = !this.sfx.isMuted();
          this.sfx.setMuted(next);
          return next;
        },
        onSelectCarColor: (colorId) => {
          const preset = getCarColorPreset(colorId);
          writeStorage(STORAGE_COLOR_KEY, preset.id);
          this.renderer.setHumanCarColor(preset.body, preset.accent);
        },
        onToggleGraphicsQuality: () => {
          this.graphicsQuality = this.graphicsQuality === 'high' ? 'normal' : 'high';
          writeStorage(STORAGE_GFX_KEY, this.graphicsQuality);
          this.renderer.setGraphicsQuality(this.graphicsQuality);
          return this.graphicsQuality;
        },
      },
      {
        initialColorId: savedColor.id,
        initialGraphicsQuality: this.graphicsQuality,
      },
    );

    this.onResizeBound = () => {
      this.renderer.resize(this.root.clientWidth, this.root.clientHeight);
    };
    window.addEventListener('resize', this.onResizeBound);

    this.onTrainingKeyBound = (e: KeyboardEvent) => {
      if (e.code === 'KeyR' && !e.repeat && this.match.getSnapshot().mode === 'training') {
        this.handleResetTrainingBall();
      }
    };
    window.addEventListener('keydown', this.onTrainingKeyBound);

    this.unbindResetJump = this.input.onReset(() => {
      this.queuedJump = false;
    });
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

  private setBotsActive(active: boolean): void {
    for (const car of this.cars) {
      if (car.isHuman) continue;
      if (active) {
        car.body.type = CANNON.Body.DYNAMIC;
        car.body.mass = CAR.mass;
        car.body.updateMassProperties();
        car.body.collisionResponse = true;
      } else {
        car.body.type = CANNON.Body.STATIC;
        car.body.mass = 0;
        car.body.updateMassProperties();
        car.body.collisionResponse = false;
        car.body.position.set(0, -40, 0);
        car.body.velocity.set(0, 0, 0);
        car.body.angularVelocity.set(0, 0, 0);
      }
    }
  }

  private handleStartMatch(): void {
    this.sfx.unlock();
    this.requestFullscreenIfPossible();
    this.input.resetAllInputs();
    this.queuedJump = false;
    this.ai.reset();
    this.simAccumulator = 0;
    this.setBotsActive(true);
    this.renderer.setLastBallTouchTeam(null);
    this.match.startMatch();
    this.cameraRig.reset(this.humanCar.yaw);
  }

  private handleStartTraining(): void {
    this.sfx.unlock();
    this.requestFullscreenIfPossible();
    this.input.resetAllInputs();
    this.queuedJump = false;
    this.ai.reset();
    this.simAccumulator = 0;
    this.setBotsActive(false);
    this.renderer.setLastBallTouchTeam(null);
    this.match.startTraining();
    this.cameraRig.reset(this.humanCar.yaw);
  }

  private handleResetTrainingBall(): void {
    this.queuedJump = false;
    this.renderer.setLastBallTouchTeam(null);
    this.match.resetTrainingBall();
    this.cameraRig.reset(this.humanCar.yaw);
  }

  private handleReturnToMenu(): void {
    this.input.resetAllInputs();
    this.queuedJump = false;
    this.sfx.setBoostLoop(false);
    this.setBotsActive(true);
    this.renderer.setLastBallTouchTeam(null);
    this.match.returnToMenu();
  }

  private handleRestart(): void {
    if (this.match.getSnapshot().mode === 'training') {
      this.handleStartTraining();
    } else {
      this.handleStartMatch();
    }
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
    this.queuedJump = false;
    this.sfx.setBoostLoop(false);
  }

  tickSimulation(dt: number): MatchSnapshot {
    const safeDt = Math.max(0, Math.min(dt, MAX_FRAME_DT));
    const humanInput = this.input.poll(
      () => this.toggleCamera(),
      () => this.togglePause(),
    );

    // Queue jump edge across frames so 120 Hz displays never drop a tap between 60 Hz physics steps
    if (humanInput.jumpPressed) {
      this.queuedJump = true;
    }

    const beforeSnap = this.match.getSnapshot();
    const isTraining = beforeSnap.mode === 'training';
    if (beforeSnap.phase === 'KICKOFF' && this.prevPhase !== 'KICKOFF') {
      this.ai.reset();
      this.queuedJump = false;
      this.renderer.setLastBallTouchTeam(null);
    }
    this.prevPhase = beforeSnap.phase;

    if (!beforeSnap.isPaused && beforeSnap.phase !== 'MENU' && beforeSnap.phase !== 'FINISHED') {
      this.simAccumulator += safeDt;
      let steps = 0;

      while (this.simAccumulator >= FIXED_DT - 1e-6 && steps < MAX_SUBSTEPS) {
        const snapNow = this.match.getSnapshot();
        const canMove = this.match.canCarsMove();
        if (snapNow.isPaused || snapNow.phase === 'FINISHED') break;

        if (canMove) {
          const consumeJump = this.queuedJump;
          this.queuedJump = false;

          if (consumeJump) {
            this.sfx.playJump();
            try {
              navigator.vibrate?.(12);
            } catch {
              // Ignore unsupported haptics
            }
          }

          const stepHumanInput = { ...humanInput, jumpPressed: consumeJump };

          if (isTraining) {
            this.humanCar.update(stepHumanInput, FIXED_DT, true);
            if (!stepHumanInput.boostHeld) {
              this.humanCar.boost = Math.min(100, this.humanCar.boost + 20 * FIXED_DT);
            }
            this.arena.step(FIXED_DT);
            this.boostSystem.update([this.humanCar], FIXED_DT, (_car, isBig) => {
              this.sfx.playBoostPickup(isBig);
            });
          } else {
            const carStates = this.cars.map((c) => c.getState());
            const ballState = this.arena.getBallState();
            const padStates = this.boostSystem.getPads();
            const botInputs = this.ai.updateRolesAndComputeInputs(
              carStates,
              ballState,
              padStates,
              FIXED_DT,
            );
            const assignedRoles = this.ai.getAssignedRoles();

            for (const car of this.cars) {
              car.role = assignedRoles.get(car.id) ?? car.role;
              const cmd = car.isHuman
                ? stepHumanInput
                : (botInputs.get(car.id) ?? {
                    throttle: 0,
                    steer: 0,
                    jumpPressed: false,
                    boostHeld: false,
                  });
              car.update(cmd, FIXED_DT, true);
            }

            this.arena.step(FIXED_DT);
            this.boostSystem.update(this.cars, FIXED_DT, (car, isBig) => {
              if (car.isHuman) {
                this.sfx.playBoostPickup(isBig);
              }
            });
          }
        } else {
          // Kickoff countdown: freeze cars, discard stray jumps, and never advance AI stuck timers
          this.queuedJump = false;
          for (const car of this.cars) {
            car.update(
              { throttle: 0, steer: 0, jumpPressed: false, boostHeld: false },
              FIXED_DT,
              false,
            );
          }
        }

        this.match.update(FIXED_DT);
        if (this.match.getSnapshot().phase === 'KICKOFF' && this.prevPhase !== 'KICKOFF') {
          this.ai.reset();
          this.renderer.setLastBallTouchTeam(null);
        }
        this.prevPhase = this.match.getSnapshot().phase;
        this.simAccumulator -= FIXED_DT;
        steps += 1;
      }

      if (steps === MAX_SUBSTEPS && this.simAccumulator > FIXED_DT) {
        this.simAccumulator = 0;
      }
    }

    const afterSnap = this.match.getSnapshot();
    const humanState = this.humanCar.getState();
    this.sfx.setBoostLoop(this.match.canCarsMove() && !afterSnap.isPaused && humanState.isBoosting);

    const ballState = this.arena.getBallState();
    let cameraPose;
    if (afterSnap.phase === 'MENU') {
      // Gentle showroom orbit around Lucas's car so color changes preview live
      this.menuOrbitAngle += safeDt * 0.45;
      const dist = 10.5;
      cameraPose = {
        position: {
          x: humanState.position.x + Math.sin(this.menuOrbitAngle) * dist,
          y: 4.1,
          z: humanState.position.z + Math.cos(this.menuOrbitAngle) * dist,
        },
        lookAt: {
          x: humanState.position.x,
          y: 1.1,
          z: humanState.position.z,
        },
      };
    } else {
      cameraPose = this.cameraRig.computePose(
        humanState,
        ballState,
        afterSnap.ballCamEnabled,
        safeDt,
      );
    }

    const visibleCars =
      afterSnap.mode === 'training' ? [humanState] : this.cars.map((c) => c.getState());
    this.renderer.syncState(
      visibleCars,
      ballState,
      this.boostSystem.getPads(),
      cameraPose,
      safeDt,
    );
    this.renderer.render();
    this.hud.render(afterSnap, humanState.boost, humanState.canFlip);

    return afterSnap;
  }

  start(): void {
    this.lastFrameMs = performance.now();
    const loop = (nowMs: number) => {
      const frameMs = nowMs - this.lastFrameMs;
      // Adaptive quality needs the real frame time, not the capped sim dt
      this.renderer.noteFrameTime(frameMs, nowMs);
      const dt = Math.min(MAX_FRAME_DT, Math.max(0.001, frameMs / 1000));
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
    window.removeEventListener('keydown', this.onTrainingKeyBound);
    this.unbindResetJump?.();
    this.unbindResetJump = null;
    this.hud.dispose();
    this.input.dispose();
    this.sfx.dispose();
    this.renderer.dispose();
  }
}
