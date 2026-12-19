import * as THREE from 'three';
import { ARENA, BALL } from '../config/constants';
import type { BallState, BoostPadState, CarState, Team } from '../types/game';
import type { CameraPose } from './CameraRig';

export function computeBallShadowScale(ballY: number): number {
  const heightAboveGround = Math.max(0, ballY - BALL.radius);
  return Math.max(0.35, 1.0 - heightAboveGround * 0.048);
}

export function buildCarMeshGroup(team: Team, isHuman: boolean): THREE.Group {
  const root = new THREE.Group();
  const pivot = new THREE.Group();
  pivot.name = 'bodyPivot';

  const bodyColor = team === 'blue' ? (isHuman ? 0x1e90ff : 0x2f6be8) : 0xff7a18;
  const accentColor = team === 'blue' ? 0x00e5ff : 0xffc107;

  const chassisMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    metalness: 0.45,
    roughness: 0.32,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0d1b2a,
    metalness: 0.7,
    roughness: 0.15,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    emissive: accentColor,
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: 0x171a21,
    roughness: 0.85,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    metalness: 0.6,
    roughness: 0.3,
  });

  // Lower chassis (+Z is forward)
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.72, 4.15), chassisMat);
  chassis.position.set(0, 0.05, 0);
  chassis.castShadow = true;
  pivot.add(chassis);

  // Sloped nose bumper accent
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.25, 0.45), accentMat);
  bumper.position.set(0, -0.1, 1.98);
  pivot.add(bumper);

  // Cabin
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.56, 1.95), glassMat);
  cabin.position.set(0, 0.62, -0.15);
  pivot.add(cabin);

  // Roof cap
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.12, 1.25), chassisMat);
  roof.position.set(0, 0.92, -0.2);
  pivot.add(roof);

  // Rear spoiler
  const spoilerWing = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.1, 0.55), accentMat);
  spoilerWing.position.set(0, 0.78, -1.85);
  pivot.add(spoilerWing);

  // Headlights
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const headL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.18, 0.12), lightMat);
  headL.position.set(-0.62, 0.12, 2.08);
  const headR = headL.clone();
  headR.position.x = 0.62;
  pivot.add(headL, headR);

  // Boost flame cone (toggled when car.isBoosting)
  const flameGeo = new THREE.ConeGeometry(0.42, 2.2, 8);
  flameGeo.rotateX(-Math.PI / 2);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.9,
  });
  const flame = new THREE.Mesh(flameGeo, flameMat);
  flame.name = 'boostFlame';
  flame.position.set(0, 0.02, -3.15);
  flame.visible = false;
  pivot.add(flame);

  // 4 Wheels directly on root (stay aligned cleanly with chassis height)
  const wheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.36, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.38, 8);
  rimGeo.rotateZ(Math.PI / 2);
  const wheelOffsets: Array<[number, number]> = [
    [-1.08, 1.3],
    [1.08, 1.3],
    [-1.08, -1.3],
    [1.08, -1.3],
  ];
  for (const [wx, wz] of wheelOffsets) {
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.position.set(wx, -0.22, wz);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    wheel.add(rim);
    root.add(wheel);
  }

  root.add(pivot);

  // Floating marker over Lucas's car so he never loses track of it
  if (isHuman) {
    const markerGeo = new THREE.ConeGeometry(0.48, 0.85, 4);
    markerGeo.rotateX(Math.PI);
    const markerMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    const marker = new THREE.Mesh(markerGeo, markerMat);
    marker.name = 'playerMarker';
    marker.position.set(0, 2.3, 0);
    root.add(marker);
  }

  return root;
}

interface ExplosionParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

interface PadVisual {
  group: THREE.Group;
  orb: THREE.Mesh;
  ring: THREE.Mesh;
}

