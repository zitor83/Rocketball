import type { Team } from '../types/game';
import type { AdaptiveLevel } from './AdaptiveQuality';

/**
 * Pure helpers for the visual-impact session. Keeping the maths here (and
 * out of SceneRenderer) lets it be unit-tested without a WebGL context.
 */

/** Vertical crowd-wave offset for one spectator at a given phase/time. */
export function crowdWaveOffset(phase: number, timeSec: number, amplitude: number): number {
  if (amplitude <= 0) return 0;
  // Two travelling waves so the stands do not move as one solid block.
  const wave = Math.sin(phase * 2.1 - timeSec * 2.4) + 0.45 * Math.sin(phase * 5.3 - timeSec * 3.7);
  return Math.max(0, wave) * amplitude;
}

/** LED board message shown for a few seconds after a goal. */
export function ledGoalMessage(team: Team): string {
  return team === 'blue' ? '¡GOL AZUL!' : '¡GOL NARANJA!';
}

/**
 * How much of the optional particle work survives at each adaptive level.
 * Level 2 has already shed bloom; level 3+ is the manual "normal" ceiling
 * and below, where trails/smoke/confetti stop entirely.
 */
export function effectsScaleForLevel(level: AdaptiveLevel): number {
  if (level <= 1) return 1;
  if (level === 2) return 0.6;
  return 0;
}

/** Whether animated stadium dressing (LED scroll, crowd wave) runs. */
export function stadiumAnimationEnabled(level: AdaptiveLevel): boolean {
  return level < 3;
}

/** Chromatic-aberration offset: zero at cruising speed, capped when boosting. */
export function chromaticIntensityForSpeed(speed: number, boosting: boolean): number {
  const speedPart = Math.max(0, speed - 20) * 0.00012;
  const boostPart = boosting ? 0.0009 : 0;
  return Math.min(0.0035, speedPart + boostPart);
}

/**
 * Brake-light emissive intensity inferred from longitudinal speed change,
 * so no gameplay state has to change: hard deceleration or reversing
 * lights the tail lamps up.
 */
export function brakeLightIntensity(prevForwardSpeed: number, forwardSpeed: number, dt: number): number {
  if (dt <= 0) return 0.8;
  const accel = (forwardSpeed - prevForwardSpeed) / dt;
  const braking = (forwardSpeed > 1 && accel < -16) || forwardSpeed < -0.5;
  return braking ? 2.4 : 0.8;
}

export interface WallImpact {
  x: number;
  y: number;
  z: number;
  startSec: number;
}

const MAX_WALL_IMPACTS = 4;
export const WALL_IMPACT_LIFE_SEC = 0.9;

/**
 * Fixed-size ring buffer of recent wall impacts feeding the wall shader
 * uniforms. Reuses slots so impacts never allocate.
 */
export class WallImpactTracker {
  private readonly impacts: WallImpact[] = Array.from({ length: MAX_WALL_IMPACTS }, () => ({
    x: 0,
    y: -100,
    z: 0,
    startSec: -WALL_IMPACT_LIFE_SEC,
  }));
  private cursor = 0;
  private lastRecordSec = Number.NEGATIVE_INFINITY;

  /** Records an impact unless one was recorded very recently. Returns true if stored. */
  record(x: number, y: number, z: number, nowSec: number, minGapSec = 0.22): boolean {
    if (nowSec - this.lastRecordSec < minGapSec) return false;
    const slot = this.impacts[this.cursor % MAX_WALL_IMPACTS];
    this.cursor += 1;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.startSec = nowSec;
    this.lastRecordSec = nowSec;
    return true;
  }

  /** Snapshot for shader uniforms: [x, y, z, ageSec] per slot, age clamped. */
  uniformData(nowSec: number): Array<[number, number, number, number]> {
    return this.impacts.map((impact) => [
      impact.x,
      impact.y,
      impact.z,
      Math.min(WALL_IMPACT_LIFE_SEC, Math.max(0, nowSec - impact.startSec)),
    ]);
  }

  /** Strongest live impact strength 0..1 at a time (for tests / tuning). */
  strengthAt(nowSec: number): number {
    let best = 0;
    for (const impact of this.impacts) {
      const age = nowSec - impact.startSec;
      if (age >= 0 && age < WALL_IMPACT_LIFE_SEC) {
        best = Math.max(best, 1 - age / WALL_IMPACT_LIFE_SEC);
      }
    }
    return best;
  }
}
