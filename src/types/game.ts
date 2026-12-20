export type Team = 'blue' | 'orange';

export type GameMode = 'match' | 'training';

export type GraphicsQuality = 'high' | 'normal';

export type AIRole = 'STRIKER' | 'SUPPORT' | 'GOALIE';

export type MatchPhase =
  | 'MENU'
  | 'KICKOFF'
  | 'PLAYING'
  | 'GOAL_SCORED'
  | 'OVERTIME'
  | 'FINISHED';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CarInput {
  throttle: number; // -1..1
  steer: number; // -1..1 (+1 = turn left in right-handed Y-up yaw)
  jumpPressed: boolean;
  boostHeld: boolean;
  driftHeld?: boolean;
}

export interface CarState {
  id: string;
  label: string;
  team: Team;
  isHuman: boolean;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  steerAngle: number;
  boost: number;
  isGrounded: boolean;
  canFlip: boolean;
  isFlipping: boolean;
  flipProgress: number; // 0..1
  isBoosting: boolean;
  role: AIRole;
}

export interface BallState {
  position: Vec3;
  velocity: Vec3;
  angularVelocity: Vec3;
  quaternion?: { x: number; y: number; z: number; w: number };
}

export interface BoostPadState {
  id: string;
  x: number;
  z: number;
  isBig: boolean;
  active: boolean;
  respawnTimer: number;
}

export interface MatchSnapshot {
  phase: MatchPhase;
  mode?: GameMode;
  timeRemainingSec: number;
  overtimeElapsedSec: number;
  isOvertime: boolean;
  isPaused: boolean;
  scoreBlue: number;
  scoreOrange: number;
  countdownValue: number;
  lastScorerTeam: Team | null;
  lastGoalByHuman: boolean;
  humanGoals: number;
  ballCamEnabled: boolean;
}
