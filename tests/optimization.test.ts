import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  AdaptiveQualityController,
  ceilingLevelFor,
  settingsForLevel,
} from '../src/render/AdaptiveQuality';
import {
  applyWheelRoll,
  composeWheelRollQuaternion,
  disposeCarMeshGroup,
  prepareGlbWheels,
} from '../src/render/carWheels';

describe('GLB wheel orientation', () => {
  it('preserves the -90 degree base orientation at zero roll', () => {
    const base = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      -Math.PI / 2,
    );
    const atRest = composeWheelRollQuaternion(base, 0);
    expect(atRest.angleTo(base)).toBeCloseTo(0);

    // Rolling +90 degrees cancels the base rotation exactly
    const rolled = composeWheelRollQuaternion(base, Math.PI / 2);
    expect(rolled.angleTo(new THREE.Quaternion())).toBeCloseTo(0);

    // A full turn returns to the base orientation
    const fullTurn = composeWheelRollQuaternion(base, Math.PI * 2);
    expect(fullTurn.angleTo(base)).toBeCloseTo(0);
  });

  it('wraps front GLB wheels in steering pivots without moving them', () => {
    const root = new THREE.Group();
    const positions: Record<string, THREE.Vector3> = {
      wheel_fl: new THREE.Vector3(-0.84, 0.36, -1.16),
      wheel_fr: new THREE.Vector3(0.83, 0.36, -1.15),
      wheel_rl: new THREE.Vector3(-0.82, 0.36, 1.49),
      wheel_rr: new THREE.Vector3(0.82, 0.36, 1.5),
    };
    for (const [name, position] of Object.entries(positions)) {
      const wheel = new THREE.Group();
      wheel.name = name;
      wheel.position.copy(position);
      wheel.rotation.x = -Math.PI / 2;
      root.add(wheel);
    }

    const { rollingMeshes, wheelFLPivot, wheelFRPivot } = prepareGlbWheels(root);
    expect(rollingMeshes).toHaveLength(4);
    expect(wheelFLPivot).toBeDefined();
    expect(wheelFRPivot).toBeDefined();
    expect(wheelFLPivot!.position.toArray()).toEqual(positions.wheel_fl.toArray());
    expect(wheelFRPivot!.position.toArray()).toEqual(positions.wheel_fr.toArray());

    // Rear wheels stay direct children; front wheels live inside pivots
    expect(root.getObjectByName('wheel_rl')!.parent).toBe(root);
    expect(root.getObjectByName('wheel_fl')!.parent).toBe(wheelFLPivot);

    // Rolling composes over the stored base instead of erasing it
    const fl = root.getObjectByName('wheel_fl')!;
    applyWheelRoll(fl, 0);
    expect(fl.rotation.x).toBeCloseTo(-Math.PI / 2);
    applyWheelRoll(fl, Math.PI / 2);
    expect(fl.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0);
  });

  it('steers front GLB wheels in the same direction as car.yaw inside a PI-rotated model', () => {
    const root = new THREE.Group();
    const model = new THREE.Group();
    model.rotation.y = Math.PI;
    root.add(model);

    const wheelFL = new THREE.Group();
    wheelFL.name = 'wheel_fl';
    wheelFL.rotation.x = -Math.PI / 2;
    model.add(wheelFL);

    const { wheelFLPivot } = prepareGlbWheels(model);
    expect(wheelFLPivot).toBeDefined();

    // Car forward is +Z and turning left (positive steer/yaw) points toward +X.
    // Inside model rotated PI around Y, wheel forward is local -Z.
    wheelFLPivot!.rotation.y = 0.42;
    root.updateMatrixWorld(true);
    const wheelForwardInCarSpace = new THREE.Vector3(0, 0, -1).applyQuaternion(
      wheelFLPivot!.getWorldQuaternion(new THREE.Quaternion()),
    );
    expect(wheelForwardInCarSpace.x).toBeGreaterThan(0.35);
    expect(wheelForwardInCarSpace.z).toBeGreaterThan(0.85);
  });

  it('still rolls procedural wheels by plain rotation.x', () => {
    const wheel = new THREE.Group();
    applyWheelRoll(wheel, 1.25);
    expect(wheel.rotation.x).toBeCloseTo(1.25);
  });
});

