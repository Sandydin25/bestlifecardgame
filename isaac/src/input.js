// MEDHAJ — desktop (keyboard/mouse/pointer-lock) & touch input manager.
// Produces exact SPEC §12 controls objects for Medhaj and Marshal roles.
// Edge-triggered fields are latched until consumed once by a single sim tick.

const EMOTE_CYCLE = ['practice', 'clap', 'phone', 'sit'];

export class InputManager {
  constructor(canvas, { onPauseToggle, onPointerLockChange, onFirstInteraction } = {}) {
    this.canvas = canvas;
    this.onPauseToggle = onPauseToggle || (() => {});
    this.onPointerLockChange = onPointerLockChange || (() => {});
    this.onFirstInteraction = onFirstInteraction || (() => {});

    this.role = 'medhaj'; // 'medhaj' | 'marshal' | 'spectate'
    this.active = false;
    this.sensitivity = 1.0;

    // Camera angles (SPEC convention: forward = (sin yaw, cos yaw), pitch > 0 looks up)
    this.yaw = 0;
    this.pitch = -0.22;
    this.orbitDist = 6.0;

    // Raw key state
    this.keys = new Set();
    this.mouseButtons = new Set();
    this.pointerLocked = false;
    this._suppressNextUnlockPause = false;

    // Mouse drag fallback (when pointer lock is not active)
    this._dragging = false;
    this._dragLastX = 0;
    this._dragLastY = 0;

    // Touch state: ONLY enable touch UI by default on coarse-pointer non-hover devices (D2),
    // or once a real touchstart fires. Never block pointer lock / mouse firing due to maxTouchPoints > 0.
    this.isTouchDevice =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse) and (hover: none)').matches;
    this._lastTouchAt = 0;
    this._stunned = false;
    this.joyX = 0;
    this.joyY = 0;
    this.touchHeld = {
      sprint: false,
      crouch: false,
      swing: false,
      zoom: false,
    };
    this._emoteIdx = 0;
    this._lookTouchId = null;
    this._lookLastX = 0;
    this._lookLastY = 0;

    // Edge-triggered latches (cleared upon consumption by a sim tick)
    this._edges = {
      emote: null,
      fart: false,
      fore: false,
      berserk: false,
      fire: false,
      horn: false,
      flag: false,
      cart: false,
      spectateNext: false,
    };

    // Reusable output objects (avoid per-tick allocations)
    this._moveTmp = { moveX: 0, moveZ: 0, fwd: 0, right: 0 };
    this._medhajOut = {
      moveX: 0, moveZ: 0, faceYaw: 0,
      sprint: false, crouch: false, emote: null,
      swingHeld: false, fart: false, fore: false, berserk: false,
    };
    this._marshalOut = {
      moveX: 0, moveZ: 0, sprint: false,
      cartThrottle: 0, cartSteer: 0,
      yaw: 0, pitch: 0,
      fire: false, zoom: false, horn: false, flag: false, cart: false,
    };
    this._spectateOut = {
      moveX: 0, moveY: 0, moveZ: 0, sprint: false,
      yaw: 0, pitch: 0, next: false,
    };

