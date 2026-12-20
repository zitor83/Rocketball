import * as THREE from 'three';

export const GLB_WHEEL_NAMES = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'] as const;

const X_AXIS = new THREE.Vector3(1, 0, 0);

/**
 * Composes a wheel's base orientation with its roll angle.
 *
 * The GLB wheel groups carry a base rotation of -90 degrees on X (their
 * children are modelled in a different plane). Writing rotation.x = roll
 * directly, as the procedural car does, would erase that base orientation
 * and leave the wheels visibly wrong even when parked. Rolling happens
 * around the axle (parent-space X), so the roll premultiplies the base.
 */
export function composeWheelRollQuaternion(
  base: THREE.Quaternion,
  rollAngle: number,
): THREE.Quaternion {
  const roll = new THREE.Quaternion().setFromAxisAngle(X_AXIS, rollAngle);
  return roll.multiply(base);
}

export interface PreparedGlbWheels {
  rollingMeshes: THREE.Object3D[];
  wheelFLPivot?: THREE.Object3D;
  wheelFRPivot?: THREE.Object3D;
}

/**
 * Prepares the GLB wheel groups for animation: stores each wheel's base
 * quaternion so syncState can compose roll on top of it, and wraps the two
 * front wheels in steering pivots (the GLB has none, unlike the procedural
 * car) so they can yaw with the steering input.
 */
export function prepareGlbWheels(root: THREE.Object3D): PreparedGlbWheels {
  const wheels = new Map<string, THREE.Object3D>();
  root.traverse((obj) => {
    if ((GLB_WHEEL_NAMES as readonly string[]).includes(obj.name)) {
      wheels.set(obj.name, obj);
    }
  });

  const rollingMeshes: THREE.Object3D[] = [];
  let wheelFLPivot: THREE.Object3D | undefined;
  let wheelFRPivot: THREE.Object3D | undefined;

  for (const name of GLB_WHEEL_NAMES) {
    const wheel = wheels.get(name);
    if (!wheel) continue;
    wheel.userData.baseQuaternion = wheel.quaternion.clone();
    rollingMeshes.push(wheel);

    if ((name === 'wheel_fl' || name === 'wheel_fr') && wheel.parent) {
      const pivot = new THREE.Group();
      pivot.name = name === 'wheel_fl' ? 'wheelFLPivot' : 'wheelFRPivot';
      pivot.position.copy(wheel.position);
      wheel.parent.add(pivot);
      pivot.add(wheel);
      wheel.position.set(0, 0, 0);
      if (name === 'wheel_fl') wheelFLPivot = pivot;
      else wheelFRPivot = pivot;
    }
  }

  return { rollingMeshes, wheelFLPivot, wheelFRPivot };
}

/** Applies a roll angle, preserving any stored GLB base orientation. */
export function applyWheelRoll(wheel: THREE.Object3D, rollAngle: number): void {
  const base = wheel.userData.baseQuaternion as THREE.Quaternion | undefined;
  if (base) {
    wheel.quaternion.copy(composeWheelRollQuaternion(base, rollAngle));
  } else {
    wheel.rotation.x = rollAngle;
  }
}

/**
 * Frees geometries and materials of a car mesh being replaced (procedural
 * fallback swapped for the GLB). Shared geometries flagged with
 * userData.sharedGeometry (the cached procedural shell) and textures
 * (material.dispose does not touch them) are left alone.
 */
export function disposeCarMeshGroup(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (!obj.geometry.userData.sharedGeometry) {
        obj.geometry.dispose();
      }
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const material of materials) material.dispose();
    }
  });
}
