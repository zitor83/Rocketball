import { CAR_COLOR_PRESETS, getCarColorPreset, MATCH } from '../config/constants';
import type { InputManager } from '../input/InputManager';
import type { GraphicsQuality, MatchSnapshot } from '../types/game';

export interface HudCallbacks {
  onStartMatch: () => void;
  onStartTraining?: () => void;
  onResetTrainingBall?: () => void;
  onReturnToMenu?: () => void;
  onRestartMatch: () => void;
  onToggleCamera: () => void;
  onTogglePause: () => void;
  onToggleMute: () => boolean;
  onSelectCarColor: (colorId: string) => void;
  onToggleGraphicsQuality: () => GraphicsQuality;
}

export interface HudInitialOptions {
  initialColorId?: string;
  initialGraphicsQuality?: GraphicsQuality;
}

function graphicsLabel(quality: GraphicsQuality): string {
  return quality === 'high' ? 'Gráficos: Alto (Neón)' : 'Gráficos: Normal';
}

export function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const whole = safe === 0 ? 0 : Math.ceil(safe);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class HudOverlay {
  private readonly hudLayer: HTMLElement;
  private readonly scoreBlueEl: HTMLElement;
  private readonly scoreOrangeEl: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly camBtn: HTMLButtonElement;
  private readonly resetBallBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly bannerEl: HTMLElement;
  private readonly bannerTitleEl: HTMLElement;
  private readonly bannerSubEl: HTMLElement;
  private readonly touchControlsEl: HTMLElement;
  private readonly boostValueEl: HTMLElement;
  private readonly boostFillEl: HTMLElement;
  private readonly boostBtn: HTMLButtonElement;
  private readonly jumpBtn: HTMLButtonElement;
  private readonly jumpIconEl: HTMLElement;
  private readonly jumpLabelEl: HTMLElement;
  private readonly driftBtn: HTMLButtonElement;
  private readonly joystickHitArea: HTMLElement;
  private readonly joystickZone: HTMLElement;
  private readonly joystickKnob: HTMLElement;

  private readonly startModal: HTMLElement;
  private readonly pauseModal: HTMLElement;
  private readonly finishModal: HTMLElement;
  private readonly finishTitleEl: HTMLElement;
  private readonly finishScoreBlueEl: HTMLElement;
  private readonly finishScoreOrangeEl: HTMLElement;
  private readonly finishStatsEl: HTMLElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly graphicsButtons: HTMLButtonElement[] = [];
  private readonly colorButtons: HTMLButtonElement[] = [];
  private readonly selectedColorNameEl: HTMLElement;

  private joystickPointerId: number | null = null;
  private joystickOriginX = 0;
  private joystickOriginY = 0;
  private boostPointerId: number | null = null;
  private jumpPointerId: number | null = null;
  private driftPointerId: number | null = null;
  private unbindReset: (() => void) | null = null;
  private touchControlsVisible = false;

  constructor(
    container: HTMLElement,
    private readonly input: InputManager,
    private readonly callbacks: HudCallbacks,
    options: HudInitialOptions = {},
  ) {
    const initialColor = getCarColorPreset(options.initialColorId ?? 'blue');
    const initialQuality: GraphicsQuality = options.initialGraphicsQuality ?? 'high';
    this.hudLayer = document.createElement('div');
    this.hudLayer.className = 'hud-layer';
    this.hudLayer.innerHTML = `
      <div class="scoreboard-wrap">
        <div class="scoreboard">
          <div class="score-team blue"><span>AZUL</span><span class="score-num" data-blue>0</span></div>
          <div class="score-clock" data-clock>05:00</div>
          <div class="score-team orange"><span class="score-num" data-orange>0</span><span>NARANJA</span></div>
        </div>
        <div class="top-right-controls">
          <button type="button" class="icon-btn hidden" data-reset-ball title="Reiniciar balón (R)">🔄</button>
          <button type="button" class="icon-btn active" data-cam>🎥 BALÓN</button>
          <button type="button" class="icon-btn" data-pause>⏸</button>
        </div>
      </div>

      <div class="center-banner hidden" data-banner>
        <h2 class="banner-title" data-banner-title></h2>
        <div class="banner-sub" data-banner-sub></div>
      </div>

      <div class="touch-controls" data-touch-controls>
        <div class="joystick-hit-area" data-joystick-area>
          <div class="joystick-zone" data-joystick>
            <div class="joystick-base">
              <div class="joystick-knob" data-knob></div>
            </div>
          </div>
        </div>
        <div class="right-actions">
          <button type="button" class="action-btn drift-btn" data-drift>
            <span>🔄</span>
            <span>DERRAPE</span>
          </button>
          <button type="button" class="action-btn jump-btn" data-jump>
            <span data-jump-icon>⬆️</span>
            <span data-jump-label>SALTO</span>
          </button>
          <button type="button" class="action-btn boost-btn" data-boost>
            <div class="boost-fill-bar" data-boost-fill></div>
            <span class="boost-value" data-boost-value>33</span>
            <span class="boost-label">TURBO</span>
          </button>
        </div>
      </div>
    `;

    this.scoreBlueEl = this.hudLayer.querySelector('[data-blue]')!;
    this.scoreOrangeEl = this.hudLayer.querySelector('[data-orange]')!;
    this.clockEl = this.hudLayer.querySelector('[data-clock]')!;
    this.camBtn = this.hudLayer.querySelector('[data-cam]')!;
    this.resetBallBtn = this.hudLayer.querySelector('[data-reset-ball]')!;
    this.pauseBtn = this.hudLayer.querySelector('[data-pause]')!;
    this.bannerEl = this.hudLayer.querySelector('[data-banner]')!;
    this.bannerTitleEl = this.hudLayer.querySelector('[data-banner-title]')!;
    this.bannerSubEl = this.hudLayer.querySelector('[data-banner-sub]')!;
    this.touchControlsEl = this.hudLayer.querySelector('[data-touch-controls]')!;
    this.boostValueEl = this.hudLayer.querySelector('[data-boost-value]')!;
    this.boostFillEl = this.hudLayer.querySelector('[data-boost-fill]')!;
    this.boostBtn = this.hudLayer.querySelector('[data-boost]')!;
    this.jumpBtn = this.hudLayer.querySelector('[data-jump]')!;
    this.jumpIconEl = this.hudLayer.querySelector('[data-jump-icon]')!;
    this.jumpLabelEl = this.hudLayer.querySelector('[data-jump-label]')!;
    this.driftBtn = this.hudLayer.querySelector('[data-drift]')!;
    this.joystickHitArea = this.hudLayer.querySelector('[data-joystick-area]')!;
    this.joystickZone = this.hudLayer.querySelector('[data-joystick]')!;
    this.joystickKnob = this.hudLayer.querySelector('[data-knob]')!;

    // Start Modal
    const swatchesHtml = CAR_COLOR_PRESETS.map(
      (preset) =>
        `<button type="button" class="color-swatch${preset.id === initialColor.id ? ' selected' : ''}" data-color-id="${preset.id}" title="${preset.name}" aria-label="${preset.name}" style="background:${preset.swatch};"></button>`,
    ).join('');

    this.startModal = document.createElement('div');
    this.startModal.className = 'modal-overlay';
    this.startModal.innerHTML = `
      <div class="modal-card">
        <h1 class="modal-title">ROCKETBALL</h1>
        <p class="modal-subtitle">Partido clásico 3 contra 3 de 5 minutos contra la máquina, listo para móvil, tablet o mando Bluetooth.</p>
        <div class="picker-block">
          <div class="picker-header">
            <span>Color de tu coche</span>
            <span class="picker-selected-name" data-color-name>${initialColor.name}</span>
          </div>
          <div class="color-swatches">${swatchesHtml}</div>
        </div>
        <div class="controls-summary">
          <span class="controls-pill">🕹️ Joystick flotante / WASD</span>
          <span class="controls-pill">🚀 Turbo (Shift / R1)</span>
          <span class="controls-pill">⬆️ Salto y Flip (Espacio / ✕)</span>
          <span class="controls-pill">🔄 Derrape (Q/E / L1)</span>
          <span class="controls-pill">🎥 Cámara (C / △)</span>
        </div>
        <button type="button" class="primary-btn" data-start>¡JUGAR PARTIDO 3 vs 3!</button>
        <button type="button" class="secondary-btn" data-training>🎯 ENTRENAMIENTO LIBRE</button>
        <button type="button" class="gfx-chip-btn" data-graphics>${graphicsLabel(initialQuality)}</button>
      </div>
    `;
    this.selectedColorNameEl = this.startModal.querySelector('[data-color-name]')!;
    this.colorButtons.push(
      ...Array.from(this.startModal.querySelectorAll<HTMLButtonElement>('[data-color-id]')),
    );
    this.graphicsButtons.push(
      ...Array.from(this.startModal.querySelectorAll<HTMLButtonElement>('[data-graphics]')),
    );

    // Pause Modal
    this.pauseModal = document.createElement('div');
    this.pauseModal.className = 'modal-overlay hidden';
    this.pauseModal.innerHTML = `
      <div class="modal-card">
        <h2 class="modal-title">PAUSA</h2>
        <button type="button" class="primary-btn" data-resume>Reanudar partido</button>
        <button type="button" class="secondary-btn" data-restart-pause>Reiniciar partido</button>
        <button type="button" class="secondary-btn" data-mute>Sonido: SÍ</button>
        <button type="button" class="secondary-btn" data-graphics>${graphicsLabel(initialQuality)}</button>
        <button type="button" class="secondary-btn" data-menu>Volver al menú</button>
      </div>
    `;
    this.muteBtn = this.pauseModal.querySelector('[data-mute]')!;
    this.graphicsButtons.push(
      ...Array.from(this.pauseModal.querySelectorAll<HTMLButtonElement>('[data-graphics]')),
    );

    // Finish Modal
    this.finishModal = document.createElement('div');
    this.finishModal.className = 'modal-overlay hidden';
    this.finishModal.innerHTML = `
      <div class="modal-card">
        <h2 class="modal-title" data-finish-title>¡VICTORIA!</h2>
        <div class="final-score-row">
          <span class="final-score-blue" data-finish-blue>0</span>
          <span>-</span>
          <span class="final-score-orange" data-finish-orange>0</span>
        </div>
        <p class="modal-subtitle" data-finish-stats></p>
        <button type="button" class="primary-btn" data-restart-finish>JUGAR OTRA VEZ</button>
      </div>
    `;
    this.finishTitleEl = this.finishModal.querySelector('[data-finish-title]')!;
    this.finishScoreBlueEl = this.finishModal.querySelector('[data-finish-blue]')!;
    this.finishScoreOrangeEl = this.finishModal.querySelector('[data-finish-orange]')!;
    this.finishStatsEl = this.finishModal.querySelector('[data-finish-stats]')!;

    // Orientation notice for portrait phones
    const portraitWarn = document.createElement('div');
    portraitWarn.className = 'portrait-warning';
    portraitWarn.innerHTML = `
      <div class="portrait-warning-icon">📱↻</div>
      <h2>Gira el dispositivo en horizontal</h2>
      <p>Así verás todo el estadio 3D y podrás usar los controles con los dos pulgares.</p>
    `;

    container.appendChild(this.hudLayer);
    container.appendChild(this.startModal);
    container.appendChild(this.pauseModal);
    container.appendChild(this.finishModal);
    container.appendChild(portraitWarn);

    this.bindEvents();
  }

  resetTouchControls(): void {
    this.joystickPointerId = null;
    this.boostPointerId = null;
    this.jumpPointerId = null;
    this.driftPointerId = null;
    this.joystickZone.classList.remove('active');
    this.joystickZone.style.left = '';
    this.joystickZone.style.bottom = '';
    this.joystickZone.style.top = '';
    this.joystickKnob.style.transform = 'translate3d(0, 0, 0)';
    this.boostBtn.classList.remove('pressed');
    this.jumpBtn.classList.remove('pressed');
    this.driftBtn.classList.remove('pressed');
  }

  dispose(): void {
    this.unbindReset?.();
    this.unbindReset = null;
  }

  private bindEvents(): void {
    this.unbindReset = this.input.onReset(() => this.resetTouchControls());
    this.startModal.querySelector('[data-start]')?.addEventListener('click', () => {
      this.callbacks.onStartMatch();
    });
    this.startModal.querySelector('[data-training]')?.addEventListener('click', () => {
      this.callbacks.onStartTraining?.();
    });
    this.resetBallBtn.addEventListener('click', () => {
      this.callbacks.onResetTrainingBall?.();
    });
    this.pauseModal.querySelector('[data-menu]')?.addEventListener('click', () => {
      this.callbacks.onReturnToMenu?.();
    });
    this.pauseModal.querySelector('[data-resume]')?.addEventListener('click', () => {
      this.callbacks.onTogglePause();
    });
    this.pauseModal.querySelector('[data-restart-pause]')?.addEventListener('click', () => {
      this.callbacks.onRestartMatch();
    });
    this.finishModal.querySelector('[data-restart-finish]')?.addEventListener('click', () => {
      this.callbacks.onRestartMatch();
    });
    this.muteBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? 'Sonido: NO' : 'Sonido: SÍ';
    });

    for (const btn of this.colorButtons) {
      btn.addEventListener('click', () => {
        const colorId = btn.dataset.colorId ?? 'blue';
        const preset = getCarColorPreset(colorId);
        for (const other of this.colorButtons) {
          other.classList.toggle('selected', other === btn);
        }
        this.selectedColorNameEl.textContent = preset.name;
        this.callbacks.onSelectCarColor(preset.id);
      });
    }

    for (const btn of this.graphicsButtons) {
      btn.addEventListener('click', () => {
        const nextQuality = this.callbacks.onToggleGraphicsQuality();
        const label = graphicsLabel(nextQuality);
        for (const other of this.graphicsButtons) {
          other.textContent = label;
        }
      });
    }

    this.camBtn.addEventListener('click', () => this.callbacks.onToggleCamera());
    this.pauseBtn.addEventListener('click', () => this.callbacks.onTogglePause());

    // Multi-touch Floating Joystick (anchors wherever left thumb touches down)
    const updateStickFromEvent = (e: PointerEvent) => {
      const rect = this.joystickZone.getBoundingClientRect();
      const maxR = Math.max(28, (rect.width || 136) / 2 - 22);
      const dx = e.clientX - this.joystickOriginX;
      const dy = e.clientY - this.joystickOriginY;
      const dist = Math.hypot(dx, dy);
      const clampedDist = Math.min(dist, maxR);
      const nx = dist > 0 ? (dx / dist) * (clampedDist / maxR) : 0;
      const ny = dist > 0 ? (dy / dist) * (clampedDist / maxR) : 0;

      this.joystickKnob.style.transform = `translate3d(${nx * maxR}px, ${ny * maxR}px, 0)`;
      // Screen Y goes down; drive Y goes up
      this.input.setTouchStick(nx, -ny);
    };

    const resetStick = () => {
      this.joystickPointerId = null;
      this.joystickZone.classList.remove('active');
      this.joystickZone.style.left = '';
      this.joystickZone.style.bottom = '';
      this.joystickZone.style.top = '';
      this.joystickKnob.style.transform = 'translate3d(0, 0, 0)';
      this.input.setTouchStick(0, 0);
    };

    this.joystickHitArea.addEventListener('pointerdown', (e) => {
      if (this.joystickPointerId !== null) return;
      this.joystickPointerId = e.pointerId;
      this.joystickHitArea.setPointerCapture?.(e.pointerId);

      const areaRect = this.joystickHitArea.getBoundingClientRect();
      const zoneW = this.joystickZone.offsetWidth || 136;
      const zoneH = this.joystickZone.offsetHeight || 136;
      const localX = e.clientX - areaRect.left;
      const localY = e.clientY - areaRect.top;
      this.joystickOriginX = e.clientX;
      this.joystickOriginY = e.clientY;
      this.joystickZone.style.left = `${localX - zoneW / 2}px`;
      this.joystickZone.style.top = `${localY - zoneH / 2}px`;
      this.joystickZone.style.bottom = 'auto';
      this.joystickZone.classList.add('active');
      updateStickFromEvent(e);
    });
    this.joystickHitArea.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joystickPointerId) return;
      updateStickFromEvent(e);
    });
    this.joystickHitArea.addEventListener('pointerup', (e) => {
      if (e.pointerId !== this.joystickPointerId) return;
      resetStick();
    });
    this.joystickHitArea.addEventListener('pointercancel', (e) => {
      if (e.pointerId !== this.joystickPointerId) return;
      resetStick();
    });
    this.joystickHitArea.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId !== this.joystickPointerId) return;
      resetStick();
    });

    // Multi-touch Drift button
    const releaseDrift = () => {
      this.driftPointerId = null;
      this.driftBtn.classList.remove('pressed');
      this.input.setTouchDrift(false);
    };
    this.driftBtn.addEventListener('pointerdown', (e) => {
      if (this.driftPointerId !== null) return;
      this.driftPointerId = e.pointerId;
      this.driftBtn.setPointerCapture?.(e.pointerId);
      this.driftBtn.classList.add('pressed');
      this.input.setTouchDrift(true);
    });
    this.driftBtn.addEventListener('pointerup', (e) => {
      if (e.pointerId !== this.driftPointerId) return;
      releaseDrift();
    });
    this.driftBtn.addEventListener('pointercancel', (e) => {
      if (e.pointerId !== this.driftPointerId) return;
      releaseDrift();
    });
    this.driftBtn.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId !== this.driftPointerId) return;
      releaseDrift();
    });

    // Multi-touch Boost button
    const releaseBoost = () => {
      this.boostPointerId = null;
      this.boostBtn.classList.remove('pressed');
      this.input.setTouchBoost(false);
    };

    this.boostBtn.addEventListener('pointerdown', (e) => {
      if (this.boostPointerId !== null) return;
      this.boostPointerId = e.pointerId;
      this.boostBtn.setPointerCapture?.(e.pointerId);
      this.boostBtn.classList.add('pressed');
      this.input.setTouchBoost(true);
    });
    this.boostBtn.addEventListener('pointerup', (e) => {
      if (e.pointerId !== this.boostPointerId) return;
      releaseBoost();
    });
    this.boostBtn.addEventListener('pointercancel', (e) => {
      if (e.pointerId !== this.boostPointerId) return;
      releaseBoost();
    });
    this.boostBtn.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId !== this.boostPointerId) return;
      releaseBoost();
    });

    // Multi-touch Jump button
    const releaseJump = () => {
      this.jumpPointerId = null;
      this.jumpBtn.classList.remove('pressed');
    };
    this.jumpBtn.addEventListener('pointerdown', (e) => {
      if (this.jumpPointerId !== null) return;
      this.jumpPointerId = e.pointerId;
      this.jumpBtn.setPointerCapture?.(e.pointerId);
      this.jumpBtn.classList.add('pressed');
      this.input.triggerTouchJump();
    });
    this.jumpBtn.addEventListener('pointerup', (e) => {
      if (e.pointerId !== this.jumpPointerId) return;
      releaseJump();
    });
    this.jumpBtn.addEventListener('pointercancel', (e) => {
      if (e.pointerId !== this.jumpPointerId) return;
      releaseJump();
    });
    this.jumpBtn.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId !== this.jumpPointerId) return;
      releaseJump();
    });
  }

  render(snapshot: MatchSnapshot, playerBoost: number, canFlip = false): void {
    this.scoreBlueEl.textContent = String(snapshot.scoreBlue);
    this.scoreOrangeEl.textContent = String(snapshot.scoreOrange);

    this.jumpBtn.classList.toggle('flip-ready', canFlip);
    this.jumpIconEl.textContent = canFlip ? '⚡' : '⬆️';
    this.jumpLabelEl.textContent = canFlip ? 'FLIP' : 'SALTO';

    const isTraining = snapshot.mode === 'training';
    this.resetBallBtn.classList.toggle('hidden', !isTraining || snapshot.phase === 'MENU');

    if (isTraining) {
      this.clockEl.textContent = 'ENTRENAMIENTO';
      this.clockEl.className = 'score-clock overtime';
    } else if (snapshot.isOvertime) {
      this.clockEl.textContent = `+${formatClock(snapshot.overtimeElapsedSec)}`;
      this.clockEl.className = 'score-clock overtime';
    } else {
      this.clockEl.textContent = formatClock(snapshot.timeRemainingSec);
      const isDanger =
        snapshot.phase === 'PLAYING' &&
        snapshot.timeRemainingSec <= MATCH.finalCountdownWarningSec;
      this.clockEl.className = isDanger ? 'score-clock danger' : 'score-clock';
    }

    this.camBtn.textContent = snapshot.ballCamEnabled ? '🎥 BALÓN' : '🎥 COCHE';
    this.camBtn.classList.toggle('active', snapshot.ballCamEnabled);

    const roundedBoost = Math.round(Math.max(0, Math.min(100, playerBoost)));
    this.boostValueEl.textContent = String(roundedBoost);
    this.boostFillEl.style.height = `${roundedBoost}%`;

    const showTouch =
      (snapshot.phase === 'PLAYING' ||
        snapshot.phase === 'OVERTIME' ||
        snapshot.phase === 'KICKOFF' ||
        snapshot.phase === 'GOAL_SCORED') &&
      !snapshot.isPaused;
    if (this.touchControlsVisible && !showTouch) {
      this.input.resetAllInputs();
    }
    this.touchControlsVisible = showTouch;
    this.touchControlsEl.classList.toggle('hidden', !showTouch);

    // Modals
    this.startModal.classList.toggle('hidden', snapshot.phase !== 'MENU');
    this.pauseModal.classList.toggle('hidden', !snapshot.isPaused);
    this.finishModal.classList.toggle('hidden', snapshot.phase !== 'FINISHED');

    if (snapshot.phase === 'FINISHED') {
      const blueWon = snapshot.scoreBlue > snapshot.scoreOrange;
      this.finishTitleEl.textContent = blueWon ? '¡VICTORIA!' : 'FIN DEL PARTIDO';
      this.finishScoreBlueEl.textContent = String(snapshot.scoreBlue);
      this.finishScoreOrangeEl.textContent = String(snapshot.scoreOrange);
      this.finishStatsEl.textContent =
        snapshot.humanGoals > 0
          ? `Goles marcados por Lucas: ${snapshot.humanGoals}`
          : 'Buen partido. ¡A por la revancha!';
    }

    // Center Banners
    let showBanner = false;
    let title = '';
    let sub = '';
    let colorClass = '';

    if (snapshot.phase === 'KICKOFF') {
      showBanner = true;
      title = String(snapshot.countdownValue);
      sub = snapshot.isOvertime ? '¡PRÓRROGA! GOL DE ORO' : '¡PREPÁRATE!';
      colorClass = snapshot.isOvertime ? 'gold' : '';
    } else if (snapshot.phase === 'GOAL_SCORED') {
      showBanner = true;
      if (snapshot.lastScorerTeam === 'blue') {
        title = snapshot.lastGoalByHuman ? '¡GOL DE LUCAS!' : '¡GOL AZUL!';
        colorClass = 'blue';
      } else {
        title = '¡GOL NARANJA!';
        colorClass = 'orange';
      }
      sub = snapshot.isOvertime ? '¡GOL DE ORO!' : `${snapshot.scoreBlue} - ${snapshot.scoreOrange}`;
    } else if (
      snapshot.phase === 'PLAYING' &&
      snapshot.timeRemainingSec > 0 &&
      snapshot.timeRemainingSec <= MATCH.finalCountdownWarningSec
    ) {
      showBanner = true;
      title = String(Math.ceil(snapshot.timeRemainingSec));
      sub = 'ÚLTIMOS SEGUNDOS';
      colorClass = 'orange';
    } else if (snapshot.phase === 'PLAYING' && snapshot.timeRemainingSec === 0) {
      showBanner = true;
      title = '00:00';
      sub = '¡EL BALÓN SIGUE EN EL AIRE!';
      colorClass = 'gold';
    }

    this.bannerEl.classList.toggle('hidden', !showBanner || snapshot.isPaused);
    if (showBanner) {
      this.bannerTitleEl.textContent = title;
      this.bannerTitleEl.className = `banner-title ${colorClass}`.trim();
      this.bannerSubEl.textContent = sub;
    }
  }
}
