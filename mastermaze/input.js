/*
 * Master Maze input controller (window.MMInput).
 * Unifies device orientation tilt, touch/mouse soft-joystick dragging, and
 * keyboard analog-ramped steering into a single normalised 2D tilt vector (x, y)
 * within the unit circle, with priority: pointer drag > keyboard > device tilt.
 */
(function (root) {
  'use strict';

  var MAX_DT = 0.05;
  var TILT_FULL_DEG = 14;
  var TILT_DEAD_ZONE_DEG = 0.6;
  var TILT_WRAP_CLAMP_DEG = 60;
  var TILT_TAU = 0.045;
  var TILT_ACTIVE_THRESHOLD = 0.03;
  var TILT_TIMEOUT_MS = 1500;

  var PTR_MIN_RADIUS = 70;
  var PTR_MAX_RADIUS = 148;
  var PTR_RADIUS_RATIO = 0.26;
  var PTR_CURVE_EXP = 1.35;
  var TOUCH_MIN_RADIUS = 56;
  var TOUCH_MAX_RADIUS = 76;
  var TOUCH_RADIUS_RATIO = 0.18;
  var TOUCH_CURVE_EXP = 1.22;
  var TOUCH_DEAD_PX = 4;
  var DRAG_TAU = 0.018;
  var RELEASE_TAU = 0.065;

  var KEY_PRESS_RATE = 4.5;
  var KEY_RELEASE_RATE = 8.0;

  var ZERO_SNAP = 0.0001;
  var TILT_STORAGE_KEY = 'mm-tilt';

  var INTERACTIVE_SELECTOR = 'button,a,input,textarea,select,[data-noinput]';
  var ACTIVATABLE_SELECTOR = 'button,a,input,textarea,select,[role="button"],summary';

  function clamp(val, min, max) {
    if (val < min) return min;
    if (val > max) return max;
    return val;
  }

  function wrapDeg(d) {
    return ((d + 180) % 360 + 360) % 360 - 180;
  }

  function mapToScreen(beta, gamma, angle) {
    if (angle === 90) {
      return { x: beta, y: -gamma };
    }
    if (angle === 270) {
      return { x: -beta, y: gamma };
    }
    if (angle === 180) {
      return { x: -gamma, y: -beta };
    }
    return { x: gamma, y: beta };
  }

  function safeCall(fn, arg) {
    if (typeof fn !== 'function') return;
    try {
      if (arguments.length > 1) {
        fn(arg);
      } else {
        fn();
      }
    } catch (e) {
      // Never throw from user callbacks
    }
  }

  function safePreventDefault(e) {
    try {
      if (e && e.cancelable !== false && typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
    } catch (err) {}
  }

  function writeStorage(key, value) {
    try {
      if (root && root.localStorage && typeof root.localStorage.setItem === 'function') {
        root.localStorage.setItem(key, value);
      }
    } catch (e) {}
  }

  function hasDeviceOrientationAPI() {
    try {
      return Boolean(root && 'DeviceOrientationEvent' in root);
    } catch (e) {
      return false;
    }
  }

  function isCoarseOrTouchDevice() {
    try {
      if (root && root.navigator && root.navigator.maxTouchPoints > 0) {
        return true;
      }
    } catch (e) {}
    try {
      if (root && typeof root.matchMedia === 'function' && root.matchMedia('(pointer: coarse)').matches) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function checkTiltSupported() {
    return hasDeviceOrientationAPI() && isCoarseOrTouchDevice();
  }

  function checkTiltNeedsPermission() {
    try {
      return Boolean(
        root &&
        root.DeviceOrientationEvent &&
        typeof root.DeviceOrientationEvent.requestPermission === 'function'
      );
    } catch (e) {
      return false;
    }
  }

  function getScreenAngle() {
    var angle = 0;
    try {
      if (
        root &&
        root.screen &&
        root.screen.orientation &&
        typeof root.screen.orientation.angle === 'number' &&
        isFinite(root.screen.orientation.angle)
      ) {
        angle = root.screen.orientation.angle;
      } else if (root && typeof root.orientation === 'number' && isFinite(root.orientation)) {
        angle = root.orientation;
      }
    } catch (e) {
      angle = 0;
    }
    angle = ((Math.round(angle) % 360) + 360) % 360;
    if (angle === 90 || angle === 180 || angle === 270) return angle;
    return 0;
  }

  function isInteractiveTarget(target) {
    var el = target;
    if (el && el.nodeType === 3) {
      el = el.parentElement || el.parentNode;
    }
    if (!el || typeof el.closest !== 'function') return false;
    try {
      return Boolean(el.closest(INTERACTIVE_SELECTOR));
    } catch (e) {
      return false;
    }
  }

  function isTypingTarget(target) {
    var el = target;
    if (!el) return false;
    if (el.nodeType === 3) {
      el = el.parentElement || el.parentNode;
    }
    if (!el) return false;
    var tag = el.tagName ? String(el.tagName).toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    try {
      if (
        typeof el.closest === 'function' &&
        el.closest('[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]')
      ) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function isActivatableTarget(target) {
    var el = target;
    if (!el) return false;
    if (el.nodeType === 3) {
      el = el.parentElement || el.parentNode;
    }
    if (!el) return false;
    if (isTypingTarget(el)) return true;
    try {
      if (typeof el.closest === 'function' && el.closest(ACTIVATABLE_SELECTOR)) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function isActivationKey(e) {
    var code = e.code;
    var key = e.key;
    return (
      code === 'Space' ||
      code === 'Enter' ||
      code === 'NumpadEnter' ||
      key === ' ' ||
      key === 'Spacebar' ||
      key === 'Enter'
    );
  }

  function isSteeringKeyCode(code) {
    return (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    );
  }

  function isScrollKeyCode(code) {
    return (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    );
  }

  function moveAxis(cur, target, dt) {
    if (cur === target) return cur;
    var diff = target - cur;
    var releasing =
      target === 0 ||
      (cur * target < 0) ||
      (cur * target > 0 && Math.abs(target) < Math.abs(cur));
    var rate = releasing ? KEY_RELEASE_RATE : KEY_PRESS_RATE;
    var step = rate * dt;
    if (Math.abs(diff) <= step) return target;
    return cur + (diff > 0 ? step : -step);
  }

  function create(options) {
    var opts = options && typeof options === 'object' ? options : {};
    var surface = opts.surface || null;
    var onFirstUse = typeof opts.onFirstUse === 'function' ? opts.onFirstUse : null;
    var onPause = typeof opts.onPause === 'function' ? opts.onPause : null;
    var onActivity = typeof opts.onActivity === 'function' ? opts.onActivity : null;

    var destroyed = false;
    var enabled = false;

    // Normalised output state
    var outX = 0;
    var outY = 0;
    var currentMode = null;

    // First-use tracking
    var firstUsed = { tilt: false, touch: false, keys: false };

    // Pointer / soft-joystick state
    var activePointerId = null;
    var activePointerType = 'mouse';
    var ptrDown = false;
    var touchId = null;
    var landscape = false;
    var ptrOx = 0;
    var ptrOy = 0;
    var ptrX = 0;
    var ptrY = 0;
    var ptrMax = computeMaxRadius('mouse');
    var ptrTargetX = 0;
    var ptrTargetY = 0;

    // Keyboard state
    var heldCodes = Object.create(null);
    var shiftHeld = false;
    var keyAxisX = 0;
    var keyAxisY = 0;

    // Device tilt state
    var tiltState = checkTiltSupported() ? 'off' : 'unsupported';
    var orientationListenerAttached = false;
    var screenOrientListenerAttached = false;
    var attachedScreenOrientation = null;
    var tiltTimeoutId = null;
    var pendingTiltPromise = null;
    var pendingTiltResolve = null;

    var hasTiltSample = false;
    var tiltFresh = false;
    var needsCalibrate = true;
    var rawBeta = 0;
    var rawGamma = 0;
    var neutralScreenX = 0;
    var neutralScreenY = 0;
    var lastScreenAngle = null;
    var hasSafeGamma = false;
    var lastSafeDGamma = 0;
    var tiltRawX = 0;
    var tiltRawY = 0;
    var tiltFiltX = 0;
    var tiltFiltY = 0;

    function computeMaxRadius(pointerType) {
      var w = 0;
      var h = 0;
      try {
        if (surface && typeof surface.getBoundingClientRect === 'function') {
          var rect = surface.getBoundingClientRect();
          w = rect.width || 0;
          h = rect.height || 0;
        }
      } catch (e) {}
      var minDim = Math.min(w, h);
      if (pointerType === 'touch') {
        return clamp(TOUCH_RADIUS_RATIO * minDim, TOUCH_MIN_RADIUS, TOUCH_MAX_RADIUS);
      }
      return clamp(PTR_RADIUS_RATIO * minDim, PTR_MIN_RADIUS, PTR_MAX_RADIUS);
    }

    function notifyActivity() {
      if (enabled && onActivity) {
        safeCall(onActivity);
      }
    }

    function triggerFirstUse(kind) {
      if (!enabled || !kind || firstUsed[kind]) return;
      firstUsed[kind] = true;
      safeCall(onFirstUse, kind);
    }

    function clampOutput() {
      if (!isFinite(outX)) outX = 0;
      if (!isFinite(outY)) outY = 0;
      var lenSq = outX * outX + outY * outY;
      if (lenSq > 1) {
        var inv = 1 / Math.sqrt(lenSq);
        outX *= inv;
        outY *= inv;
        // Guard against floating-point overshoot > 1
        if (outX * outX + outY * outY > 1) {
          outX *= 0.9999999999999999;
          outY *= 0.9999999999999999;
        }
      }
      if (outX === 0) outX = 0;
      if (outY === 0) outY = 0;
    }

    function easeOutputTo(tx, ty, tau, dt) {
      if (dt > 0) {
        var alpha = 1 - Math.exp(-dt / tau);
        outX += (tx - outX) * alpha;
        outY += (ty - outY) * alpha;
        if (tx === 0 && Math.abs(outX) < ZERO_SNAP) outX = 0;
        if (ty === 0 && Math.abs(outY) < ZERO_SNAP) outY = 0;
      }
      clampOutput();
    }

    function releasePointer() {
      if (activePointerId !== null) {
        try {
          if (surface && typeof surface.releasePointerCapture === 'function') {
            if (typeof surface.hasPointerCapture !== 'function' || surface.hasPointerCapture(activePointerId)) {
              surface.releasePointerCapture(activePointerId);
            }
          }
        } catch (e) {}
      }
      ptrDown = false;
      touchId = null;
      activePointerId = null;
      activePointerType = 'mouse';
      ptrTargetX = 0;
      ptrTargetY = 0;
    }

    function clearKeys() {
      heldCodes = Object.create(null);
      shiftHeld = false;
    }

    function hasHeldDirectionKey() {
      return Boolean(
        heldCodes.KeyW ||
        heldCodes.KeyA ||
        heldCodes.KeyS ||
        heldCodes.KeyD ||
        heldCodes.ArrowUp ||
        heldCodes.ArrowDown ||
        heldCodes.ArrowLeft ||
        heldCodes.ArrowRight
      );
    }

    // --- Pointer handlers ---
    function findTouch(list, id) {
      for (var i = 0; list && i < list.length; i++) if (list[i].identifier === id) return list[i];
      return null;
    }

    // Pointer events own movement. Track the matching touch separately:
    // Safari can lose pointerup at an edge while another finger stays down.
    function onTouchStart(e) {
      if (destroyed || !enabled || isInteractiveTarget(e.target)) return;
      safePreventDefault(e);
      if (!ptrDown || activePointerType !== 'touch' || touchId !== null) return;
      for (var i = 0; e.changedTouches && i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (Math.hypot(t.clientX - ptrX, t.clientY - ptrY) < 3) { touchId = t.identifier; break; }
      }
    }

    function onTouchMove(e) {
      if (!destroyed && enabled && !isInteractiveTarget(e.target)) safePreventDefault(e);
    }

    function onTouchEnd(e) {
      if (destroyed || !ptrDown || activePointerType !== 'touch') return;
      if ((e.touches && !e.touches.length) || (touchId !== null && findTouch(e.changedTouches, touchId))) {
        if (e.type === 'touchcancel') cancelDrag();
        else releasePointer();
      }
    }

    function cancelDrag() {
      if (!ptrDown) return;
      releasePointer();
      outX = outY = 0;
      currentMode = null;
    }

    function resizeDrag() {
      if (!ptrDown) return;
      if (landscape !== (root.innerWidth > root.innerHeight)) return cancelDrag();
      var radius = computeMaxRadius(activePointerType);
      if (radius === ptrMax) return;
      // Preserve direction and strength as the usable travel changes.
      var dead = activePointerType === 'touch' ? TOUCH_DEAD_PX : 0;
      var distance = Math.hypot(ptrX - ptrOx, ptrY - ptrOy);
      if (distance > dead) {
        var ratio = (dead + (distance - dead) * (radius - dead) / (ptrMax - dead)) / distance;
        ptrOx = ptrX - (ptrX - ptrOx) * ratio;
        ptrOy = ptrY - (ptrY - ptrOy) * ratio;
      }
      ptrMax = radius;
    }

    function onPointerDown(e) {
      if (destroyed || !enabled || !e) return;
      if (isInteractiveTarget(e.target)) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      safePreventDefault(e);

      if (ptrDown) {
        // Ignore additional pointers while one is active
        return;
      }

      // Ignore broad palm contacts without locking out a fresh finger.
      if (e.pointerType === 'touch' && Math.min(e.width, e.height) > 55) return;
      landscape = root.innerWidth > root.innerHeight;
      activePointerId = e.pointerId !== undefined ? e.pointerId : 0;
      activePointerType = e.pointerType || 'mouse';
      ptrDown = true;
      ptrOx = typeof e.clientX === 'number' ? e.clientX : 0;
      ptrOy = typeof e.clientY === 'number' ? e.clientY : 0;
      ptrX = ptrOx;
      ptrY = ptrOy;
      ptrMax = computeMaxRadius(activePointerType);
      ptrTargetX = 0;
      ptrTargetY = 0;

      try {
        if (surface && typeof surface.setPointerCapture === 'function' && e.pointerId !== undefined) {
          surface.setPointerCapture(e.pointerId);
        }
      } catch (err) {}

      notifyActivity();
    }

    function onPointerMove(e) {
      if (destroyed || !ptrDown || !e) return;
      var pid = e.pointerId !== undefined ? e.pointerId : 0;
      if (pid !== activePointerId) return;
      if (!enabled) {
        releasePointer();
        return;
      }

      ptrX = typeof e.clientX === 'number' ? e.clientX : ptrX;
      ptrY = typeof e.clientY === 'number' ? e.clientY : ptrY;

      var rawDx = ptrX - ptrOx;
      var rawDy = ptrY - ptrOy;
      var dist = Math.sqrt(rawDx * rawDx + rawDy * rawDy);

      // Floating joystick origin: dragging past the outer rim slides the anchor smoothly
      // behind your finger so backing off from the rim reduces force immediately.
      if (dist > ptrMax && dist > 0) {
        var excess = dist - ptrMax;
        ptrOx += (rawDx / dist) * excess;
        ptrOy += (rawDy / dist) * excess;
        rawDx = ptrX - ptrOx;
        rawDy = ptrY - ptrOy;
        dist = ptrMax;
      }

      var isTouch = activePointerType === 'touch';
      var dead = isTouch ? TOUCH_DEAD_PX : 0;
      var span = Math.max(1, ptrMax - dead);
      if (dist > dead) {
        var normMag = (dist - dead) / span;
        if (normMag > 1) normMag = 1;
        var curved = Math.pow(normMag, isTouch ? TOUCH_CURVE_EXP : PTR_CURVE_EXP);
        var ux = rawDx / dist;
        var uy = rawDy / dist;
        ptrTargetX = ux * curved;
        ptrTargetY = uy * curved;
        notifyActivity();
      } else {
        ptrTargetX = 0;
        ptrTargetY = 0;
      }
    }

    function onPointerEnd(e) {
      if (destroyed || !ptrDown || !e) return;
      var pid = e.pointerId !== undefined ? e.pointerId : 0;
      if (pid !== activePointerId) return;
      if (e.type !== 'pointerup') return cancelDrag();
      releasePointer();
    }

    // --- Keyboard handlers ---
    function onKeyDown(e) {
      if (destroyed || !e) return;
      if (isTypingTarget(e.target)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isActivationKey(e) && isActivatableTarget(e.target)) return;

      var code = e.code;

      if (code === 'ShiftLeft' || code === 'ShiftRight') {
        shiftHeld = true;
        return;
      }

      if ((code === 'Escape' || code === 'KeyP') && !e.repeat) {
        safeCall(onPause);
        return;
      }

      if (!enabled) return;

      if (isScrollKeyCode(code)) {
        safePreventDefault(e);
      }

      if (isSteeringKeyCode(code)) {
        heldCodes[code] = true;
        shiftHeld = Boolean(e.shiftKey);
        notifyActivity();
      }
    }

    function onKeyUp(e) {
      if (destroyed || !e) return;
      var code = e.code;
      if (code === 'ShiftLeft' || code === 'ShiftRight') {
        shiftHeld = Boolean(e.shiftKey);
        return;
      }
      if (isSteeringKeyCode(code)) {
        delete heldCodes[code];
        shiftHeld = Boolean(e.shiftKey);
      }
    }

    function onBlur() {
      if (destroyed) return;
      clearKeys();
      releasePointer();
    }

    function onVisibilityChange() {
      if (destroyed) return;
      try {
        if (root.document && (root.document.visibilityState === 'hidden' || root.document.hidden)) {
          clearKeys();
          releasePointer();
        }
      } catch (e) {}
    }

    // --- Device tilt handlers ---
    function clearTiltTimer() {
      if (tiltTimeoutId !== null) {
        try {
          clearTimeout(tiltTimeoutId);
        } catch (e) {}
        tiltTimeoutId = null;
      }
    }

    function attachOrientationChangeListeners() {
      if (!screenOrientListenerAttached) {
        try {
          if (root && typeof root.addEventListener === 'function') {
            root.addEventListener('orientationchange', onScreenOrientationChange, { passive: true });
            screenOrientListenerAttached = true;
          }
        } catch (e) {}
      }
      if (!attachedScreenOrientation) {
        try {
          var so = root && root.screen && root.screen.orientation;
          if (so && typeof so.addEventListener === 'function') {
            so.addEventListener('change', onScreenOrientationChange, { passive: true });
            attachedScreenOrientation = so;
          }
        } catch (e) {}
      }
    }

    function removeOrientationChangeListeners() {
      if (screenOrientListenerAttached) {
        try {
          if (root && typeof root.removeEventListener === 'function') {
            root.removeEventListener('orientationchange', onScreenOrientationChange);
          }
        } catch (e) {}
        screenOrientListenerAttached = false;
      }
      if (attachedScreenOrientation) {
        try {
          if (typeof attachedScreenOrientation.removeEventListener === 'function') {
            attachedScreenOrientation.removeEventListener('change', onScreenOrientationChange);
          }
        } catch (e) {}
        attachedScreenOrientation = null;
      }
    }

    function removeOrientationListener() {
      if (orientationListenerAttached) {
        try {
          root.removeEventListener('deviceorientation', onDeviceOrientation);
        } catch (e) {}
        orientationListenerAttached = false;
      }
      removeOrientationChangeListeners();
    }

    function finishPendingTilt(state) {
      var res = pendingTiltResolve;
      pendingTiltPromise = null;
      pendingTiltResolve = null;
      if (typeof res === 'function') {
        res(state);
      }
    }

    function snapTiltOutputZero() {
      if (!ptrDown && !hasHeldDirectionKey() && keyAxisX === 0 && keyAxisY === 0) {
        outX = 0;
        outY = 0;
        if (currentMode === 'tilt') {
          currentMode = null;
        }
      }
    }

    function resetTiltForRotation(angle) {
      tiltRawX = 0;
      tiltRawY = 0;
      tiltFiltX = 0;
      tiltFiltY = 0;
      hasTiltSample = false;
      tiltFresh = false;
      needsCalibrate = true;
      hasSafeGamma = false;
      lastSafeDGamma = 0;
      lastScreenAngle = angle;
      snapTiltOutputZero();
    }

    function onScreenOrientationChange() {
      if (destroyed) return;
      if (tiltState !== 'on' && tiltState !== 'pending') return;
      resetTiltForRotation(getScreenAngle());
    }

    function updateTiltRawFromSample(beta, screenPos, angle) {
      var dScreenX = wrapDeg(screenPos.x - neutralScreenX);
      var dScreenY = wrapDeg(screenPos.y - neutralScreenY);

      var betaIsX = angle === 90 || angle === 270;
      var dBetaAxis = betaIsX ? dScreenX : dScreenY;
      var dGammaAxis = betaIsX ? dScreenY : dScreenX;

      // Guard against gamma wrap near beta = +-90 and extreme tilt angles
      var betaClamped = Math.abs(dBetaAxis) > TILT_WRAP_CLAMP_DEG;
      var nearGimbalLock = Math.abs(beta) > 80;

      if (betaClamped) {
        dBetaAxis = clamp(dBetaAxis, -TILT_WRAP_CLAMP_DEG, TILT_WRAP_CLAMP_DEG);
      }

      if (nearGimbalLock && hasSafeGamma && Math.abs(dGammaAxis - lastSafeDGamma) > 90) {
        dGammaAxis = lastSafeDGamma;
      } else if (betaClamped) {
        dGammaAxis = clamp(dGammaAxis, -TILT_WRAP_CLAMP_DEG, TILT_WRAP_CLAMP_DEG);
      } else {
        lastSafeDGamma = clamp(dGammaAxis, -TILT_WRAP_CLAMP_DEG, TILT_WRAP_CLAMP_DEG);
        hasSafeGamma = true;
      }

      var degX = betaIsX ? dBetaAxis : dGammaAxis;
      var degY = betaIsX ? dGammaAxis : dBetaAxis;

      var degMag = Math.sqrt(degX * degX + degY * degY);
      if (degMag <= TILT_DEAD_ZONE_DEG) {
        tiltRawX = 0;
        tiltRawY = 0;
        return;
      }

      var normMag = (degMag - TILT_DEAD_ZONE_DEG) / (TILT_FULL_DEG - TILT_DEAD_ZONE_DEG);
      if (normMag > 1) normMag = 1;
      var scale = normMag / degMag;
      tiltRawX = degX * scale;
      tiltRawY = degY * scale;
    }

    function applyCalibration(screenPos, angle) {
      neutralScreenX = screenPos.x;
      neutralScreenY = screenPos.y;
      lastScreenAngle = angle;
      needsCalibrate = false;
      hasTiltSample = true;
      tiltFresh = true;
      hasSafeGamma = true;
      lastSafeDGamma = 0;
      tiltRawX = 0;
      tiltRawY = 0;
      tiltFiltX = 0;
      tiltFiltY = 0;
    }

    function onDeviceOrientation(e) {
      if (destroyed || !e) return;
      if (e.beta === null || e.beta === undefined || e.gamma === null || e.gamma === undefined) {
        return;
      }
      var beta = Number(e.beta);
      var gamma = Number(e.gamma);
      if (!isFinite(beta) || !isFinite(gamma)) {
        return;
      }

      var angle = getScreenAngle();
      var screenPos = mapToScreen(beta, gamma, angle);
      rawBeta = beta;
      rawGamma = gamma;

      if (tiltState === 'pending') {
        clearTiltTimer();
        tiltState = 'on';
        writeStorage(TILT_STORAGE_KEY, 'on');
        applyCalibration(screenPos, angle);
        finishPendingTilt('on');
        return;
      }

      if (tiltState !== 'on') return;

      if (lastScreenAngle !== null && angle !== lastScreenAngle) {
        resetTiltForRotation(angle);
      }

      if (needsCalibrate) {
        applyCalibration(screenPos, angle);
        return;
      }

      hasTiltSample = true;
      updateTiltRawFromSample(beta, screenPos, angle);

      if (enabled) {
        var mag = Math.sqrt(tiltRawX * tiltRawX + tiltRawY * tiltRawY);
        if (mag > TILT_ACTIVE_THRESHOLD) {
          notifyActivity();
        }
      }
    }

    function enableTilt() {
      if (destroyed) {
        return Promise.resolve('off');
      }
      if (tiltState === 'on') {
        writeStorage(TILT_STORAGE_KEY, 'on');
        return Promise.resolve('on');
      }
      if (pendingTiltPromise) {
        return pendingTiltPromise;
      }
      if (!hasDeviceOrientationAPI()) {
        tiltState = 'unsupported';
        return Promise.resolve('unsupported');
      }

      tiltState = 'pending';

      var permFn = null;
      try {
        if (root.DeviceOrientationEvent && typeof root.DeviceOrientationEvent.requestPermission === 'function') {
          permFn = root.DeviceOrientationEvent.requestPermission;
        }
      } catch (e) {
        permFn = null;
      }

      // Invoke requestPermission synchronously inside the user-gesture call stack
      var permResult = null;
      if (permFn) {
        try {
          permResult = permFn.call(root.DeviceOrientationEvent);
        } catch (err) {
          tiltState = 'denied';
          return Promise.resolve('denied');
        }
      }

      pendingTiltPromise = new Promise(function (resolve) {
        pendingTiltResolve = resolve;

        function startListening() {
          if (destroyed || tiltState !== 'pending') {
            finishPendingTilt(tiltState);
            return;
          }

          needsCalibrate = true;
          hasTiltSample = false;
          tiltFresh = false;
          lastScreenAngle = getScreenAngle();
          hasSafeGamma = false;
          lastSafeDGamma = 0;
          tiltRawX = 0;
          tiltRawY = 0;
          tiltFiltX = 0;
          tiltFiltY = 0;

          if (!orientationListenerAttached) {
            try {
              root.addEventListener('deviceorientation', onDeviceOrientation, { passive: true });
              orientationListenerAttached = true;
            } catch (e) {
              tiltState = 'unsupported';
              finishPendingTilt('unsupported');
              return;
            }
          }
          attachOrientationChangeListeners();

          clearTiltTimer();
          tiltTimeoutId = setTimeout(function () {
            tiltTimeoutId = null;
            if (tiltState === 'pending') {
              removeOrientationListener();
              tiltState = 'unsupported';
              finishPendingTilt('unsupported');
            }
          }, TILT_TIMEOUT_MS);
        }

        if (permResult && typeof permResult.then === 'function') {
          permResult.then(
            function (state) {
              if (destroyed || tiltState !== 'pending') {
                finishPendingTilt(tiltState);
                return;
              }
              if (state === 'granted') {
                startListening();
              } else {
                tiltState = 'denied';
                finishPendingTilt('denied');
              }
            },
            function () {
              if (destroyed) {
                finishPendingTilt('off');
                return;
              }
              tiltState = 'denied';
              finishPendingTilt('denied');
            }
          );
        } else if (permFn) {
          if (permResult === 'granted') {
            startListening();
          } else {
            tiltState = 'denied';
            finishPendingTilt('denied');
          }
        } else {
          startListening();
        }
      });

      return pendingTiltPromise;
    }

    function disableTilt() {
      clearTiltTimer();
      removeOrientationListener();
      tiltState = 'off';
      tiltRawX = 0;
      tiltRawY = 0;
      tiltFiltX = 0;
      tiltFiltY = 0;
      hasTiltSample = false;
      tiltFresh = false;
      needsCalibrate = true;
      lastScreenAngle = null;
      hasSafeGamma = false;
      lastSafeDGamma = 0;
      writeStorage(TILT_STORAGE_KEY, 'off');
      finishPendingTilt('off');
    }

    function calibrate() {
      if (destroyed) return;
      var angle = getScreenAngle();
      if (hasTiltSample && (lastScreenAngle === null || angle === lastScreenAngle)) {
        applyCalibration(mapToScreen(rawBeta, rawGamma, angle), angle);
        snapTiltOutputZero();
      } else {
        resetTiltForRotation(angle);
      }
    }

    function rezero() {
      if (destroyed) return;
      releasePointer();
      clearKeys();
      keyAxisX = 0;
      keyAxisY = 0;
      outX = 0;
      outY = 0;
      currentMode = null;

      tiltRawX = 0;
      tiltRawY = 0;
      tiltFiltX = 0;
      tiltFiltY = 0;
      hasTiltSample = false;
      tiltFresh = false;
      needsCalibrate = true;
      hasSafeGamma = false;
      lastSafeDGamma = 0;
      lastScreenAngle = getScreenAngle();
    }

    function setEnabled(flag) {
      if (destroyed) return;
      var next = Boolean(flag);
      if (next === enabled) return;
      enabled = next;
      if (!enabled) {
        releasePointer();
        clearKeys();
        outX = outY = 0;
        keyAxisX = 0;
        keyAxisY = 0;
        currentMode = null;
      }
    }

    function resetFirstUse() {
      firstUsed.tilt = false;
      firstUsed.touch = false;
      firstUsed.keys = false;
    }

    function update(dt) {
      if (destroyed) return;
      if (typeof dt !== 'number' || !isFinite(dt) || dt < 0) {
        dt = 0;
      } else if (dt > MAX_DT) {
        dt = MAX_DT;
      }

      // Low-pass filter device tilt whenever tilt is 'on'
      if (tiltState === 'on') {
        if (dt > 0) {
          var aTilt = 1 - Math.exp(-dt / TILT_TAU);
          tiltFiltX += (tiltRawX - tiltFiltX) * aTilt;
          tiltFiltY += (tiltRawY - tiltFiltY) * aTilt;
          if (tiltRawX === 0 && Math.abs(tiltFiltX) < ZERO_SNAP) tiltFiltX = 0;
          if (tiltRawY === 0 && Math.abs(tiltFiltY) < ZERO_SNAP) tiltFiltY = 0;
        }
      } else {
        tiltFiltX = 0;
        tiltFiltY = 0;
      }

      if (!enabled) {
        keyAxisX = 0;
        keyAxisY = 0;
        currentMode = null;
        easeOutputTo(0, 0, RELEASE_TAU, dt);
        return;
      }

      // Advance keyboard ramp
      var anyKey = hasHeldDirectionKey();
      var prevKeyMoving = keyAxisX !== 0 || keyAxisY !== 0;
      var keyTx = 0;
      var keyTy = 0;

      if (anyKey) {
        var right = heldCodes.ArrowRight || heldCodes.KeyD ? 1 : 0;
        var left = heldCodes.ArrowLeft || heldCodes.KeyA ? 1 : 0;
        var down = heldCodes.ArrowDown || heldCodes.KeyS ? 1 : 0;
        var up = heldCodes.ArrowUp || heldCodes.KeyW ? 1 : 0;
        keyTx = right - left;
        keyTy = down - up;

        var kLen = Math.sqrt(keyTx * keyTx + keyTy * keyTy);
        if (kLen > 1) {
          keyTx /= kLen;
          keyTy /= kLen;
        }
        if (shiftHeld) {
          keyTx *= 0.5;
          keyTy *= 0.5;
        }
      }

      if (dt > 0) {
        keyAxisX = moveAxis(keyAxisX, keyTx, dt);
        keyAxisY = moveAxis(keyAxisY, keyTy, dt);
      }

      var kx = keyAxisX;
      var ky = keyAxisY;
      var keyOutLen = Math.sqrt(kx * kx + ky * ky);
      if (keyOutLen > 1) {
        kx /= keyOutLen;
        ky /= keyOutLen;
      }

      var tiltFiltMag = Math.sqrt(tiltFiltX * tiltFiltX + tiltFiltY * tiltFiltY);
      var tiltRawMag = Math.sqrt(tiltRawX * tiltRawX + tiltRawY * tiltRawY);
      var tiltActive =
        tiltState === 'on' &&
        (tiltFiltMag > TILT_ACTIVE_THRESHOLD || tiltRawMag > TILT_ACTIVE_THRESHOLD);

      // Priority: pointer drag > keys > device tilt
      if (ptrDown) {
        currentMode = 'touch';
        easeOutputTo(ptrTargetX, ptrTargetY, DRAG_TAU, dt);
        if ((ptrTargetX !== 0 || ptrTargetY !== 0) && (outX !== 0 || outY !== 0)) {
          triggerFirstUse('touch');
        }
      } else if (anyKey) {
        currentMode = 'keys';
        outX = kx;
        outY = ky;
        clampOutput();
        if (outX !== 0 || outY !== 0) {
          triggerFirstUse('keys');
        }
      } else if (tiltActive) {
        currentMode = 'tilt';
        easeOutputTo(tiltRawX, tiltRawY, TILT_TAU, dt);
        if (outX !== 0 || outY !== 0) {
          triggerFirstUse('tilt');
        }
      } else if (keyAxisX !== 0 || keyAxisY !== 0) {
        currentMode = 'keys';
        outX = kx;
        outY = ky;
        clampOutput();
      } else if (prevKeyMoving && currentMode === 'keys') {
        currentMode = null;
        outX = 0;
        outY = 0;
      } else {
        currentMode = null;
        easeOutputTo(0, 0, RELEASE_TAU, dt);
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      enabled = false;
      clearTiltTimer();
      removeOrientationListener();
      tiltFresh = false;
      lastScreenAngle = null;
      releasePointer();
      clearKeys();
      outX = 0;
      outY = 0;
      currentMode = null;
      finishPendingTilt('off');

      try {
        if (surface && typeof surface.removeEventListener === 'function') {
          surface.removeEventListener('pointerdown', onPointerDown);
          surface.removeEventListener('lostpointercapture', onPointerEnd);
          surface.removeEventListener('touchstart', onTouchStart);
          surface.removeEventListener('touchmove', onTouchMove);
        }
      } catch (e) {}
      try {
        if (root && typeof root.removeEventListener === 'function') {
          root.removeEventListener('pointermove', onPointerMove);
          root.removeEventListener('pointerup', onPointerEnd);
          root.removeEventListener('pointercancel', onPointerEnd);
          root.removeEventListener('touchend', onTouchEnd);
          root.removeEventListener('touchcancel', onTouchEnd);
          root.removeEventListener('keydown', onKeyDown);
          root.removeEventListener('keyup', onKeyUp);
          root.removeEventListener('resize', resizeDrag);
          root.removeEventListener('orientationchange', cancelDrag);
          root.removeEventListener('blur', onBlur);
        }
      } catch (e) {}
      try {
        if (root && root.document && typeof root.document.removeEventListener === 'function') {
          root.document.removeEventListener('visibilitychange', onVisibilityChange);
        }
      } catch (e) {}
    }

    // Attach listeners
    try {
      if (surface && typeof surface.addEventListener === 'function') {
        surface.addEventListener('pointerdown', onPointerDown, { passive: false });
        surface.addEventListener('lostpointercapture', onPointerEnd, { passive: true });
        surface.addEventListener('touchstart', onTouchStart, { passive: false });
        surface.addEventListener('touchmove', onTouchMove, { passive: false });
      }
    } catch (e) {}

    try {
      if (root && typeof root.addEventListener === 'function') {
        root.addEventListener('pointermove', onPointerMove, { passive: true });
        root.addEventListener('pointerup', onPointerEnd, { passive: true });
        root.addEventListener('pointercancel', onPointerEnd, { passive: true });
        root.addEventListener('touchend', onTouchEnd, { passive: true });
        root.addEventListener('touchcancel', onTouchEnd, { passive: true });
        root.addEventListener('keydown', onKeyDown, { passive: false });
        root.addEventListener('keyup', onKeyUp, { passive: true });
        root.addEventListener('resize', resizeDrag);
        root.addEventListener('orientationchange', cancelDrag);
        root.addEventListener('blur', onBlur, { passive: true });
      }
    } catch (e) {}

    try {
      if (root && root.document && typeof root.document.addEventListener === 'function') {
        root.document.addEventListener('visibilitychange', onVisibilityChange, { passive: true });
      }
    } catch (e) {}

    // Read-only live pointer view for the renderer's joystick indicator
    var pointerView = {};
    Object.defineProperties(pointerView, {
      down: { enumerable: true, get: function () { return ptrDown; } },
      ox: { enumerable: true, get: function () { return ptrOx; } },
      oy: { enumerable: true, get: function () { return ptrOy; } },
      x: { enumerable: true, get: function () { return ptrX; } },
      y: { enumerable: true, get: function () { return ptrY; } },
      max: { enumerable: true, get: function () { return ptrMax; } }
    });
    try {
      Object.freeze(pointerView);
    } catch (e) {}

    var api = {
      update: update,
      setEnabled: setEnabled,
      resetFirstUse: resetFirstUse,
      enableTilt: enableTilt,
      disableTilt: disableTilt,
      calibrate: calibrate,
      rezero: rezero,
      destroy: destroy
    };

    Object.defineProperties(api, {
      x: { enumerable: true, get: function () { return outX; } },
      y: { enumerable: true, get: function () { return outY; } },
      mode: { enumerable: true, get: function () { return currentMode; } },
      pointer: { enumerable: true, get: function () { return pointerView; } },
      tiltSupported: { enumerable: true, get: checkTiltSupported },
      tiltNeedsPermission: { enumerable: true, get: checkTiltNeedsPermission },
      tiltState: { enumerable: true, get: function () { return tiltState; } },
      tiltFresh: { enumerable: true, get: function () { return tiltFresh; } }
    });

    return api;
  }

  var MMInput = {
    create: create
  };

  try {
    Object.freeze(MMInput);
  } catch (e) {}

  if (root) {
    root.MMInput = MMInput;
  }
})(typeof window !== 'undefined' ? window : this);
