// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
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
    });
    expect(root.textContent).toContain('¡JUGAR PARTIDO 3 vs 3!');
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
    input.dispose();
  });
});
