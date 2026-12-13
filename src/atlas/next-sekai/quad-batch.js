// A frame's Next SEKAI draw calls turned into textured quads of the skin atlas, ready for a WebGL renderer. Ported
// from opensekai-atlas OpenSekai.Core/NextSekai SonolusQuadBatch.cs (and the upload loop of NextSekaiQuadMesh.cs).
// Note bodies arrive as three slices and are cut again at the skin's end width; stage pieces (Floor) are cut into 32
// strips whose texture rows follow the stage depth; the judgement line (Bar) is 3-sliced; a held hold ribbon is folded
// into the normal piece before it. Sort() orders by z (stable), seating stage < cover < ribbons < notes per depth.
//
// API (global AtlasSonolusQuadBatch):
//   new SonolusQuadBatch(spriteNames, { ribbonOpacity = 1, defaultStage = false, hideSlotEffects = false })
//     defaultStage: the level has no Stage entity (AtlasSonolusLevel level.hasStages === false)
//   batch.clear()                               start a frame
//   batch.setStageDepths(runtime) / setStageDepths(top, bottom)   level memory 15/16 (stage_lane_t / stage_lane_b);
//                                               call after clear() and before the step, as NextSekaiQuadRenderer does
//   batch.hasSprite(id), batch.draw(spriteId, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha)   the host's draw side
//   batch.flush()                               store held body slices (sort() does it)
//   batch.sort()                                flush + fill batch.order
//   batch.count                                 quads this frame
//   Per-quad arrays (index q; grow, so re-read them after a frame):
//     corners   Float32Array  q*8: bl, tl, tr, br (x, y) in Sonolus screen units (y up, x spans -aspect..aspect)
//     textureRects Float32Array q*4: left, bottom, right, top in 0..1 UV from the atlas image's bottom-left
//     colors    Uint8Array    q*4: RGBA bytes (straight alpha; alpha includes the draw's alpha)
//     depths    Float64Array  z;  layers Uint8Array (AtlasSonolusSkinMap.LAYER);  kinds Uint8Array (KIND of the sprite)
//     flat      Uint8Array    1: draw the texture without perspective weights (note bodies)
//     recolor   Uint8Array    1: the shader recolours by luminance from the RGB (else multiplies)
//     sprites   Int32Array    engine sprite id
//     order     Int32Array    drawing order after sort() (first count entries)
//   batch.writeVertices(positions, uvq, colors) -> count   fills interleave-free vertex arrays in drawing order like
//     NextSekaiQuadMesh.Upload: positions Float32Array(count*4*2), uvq Float32Array(count*4*4) = (u*q, v*q, q, recolor),
//     colors Uint8Array(count*4*4); vertices per quad bl, tl, tr, br; triangles (0,1,2) (0,2,3)
//   SonolusQuadBatch.weights(x0, y0, x1, y1, x2, y2, x3, y3, out) -> out[0..3] = q0..q3 (perspective weights)
//   asHost(batch, base?) -> runtime host whose hasSprite/draw go to the batch and the rest to base (or a NullHost)
//   STAGE_STRIPS, DEFAULT_STAGE_TOP, DEFAULT_STAGE_BOTTOM, STAGE_TOP_FIELD, STAGE_BOTTOM_FIELD
const AtlasSonolusQuadBatch = (() => {
  const L = typeof AtlasNextSekaiLayout !== 'undefined' ? AtlasNextSekaiLayout : require('../next-sekai-layout.js');
  const S = typeof AtlasSonolusSkinMap !== 'undefined' ? AtlasSonolusSkinMap : require('./skin-map.js');
  const M = typeof AtlasSonolusMath !== 'undefined' ? AtlasSonolusMath : require('./math.js');
  const f = Math.fround;
  const G = S.geometry;
  const KIND = S.KIND;
  const LAYER = S.LAYER;

  const INITIAL_QUADS = 2048;
  const TEXEL_WIDTH = f(1 / L.WIDTH);
  const TEXEL_HEIGHT = f(1 / L.HEIGHT);
  const STAGE_STRIPS = 32;
  const DEFAULT_STAGE_TOP = 47.0 / 850.0;
  const DEFAULT_STAGE_BOTTOM = 1176.0 / 850.0 + 3.0;
  const RIBBON_BAND_ROWS = 4;
  const STAGE_TOP_FIELD = 15;
  const STAGE_BOTTOM_FIELD = 16;
  const LEVEL_MEMORY = 2000;
  const STAGE_DEPTH = f(L.STAGE_DEPTH);

  const toByte = value => M.roundEven(f(f(Math.max(0, Math.min(1, value))) * 255)) & 255;

  class SonolusQuadBatch {
    constructor(spriteNames, options = {}) {
      const ribbonOpacity = options.ribbonOpacity === undefined ? 1 : f(options.ribbonOpacity);
      const defaultStage = !!options.defaultStage;
      const hideSlotEffects = !!options.hideSlotEffects;
      const n = spriteNames.length;
      this._styles = new Array(n);
      this._spriteColors = new Uint8Array(n * 4);
      this._spriteLayers = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const name = spriteNames[i];
        const style = hideSlotEffects && S.isSlotEffect(name)
          ? S.HIDDEN
          : S.styleFor(defaultStage ? S.onDefaultStage(name) : name);
        this._styles[i] = style;
        this._spriteLayers[i] = S.layerOf(name);
        this._spriteColors[i * 4] = toByte(style.r);
        this._spriteColors[i * 4 + 1] = toByte(style.g);
        this._spriteColors[i * 4 + 2] = toByte(style.b);
        const ribbon = style.region === L.piece.HoldLine;
        this._spriteColors[i * 4 + 3] = toByte(ribbon ? f(style.a * ribbonOpacity) : style.a);
      }

      this._pendingCorners = new Float64Array(16);
      this._pendingSprites = new Int32Array(2);
      this._pendingDepths = new Float64Array(2);
      this._pendingAlphas = new Float64Array(2);
      this._pending = 0;
      this._quad = new Float64Array(8);
      this._placed = new Float64Array(8);
      this._slices = new Float64Array(24);
      this._strip = new Float64Array(8);
      this._slice = { x0: 0, x1: 0, u0: 0, u1: 0 };
      this._stageTop = DEFAULT_STAGE_TOP;
      this._stageBottom = DEFAULT_STAGE_BOTTOM;
      this._lastSprite = -1;
      this._lastAlpha = 0;
      this.count = 0;
      this._allocate(INITIAL_QUADS);
    }

    _allocate(size) {
      const old = this.corners ? this : null;
      const take = (name, Type, per) => {
        const next = new Type(size * per);
        if (old) next.set(old[name]);
        this[name] = next;
      };
      take('corners', Float32Array, 8);
      take('textureRects', Float32Array, 4);
      take('colors', Uint8Array, 4);
      take('depths', Float64Array, 1);
      take('layers', Uint8Array, 1);
      take('kinds', Uint8Array, 1);
      take('flat', Uint8Array, 1);
      take('recolor', Uint8Array, 1);
      take('sprites', Int32Array, 1);
      this.order = new Int32Array(size);
      this._merge = new Int32Array(size);
    }

    get capacity() {
      return this.depths.length;
    }

    styleOf(spriteId) {
      return this._styles[spriteId];
    }

    hasSprite(spriteId) {
      return spriteId >= 0 && spriteId < this._styles.length && this._styles[spriteId].isDrawn;
    }

    setStageDepths(top, bottom) {
      if (typeof top === 'object' && top !== null) {
        const runtime = top;
        top = runtime.readGlobal(LEVEL_MEMORY, STAGE_TOP_FIELD);
        bottom = runtime.readGlobal(LEVEL_MEMORY, STAGE_BOTTOM_FIELD);
      }
      if (Number.isNaN(top) || Number.isNaN(bottom) || Math.abs(bottom - top) < 1e-6) return;
      this._stageTop = top;
      this._stageBottom = bottom;
    }

    get stageTop() {
      return this._stageTop;
    }

    get stageBottom() {
      return this._stageBottom;
    }

    clear() {
      this.count = 0;
      this._lastSprite = -1;
      this._pending = 0;
    }

    flush() {
      for (let slot = 0; slot < this._pending; slot++) {
        this._addBodySlice(this._pendingSprites[slot], this._pendingCorners, slot * 8, this._pendingDepths[slot],
          this._pendingAlphas[slot], slot, 1);
      }
      this._pending = 0;
    }

    sort() {
      this.flush();
      const count = this.count;
      const depths = this.depths;
      let from = this.order;
      let to = this._merge;
      for (let i = 0; i < count; i++) from[i] = i;
      for (let width = 1; width < count; width *= 2) {
        for (let start = 0; start < count; start += 2 * width) {
          const middle = Math.min(start + width, count);
          const end = Math.min(start + 2 * width, count);
          let x = start;
          let y = middle;
          let k = start;
          while (x < middle && y < end) to[k++] = depths[from[y]] < depths[from[x]] ? from[y++] : from[x++];
          while (x < middle) to[k++] = from[x++];
          while (y < end) to[k++] = from[y++];
        }
        const swap = from;
        from = to;
        to = swap;
      }
      this._seat(from, to, count);
      this.order = to;
      this._merge = from;
    }

    _seat(from, to, count) {
      const depths = this.depths;
      const layers = this.layers;
      let start = 0;
      while (start < count) {
        const z = depths[from[start]];
        let end = start + 1;
        while (end < count && depths[from[end]] === z) end++;
        let w = start;
        let firstNote = end;
        for (let k = start; k < end; k++) {
          const layer = layers[from[k]];
          if (layer === LAYER.Stage) to[w++] = from[k];
          else if (layer === LAYER.Note && firstNote === end) firstNote = k;
        }
        for (let k = start; k < end; k++) if (layers[from[k]] === LAYER.Cover) to[w++] = from[k];
        for (let k = start; k < firstNote; k++) {
          const layer = layers[from[k]];
          if (layer !== LAYER.Stage && layer !== LAYER.Cover) to[w++] = from[k];
        }
        for (let k = firstNote; k < end; k++) if (layers[from[k]] === LAYER.Ribbon) to[w++] = from[k];
        for (let k = firstNote; k < end; k++) {
          const layer = layers[from[k]];
          if (layer !== LAYER.Ribbon && layer !== LAYER.Stage && layer !== LAYER.Cover) to[w++] = from[k];
        }
        start = end;
      }
    }

    draw(spriteId, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha) {
      if (!this.hasSprite(spriteId) || alpha <= 0) return;
      const quad = this._quad;
      quad[0] = x1;
      quad[1] = y1;
      quad[2] = x2;
      quad[3] = y2;
      quad[4] = x3;
      quad[5] = y3;
      quad[6] = x4;
      quad[7] = y4;
      const a = Math.min(alpha, 1.0);
      const style = this._styles[spriteId];
      switch (style.kind) {
        case KIND.BodyLeft:
          this.flush();
          this._hold(0, spriteId, z, a);
          return;
        case KIND.BodyMiddle:
          if (this._pending === 1 && this._matches(0, spriteId, z)) {
            this._hold(1, spriteId, z, a);
            return;
          }
          this.flush();
          this._addBodySlice(spriteId, quad, 0, z, a, 1, 1);
          return;
        case KIND.BodyRight:
          if (this._pending === 2 && this._matches(0, spriteId, z) && this._matches(1, spriteId, z)) {
            this._addBody(spriteId, quad, z, a);
            return;
          }
          this.flush();
          this._addBodySlice(spriteId, quad, 0, z, a, 2, 1);
          return;
        case KIND.Floor:
          this.flush();
          this._addFloor(spriteId, quad, z, a);
          return;
        case KIND.Bar:
          this.flush();
          this._addBar(spriteId, quad, z, a);
          return;
        case KIND.Hidden:
          return;
        default:
          this.flush();
          G.place(quad, style, this._placed);
          if (this._pulseLastRibbon(spriteId, z, a)) return;
          this._add(this._placed, spriteId, style.x0, style.y0, style.x1, style.y1, a, z, false);
      }
    }

    _hold(slot, spriteId, z, alpha) {
      this._pendingCorners.set(this._quad, slot * 8);
      this._pendingSprites[slot] = spriteId;
      this._pendingDepths[slot] = z;
      this._pendingAlphas[slot] = alpha;
      this._pending = slot + 1;
    }

    _matches(slot, spriteId, z) {
      if (this._pendingDepths[slot] !== z) return false;
      const pendingSprite = this._pendingSprites[slot];
      const x = this._styles[pendingSprite];
      const y = this._styles[spriteId];
      const colors = this._spriteColors;
      return x.region === y.region && x.recolor === y.recolor &&
        colors[pendingSprite * 4] === colors[spriteId * 4] &&
        colors[pendingSprite * 4 + 1] === colors[spriteId * 4 + 1] &&
        colors[pendingSprite * 4 + 2] === colors[spriteId * 4 + 2];
    }

    _addBody(rightSprite, right, z, alpha) {
      const style = this._styles[rightSprite];
      const endShare = G.reslice(this._pendingCorners, right, style.slim, this._slices, 0);
      this._pending = 0;
      for (let part = 0; part < 3; part++) {
        if (part === 1 && endShare < 1) continue;
        this._addBodySlice(rightSprite, this._slices, part * 8, z, alpha, part, endShare);
      }
    }

    _addFloor(spriteId, quad, z, alpha) {
      const style = this._styles[spriteId];
      const strip = this._strip;
      for (let k = 0; k < STAGE_STRIPS; k++) {
        const from = k / STAGE_STRIPS;
        const to = (k + 1) / STAGE_STRIPS;
        edge(quad, 0, 2, from, strip, 0);
        edge(quad, 0, 2, to, strip, 2);
        edge(quad, 6, 4, to, strip, 4);
        edge(quad, 6, 4, from, strip, 6);
        G.place(strip, style, this._placed);
        const bottom = stageRow(style, this._stageBottom + (this._stageTop - this._stageBottom) * from);
        const top = stageRow(style, this._stageBottom + (this._stageTop - this._stageBottom) * to);
        this._add(this._placed, spriteId, style.x0, top, style.x1, bottom, alpha, z, false);
      }
    }

    _addBar(spriteId, quad, z, alpha) {
      const style = this._styles[spriteId];
      const bottom = distanceOf(quad, 0, 6);
      const top = distanceOf(quad, 2, 4);
      const height = Math.sqrt(square(quad[2] + quad[4] - quad[0] - quad[6]) + square(quad[3] + quad[5] - quad[1] - quad[7])) * 0.5;
      const width = (bottom + top) * 0.5;
      if (width <= 1e-9 || height <= 1e-9) return;
      const perPixel = height / L.BAR_SLAB / width;
      const cut = Math.min(0.5, (L.BAR_CAP - L.BAR_MARGIN) * perPixel);
      const end = f(L.BAR_MARGIN + cut / perPixel);
      const outside = f(L.BAR_MARGIN * perPixel);
      this._addBarSlice(spriteId, quad, style, style.x0, f(style.x0 + end), -outside, f(cut), alpha, z);
      if (cut < 0.5) {
        const middle = f(style.x0 + L.BAR_CAP);
        this._addBarSlice(spriteId, quad, style, middle, f(middle + L.BAR_MIDDLE), f(cut), f(1 - cut), alpha, z);
      }
      this._addBarSlice(spriteId, quad, style, f(style.x1 - end), style.x1, f(1 - cut), f(1 + outside), alpha, z);
    }

    _addBarSlice(spriteId, quad, style, x0, x1, u0, u1, alpha, z) {
      const placed = this._placed;
      const v0 = style.v0;
      const v1 = style.v1;
      atInto(quad, u0, v0, placed, 0);
      atInto(quad, u0, v1, placed, 2);
      atInto(quad, u1, v1, placed, 4);
      atInto(quad, u1, v0, placed, 6);
      this._add(placed, spriteId, x0, style.y0, x1, style.y1, alpha, z, false);
    }

    _addBodySlice(spriteId, source, sourceOffset, z, alpha, part, endShare) {
      const style = this._styles[spriteId];
      const s = G.bodySlice(part, endShare, this._slice);
      const placed = this._placed;
      G.at(source, s.u0, style.v0, placed, 0, sourceOffset);
      G.at(source, s.u0, style.v1, placed, 2, sourceOffset);
      G.at(source, s.u1, style.v1, placed, 4, sourceOffset);
      G.at(source, s.u1, style.v0, placed, 6, sourceOffset);
      this._add(placed, spriteId, s.x0, style.y0, s.x1, style.y1, alpha, z, true);
    }

    _pulseLastRibbon(spriteId, z, alpha) {
      const style = this._styles[spriteId];
      const holdLine = L.piece.HoldLine;
      if (style.region !== holdLine || this.count === 0 || this._lastSprite < 0) return false;
      const band = Math.trunc(Math.trunc(style.y0) / RIBBON_BAND_ROWS);
      const last = this._styles[this._lastSprite];
      if (band % 2 !== 0 || last.region !== holdLine || Math.trunc(Math.trunc(last.y0) / RIBBON_BAND_ROWS) !== band + 1) {
        return false;
      }
      const colors = this._spriteColors;
      const ls = this._lastSprite;
      if (last.recolor !== style.recolor || colors[ls * 4] !== colors[spriteId * 4] ||
        colors[ls * 4 + 1] !== colors[spriteId * 4 + 1] || colors[ls * 4 + 2] !== colors[spriteId * 4 + 2]) {
        return false;
      }
      const quad = this.count - 1;
      if (this.depths[quad] !== z) return false;
      for (let k = 0; k < 8; k++) if (this.corners[quad * 8 + k] !== f(this._placed[k])) return false;
      const cover = this._lastAlpha + alpha - this._lastAlpha * alpha;
      const held = f(alpha / cover);
      const row = f(f((band + 1) * RIBBON_BAND_ROWS + 0.5) - held);
      const v = f(1 - f(f(L.regions[style.region].y + row) * TEXEL_HEIGHT));
      this.textureRects[quad * 4 + 1] = v;
      this.textureRects[quad * 4 + 3] = v;
      this.colors[quad * 4 + 3] = M.roundEven(colors[ls * 4 + 3] * cover) & 255;
      this._lastAlpha = cover;
      return true;
    }

    _add(corners, spriteId, x0, y0, x1, y1, alpha, z, flat) {
      this._lastSprite = spriteId;
      this._lastAlpha = alpha;
      if (this.count === this.depths.length) this._allocate(this.depths.length * 2);
      const i = this.count++;
      const c = i * 8;
      for (let k = 0; k < 8; k++) this.corners[c + k] = corners[k];
      const style = this._styles[spriteId];
      const area = L.regions[style.region];
      const r = i * 4;
      const rects = this.textureRects;
      rects[r] = f(f(area.x + x0) * TEXEL_WIDTH);
      rects[r + 1] = f(1 - f(f(area.y + y1) * TEXEL_HEIGHT));
      rects[r + 2] = f(f(area.x + x1) * TEXEL_WIDTH);
      rects[r + 3] = f(1 - f(f(area.y + y0) * TEXEL_HEIGHT));
      const s = spriteId * 4;
      const colors = this.colors;
      colors[r] = this._spriteColors[s];
      colors[r + 1] = this._spriteColors[s + 1];
      colors[r + 2] = this._spriteColors[s + 2];
      colors[r + 3] = M.roundEven(this._spriteColors[s + 3] * alpha) & 255;
      this.depths[i] = z;
      this.layers[i] = this._spriteLayers[spriteId];
      this.kinds[i] = style.kind;
      this.flat[i] = flat ? 1 : 0;
      this.recolor[i] = style.recolor ? 1 : 0;
      this.sprites[i] = spriteId;
    }

    /** NextSekaiQuadMesh.Upload: vertices in drawing order (call sort() first). Returns the quad count. */
    writeVertices(positions, uvq, vertexColors) {
      const count = this.count;
      const q = weightScratch;
      for (let i = 0; i < count; i++) {
        const quad = this.order[i];
        const c = quad * 8;
        const r = quad * 4;
        const corners = this.corners;
        const x0 = corners[c], y0 = corners[c + 1], x1 = corners[c + 2], y1 = corners[c + 3];
        const x2 = corners[c + 4], y2 = corners[c + 5], x3 = corners[c + 6], y3 = corners[c + 7];
        const p = i * 8;
        positions[p] = x0;
        positions[p + 1] = y0;
        positions[p + 2] = x1;
        positions[p + 3] = y1;
        positions[p + 4] = x2;
        positions[p + 5] = y2;
        positions[p + 6] = x3;
        positions[p + 7] = y3;
        if (this.flat[quad]) q[0] = q[1] = q[2] = q[3] = 1;
        else weights(x0, y0, x1, y1, x2, y2, x3, y3, q);
        const mode = this.recolor[quad] ? 1 : 0;
        const left = this.textureRects[r], bottom = this.textureRects[r + 1];
        const right = this.textureRects[r + 2], top = this.textureRects[r + 3];
        const u = i * 16;
        uvq[u] = left * q[0]; uvq[u + 1] = bottom * q[0]; uvq[u + 2] = q[0]; uvq[u + 3] = mode;
        uvq[u + 4] = left * q[1]; uvq[u + 5] = top * q[1]; uvq[u + 6] = q[1]; uvq[u + 7] = mode;
        uvq[u + 8] = right * q[2]; uvq[u + 9] = top * q[2]; uvq[u + 10] = q[2]; uvq[u + 11] = mode;
        uvq[u + 12] = right * q[3]; uvq[u + 13] = bottom * q[3]; uvq[u + 14] = q[3]; uvq[u + 15] = mode;
        const colors = this.colors;
        for (let v = 0; v < 4; v++) {
          const o = i * 16 + v * 4;
          vertexColors[o] = colors[r];
          vertexColors[o + 1] = colors[r + 1];
          vertexColors[o + 2] = colors[r + 2];
          vertexColors[o + 3] = colors[r + 3];
        }
      }
      return count;
    }
  }

  const weightScratch = new Float32Array(4);

  function edge(quad, from, to, t, into, at) {
    into[at] = quad[from] + (quad[to] - quad[from]) * t;
    into[at + 1] = quad[from + 1] + (quad[to + 1] - quad[from + 1]) * t;
  }

  function atInto(quad, u, v, out, offset) {
    G.at(quad, u, v, out, offset, 0);
  }

  function stageRow(style, depth) {
    const rows = f(style.y1 - style.y0);
    const row = f((depth / STAGE_DEPTH) * rows);
    return f(style.y0 + Math.max(0.5, Math.min(f(rows - 0.5), row)));
  }

  const square = value => value * value;
  const distanceOf = (quad, x, y) => Math.sqrt(square(quad[y] - quad[x]) + square(quad[y + 1] - quad[x + 1]));

  /** SonolusQuadBatch.Weights (float math): perspective weights q0..q3 written to out. */
  function weights(x0, y0, x1, y1, x2, y2, x3, y3, out) {
    x0 = f(x0); y0 = f(y0); x1 = f(x1); y1 = f(y1); x2 = f(x2); y2 = f(y2); x3 = f(x3); y3 = f(y3);
    const ax = f(x2 - x0), ay = f(y2 - y0), bx = f(x3 - x1), by = f(y3 - y1);
    const denominator = f(f(ax * by) - f(ay * bx));
    out[0] = out[1] = out[2] = out[3] = 1;
    if (Math.abs(denominator) < f(1e-12)) return out;
    const dx = f(x1 - x0), dy = f(y1 - y0);
    const t = f(f(f(dx * by) - f(dy * bx)) / denominator);
    const s = f(f(f(dx * ay) - f(dy * ax)) / denominator);
    if (t <= 0 || t >= 1 || s <= 0 || s >= 1) return out;
    out[0] = f(1 / f(1 - t));
    out[2] = f(1 / t);
    out[1] = f(1 / f(1 - s));
    out[3] = f(1 / s);
    return out;
  }

  SonolusQuadBatch.weights = weights;

  function asHost(batch, base) {
    const inner = base || {
      hasEffectClip: () => true,
      hasParticleEffect: () => true,
      playEffect() {},
      playLoopedEffect: (() => { let next = 1; return () => next++; })(),
      stopLoopedEffect() {},
      spawnParticleEffect: (() => { let next = 1; return () => next++; })(),
      moveParticleEffect() {},
      destroyParticleEffect() {}
    };
    return {
      hasSprite: id => batch.hasSprite(id),
      hasEffectClip: id => inner.hasEffectClip(id),
      hasParticleEffect: id => inner.hasParticleEffect(id),
      draw: (id, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha) => batch.draw(id, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha),
      playEffect: (clip, time, minDistance) => inner.playEffect(clip, time, minDistance),
      playLoopedEffect: (clip, time) => inner.playLoopedEffect(clip, time),
      stopLoopedEffect: (handle, time) => inner.stopLoopedEffect(handle, time),
      spawnParticleEffect: (...args) => inner.spawnParticleEffect(...args),
      moveParticleEffect: (...args) => inner.moveParticleEffect(...args),
      destroyParticleEffect: handle => inner.destroyParticleEffect(handle)
    };
  }

  return {
    SonolusQuadBatch, QuadBatch: SonolusQuadBatch, weights, asHost, STAGE_STRIPS, DEFAULT_STAGE_TOP,
    DEFAULT_STAGE_BOTTOM, STAGE_TOP_FIELD, STAGE_BOTTOM_FIELD
  };
})();
if (typeof module !== 'undefined') module.exports = AtlasSonolusQuadBatch;
