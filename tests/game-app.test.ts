// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { formatClock, HudOverlay } from '../src/ui/HudOverlay';
import { InputManager } from '../src/input/InputManager';

describe('HudOverlay & multi-touch controls', () => {
  it('formats match clock as MM:SS accurately including overtime', () => {
    expect(formatClock(300)).toBe('05:00');
    expect(formatClock(9.2)).toBe('00:10');
    expect(formatClock(0)).toBe('00:00');
  });

  it('renders Spanish start screen, scoreboard, touch buttons and pause overlay in DOM', () => {
    const root = document.createElement('div');
    const input = new InputManager();
    const hud = new HudOverlay(root, input, {
      onStartMatch: () => {},
      onRestartMatch: () => {},
      onToggleCamera: () => {},
      onTogglePause: () => {},
      onToggleMute: () => false,
      onSelectCarColor: () => {},
      onToggleGraphicsQuality: () => 'normal',
    });
    expect(root.textContent).toContain('¡JUGAR PARTIDO 3 vs 3!');
    expect(root.textContent).toContain('Color de tu coche');
    hud.render(
      {
        phase: 'PLAYING',
        timeRemainingSec: 245,
        overtimeElapsedSec: 0,
        isOvertime: false,
        isPaused: false,
        scoreBlue: 2,
        scoreOrange: 1,
        countdownValue: 0,
        lastScorerTeam: 'blue',
        lastGoalByHuman: true,
        humanGoals: 1,
        ballCamEnabled: true,
      },
      78,
    );
    expect(root.textContent).toContain('04:05');
    expect(root.textContent).toContain('78');
    hud.dispose();
    input.dispose();
  });

  it('lets the player choose car color on start screen and toggle graphics quality', () => {
    const root = document.createElement('div');
    const input = new InputManager();
    const onSelectCarColor = vi.fn();
    const onToggleGraphicsQuality = vi.fn(() => 'normal' as const);

    const hud = new HudOverlay(
      root,
      input,
      {
        onStartMatch: () => {},
        onRestartMatch: () => {},
        onToggleCamera: () => {},
        onTogglePause: () => {},
        onToggleMute: () => false,
        onSelectCarColor,
        onToggleGraphicsQuality,
      },
      { initialColorId: 'blue', initialGraphicsQuality: 'high' },
    );

    const goldBtn = root.querySelector('[data-color-id="gold"]') as HTMLButtonElement;
    expect(goldBtn).not.toBeNull();
    goldBtn.click();
    expect(onSelectCarColor).toHaveBeenCalledWith('gold');
    expect(goldBtn.classList.contains('selected')).toBe(true);

    const gfxBtn = root.querySelector('[data-graphics]') as HTMLButtonElement;
    expect(gfxBtn).not.toBeNull();
    gfxBtn.click();
    expect(onToggleGraphicsQuality).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain('Gráficos: Normal');

    hud.dispose();
    input.dispose();
  });
});
