import { describe, expect, it } from 'vitest';
import {
  ARENA,
  BALL,
  BOOST_PAD_LAYOUT,
  CAR,
  KICKOFF_SLOTS,
  MATCH,
} from '../src/config/constants';

describe('Game constants specification', () => {
  it('matches stadium, ball, car and match spec values', () => {
    expect(ARENA).toMatchObject({
      length: 100,
      width: 68,
      height: 18,
      goalWidth: 16,
      goalHeight: 6.5,
      goalDepth: 5,
    });
    expect(BALL).toMatchObject({
      radius: 2.2,
      maxSpeed: 48,
      groundAirThresholdY: 2.35,
    });
    expect(CAR).toMatchObject({
      maxSpeed: 24,
      boostMaxSpeed: 34,
      reverseMaxSpeed: 12,
      jumpSpeed: 9.5,
      flipImpulse: 11,
    });
    expect(MATCH.durationSec).toBe(300);
  });

  it('defines 6 big boost pads, 12 small boost pads and 3 kickoff slots inside arena bounds', () => {
    expect(KICKOFF_SLOTS).toHaveLength(3);
    expect(BOOST_PAD_LAYOUT).toHaveLength(18);
    expect(BOOST_PAD_LAYOUT.filter((p) => p.isBig)).toHaveLength(6);
    expect(BOOST_PAD_LAYOUT.filter((p) => !p.isBig)).toHaveLength(12);
    for (const pad of BOOST_PAD_LAYOUT) {
      expect(Math.abs(pad.x)).toBeLessThan(ARENA.halfWidth);
      expect(Math.abs(pad.z)).toBeLessThan(ARENA.halfLength);
    }
  });
});
