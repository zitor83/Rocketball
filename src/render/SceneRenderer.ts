import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { ARENA, BALL } from '../config/constants';
import type { BallState, BoostPadState, CarState, GraphicsQuality, Team, Vec3 } from '../types/game';
import type { CameraPose } from './CameraRig';
import { AdaptiveQualityController, settingsForLevel } from './AdaptiveQuality';
import { applyWheelRoll, disposeCarMeshGroup, prepareGlbWheels } from './carWheels';

export interface CarColorOverride {
  body: number;
  accent: number;
}

export function computeBallShadowScale(ballY: number): number {
  const heightAboveGround = Math.max(0, ballY - BALL.radius);
  return Math.max(0.35, 1.0 - heightAboveGround * 0.048);
}

let cachedBlobShadowTex: THREE.CanvasTexture | null = null;
function getBlobShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return null;
  if (cachedBlobShadowTex) return cachedBlobShadowTex;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(64, 64, 12, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.35)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  cachedBlobShadowTex = new THREE.CanvasTexture(canvas);
  return cachedBlobShadowTex;
}

function createOctaneBodyGeometry(): THREE.ExtrudeGeometry {
  // Side profile in X-Y (X = rear(-2.1) -> nose(+2.1), Y = height); rotated so +Z is forward
  const shape = new THREE.Shape();
  shape.moveTo(-2.05, -0.32);
  shape.lineTo(2.05, -0.32);
  shape.lineTo(2.12, -0.04);
  shape.lineTo(1.75, 0.16);
  shape.lineTo(0.85, 0.28);
  shape.lineTo(0.2, 0.78);
  shape.lineTo(-0.78, 0.82);
  shape.lineTo(-1.45, 0.38);
  shape.lineTo(-2.05, 0.28);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.08,
    bevelSegments: 2,
  });
  // Center width on Z, then rotate so nose points along +Z and width spans X
  geo.translate(0, 0, -0.86);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

let cachedOctaneGeo: THREE.ExtrudeGeometry | null = null;
function getOctaneGeometry(): THREE.ExtrudeGeometry {
  if (!cachedOctaneGeo) {
    cachedOctaneGeo = createOctaneBodyGeometry();
    // Shared by every procedural car: disposeCarMeshGroup must not free it.
    cachedOctaneGeo.userData.sharedGeometry = true;
  }
  return cachedOctaneGeo;
}

export function buildCarMeshGroup(
  team: Team,
  isHuman: boolean,
  colorOverride?: CarColorOverride,
): THREE.Group {
  const root = new THREE.Group();
  const pivot = new THREE.Group();
  pivot.name = 'bodyPivot';

  const bodyColor =
    colorOverride?.body ?? (team === 'blue' ? (isHuman ? 0x1e90ff : 0x2f6be8) : 0xff7a18);
  const accentColor = colorOverride?.accent ?? (team === 'blue' ? 0x00e5ff : 0xffc107);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: bodyColor,
    metalness: 0.26,
    roughness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0a1628,
    metalness: 0.85,
    roughness: 0.12,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    emissive: accentColor,
    emissiveIntensity: 0.42,
    metalness: 0.4,
    roughness: 0.25,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x1b2434,
    metalness: 0.7,
    roughness: 0.4,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x151820,
    roughness: 0.88,
  });

  // Sculpted Octane-style shell
  const shell = new THREE.Mesh(getOctaneGeometry(), paintMat);
  shell.position.y = 0.08;
  shell.castShadow = true;
  pivot.add(shell);

  // Racing hood stripe
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 1.35), accentMat);
  stripe.position.set(0, 0.31, 1.35);
  stripe.rotation.x = 0.11;
  pivot.add(stripe);

  // Windshield visor
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.42, 0.82), glassMat);
  windshield.position.set(0, 0.62, 0.36);
  windshield.rotation.x = -0.62;
  pivot.add(windshield);

  // Side windows
  const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.32, 0.96), glassMat);
  sideGlass.position.set(0, 0.62, -0.32);
  pivot.add(sideGlass);

  // Front splitter accent
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.14, 0.32), accentMat);
  splitter.position.set(0, -0.18, 2.02);
  pivot.add(splitter);

  // Rear spoiler + twin struts
  const strutGeo = new THREE.BoxGeometry(0.14, 0.46, 0.28);
  const strutL = new THREE.Mesh(strutGeo, darkMetalMat);
  strutL.position.set(-0.62, 0.54, -1.86);
  const strutR = strutL.clone();
  strutR.position.x = 0.62;
  const wing = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.1, 0.52), accentMat);
  wing.position.set(0, 0.82, -1.96);
  wing.rotation.x = 0.12;
  pivot.add(strutL, strutR, wing);

  // Headlights
  const headMat = new THREE.MeshBasicMaterial({ color: 0xe6f9ff });
  const headL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.1), headMat);
  headL.position.set(-0.62, 0.08, 2.13);
  const headR = headL.clone();
  headR.position.x = 0.62;
  pivot.add(headL, headR);

  // Red brake/tail lights
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2d55 });
  const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.12, 0.1), tailMat);
  tailL.position.set(-0.56, 0.18, -2.13);
  const tailR = tailL.clone();
  tailR.position.x = 0.56;
  pivot.add(tailL, tailR);

  // Twin exhaust pipes
  const exhaustGeo = new THREE.CylinderGeometry(0.13, 0.16, 0.36, 8);
  exhaustGeo.rotateX(Math.PI / 2);
  const exL = new THREE.Mesh(exhaustGeo, darkMetalMat);
  exL.position.set(-0.42, -0.06, -2.16);
  const exR = exL.clone();
  exR.position.x = 0.42;
  pivot.add(exL, exR);

  // Boost flame cone
  const flameGeo = new THREE.ConeGeometry(0.44, 2.4, 8);
  flameGeo.rotateX(-Math.PI / 2);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.92,
  });
  const flame = new THREE.Mesh(flameGeo, flameMat);
  flame.name = 'boostFlame';
  flame.position.set(0, -0.04, -3.35);
  flame.visible = false;
  pivot.add(flame);

  // Wheels: front wheels sit inside steering pivots; all 4 roll
  const tireGeo = new THREE.CylinderGeometry(0.47, 0.47, 0.38, 14);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.41, 6);
  rimGeo.rotateZ(Math.PI / 2);

  const rollingMeshes: THREE.Object3D[] = [];
  const makeWheel = (name: string) => {
    const w = new THREE.Mesh(tireGeo, tireMat);
    w.name = name;
    w.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, accentMat);
    w.add(rim);
    rollingMeshes.push(w);
    return w;
  };

  const wheelFLPivot = new THREE.Group();
  wheelFLPivot.name = 'wheelFLPivot';
  wheelFLPivot.position.set(1.06, -0.22, 1.32);
  wheelFLPivot.add(makeWheel('wheelFL'));

  const wheelFRPivot = new THREE.Group();
  wheelFRPivot.name = 'wheelFRPivot';
  wheelFRPivot.position.set(-1.06, -0.22, 1.32);
  wheelFRPivot.add(makeWheel('wheelFR'));

  const wheelRL = makeWheel('wheelRL');
  wheelRL.position.set(1.08, -0.22, -1.32);
  const wheelRR = makeWheel('wheelRR');
  wheelRR.position.set(-1.08, -0.22, -1.32);

  root.add(wheelFLPivot, wheelFRPivot, wheelRL, wheelRR, pivot);

  // Soft blob shadow pinned to turf height during syncState
  const shadowGeo = new THREE.PlaneGeometry(3.8, 5.4);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowTex = getBlobShadowTexture();
  const shadowMat = shadowTex
    ? new THREE.MeshBasicMaterial({
        map: shadowTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
      })
    : new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
      });
  const blobShadow = new THREE.Mesh(shadowGeo, shadowMat);
  blobShadow.name = 'carBlobShadow';
  blobShadow.position.set(0, -0.61, 0);
  root.add(blobShadow);

  // Floating indicator over Lucas's car
  if (isHuman) {
    const markerGeo = new THREE.ConeGeometry(0.46, 0.82, 4);
    markerGeo.rotateX(Math.PI);
    const markerMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    const marker = new THREE.Mesh(markerGeo, markerMat);
    marker.name = 'playerMarker';
    marker.position.set(0, 2.35, 0);
    root.add(marker);
  }

  root.userData.paintMat = paintMat;
  root.userData.accentMat = accentMat;
  root.userData.rollingMeshes = rollingMeshes;
  root.userData.wheelFLPivot = wheelFLPivot;
  root.userData.wheelFRPivot = wheelFRPivot;
  root.userData.wheelRollAngle = 0;
  root.userData.steerSign = 1;

  return root;
}

