import type { CarInput } from '../types/game';

const STICK_DEADZONE = 0.12;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function mapTouchJoystickToDrive(
  normX: number,
  normY: number,
): { throttle: number; steer: number } {
  const x = Math.abs(normX) < STICK_DEADZONE ? 0 : clamp(normX, -1, 1);
  const y = Math.abs(normY) < STICK_DEADZONE ? 0 : clamp(normY, -1, 1);

  // Progressive steering curve for fine aiming near center and full lock at the edge
  const curvedX = Math.sign(x) * Math.pow(Math.abs(x), 1.35);
  // In our right-handed Y-up system (+Z forward, +X left), pushing right (x > 0) turns right (steer < 0)
  const steer = -curvedX;

  if (y < -0.25) {
    return { throttle: y, steer };
  }

  // Gentle auto-forward assist when pushing sideways so the car never stalls while steering
  const throttle = clamp(Math.max(y, 0.65 * Math.abs(x)), 0, 1);
  return { throttle, steer };
}

export class InputManager {
  private readonly keys = new Set<string>();
  private touchStickX = 0;
  private touchStickY = 0;
  private touchBoostHeld = false;
  private touchDriftHeld = false;
  private pendingTouchJump = false;
  private pendingKeyJump = false;
  private pendingCameraToggle = false;
  private pendingPauseToggle = false;

  private prevPadJump = false;
  private prevPadCam = false;
  private prevPadPause = false;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onResetBound: () => void;
  private readonly onVisibilityBound: () => void;
  private readonly resetListeners = new Set<() => void>();

  constructor() {
    this.onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onKeyUpBound = (e: KeyboardEvent) => this.handleKeyUp(e);
    this.onResetBound = () => this.resetAllInputs();
    this.onVisibilityBound = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.resetAllInputs();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDownBound);
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('blur', this.onResetBound);
      window.addEventListener('pagehide', this.onResetBound);
      document.addEventListener('visibilitychange', this.onVisibilityBound);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === 'Space') this.pendingKeyJump = true;
      if (code === 'KeyC') this.pendingCameraToggle = true;
      if (code === 'Escape' || code === 'KeyP') this.pendingPauseToggle = true;
    }
    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  setTouchStick(normX: number, normY: number): void {
    this.touchStickX = clamp(normX, -1, 1);
    this.touchStickY = clamp(normY, -1, 1);
  }

  setTouchBoost(held: boolean): void {
    this.touchBoostHeld = held;
  }

  setTouchDrift(held: boolean): void {
    this.touchDriftHeld = held;
  }

  triggerTouchJump(): void {
    this.pendingTouchJump = true;
  }

  onReset(listener: () => void): () => void {
    this.resetListeners.add(listener);
    return () => this.resetListeners.delete(listener);
  }

  resetAllInputs(): void {
    this.keys.clear();
    this.touchStickX = 0;
    this.touchStickY = 0;
    this.touchBoostHeld = false;
    this.touchDriftHeld = false;
    this.pendingTouchJump = false;
    this.pendingKeyJump = false;
    this.pendingCameraToggle = false;
    this.pendingPauseToggle = false;
    for (const listener of this.resetListeners) {
      listener();
    }
  }

  private readGamepad(): {
    active: boolean;
    throttle: number;
    steer: number;
    boostHeld: boolean;
    driftHeld: boolean;
    jumpEdge: boolean;
    camEdge: boolean;
    pauseEdge: boolean;
  } {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return {
        active: false,
        throttle: 0,
        steer: 0,
        boostHeld: false,
        driftHeld: false,
        jumpEdge: false,
        camEdge: false,
        pauseEdge: false,
      };
    }

    const pads = navigator.getGamepads();
    const pad = pads?.find((p): p is Gamepad => p !== null && p.connected);
    if (!pad) {
      this.prevPadJump = false;
      this.prevPadCam = false;
      this.prevPadPause = false;
      return {
        active: false,
        throttle: 0,
        steer: 0,
        boostHeld: false,
        driftHeld: false,
        jumpEdge: false,
        camEdge: false,
        pauseEdge: false,
      };
    }

    const rawX = pad.axes[0] ?? 0;
    const steer = Math.abs(rawX) < STICK_DEADZONE ? 0 : -clamp(rawX, -1, 1);

    // R2 = button 7, L2 = button 6 on standard mapping
    const r2 = pad.buttons[7]?.value ?? 0;
    const l2 = pad.buttons[6]?.value ?? 0;
    const throttle = clamp(r2 - l2, -1, 1);

    const jumpHeld = Boolean(pad.buttons[0]?.pressed); // Cross / A
    const boostHeld = Boolean(pad.buttons[1]?.pressed || pad.buttons[5]?.pressed); // Circle / B or R1
    const driftHeld = Boolean(pad.buttons[2]?.pressed || pad.buttons[4]?.pressed); // Square / X or L1
    const camHeld = Boolean(pad.buttons[3]?.pressed); // Triangle / Y
    const pauseHeld = Boolean(pad.buttons[9]?.pressed); // Options / Start

    const jumpEdge = jumpHeld && !this.prevPadJump;
    const camEdge = camHeld && !this.prevPadCam;
    const pauseEdge = pauseHeld && !this.prevPadPause;

    this.prevPadJump = jumpHeld;
    this.prevPadCam = camHeld;
    this.prevPadPause = pauseHeld;

    const active =
      Math.abs(throttle) > 0.05 ||
      Math.abs(steer) > 0.05 ||
      boostHeld ||
      driftHeld ||
      jumpHeld;
    return { active, throttle, steer, boostHeld, driftHeld, jumpEdge, camEdge, pauseEdge };
  }

  poll(onToggleCamera: () => void, onTogglePause: () => void): CarInput {
    const pad = this.readGamepad();

    if (this.pendingCameraToggle || pad.camEdge) {
      this.pendingCameraToggle = false;
      onToggleCamera();
    }
    if (this.pendingPauseToggle || pad.pauseEdge) {
      this.pendingPauseToggle = false;
      onTogglePause();
    }

    const keyFwd =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const keySteer =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);
    const keyBoost =
      this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyJ');
    const keyDrift =
      this.keys.has('KeyQ') ||
      this.keys.has('KeyE') ||
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight');

    const touch = mapTouchJoystickToDrive(this.touchStickX, this.touchStickY);

    let throttle = 0;
    let steer = 0;
    if (Math.abs(touch.throttle) > 0.01 || Math.abs(touch.steer) > 0.01) {
      throttle = touch.throttle;
      steer = touch.steer;
    } else if (keyFwd !== 0 || keySteer !== 0) {
      throttle = keyFwd;
      steer = keySteer;
    } else if (pad.active) {
      throttle = pad.throttle;
      steer = pad.steer;
    }

    const jumpPressed = this.pendingTouchJump || this.pendingKeyJump || pad.jumpEdge;
    this.pendingTouchJump = false;
    this.pendingKeyJump = false;

    const boostHeld = this.touchBoostHeld || keyBoost || pad.boostHeld;
    const driftHeld = this.touchDriftHeld || keyDrift || pad.driftHeld;

    return { throttle, steer, jumpPressed, boostHeld, driftHeld };
  }

  dispose(): void {
    this.resetListeners.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('blur', this.onResetBound);
      window.removeEventListener('pagehide', this.onResetBound);
      document.removeEventListener('visibilitychange', this.onVisibilityBound);
    }
  }
}