describe('Adaptive quality', () => {
  /** Feeds `seconds` of frames at `fps`, starting at `startMs`; returns end time. */
  const feed = (
    controller: AdaptiveQualityController,
    fps: number,
    seconds: number,
    startMs: number,
  ): number => {
    const frameMs = 1000 / fps;
    let now = startMs;
    const frames = Math.round(fps * seconds);
    for (let i = 0; i < frames; i++) {
      now += frameMs;
      controller.update(frameMs, now);
    }
    return now;
  };

  it('sheds DPR, then bloom, then shadows, one level at a time', () => {
    expect(settingsForLevel(0)).toMatchObject({ dprCap: 1.5, bloom: true, shadows: true });
    expect(settingsForLevel(1)).toMatchObject({ dprCap: 1.25, bloom: true, shadows: true });
    expect(settingsForLevel(2)).toMatchObject({ dprCap: 1.25, bloom: false, shadows: true });
    expect(settingsForLevel(3)).toMatchObject({ dprCap: 1.25, bloom: false, shadows: false });
    expect(settingsForLevel(4)).toMatchObject({ dprCap: 1.0, bloom: false, shadows: false });
    expect(ceilingLevelFor('high')).toBe(0);
    expect(ceilingLevelFor('normal')).toBe(3);
  });

  it('downgrades under sustained low FPS but not during warmup or hitches', () => {
    const controller = new AdaptiveQualityController('high');
    controller.reset('high', 0);
    // Warmup: even terrible frames in the first 2s are ignored
    let now = feed(controller, 20, 1.5, 0);
    expect(controller.level).toBe(0);
    // Sustained 30 FPS drops exactly one level per cooldown window
    now = feed(controller, 30, 5, now);
    expect(controller.level).toBe(1);
    now = feed(controller, 30, 5, now);
    expect(controller.level).toBe(2);
    // A single long hitch (tab switch) does not poison the average
    controller.update(5000, now + 5000);
    expect(controller.level).toBe(2);
  });

  it('climbs back only after sustained headroom, never above the manual ceiling', () => {
    const controller = new AdaptiveQualityController('normal');
    controller.reset('normal', 0);
    expect(controller.level).toBe(3);
    // Plenty of headroom, but manual Normal is the ceiling
    let now = feed(controller, 120, 20, 0);
    expect(controller.level).toBe(3);

    // Manual switch to High resets to the new ceiling immediately
    controller.reset('high', now);
    expect(controller.level).toBe(0);
    now = feed(controller, 30, 6, now);
    expect(controller.level).toBeGreaterThan(0);
    const droppedTo = controller.level;
    // Brief recovery is not enough to climb back (hysteresis)
    now = feed(controller, 120, 4, now);
    expect(controller.level).toBe(droppedTo);
    // Sustained recovery eventually climbs one level
    now = feed(controller, 120, 16, now);
    expect(controller.level).toBeLessThan(droppedTo);
  });

  it('does not oscillate around the threshold', () => {
    const controller = new AdaptiveQualityController('high');
    controller.reset('high', 0);
    // 50 FPS sits between the downgrade and upgrade thresholds: no changes
    feed(controller, 50, 30, 0);
    expect(controller.level).toBe(0);
  });
});

describe('Optimized car GLB asset', () => {
  it('stays within the mobile triangle budget and keeps named parts', () => {
    const path = 'public/models/sportscar.glb';
    const data = readFileSync(path);
    const jsonLength = data.readUInt32LE(12);
    const gltf = JSON.parse(data.subarray(20, 20 + jsonLength).toString('utf8'));

    let triangles = 0;
    let meshNodes = 0;
    const names = new Set<string>();
    for (const node of gltf.nodes) {
      names.add(node.name);
      if (node.mesh === undefined) continue;
      meshNodes += 1;
      for (const prim of gltf.meshes[node.mesh].primitives) {
        const count =
          prim.indices !== undefined
            ? gltf.accessors[prim.indices].count
            : gltf.accessors[prim.attributes.POSITION].count;
        triangles += Math.floor(count / 3);
      }
    }

    // Was 358,788 triangles / 1.68 MB before scripts/optimize-car.mjs
    expect(triangles).toBeLessThanOrEqual(40000);
    expect(statSync(path).size).toBeLessThan(700_000);
    expect(meshNodes).toBe(51);
    for (const name of ['body', 'glass', 'wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
      expect(names.has(name)).toBe(true);
    }
    const materials = gltf.materials.map((m: { name: string }) => m.name);
    expect(materials).toContain('Body_Color');
    expect(materials).toContain('Glass_Gray');
  });
});

describe('disposeCarMeshGroup', () => {
  it('frees geometries and materials but spares shared geometry', () => {
    const root = new THREE.Group();
    const ownGeo = new THREE.BoxGeometry(1, 1, 1);
    const sharedGeo = new THREE.BoxGeometry(2, 2, 2);
    sharedGeo.userData.sharedGeometry = true;
    const material = new THREE.MeshStandardMaterial();
    root.add(new THREE.Mesh(ownGeo, material));
    root.add(new THREE.Mesh(sharedGeo, material));

    let ownDisposed = false;
    let sharedDisposed = false;
    let materialDisposed = false;
    ownGeo.addEventListener('dispose', () => (ownDisposed = true));
    sharedGeo.addEventListener('dispose', () => (sharedDisposed = true));
    material.addEventListener('dispose', () => (materialDisposed = true));

    disposeCarMeshGroup(root);
    expect(ownDisposed).toBe(true);
    expect(sharedDisposed).toBe(false);
    expect(materialDisposed).toBe(true);
  });
});
