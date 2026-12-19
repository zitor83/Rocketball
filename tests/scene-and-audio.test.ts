import { describe, expect, it } from 'vitest';
import { SoundFX } from '../src/audio/SoundFX';
import { buildCarMeshGroup, computeBallShadowScale } from '../src/render/SceneRenderer';

describe('SceneRenderer helpers & SoundFX safety', () => {
  it('builds low-poly car mesh hierarchy and scales ball ground ring inversely with height', () => {
    const mesh = buildCarMeshGroup('blue', true);
    expect(mesh.children.length).toBeGreaterThanOrEqual(6);
    expect(computeBallShadowScale(2.2)).toBeGreaterThan(computeBallShadowScale(12.0));
  });

  it('operates SoundFX safely in headless environments and toggles mute state', () => {
    const sfx = new SoundFX();
    expect(() => {
      sfx.unlock();
      sfx.playCountdownBeep(false);
      sfx.playJump();
      sfx.playGoalHorn();
    }).not.toThrow();
    sfx.setMuted(true);
    expect(sfx.isMuted()).toBe(true);
  });
});
