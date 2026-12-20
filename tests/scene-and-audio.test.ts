import { describe, expect, it } from 'vitest';
import { SoundFX } from '../src/audio/SoundFX';
import { CAR_COLOR_PRESETS, getCarColorPreset } from '../src/config/constants';
import { buildCarMeshGroup, computeBallShadowScale } from '../src/render/SceneRenderer';

describe('SceneRenderer helpers & SoundFX safety', () => {
  it('defines 6 car color presets with safe fallback to blue', () => {
    expect(CAR_COLOR_PRESETS).toHaveLength(6);
    expect(getCarColorPreset('gold').name).toBe('Amarillo Rayo');
    expect(getCarColorPreset('unknown-id').id).toBe('blue');
  });

  it('builds sculpted car mesh with custom color, steerable front wheels, tail lights and blob shadow', () => {
    const preset = getCarColorPreset('gold');
    const mesh = buildCarMeshGroup('blue', true, {
      body: preset.body,
      accent: preset.accent,
    });
    expect(mesh.getObjectByName('bodyPivot')).toBeDefined();
    expect(mesh.getObjectByName('wheelFLPivot')).toBeDefined();
    expect(mesh.getObjectByName('wheelFRPivot')).toBeDefined();
    expect(mesh.getObjectByName('carBlobShadow')).toBeDefined();
    expect(mesh.getObjectByName('playerMarker')).toBeDefined();
    expect(mesh.userData.paintMat.color.getHex()).toBe(preset.body);
    expect(mesh.userData.accentMat.color.getHex()).toBe(preset.accent);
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