export class SceneRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly carMeshes = new Map<string, THREE.Group>();
  private readonly padVisuals = new Map<string, PadVisual>();
  private readonly ballMesh: THREE.Mesh;
  private readonly ballShadowRing: THREE.Mesh;
  private readonly particles: ExplosionParticle[] = [];
  private animTime = 0;

  constructor(private readonly container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x091124);
    this.scene.fog = new THREE.FogExp2(0x091124, 0.0042);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.5, 320);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.setupLights();
    this.buildStadiumVisuals();

    // Ball with crisp high-contrast procedural texture
    const ballGeo = new THREE.SphereGeometry(BALL.radius, 24, 24);
    const ballMat = new THREE.MeshStandardMaterial({
      map: this.createBallTexture(),
      metalness: 0.35,
      roughness: 0.28,
    });
    this.ballMesh = new THREE.Mesh(ballGeo, ballMat);
    this.scene.add(this.ballMesh);

    // Ground target ring beneath ball for depth perception in 3D
    const ringGeo = new THREE.RingGeometry(BALL.radius * 0.65, BALL.radius * 1.05, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.ballShadowRing = new THREE.Mesh(ringGeo, ringMat);
    this.ballShadowRing.position.y = 0.05;
    this.scene.add(this.ballShadowRing);

    this.initParticlePool();
  }

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0xd9f2ff, 0x1b3a2c, 1.05);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffffff, 1.25);
    sun.position.set(22, 48, 18);
    this.scene.add(sun);

    const blueLight = new THREE.PointLight(0x1e90ff, 120, 75);
    blueLight.position.set(0, 12, -ARENA.halfLength + 4);
    this.scene.add(blueLight);

    const orangeLight = new THREE.PointLight(0xff7a18, 120, 75);
    orangeLight.position.set(0, 12, ARENA.halfLength - 4);
    this.scene.add(orangeLight);
  }

  private createPitchTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;

    // Alternating turf stripes
    const stripes = 14;
    const stripeH = canvas.height / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#1b6e3f' : '#165e35';
      ctx.fillRect(0, i * stripeH, canvas.width, stripeH + 1);
    }

    // Subtle team half tints
    const blueGrad = ctx.createLinearGradient(0, 0, 0, canvas.height * 0.48);
    blueGrad.addColorStop(0, 'rgba(30, 144, 255, 0.25)');
    blueGrad.addColorStop(1, 'rgba(30, 144, 255, 0)');
    ctx.fillStyle = blueGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height * 0.48);

    const orangeGrad = ctx.createLinearGradient(0, canvas.height, 0, canvas.height * 0.52);
    orangeGrad.addColorStop(0, 'rgba(255, 122, 24, 0.25)');
    orangeGrad.addColorStop(1, 'rgba(255, 122, 24, 0)');
    ctx.fillStyle = orangeGrad;
    ctx.fillRect(0, canvas.height * 0.52, canvas.width, canvas.height * 0.48);

    // Crisp pitch markings
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 6;
    ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);

    // Halfway line & center circle
    ctx.beginPath();
    ctx.moveTo(14, canvas.height / 2);
    ctx.lineTo(canvas.width - 14, canvas.height / 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, 74, 0, Math.PI * 2);
    ctx.stroke();

    // Penalty boxes
    ctx.strokeRect(canvas.width / 2 - 110, 14, 220, 125);
    ctx.strokeRect(canvas.width / 2 - 110, canvas.height - 139, 220, 125);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBallTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#e8f1f8';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#0e1726';
    ctx.lineWidth = 10;
    for (let x = 0; x < canvas.width; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    ctx.fillStyle = '#00d4ff';
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.arc(i * 64 + 32, (i % 2 === 0 ? 0.32 : 0.68) * canvas.height, 20, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#132035';
    ctx.fillRect(0, canvas.height / 2 - 8, canvas.width, 16);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildStadiumVisuals(): void {
    const hw = ARENA.halfWidth;
    const hl = ARENA.halfLength;
    const h = ARENA.height;
    const gh = ARENA.goalHeight;
    const ghw = ARENA.goalHalfWidth;
    const gd = ARENA.goalDepth;

    // Turf floor
    const floorGeo = new THREE.PlaneGeometry(ARENA.width, ARENA.length);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.createPitchTexture(),
      roughness: 0.78,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    this.scene.add(floor);

    // Translucent neon arena walls (never block camera sightlines)
    const wallMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.12,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sideWallGeo = new THREE.PlaneGeometry(ARENA.length, h);
    const leftWall = new THREE.Mesh(sideWallGeo, wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-hw, h / 2, 0);
    const rightWall = leftWall.clone();
    rightWall.position.x = hw;
    this.scene.add(leftWall, rightWall);

    // Neon rim rails along sides
    const railGeo = new THREE.BoxGeometry(0.45, 0.45, ARENA.length);
    const blueRailMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff });
    const orangeRailMat = new THREE.MeshBasicMaterial({ color: 0xff9f1c });
    const leftRail = new THREE.Mesh(railGeo, blueRailMat);
    leftRail.position.set(-hw, 0.45, 0);
    const rightRail = new THREE.Mesh(railGeo, orangeRailMat);
    rightRail.position.set(hw, 0.45, 0);
    this.scene.add(leftRail, rightRail);

    // Visual 45-degree corner chamfers matching physics colliders
    const c = ARENA.cornerChamfer;
    const cornerLen = Math.hypot(c, c);
    const cornerGeo = new THREE.PlaneGeometry(cornerLen, h);
    const cornerMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const cornerConfigs: Array<[number, number, number]> = [
      [-hw + c / 2, -hl + c / 2, Math.PI / 4],
      [hw - c / 2, -hl + c / 2, -Math.PI / 4],
      [-hw + c / 2, hl - c / 2, -Math.PI / 4],
      [hw - c / 2, hl - c / 2, Math.PI / 4],
    ];
    for (const [cx, cz, ry] of cornerConfigs) {
      const panel = new THREE.Mesh(cornerGeo, cornerMat);
      panel.position.set(cx, h / 2, cz);
      panel.rotation.y = ry;
      this.scene.add(panel);
    }

    // Visual 45-degree lower side ramps matching physics floor chamfer
    const fc = ARENA.floorChamfer;
    const rampW = Math.hypot(fc, fc);
    const rampGeo = new THREE.PlaneGeometry(rampW, ARENA.length - c * 2);
    const rampMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const leftRamp = new THREE.Mesh(rampGeo, rampMat);
    leftRamp.rotation.x = -Math.PI / 2;
    leftRamp.rotation.y = -Math.PI / 4;
    leftRamp.position.set(-hw + fc / 2, fc / 2, 0);
    const rightRamp = new THREE.Mesh(rampGeo, rampMat);
    rightRamp.rotation.x = -Math.PI / 2;
    rightRamp.rotation.y = Math.PI / 4;
    rightRamp.position.set(hw - fc / 2, fc / 2, 0);
    this.scene.add(leftRamp, rightRamp);

    // Goal frames & translucent back nets
    for (const team of ['blue', 'orange'] as Team[]) {
      const sign = team === 'blue' ? -1 : 1;
      const color = team === 'blue' ? 0x1e90ff : 0xff7a18;
      const postMat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.65,
      });
      const netMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      });

      const zFront = sign * hl;
      const zBack = sign * (hl + gd);
      const zMid = sign * (hl + gd / 2);

      // Left/right front posts and crossbar
      const postGeo = new THREE.BoxGeometry(0.7, gh, 0.7);
      const postL = new THREE.Mesh(postGeo, postMat);
      postL.position.set(-ghw, gh / 2, zFront);
      const postR = new THREE.Mesh(postGeo, postMat);
      postR.position.set(ghw, gh / 2, zFront);
      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(ghw * 2 + 0.7, 0.7, 0.7), postMat);
      crossbar.position.set(0, gh, zFront);
      this.scene.add(postL, postR, crossbar);

      // Glowing back net & goal floor
      const backNet = new THREE.Mesh(new THREE.PlaneGeometry(ghw * 2, gh), netMat);
      backNet.position.set(0, gh / 2, zBack);
      const goalFloor = new THREE.Mesh(new THREE.PlaneGeometry(ghw * 2, gd), netMat);
      goalFloor.rotation.x = -Math.PI / 2;
      goalFloor.position.set(0, 0.04, zMid);
      this.scene.add(backNet, goalFloor);

      // Side back-wall translucent panels
      const wingW = hw - ghw;
      const wingGeo = new THREE.PlaneGeometry(wingW, h);
      const wingL = new THREE.Mesh(wingGeo, wallMat);
      wingL.position.set(-ghw - wingW / 2, h / 2, zFront);
      const wingR = new THREE.Mesh(wingGeo, wallMat);
      wingR.position.set(ghw + wingW / 2, h / 2, zFront);
      this.scene.add(wingL, wingR);
    }

    // Subtle stadium floodlight pillars outside corners
    const pillarGeo = new THREE.BoxGeometry(2, 26, 2);
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1a2640, roughness: 0.6 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xe6f6ff });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pillar = new THREE.Mesh(pillarGeo, pillarMat);
        pillar.position.set(sx * (hw + 5), 13, sz * (hl + 5));
        const bulb = new THREE.Mesh(new THREE.BoxGeometry(5, 1.8, 2.5), bulbMat);
        bulb.position.set(sx * (hw + 4), 25.5, sz * (hl + 4));
        this.scene.add(pillar, bulb);
      }
    }
  }

  private initParticlePool(): void {
    const geo = new THREE.BoxGeometry(0.9, 0.9, 0.9);
    for (let i = 0; i < 60; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.particles.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0 });
    }
  }

  private ensurePadVisual(pad: BoostPadState): PadVisual {
    let vis = this.padVisuals.get(pad.id);
    if (vis) return vis;

    const group = new THREE.Group();
    group.position.set(pad.x, 0.08, pad.z);

    const ringRadius = pad.isBig ? 1.65 : 0.95;
    const ringGeo = new THREE.RingGeometry(ringRadius * 0.55, ringRadius, 20);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffc83d,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    group.add(ring);

    const orbGeo = pad.isBig
      ? new THREE.OctahedronGeometry(0.9, 0)
      : new THREE.SphereGeometry(0.42, 10, 10);
    const orbMat = new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xff9f1c,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });
    const orb = new THREE.Mesh(orbGeo, orbMat);
    orb.position.y = pad.isBig ? 1.25 : 0.55;
    group.add(orb);

    this.scene.add(group);
    vis = { group, orb, ring };
    this.padVisuals.set(pad.id, vis);
    return vis;
  }

  triggerGoalExplosionFX(scoringTeam: Team): void {
    const originZ = scoringTeam === 'blue' ? ARENA.halfLength + 1 : -ARENA.halfLength - 1;
    const color = scoringTeam === 'blue' ? 0x00e5ff : 0xff9f1c;
    const dirZ = scoringTeam === 'blue' ? -1 : 1;

    for (const p of this.particles) {
      p.mesh.position.set(
        (Math.random() - 0.5) * 10,
        1.5 + Math.random() * 4.5,
        originZ,
      );
      (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(
        Math.random() > 0.35 ? color : 0xffffff,
      );
      p.vx = (Math.random() - 0.5) * 28;
      p.vy = 8 + Math.random() * 20;
      p.vz = dirZ * (12 + Math.random() * 28);
      p.life = 1.4 + Math.random() * 0.7;
      p.mesh.visible = true;
    }
  }

  syncState(
    cars: CarState[],
    ball: BallState,
    pads: BoostPadState[],
    cameraPose: CameraPose,
    dt: number,
  ): void {
    this.animTime += dt;

    // Sync ball & ground target ring
    this.ballMesh.position.set(ball.position.x, ball.position.y, ball.position.z);
    this.ballMesh.rotation.x += ball.angularVelocity.x * dt;
    this.ballMesh.rotation.y += ball.angularVelocity.y * dt;
    this.ballMesh.rotation.z += ball.angularVelocity.z * dt;

    const shadowScale = computeBallShadowScale(ball.position.y);
    this.ballShadowRing.position.set(ball.position.x, 0.05, ball.position.z);
    this.ballShadowRing.scale.setScalar(shadowScale);

    // Sync cars
    for (const car of cars) {
      let mesh = this.carMeshes.get(car.id);
      if (!mesh) {
        mesh = buildCarMeshGroup(car.team, car.isHuman);
        this.carMeshes.set(car.id, mesh);
        this.scene.add(mesh);
      }

      mesh.position.set(car.position.x, car.position.y, car.position.z);
      mesh.rotation.y = car.yaw;

      const pivot = mesh.getObjectByName('bodyPivot');
      if (pivot) {
        pivot.rotation.x = car.isFlipping ? car.flipProgress * Math.PI * 2 : 0;
      }

      const flame = mesh.getObjectByName('boostFlame');
      if (flame) {
        flame.visible = car.isBoosting;
        if (car.isBoosting) {
          flame.scale.set(1, 1, 0.8 + Math.sin(this.animTime * 45) * 0.25);
        }
      }

      const marker = mesh.getObjectByName('playerMarker');
      if (marker) {
        marker.position.y = 2.3 + Math.sin(this.animTime * 5) * 0.18;
      }
    }

    // Sync boost pads
    for (const pad of pads) {
      const vis = this.ensurePadVisual(pad);
      vis.orb.visible = pad.active;
      (vis.ring.material as THREE.MeshBasicMaterial).opacity = pad.active ? 0.9 : 0.2;
      if (pad.active) {
        vis.orb.rotation.y = this.animTime * 2.4;
        vis.orb.position.y = (pad.isBig ? 1.25 : 0.55) + Math.sin(this.animTime * 3.5 + pad.x) * 0.16;
      }
    }

    // Update explosion particles
    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.vy -= 22 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += 5 * dt;
      p.mesh.rotation.y += 4 * dt;
      p.mesh.scale.setScalar(Math.min(1, p.life));
    }

    // Update camera
    this.camera.position.set(cameraPose.position.x, cameraPose.position.y, cameraPose.position.z);
    this.camera.lookAt(cameraPose.lookAt.x, cameraPose.lookAt.y, cameraPose.lookAt.z);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
