export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.1;
export const MAX_SUBSTEPS = 3;

export const ARENA = {
  length: 100,
  width: 68,
  height: 18,
  halfLength: 50,
  halfWidth: 34,
  goalWidth: 16,
  goalHalfWidth: 8,
  goalHeight: 6.5,
  goalDepth: 5,
  cornerChamfer: 10,
  floorChamfer: 1.5,
  cameraMarginX: 32.5,
  cameraMarginZ: 48.5,
} as const;

export const BALL = {
  radius: 2.2,
  mass: 1.0,
  restitution: 0.78,
  linearDamping: 0.15,
  angularDamping: 0.2,
  maxSpeed: 48,
  goalTriggerZ: ARENA.halfLength + 2.2, // 52.2 m
  groundAirThresholdY: 2.35,
  kickoffY: 2.2,
} as const;

export const CAR = {
  length: 4.2,
  width: 2.2,
  height: 1.3,
  mass: 15.0,
  maxSpeed: 24,
  acceleration: 32,
  boostMaxSpeed: 34,
  boostAcceleration: 50,
  reverseMaxSpeed: 12,
  reverseAcceleration: 24,
  brakeDeceleration: 58,
  maxTurnRate: 2.85,
  minTurnRate: 1.05,
  driftTurnMultiplier: 1.65,
  normalLateralGrip: 11.0,
  driftLateralGrip: 3.2,
  jumpSpeed: 9.5,
  flipImpulse: 11,
  flipWindowSec: 1.2,
  flipDurationSec: 0.45,
  coyoteTimeSec: 0.12,
  jumpBufferSec: 0.12,
  airBoostForwardAccel: 14,
  airBoostVerticalAccel: 12,
  ballTouchCooldownSec: 0.08,
  ballHitUpBias: 0.18,
  ballHitFlipMultiplier: 1.25,
} as const;

export const BOOST = {
  max: 100,
  initial: 33,
  consumptionPerSec: 33,
  bigAmount: 100,
  smallAmount: 12,
  bigRespawnSec: 10,
  smallRespawnSec: 4,
  pickupRadius: 2.8,
} as const;

/**
 * Tunable visual-impact values (stadium environment, LED boards, crowd,
 * wall shader, car presence lights and particles). Jose: if something
 * glows too much or too little on screen, these are the knobs.
 */
export const VISUAL = {
  /** scene.environmentIntensity for the procedural stadium environment. */
  environmentIntensity: 0.62,
  /** Brightness multiplier of the floodlight strips inside the env scene. */
  envFloodlightGain: 6.0,
  /** Blue/orange rim directional intensities (no shadows). */
  rimLightBlue: 0.55,
  rimLightOrange: 0.4,
  /** LED board scroll speed in texture repeats per second. */
  ledScrollSpeed: 0.045,
  /** Seconds the LED boards show the goal message. */
  ledGoalMessageSec: 2.6,
  /** Crowd wave amplitude in metres at full quality. */
  crowdWaveAmplitude: 0.34,
  /** Floodlight glow sprite opacity / size. */
  floodlightGlowOpacity: 0.32,
  floodlightGlowScale: 11,
  /** Wall shader: base opacity scale and fresnel edge strength. */
  wallBaseOpacity: 0.35,
  wallFresnelStrength: 0.38,
  wallImpactStrength: 0.85,
  /** Under-car team glow opacity (additive plane). */
  underGlowOpacity: 0.5,
  /** Headlight / tail-light emissive intensities (tail rises when braking). */
  headlightIntensity: 1.5,
  /** Goal flash point-light peak intensity and confetti count scale. */
  goalFlashIntensity: 260,
  /** Vignette strength of the final shader pass (0 = off). */
  vignetteStrength: 0.22,
} as const;

export const MATCH = {
  durationSec: 300, // 05:00
  kickoffCountdownSec: 3,
  goalCelebrationSec: 2.5,
  finalCountdownWarningSec: 10,
} as const;

export const KICKOFF_SLOTS = [
  // Two diagonal attackers and one rear support/goalie (defined for blue; orange mirrors Z and yaw)
  { x: -12, z: -22, yaw: Math.atan2(12, 22) },
  { x: 12, z: -22, yaw: Math.atan2(-12, 22) },
  { x: 0, z: -36, yaw: 0 },
] as const;

export interface BoostPadDef {
  id: string;
  x: number;
  z: number;
  isBig: boolean;
}

export interface CarColorPreset {
  id: string;
  name: string;
  body: number;
  accent: number;
  swatch: string;
}

export const CAR_COLOR_PRESETS: readonly CarColorPreset[] = [
  { id: 'blue', name: 'Azul Turbo', body: 0x1e90ff, accent: 0x00e5ff, swatch: '#1e90ff' },
  { id: 'gold', name: 'Amarillo Rayo', body: 0xffc400, accent: 0x111827, swatch: '#ffc400' },
  { id: 'cyan', name: 'Cian Neón', body: 0x00d4ff, accent: 0xffffff, swatch: '#00d4ff' },
  { id: 'green', name: 'Verde Lima', body: 0x22c55e, accent: 0xbef264, swatch: '#22c55e' },
  { id: 'purple', name: 'Morado Galaxia', body: 0x9333ea, accent: 0xf472b6, swatch: '#9333ea' },
  { id: 'crimson', name: 'Rojo Fuego', body: 0xef4444, accent: 0xfacc15, swatch: '#ef4444' },
];

export function getCarColorPreset(id: string): CarColorPreset {
  return CAR_COLOR_PRESETS.find((p) => p.id === id) ?? CAR_COLOR_PRESETS[0];
}

export const BOOST_PAD_LAYOUT: readonly BoostPadDef[] = [
  // 6 big pads (+100, 10s respawn)
  { id: 'big-nw', x: -28, z: -40, isBig: true },
  { id: 'big-ne', x: 28, z: -40, isBig: true },
  { id: 'big-sw', x: -28, z: 40, isBig: true },
  { id: 'big-se', x: 28, z: 40, isBig: true },
  { id: 'big-mid-w', x: -29, z: 0, isBig: true },
  { id: 'big-mid-e', x: 29, z: 0, isBig: true },
  // 12 small pads (+12, 4s respawn) — symmetric center lane & box fronts
  { id: 'sm-b-c1', x: 0, z: -40, isBig: false },
  { id: 'sm-b-l2', x: -11, z: -28, isBig: false },
  { id: 'sm-b-r2', x: 11, z: -28, isBig: false },
  { id: 'sm-b-c2', x: 0, z: -28, isBig: false },
  { id: 'sm-b-l1', x: -11, z: -14, isBig: false },
  { id: 'sm-b-r1', x: 11, z: -14, isBig: false },
  { id: 'sm-o-l1', x: -11, z: 14, isBig: false },
  { id: 'sm-o-r1', x: 11, z: 14, isBig: false },
  { id: 'sm-o-l2', x: -11, z: 28, isBig: false },
  { id: 'sm-o-r2', x: 11, z: 28, isBig: false },
  { id: 'sm-o-c2', x: 0, z: 28, isBig: false },
  { id: 'sm-o-c1', x: 0, z: 40, isBig: false },
];