interface FXParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  gravity: number;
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
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly carMeshes = new Map<string, THREE.Group>();
  private readonly carMeta = new Map<string, { team: Team; isHuman: boolean }>();
  private glbCarTemplate: THREE.Group | null = null;
  private readonly dracoLoader: DRACOLoader;
  private floorMat!: THREE.MeshStandardMaterial;
  private readonly padVisuals = new Map<string, PadVisual>();
  private readonly ballMesh: THREE.Mesh;
  private readonly ballMat: THREE.MeshPhysicalMaterial;
  private readonly ballShadowRing: THREE.Mesh;
  private readonly goalShockwave: THREE.Mesh;
  private readonly particles: FXParticle[] = [];
  private readonly sparkParticles: FXParticle[] = [];
  private readonly boostTrailParticles: FXParticle[] = [];
  private sparkCursor = 0;
  private trailCursor = 0;
  private trailSpawnTimer = 0;
  private shockwaveLife = 0;
  private shakeLife = 0;
  private currentFov = 62;
  private animTime = 0;
  private readonly adaptiveQuality = new AdaptiveQualityController('high');
  private bloomEnabled = true;
  private shadowsEnabled = true;
  private humanColors: CarColorOverride = { body: 0x1e90ff, accent: 0x00e5ff };

  constructor(private readonly container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x071022);
    this.scene.fog = new THREE.FogExp2(0x09162e, 0.0028);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.5, 420);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // Real PBR reflections environment (built-in RoomEnvironment, 0 external assets)
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.72;

    // Optional postprocessing Bloom (Level 2) — tuned restrained so cars stay focal point
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.28,
      0.3,
      0.86,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.sunLight = this.setupLights();
    this.buildSkyDome();
    this.buildStadiumVisuals();

    // Metallic hexagonal Rocket League ball with bumpMap, clearcoat and emissiveMap ONLY on seams
    const ballGeo = new THREE.SphereGeometry(BALL.radius, 32, 26);
    const ballTextures = this.createBallTextures();
    this.ballMat = new THREE.MeshPhysicalMaterial({
      map: ballTextures.map,
      bumpMap: ballTextures.bumpMap,
      bumpScale: 0.08,
      emissive: new THREE.Color(0x64b5f6),
      emissiveMap: ballTextures.emissiveMap,
      emissiveIntensity: 0.65,
      metalness: 0.32,
      roughness: 0.24,
      clearcoat: 0.75,
      clearcoatRoughness: 0.18,
    });
    this.ballMesh = new THREE.Mesh(ballGeo, this.ballMat);
    this.ballMesh.castShadow = true;
    this.scene.add(this.ballMesh);

    // Offline Draco decoder + realistic sports car GLB loader
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('./draco/');
    this.loadRealisticCarModel();

    // Ground target ring beneath ball for depth perception in 3D
    const ringGeo = new THREE.RingGeometry(BALL.radius * 0.62, BALL.radius * 1.08, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    this.ballShadowRing = new THREE.Mesh(ringGeo, ringMat);
    this.ballShadowRing.position.y = 0.05;
    this.scene.add(this.ballShadowRing);

    // Shockwave ring/sphere for goal explosions
    const waveGeo = new THREE.SphereGeometry(1.5, 20, 14);
    const waveMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0,
      wireframe: false,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.goalShockwave = new THREE.Mesh(waveGeo, waveMat);
    this.goalShockwave.visible = false;
    this.scene.add(this.goalShockwave);

    this.initParticlePools();
  }

  private loadRealisticCarModel(): void {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(this.dracoLoader);
    loader.load(
      './models/sportscar.glb',
      (gltf) => {
        const model = gltf.scene;
        // Orient nose from -Z to +Z to match game forward axis
        model.rotation.y = Math.PI;
        model.updateMatrixWorld(true);

        const rawBox = new THREE.Box3().setFromObject(model);
        const rawSize = new THREE.Vector3();
        rawBox.getSize(rawSize);
        const targetLength = 4.45;
        const scale = rawSize.z > 0.01 ? targetLength / rawSize.z : 1;
        model.scale.setScalar(scale);
        model.updateMatrixWorld(true);

        const scaledBox = new THREE.Box3().setFromObject(model);
        const center = new THREE.Vector3();
        scaledBox.getCenter(center);
        // Align bottom of tires to local y = -0.65 (physics box bottom relative to center)
        model.position.set(-center.x, -scaledBox.min.y - 0.65, -center.z);

        const wrapper = new THREE.Group();
        wrapper.add(model);
        this.glbCarTemplate = wrapper;

        // Upgrade any fallback cars already added to the scene
        for (const [id, meta] of this.carMeta.entries()) {
          const oldMesh = this.carMeshes.get(id);
          if (!oldMesh) continue;
          const nextMesh = this.instantiateCarMesh(meta.team, meta.isHuman);
          nextMesh.position.copy(oldMesh.position);
          nextMesh.rotation.copy(oldMesh.rotation);
          nextMesh.visible = oldMesh.visible;
          this.scene.remove(oldMesh);
          disposeCarMeshGroup(oldMesh);
          this.scene.add(nextMesh);
          this.carMeshes.set(id, nextMesh);
        }
      },
      undefined,
      () => {
        // Keep procedural fallback silently if GLB fails to load
      },
    );
  }

  private instantiateCarMesh(team: Team, isHuman: boolean): THREE.Group {
    const colorOverride = isHuman ? this.humanColors : undefined;
    if (!this.glbCarTemplate) {
      return buildCarMeshGroup(team, isHuman, colorOverride);
    }

    const bodyColor = colorOverride?.body ?? (team === 'blue' ? 0x2563eb : 0xf97316);
    const accentColor = colorOverride?.accent ?? (team === 'blue' ? 0x38bdf8 : 0xfbbf24);

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: bodyColor,
      metalness: 0.26,
      roughness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0d1520,
      metalness: 0.15,
      roughness: 0.06,
      transparent: true,
      opacity: 0.78,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      metalness: 0.8,
      roughness: 0.22,
    });

    const root = new THREE.Group();
    const pivot = new THREE.Group();
    pivot.name = 'bodyPivot';

    const cloned = this.glbCarTemplate.clone(true);
    // Store wheel base orientations and wrap front wheels in steering pivots
    const { rollingMeshes, wheelFLPivot, wheelFRPivot } = prepareGlbWheels(cloned);

    // Only the big silhouette pieces cast shadows; interior/detail meshes
    // would double their cost in the shadow pass for an invisible gain.
    const shadowCasters = new Set([
      'body',
      'glass',
      'plastic_gray',
      'chrome',
      'carbon_fibre_trim',
      'carbon fibre',
      'wheel',
      'tire',
    ]);

    cloned.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = shadowCasters.has(obj.name) || obj.name.startsWith('rim_');
        obj.receiveShadow = false;
        const n = obj.name.toLowerCase();
        const matName =
          !Array.isArray(obj.material) && obj.material?.name
            ? obj.material.name.toLowerCase()
            : '';
        if (n === 'body' || matName === 'body_color') {
          obj.material = paintMat;
        } else if (n === 'glass' || matName === 'glass_gray') {
          obj.material = glassMat;
        } else if (n.startsWith('rim_')) {
          obj.material = accentMat;
        } else if (n === 'yellow_trim' || n === 'blue') {
          obj.material = accentMat;
        }
      }
    });

    pivot.add(cloned);

    // Exhaust boost flame behind rear bumper
    const flameGeo = new THREE.ConeGeometry(0.4, 2.3, 8);
    flameGeo.rotateX(-Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.9,
    });
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.name = 'boostFlame';
    flame.position.set(0, -0.22, -3.3);
    flame.visible = false;
    pivot.add(flame);

    root.add(pivot);

    // Soft blob shadow used only in Normal quality
    const shadowGeo = new THREE.PlaneGeometry(3.8, 5.4);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowTex = getBlobShadowTexture();
    const shadowMat = shadowTex
      ? new THREE.MeshBasicMaterial({
          map: shadowTex,
          color: 0xffffff,
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
        })
      : new THREE.MeshBasicMaterial({
          color: 0x000000,
          transparent: true,
          opacity: 0.32,
          depthWrite: false,
        });
    const blobShadow = new THREE.Mesh(shadowGeo, shadowMat);
    blobShadow.name = 'carBlobShadow';
    blobShadow.position.set(0, -0.61, 0);
    root.add(blobShadow);

    if (isHuman) {
      const markerGeo = new THREE.ConeGeometry(0.44, 0.78, 4);
      markerGeo.rotateX(Math.PI);
      const markerMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
      const marker = new THREE.Mesh(markerGeo, markerMat);
      marker.name = 'playerMarker';
      marker.position.set(0, 2.15, 0);
      root.add(marker);
    }

    root.userData.paintMat = paintMat;
    root.userData.accentMat = accentMat;
    root.userData.rollingMeshes = rollingMeshes;
    root.userData.wheelFLPivot = wheelFLPivot;
    root.userData.wheelFRPivot = wheelFRPivot;
    root.userData.wheelRollAngle = 0;
    root.userData.isGlbModel = true;
    // Rotating around Y commutes with model.rotation.y = Math.PI (+Y still points up),
    // so front steering pivots keep the same positive sign as car.yaw.
    root.userData.steerSign = 1;

    return root;
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    // A manual change is the new ceiling: adaptive quality restarts from it
    // and can only shed load below it, never climb above it.
    this.adaptiveQuality.reset(quality, performance.now());
    this.applyQualitySettings();
  }

  /** Feeds the adaptive-quality monitor one real frame duration. */
  noteFrameTime(frameMs: number, nowMs: number = performance.now()): void {
    if (this.adaptiveQuality.update(frameMs, nowMs)) {
      this.applyQualitySettings();
    }
  }

  private applyQualitySettings(): void {
    const settings = settingsForLevel(this.adaptiveQuality.level);
    const dpr = Math.min(window.devicePixelRatio || 1, settings.dprCap);
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
    this.bloomPass.enabled = settings.bloom;
    this.bloomEnabled = settings.bloom;

    if (this.sunLight.shadow.mapSize.x !== settings.shadowMapSize) {
      this.sunLight.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }

    if (settings.shadows !== this.shadowsEnabled) {
      this.shadowsEnabled = settings.shadows;
      this.renderer.shadowMap.enabled = settings.shadows;
      this.sunLight.castShadow = settings.shadows;
      // Toggling shadow maps changes every lit material's shader program;
      // without needsUpdate the change may not show until reload.
      this.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const material of materials) material.needsUpdate = true;
        }
      });
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  setHumanCarColor(bodyHex: number, accentHex: number): void {
    this.humanColors = { body: bodyHex, accent: accentHex };
    const mesh = this.carMeshes.get('blue-0');
    if (mesh) {
      const paintMat = mesh.userData.paintMat as THREE.MeshStandardMaterial | undefined;
      const accentMat = mesh.userData.accentMat as THREE.MeshStandardMaterial | undefined;
      if (paintMat) paintMat.color.setHex(bodyHex);
      if (accentMat) {
        accentMat.color.setHex(accentHex);
        accentMat.emissive.setHex(accentHex);
      }
    }
  }

  setLastBallTouchTeam(team: Team | null): void {
    if (team === 'blue') {
      this.ballMat.emissive.setHex(0x00a6ff);
      this.ballMat.emissiveIntensity = 1.1;
      (this.ballShadowRing.material as THREE.MeshBasicMaterial).color.setHex(0x38bdf8);
    } else if (team === 'orange') {
      this.ballMat.emissive.setHex(0xff7a18);
      this.ballMat.emissiveIntensity = 1.1;
      (this.ballShadowRing.material as THREE.MeshBasicMaterial).color.setHex(0xffa94d);
    } else {
      this.ballMat.emissive.setHex(0x64b5f6);
      this.ballMat.emissiveIntensity = 0.7;
      (this.ballShadowRing.material as THREE.MeshBasicMaterial).color.setHex(0xffffff);
    }
  }

  private setupLights(): THREE.DirectionalLight {
    const hemi = new THREE.HemisphereLight(0xdff3ff, 0x163826, 0.95);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff8ed, 1.45);
    sun.position.set(24, 56, 20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 140;
    sun.shadow.camera.left = -56;
    sun.shadow.camera.right = 56;
    sun.shadow.camera.top = 62;
    sun.shadow.camera.bottom = -62;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x7fd8ff, 0.65);
    rim.position.set(-30, 26, -38);
    this.scene.add(rim);

    const blueLight = new THREE.PointLight(0x1e90ff, 110, 75);
    blueLight.position.set(0, 12, -ARENA.halfLength + 4);
    this.scene.add(blueLight);

    const orangeLight = new THREE.PointLight(0xff7a18, 110, 75);
    orangeLight.position.set(0, 12, ARENA.halfLength - 4);
    this.scene.add(orangeLight);

    return sun;
  }

  private buildSkyDome(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#040a18');
    grad.addColorStop(0.38, '#0b1e42');
    grad.addColorStop(0.55, '#193b6b');
    grad.addColorStop(0.68, '#284a70');
    grad.addColorStop(1.0, '#071124');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    // Subtle night stars
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    for (let i = 0; i < 120; i++) {
      const sx = (i * 89.3) % 512;
      const sy = (i * 37.7) % 115;
      const sz = i % 5 === 0 ? 2 : 1;
      ctx.fillRect(sx, sy, sz, sz);
    }

    const skyTex = new THREE.CanvasTexture(canvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(240, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false }),
    );
    this.scene.add(sky);
  }

  private createTiledGrassTextures(): {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
  } {
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = 512;
    colorCanvas.height = 512;
    const ctx = colorCanvas.getContext('2d')!;

    const bumpCanvas = document.createElement('canvas');
    bumpCanvas.width = 512;
    bumpCanvas.height = 512;
    const bctx = bumpCanvas.getContext('2d')!;

    ctx.fillStyle = '#1b6c3c';
    ctx.fillRect(0, 0, 512, 512);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, 512, 512);

    // Rich crisp grass blades noise for realistic close-up turf
    for (let i = 0; i < 6500; i++) {
      const x = (i * 197.3) % 512;
      const y = (i * 311.7) % 512;
      const w = 1 + (i % 2);
      const h = 4 + (i % 5);
      const shade = i % 3;
      ctx.fillStyle = shade === 0 ? '#238249' : shade === 1 ? '#155c32' : '#2d8f53';
      ctx.fillRect(x, y, w, h);

      bctx.fillStyle = shade === 0 ? '#b8b8b8' : shade === 1 ? '#4d4d4d' : '#dcdcdc';
      bctx.fillRect(x, y, w, h);
    }

    const map = new THREE.CanvasTexture(colorCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(18, 26);
    map.anisotropy = 8;

    const bumpMap = new THREE.CanvasTexture(bumpCanvas);
    bumpMap.wrapS = THREE.RepeatWrapping;
    bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(18, 26);
    bumpMap.anisotropy = 4;

    return { map, bumpMap };
  }

  private createPitchMarkingsTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 1024, 1024);

    // Subtle mowing stripes overlay
    const stripes = 14;
    const stripeH = canvas.height / stripes;
    for (let i = 0; i < stripes; i++) {
      if (i % 2 === 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.055)';
        ctx.fillRect(0, i * stripeH, canvas.width, stripeH + 1);
      } else {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.06)';
        ctx.fillRect(0, i * stripeH, canvas.width, stripeH + 1);
      }
    }

    // Team half ground tint
    const blueGrad = ctx.createLinearGradient(0, 0, 0, canvas.height * 0.48);
    blueGrad.addColorStop(0, 'rgba(30, 144, 255, 0.22)');
    blueGrad.addColorStop(1, 'rgba(30, 144, 255, 0)');
    ctx.fillStyle = blueGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height * 0.48);

    const orangeGrad = ctx.createLinearGradient(0, canvas.height, 0, canvas.height * 0.52);
    orangeGrad.addColorStop(0, 'rgba(255, 122, 24, 0.22)');
    orangeGrad.addColorStop(1, 'rgba(255, 122, 24, 0)');
    ctx.fillStyle = orangeGrad;
    ctx.fillRect(0, canvas.height * 0.52, canvas.width, canvas.height * 0.48);

    // Crisp pitch markings
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 10;
    ctx.strokeRect(24, 18, canvas.width - 48, canvas.height - 36);

    ctx.beginPath();
    ctx.moveTo(24, canvas.height / 2);
    ctx.lineTo(canvas.width - 24, canvas.height / 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, 128, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, 16, 0, Math.PI * 2);
    ctx.fill();

    // Penalty boxes
    ctx.strokeStyle = 'rgba(130, 210, 255, 0.94)';
    ctx.strokeRect(canvas.width / 2 - 205, 18, 410, 130);
    ctx.strokeStyle = 'rgba(255, 185, 110, 0.94)';
    ctx.strokeRect(canvas.width / 2 - 205, canvas.height - 148, 410, 130);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createHexWallTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);

    ctx.fillStyle = 'rgba(30, 110, 220, 0.08)';
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = 'rgba(110, 215, 255, 0.55)';
    ctx.lineWidth = 3;

    const r = 32;
    const h = Math.sqrt(3) * r;
    for (let row = -1; row < 6; row++) {
      for (let col = -1; col < 6; col++) {
        const cx = col * r * 1.5;
        const cy = row * h + (col % 2 === 0 ? 0 : h / 2);
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const ang = (Math.PI / 3) * i;
          const x = cx + r * Math.cos(ang);
          const y = cy + r * Math.sin(ang);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 1.5);
    return tex;
  }

  private createBallTextures(): {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
    emissiveMap: THREE.CanvasTexture;
  } {
    const base = document.createElement('canvas');
    base.width = 512;
    base.height = 256;
    const ctx = base.getContext('2d')!;

    const em = document.createElement('canvas');
    em.width = 512;
    em.height = 256;
    const ectx = em.getContext('2d')!;

    const bump = document.createElement('canvas');
    bump.width = 512;
    bump.height = 256;
    const bctx = bump.getContext('2d')!;

    ctx.fillStyle = '#d7e3ee';
    ctx.fillRect(0, 0, base.width, base.height);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, em.width, em.height);
    bctx.fillStyle = '#d0d0d0';
    bctx.fillRect(0, 0, bump.width, bump.height);

    // Metallic hexagonal panel pattern; seams are recessed in bumpMap and glow on emissiveMap
    ctx.strokeStyle = '#182436';
    ctx.lineWidth = 7;
    ectx.strokeStyle = '#ffffff';
    ectx.lineWidth = 4;
    bctx.strokeStyle = '#202020';
    bctx.lineWidth = 8;

    const r = 28;
    const h = Math.sqrt(3) * r;
    for (let row = -1; row < 7; row++) {
      for (let col = -1; col < 14; col++) {
        const cx = col * r * 1.5;
        const cy = row * h + (col % 2 === 0 ? 0 : h / 2);
        ctx.beginPath();
        ectx.beginPath();
        bctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const ang = (Math.PI / 3) * i;
          const x = cx + r * Math.cos(ang);
          const y = cy + r * Math.sin(ang);
          if (i === 0) {
            ctx.moveTo(x, y);
            ectx.moveTo(x, y);
            bctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
            ectx.lineTo(x, y);
            bctx.lineTo(x, y);
          }
        }
        ctx.closePath();
        ectx.closePath();
        bctx.closePath();
        if ((row + col) % 3 === 0) {
          ctx.fillStyle = '#2c3a4f';
          ctx.fill();
        }
        ctx.stroke();
        ectx.stroke();
        bctx.stroke();
      }
    }

    // Glowing equator band
    ctx.fillStyle = '#eef6ff';
    ctx.fillRect(0, base.height / 2 - 9, base.width, 18);
    ctx.strokeStyle = '#0e1726';
    ctx.lineWidth = 5;
    ctx.strokeRect(0, base.height / 2 - 9, base.width, 18);
    ectx.fillStyle = '#ffffff';
    ectx.fillRect(0, em.height / 2 - 5, em.width, 10);

    const map = new THREE.CanvasTexture(base);
    map.colorSpace = THREE.SRGBColorSpace;
    const emissiveMap = new THREE.CanvasTexture(em);
    const bumpMap = new THREE.CanvasTexture(bump);
    return { map, bumpMap, emissiveMap };
  }

  private buildStadiumVisuals(): void {
    const hw = ARENA.halfWidth;
    const hl = ARENA.halfLength;
    const h = ARENA.height;
    const gh = ARENA.goalHeight;
    const ghw = ARENA.goalHalfWidth;
    const gd = ARENA.goalDepth;

    // Tiled grass turf base with bump relief + crisp markings overlay
    const grass = this.createTiledGrassTextures();
    const floorGeo = new THREE.PlaneGeometry(ARENA.width, ARENA.length);
    floorGeo.rotateX(-Math.PI / 2);
    this.floorMat = new THREE.MeshStandardMaterial({
      map: grass.map,
      bumpMap: grass.bumpMap,
      bumpScale: 0.14,
      roughness: 0.86,
      metalness: 0.04,
    });
    const floor = new THREE.Mesh(floorGeo, this.floorMat);
    floor.receiveShadow = true;
    this.scene.add(floor);

    const markingsGeo = new THREE.PlaneGeometry(ARENA.width, ARENA.length);
    markingsGeo.rotateX(-Math.PI / 2);
    const markingsMat = new THREE.MeshBasicMaterial({
      map: this.createPitchMarkingsTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const markings = new THREE.Mesh(markingsGeo, markingsMat);
    markings.position.y = 0.02;
    this.scene.add(markings);

    // Subtle translucent hex-grid walls so the cars remain the visual star
    const hexTex = this.createHexWallTexture();
    const wallMat = new THREE.MeshBasicMaterial({
      map: hexTex,
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.15,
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

    // Top & bottom neon perimeter rails
    const railGeo = new THREE.BoxGeometry(0.55, 0.55, ARENA.length);
    const blueRailMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff });
    const orangeRailMat = new THREE.MeshBasicMaterial({ color: 0xff9f1c });
    const leftRail = new THREE.Mesh(railGeo, blueRailMat);
    leftRail.position.set(-hw, 0.5, 0);
    const rightRail = new THREE.Mesh(railGeo, orangeRailMat);
    rightRail.position.set(hw, 0.5, 0);
    const topLeftRail = new THREE.Mesh(railGeo, blueRailMat);
    topLeftRail.position.set(-hw, h, 0);
    const topRightRail = new THREE.Mesh(railGeo, orangeRailMat);
    topRightRail.position.set(hw, h, 0);
    this.scene.add(leftRail, rightRail, topLeftRail, topRightRail);

    // Visual 45-degree corner chamfers matching physics colliders
    const c = ARENA.cornerChamfer;
    const cornerLen = Math.hypot(c, c);
    const cornerGeo = new THREE.PlaneGeometry(cornerLen, h);
    const cornerMat = new THREE.MeshBasicMaterial({
      map: hexTex,
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.18,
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
      opacity: 0.24,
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

    // Overhead DFH-style structural dome ribs
    const archMat = new THREE.MeshStandardMaterial({
      color: 0x1e2e4f,
      metalness: 0.65,
      roughness: 0.35,
    });
    const archGeo = new THREE.TorusGeometry(hw + 1, 0.55, 6, 36, Math.PI);
    for (let z = -42; z <= 42; z += 21) {
      const arch = new THREE.Mesh(archGeo, archMat);
      arch.position.set(0, h - 1.5, z);
      this.scene.add(arch);
    }

    // 360-degree stepped stadium stands + perimeter LED boards + InstancedMesh crowd (1 draw call!)
    const standMat = new THREE.MeshStandardMaterial({ color: 0x0f1a30, roughness: 0.82, metalness: 0.18 });
    const ledBlueMat = new THREE.MeshBasicMaterial({ color: 0x0ea5e9 });
    const ledOrangeMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });

    for (const sx of [-1, 1]) {
      // Two stepped side tiers
      const lower = new THREE.Mesh(new THREE.BoxGeometry(6, 4.5, ARENA.length + 18), standMat);
      lower.position.set(sx * (hw + 5.5), 2.25, 0);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(8, 9.5, ARENA.length + 24), standMat);
      upper.position.set(sx * (hw + 12.2), 4.75, 0);
      const led = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 1.35, ARENA.length - 4),
        sx < 0 ? ledBlueMat : ledOrangeMat,
      );
      led.position.set(sx * (hw + 0.6), 1.4, 0);
      this.scene.add(lower, upper, led);
    }

    // Rear stands behind both ends (wrapping the stadium 360 degrees)
    for (const sz of [-1, 1]) {
      const endStand = new THREE.Mesh(new THREE.BoxGeometry(ARENA.width + 26, 9, 8), standMat);
      endStand.position.set(0, 4.5, sz * (hl + gd + 6.5));
      const endLed = new THREE.Mesh(
        new THREE.BoxGeometry(ARENA.width - 12, 1.3, 0.4),
        sz < 0 ? ledBlueMat : ledOrangeMat,
      );
      endLed.position.set(0, 1.4, sz * (hl + gd + 2.2));
      this.scene.add(endStand, endLed);
    }

    const crowdGeo = new THREE.BoxGeometry(0.85, 0.95, 0.85);
    const crowdMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const crowdCount = 420;
    const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, crowdCount);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let i = 0; i < crowdCount; i++) {
      if (i < 280) {
        const side = i % 2 === 0 ? -1 : 1;
        const zPos = ((i * 17.3) % (ARENA.length + 4)) - (ARENA.length + 4) / 2;
        const tier = Math.floor((i / 2) % 5);
        dummy.position.set(side * (hw + 4.4 + tier * 2.2), 2.8 + tier * 1.9, zPos);
        color.setHex(i % 4 === 0 ? 0xffffff : zPos < 0 ? 0x38bdf8 : 0xffa94d);
      } else {
        const j = i - 280;
        const endSign = j % 2 === 0 ? -1 : 1;
        const xPos = ((j * 13.7) % (ARENA.width + 10)) - (ARENA.width + 10) / 2;
        const tier = Math.floor((j / 2) % 4);
        dummy.position.set(xPos, 3.0 + tier * 1.85, endSign * (hl + gd + 3.2 + tier * 1.8));
        color.setHex(j % 4 === 0 ? 0xffffff : endSign < 0 ? 0x38bdf8 : 0xffa94d);
      }
      dummy.updateMatrix();
      crowd.setMatrixAt(i, dummy.matrix);
      crowd.setColorAt(i, color);
    }
    crowd.instanceMatrix.needsUpdate = true;
    if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
    this.scene.add(crowd);

    // Goal frames, deep side panels & translucent back nets
    for (const team of ['blue', 'orange'] as Team[]) {
      const sign = team === 'blue' ? -1 : 1;
      const teamColor = team === 'blue' ? 0x1e90ff : 0xff7a18;
      const postMat = new THREE.MeshStandardMaterial({
        color: teamColor,
        emissive: teamColor,
        emissiveIntensity: 0.65,
      });
      const netMat = new THREE.MeshBasicMaterial({
        map: hexTex,
        color: teamColor,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const depthMat = new THREE.MeshStandardMaterial({
        color: 0x0b1326,
        roughness: 0.85,
        metalness: 0.25,
        side: THREE.DoubleSide,
      });

      const zFront = sign * hl;
      const zBack = sign * (hl + gd);
      const zMid = sign * (hl + gd / 2);

      const postGeo = new THREE.BoxGeometry(0.8, gh, 0.8);
      const postL = new THREE.Mesh(postGeo, postMat);
      postL.position.set(-ghw, gh / 2, zFront);
      const postR = new THREE.Mesh(postGeo, postMat);
      postR.position.set(ghw, gh / 2, zFront);
      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(ghw * 2 + 0.8, 0.8, 0.8), postMat);
      crossbar.position.set(0, gh, zFront);
      this.scene.add(postL, postR, crossbar);

      // Side & roof tunnel panels for true goal depth
      const sidePanelGeo = new THREE.PlaneGeometry(gd, gh);
      const sideL = new THREE.Mesh(sidePanelGeo, depthMat);
      sideL.rotation.y = Math.PI / 2;
      sideL.position.set(-ghw, gh / 2, zMid);
      const sideR = sideL.clone();
      sideR.position.x = ghw;
      const roofPanel = new THREE.Mesh(new THREE.PlaneGeometry(ghw * 2, gd), depthMat);
      roofPanel.rotation.x = Math.PI / 2;
      roofPanel.position.set(0, gh, zMid);
      this.scene.add(sideL, sideR, roofPanel);

      const backNet = new THREE.Mesh(new THREE.PlaneGeometry(ghw * 2, gh), netMat);
      backNet.position.set(0, gh / 2, zBack);
      const goalFloor = new THREE.Mesh(new THREE.PlaneGeometry(ghw * 2, gd), netMat);
      goalFloor.rotation.x = -Math.PI / 2;
      goalFloor.position.set(0, 0.04, zMid);
      this.scene.add(backNet, goalFloor);

      const wingW = hw - ghw;
      const wingGeo = new THREE.PlaneGeometry(wingW, h);
      const wingL = new THREE.Mesh(wingGeo, wallMat);
      wingL.position.set(-ghw - wingW / 2, h / 2, zFront);
      const wingR = new THREE.Mesh(wingGeo, wallMat);
      wingR.position.set(ghw + wingW / 2, h / 2, zFront);
      this.scene.add(wingL, wingR);
    }

    // Clean floodlight towers (no distracting volumetric haze cones)
    const pillarGeo = new THREE.BoxGeometry(2.0, 29, 2.0);
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1a2640, roughness: 0.55, metalness: 0.5 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xf4fbff });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pillar = new THREE.Mesh(pillarGeo, pillarMat);
        pillar.position.set(sx * (hw + 8), 14.5, sz * (hl + 8));
        const bulb = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.8, 2.2), bulbMat);
        bulb.position.set(sx * (hw + 7), 28.5, sz * (hl + 7));
        this.scene.add(pillar, bulb);
      }
    }
  }

  private initParticlePools(): void {
    const expGeo = new THREE.BoxGeometry(0.95, 0.95, 0.95);
    for (let i = 0; i < 60; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const mesh = new THREE.Mesh(expGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.particles.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1.5, gravity: 22 });
    }

    const sparkGeo = new THREE.BoxGeometry(0.32, 0.32, 0.85);
    for (let i = 0; i < 28; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffe066,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.sparkParticles.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.45, gravity: 18 });
    }

    const trailGeo = new THREE.SphereGeometry(0.36, 6, 6);
    for (let i = 0; i < 42; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffb703,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(trailGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.boostTrailParticles.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.35, gravity: -3 });
    }
  }

  private ensurePadVisual(pad: BoostPadState): PadVisual {
    let vis = this.padVisuals.get(pad.id);
    if (vis) return vis;

    const group = new THREE.Group();
    group.position.set(pad.x, 0.08, pad.z);

    const ringRadius = pad.isBig ? 1.7 : 0.98;
    const ringGeo = new THREE.RingGeometry(ringRadius * 0.55, ringRadius, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffc83d,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    group.add(ring);

    const orbGeo = pad.isBig
      ? new THREE.OctahedronGeometry(0.92, 0)
      : new THREE.SphereGeometry(0.42, 10, 10);
    const orbMat = new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xffa200,
      emissiveIntensity: 1.15,
      roughness: 0.18,
    });
    const orb = new THREE.Mesh(orbGeo, orbMat);
    orb.position.y = pad.isBig ? 1.28 : 0.55;
    group.add(orb);

    this.scene.add(group);
    vis = { group, orb, ring };
    this.padVisuals.set(pad.id, vis);
    return vis;
  }

  triggerBallHitSparks(pos: Vec3, team: Team): void {
    const color = team === 'blue' ? 0x5cc8ff : 0xffb347;
    for (let i = 0; i < 10; i++) {
      const p = this.sparkParticles[this.sparkCursor % this.sparkParticles.length];
      this.sparkCursor += 1;
      p.mesh.position.set(pos.x, pos.y, pos.z);
      (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(i % 2 === 0 ? color : 0xffffff);
      const ang = Math.random() * Math.PI * 2;
      const spd = 8 + Math.random() * 18;
      p.vx = Math.cos(ang) * spd;
      p.vy = 4 + Math.random() * 12;
      p.vz = Math.sin(ang) * spd;
      p.life = 0.3 + Math.random() * 0.2;
      p.maxLife = p.life;
      p.mesh.visible = true;
    }
  }

  triggerGoalExplosionFX(scoringTeam: Team): void {
    const originZ = scoringTeam === 'blue' ? ARENA.halfLength + 1 : -ARENA.halfLength - 1;
    const color = scoringTeam === 'blue' ? 0x00e5ff : 0xff9f1c;
    const dirZ = scoringTeam === 'blue' ? -1 : 1;

    this.goalShockwave.position.set(0, 2.5, originZ);
    this.goalShockwave.scale.setScalar(1);
    (this.goalShockwave.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.goalShockwave.material as THREE.MeshBasicMaterial).opacity = 0.65;
    this.goalShockwave.visible = true;
    this.shockwaveLife = 0.85;
    this.shakeLife = 0.42;

    for (const p of this.particles) {
      p.mesh.position.set((Math.random() - 0.5) * 10, 1.5 + Math.random() * 4.5, originZ);
      (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(
        Math.random() > 0.35 ? color : 0xffffff,
      );
      p.vx = (Math.random() - 0.5) * 32;
      p.vy = 10 + Math.random() * 22;
      p.vz = dirZ * (14 + Math.random() * 32);
      p.life = 1.4 + Math.random() * 0.7;
      p.maxLife = p.life;
      p.mesh.visible = true;
    }
  }

  private spawnBoostTrail(car: CarState): void {
    const p = this.boostTrailParticles[this.trailCursor % this.boostTrailParticles.length];
    this.trailCursor += 1;
    const fwdX = Math.sin(car.yaw);
    const fwdZ = Math.cos(car.yaw);
    p.mesh.position.set(
      car.position.x - fwdX * 2.35 + (Math.random() - 0.5) * 0.4,
      car.position.y + 0.05 + (Math.random() - 0.5) * 0.25,
      car.position.z - fwdZ * 2.35 + (Math.random() - 0.5) * 0.4,
    );
    (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(
      Math.random() > 0.4 ? 0xffb703 : 0xff5a00,
    );
    p.vx = -fwdX * 3 + (Math.random() - 0.5) * 1.5;
    p.vy = 0.5 + Math.random() * 1.2;
    p.vz = -fwdZ * 3 + (Math.random() - 0.5) * 1.5;
    p.life = 0.28 + Math.random() * 0.14;
    p.maxLife = p.life;
    p.mesh.scale.setScalar(1);
    p.mesh.visible = true;
  }

  private updatePool(pool: FXParticle[], dt: number, fadeScale: boolean): void {
    for (const p of pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      if (fadeScale) {
        p.mesh.scale.setScalar(Math.max(0.1, p.life / p.maxLife));
      } else {
        p.mesh.rotation.x += 5 * dt;
        p.mesh.rotation.y += 4 * dt;
        p.mesh.scale.setScalar(Math.min(1, p.life));
      }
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
    this.trailSpawnTimer += dt;
    const emitTrail = this.trailSpawnTimer >= 0.03;
    if (emitTrail) this.trailSpawnTimer = 0;

    // Sync ball using exact physical quaternion so hexagonal panels roll naturally
    this.ballMesh.position.set(ball.position.x, ball.position.y, ball.position.z);
    if (ball.quaternion) {
      this.ballMesh.quaternion.set(
        ball.quaternion.x,
        ball.quaternion.y,
        ball.quaternion.z,
        ball.quaternion.w,
      );
    } else {
      this.ballMesh.rotation.x += ball.angularVelocity.x * dt;
      this.ballMesh.rotation.y += ball.angularVelocity.y * dt;
      this.ballMesh.rotation.z += ball.angularVelocity.z * dt;
    }

    const shadowScale = computeBallShadowScale(ball.position.y);
    this.ballShadowRing.position.set(ball.position.x, 0.05, ball.position.z);
    this.ballShadowRing.scale.setScalar(shadowScale);

    // Sync active cars and hide inactive ones (e.g. bots during Training Mode)
    const activeCarIds = new Set(cars.map((c) => c.id));
    for (const [id, mesh] of this.carMeshes.entries()) {
      mesh.visible = activeCarIds.has(id);
    }

    let humanSpeed = 0;
    let humanBoosting = false;

    for (const car of cars) {
      let mesh = this.carMeshes.get(car.id);
      if (!mesh) {
        this.carMeta.set(car.id, { team: car.team, isHuman: car.isHuman });
        mesh = this.instantiateCarMesh(car.team, car.isHuman);
        this.carMeshes.set(car.id, mesh);
        this.scene.add(mesh);
      }

      mesh.visible = true;
      mesh.position.set(car.position.x, car.position.y, car.position.z);
      mesh.rotation.y = car.yaw;

      const fwdSpeed =
        car.velocity.x * Math.sin(car.yaw) + car.velocity.z * Math.cos(car.yaw);

      if (car.isHuman) {
        humanSpeed = Math.hypot(car.velocity.x, car.velocity.z);
        humanBoosting = car.isBoosting;
      }

      const pivot = mesh.getObjectByName('bodyPivot');
      if (pivot) {
        pivot.rotation.x = car.isFlipping ? car.flipProgress * Math.PI * 2 : 0;
        pivot.rotation.z = car.isGrounded ? THREE.MathUtils.clamp(-car.steerAngle * 0.08, -0.09, 0.09) : 0;
      }

      // Spin wheels according to longitudinal speed & steer front pivots (GLB rotated PI flips local X sign)
      const rollSign = mesh.userData.isGlbModel ? -1 : 1;
      const nextRoll = (mesh.userData.wheelRollAngle as number) + (fwdSpeed / 0.45) * dt * rollSign;
      mesh.userData.wheelRollAngle = nextRoll;
      const rolling = mesh.userData.rollingMeshes as THREE.Object3D[] | undefined;
      if (rolling) {
        // GLB wheels compose roll over their stored base orientation
        for (const w of rolling) applyWheelRoll(w, nextRoll);
      }
      const fl = mesh.userData.wheelFLPivot as THREE.Object3D | undefined;
      const fr = mesh.userData.wheelFRPivot as THREE.Object3D | undefined;
      if (fl && fr) {
        const steerVisual = car.steerAngle * 0.42 * ((mesh.userData.steerSign as number) ?? 1);
        fl.rotation.y = steerVisual;
        fr.rotation.y = steerVisual;
      }

      // Blob shadow stands in whenever real shadows are off (manual Normal
      // quality or adaptive quality having shed them under load)
      const shadow = mesh.getObjectByName('carBlobShadow');
      if (shadow) {
        shadow.visible = !this.shadowsEnabled;
        if (shadow.visible) {
          shadow.position.y = 0.04 - car.position.y;
          const heightScale = Math.max(0.55, 1 - Math.max(0, car.position.y - 0.65) * 0.08);
          shadow.scale.setScalar(heightScale);
        }
      }

      const flame = mesh.getObjectByName('boostFlame');
      if (flame) {
        flame.visible = car.isBoosting;
        if (car.isBoosting) {
          flame.scale.set(1, 1, 0.8 + Math.sin(this.animTime * 48) * 0.28);
          if (emitTrail) this.spawnBoostTrail(car);
        }
      }

      const marker = mesh.getObjectByName('playerMarker');
      if (marker) {
        marker.position.y = 2.35 + Math.sin(this.animTime * 5) * 0.18;
      }
    }

    // Sync boost pads
    for (const pad of pads) {
      const vis = this.ensurePadVisual(pad);
      vis.orb.visible = pad.active;
      (vis.ring.material as THREE.MeshBasicMaterial).opacity = pad.active ? 0.92 : 0.2;
      if (pad.active) {
        vis.orb.rotation.y = this.animTime * 2.5;
        vis.orb.position.y =
          (pad.isBig ? 1.28 : 0.55) + Math.sin(this.animTime * 3.5 + pad.x) * 0.16;
      }
    }

    // Goal shockwave expansion
    if (this.shockwaveLife > 0) {
      this.shockwaveLife -= dt;
      if (this.shockwaveLife <= 0) {
        this.goalShockwave.visible = false;
      } else {
        const progress = 1 - this.shockwaveLife / 0.85;
        this.goalShockwave.scale.setScalar(1 + progress * 22);
        (this.goalShockwave.material as THREE.MeshBasicMaterial).opacity =
          0.65 * (1 - progress);
      }
    }

    this.updatePool(this.particles, dt, false);
    this.updatePool(this.sparkParticles, dt, true);
    this.updatePool(this.boostTrailParticles, dt, true);

    // Dynamic speed FOV (62 -> 72 deg) + goal explosion camera shake
    const targetFov = 62 + Math.min(10, Math.max(0, (humanSpeed - 18) * 0.55) + (humanBoosting ? 3.5 : 0));
    this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 8);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeLife > 0) {
      this.shakeLife = Math.max(0, this.shakeLife - dt);
      const amp = (this.shakeLife / 0.42) * 0.65;
      shakeX = (Math.random() - 0.5) * amp;
      shakeY = (Math.random() - 0.5) * amp;
    }

    this.camera.position.set(
      cameraPose.position.x + shakeX,
      cameraPose.position.y + shakeY,
      cameraPose.position.z,
    );
    this.camera.lookAt(cameraPose.lookAt.x, cameraPose.lookAt.y, cameraPose.lookAt.z);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  render(): void {
    if (this.bloomEnabled) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    this.dracoLoader.dispose();
    this.envRT.dispose();
    this.pmremGenerator.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
