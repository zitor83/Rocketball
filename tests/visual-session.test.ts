import { describe, expect, it } from 'vitest';
import { VISUAL } from '../src/config/constants';
import {
  WallImpactTracker,
  brakeLightIntensity,
  chromaticIntensityForSpeed,
  crowdWaveOffset,
  effectsScaleForLevel,
  ledGoalMessage,
  stadiumAnimationEnabled,
} from '../src/render/visualFx';

describe('visual session helpers', () => {
  it('crowd wave is bounded, non-negative and off at zero amplitude', () => {
    expect(crowdWaveOffset(1.2, 3.4, 0)).toBe(0);
    for (let phase = 0; phase < 20; phase += 0.7) {
      for (let t = 0; t < 10; t += 0.9) {
        const offset = crowdWaveOffset(phase, t, 0.34);
        expect(offset).toBeGreaterThanOrEqual(0);
        expect(offset).toBeLessThanOrEqual(0.34 * 1.45 + 1e-9);
      }
    }
    // Neighbouring spectators are not all at the same height (a wave, not a lift)
    const heights = [0, 1, 2, 3, 4].map((phase) => crowdWaveOffset(phase, 1.5, 0.34));
    expect(new Set(heights.map((h) => h.toFixed(4))).size).toBeGreaterThan(2);
  });

  it('LED goal message names the scoring team', () => {
    expect(ledGoalMessage('blue')).toContain('AZUL');
    expect(ledGoalMessage('orange')).toContain('NARANJA');
  });

  it('effects shed with the adaptive quality ladder', () => {
    expect(effectsScaleForLevel(0)).toBe(1);
    expect(effectsScaleForLevel(1)).toBe(1);
    expect(effectsScaleForLevel(2)).toBeLessThan(1);
    expect(effectsScaleForLevel(2)).toBeGreaterThan(0);
    expect(effectsScaleForLevel(3)).toBe(0);
    expect(effectsScaleForLevel(4)).toBe(0);
    expect(stadiumAnimationEnabled(0)).toBe(true);
    expect(stadiumAnimationEnabled(2)).toBe(true);
    expect(stadiumAnimationEnabled(3)).toBe(false);
    expect(stadiumAnimationEnabled(4)).toBe(false);
  });

  it('chromatic aberration is zero cruising and capped boosting', () => {
    expect(chromaticIntensityForSpeed(10, false)).toBe(0);
    expect(chromaticIntensityForSpeed(20, false)).toBe(0);
    expect(chromaticIntensityForSpeed(24, false)).toBeGreaterThan(0);
    expect(chromaticIntensityForSpeed(34, true)).toBeLessThanOrEqual(0.0035);
    expect(chromaticIntensityForSpeed(200, true)).toBe(0.0035);
  });

  it('brake lights rise on hard deceleration and reversing only', () => {
    expect(brakeLightIntensity(20, 19.8, 1 / 60)).toBe(0.8);
    expect(brakeLightIntensity(20, 18.5, 1 / 60)).toBe(2.4);
    expect(brakeLightIntensity(0, -3, 1 / 60)).toBe(2.4);
    expect(brakeLightIntensity(0, 8, 1 / 60)).toBe(0.8);
    expect(brakeLightIntensity(10, 0, 0)).toBe(0.8);
  });

  it('wall impacts ring-buffer, throttle and decay', () => {
    const tracker = new WallImpactTracker();
    expect(tracker.strengthAt(0)).toBe(0);
    expect(tracker.record(34, 3, 0, 10)).toBe(true);
    // Too soon after the previous impact: throttled
    expect(tracker.record(34, 3, 5, 10.1)).toBe(false);
    expect(tracker.record(-34, 4, 0, 10.3)).toBe(true);
    expect(tracker.strengthAt(10.3)).toBe(1);
    expect(tracker.strengthAt(10.75)).toBeGreaterThan(0);
    expect(tracker.strengthAt(10.75)).toBeLessThan(1);
    expect(tracker.strengthAt(12)).toBe(0);

    const data = tracker.uniformData(10.3);
    expect(data).toHaveLength(4);
    // Ages are clamped to the impact lifetime for the shader
    for (const [, , , age] of data) {
      expect(age).toBeGreaterThanOrEqual(0);
      expect(age).toBeLessThanOrEqual(0.9);
    }
    // Oldest slots wrap around instead of growing
    for (let i = 0; i < 10; i++) tracker.record(i, 1, i, 11 + i * 0.3);
    expect(tracker.uniformData(20)).toHaveLength(4);
  });

  it('keeps wall opacity and fresnel subtle so action stays clear', () => {
    expect(VISUAL.wallBaseOpacity).toBeLessThanOrEqual(0.45);
    expect(VISUAL.wallFresnelStrength).toBeLessThanOrEqual(0.45);
  });
});
