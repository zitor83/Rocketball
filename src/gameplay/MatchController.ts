import { BALL, BOOST, KICKOFF_SLOTS, MATCH } from '../config/constants';
import { ArenaWorld, detectGoal } from '../physics/ArenaWorld';
import type { CarEntity } from '../physics/CarPhysics';
import type { BoostSystem } from './BoostSystem';
import type { GameMode, MatchPhase, MatchSnapshot, Team } from '../types/game';

export interface MatchCallbacks {
  onCountdownTick?: (value: number, isGo: boolean) => void;
  onGoalScored?: (team: Team, byHuman: boolean) => void;
  onMatchFinished?: () => void;
}

export class MatchController {
  private mode: GameMode = 'match';
  private phase: MatchPhase = 'MENU';
  private timeRemainingSec: number = MATCH.durationSec;
  private overtimeElapsedSec = 0;
  private isOvertime = false;
  private isPaused = false;
  private scoreBlue = 0;
  private scoreOrange = 0;
  private countdownTimer = 0;
  private lastAnnouncedCountdown = -1;
  private celebrationTimer = 0;
  private kickoffIndex = 0;
  private lastScorerTeam: Team | null = null;
  private lastGoalByHuman = false;
  private lastBlueToucher: CarEntity | null = null;
  private humanGoals = 0;
  private ballCamEnabled = true;

  constructor(
    private readonly arena: ArenaWorld,
    private readonly cars: CarEntity[],
    private readonly boostSystem: BoostSystem,
    private readonly callbacks: MatchCallbacks = {},
  ) {
    this.setupKickoffPositions();
  }

  startMatch(): void {
    this.mode = 'match';
    this.scoreBlue = 0;
    this.scoreOrange = 0;
    this.humanGoals = 0;
    this.timeRemainingSec = MATCH.durationSec;
    this.overtimeElapsedSec = 0;
    this.isOvertime = false;
    this.isPaused = false;
    this.lastScorerTeam = null;
    this.lastGoalByHuman = false;
    this.lastBlueToucher = null;
    this.kickoffIndex = 0;
    this.enterKickoff();
  }

  startTraining(): void {
    this.mode = 'training';
    this.scoreBlue = 0;
    this.scoreOrange = 0;
    this.humanGoals = 0;
    this.timeRemainingSec = MATCH.durationSec;
    this.overtimeElapsedSec = 0;
    this.isOvertime = false;
    this.isPaused = false;
    this.lastScorerTeam = null;
    this.lastGoalByHuman = false;
    this.lastBlueToucher = null;
    this.phase = 'PLAYING';
    this.resetTrainingBall();
  }

  resetTrainingBall(): void {
    this.boostSystem.resetAll();
    this.arena.resetBall({ x: 0, y: BALL.kickoffY, z: 0 });
    const human = this.cars.find((c) => c.isHuman);
    if (human) {
      human.reset(0, -20, 0, BOOST.max);
    }
    this.phase = 'PLAYING';
  }

  returnToMenu(): void {
    this.mode = 'match';
    this.phase = 'MENU';
    this.isPaused = false;
    this.isOvertime = false;
    this.timeRemainingSec = MATCH.durationSec;
    this.overtimeElapsedSec = 0;
    this.lastScorerTeam = null;
    this.lastGoalByHuman = false;
    this.lastBlueToucher = null;
    this.setupKickoffPositions();
  }

  private enterKickoff(): void {
    this.phase = 'KICKOFF';
    this.countdownTimer = MATCH.kickoffCountdownSec;
    this.lastAnnouncedCountdown = MATCH.kickoffCountdownSec + 1;
    this.lastBlueToucher = null;
    this.boostSystem.resetAll();
    this.setupKickoffPositions();
  }

  private setupKickoffPositions(): void {
    this.arena.resetBall({ x: 0, y: BALL.kickoffY, z: 0 });
    const blueCars = this.cars.filter((c) => c.team === 'blue');
    const orangeCars = this.cars.filter((c) => c.team === 'orange');

    blueCars.forEach((car, idx) => {
      const slot = KICKOFF_SLOTS[(idx + this.kickoffIndex) % KICKOFF_SLOTS.length];
      car.reset(slot.x, slot.z, slot.yaw, BOOST.initial);
    });

    orangeCars.forEach((car, idx) => {
      const slot = KICKOFF_SLOTS[(idx + this.kickoffIndex) % KICKOFF_SLOTS.length];
      car.reset(-slot.x, -slot.z, slot.yaw + Math.PI, BOOST.initial);
    });
  }

