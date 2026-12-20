import { describe, expect, it } from 'vitest';
import { BotTeamCoordinator } from '../src/ai/BotAI';
import type { BallState, CarState } from '../src/types/game';

function mockCar(
  id: string,
  team: 'blue' | 'orange',
  isHuman: boolean,
  x: number,
  z: number,
  yaw = 0,
): CarState {
  return {
    id,
    label: id,
    team,
    isHuman,
    position: { x, y: 0.65, z },
    velocity: { x: 0, y: 0, z: 0 },
    yaw,
    steerAngle: 0,
    boost: 50,
    isGrounded: true,
    canFlip: false,
    isFlipping: false,
    flipProgress: 0,
    isBoosting: false,
    role: 'SUPPORT',
  };
}

describe('BotTeamCoordinator 3v3 AI', () => {
  const ball: BallState = {
    position: { x: 0, y: 2.2, z: 10 },
    velocity: { x: 0, y: 0, z: 0 },
    angularVelocity: { x: 0, y: 0, z: 0 },
  };

  it('assigns all 3 distinct roles to Orange bots and complementary roles to Lucas teammates', () => {
    const ai = new BotTeamCoordinator();
    const cars: CarState[] = [
      mockCar('b0', 'blue', true, 0, 7),
      mockCar('b1', 'blue', false, -10, -15),
      mockCar('b2', 'blue', false, 2, -42),
      mockCar('o0', 'orange', false, 0, 15, Math.PI),
      mockCar('o1', 'orange', false, 14, 28, Math.PI),
      mockCar('o2', 'orange', false, 0, 46, Math.PI),
    ];
    ai.updateRolesAndComputeInputs(cars, ball, [], 0.3);
    const roles = ai.getAssignedRoles();

    const orangeRoles = new Set([roles.get('o0'), roles.get('o1'), roles.get('o2')]);
    expect(orangeRoles).toEqual(new Set(['STRIKER', 'SUPPORT', 'GOALIE']));

    const blueBotRoles = new Set([roles.get('b1'), roles.get('b2')]);
    expect(blueBotRoles).toEqual(new Set(['SUPPORT', 'GOALIE']));
  });

  it('triggers reverse unstuck maneuver when a bot stays below 1.5 m/s for over 1.0 second', () => {
    const ai = new BotTeamCoordinator();
    const stuckBot = mockCar('o0', 'orange', false, 33.5, 0, 0);
    const other1 = mockCar('o1', 'orange', false, -10, 20, Math.PI);
    const other2 = mockCar('o2', 'orange', false, 0, 45, Math.PI);
    let out = ai.updateRolesAndComputeInputs([stuckBot, other1, other2], ball, [], 0.6);
    out = ai.updateRolesAndComputeInputs([stuckBot, other1, other2], ball, [], 0.6);
    expect(out.get('o0')!.throttle).toBeLessThan(0);
  });
});
