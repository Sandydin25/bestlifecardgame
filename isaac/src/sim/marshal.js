// MEDHAJ — Marshal simulation: movement, stamina, carts, ball launcher & projectiles,
// air horn, spotter flags, and poses. Pure JS (no DOM, no three.js, no window).

import { createProjectile, createFlag } from './world.js';
import * as medhajMod from './medhaj.js';
import { think as aiMarshalThink } from './aiMarshal.js';

const PITCH_LIMIT = 1.25;
const CAPSULE_HEIGHT = 1.6;
const BERSERK_HITBOX_SCALE = 1.6;
const CART_RADIUS = 1.0;
const CART_NOISE_INTERVAL = 1.0;
const HORN_POSE_SECONDS = 0.6;
const PLANT_POSE_SECONDS = 0.5;
const PENDING_SHOT_TTL = 2.5;
const HOST_CD_SLACK = 0.1;
const STUN_LOOK_MUL = 0.3;

function groundHeight(course, x, z) {
  return course && typeof course.heightAt === 'function' ? course.heightAt(x, z) : 0;
}

export function targetEyeHeight(entity) {
  if (!entity) return 1.5;
  if (entity.berserk) return 2.4;
  if (entity.pose === 'crouch' || entity.pose === 'sit' || entity.pose === 'duck') return 0.9;
  return 1.5;
}

export function hasLineOfSight(course, ax, az, bx, bz, aEye = 1.7, bEye = 1.5) {
  if (!course) return true;
  if (typeof course.lineOfSight === 'function' && !course.lineOfSight(ax, az, bx, bz)) {
    return false;
  }
  if (typeof course.terrainBlocks === 'function' && course.terrainBlocks(ax, az, aEye, bx, bz, bEye)) {
    return false;
  }
  return true;
}

export function isMarshalStunned(world, m = world?.marshal) {
  return Boolean(m && Number.isFinite(m.stunnedUntil) && world.time < m.stunnedUntil);
}

function isEntityBerserk(world, e) {
  return Boolean(e && !e.tagged && (e.berserk || (Number.isFinite(e.berserkUntil) && world.time < e.berserkUntil)));
}

export function getHornCooldown(world) {
  const hcfg = world.config.marshal.horn;
  if (typeof hcfg.cooldownForReals === 'function') return hcfg.cooldownForReals(world.reals);
  if (typeof world.config.hornCooldown === 'function') return world.config.hornCooldown(world.reals);
  if (world.reals >= 6) {
    if (Number.isFinite(hcfg.largeRoomCooldown)) return hcfg.largeRoomCooldown;
    if (Number.isFinite(hcfg.cooldownLargeRoom)) return hcfg.cooldownLargeRoom;
    if (Number.isFinite(hcfg.cooldown6Plus)) return hcfg.cooldown6Plus;
    return 20;
  }
  return hcfg.cooldown;
}

export function getFlagLimit(world) {
  const fcfg = world.config.marshal.flags;
  if (typeof fcfg.countForReals === 'function') return fcfg.countForReals(world.reals);
  if (typeof world.config.flagCount === 'function') return world.config.flagCount(world.reals);
  if (world.reals >= 6) {
    if (Number.isFinite(fcfg.largeRoomCount)) return fcfg.largeRoomCount;
    if (Number.isFinite(fcfg.countLargeRoom)) return fcfg.countLargeRoom;
    if (Number.isFinite(fcfg.count6Plus)) return fcfg.count6Plus;
    return 3;
  }
  return fcfg.count;
}