  togglePause(): void {
    if (this.phase === 'MENU' || this.phase === 'FINISHED') return;
    this.isPaused = !this.isPaused;
  }

  setBallCam(enabled: boolean): void {
    this.ballCamEnabled = enabled;
  }

  recordBallTouch(car: CarEntity): void {
    if (car.team === 'blue') {
      this.lastBlueToucher = car;
    }
  }

  canCarsMove(): boolean {
    if (this.isPaused) return false;
    return this.phase === 'PLAYING' || this.phase === 'OVERTIME' || this.phase === 'GOAL_SCORED';
  }

  update(dt: number): void {
    if (this.isPaused || this.phase === 'MENU' || this.phase === 'FINISHED') {
      return;
    }

    if (this.phase === 'KICKOFF') {
      this.countdownTimer -= dt;
      const ceilSec = Math.ceil(this.countdownTimer);
      if (ceilSec >= 1 && ceilSec < this.lastAnnouncedCountdown) {
        this.lastAnnouncedCountdown = ceilSec;
        this.callbacks.onCountdownTick?.(ceilSec, false);
      }
      if (this.countdownTimer <= 0) {
        this.phase = this.isOvertime ? 'OVERTIME' : 'PLAYING';
        this.countdownTimer = 0;
        this.callbacks.onCountdownTick?.(0, true);
      }
      return;
    }

    if (this.phase === 'GOAL_SCORED') {
      this.celebrationTimer -= dt;
      if (this.celebrationTimer <= 0) {
        this.advanceAfterGoal();
      }
      return;
    }

    // Check goal first (even on the exact buzzer frame!)
    const scorer = detectGoal(this.arena.ballBody.position);
    if (scorer !== null) {
      this.handleGoal(scorer);
      return;
    }

    if (this.phase === 'PLAYING' && this.mode === 'match') {
      this.timeRemainingSec = Math.max(0, this.timeRemainingSec - dt);
      if (this.timeRemainingSec === 0) {
        const ballOnGround = this.arena.ballBody.position.y <= BALL.groundAirThresholdY;
        if (ballOnGround) {
          this.handleRegulationEnd();
        }
      }
    } else if (this.phase === 'OVERTIME') {
      this.overtimeElapsedSec += dt;
    }
  }

  private handleGoal(scorer: Team): void {
    if (scorer === 'blue') {
      this.scoreBlue += 1;
      this.lastGoalByHuman = Boolean(this.lastBlueToucher?.isHuman);
      if (this.lastGoalByHuman) {
        this.humanGoals += 1;
      }
    } else {
      this.scoreOrange += 1;
      this.lastGoalByHuman = false;
    }

    this.lastScorerTeam = scorer;
    this.phase = 'GOAL_SCORED';
    this.celebrationTimer = this.mode === 'training' ? 1.5 : MATCH.goalCelebrationSec;
    this.arena.applyGoalExplosion(
      scorer,
      this.mode === 'training' ? this.cars.filter((c) => c.isHuman).map((c) => c.body) : this.cars.map((c) => c.body),
    );
    this.callbacks.onGoalScored?.(scorer, this.lastGoalByHuman);
  }

  private handleRegulationEnd(): void {
    if (this.scoreBlue === this.scoreOrange) {
      this.isOvertime = true;
      this.kickoffIndex += 1;
      this.enterKickoff();
    } else {
      this.phase = 'FINISHED';
      this.callbacks.onMatchFinished?.();
    }
  }

  private advanceAfterGoal(): void {
    if (this.mode === 'training') {
      this.resetTrainingBall();
      return;
    }
    if (this.isOvertime) {
      this.phase = 'FINISHED';
      this.callbacks.onMatchFinished?.();
      return;
    }
    if (this.timeRemainingSec === 0) {
      this.handleRegulationEnd();
      return;
    }
    this.kickoffIndex += 1;
    this.enterKickoff();
  }

  getSnapshot(): MatchSnapshot {
    return {
      phase: this.phase,
      mode: this.mode,
      timeRemainingSec: this.timeRemainingSec,
      overtimeElapsedSec: this.overtimeElapsedSec,
      isOvertime: this.isOvertime,
      isPaused: this.isPaused,
      scoreBlue: this.scoreBlue,
      scoreOrange: this.scoreOrange,
      countdownValue: this.phase === 'KICKOFF' ? Math.max(1, Math.ceil(this.countdownTimer)) : 0,
      lastScorerTeam: this.lastScorerTeam,
      lastGoalByHuman: this.lastGoalByHuman,
      humanGoals: this.humanGoals,
      ballCamEnabled: this.ballCamEnabled,
    };
  }
}