    this._bindEvents();
  }

  setRole(role) {
    this.role = role;
    this.resetInputs();
    if (role === 'marshal') {
      this.pitch = 0;
    } else {
      this.pitch = -0.22;
      this.orbitDist = 6.0;
    }
  }

  setAngles(yaw, pitch) {
    this.yaw = yaw;
    if (pitch != null) this.pitch = pitch;
  }

  setSensitivity(val) {
    this.sensitivity = Math.max(0.2, Math.min(3.0, Number(val) || 1.0));
  }

  setStunned(stunned) {
    this._stunned = !!stunned;
  }

  setActive(active) {
    this.active = !!active;
    if (!this.active) {
      this._stunned = false;
      this.resetInputs();
    }
  }

  resetInputs() {
    this.keys.clear();
    this.mouseButtons.clear();
    this._dragging = false;
    this.joyX = 0;
    this.joyY = 0;
    this.touchHeld.sprint = false;
    this.touchHeld.crouch = false;
    this.touchHeld.swing = false;
    this.touchHeld.zoom = false;
    this._clearEdges();
  }

  _clearEdges() {
    this._edges.emote = null;
    this._edges.fart = false;
    this._edges.fore = false;
    this._edges.berserk = false;
    this._edges.fire = false;
    this._edges.horn = false;
    this._edges.flag = false;
    this._edges.cart = false;
    this._edges.spectateNext = false;
  }

  requestPointerLock() {
    if (!this.canvas) return;
    // Never block pointer lock because maxTouchPoints > 0; only skip emulated mouse clicks right after a touch.
    if (this._lastTouchAt && performance.now() - this._lastTouchAt < 700) return;
    if (document.pointerLockElement === this.canvas) return;
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_) {}
  }

  exitPointerLock(suppressPause = true) {
    if (suppressPause) this._suppressNextUnlockPause = true;
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch (_) {}
    }
  }

  _applyLookDelta(dx, dy, scale = 1) {
    const zoomScale =
      this.role === 'marshal' && (this.mouseButtons.has(2) || this.touchHeld.zoom)
        ? 0.36
        : 1.0;
    const stunScale = this.role === 'marshal' && this._stunned ? 0.3 : 1.0;
    const s = 0.0024 * this.sensitivity * scale * zoomScale * stunScale;
    this.yaw -= dx * s;
    // Wrap yaw softly to [-PI, PI]
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;

    if (this.role === 'marshal') {
      this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch - dy * s));
    } else {
      // 3rd-person orbit pitch (radians; negative = looking slightly down from above)
      this.pitch = Math.max(-1.05, Math.min(0.45, this.pitch - dy * s));
    }
  }

  _bindEvents() {
    this._onAnyTouchStart = () => {
      this.isTouchDevice = true;
      this._lastTouchAt = performance.now();
    };

    this._onKeyDown = (e) => {
      if (e.code === 'Escape') {
        if (!this.pointerLocked) {
          e.preventDefault();
          this.onPauseToggle();
        }
        return;
      }

      if (!this.active) return;

      // Don't hijack typing in inputs
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      this.onFirstInteraction();

      const code = e.code;
      const firstPress = !this.keys.has(code);
      this.keys.add(code);

      if (code === 'Space' || code === 'Tab') e.preventDefault();

      if (!firstPress) return;

      if (this.role === 'medhaj') {
        if (code === 'KeyF') this._edges.fart = true;
        else if (code === 'KeyQ') this._edges.fore = true;
        else if (code === 'KeyB') this._edges.berserk = true;
        else if (code === 'Digit1') this._edges.emote = 'practice';
        else if (code === 'Digit2') this._edges.emote = 'clap';
        else if (code === 'Digit3') this._edges.emote = 'phone';
        else if (code === 'Digit4') this._edges.emote = 'sit';
      } else if (this.role === 'marshal') {
        if (code === 'Space') this._edges.horn = true;
        else if (code === 'Digit1') this._edges.flag = true;
        else if (code === 'KeyE') this._edges.cart = true;
      } else if (this.role === 'spectate') {
        if (code === 'Space' || code === 'Tab') this._edges.spectateNext = true;
      }
    };

    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };

    this._onMouseDown = (e) => {
      if (!this.active) return;
      // Ignore synthetic mouse events generated right after a touch tap
      if (this._lastTouchAt && performance.now() - this._lastTouchAt < 700) return;
      this.onFirstInteraction();
      this.mouseButtons.add(e.button);

      if (this.pointerLocked) {
        if (this.role === 'marshal' && e.button === 0) {
          this._edges.fire = true;
        }
      } else if (e.target === this.canvas) {
        if (e.button === 0) {
          this.requestPointerLock();
          this._dragging = true;
          this._dragLastX = e.clientX;
          this._dragLastY = e.clientY;
        } else if (e.button === 2) {
          this._dragging = true;
          this._dragLastX = e.clientX;
          this._dragLastY = e.clientY;
        }
      }
    };

    this._onMouseUp = (e) => {
      this.mouseButtons.delete(e.button);
      if (this.mouseButtons.size === 0) this._dragging = false;
    };

    this._onMouseMove = (e) => {
      if (!this.active) return;
      if (this.pointerLocked) {
        // Clamp huge spikes from pointer-lock transition frames
        const dx = Math.max(-180, Math.min(180, e.movementX || 0));
        const dy = Math.max(-180, Math.min(180, e.movementY || 0));
        this._applyLookDelta(dx, dy);
      } else if (this._dragging) {
        const dx = e.clientX - this._dragLastX;
        const dy = e.clientY - this._dragLastY;
        this._dragLastX = e.clientX;
        this._dragLastY = e.clientY;
        this._applyLookDelta(dx, dy, 1.35);
      }
    };

    this._onWheel = (e) => {
      if (!this.active || this.role === 'marshal') return;
      this.orbitDist = Math.max(3.4, Math.min(11.5, this.orbitDist + Math.sign(e.deltaY) * 0.55));
    };

    this._onContextMenu = (e) => {
      if (this.active) e.preventDefault();
    };

    this._onPointerLockChange = () => {
      const wasLocked = this.pointerLocked;
      this.pointerLocked = document.pointerLockElement === this.canvas;
      this.onPointerLockChange(this.pointerLocked);

      if (wasLocked && !this.pointerLocked) {
        if (this._suppressNextUnlockPause) {
          this._suppressNextUnlockPause = false;
        } else if (this.active) {
          this.onPauseToggle();
        }
      }
    };

    this._onBlur = () => {
      this.resetInputs();
    };

    this._onVisibility = () => {
      if (document.hidden) this.resetInputs();
    };

    // Canvas touch-look (right side / open canvas drag; works simultaneously while holding SWING)
    this._onTouchStart = (e) => {
      this.isTouchDevice = true;
      this._lastTouchAt = performance.now();
      if (!this.active) return;
      this.onFirstInteraction();
      if (e.target !== this.canvas) return;
      for (const touch of e.changedTouches) {
        if (this._lookTouchId === null) {
          this._lookTouchId = touch.identifier;
          this._lookLastX = touch.clientX;
          this._lookLastY = touch.clientY;
          break;
        }
      }
    };

    this._onTouchMove = (e) => {
      if (!this.active || this._lookTouchId === null) return;
      for (const touch of e.changedTouches) {
        if (touch.identifier === this._lookTouchId) {
          e.preventDefault();
          const dx = touch.clientX - this._lookLastX;
          const dy = touch.clientY - this._lookLastY;
          this._lookLastX = touch.clientX;
          this._lookLastY = touch.clientY;
          this._applyLookDelta(dx, dy, 1.85);
          break;
        }
      }
    };

    this._onTouchEnd = (e) => {
      for (const touch of e.changedTouches) {
        if (touch.identifier === this._lookTouchId) {
          this._lookTouchId = null;
          break;
        }
      }
    };

    window.addEventListener('touchstart', this._onAnyTouchStart, { passive: true, capture: true });
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('wheel', this._onWheel, { passive: true });
    window.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', this._onVisibility);
    document.addEventListener('pointerlockchange', this._onPointerLockChange);
    this.canvas.addEventListener('touchstart', this._onTouchStart, { passive: true });
    this.canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
    this.canvas.addEventListener('touchend', this._onTouchEnd, { passive: true });
    this.canvas.addEventListener('touchcancel', this._onTouchEnd, { passive: true });
  }

  // Called by touch UI bindings
  setTouchJoystick(x, y) {
    this.joyX = Math.max(-1, Math.min(1, x));
    this.joyY = Math.max(-1, Math.min(1, y));
  }

  touchLookDelta(dx, dy) {
    this._applyLookDelta(dx, dy, 1.85);
  }

  triggerTouchAction(action, pressed) {
    this.isTouchDevice = true;
    this._lastTouchAt = performance.now();
    this.onFirstInteraction();
    if (!this.active) return;

    switch (action) {
      case 'horse':
      case 'run':
        this.touchHeld.sprint = !!pressed;
        break;
      case 'crouch':
        if (pressed) this.touchHeld.crouch = !this.touchHeld.crouch;
        break;
      case 'swing':
        this.touchHeld.swing = !!pressed;
        break;
      case 'fart':
        if (pressed) this._edges.fart = true;
        break;
      case 'fore':
        if (pressed) this._edges.fore = true;
        break;
      case 'berserk':
        if (pressed) this._edges.berserk = true;
        break;
      case 'emote':
        if (pressed) {
          this._edges.emote = EMOTE_CYCLE[this._emoteIdx % EMOTE_CYCLE.length];
          this._emoteIdx++;
        }
        break;
      case 'fire':
        if (pressed) this._edges.fire = true;
        break;
      case 'zoom':
        if (pressed) this.touchHeld.zoom = !this.touchHeld.zoom;
        break;
      case 'horn':
        if (pressed) this._edges.horn = true;
        break;
      case 'flag':
        if (pressed) this._edges.flag = true;
        break;
      case 'cart':
        if (pressed) this._edges.cart = true;
        break;
      default:
        break;
    }
  }

  _computeWorldMove() {
    let fwd = 0;
    let right = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fwd += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) fwd -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= 1;

    // Combine with virtual joystick
    fwd += this.joyY;
    right += this.joyX;

    this._moveTmp.fwd = Math.max(-1, Math.min(1, fwd));
    this._moveTmp.right = Math.max(-1, Math.min(1, right));

    const mag = Math.hypot(fwd, right);
    if (mag > 1) {
      fwd /= mag;
      right /= mag;
    }

    // SPEC facing convention: forward = (sin yaw, cos yaw), right = (-cos yaw, sin yaw)
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    this._moveTmp.moveX = fwd * sy - right * cy;
    this._moveTmp.moveZ = fwd * cy + right * sy;

    return this._moveTmp;
  }

  // Consume controls for one sim tick (clears edge-triggered fields).
  consumeMedhaj() {
    const out = this._medhajOut;
    if (!this.active || this.role !== 'medhaj') {
      out.moveX = 0;
      out.moveZ = 0;
      out.faceYaw = this.yaw;
      out.sprint = false;
      out.crouch = false;
      out.emote = null;
      out.swingHeld = false;
      out.fart = false;
      out.fore = false;
      out.berserk = false;
      this._clearEdges();
      return out;
    }

    const { moveX, moveZ } = this._computeWorldMove();
    out.moveX = moveX;
    out.moveZ = moveZ;
    out.faceYaw = this.yaw;
    out.sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchHeld.sprint;
    out.crouch = this.keys.has('KeyC') || this.touchHeld.crouch;
    out.swingHeld = this.keys.has('KeyE') || this.touchHeld.swing;
    out.emote = this._edges.emote;
    out.fart = this._edges.fart;
    out.fore = this._edges.fore;
    out.berserk = this._edges.berserk;

    this._clearEdges();
    return out;
  }

  consumeMarshal() {
    const out = this._marshalOut;
    if (!this.active || this.role !== 'marshal') {
      out.moveX = 0;
      out.moveZ = 0;
      out.cartThrottle = 0;
      out.cartSteer = 0;
      out.sprint = false;
      out.yaw = this.yaw;
      out.pitch = this.pitch;
      out.fire = false;
      out.zoom = false;
      out.horn = false;
      out.flag = false;
      out.cart = false;
      this._clearEdges();
      return out;
    }

    const { moveX, moveZ, fwd, right } = this._computeWorldMove();
    out.moveX = moveX;
    out.moveZ = moveZ;
    // Cart-relative controls (D10): W/S throttle, A (+1 left) / D (-1 right) steer, independent of mouse look
    out.cartThrottle = fwd;
    out.cartSteer = -right;
    out.sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchHeld.sprint;
    out.yaw = this.yaw;
    out.pitch = this.pitch;
    out.zoom = this.mouseButtons.has(2) || this.touchHeld.zoom;
    out.fire = this._edges.fire;
    out.horn = this._edges.horn;
    out.flag = this._edges.flag;
    out.cart = this._edges.cart;

    this._clearEdges();
    return out;
  }

  consumeSpectate() {
    const out = this._spectateOut;
    if (!this.active || this.role !== 'spectate') {
      out.moveX = 0;
      out.moveY = 0;
      out.moveZ = 0;
      out.sprint = false;
      out.yaw = this.yaw;
      out.pitch = this.pitch;
      out.next = false;
      this._clearEdges();
      return out;
    }

    const { moveX, moveZ } = this._computeWorldMove();
    let moveY = 0;
    if (this.keys.has('KeyE')) moveY += 1;
    if (this.keys.has('KeyQ') || this.keys.has('KeyC')) moveY -= 1;

    out.moveX = moveX;
    out.moveY = moveY;
    out.moveZ = moveZ;
    out.sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchHeld.sprint;
    out.yaw = this.yaw;
    out.pitch = this.pitch;
    out.next = this._edges.spectateNext;

    this._clearEdges();
    return out;
  }

  dispose() {
    window.removeEventListener('touchstart', this._onAnyTouchStart, { capture: true });
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('visibilitychange', this._onVisibility);
    document.removeEventListener('pointerlockchange', this._onPointerLockChange);
    this.canvas.removeEventListener('touchstart', this._onTouchStart);
    this.canvas.removeEventListener('touchmove', this._onTouchMove);
    this.canvas.removeEventListener('touchend', this._onTouchEnd);
    this.canvas.removeEventListener('touchcancel', this._onTouchEnd);
  }
}

export default InputManager;
