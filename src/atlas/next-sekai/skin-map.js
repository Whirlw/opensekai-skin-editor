// The upstream Next SEKAI sprite names and what the OpenSekai skin atlas (next_sekai.png, AtlasNextSekaiLayout)
// draws for each: atlas region, pixel rectangle, where that rectangle sits in the engine's quad, tint/recolour and
// drawing layer. Ported from opensekai-atlas OpenSekai.Core/NextSekai SonolusSkinMap.cs and SonolusSpriteStyle.cs
// (SonolusSpriteStyle + SonolusSkinGeometry). Float (C# float) values are rounded with Math.fround as in the C#.
//
// API (global AtlasSonolusSkinMap):
//   KIND: { None, Plain, BodyLeft, BodyMiddle, BodyRight, Floor, Bar, Hidden }   (SonolusSpriteKind)
//   LAYER: { Other, Stage, Cover, Ribbon, Note }                                 (SonolusDrawLayer)
//   styleFor(name) -> style   (SonolusSpriteStyle.For)   style: { kind, region, x0, y0, x1, y1, u0, u1, v0, v1, slim,
//                              r, g, b, a, recolor, isDrawn }  x/y: pixel rect from the region's top-left;
//                              u0/u1/v0/v1: where the rect's left/right and bottom/top go in the quad's frame
//   layerOf(name), isSlotEffect(name), onDefaultStage(name), bodyV(row)
//   MISSING, HIDDEN, makeStyle(kind, region, x0, y0, x1, y1, u0, u1, v0, v1, slim, r, g, b, a, recolor?)
//   geometry: at(quad, u, v, out, offset), place(quad, style, corners), reslice(left, right, slim, slices) -> endShare,
//             bodySlice(part, endShare) -> { x0, x1, u0, u1 }; BODY_END_LANES, UPSTREAM_END_LANES, UPSTREAM_SLIM_END_LANES
//   constants: BODY_LEFT, BODY_RIGHT, BODY_END, BODY_GLOW, BODY_TOP, BODY_BOTTOM, LANE_PIXELS
const AtlasSonolusSkinMap = (() => {
  const L = typeof AtlasNextSekaiLayout !== 'undefined' ? AtlasNextSekaiLayout : require('../next-sekai-layout.js');
  const f = Math.fround;
  const P = L.piece;

  const KIND = Object.freeze({ None: 0, Plain: 1, BodyLeft: 2, BodyMiddle: 3, BodyRight: 4, Floor: 5, Bar: 6, Hidden: 7 });
  const LAYER = Object.freeze({ Other: 0, Stage: 1, Cover: 2, Ribbon: 3, Note: 4 });

  // NextSekaiSkinLayout constants not in the JS layout.
  const EDGE_MARGIN_OUTER = 0.5;
  const EDGE_MARGIN_INNER = 0.5;
  const EDGE_MARGIN_ALONG = 0.25;

  const BODY_LEFT = 55;
  const BODY_RIGHT = 299;
  const BODY_END = 45;
  const BODY_GLOW = 35;
  const BODY_TOP = 50;
  const BODY_BOTTOM = 133;
  const CELL_TOP = 1;
  const CELL_BOTTOM = 187;
  const LANE_PIXELS = f(108 * f(1.19));
  const RIBBON_LEFT = 33.5;
  const RIBBON_RIGHT = 272.5;

  function makeStyle(kind, region, x0, y0, x1, y1, u0, u1, v0, v1, slim, r, g, b, a, recolor = false) {
    return Object.freeze({
      kind, region, x0: f(x0), y0: f(y0), x1: f(x1), y1: f(y1), u0: f(u0), u1: f(u1), v0: f(v0), v1: f(v1),
      slim: !!slim, r: f(r), g: f(g), b: f(b), a: f(a), recolor: !!recolor, isDrawn: kind !== KIND.None,
      isBody: kind === KIND.BodyLeft || kind === KIND.BodyMiddle || kind === KIND.BodyRight
    });
  }

  const MISSING = makeStyle(KIND.None, 0, 0, 0, 0, 0, 0, 0, 0, 0, false, 0, 0, 0, 0);
  const HIDDEN = makeStyle(KIND.Hidden, 0, 0, 0, 0, 0, 0, 0, 0, 0, false, 0, 0, 0, 0);

  const withTint = (s, color, alpha) =>
    makeStyle(s.kind, s.region, s.x0, s.y0, s.x1, s.y1, s.u0, s.u1, s.v0, s.v1, s.slim, color[0], color[1], color[2], alpha, false);
  const withRecolor = (s, color, alpha) =>
    makeStyle(s.kind, s.region, s.x0, s.y0, s.x1, s.y1, s.u0, s.u1, s.v0, s.v1, s.slim, color[0], color[1], color[2], alpha, true);

  const rgb = (r, g, b) => [f(r / 255), f(g / 255), f(b / 255)];
  const mix = (x, y, t) => [0, 1, 2].map(i => f(x[i] + f(f(y[i] - x[i]) * t)));
  const scale = (color, k) => color.map(c => f(c * k));

  const STYLE_WORDS = ['Neutral', 'Red', 'Green', 'Blue', 'Yellow', 'Purple', 'Cyan', 'Black'];
  const ground = rgb(12, 15, 20);
  const violetLight = mix(rgb(172, 146, 255), rgb(255, 255, 255), f(0.62));
  const rim = mix(rgb(172, 146, 255), rgb(255, 255, 255), f(0.8));
  const laneEdge = mix(rgb(120, 156, 255), rgb(255, 255, 255), f(0.1));
  const tap = rgb(120, 156, 255);
  const hold = rgb(110, 214, 192);
  const flick = rgb(255, 150, 210);
  const critical = rgb(255, 198, 112);
  const damage = rgb(178, 99, 255);
  const blue = rgb(122, 182, 255);
  const neutral = rgb(197, 206, 218);
  const black = rgb(0, 0, 0);
  const white = rgb(255, 255, 255);

  const palette = {
    Neutral: [0.5, 0.5, 0.5].map(f),
    Red: [1, 0.25, 0.36].map(f),
    Green: [0.22, 1, 0.6].map(f),
    Blue: [0.25, 0.57, 1].map(f),
    Yellow: [1, 0.88, 0.25].map(f),
    Purple: [0.75, 0.42, 1].map(f),
    Cyan: [0.26, 0.95, 1].map(f),
    Black: [0.16, 0.16, 0.16].map(f)
  };
  const paletteOf = style => palette[style] || palette.Neutral;

  const guide = {
    Neutral: rgb(237, 237, 237), Red: rgb(214, 115, 123), Green: rgb(99, 255, 172), Blue: rgb(115, 123, 214),
    Yellow: rgb(255, 205, 53), Purple: rgb(214, 115, 205), Cyan: rgb(115, 172, 214), Black: black
  };

  const has = (name, word) => name.endsWith(' ' + word) || name.includes(' ' + word + ' ');

  function guideWord(name) {
    for (const word of ['Neutral', 'Red', 'Green', 'Blue', 'Yellow', 'Purple', 'Cyan', 'Black']) {
      if (has(name, word)) return guide[word];
    }
    return null;
  }

  function word(name) {
    if (has(name, 'Red')) return flick;
    if (has(name, 'Green')) return hold;
    if (has(name, 'Blue')) return blue;
    if (has(name, 'Yellow')) return critical;
    if (has(name, 'Purple')) return damage;
    if (has(name, 'Cyan')) return tap;
    if (has(name, 'Black')) return ground;
    if (has(name, 'Neutral')) return neutral;
    return null;
  }

  function kindColor(name) {
    if (name.includes('Critical')) return critical;
    if (name.includes('Flick')) return flick;
    if (name.includes('Slide')) return hold;
    return tap;
  }

  function styleOf(name) {
    for (const w of STYLE_WORDS) {
      if (name.length > w.length && name.endsWith(w) && name[name.length - w.length - 1] === ' ') return w;
    }
    return null;
  }

  const plain = (region, x0, y0, x1, y1, u0, u1, v0, v1) =>
    makeStyle(KIND.Plain, region, x0, y0, x1, y1, u0, u1, v0, v1, false, 1, 1, 1, 1);

  function shape(piece) {
    return piece === P.Glow ? plain(piece, 0, 0, 64, 64, 0, 1, 0, 1) : plain(piece, 4, 4, 12, 12, 0, 1, 0, 1);
  }

  const isSlotEffect = name => !!name && (name.includes('Slot Glow') || name.startsWith('Sekai Slot'));

  function onDefaultStage(name) {
    const PURPLE = ' Purple';
    return name != null && name.startsWith('Sekai Judgment') && name.endsWith(PURPLE)
      ? name.slice(0, name.length - PURPLE.length)
      : name;
  }

  const bodyV = row => f(f(BODY_BOTTOM - row) / f(BODY_BOTTOM - BODY_TOP));

  function styleFor(name) {
    if (!name || name.includes('Preview')) return MISSING;
    if (name.startsWith('#')) return standard(name);
    if (!name.startsWith('Sekai ')) return MISSING;
    if (name.includes('Flick Arrow')) return arrow(name);
    if (name.includes('Diamond')) return node(name);
    if (name.includes('Slide Connection')) return connection(name);
    if (name.startsWith('Sekai Guide')) return withTint(shape(P.Solid), guideWord(name) || guide.Green, 1);
    if (name.includes('Slot Glow')) return withTint(shape(P.Glow), word(name) || kindColor(name), f(0.8));
    if (name.startsWith('Sekai Slot')) return withTint(shape(P.Glow), word(name) || kindColor(name), f(0.5));
    if (name.startsWith('Sekai Lane Background')) return lane(word(name));
    if (name.startsWith('Sekai Lane Divider')) return stage(P.StageDivider, 0, 1);
    if (name.startsWith('Sekai Stage Border')) return stage(P.StageBorder, 0, f(1 + f(L.BORDER_REACH)));
    if (name.startsWith('Sekai Judgment')) return judgment(name);
    if (name.includes('Note')) return body(name);
    return MISSING;
  }

  function layerOf(name) {
    if (!name) return LAYER.Other;
    if (name.startsWith('#')) {
      switch (name) {
        case '#LANE':
        case '#STAGE_MIDDLE':
        case '#STAGE_LEFT_BORDER':
        case '#STAGE_RIGHT_BORDER':
        case '#JUDGMENT_LINE':
          return LAYER.Stage;
        case '#STAGE_COVER':
          return LAYER.Cover;
        case '#SIMULTANEOUS_CONNECTION_NEUTRAL':
          return LAYER.Ribbon;
        default:
          return LAYER.Other;
      }
    }
    if (!name.startsWith('Sekai ')) return LAYER.Other;
    if (name.startsWith('Sekai Lane') || name.startsWith('Sekai Stage') || name.startsWith('Sekai Judgment')) {
      return LAYER.Stage;
    }
    if (name.includes('Flick Arrow') || name.includes('Diamond')) return LAYER.Note;
    if (name.includes('Slide Connection') || name.startsWith('Sekai Guide')) return LAYER.Ribbon;
    const style = styleOf(name);
    if (style != null) name = name.slice(0, name.length - style.length - 1);
    const slice = name.endsWith(' Left') || name.endsWith(' Middle') || name.endsWith(' Right');
    return name.includes('Note') && slice ? LAYER.Note : LAYER.Other;
  }

  function standard(name) {
    switch (name) {
      case '#STAGE_COVER':
        return withTint(shape(P.Solid), black, 1);
      case '#LANE':
      case '#STAGE_MIDDLE':
        return lane(null);
      case '#STAGE_LEFT_BORDER':
      case '#STAGE_RIGHT_BORDER':
        return withTint(shape(P.Solid), laneEdge, f(0.86));
      case '#JUDGMENT_LINE':
        return withTint(shape(P.Solid), rim, f(0.95));
      case '#SIMULTANEOUS_CONNECTION_NEUTRAL':
        return plain(P.SimultaneousLine, 2, 0, 8, 40, 0, 1, f(0.5 - f(20 / 83)), f(0.5 + f(20 / 83)));
    }
    if (name.startsWith('#GRID')) return withTint(shape(P.Solid), violetLight, f(0.22));
    return MISSING;
  }

  function body(name) {
    const style = styleOf(name);
    if (style != null) name = name.slice(0, name.length - style.length - 1);
    let kind;
    if (name.endsWith(' Left')) kind = KIND.BodyLeft;
    else if (name.endsWith(' Middle')) kind = KIND.BodyMiddle;
    else if (name.endsWith(' Right')) kind = KIND.BodyRight;
    else return MISSING;
    const isCritical = name.includes('Critical') || name.includes('Yellow');
    const isFlick = name.includes('Flick') || name.includes('Red');
    const isDamage = name.includes('Damage');
    const isHold = name.includes('Slide') || name.includes('Green');
    let cell;
    if (isDamage) cell = P.DamageNote;
    else if (name.includes('Trace')) cell = isCritical ? P.CriticalTraceNote : isFlick ? P.FlickTraceNote : P.TraceNote;
    else if (isCritical) cell = P.CriticalNote;
    else if (isFlick) cell = P.FlickNote;
    else if (isHold) cell = P.HoldNote;
    else cell = P.TapNote;
    const slim = cell >= P.TraceNote;
    const style0 = makeStyle(kind, cell, 0, CELL_TOP, 354, CELL_BOTTOM, 0, 1, bodyV(CELL_BOTTOM), bodyV(CELL_TOP), slim, 1, 1, 1, 1);
    return style != null ? withRecolor(style0, paletteOf(style), 1) : style0;
  }

  function arrow(name) {
    const style = styleOf(name);
    if (style != null) name = name.slice(0, name.length - style.length - 1);
    const space = name.lastIndexOf(' ');
    const tail = name.slice(space + 1);
    const size = /^[+-]?\d+$/.test(tail.trim()) ? parseInt(tail, 10) : NaN;
    if (!(size >= 1 && size <= L.ARROW_SIZES)) return MISSING;
    const isCritical = name.includes('Critical') || name.includes('Yellow');
    const down = name.includes(' Down');
    const diagonal = name.includes(' Left');
    const region = L.arrowIndex(size, diagonal, isCritical);
    const [width, height] = L.sizeOf(region);
    const square = f(f(size * f(0.5)) * LANE_PIXELS);
    const half = f(f(width * f(0.5)) / square);
    const top = f(height / square);
    const result = plain(region, 0, 0, width, height, f(0.5 - half), f(0.5 + half), down ? top : 0, down ? 0 : top);
    return style != null ? withRecolor(result, paletteOf(style), 1) : result;
  }

  function node(name) {
    const legacy = name.startsWith('Sekai Diamond ') || name.startsWith('Sekai Trace Diamond ');
    const style = legacy ? null : styleOf(name);
    if (style != null) name = name.slice(0, name.length - style.length - 1);
    const isCritical = name.includes('Critical') || (legacy && name.includes('Yellow'));
    let piece;
    if (name.includes('Trace')) {
      if (isCritical) piece = P.CriticalTraceNode;
      else if (name.includes('Flick') || (legacy && name.includes('Red'))) piece = P.FlickTraceNode;
      else piece = P.TraceNode;
    } else {
      piece = isCritical ? P.CriticalNode : P.Node;
    }
    const [width, height] = L.sizeOf(piece);
    const bodyHeight = f(BODY_BOTTOM - BODY_TOP);
    const half = f(f(width * f(0.5)) / bodyHeight);
    const high = f(f(height * f(0.5)) / bodyHeight);
    const result = plain(piece, 0, 0, width, height, f(0.5 - half), f(0.5 + half), f(0.5 - high), f(0.5 + high));
    return style != null ? withRecolor(result, paletteOf(style), 1) : result;
  }

  function connection(name) {
    const legacy = name.startsWith('Sekai Active Slide Connection ');
    const style = legacy ? null : styleOf(name);
    if (style != null) name = name.slice(0, name.length - style.length - 1);
    const held = name.endsWith('Active');
    if (name.includes('Damage')) {
      const tint = style != null ? guideWord(' ' + style) || damage : damage;
      return withTint(shape(P.Solid), tint, held ? f(0.7) : f(0.45));
    }
    const isCritical = name.includes('Critical') || (legacy && name.includes('Yellow'));
    const band = (isCritical ? 2 : 0) + (held ? 0 : 1);
    const ribbon = plain(P.HoldLine, RIBBON_LEFT, band * 4 + 1, RIBBON_RIGHT, band * 4 + 3, 0, 1, 0, 1);
    return style != null ? withRecolor(ribbon, paletteOf(style), 1) : ribbon;
  }

  function lane(color) {
    const [width] = L.sizeOf(P.StageFloor);
    const floor = makeStyle(KIND.Floor, P.StageFloor, 0.5, 0, f(width - 0.5), L.STAGE_ROWS, 0, 1, 0, 1, false, 1, 1, 1, 1);
    return color == null ? floor : withTint(shape(P.Solid), scale(color, f(0.35)), f(0.9));
  }

  function stage(piece, u0, u1) {
    const [width, height] = L.sizeOf(piece);
    return makeStyle(KIND.Floor, piece, 0, 0, width, height, u0, u1, 0, 1, false, 1, 1, 1, 1);
  }

  function judgment(name) {
    const color = word(name);
    const tint = color == null ? white : mix(color, white, f(0.5));
    if (name.startsWith('Sekai Judgment Gradient')) return HIDDEN;
    if (name.startsWith('Sekai Judgment Edge Left')) {
      const SIZE = L.EDGE_SIZE;
      const ACROSS = f(SIZE - EDGE_MARGIN_OUTER - EDGE_MARGIN_INNER);
      const ALONG = f(SIZE - 2 * EDGE_MARGIN_ALONG);
      return withTint(plain(P.JudgeEdge, 0, 0, SIZE, SIZE,
        f(-f(EDGE_MARGIN_OUTER / ACROSS)), f(1 + f(EDGE_MARGIN_INNER / ACROSS)),
        f(-f(EDGE_MARGIN_ALONG / ALONG)), f(1 + f(EDGE_MARGIN_ALONG / ALONG))), tint, 1);
    }
    if (name.startsWith('Sekai Judgment Background')) {
      const MARGIN = f(L.BAR_MARGIN / L.BAR_SLAB);
      const [width, height] = L.sizeOf(P.JudgeBar);
      return withTint(makeStyle(KIND.Bar, P.JudgeBar, 0, 0, width, height, 0, 1, -MARGIN, f(1 + MARGIN), false, 1, 1, 1, 1), tint, 1);
    }
    if (name.startsWith('Sekai Judgment Center') || name.startsWith('Sekai Judgment Edge')) {
      return withTint(plain(P.JudgeTick, 0, 0, 16, 64, 0, 1, 0, 1), tint, f(0.6));
    }
    return withTint(shape(P.Solid), color || rim, f(0.95));
  }

  // SonolusSkinGeometry ---------------------------------------------------------------------------------------------

  const BODY_END_LANES = 45.0 / 108.0 / 1.19;
  const UPSTREAM_END_LANES = 0.25;
  const UPSTREAM_SLIM_END_LANES = 0.125;

  /** The point of quad (bl, tl, tr, br; 8 numbers at quadOffset) at (u, v), written to out[at], out[at + 1]. */
  function at(quad, u, v, out, outOffset, quadOffset = 0) {
    const bl = (1 - u) * (1 - v);
    const br = u * (1 - v);
    const tl = (1 - u) * v;
    const tr = u * v;
    const q = quadOffset;
    out[outOffset] = bl * quad[q] + tl * quad[q + 2] + tr * quad[q + 4] + br * quad[q + 6];
    out[outOffset + 1] = bl * quad[q + 1] + tl * quad[q + 3] + tr * quad[q + 5] + br * quad[q + 7];
  }

  function place(quad, style, corners, quadOffset = 0, cornersOffset = 0) {
    at(quad, style.u0, style.v0, corners, cornersOffset, quadOffset);
    at(quad, style.u0, style.v1, corners, cornersOffset + 2, quadOffset);
    at(quad, style.u1, style.v1, corners, cornersOffset + 4, quadOffset);
    at(quad, style.u1, style.v0, corners, cornersOffset + 6, quadOffset);
  }

  const distance = (x1, y1, x2, y2) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const resliceQuad = new Float64Array(8);

  /**
   * Cuts a note body drawn as three slices again at the skin's end width. left/right: the left and right slices
   * (8 numbers each; left at leftOffset). Writes three slices (24 numbers) to slices; returns endShare.
   */
  function reslice(left, right, slim, slices, leftOffset = 0) {
    const l = leftOffset;
    const width = distance(left[l], left[l + 1], right[6], right[7]);
    const leftWidth = distance(left[l], left[l + 1], left[l + 6], left[l + 7]);
    const upstreamEnd = slim ? UPSTREAM_SLIM_END_LANES : UPSTREAM_END_LANES;
    const share = width > 1e-9 ? leftWidth / width : 0.5;
    const lanes = share < 0.5 - 1e-6 ? upstreamEnd / share : 2 * upstreamEnd;
    const end = BODY_END_LANES / lanes;
    const cut = Math.min(0.5, end);
    const endShare = Math.min(1.0, cut / end);
    const quad = resliceQuad;
    quad[0] = left[l];
    quad[1] = left[l + 1];
    quad[2] = left[l + 2];
    quad[3] = left[l + 3];
    quad[4] = right[4];
    quad[5] = right[5];
    quad[6] = right[6];
    quad[7] = right[7];
    slice(quad, 0, cut, slices, 0);
    slice(quad, cut, 1 - cut, slices, 8);
    slice(quad, 1 - cut, 1, slices, 16);
    return endShare;
  }

  function slice(quad, from, to, out, offset) {
    at(quad, from, 0, out, offset);
    at(quad, from, 1, out, offset + 2);
    at(quad, to, 1, out, offset + 4);
    at(quad, to, 0, out, offset + 6);
  }

  /** The part of a note cell a resliced slice shows (0 left, 1 middle, 2 right); writes x0, x1, u0, u1 to out. */
  function bodySlice(part, endShare, out = {}) {
    const end = f(BODY_END * endShare);
    const glow = f(BODY_GLOW / end);
    switch (part) {
      case 0:
        out.x0 = BODY_LEFT - BODY_GLOW;
        out.x1 = f(BODY_LEFT + end);
        out.u0 = -glow;
        out.u1 = 1;
        return out;
      case 1:
        out.x0 = BODY_LEFT + BODY_END;
        out.x1 = BODY_RIGHT - BODY_END;
        out.u0 = 0;
        out.u1 = 1;
        return out;
      default:
        out.x0 = f(BODY_RIGHT - end);
        out.x1 = BODY_RIGHT + BODY_GLOW;
        out.u0 = 0;
        out.u1 = f(1 + glow);
        return out;
    }
  }

  return {
    KIND, LAYER, MISSING, HIDDEN, makeStyle, styleFor, layerOf, isSlotEffect, onDefaultStage, bodyV, BODY_LEFT,
    BODY_RIGHT, BODY_END, BODY_GLOW, BODY_TOP, BODY_BOTTOM, LANE_PIXELS, EDGE_MARGIN_OUTER, EDGE_MARGIN_INNER,
    EDGE_MARGIN_ALONG,
    geometry: { at, place, reslice, bodySlice, BODY_END_LANES, UPSTREAM_END_LANES, UPSTREAM_SLIM_END_LANES }
  };
})();
if (typeof module !== 'undefined') module.exports = AtlasSonolusSkinMap;