function ensurePendingShots(world) {
  if (!world.pendingShots) world.pendingShots = new Map();
  if (!world._resolvedShots) world._resolvedShots = new Set();
  return { pending: world.pendingShots, resolved: world._resolvedShots };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a) {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

// Subscribe once per world to flag-pinging events ('ballHit', 'fart', 'yips').
function ensureFlagSubscriptions(world) {
  const m = world.marshal;
  if (!m || m._flagSubscribed) return;
  m._flagSubscribed = true;

  const onFlagEvent = (payload) => {
    if (!payload || !world.flags || world.flags.length === 0) return;
    const { x, z } = payload;
    if (typeof x !== 'number' || typeof z !== 'number') return;
    const defaultRadius = world.config.marshal.flags.radius;
    const pingSeconds = world.config.marshal.flags.pingSeconds;
    for (const flag of world.flags) {
      const r = flag.radius ?? defaultRadius;
      if (Math.hypot(x - flag.x, z - flag.z) <= r) {
        flag.pingedUntil = world.time + pingSeconds;
        world.events.emit('flagPing', { flag });
      }
    }
  };

  world.events.on('ballHit', onFlagEvent);
  world.events.on('fart', onFlagEvent);
  world.events.on('yips', onFlagEvent);
}

// 3D segment P0->P1 against an axis-aligned box [minX..maxX] x [0..height] x [minZ..maxZ].
// Returns earliest t in [0, 1] or null.
function segBox3D(x0, y0, z0, dx, dy, dz, b) {
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy, -dz, dz];
  const q = [x0 - b.minX, b.maxX - x0, y0 - 0, b.height - y0, z0 - b.minZ, b.maxZ - z0];
  for (let i = 0; i < 6; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return null;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1 ? t0 : null;
}

// 3D segment P0->P1 against a vertical cylinder centered at (cx, cz), radius r, height [yMin, yMax].
// Returns earliest t in [0, 1] or null.
function segCylinder(x0, y0, z0, dx, dy, dz, cx, cz, r, yMin, yMax) {
  const ox = x0 - cx;
  const oz = z0 - cz;
  const a = dx * dx + dz * dz;
  const b = 2 * (ox * dx + oz * dz);
  const c = ox * ox + oz * oz - r * r;

  let tEnter, tExit;
  if (a < 1e-10) {
    if (c > 0) return null;
    tEnter = 0;
    tExit = 1;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    tEnter = (-b - sq) / (2 * a);
    tExit = (-b + sq) / (2 * a);
    if (tExit < 0 || tEnter > 1) return null;
    if (tEnter < 0) tEnter = 0;
    if (tExit > 1) tExit = 1;
  }

  let ty0, ty1;
  if (Math.abs(dy) < 1e-10) {
    if (y0 < yMin || y0 > yMax) return null;
    ty0 = 0;
    ty1 = 1;
  } else {
    const ra = (yMin - y0) / dy;
    const rb = (yMax - y0) / dy;
    ty0 = Math.min(ra, rb);
    ty1 = Math.max(ra, rb);
  }

  const hitT = Math.max(tEnter, ty0);
  const endT = Math.min(tExit, ty1);
  if (hitT > endT || hitT < 0 || hitT > 1) return null;
  return hitT;
}

// 3D segment P0->P1 against a horizontal hedge capsule segment (ax,az)-(bx,bz), radius r, height [baseY, baseY + h].
function segHedge(x0, y0, z0, dx, dy, dz, s, baseY = 0) {
  // Quick vertical bounds rejection
  const yLo = Math.min(y0, y0 + dy);
  const yHi = Math.max(y0, y0 + dy);
  if (yLo > baseY + s.h || yHi < baseY) return null;

  // Quick 2D AABB rejection
  const pad = s.r + 0.05;
  const minX = Math.min(s.ax, s.bx) - pad;
  const maxX = Math.max(s.ax, s.bx) + pad;
  const minZ = Math.min(s.az, s.bz) - pad;
  const maxZ = Math.max(s.az, s.bz) + pad;
  if (Math.max(x0, x0 + dx) < minX || Math.min(x0, x0 + dx) > maxX) return null;
  if (Math.max(z0, z0 + dz) < minZ || Math.min(z0, z0 + dz) > maxZ) return null;

  // Sample along the short substep (each substep is <= 0.25 m)
  const hx = s.bx - s.ax;
  const hz = s.bz - s.az;
  const hl2 = hx * hx + hz * hz || 1e-9;
  const r2 = s.r * s.r;
  const checks = 4;
  for (let i = 0; i <= checks; i++) {
    const t = i / checks;
    const py = y0 + dy * t;
    if (py < baseY || py > baseY + s.h) continue;
    const px = x0 + dx * t;
    const pz = z0 + dz * t;
    let u = ((px - s.ax) * hx + (pz - s.az) * hz) / hl2;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const cx = s.ax + hx * u;
    const cz = s.az + hz * u;
    const ex = px - cx;
    const ez = pz - cz;
    if (ex * ex + ez * ez <= r2) return t;
  }
  return null;
}

// Find earliest obstacle impact along segment P0->P1.
function checkObstacleSegment(world, x0, y0, z0, dx, dy, dz) {
  const course = world.course;
  let bestT = Infinity;

  // 1) Terrain height surface y = heightAt(x, z)
  const g0 = groundHeight(course, x0, z0);
  const g1 = groundHeight(course, x0 + dx, z0 + dz);
  const h0 = y0 - g0;
  const h1 = (y0 + dy) - g1;
  if (h0 <= 0) {
    bestT = 0;
  } else if (h1 <= 0) {
    const denom = h0 - h1;
    const tg = denom > 1e-9 ? h0 / denom : 0;
    if (tg >= 0 && tg <= 1 && tg < bestT) bestT = tg;
  }

  // 2) Clubhouse / box colliders
  for (const b of course.COLLIDERS.boxes) {
    const tb = segBox3D(x0, y0, z0, dx, dy, dz, b);
    if (tb !== null && tb < bestT) bestT = tb;
  }

  // 3) Solid circle colliders (tree trunks and solid props; soft leafy bushes don't stop a 55 m/s golf ball)
  const minX = Math.min(x0, x0 + dx) - 2;
  const maxX = Math.max(x0, x0 + dx) + 2;
  const minZ = Math.min(z0, z0 + dz) - 2;
  const maxZ = Math.max(z0, z0 + dz) + 2;
  for (const c of course.COLLIDERS.circles) {
    if (c.sightOnly || c.pin || c.sight) continue;
    if (c.x < minX || c.x > maxX || c.z < minZ || c.z > maxZ) continue;
    // Tree trunks (~6 m tall), benches/props (~1.1 m) rooted at terrain height
    const gy = groundHeight(course, c.x, c.z);
    const hMax = c.r > 0.65 ? 1.1 : 6.0;
    const tc = segCylinder(x0, y0, z0, dx, dy, dz, c.x, c.z, c.r, gy, gy + hMax);
    if (tc !== null && tc < bestT) bestT = tc;
  }

  // 4) Hedges
  for (const s of course.COLLIDERS.segs) {
    const gy = groundHeight(course, (s.ax + s.bx) * 0.5, (s.az + s.bz) * 0.5);
    const ts = segHedge(x0, y0, z0, dx, dy, dz, s, gy);
    if (ts !== null && ts < bestT) bestT = ts;
  }

  return bestT <= 1 ? bestT : null;
}

// Find earliest non-tagged Medhaj hit along segment P0->P1.
function checkMedhajSegment(world, x0, y0, z0, dx, dy, dz, hitRadius) {
  let bestT = Infinity;
  let bestTarget = null;
  const course = world.course;

  const pad = hitRadius * BERSERK_HITBOX_SCALE + 0.1;
  const minX = Math.min(x0, x0 + dx) - pad;
  const maxX = Math.max(x0, x0 + dx) + pad;
  const minZ = Math.min(z0, z0 + dz) - pad;
  const maxZ = Math.max(z0, z0 + dz) + pad;

  for (const e of world.medhajs) {
    if (e.tagged) continue;
    if (e.x < minX || e.x > maxX || e.z < minZ || e.z > maxZ) continue;
    const scale = isEntityBerserk(world, e) ? BERSERK_HITBOX_SCALE : 1.0;
    const baseY = groundHeight(course, e.x, e.z) + (e.y || 0);
    const t = segCylinder(
      x0, y0, z0, dx, dy, dz,
      e.x, e.z,
      hitRadius * scale,
      baseY,
      baseY + CAPSULE_HEIGHT * scale
    );
    if (t !== null && t < bestT) {
      bestT = t;
      bestTarget = e;
    }
  }
  return bestTarget ? { target: bestTarget, t: bestT } : null;
}

function findSafeCartExit(world, cart, r) {
  const course = world.course;
  const fx = Math.sin(cart.yaw);
  const fz = Math.cos(cart.yaw);
  const lx = Math.cos(cart.yaw);
  const lz = -Math.sin(cart.yaw);

  const offsets = [
    { x: cart.x + lx * 1.65, z: cart.z + lz * 1.65 },
    { x: cart.x - lx * 1.65, z: cart.z - lz * 1.65 },
    { x: cart.x - fx * 2.1, z: cart.z - fz * 2.1 },
    { x: cart.x + fx * 2.1, z: cart.z + fz * 2.1 },
  ];

  for (const cand of offsets) {
    if (course.isWalkable(cand.x, cand.z, r) && !course.inWater(cand.x, cand.z)) {
      const p = { x: cand.x, z: cand.z };
      course.collide(p, { r, y: 0, carts: world.carts });
      return p;
    }
  }
  // Fallback: collide from left side of cart
  const p = { x: cart.x + lx * 1.65, z: cart.z + lz * 1.65 };
  course.collide(p, { r, y: 0, carts: world.carts });
  return p;
}

function updateUnmannedCarts(world, dt) {
  const course = world.course;
  const decel = world.config.marshal.cart.accel * 2.0;

  for (const c of world.carts) {
    if (c.driver !== null) continue;
    if (Math.abs(c.speed) < 0.01) {
      c.speed = 0;
      continue;
    }
    const sign = Math.sign(c.speed);
    const nextMag = Math.max(0, Math.abs(c.speed) - decel * dt);
    c.speed = sign * nextMag;

    const fx = Math.sin(c.yaw);
    const fz = Math.cos(c.yaw);
    const prevX = c.x;
    const prevZ = c.z;
    const pos = { x: c.x + fx * c.speed * dt, z: c.z + fz * c.speed * dt };
    course.collide(pos, { r: CART_RADIUS, y: 0, cart: true, carts: world.carts, ignoreCarts: [c] });
    const actualForward = ((pos.x - prevX) * fx + (pos.z - prevZ) * fz) / dt;
    if (Math.abs(actualForward) < Math.abs(c.speed) * 0.5) c.speed = actualForward;
    c.x = pos.x;
    c.z = pos.z;
  }
}

function updateCartToggle(world, m, controls) {
  if (!controls.cart) return;
  const cfg = world.config.marshal;

  if (m.inCart !== null) {
    // Exit cart once enter transition has finished
    if (m.cartT > 0) return;
    const cart = m.inCart;
    const exitPos = findSafeCartExit(world, cart, cfg.radius);
    cart.driver = null;
    m.inCart = null;
    m.cartT = 0;
    m.x = exitPos.x;
    m.z = exitPos.z;
    m.vx = 0;
    m.vz = 0;
    m.speed = 0;
    if (world.ownerOnly) {
      world.netHooks?.onAction?.({
        a: 'cart', cartId: cart.id, enter: false,
        x: cart.x, z: cart.z, yaw: cart.yaw, speed: cart.speed,
      });
    } else {
      world.events.emit('cartExit', { cart });
    }
    return;
  }

  // Enter nearest free cart within interactRange (2.8 m)
  let best = null;
  let bestD = cfg.cart.interactRange;
  for (const c of world.carts) {
    if (c.driver !== null) continue;
    const d = Math.hypot(c.x - m.x, c.z - m.z);
    if (d <= bestD) {
      bestD = d;
      best = c;
    }
  }
  if (!best) return;

  best.driver = m.id;
  m.inCart = best;
  m.cartT = cfg.cart.enterSeconds;
  m.sprinting = false;
  m.zoom = false;
  m._cartEnterFrom = { x: m.x, z: m.z };
  if (world.ownerOnly) {
    world.netHooks?.onAction?.({ a: 'cart', cartId: best.id, enter: true });
  } else {
    world.events.emit('cartEnter', { cart: best });
  }
}

function updateMovement(world, m, dt, controls) {
  const cfg = world.config.marshal;
  const course = world.course;

  let mx = Number.isFinite(controls.moveX) ? controls.moveX : 0;
  let mz = Number.isFinite(controls.moveZ) ? controls.moveZ : 0;
  const mag = Math.hypot(mx, mz);
  if (mag > 1) {
    mx /= mag;
    mz /= mag;
  }

  // Driving or entering a cart
  if (m.inCart !== null) {
    const cart = m.inCart;
    m.sprinting = false;
    // Regenerate foot stamina while riding in cart
    m.sprintLeft = Math.min(cfg.sprintSeconds, m.sprintLeft + (cfg.sprintSeconds / cfg.sprintRegenSeconds) * dt);
    if (m.sprintLeft >= 0.4) m._sprintExhausted = false;

    if (m.cartT > 0) {
      m.cartT = Math.max(0, m.cartT - dt);
      const frac = 1 - m.cartT / Math.max(1e-6, cfg.cart.enterSeconds);
      const from = m._cartEnterFrom || { x: cart.x, z: cart.z };
      m.x = from.x + (cart.x - from.x) * frac;
      m.z = from.z + (cart.z - from.z) * frac;
      m.vx = 0;
      m.vz = 0;
      m.speed = 0;
      return;
    }

    const fx = Math.sin(cart.yaw);
    const fz = Math.cos(cart.yaw);
    // Left vector in right-handed +Z forward convention: (cos yaw, -sin yaw)
    const lx = Math.cos(cart.yaw);
    const lz = -Math.sin(cart.yaw);

    // Cart-relative controls (W/S throttle, A/D steer independent of mouse look) when supplied,
    // falling back to world-space moveX/moveZ projection for AI & legacy tests.
    const throttle = Number.isFinite(controls.cartThrottle)
      ? clamp(controls.cartThrottle, -1, 1)
      : (mx * fx + mz * fz);
    const steerLeft = Number.isFinite(controls.cartSteer)
      ? clamp(controls.cartSteer, -1, 1)
      : (mx * lx + mz * lz);

    const maxSpeed = cfg.cart.speed;
    const maxRev = maxSpeed * 0.45;
    const accel = cfg.cart.accel;

    if (throttle > 0.05) {
      if (cart.speed < 0) {
        cart.speed = Math.min(0, cart.speed + accel * 2.5 * dt);
      } else {
        const targetSpeed = throttle * maxSpeed;
        if (cart.speed < targetSpeed) {
          cart.speed = Math.min(targetSpeed, cart.speed + accel * dt);
        } else {
          cart.speed = Math.max(targetSpeed, cart.speed - accel * 1.2 * dt);
        }
      }
    } else if (throttle < -0.05) {
      if (cart.speed > 0) {
        cart.speed = Math.max(0, cart.speed - accel * 2.5 * dt);
      } else {
        const targetSpeed = throttle * maxRev;
        if (cart.speed > targetSpeed) {
          cart.speed = Math.max(targetSpeed, cart.speed - accel * dt);
        } else {
          cart.speed = Math.min(targetSpeed, cart.speed + accel * 1.2 * dt);
        }
      }
    } else {
      // Coast to a stop
      if (cart.speed > 0) cart.speed = Math.max(0, cart.speed - accel * 1.2 * dt);
      else if (cart.speed < 0) cart.speed = Math.min(0, cart.speed + accel * 1.2 * dt);
    }

    if (Math.abs(steerLeft) > 0.02) {
      if (cart.speed >= -0.15) {
        const turnFactor = Math.abs(cart.speed) > 0.25
          ? Math.min(1, 0.35 + 0.65 * (Math.abs(cart.speed) / maxSpeed))
          : 0.4;
        cart.yaw = wrapAngle(cart.yaw + steerLeft * cfg.cart.turnRate * turnFactor * dt);
      } else {
        const turnFactor = Math.min(1, 0.4 + 0.6 * (Math.abs(cart.speed) / maxRev));
        cart.yaw = wrapAngle(cart.yaw - steerLeft * cfg.cart.turnRate * turnFactor * dt);
      }
    }

    const nfx = Math.sin(cart.yaw);
    const nfz = Math.cos(cart.yaw);
    const prevX = cart.x;
    const prevZ = cart.z;
    const pos = { x: cart.x + nfx * cart.speed * dt, z: cart.z + nfz * cart.speed * dt };
    course.collide(pos, { r: CART_RADIUS, y: 0, cart: true, carts: world.carts, ignoreCarts: [cart] });

    const actualDx = pos.x - prevX;
    const actualDz = pos.z - prevZ;
    const projSpeed = (actualDx * nfx + actualDz * nfz) / dt;
    // Dampen speed if blocked by obstacle/water
    if (Math.abs(cart.speed) > 0.5 && Math.abs(projSpeed) < Math.abs(cart.speed) * 0.5) {
      cart.speed = projSpeed;
    }

    cart.x = pos.x;
    cart.z = pos.z;
    m.x = cart.x;
    m.z = cart.z;
    m.vx = actualDx / dt;
    m.vz = actualDz / dt;
    m.speed = Math.hypot(m.vx, m.vz);

    // Emit periodic cart noise while driving
    m._cartNoiseT = (m._cartNoiseT ?? 0) - dt;
    if (Math.abs(cart.speed) > 0.5 && m._cartNoiseT <= 0) {
      m._cartNoiseT = CART_NOISE_INTERVAL;
      world.events.emit('noise', { kind: 'cart', x: cart.x, z: cart.z });
    }
    return;
  }

  // On-foot movement + sprint stamina
  const moving = mag > 0.05;
  const wantSprint = Boolean(controls.sprint) && moving;

  if (m.sprinting) {
    if (!wantSprint || m.sprintLeft <= 0) {
      m.sprinting = false;
      if (m.sprintLeft <= 0) m._sprintExhausted = true;
    } else {
      m.sprintLeft = Math.max(0, m.sprintLeft - dt);
      if (m.sprintLeft <= 0) {
        m.sprinting = false;
        m._sprintExhausted = true;
      }
    }
  } else {
    m.sprintLeft = Math.min(cfg.sprintSeconds, m.sprintLeft + (cfg.sprintSeconds / cfg.sprintRegenSeconds) * dt);
    if (m.sprintLeft >= 0.4) m._sprintExhausted = false;
    if (wantSprint && m.sprintLeft > 0 && !m._sprintExhausted) {
      m.sprinting = true;
      m.sprintLeft = Math.max(0, m.sprintLeft - dt);
      if (m.sprintLeft <= 0) {
        m.sprinting = false;
        m._sprintExhausted = true;
      }
    }
  }

  const surface = course.surfaceAt(m.x, m.z);
  const surfMul = course.speedFactor(surface);
  const moveSpeed = (m.sprinting ? cfg.sprint : cfg.walk) * surfMul;

  const prevX = m.x;
  const prevZ = m.z;
  const pos = {
    x: m.x + mx * moveSpeed * dt,
    z: m.z + mz * moveSpeed * dt,
  };
  course.collide(pos, { r: cfg.radius, y: m.y, carts: world.carts });

  m.x = pos.x;
  m.z = pos.z;
  m.vx = (m.x - prevX) / dt;
  m.vz = (m.z - prevZ) / dt;
  m.speed = Math.hypot(m.vx, m.vz);
}

function ejectFromCart(world, m) {
  if (!m || m.inCart === null) return false;
  const cfg = world.config.marshal;
  const cart = m.inCart;
  const exitPos = findSafeCartExit(world, cart, cfg.radius);
  cart.driver = null;
  m.inCart = null;
  m.cartT = 0;
  m.x = exitPos.x;
  m.z = exitPos.z;
  m.vx = 0;
  m.vz = 0;
  m.speed = 0;
  if (world.ownerOnly) {
    world.netHooks?.onAction?.({
      a: 'cart', cartId: cart.id, enter: false,
      x: cart.x, z: cart.z, yaw: cart.yaw, speed: cart.speed,
    });
  } else {
    world.events.emit('cartExit', { cart });
  }
  return true;
}

function updateLauncher(world, m, dt, controls) {
  const cfg = world.config.marshal;
  const lcfg = cfg.launcher;
  m.reload = Math.max(0, m.reload - dt);

  if (
    controls.fire &&
    world.phase === 'play' &&
    !isMarshalStunned(world, m) &&
    m.inCart === null &&
    m.shots > 0 &&
    m.reload <= 0
  ) {
    const cp = Math.cos(m.pitch);
    const dx = Math.sin(m.yaw) * cp;
    const dy = Math.sin(m.pitch);
    const dz = Math.cos(m.yaw) * cp;
    const eyeY = groundHeight(world.course, m.x, m.z) + cfg.eyeHeight;

    const proj = createProjectile(world, {
      x: m.x,
      y: eyeY,
      z: m.z,
      vx: dx * lcfg.speed,
      vy: dy * lcfg.speed,
      vz: dz * lcfg.speed,
      ownerId: m.id,
    });
    m._shotSeq = (m._shotSeq || 0) + 1;
    proj.shotId = m._shotSeq;
    world.projectiles.push(proj);
    m.shots -= 1;
    m.reload = lcfg.reload;
    if (world.ownerOnly) {
      world.netHooks?.onShot?.(proj);
    }
    world.events.emit('shot', { projectile: proj });
  }
}

function updateProjectiles(world, m, dt) {
  const lcfg = world.config.marshal.launcher;
  const spookRadius = world.config.clone.spookRadius;
  const bounds = world.course.BOUNDS;

  for (const proj of world.projectiles) {
    if (proj.dead) continue;

    const speed = Math.hypot(proj.vx, proj.vy, proj.vz);
    const steps = Math.max(2, Math.ceil((speed * dt) / 0.25));
    const subDt = dt / steps;

    for (let s = 0; s < steps; s++) {
      if (proj.dead) break;
      proj.life += subDt;
      if (proj.life >= lcfg.maxLife) {
        proj.dead = true;
        if (world.ownerOnly) {
          world.netHooks?.onAction?.({ a: 'miss', shotId: proj.shotId, x: proj.x, z: proj.z });
        }
        break;
      }

      const x0 = proj.x;
      const y0 = proj.y;
      const z0 = proj.z;

      const nextVy = proj.vy - lcfg.gravity * subDt;
      const avgVy = 0.5 * (proj.vy + nextVy);
      const dx = proj.vx * subDt;
      const dy = avgVy * subDt;
      const dz = proj.vz * subDt;

      const obsT = checkObstacleSegment(world, x0, y0, z0, dx, dy, dz);
      const hit = checkMedhajSegment(world, x0, y0, z0, dx, dy, dz, lcfg.hitRadius);

      const hasMedhaj = hit !== null;
      const hasObs = obsT !== null;

      if (hasMedhaj && (!hasObs || hit.t <= obsT)) {
        const target = hit.target;
        proj.x = x0 + dx * hit.t;
        proj.z = z0 + dz * hit.t;
        proj.y = Math.max(groundHeight(world.course, proj.x, proj.z), y0 + dy * hit.t);
        proj.dead = true;

        if (world.ownerOnly) {
          world.netHooks?.onAction?.({
            a: 'tag',
            shotId: proj.shotId,
            targetId: target.id,
            x: target.x,
            z: target.z,
          });
        } else if (target.kind === 'real') {
          const hitOutcome =
            typeof medhajMod.onBerserkHit === 'function'
              ? medhajMod.onBerserkHit(world, target, { fromX: m?.x, fromZ: m?.z, hitX: proj.x, hitZ: proj.z })
              : 'tag';
          if (hitOutcome === 'armor') {
            if (m) m.shots += 1; // Refund shot on Berserker armor hit (FIXES_R1 §A.14 / §C)
            break;
          }
          target.tagged = true;
          target.taggedAt = world.time;
          target.vx = 0;
          target.vz = 0;
          target.speed = 0;
          target.pose = 'tagged';
          target.poseOpts = {};
          m.shots += 1; // +1 refund per real tagged
          world.events.emit('tag', { target, real: true, x: target.x, z: target.z });
        } else {
          target.tagged = true;
          target.taggedAt = world.time;
          const idx = world.medhajs.indexOf(target);
          if (idx !== -1) world.medhajs.splice(idx, 1);
          world.events.emit('tag', { target, real: false, x: target.x, z: target.z });
          medhajMod.spook(world, target.x, target.z, spookRadius);
        }
        break;
      }

      if (hasObs) {
        proj.x = x0 + dx * obsT;
        proj.z = z0 + dz * obsT;
        proj.y = Math.max(groundHeight(world.course, proj.x, proj.z), y0 + dy * obsT);
        proj.dead = true;
        world.events.emit('shotMiss', { projectile: proj, x: proj.x, y: proj.y, z: proj.z });
        if (world.ownerOnly) {
          world.netHooks?.onAction?.({ a: 'miss', shotId: proj.shotId, x: proj.x, z: proj.z });
        } else {
          medhajMod.spook(world, proj.x, proj.z, spookRadius);
        }
        break;
      }

      proj.x = x0 + dx;
      proj.y = y0 + dy;
      proj.z = z0 + dz;
      proj.vy = nextVy;

      // Out of course bounds
      if (proj.x < bounds.minX - 5 || proj.x > bounds.maxX + 5 || proj.z < bounds.minZ - 5 || proj.z > bounds.maxZ + 5) {
        proj.dead = true;
        if (world.ownerOnly) {
          world.netHooks?.onAction?.({ a: 'miss', shotId: proj.shotId, x: proj.x, z: proj.z });
        }
        break;
      }
    }
  }

  // Prune finished projectiles
  for (let i = world.projectiles.length - 1; i >= 0; i--) {
    if (world.projectiles[i].dead) world.projectiles.splice(i, 1);
  }
}

/**
 * Step non-tagging projectiles (used for host in-flight tracking and remote client visual flight).
 */
export function stepVisualProjectiles(world, dt, hostTracking = false) {
  if (!world || !world.projectiles || world.projectiles.length === 0) return;
  const lcfg = world.config.marshal.launcher;
  const spookRadius = world.config.clone.spookRadius;
  const bounds = world.course.BOUNDS;

  for (const proj of world.projectiles) {
    if (proj.dead) continue;
    if (hostTracking && proj._impacted) {
      proj._graceT = (proj._graceT ?? 0.35) - dt;
      if (proj._graceT <= 0) {
        proj.dead = true;
        if (proj._spookOnTimeout) medhajMod.spook(world, proj.x, proj.z, spookRadius);
      }
      continue;
    }

    const speed = Math.hypot(proj.vx, proj.vy, proj.vz);
    const steps = Math.max(2, Math.ceil((speed * dt) / 0.25));
    const subDt = dt / steps;

    for (let s = 0; s < steps; s++) {
      if (proj.dead) break;
      proj.life += subDt;
      if (proj.life >= lcfg.maxLife) {
        if (hostTracking) {
          proj._impacted = true;
          proj._graceT = 0.25;
          proj._spookOnTimeout = false;
        } else {
          proj.dead = true;
        }
        break;
      }

      const x0 = proj.x;
      const y0 = proj.y;
      const z0 = proj.z;
      const nextVy = proj.vy - lcfg.gravity * subDt;
      const avgVy = 0.5 * (proj.vy + nextVy);
      const dx = proj.vx * subDt;
      const dy = avgVy * subDt;
      const dz = proj.vz * subDt;

      const obsT = checkObstacleSegment(world, x0, y0, z0, dx, dy, dz);
      if (obsT !== null) {
        proj.x = x0 + dx * obsT;
        proj.z = z0 + dz * obsT;
        proj.y = Math.max(groundHeight(world.course, proj.x, proj.z), y0 + dy * obsT);
        if (hostTracking) {
          proj._impacted = true;
          proj._graceT = 0.35;
          proj._spookOnTimeout = true;
        } else {
          proj.dead = true;
          world.events.emit('shotMiss', { projectile: proj, x: proj.x, y: proj.y, z: proj.z });
        }
        break;
      }

      proj.x = x0 + dx;
      proj.y = y0 + dy;
      proj.z = z0 + dz;
      proj.vy = nextVy;

      if (proj.x < bounds.minX - 5 || proj.x > bounds.maxX + 5 || proj.z < bounds.minZ - 5 || proj.z > bounds.maxZ + 5) {
        if (hostTracking) {
          proj._impacted = true;
          proj._graceT = 0.25;
          proj._spookOnTimeout = false;
        } else {
          proj.dead = true;
        }
        break;
      }
    }
  }

  for (let i = world.projectiles.length - 1; i >= 0; i--) {
    if (world.projectiles[i].dead) world.projectiles.splice(i, 1);
  }
}

export function spawnVisualProjectile(world, { x, y, z, vx, vy, vz, ownerId, shotId = null }) {
  const proj = createProjectile(world, { x, y, z, vx, vy, vz, ownerId });
  if (shotId != null) proj.shotId = shotId;
  world.projectiles.push(proj);
  return proj;
}

// ------------------------------------------------------------------ Host authoritative action helpers
export function applyHorn(world, x, z, { enforce = false } = {}) {
  const m = world.marshal;
  const hcfg = world.config.marshal.horn;
  if (enforce) {
    if (world.phase !== 'play') return false;
    if (isMarshalStunned(world, m)) return false;
    if (m && m.hornCd > HOST_CD_SLACK) return false;
  }
  const hx = Number.isFinite(x) ? x : (m?.x ?? 0);
  const hz = Number.isFinite(z) ? z : (m?.z ?? 0);
  world.horn = {
    x: hx,
    z: hz,
    at: world.time,
    until: world.time + hcfg.freeze,
    radius: hcfg.radius,
  };
  if (m) {
    m.hornCd = getHornCooldown(world);
    m._hornAnimT = HORN_POSE_SECONDS;
  }
  medhajMod.dismountNear(world, hx, hz, hcfg.dismountRadius);
  if (typeof medhajMod.onHornBerserk === 'function') {
    medhajMod.onHornBerserk(world, hx, hz, hcfg.berserkRootRadius ?? hcfg.dismountRadius);
  }
  world.events.emit('horn', { x: hx, z: hz, radius: hcfg.radius, at: world.horn.at, until: world.horn.until });
  world.events.emit('noise', { kind: 'horn', x: hx, z: hz });
  return true;
}

export function applyFlag(world, x, z, { enforce = false } = {}) {
  const m = world.marshal;
  const fcfg = world.config.marshal.flags;
  if (enforce) {
    if (world.phase !== 'play') return null;
    if (isMarshalStunned(world, m)) return null;
    if (m && (m.inCart !== null || m.flagT > HOST_CD_SLACK)) return null;
  }
  const limit = getFlagLimit(world);
  const fx = Number.isFinite(x) ? x : (m?.x ?? 0);
  const fz = Number.isFinite(z) ? z : (m?.z ?? 0);
  let flag;
  if (world.flags.length < limit) {
    flag = createFlag(world, { x: fx, z: fz });
    flag.plantedAt = world.time;
    world.flags.push(flag);
  } else {
    flag = world.flags[0];
    for (let i = 1; i < world.flags.length; i++) {
      if ((world.flags[i].plantedAt ?? 0) < (flag.plantedAt ?? 0)) {
        flag = world.flags[i];
      }
    }
    flag.x = fx;
    flag.z = fz;
    flag.plantedAt = world.time;
    flag.pingedUntil = -1;
  }
  if (m) {
    m.flagsLeft = Math.max(0, limit - world.flags.length);
    m.flagT = fcfg.replantSeconds;
    m._plantAnimT = PLANT_POSE_SECONDS;
  }
  world.events.emit('flagPlaced', { flag });
  return flag;
}

export function applyShot(world, { shotId = null, x, y, z, vx, vy, vz } = {}, { enforce = true } = {}) {
  const m = world.marshal;
  if (!m || m.shots <= 0) return null;
  if (enforce) {
    if (world.phase !== 'play') return null;
    if (isMarshalStunned(world, m)) return null;
    if (m.inCart !== null) return null;
    if (m.reload > HOST_CD_SLACK) return null;
  }
  const { pending, resolved } = ensurePendingShots(world);
  const hasExplicitId = shotId !== null && shotId !== undefined && shotId !== '';
  if (world.net?.authoritative && !hasExplicitId) {
    return null;
  }
  if (hasExplicitId && (pending.has(shotId) || resolved.has(shotId))) {
    return null;
  }

  const eyeY = groundHeight(world.course, m.x, m.z) + world.config.marshal.eyeHeight;
  const proj = createProjectile(world, {
    x: Number.isFinite(x) ? x : m.x,
    y: Number.isFinite(y) ? y : eyeY,
    z: Number.isFinite(z) ? z : m.z,
    vx: Number.isFinite(vx) ? vx : 0,
    vy: Number.isFinite(vy) ? vy : 0,
    vz: Number.isFinite(vz) ? vz : 0,
    ownerId: m.id,
  });
  const resolvedId = hasExplicitId ? shotId : proj.id;
  proj.shotId = resolvedId;
  world.projectiles.push(proj);
  pending.set(resolvedId, {
    shotId: resolvedId,
    createdAt: world.time,
    expiresAt: world.time + PENDING_SHOT_TTL,
  });
  m.shots = Math.max(0, m.shots - 1);
  m.reload = world.config.marshal.launcher.reload;
  world.events.emit('shot', { projectile: proj });
  return proj;
}

function consumeTrackingProjectile(world, shotId = null) {
  if (shotId !== null && shotId !== undefined) {
    for (let i = 0; i < world.projectiles.length; i++) {
      if (!world.projectiles[i].dead && world.projectiles[i].shotId === shotId) {
        world.projectiles[i].dead = true;
        world.projectiles.splice(i, 1);
        return true;
      }
    }
  }
  for (let i = 0; i < world.projectiles.length; i++) {
    if (!world.projectiles[i].dead) {
      world.projectiles[i].dead = true;
      world.projectiles.splice(i, 1);
      return true;
    }
  }
  return false;
}

export function applyTag(world, targetId, x, z, shotId = null) {
  const m = world.marshal;
  const spookRadius = world.config.clone.spookRadius;
  const useLedger = Boolean(world.net?.authoritative) || (shotId !== null && shotId !== undefined);
  if (useLedger) {
    const { pending, resolved } = ensurePendingShots(world);
    if (shotId === null || shotId === undefined || !pending.has(shotId)) {
      return null; // Reject unknown, missing, expired, or duplicate shotId
    }
    pending.delete(shotId);
    resolved.add(shotId);
    consumeTrackingProjectile(world, shotId);
  } else {
    consumeTrackingProjectile(world, null);
  }

  const idx = world.medhajs.findIndex((e) => e.id === targetId && !e.tagged);
  if (idx === -1) return null;
  const target = world.medhajs[idx];
  const tx = Number.isFinite(x) ? x : target.x;
  const tz = Number.isFinite(z) ? z : target.z;

  if (target.kind === 'real') {
    const hitOutcome =
      typeof medhajMod.onBerserkHit === 'function'
        ? medhajMod.onBerserkHit(world, target, { fromX: m?.x, fromZ: m?.z, hitX: tx, hitZ: tz })
        : 'tag';
    if (hitOutcome === 'armor') {
      if (m) m.shots += 1; // Refund the shot on Berserker armor hit (FIXES_R1 §A.14 / §C)
      return { target, real: true, armor: true };
    }
    target.tagged = true;
    target.taggedAt = world.time;
    target.berserk = false;
    target.exhausted = false;
    target.vx = 0;
    target.vz = 0;
    target.speed = 0;
    target.mounted = false;
    target.airborne = false;
    target.pose = 'tagged';
    target.poseOpts = {};
    if (m) m.shots += 1; // +1 refund per real tagged
    world.events.emit('tag', { target, real: true, x: target.x, z: target.z });
    return { target, real: true };
  }

  target.tagged = true;
  target.taggedAt = world.time;
  world.medhajs.splice(idx, 1);
  world.events.emit('tag', { target, real: false, x: tx, z: tz });
  medhajMod.spook(world, tx, tz, spookRadius);
  return { target, real: false };
}

export function applyMiss(world, x, z, shotId = null) {
  const spookRadius = world.config.clone.spookRadius;
  const useLedger = Boolean(world.net?.authoritative) || (shotId !== null && shotId !== undefined);
  if (useLedger) {
    const { pending, resolved } = ensurePendingShots(world);
    if (shotId === null || shotId === undefined || !pending.has(shotId)) {
      return false;
    }
    pending.delete(shotId);
    resolved.add(shotId);
    consumeTrackingProjectile(world, shotId);
  } else {
    consumeTrackingProjectile(world, null);
  }
  if (Number.isFinite(x) && Number.isFinite(z)) {
    medhajMod.spook(world, x, z, spookRadius);
  }
  return true;
}

export function applyCart(world, cartId, enter, state = null) {
  const m = world.marshal;
  if (!m) return;
  const cart = world.carts.find((c) => c.id === cartId);
  if (!cart) return;

  if (enter) {
    if (world.phase !== 'play' || isMarshalStunned(world, m)) return;
    if (cart.driver !== null && cart.driver !== m.id) return;
    for (const c of world.carts) {
      if (c.driver === m.id) c.driver = null;
    }
    cart.driver = m.id;
    m.inCart = cart;
    world.events.emit('cartEnter', { cart });
  } else {
    if (state) {
      if (Number.isFinite(state.x)) cart.x = state.x;
      if (Number.isFinite(state.z)) cart.z = state.z;
      if (Number.isFinite(state.yaw)) cart.yaw = state.yaw;
      if (Number.isFinite(state.speed)) cart.speed = state.speed;
    }
    if (cart.driver === m.id) cart.driver = null;
    if (m.inCart === cart) m.inCart = null;
    world.events.emit('cartExit', { cart });
  }
}

function updateHorn(world, m, dt, controls) {
  m.hornCd = Math.max(0, m.hornCd - dt);

  if (world.horn && world.time >= world.horn.until) {
    world.horn = null;
  }

  if (controls.horn && !isMarshalStunned(world, m) && m.hornCd <= 0) {
    m.hornCd = getHornCooldown(world);
    m._hornAnimT = HORN_POSE_SECONDS;
    if (world.ownerOnly) {
      world.netHooks?.onAction?.({ a: 'horn', x: m.x, z: m.z });
      return;
    }
    applyHorn(world, m.x, m.z);
  }
}

function updateFlags(world, m, dt, controls) {
  const fcfg = world.config.marshal.flags;
  m.flagT = Math.max(0, m.flagT - dt);

  if (controls.flag && !isMarshalStunned(world, m) && m.flagT <= 0 && m.inCart === null) {
    m.flagT = fcfg.replantSeconds;
    m._plantAnimT = PLANT_POSE_SECONDS;
    if (world.ownerOnly) {
      world.netHooks?.onAction?.({ a: 'flag', x: m.x, z: m.z });
      return;
    }
    applyFlag(world, m.x, m.z);
  }
}

function updatePose(world, m, dt) {
  const cfg = world.config.marshal;
  m._hornAnimT = Math.max(0, (m._hornAnimT ?? 0) - dt);
  m._plantAnimT = Math.max(0, (m._plantAnimT ?? 0) - dt);

  if (isMarshalStunned(world, m)) {
    m.pose = 'stunned';
    m.poseOpts = {};
  } else if (m.inCart !== null) {
    m.pose = 'drive';
    m.poseOpts = {};
  } else if (m._hornAnimT > 0) {
    m.pose = 'horn';
    m.poseOpts = {};
  } else if (m._plantAnimT > 0) {
    m.pose = 'plant';
    m.poseOpts = {};
  } else if (m.zoom || m.aiming) {
    m.pose = 'aim';
    m.poseOpts = {};
  } else if (m.speed > 0.2) {
    if (m.sprinting && m.speed > cfg.walk * 0.9) {
      m.pose = 'run';
      m.poseOpts = { speed: m.speed };
    } else {
      m.pose = 'walk';
      m.poseOpts = { speed: m.speed };
    }
  } else {
    m.pose = 'idle';
    m.poseOpts = {};
  }
}

export function projectilesInFlight(world) {
  if (!world || !world.projectiles) return 0;
  let count = 0;
  for (const p of world.projectiles) {
    if (!p.dead) count++;
  }
  return count;
}

export function update(world, dt, humanControls) {
  if (!world || world.practice || !world.marshal) return;
  if (world.phase === 'ended' || dt <= 0) return;

  if (!world.ownerOnly) {
    ensureFlagSubscriptions(world);
  }

  const m = world.marshal;
  if (!m._flagLimitInit) {
    m._flagLimitInit = true;
    const limit = getFlagLimit(world);
    if (world.flags.length === 0) m.flagsLeft = limit;
  }

  // Remote Marshal: never simulate AI or overwrite remote transform/pose.
  // On the authoritative host, tick cooldowns and expire pendingShots (2.5 s TTL).
  if (m.controller === 'remote') {
    if (!world.ownerOnly) {
      m.reload = Math.max(0, m.reload - dt);
      m.hornCd = Math.max(0, m.hornCd - dt);
      m.flagT = Math.max(0, m.flagT - dt);
      if (world.horn && world.time >= world.horn.until) {
        world.horn = null;
      }
      if (isMarshalStunned(world, m) && m.inCart !== null) {
        applyCart(world, m.inCart.id, false);
      }
      if (world.pendingShots && world.pendingShots.size > 0) {
        const resolved = world._resolvedShots || (world._resolvedShots = new Set());
        for (const [sid, rec] of world.pendingShots) {
          if (world.time >= rec.expiresAt) {
            world.pendingShots.delete(sid);
            resolved.add(sid);
            consumeTrackingProjectile(world, sid);
          }
        }
      }
      updateUnmannedCarts(world, dt);
      stepVisualProjectiles(world, dt, true);
    } else {
      stepVisualProjectiles(world, dt, false);
    }
    return;
  }

  // During teeoff, Marshal faces the clubhouse and cannot move or shoot
  if (world.phase === 'teeoff') {
    m.yaw = world.course.MARSHAL_START.yaw;
    m.pitch = 0;
    m.vx = 0;
    m.vz = 0;
    m.speed = 0;
    m.sprinting = false;
    m.zoom = false;
    m.aiming = false;
    m.pose = 'idle';
    m.poseOpts = {};
    return;
  }

  const controls = m.controller === 'ai' ? (aiMarshalThink(world, dt) || {}) : (humanControls || {});
  const stunned = isMarshalStunned(world, m);

  // Apply yaw/pitch (0.3x look speed while stunned by Berserker tackle)
  if (typeof controls.yaw === 'number' && Number.isFinite(controls.yaw)) {
    m.yaw = stunned
      ? wrapAngle(m.yaw + wrapAngle(controls.yaw - m.yaw) * STUN_LOOK_MUL)
      : wrapAngle(controls.yaw);
  }
  if (typeof controls.pitch === 'number' && Number.isFinite(controls.pitch)) {
    m.pitch = stunned
      ? clamp(m.pitch + (controls.pitch - m.pitch) * STUN_LOOK_MUL, -PITCH_LIMIT, PITCH_LIMIT)
      : clamp(controls.pitch, -PITCH_LIMIT, PITCH_LIMIT);
  }

  if (stunned) {
    if (m.inCart !== null) {
      ejectFromCart(world, m);
    }
    const cfg = world.config.marshal;
    m.vx = 0;
    m.vz = 0;
    m.speed = 0;
    m.sprinting = false;
    m.zoom = false;
    m.aiming = false;
    m.sprintLeft = Math.min(cfg.sprintSeconds, m.sprintLeft + (cfg.sprintSeconds / cfg.sprintRegenSeconds) * dt);
    if (!world.ownerOnly) {
      updateUnmannedCarts(world, dt);
    }
    // Still tick cooldowns and resolve already-flying projectiles while stunned
    updateHorn(world, m, dt, {});
    updateFlags(world, m, dt, {});
    updateLauncher(world, m, dt, {});
    updateProjectiles(world, m, dt);
    updatePose(world, m, dt);
    return;
  }

  // Cart enter/exit before movement
  updateCartToggle(world, m, controls);

  // Zoom / aiming state
  m.zoom = Boolean(controls.zoom) && m.inCart === null;
  m.aiming = m.zoom || (m.controller === 'ai' && (m.brain?.aimProgress ?? 0) > 0.05);

  // Movement (foot or cart) and unmanned cart coasting
  updateMovement(world, m, dt, controls);
  if (!world.ownerOnly) {
    updateUnmannedCarts(world, dt);
  }

  // Air horn & spotter flags
  updateHorn(world, m, dt, controls);
  updateFlags(world, m, dt, controls);

  // Ball launcher firing & projectile sub-stepped resolution
  updateLauncher(world, m, dt, controls);
  updateProjectiles(world, m, dt);

  // Pose for 3rd-person Marshal rig
  updatePose(world, m, dt);
}

export default {
  update,
  projectilesInFlight,
  stepVisualProjectiles,
  spawnVisualProjectile,
  hasLineOfSight,
  targetEyeHeight,
  isMarshalStunned,
  getHornCooldown,
  getFlagLimit,
  applyHorn,
  applyFlag,
  applyShot,
  applyTag,
  applyMiss,
  applyCart,
};
