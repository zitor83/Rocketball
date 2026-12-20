import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { ARENA, BALL, VISUAL } from '../config/constants';
import type { BallState, BoostPadState, CarState, GraphicsQuality, Team, Vec3 } from '../types/game';
import type { CameraPose } from './CameraRig';
import { AdaptiveQualityController, settingsForLevel } from './AdaptiveQuality';
import { applyWheelRoll, disposeCarMeshGroup, prepareGlbWheels } from './carWheels';
import {
  WallImpactTracker,
  brakeLightIntensity,
  chromaticIntensityForSpeed,
  crowdWaveOffset,
  effectsScaleForLevel,
  ledGoalMessage,
  stadiumAnimationEnabled,
} from './visualFx';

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

let cachedGlowTex: THREE.CanvasTexture | null = null;
/** Soft radial sprite used by floodlight glows and under-car team light. */
function getGlowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return null;
  if (cachedGlowTex) return cachedGlowTex;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  cachedGlowTex = new THREE.CanvasTexture(canvas);
  return cachedGlowTex;
}

function buildUnderGlow(accentColor: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(4.4, 6.0);
  geo.rotateX(-Math.PI / 2);
  const tex = getGlowTexture();
  const mat = new THREE.MeshBasicMaterial({
    ...(tex ? { map: tex } : {}),
    color: accentColor,
    transparent: true,
    opacity: VISUAL.underGlowOpacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glow = new THREE.Mesh(geo, mat);
  glow.name = 'underGlow';
  glow.position.set(0, -0.58, 0);
  glow.renderOrder = 2;
  return glow;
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

  // Headlights (emissive so bloom catches them)
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xe6f9ff,
    emissive: 0xcfefff,
    emissiveIntensity: VISUAL.headlightIntensity,
    roughness: 0.25,
  });
  const headL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.1), headMat);
  headL.position.set(-0.62, 0.08, 2.13);
  const headR = headL.clone();
  headR.position.x = 0.62;
  pivot.add(headL, headR);

  // Red brake/tail lights (intensity rises when braking, see syncState)
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0x550a18,
    emissive: 0xff2d55,
    emissiveIntensity: 0.8,
    roughness: 0.3,
  });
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
  const innerFlameGeo = new THREE.ConeGeometry(0.22, 1.7, 8);
  innerFlameGeo.rotateX(-Math.PI / 2);
  const innerFlame = new THREE.Mesh(
    innerFlameGeo,
    new THREE.MeshBasicMaterial({
      color: 0xfff6d8,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  innerFlame.name = 'boostFlameInner';
  innerFlame.position.set(0, -0.04, -3.0);
  innerFlame.visible = false;
  pivot.add(innerFlame);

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
  root.add(buildUnderGlow(accentColor));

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
  root.userData.headMat = headMat;
  root.userData.tailMat = tailMat;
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
  /** Scale growth per second for smoke/dust puffs (0 = shrink-fade). */
  growRate?: number;
  baseOpacity?: number;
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
  private floorMat!: THREE.MeshPhysicalMaterial;
  private readonly padVisuals = new Map<string, PadVisual>();
  private readonly ballMesh: THREE.Mesh;
  private readonly ballMat: THREE.MeshPhysicalMaterial;
  private readonly ballShadowRing: THREE.Mesh;
  private readonly goalShockwave: THREE.Mesh;
  private readonly particles: FXParticle[] = [];
  private readonly sparkParticles: FXParticle[] = [];
  private readonly boostTrailParticles: FXParticle[] = [];
  private readonly smokeParticles: FXParticle[] = [];
  private readonly ballTrailParticles: FXParticle[] = [];
  private smokeCursor = 0;
  private ballTrailCursor = 0;
  private ballTrailTimer = 0;
  private readonly finalPass: ShaderPass;
  private readonly goalFlash: THREE.PointLight;
  private goalFlashLife = 0;
  private readonly wallImpacts = new WallImpactTracker();
  private wallMaterial: THREE.ShaderMaterial | null = null;
  private readonly ledMaterials: THREE.MeshBasicMaterial[] = [];
  private ledBaseTextures: THREE.CanvasTexture[] = [];
  private ledGoalTextures: Partial<Record<Team, THREE.CanvasTexture>> = {};
  private ledFlashUntil = 0;
  private crowd: THREE.InstancedMesh | null = null;
  private crowdBase: Float32Array | null = null;
  private crowdPhase: Float32Array | null = null;
  private crowdTimer = 0;
  private crowdExcitement = 0;
  private crowdResting = false;
  private readonly crowdDummy = new THREE.Object3D();
  private readonly floodlightGlows: THREE.Sprite[] = [];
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

    // Procedural stadium environment: the paint reflects floodlight strips
    // and blue/orange end glows instead of a generic room (0 external assets)
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmremGenerator.fromScene(this.buildStadiumEnvironmentScene(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = VISUAL.environmentIntensity;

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
    // Final grade: subtle vignette + speed-only chromatic aberration.
    // Runs before OutputPass, in linear HDR; intensities are capped low
    // in visualFx so it cannot burn the scene at speed.
    this.finalPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uVignette: { value: VISUAL.vignetteStrength },
        uChromatic: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float uVignette;
        uniform float uChromatic;
        varying vec2 vUv;
        void main() {
          vec2 centered = vUv - 0.5;
          float dist = length(centered);
          vec2 shift = centered * uChromatic * (0.35 + dist);
          vec3 color;
          color.r = texture2D(tDiffuse, vUv + shift).r;
          color.g = texture2D(tDiffuse, vUv).g;
          color.b = texture2D(tDiffuse, vUv - shift).b;
          color *= 1.0 - uVignette * smoothstep(0.42, 0.92, dist);
          gl_FragColor = vec4(color, 1.0);
        }`,
    });
    this.composer.addPass(this.finalPass);
    this.composer.addPass(new OutputPass());

    // Reused goal flash light (intensity animated in syncState)
    this.goalFlash = new THREE.PointLight(0xffffff, 0, 90, 1.6);
    this.goalFlash.position.set(0, 6, 0);
    this.scene.add(this.goalFlash);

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
      roughness: 1.0,
      roughnessMap: ballTextures.roughnessMap,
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
      emissive: accentColor,
      emissiveIntensity: 0.25,
      metalness: 0.8,
      roughness: 0.22,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xe6f9ff,
      emissive: 0xcfefff,
      emissiveIntensity: VISUAL.headlightIntensity,
      roughness: 0.25,
    });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x550a18,
      emissive: 0xff2d55,
      emissiveIntensity: 0.8,
      roughness: 0.3,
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
        } else if (n === 'lights_red' || matName === 'taillight_glass') {
          obj.material = tailMat;
        } else if (n === 'lights' || n === 'leds' || matName === 'projector_glass' || matName === 'turn_signal_led') {
          obj.material = headMat;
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
    const innerFlameGeo = new THREE.ConeGeometry(0.2, 1.6, 8);
    innerFlameGeo.rotateX(-Math.PI / 2);
    const innerFlame = new THREE.Mesh(
      innerFlameGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfff6d8,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    innerFlame.name = 'boostFlameInner';
    innerFlame.position.set(0, -0.22, -2.95);
    innerFlame.visible = false;
    pivot.add(innerFlame);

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
    root.add(buildUnderGlow(accentColor));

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
    root.userData.headMat = headMat;
    root.userData.tailMat = tailMat;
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
    // Stadium dressing sheds with the same ladder: floodlight glows go
    // with the shadows-off step, LED/crowd animation stops there too
    // (checked per frame in syncState via stadiumAnimationEnabled).
    for (const glow of this.floodlightGlows) {
      glow.visible = this.adaptiveQuality.level < 3;
    }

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
      const glow = mesh.getObjectByName('underGlow') as THREE.Mesh | undefined;
      if (glow) (glow.material as THREE.MeshBasicMaterial).color.setHex(accentHex);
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

  /**
   * Tiny procedural stadium used only as a PMREM reflection source:
   * dark sky/floor, bright floodlight strips overhead and blue/orange
   * glows at each end, so clearcoat paint mirrors the arena it races in.
   */
  private buildStadiumEnvironmentScene(): THREE.Scene {
    const env = new THREE.Scene();
    const room = new THREE.Mesh(
      new THREE.BoxGeometry(60, 30, 90),
      new THREE.MeshBasicMaterial({ color: 0x0a1428, side: THREE.BackSide }),
    );
    room.position.y = 8;
    env.add(room);

    const strip = (
      color: number,
      gain: number,
      w: number,
      h: number,
      x: number,
      y: number,
      z: number,
      ry = 0,
      rx = 0,
    ) => {
      const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      mat.color.setHex(color).multiplyScalar(gain);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, 0);
      env.add(mesh);
    };

    // Floodlight strips overhead (the long highlights on the paint)
    for (const x of [-16, 16]) {
      strip(0xf4fbff, VISUAL.envFloodlightGain, 4, 70, x, 20, 0, 0, Math.PI / 2);
    }
    strip(0xdff3ff, VISUAL.envFloodlightGain * 0.55, 26, 3, 0, 21, 0, 0, Math.PI / 2);
    // Team end glows
    strip(0x1e90ff, 2.6, 44, 9, 0, 5, -44);
    strip(0xff7a18, 2.6, 44, 9, 0, 5, 44, Math.PI);
    // Side LED bands
    strip(0x38bdf8, 1.4, 80, 2.4, -29, 3, 0, Math.PI / 2);
    strip(0xffa94d, 1.4, 80, 2.4, 29, 3, 0, -Math.PI / 2);
    // Dim green floor bounce
    strip(0x1b6c3c, 0.5, 56, 86, 0, -6, 0, 0, -Math.PI / 2);
    return env;
  }

  private setupLights(): THREE.DirectionalLight {
    const hemi = new THREE.HemisphereLight(0xdff3ff, 0x163826, 0.8);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff8ed, 1.35);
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

    // Team rim lights from each end (no shadows): blue behind the blue
    // goal, orange behind the orange goal, so cars separate from the turf.
    const rimBlue = new THREE.DirectionalLight(0x7fd8ff, VISUAL.rimLightBlue);
    rimBlue.position.set(-24, 22, -52);
    this.scene.add(rimBlue);
    const rimOrange = new THREE.DirectionalLight(0xffb37f, VISUAL.rimLightOrange);
    rimOrange.position.set(24, 22, 52);
    this.scene.add(rimOrange);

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
    roughnessMap: THREE.CanvasTexture;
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

    const rough = document.createElement('canvas');
    rough.width = 512;
    rough.height = 256;
    const rctx = rough.getContext('2d')!;

    ctx.fillStyle = '#d7e3ee';
    ctx.fillRect(0, 0, base.width, base.height);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, em.width, em.height);
    bctx.fillStyle = '#d0d0d0';
    bctx.fillRect(0, 0, bump.width, bump.height);
    // Panels fairly rough, seams smooth so they catch a sharper highlight
    rctx.fillStyle = '#9a9a9a';
    rctx.fillRect(0, 0, rough.width, rough.height);

    // Metallic hexagonal panel pattern; seams are recessed in bumpMap and glow on emissiveMap
    ctx.strokeStyle = '#182436';
    ctx.lineWidth = 7;
    ectx.strokeStyle = '#ffffff';
    ectx.lineWidth = 4;
    bctx.strokeStyle = '#202020';
    bctx.lineWidth = 8;
    rctx.strokeStyle = '#2a2a2a';
    rctx.lineWidth = 6;

    const r = 28;
    const h = Math.sqrt(3) * r;
    for (let row = -1; row < 7; row++) {
      for (let col = -1; col < 14; col++) {
        const cx = col * r * 1.5;
        const cy = row * h + (col % 2 === 0 ? 0 : h / 2);
        ctx.beginPath();
        ectx.beginPath();
        bctx.beginPath();
        rctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const ang = (Math.PI / 3) * i;
          const x = cx + r * Math.cos(ang);
          const y = cy + r * Math.sin(ang);
          if (i === 0) {
            ctx.moveTo(x, y);
            ectx.moveTo(x, y);
            bctx.moveTo(x, y);
            rctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
            ectx.lineTo(x, y);
            bctx.lineTo(x, y);
            rctx.lineTo(x, y);
          }
        }
        ctx.closePath();
        ectx.closePath();
        bctx.closePath();
        rctx.closePath();
        if ((row + col) % 3 === 0) {
          ctx.fillStyle = '#2c3a4f';
          ctx.fill();
        }
        ctx.stroke();
        ectx.stroke();
        bctx.stroke();
        rctx.stroke();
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
    const roughnessMap = new THREE.CanvasTexture(rough);
    return { map, bumpMap, emissiveMap, roughnessMap };
  }

  private createLedTexture(message: string, bg: string, fg: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, 0, canvas.width, 10);
    ctx.fillRect(0, canvas.height - 10, canvas.width, 10);
    ctx.font = '900 74px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fg;
    ctx.fillText(message, canvas.width / 2, canvas.height / 2 + 2);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(3, 1);
    tex.anisotropy = 4;
    return tex;
  }

  /**
   * Translucent hex wall with fresnel edge glow and expanding impact
   * rings. One shared material for every wall panel; impacts are fed
   * through uniforms by WallImpactTracker (see syncState).
   */
  private createWallMaterial(hexTex: THREE.CanvasTexture): THREE.ShaderMaterial {
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uMap: { value: hexTex },
        uRepeat: { value: new THREE.Vector2(6, 1.5) },
        uColor: { value: new THREE.Color(0x7dd3fc) },
        uBaseOpacity: { value: VISUAL.wallBaseOpacity },
        uFresnelStrength: { value: VISUAL.wallFresnelStrength },
        uImpactStrength: { value: VISUAL.wallImpactStrength },
        uImpacts: {
          value: Array.from({ length: 4 }, () => new THREE.Vector4(0, -100, 0, 1)),
        },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        void main() {
          vUv = uv;
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorldPos = world.xyz;
          vNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec2 uRepeat;
        uniform vec3 uColor;
        uniform float uBaseOpacity;
        uniform float uFresnelStrength;
        uniform float uImpactStrength;
        uniform vec4 uImpacts[4];
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        void main() {
          vec4 tex = texture2D(uMap, vUv * uRepeat);
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float facing = abs(dot(viewDir, normalize(vNormal)));
          float fresnel = pow(1.0 - facing, 2.0);
          float impact = 0.0;
          for (int i = 0; i < 4; i++) {
            float age = uImpacts[i].w;
            if (age < 0.9) {
              float dist = distance(vWorldPos, uImpacts[i].xyz);
              float ringRadius = age * 20.0;
              float ring = exp(-abs(dist - ringRadius) * 0.55);
              float core = exp(-dist * 0.35);
              impact += (ring * 0.8 + core) * (1.0 - age / 0.9);
            }
          }
          float alpha = tex.a * uBaseOpacity
            + fresnel * uFresnelStrength * 0.35
            + impact * uImpactStrength * 0.45;
          vec3 color = uColor * (0.75 + fresnel * 1.1 + impact * 1.6);
          gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.82));
        }`,
    });
    this.wallMaterial = material;
    return material;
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
    // Slight clearcoat sheen: night turf catching the floodlights
    this.floorMat = new THREE.MeshPhysicalMaterial({
      map: grass.map,
      bumpMap: grass.bumpMap,
      bumpScale: 0.14,
      roughness: 0.72,
      metalness: 0.0,
      clearcoat: 0.18,
      clearcoatRoughness: 0.65,
      envMapIntensity: 0.35,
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

    // Translucent hex walls with fresnel edges + impact rings (shared shader)
    const hexTex = this.createHexWallTexture();
    const wallMat = this.createWallMaterial(hexTex);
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
    const cornerMat = wallMat;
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
    // Animated LED boards: scrolling canvas text, goal message on score.
    // Textures are created once; scrolling is a texture offset, no redraws.
    const ledBlueTex = this.createLedTexture('ROCKETBALL • ', '#075985', '#e0f2fe');
    const ledOrangeTex = this.createLedTexture('ROCKETBALL • ', '#9a3412', '#ffedd5');
    this.ledBaseTextures = [ledBlueTex, ledOrangeTex];
    this.ledGoalTextures = {
      blue: this.createLedTexture(`${ledGoalMessage('blue')} `, '#0369a1', '#ffffff'),
      orange: this.createLedTexture(`${ledGoalMessage('orange')} `, '#c2410c', '#ffffff'),
    };
    const ledBlueMat = new THREE.MeshBasicMaterial({ map: ledBlueTex });
    const ledOrangeMat = new THREE.MeshBasicMaterial({ map: ledOrangeTex });
    this.ledMaterials.push(ledBlueMat, ledOrangeMat);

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
    // Remember base positions/phases for the crowd wave in syncState
    this.crowd = crowd;
    this.crowdBase = new Float32Array(crowdCount * 3);
    this.crowdPhase = new Float32Array(crowdCount);
    {
      const m = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      for (let i = 0; i < crowdCount; i++) {
        crowd.getMatrixAt(i, m);
        pos.setFromMatrixPosition(m);
        this.crowdBase[i * 3] = pos.x;
        this.crowdBase[i * 3 + 1] = pos.y;
        this.crowdBase[i * 3 + 2] = pos.z;
        this.crowdPhase[i] = (pos.x + pos.z) * 0.14;
      }
    }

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
        const glowTex = getGlowTexture();
        if (glowTex) {
          const glow = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: glowTex,
              color: 0xdff3ff,
              transparent: true,
              opacity: VISUAL.floodlightGlowOpacity,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            }),
          );
          glow.position.copy(bulb.position);
          glow.scale.setScalar(VISUAL.floodlightGlowScale);
          this.scene.add(glow);
          this.floodlightGlows.push(glow);
        }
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

    // Drift smoke / landing dust: soft spheres that grow and fade
    const smokeGeo = new THREE.SphereGeometry(0.55, 8, 6);
    for (let i = 0; i < 40; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xcfd8e3,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(smokeGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.smokeParticles.push({
        mesh, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.8, gravity: -1.2,
        growRate: 1.8, baseOpacity: 0.3,
      });
    }

    // Ball speed trail: small additive orbs in the last-touch team colour
    const ballTrailGeo = new THREE.SphereGeometry(0.85, 8, 6);
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x5cc8ff,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ballTrailGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.ballTrailParticles.push({
        mesh, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.3, gravity: 0,
        baseOpacity: 0.5,
      });
    }
  }

  private spawnSmoke(x: number, y: number, z: number, spread: number, tint: number): void {
    const p = this.smokeParticles[this.smokeCursor % this.smokeParticles.length];
    this.smokeCursor += 1;
    p.mesh.position.set(x + (Math.random() - 0.5) * spread, y, z + (Math.random() - 0.5) * spread);
    (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(tint);
    p.vx = (Math.random() - 0.5) * 2.4;
    p.vy = 0.8 + Math.random() * 1.4;
    p.vz = (Math.random() - 0.5) * 2.4;
    p.life = 0.55 + Math.random() * 0.4;
    p.maxLife = p.life;
    p.mesh.scale.setScalar(0.7);
    p.mesh.visible = true;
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
    const fxScale = effectsScaleForLevel(this.adaptiveQuality.level);

    // LED boards flash the goal message, crowd jumps, flash light pops
    const goalTex = this.ledGoalTextures[scoringTeam];
    if (goalTex) {
      for (const mat of this.ledMaterials) {
        mat.map = goalTex;
        mat.needsUpdate = true;
      }
      this.ledFlashUntil = this.animTime + VISUAL.ledGoalMessageSec;
    }
    this.crowdExcitement = 1;
    this.goalFlash.position.set(0, 7, originZ);
    this.goalFlash.color.setHex(color);
    this.goalFlash.intensity = VISUAL.goalFlashIntensity;
    this.goalFlashLife = 0.55;

    this.goalShockwave.position.set(0, 2.5, originZ);
    this.goalShockwave.scale.setScalar(1);
    (this.goalShockwave.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.goalShockwave.material as THREE.MeshBasicMaterial).opacity = 0.65;
    this.goalShockwave.visible = true;
    this.shockwaveLife = 0.85;
    this.shakeLife = 0.42;

    const confetti = [color, 0xffffff, scoringTeam === 'blue' ? 0x1e90ff : 0xff7a18, 0xffe066];
    const activeCount = Math.round(this.particles.length * Math.max(0.35, fxScale));
    this.particles.forEach((p, index) => {
      if (index >= activeCount) {
        p.life = 0;
        p.mesh.visible = false;
        return;
      }
      p.mesh.position.set((Math.random() - 0.5) * 10, 1.5 + Math.random() * 4.5, originZ);
      (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(
        confetti[index % confetti.length],
      );
      p.vx = (Math.random() - 0.5) * 32;
      p.vy = 10 + Math.random() * 22;
      p.vz = dirZ * (14 + Math.random() * 32);
      p.life = 1.4 + Math.random() * 0.7;
      p.maxLife = p.life;
      p.mesh.visible = true;
    });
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
      if (p.baseOpacity !== undefined) {
        (p.mesh.material as THREE.MeshBasicMaterial).opacity =
          p.baseOpacity * Math.min(1, p.life / p.maxLife);
      }
      if (p.growRate) {
        const grown = p.mesh.scale.x + p.growRate * dt;
        p.mesh.scale.setScalar(grown);
      } else if (fadeScale) {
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
    const fxScale = effectsScaleForLevel(this.adaptiveQuality.level);
    const stadiumAnim = stadiumAnimationEnabled(this.adaptiveQuality.level);

    // LED boards: scroll by texture offset (no canvas redraws); restore
    // the base boards after the goal message has had its moment.
    if (this.ledFlashUntil > 0 && this.animTime >= this.ledFlashUntil) {
      this.ledFlashUntil = 0;
      this.ledMaterials.forEach((mat, i) => {
        mat.map = this.ledBaseTextures[i % this.ledBaseTextures.length];
        mat.needsUpdate = true;
      });
    }
    if (stadiumAnim) {
      for (const tex of this.ledBaseTextures) {
        tex.offset.x = (tex.offset.x - dt * VISUAL.ledScrollSpeed) % 1;
      }
      const goalTex = this.ledGoalTextures.blue;
      if (goalTex) goalTex.offset.x = (goalTex.offset.x - dt * VISUAL.ledScrollSpeed * 1.6) % 1;
      const goalTexO = this.ledGoalTextures.orange;
      if (goalTexO) goalTexO.offset.x = (goalTexO.offset.x - dt * VISUAL.ledScrollSpeed * 1.6) % 1;
    }

    // Crowd wave at a reduced update rate; skip matrix updates completely while resting in Normal quality
    this.crowdExcitement = Math.max(0, this.crowdExcitement - dt * 0.35);
    this.crowdTimer += dt;
    if (
      this.crowd &&
      this.crowdBase &&
      this.crowdPhase &&
      this.crowdTimer >= 1 / 20 &&
      (stadiumAnim || !this.crowdResting)
    ) {
      this.crowdTimer = 0;
      const amp = stadiumAnim
        ? VISUAL.crowdWaveAmplitude * (0.55 + this.crowdExcitement * 1.5)
        : 0;
      const count = this.crowdPhase.length;
      for (let i = 0; i < count; i++) {
        this.crowdDummy.position.set(
          this.crowdBase[i * 3],
          this.crowdBase[i * 3 + 1] + crowdWaveOffset(this.crowdPhase[i], this.animTime, amp),
          this.crowdBase[i * 3 + 2],
        );
        this.crowdDummy.updateMatrix();
        this.crowd.setMatrixAt(i, this.crowdDummy.matrix);
      }
      this.crowd.instanceMatrix.needsUpdate = true;
      this.crowdResting = !stadiumAnim;
    }

    // Wall impact rings: detect ball/car contact with the side and end
    // walls from state alone (no physics changes), feed shader uniforms.
    {
      const bp = ball.position;
      const bv = ball.velocity;
      if (Math.abs(bp.x) > ARENA.halfWidth - BALL.radius - 0.4 && Math.abs(bv.x) > 4) {
        this.wallImpacts.record(Math.sign(bp.x) * ARENA.halfWidth, bp.y, bp.z, this.animTime);
      }
      if (
        Math.abs(bp.z) > ARENA.halfLength - BALL.radius - 0.4 &&
        Math.abs(bp.x) > ARENA.goalHalfWidth &&
        Math.abs(bv.z) > 4
      ) {
        this.wallImpacts.record(bp.x, bp.y, Math.sign(bp.z) * ARENA.halfLength, this.animTime);
      }
      for (const car of cars) {
        const speed = Math.hypot(car.velocity.x, car.velocity.z);
        if (Math.abs(car.position.x) > ARENA.halfWidth - 1.6 && speed > 7) {
          this.wallImpacts.record(
            Math.sign(car.position.x) * ARENA.halfWidth,
            Math.max(1, car.position.y),
            car.position.z,
            this.animTime,
          );
        }
      }
      if (this.wallMaterial) {
        const uniforms = this.wallMaterial.uniforms.uImpacts.value as THREE.Vector4[];
        const data = this.wallImpacts.uniformData(this.animTime);
        for (let i = 0; i < uniforms.length; i++) {
          uniforms[i].set(data[i][0], data[i][1], data[i][2], data[i][3]);
        }
      }
    }

    // Goal flash decay
    if (this.goalFlashLife > 0) {
      this.goalFlashLife = Math.max(0, this.goalFlashLife - dt);
      this.goalFlash.intensity =
        VISUAL.goalFlashIntensity * (this.goalFlashLife / 0.55) ** 2;
    }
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

    // Ball speed trail in the last-touch colour
    this.ballTrailTimer += dt;
    const ballSpeed = Math.hypot(ball.velocity.x, ball.velocity.y, ball.velocity.z);
    if (fxScale > 0 && ballSpeed > 22 && this.ballTrailTimer >= 0.022) {
      this.ballTrailTimer = 0;
      const p = this.ballTrailParticles[this.ballTrailCursor % this.ballTrailParticles.length];
      this.ballTrailCursor += 1;
      p.mesh.position.set(ball.position.x, ball.position.y, ball.position.z);
      (p.mesh.material as THREE.MeshBasicMaterial).color.copy(this.ballMat.emissive);
      p.vx = 0; p.vy = 0; p.vz = 0;
      p.life = 0.26;
      p.maxLife = p.life;
      p.mesh.scale.setScalar(0.55 + Math.min(0.7, ballSpeed / 60));
      p.mesh.visible = true;
    }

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
          if (emitTrail && fxScale > 0) this.spawnBoostTrail(car);
        }
      }
      const innerFlame = mesh.getObjectByName('boostFlameInner');
      if (innerFlame) {
        innerFlame.visible = car.isBoosting;
        if (car.isBoosting) {
          innerFlame.scale.set(1, 1, 0.75 + Math.sin(this.animTime * 61 + 1.3) * 0.34);
        }
      }

      // Under-car team glow pinned to the turf, fading with height
      const glow = mesh.getObjectByName('underGlow') as THREE.Mesh | undefined;
      if (glow) {
        glow.visible = this.adaptiveQuality.level < 4;
        glow.position.y = 0.06 - car.position.y;
        const heightFade = Math.max(0.25, 1 - Math.max(0, car.position.y - 0.65) * 0.16);
        (glow.material as THREE.MeshBasicMaterial).opacity =
          VISUAL.underGlowOpacity * heightFade * (0.9 + Math.sin(this.animTime * 6) * 0.1);
        glow.scale.setScalar(0.9 + Math.max(0, car.position.y - 0.65) * 0.05);
      }

      // Live head/tail lights; brake intensity inferred from speed change
      const prevFwd = (mesh.userData.prevFwdSpeed as number | undefined) ?? fwdSpeed;
      mesh.userData.prevFwdSpeed = fwdSpeed;
      const tailMat = mesh.userData.tailMat as THREE.MeshStandardMaterial | undefined;
      if (tailMat) {
        const target = brakeLightIntensity(prevFwd, fwdSpeed, dt);
        tailMat.emissiveIntensity += (target - tailMat.emissiveIntensity) * Math.min(1, dt * 14);
      }
      const headMat = mesh.userData.headMat as THREE.MeshStandardMaterial | undefined;
      if (headMat) {
        headMat.emissiveIntensity =
          VISUAL.headlightIntensity * (car.isBoosting ? 1.18 : 1);
      }

      // Drift smoke inferred from lateral slide (no gameplay state change)
      const latSpeed =
        car.velocity.x * Math.cos(car.yaw) - car.velocity.z * Math.sin(car.yaw);
      if (
        fxScale > 0 &&
        emitTrail &&
        car.isGrounded &&
        Math.abs(latSpeed) > 4.5 &&
        Math.hypot(car.velocity.x, car.velocity.z) > 9
      ) {
        const backX = car.position.x - Math.sin(car.yaw) * 1.5;
        const backZ = car.position.z - Math.cos(car.yaw) * 1.5;
        this.spawnSmoke(backX, 0.35, backZ, 1.6, 0xd7dee8);
        if (fxScale >= 1) this.spawnSmoke(backX, 0.3, backZ, 2.2, 0xb9c4d4);
      }

      // Landing dust when the car touches down after being airborne
      const wasGrounded = mesh.userData.wasGrounded as boolean | undefined;
      const prevY = (mesh.userData.prevY as number | undefined) ?? car.position.y;
      mesh.userData.wasGrounded = car.isGrounded;
      mesh.userData.prevY = car.position.y;
      if (
        fxScale > 0 &&
        wasGrounded === false &&
        car.isGrounded &&
        prevY - car.position.y > 0.012
      ) {
        for (let i = 0; i < 5; i++) {
          this.spawnSmoke(car.position.x, 0.3, car.position.z, 3.2, 0xcbb89a);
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
    this.updatePool(this.smokeParticles, dt, false);
    this.updatePool(this.ballTrailParticles, dt, true);

    // Dynamic speed FOV (62 -> 72 deg) + goal explosion camera shake
    const targetFov = 62 + Math.min(10, Math.max(0, (humanSpeed - 18) * 0.55) + (humanBoosting ? 3.5 : 0));
    this.finalPass.uniforms.uChromatic.value = chromaticIntensityForSpeed(
      humanSpeed,
      humanBoosting,
    );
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
    this.wallMaterial?.dispose();
    for (const tex of this.ledBaseTextures) tex.dispose();
    this.ledGoalTextures.blue?.dispose();
    this.ledGoalTextures.orange?.dispose();
    this.finalPass.dispose();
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
