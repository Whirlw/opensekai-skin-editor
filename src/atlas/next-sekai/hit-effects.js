// The dynamic stage's hit effects as the live plays them: the engine's particle effects read back into notes (lane,
// width, kind, colour, direction) and holds, each with the projective map of the screen that carries an effect laid
// out for the default stage to where the stage put the hit. The live's own hit effects are then drawn for them, as in
// the original live. Ported from opensekai-atlas OpenSekai.Core/NextSekai SonolusParticleStyle.cs (effect kinds),
// SonolusHitGeometry.cs and OpenSekai.NextSekai/NextSekaiHitEffects.cs.
//
// API (global AtlasSonolusHitEffects):
//   kindOf(name)                      -> KIND value (SonolusParticleKind), plainLane(name)
//   geometry: STAGE_SCALE(aspect), reference(kind, lane, width, scale, out) -> bool, laneOf(kind, quad, scale),
//             map(from, to, out9), multiply(a, b, out9) (b first), identity(out9), apply(h, x, y) -> [x, y],
//             laneLineQuad(left, right, y0, y1, scale, out), linearShearLane(quad)
//   createTracker(engine, aspect) -> tracker
//     tracker.beginFrame(runtime, time)  time in engine seconds
//     tracker.spawn(id, quad, loop) -> handle; move(handle, quad); destroy(handle)
//     tracker.endFrame()                 reads the frame's spawns into hits
//     tracker.hits    [{ time, entity, lane, width, critical, kind, category, style, direction, flat, standing, lane Map }]
//                     lane/width in native lanes (0 to 12 from the stage's left edge); maps over engine screen units
//     tracker.holds   [{ handle, time, critical, style, halfWidth, quad, path }]  path: [[time, centre lane], ...]
//     tracker.holdView(hold) -> { center (native lanes, 0 to 12), width, standing } | null
//     tracker.prune(time, keep)          forgets hits older than keep seconds
const AtlasSonolusHitEffects = (() => {
  const KIND = Object.freeze({
    None: 0, Lane: 1, Circular: 2, Linear: 3, Directional: 4, Tick: 5, Slot: 6, Trail: 7, HoldCircular: 8, HoldLinear: 9
  });

  // SonolusParticleStyle.KindOf
  function kindOf(name) {
    if (!name) return KIND.None;
    const upper = name.toUpperCase();
    if (upper.includes('LANE LINEAR') || upper === '#LANE_LINEAR') return KIND.Lane;
    if (upper.includes('TRAIL LINEAR')) return KIND.Trail;
    if (upper.includes('SLOT LINEAR')) return KIND.Slot;
    if (upper.includes('DIRECTIONAL') || upper.includes('LINEAR_ALTERNATIVE')) return KIND.Directional;
    if (upper.includes('CONNECTOR CIRCULAR') || upper.includes('CIRCULAR_HOLD')) return KIND.HoldCircular;
    if (upper.includes('CONNECTOR LINEAR') || upper.includes('LINEAR_HOLD')) return KIND.HoldLinear;
    if (upper.includes('TICK NOTE') || upper.includes('CIRCULAR_ALTERNATIVE')) return KIND.Tick;
    if (upper.includes('TRACE') && upper.includes('CIRCULAR')) return KIND.Tick;
    if (upper.includes('CIRCULAR')) return KIND.Circular;
    if (upper.includes('LINEAR')) return KIND.Linear;
    return KIND.None;
  }
  const plainLane = name => name === '#LANE_LINEAR';

  // ---- SonolusHitGeometry ----
  const LANE_WIDTH = 0.2331952, JUDGE_Y = -0.582443;
  const CIRCULAR_HALF_WIDTH = 1.75, CIRCULAR_HALF_DEPTH = 1.05, CIRCULAR_NEAR = 1.14618, CIRCULAR_FAR = 0.853823;
  const LINEAR_HEIGHT = 2.0, LINEAR_TOP = 1.125, TICK_HALF = 4.0;
  const LANE_BOTTOM_Y = -1.224879, LANE_TOP_Y = 0.940852, LANE_NEAR = 1.383532, LANE_FAR = 0.090606;
  const VANISH_Y = 1.092607;

  const STAGE_SCALE = aspect => Math.min(1, aspect / (16 / 9));
  function set(q, x1, y1, x2, y2, x3, y3, x4, y4) {
    q[0] = x1; q[1] = y1; q[2] = x2; q[3] = y2; q[4] = x3; q[5] = y3; q[6] = x4; q[7] = y4;
  }
  function laneLight(lane, width, scale, topY, farFactor, q) {
    const unit = LANE_WIDTH * scale, near = LANE_NEAR * unit, far = farFactor * unit, half = width * 0.5;
    const bottom = LANE_BOTTOM_Y * scale, top = topY * scale;
    set(q, (lane - half) * near, bottom, (lane - half) * far, top, (lane + half) * far, top, (lane + half) * near, bottom);
  }
  function reference(kind, lane, width, scale, q) {
    const unit = LANE_WIDTH * scale, line = JUDGE_Y * scale;
    switch (kind) {
      case KIND.Circular: {
        const near = lane * CIRCULAR_NEAR * unit, far = lane * CIRCULAR_FAR * unit;
        const half = CIRCULAR_HALF_WIDTH * unit, depth = CIRCULAR_HALF_DEPTH * unit;
        set(q, near - half, line - depth, far - half, line + depth, far + half, line + depth, near + half, line - depth);
        return true;
      }
      case KIND.Linear:
      case KIND.HoldLinear: {
        const bottom = lane * unit, top = lane * LINEAR_TOP * unit, high = line + LINEAR_HEIGHT * unit;
        set(q, bottom - unit, line, top - unit, high, top + unit, high, bottom + unit, line);
        return true;
      }
      case KIND.Tick: {
        const x = lane * unit, half = TICK_HALF * unit;
        set(q, x - half, line - half, x - half, line + half, x + half, line + half, x + half, line - half);
        return true;
      }
      case KIND.Lane:
        laneLight(lane, width, scale, LANE_TOP_Y, LANE_FAR, q);
        return true;
      default:
        return false;
    }
  }
  function laneOf(kind, q, scale) {
    const unit = LANE_WIDTH * scale;
    switch (kind) {
      case KIND.Circular:
      case KIND.Tick:
        return (q[0] + q[2] + q[4] + q[6]) * 0.25 / unit;
      case KIND.Linear:
      case KIND.HoldLinear:
        return (q[0] + q[6]) * 0.5 / unit;
      case KIND.Lane:
        return (q[0] + q[6]) * 0.5 / (LANE_NEAR * unit);
      default:
        return NaN;
    }
  }
  function identity(h) {
    h.fill(0);
    h[0] = h[4] = h[8] = 1;
    return h;
  }
  // Heckbert's map from the unit square to the quad's corners; false when the quad has no area.
  function squareToQuad(q, m) {
    const [x0, y0, x1, y1, x2, y2, x3, y3] = q;
    const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
    const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
    const den = dx1 * dy2 - dx2 * dy1;
    let g = 0, k = 0;
    if (Math.abs(den) > 1e-12 && (Math.abs(sx) > 1e-12 || Math.abs(sy) > 1e-12)) {
      g = (sx * dy2 - dx2 * sy) / den;
      k = (dx1 * sy - sx * dy1) / den;
    }
    m[0] = x1 - x0 + g * x1; m[1] = x3 - x0 + k * x3; m[2] = x0;
    m[3] = y1 - y0 + g * y1; m[4] = y3 - y0 + k * y3; m[5] = y0;
    m[6] = g; m[7] = k; m[8] = 1;
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    return Math.abs(det) > 1e-12;
  }
  function adjugate(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    m[0] = e * i - f * h; m[1] = c * h - b * i; m[2] = b * f - c * e;
    m[3] = f * g - d * i; m[4] = a * i - c * g; m[5] = c * d - a * f;
    m[6] = d * h - e * g; m[7] = b * g - a * h; m[8] = a * e - b * d;
  }
  function map(from, to, h) {
    const a = new Float64Array(9), b = new Float64Array(9);
    if (!squareToQuad(from, a)) return identity(h);
    adjugate(a);
    squareToQuad(to, b);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) h[r * 3 + c] = b[r * 3] * a[c] + b[r * 3 + 1] * a[3 + c] + b[r * 3 + 2] * a[6 + c];
    const w = Math.abs(h[8]);
    if (w >= 1e-12) for (let i = 0; i < 9; i++) h[i] /= w;
    const cx = (from[0] + from[2] + from[4] + from[6]) * 0.25, cy = (from[1] + from[3] + from[5] + from[7]) * 0.25;
    if (h[6] * cx + h[7] * cy + h[8] < 0) for (let i = 0; i < 9; i++) h[i] = -h[i];
    return h;
  }
  function multiply(a, b, out) {
    const p = new Float64Array(9);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) p[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    const w = Math.abs(p[8]);
    for (let i = 0; i < 9; i++) out[i] = w < 1e-12 ? p[i] : p[i] / w;
    return out;
  }
  function apply(h, x, y) {
    const w = h[6] * x + h[7] * y + h[8];
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  }
  function laneLineQuad(left, right, y0, y1, scale, q) {
    const unit = LANE_WIDTH * scale, line = JUDGE_Y * scale, vanish = VANISH_Y * scale;
    const near = (vanish - y0) / (vanish - line), far = (vanish - y1) / (vanish - line);
    set(q, left * unit * near, y0, left * unit * far, y1, right * unit * far, y1, right * unit * near, y0);
    return q;
  }
  function linearShearLane(q) {
    const bx = q[6] - q[0], by = q[7] - q[1], ux = q[2] - q[0], uy = q[3] - q[1];
    const cross = bx * uy - by * ux;
    if (!(Math.abs(cross) > 1e-12)) return NaN;
    const lane = (bx * ux + by * uy) / cross * (LINEAR_HEIGHT / (LINEAR_TOP - 1));
    return Number.isFinite(lane) ? lane : NaN;
  }
  function intersect(ax, ay, bx, by, px, py, dx, dy) {
    const ex = bx - ax, ey = by - ay, cross = ex * dy - ey * dx;
    if (!(Math.abs(cross) > 1e-12)) return null;
    const t = ((px - ax) * dy - (py - ay) * dx) / cross;
    const x = ax + t * ex, y = ay + t * ey;
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y, t] : null;
  }
  function clipLaneQuadToJudgeLine(lane, p0x, p0y, p1x, p1y, out) {
    const dx = p1x - p0x, dy = p1y - p0y;
    if (!(dx * dx + dy * dy > 1e-18)) return false;
    const l = intersect(lane[0], lane[1], lane[2], lane[3], p0x, p0y, dx, dy);
    const r = l && intersect(lane[6], lane[7], lane[4], lane[5], p0x, p0y, dx, dy);
    if (!r || l[2] < -0.5 || l[2] > 0.95 || r[2] < -0.5 || r[2] > 0.95) return false;
    set(out, l[0], l[1], lane[2], lane[3], lane[4], lane[5], r[0], r[1]);
    return true;
  }

  // ---- NextSekaiHitEffects ----
  const ROLE = Object.freeze({ Ignored: 0, Hit: 1, Standing: 2, NoteLane: 3, Trace: 4, Tick: 5, EmptyLane: 6,
    HoldLoop: 7, HoldGlow: 8 });
  const NATIVE_LANE_OFFSET = 5.5, LAST_NATIVE_LANE = 11, DEFAULT_HALF_WIDTH = 1.5, LANE_STEPS = 1000;
  const STYLES = { Neutral: 1, Red: 2, Green: 3, Blue: 4, Yellow: 5, Purple: 6, Cyan: 7, Black: 8 };
  // The editor's note kinds for the live's categories (NoteCategory): what the live scene's hit() plays.
  const CATEGORY = Object.freeze({ Normal: 'tap', Long: 'long', Flick: 'flick', Friction: 'trace', Connection: 'tick' });

  function roleOf(kind, name) {
    switch (kind) {
      case KIND.Circular: return ROLE.Hit;
      case KIND.Linear: return ROLE.Standing;
      case KIND.Tick: return name.includes('Trace') ? ROLE.Trace : ROLE.Tick;
      case KIND.Lane: return plainLane(name) ? ROLE.EmptyLane : ROLE.NoteLane;
      case KIND.HoldLinear: return ROLE.HoldLoop;
      case KIND.HoldCircular: return ROLE.HoldGlow;
      default: return ROLE.Ignored;
    }
  }
  function styleOf(name) {
    const cut = name.lastIndexOf(' ');
    return STYLES[cut >= 0 ? name.slice(cut + 1) : name] || 0;
  }
  function categoryOfArchetype(name) {
    const trace = name.includes('Trace'), flick = name.includes('Flick');
    if (flick) return CATEGORY.Flick;
    if (trace) return CATEGORY.Friction;
    if (name.includes('TickNote')) return CATEGORY.Connection;
    if (name.includes('Head') || name.includes('Tail') || name.includes('Release')) return CATEGORY.Long;
    if (name.includes('TapNote')) return CATEGORY.Normal;
    return null;
  }

  function createTracker(engine, aspect) {
    const scale = STAGE_SCALE(aspect);
    const names = engine.particleEffectNames;
    const effects = names.map(raw => {
      const name = raw || '';
      const kind = kindOf(name);
      return {
        role: roleOf(kind, name),
        critical: name.includes('Critical'),
        style: styleOf(name),
        category: name.includes('Flick') ? CATEGORY.Flick : name.includes('Slide') ? CATEGORY.Long
          : name.includes('Trace') ? CATEGORY.Friction : CATEGORY.Normal
      };
    });
    const archetypes = engine.archetypes.map(a => {
      const name = a?.name || '';
      return {
        skipped: name.includes('Damage'),
        category: categoryOfArchetype(name),
        head: name.includes('Head'),
        critical: name.startsWith('Critical') || name.startsWith('FakeCritical'),
        size: a ? a.importIndex('size') : -1,
        direction: a ? a.importIndex('direction') : -1,
        style: a ? a.importIndex('style') : -1
      };
    });
    let runtime = null, now = 0, nextHandle = 1;
    let pending = [];
    const hits = [], holds = [];

    function mapFrom(kind, lane, quad) {
      const ref = new Float64Array(8), h = new Float64Array(9);
      return reference(kind, lane, 0, scale, ref) ? map(ref, quad, h) : identity(h);
    }
    const find = (entity, role) => pending.find(p => p.entity === entity && effects[p.id].role === role);
    function halfWidthOf(entity, archetype) {
      const index = archetypes[archetype].size;
      if (index < 0) return DEFAULT_HALF_WIDTH;
      const size = runtime.entityData(entity, index);
      return size > 0 && size <= 6 ? size : DEFAULT_HALF_WIDTH;
    }
    function laneMapOf(entity, laneStart, laneEnd, circular, linear, fallback) {
      const noteLane = find(entity, ROLE.NoteLane);
      if (!noteLane) return fallback;
      const first = Math.max(0, Math.ceil(laneStart - 0.999999)), last = Math.min(LAST_NATIVE_LANE, Math.floor(laneEnd + 0.999999));
      if (first > last) return fallback;
      const refLeft = first - 0.5 - NATIVE_LANE_OFFSET, refRight = last + 0.5 - NATIVE_LANE_OFFSET;
      const [p0x, p0y, p1x, p1y] = linear ? [linear[0], linear[1], linear[6], linear[7]]
        : [(circular[0] + circular[2]) / 2, (circular[1] + circular[3]) / 2, (circular[4] + circular[6]) / 2, (circular[5] + circular[7]) / 2];
      const ref = new Float64Array(8), clipped = new Float64Array(8), h = new Float64Array(9);
      if (clipLaneQuadToJudgeLine(noteLane.quad, p0x, p0y, p1x, p1y, clipped)) {
        laneLineQuad(refLeft, refRight, JUDGE_Y * scale, LANE_TOP_Y * scale, scale, ref);
        return map(ref, clipped, h);
      }
      reference(KIND.Lane, (refLeft + refRight) / 2, refRight - refLeft, scale, ref);
      return map(ref, noteLane.quad, h);
    }
    function takeHoldWidth(quad, half) {
      const cx = (quad[0] + quad[2] + quad[4] + quad[6]) / 4, cy = (quad[1] + quad[3] + quad[5] + quad[7]) / 4;
      let nearest = null, distance = Infinity;
      for (const hold of holds) {
        if (hold.sized) continue;
        const dx = (hold.quad[0] + hold.quad[6]) / 2 - cx, dy = (hold.quad[1] + hold.quad[7]) / 2 - cy;
        if (dx * dx + dy * dy < distance) {
          distance = dx * dx + dy * dy;
          nearest = hold;
        }
      }
      if (nearest) {
        nearest.halfWidth = half;
        nearest.sized = true;
      }
    }
    function note(p, category, laneStart, laneEnd, flat, standing, laneMap) {
      const archetype = archetypes[runtime.archetypeOf(p.entity)], effect = effects[p.id];
      let direction = 0;
      if (archetype.direction >= 0) {
        const value = Math.trunc(runtime.entityData(p.entity, archetype.direction));
        if (value > 0 && value <= 5) direction = value;
      }
      let style = effect.style;
      if (archetype.style >= 0) {
        const value = runtime.entityData(p.entity, archetype.style);
        if (value >= 0 && value <= 8 && value % 1 === 0) style = value;
      }
      // laneStart..laneEnd number the first and last lanes' centres, lane k's at k (NextSekaiHitEffects); the
      // scene's lanes are edges from the stage's left, lane k from k to k + 1.
      hits.push({ time: now, entity: p.entity, lane: laneStart, width: laneEnd - laneStart + 1,
        critical: archetype.critical || effect.critical, kind: category, category: category === CATEGORY.Connection ? 2 : 0,
        style, direction, flat, standing, laneMap });
    }
    function playHit(p) {
      const archetypeId = runtime.archetypeOf(p.entity), archetype = archetypes[archetypeId];
      if (archetype.skipped) return;
      const linear = find(p.entity, ROLE.Standing)?.quad;
      let lane = linear ? linearShearLane(linear) : NaN;
      if (!Number.isFinite(lane)) lane = laneOf(KIND.Circular, p.quad, scale);
      if (!Number.isFinite(lane)) return;
      lane = Math.min(6, Math.max(-6, lane));
      const half = halfWidthOf(p.entity, archetypeId);
      const flat = mapFrom(KIND.Circular, lane, p.quad);
      const standing = linear ? mapFrom(KIND.Linear, lane, linear) : flat;
      const center = Math.round((lane + NATIVE_LANE_OFFSET) * LANE_STEPS) / LANE_STEPS;
      const laneStart = center - half + 0.5, laneEnd = center + half - 0.5;
      const laneMap = laneMapOf(p.entity, laneStart, laneEnd, p.quad, linear, flat);
      let category = archetype.category ?? effects[p.id].category;
      if (category === CATEGORY.Connection) category = CATEGORY.Normal;
      note(p, category, laneStart, laneEnd, flat, standing, laneMap);
      if (archetype.head) takeHoldWidth(p.quad, half);
    }
    function playTickOrTrace(p, trace) {
      const archetypeId = runtime.archetypeOf(p.entity);
      if (archetypes[archetypeId].skipped) return;
      let lane = laneOf(KIND.Tick, p.quad, scale);
      if (!Number.isFinite(lane)) return;
      lane = Math.min(6, Math.max(-6, lane));
      const m = mapFrom(KIND.Tick, lane, p.quad);
      const center = Math.round((lane + NATIVE_LANE_OFFSET) * LANE_STEPS) / LANE_STEPS;
      if (trace) {
        const half = halfWidthOf(p.entity, archetypeId);
        note(p, CATEGORY.Friction, center - half + 0.5, center + half - 0.5, m, m, m);
        if (archetypes[archetypeId].head) takeHoldWidth(p.quad, half);
      } else {
        note(p, CATEGORY.Connection, center, center, m, m, m);
      }
    }
    function holdLane(hold) {
      let lane = linearShearLane(hold.quad);
      if (!Number.isFinite(lane)) lane = laneOf(KIND.HoldLinear, hold.quad, scale);
      return Number.isFinite(lane) ? Math.min(6, Math.max(-6, lane)) : NaN;
    }

    return {
      hits,
      holds,
      beginFrame(r, time) {
        runtime = r;
        now = time;
        pending = [];
      },
      spawn(id, quad, loop) {
        const handle = nextHandle++;
        const effect = effects[id];
        if (!effect) return handle;
        if (effect.role === ROLE.HoldLoop && loop) {
          holds.push({ handle, time: now, critical: effect.critical, style: effect.style, sized: false,
            halfWidth: DEFAULT_HALF_WIDTH, quad: Float64Array.from(quad), path: [] });
          return handle;
        }
        if (effect.role === ROLE.Ignored || effect.role === ROLE.HoldGlow || effect.role === ROLE.HoldLoop) return handle;
        const entity = runtime ? runtime.currentEntity : -1;
        if (entity >= 0) pending.push({ entity, id, quad: Float64Array.from(quad) });
        return handle;
      },
      move(handle, quad) {
        const hold = holds.find(h => h.handle === handle);
        if (hold) hold.quad.set(quad);
      },
      destroy(handle) {
        const i = holds.findIndex(h => h.handle === handle);
        if (i >= 0) holds.splice(i, 1);
      },
      endFrame() {
        for (const p of pending) {
          switch (effects[p.id].role) {
            case ROLE.Hit: playHit(p); break;
            case ROLE.Trace: if (!find(p.entity, ROLE.Hit)) playTickOrTrace(p, true); break;
            case ROLE.Tick: playTickOrTrace(p, false); break;
          }
        }
        pending = [];
        for (const hold of holds) {
          const lane = holdLane(hold);
          if (!Number.isFinite(lane)) continue;
          const path = hold.path;
          if (path.length && path.at(-1)[0] === now) path.at(-1)[1] = lane + 6;
          else path.push([now, lane + 6]);
          // World-space sparks live about a second: older places are not needed.
          while (path.length > 2 && now - path[1][0] > 2) path.shift();
        }
      },
      holdView(hold) {
        const lane = holdLane(hold);
        if (!Number.isFinite(lane)) return null;
        return { center: lane + 6, width: hold.halfWidth * 2, standing: mapFrom(KIND.HoldLinear, lane, hold.quad) };
      },
      prune(time, keep) {
        let drop = 0;
        while (drop < hits.length && time - hits[drop].time > keep) drop++;
        if (drop) hits.splice(0, drop);
      }
    };
  }

  return {
    KIND,
    kindOf,
    plainLane,
    createTracker,
    geometry: { STAGE_SCALE, LANE_WIDTH, JUDGE_Y, reference, laneOf, map, multiply, identity, apply, laneLineQuad, linearShearLane }
  };
})();
if (typeof module !== 'undefined') module.exports = AtlasSonolusHitEffects;
