import type { GraphicsQuality } from '../types/game';

/**
 * Adaptive quality levels, cheapest last. Downgrading sheds load in the
 * order DPR -> bloom -> shadows, the reverse of how much each one costs
 * versus how much it is missed.
 *   0: DPR 1.50, bloom, shadows  (manual "high" ceiling)
 *   1: DPR 1.25, bloom, shadows
 *   2: DPR 1.25, shadows
 *   3: DPR 1.25                 (manual "normal" ceiling)
 *   4: DPR 1.00
 */
export type AdaptiveLevel = 0 | 1 | 2 | 3 | 4;

export interface AdaptiveSettings {
  dprCap: number;
  bloom: boolean;
  shadows: boolean;
  shadowMapSize: number;
}

export function ceilingLevelFor(quality: GraphicsQuality): AdaptiveLevel {
  return quality === 'high' ? 0 : 3;
}

export function settingsForLevel(level: AdaptiveLevel): AdaptiveSettings {
  return {
    dprCap: level === 0 ? 1.5 : level === 4 ? 1.0 : 1.25,
    bloom: level < 2,
    shadows: level < 3,
    shadowMapSize: level === 0 ? 2048 : 1024,
  };
}

const WINDOW_MS = 2000;
const MIN_SAMPLES = 30;
const WARMUP_MS = 2000;
const DOWNGRADE_COOLDOWN_MS = 3000;
const UPGRADE_COOLDOWN_MS = 10000;
const GOOD_WINDOWS_TO_UPGRADE = 3;
const DOWNGRADE_BELOW_FPS = 45;
const UPGRADE_ABOVE_FPS = 58;
const MAX_FRAME_MS = 250;

/**
 * Pure FPS monitor with hysteresis: it only ever sheds one level at a time,
 * waits between changes, and needs several consecutive good windows before
 * climbing back, so quality does not oscillate around a threshold. The
 * manual high/normal choice acts as a ceiling: the monitor can go below it
 * under load but never above it, and a manual change resets it.
 */
export class AdaptiveQualityController {
  private ceiling: AdaptiveLevel;
  private currentLevel: AdaptiveLevel;
  private windowStartMs: number | null = null;
  private windowFrameMs = 0;
  private windowSamples = 0;
  private goodWindows = 0;
  private lastChangeMs = Number.NEGATIVE_INFINITY;
  private warmupUntilMs = Number.NEGATIVE_INFINITY;

  constructor(quality: GraphicsQuality = 'high') {
    this.ceiling = ceilingLevelFor(quality);
    this.currentLevel = this.ceiling;
  }

  get level(): AdaptiveLevel {
    return this.currentLevel;
  }

  reset(quality: GraphicsQuality, nowMs: number): void {
    this.ceiling = ceilingLevelFor(quality);
    this.currentLevel = this.ceiling;
    this.windowStartMs = null;
    this.windowFrameMs = 0;
    this.windowSamples = 0;
    this.goodWindows = 0;
    this.lastChangeMs = nowMs;
    // Ignore the first moments (model load, shader compile) after a reset.
    this.warmupUntilMs = nowMs + WARMUP_MS;
  }

  /** Feeds one frame duration; returns true when the level changed. */
  update(frameMs: number, nowMs: number): boolean {
    if (frameMs <= 0 || frameMs > MAX_FRAME_MS || nowMs < this.warmupUntilMs) {
      // Tab switch / hitch / warmup: do not poison the average.
      this.windowStartMs = null;
      this.windowFrameMs = 0;
      this.windowSamples = 0;
      return false;
    }

    if (this.windowStartMs === null) this.windowStartMs = nowMs;
    this.windowFrameMs += frameMs;
    this.windowSamples += 1;

    if (nowMs - this.windowStartMs < WINDOW_MS || this.windowSamples < MIN_SAMPLES) {
      return false;
    }

    const avgFps = 1000 / (this.windowFrameMs / this.windowSamples);
    this.windowStartMs = null;
    this.windowFrameMs = 0;
    this.windowSamples = 0;

    if (avgFps < DOWNGRADE_BELOW_FPS) {
      this.goodWindows = 0;
      if (this.currentLevel < 4 && nowMs - this.lastChangeMs >= DOWNGRADE_COOLDOWN_MS) {
        this.currentLevel = (this.currentLevel + 1) as AdaptiveLevel;
        this.lastChangeMs = nowMs;
        return true;
      }
      return false;
    }

    if (avgFps > UPGRADE_ABOVE_FPS) {
      this.goodWindows += 1;
      if (
        this.currentLevel > this.ceiling &&
        this.goodWindows >= GOOD_WINDOWS_TO_UPGRADE &&
        nowMs - this.lastChangeMs >= UPGRADE_COOLDOWN_MS
      ) {
        this.currentLevel = (this.currentLevel - 1) as AdaptiveLevel;
        this.lastChangeMs = nowMs;
        this.goodWindows = 0;
        return true;
      }
      return false;
    }

    this.goodWindows = 0;
    return false;
  }
}
