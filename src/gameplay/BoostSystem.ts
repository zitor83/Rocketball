import { BOOST, BOOST_PAD_LAYOUT } from '../config/constants';
import type { CarEntity } from '../physics/CarPhysics';
import type { BoostPadState } from '../types/game';

export class BoostSystem {
  private pads: BoostPadState[] = [];

  constructor() {
    this.resetAll();
  }

  resetAll(): void {
    this.pads = BOOST_PAD_LAYOUT.map((def) => ({
      id: def.id,
      x: def.x,
      z: def.z,
      isBig: def.isBig,
      active: true,
      respawnTimer: 0,
    }));
  }

  update(
    cars: CarEntity[],
    dt: number,
    onPickup?: (car: CarEntity, isBig: boolean) => void,
  ): void {
    const rSq = BOOST.pickupRadius * BOOST.pickupRadius;

    for (const pad of this.pads) {
      if (!pad.active) {
        pad.respawnTimer -= dt;
        if (pad.respawnTimer <= 0) {
          pad.active = true;
          pad.respawnTimer = 0;
        }
        continue;
      }

      for (const car of cars) {
        if (car.boost >= BOOST.max) continue;
        const dx = car.body.position.x - pad.x;
        const dz = car.body.position.z - pad.z;
        if (dx * dx + dz * dz <= rSq) {
          const amount = pad.isBig ? BOOST.bigAmount : BOOST.smallAmount;
          car.boost = Math.min(BOOST.max, car.boost + amount);
          pad.active = false;
          pad.respawnTimer = pad.isBig ? BOOST.bigRespawnSec : BOOST.smallRespawnSec;
          onPickup?.(car, pad.isBig);
          break;
        }
      }
    }
  }

  getPads(): BoostPadState[] {
    return this.pads.map((p) => ({ ...p }));
  }
}
