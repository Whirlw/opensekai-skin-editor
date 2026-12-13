// Atlas scene in the original player's canvas. Coordinates below use a 1080-high reference stage.
function createAtlasScene(AtlasEffectSurface, AtlasHitParticles, AtlasSpriteRaster, offline) {
  const W = 1920,
    H = 1080,
    mid = 960,
    ppu = 108,
    judgeY = H / 2 + 2.96 * ppu,
    laneWidth = 1.19 * ppu;
  let project,
    getUrl,
    mode = 'live',
    autoJudgment = 'perfect',
    resultEvent = 'clear',
    resultCuePlayed = false,
    focused = '',
    audition = new Map(),
    slots = new Map(),
    owners = new Map();
  let background,
    comboLayout,
    bgCache,
    bgJacket,
    revision = 0,
    hits = [],
    redraw = 0;
  let chart,
    events = [], feedback = [], audioCues, audioKeys,
    visuals = [],
    enters, earliest, latest,
    indexedSpan = 0,
    visible = [],
    lastNoteEnd = 0,
    lastTime = null;
  const fxTemplates = new Map();
  let hitWindow = 760;
  const images = new Map(),
    builtinImages = new Map();
  let view = { left: 0, top: 0, right: W, bottom: H };
  let draftTexture = null, movingSlot = false;
  function requestDraw() {
    if (offline) return;
    if (!redraw)
      redraw = requestAnimationFrame(() => {
        redraw = 0;
        drawFrame();
      });
  }
  // The preview and the native capture request must resolve the same audition.
  function selection() {
    const groups = project.manifest.groups;
    const presets = project.manifest.extensions?.['opensekai.preset']?.categories;
    const categories = {};
    for (const category of Object.keys(atlasCategories)) {
      const candidates = groups.filter(g => g.category === category);
      const config = presets?.[category];
      let ids = config?.groups ?? (presets ? [] : candidates.slice(0, 1).map(g => g.id));
      const pick = audition.get(category);
      if (pick === null) {
        categories[category] = {groups: [], overrides: {}};
        continue;
      }
      if (pick && candidates.some(g => g.id === pick))
        ids = [pick, ...ids.slice(1).filter(id => id !== pick)];
      categories[category] = { groups: [...ids], overrides: { ...config?.overrides } };
    }
    return categories;
  }
  // MaterialPresets.Build uses the player's built-in sets. An isolated preview
  // starts with MaterialBuiltinSelection's defaults, regardless of legacy preset.builtinSet.
  const builtin = { notes: 1, hitFx: 1 };
  function resolve() {
    const groups = project.manifest.groups;
    slots = new Map();
    owners = new Map();
    background = null;
    comboLayout = null;
    for (const [category, config] of Object.entries(selection())) {
      const candidates = groups.filter(g => g.category === category);
      const ids = config.groups;
      const chain = ids.map(id => candidates.find(g => g.id === id)).filter(Boolean);
      if (category === 'background') {
        background = chain[0];
        continue;
      }
      if (category === 'combo') comboLayout = chain.find(g => g.layout)?.layout;
      for (const group of chain)
        for (const [key, v] of Object.entries(group.slots || {})) {
          if (!slots.has(key)) {
            slots.set(key, v);
            owners.set(key, group.id);
          }
        }
      for (const [key, id] of Object.entries(config?.overrides || {})) {
        const group = candidates.find(g => g.id === id);
        if (group?.slots[key]) {
          slots.set(key, group.slots[key]);
          owners.set(key, id);
        } else {
          slots.delete(key);
          owners.delete(key);
        }
      }
    }
    // A missing slot inherits the game's selected built-in set.
    const noteSet = builtin.notes;
    for (const [name, value] of Object.entries(atlasBuiltinSprites)) {
      let key = name;
      if (key.startsWith('v')) {
        if (!key.startsWith('v' + noteSet + ':')) continue;
        key = key.slice(3);
      }
      const bound = slots.get(key);
      if (!bound) slots.set(key, value);
      else if (key.startsWith('notes.') && value.pivot && !bound.pivot) {
        slots.set(key, { ...bound, pivot: value.pivot });
      } else if (!key.startsWith('notes.') && bound.kind !== 'sequence') {
        // MaterialGlyph inherits the reference pose, pivot and displayed size even when the PNG is larger.
        slots.set(key, {
          position: value.position,
          pivot: value.pivot,
          size: value.size || value.rect?.slice(2),
          ...bound
        });
      }
    }
    fxTemplates.clear();
    hitWindow = 760;
    for (const key of Object.keys(atlasParticleSets[0])) {
      const own = groups.find(g => g.id === owners.get(key));
      const binding = slots.get(key);
      if (binding?.kind === 'sequence' && !key.includes('.hold.'))
        for (const layer of binding.layers)
          hitWindow = Math.max(
            hitWindow,
            layer.frames.reduce((ms, f) => ms + f.durationMs, 0)
          );
      fxTemplates.set(key, atlasParticleSets[(own?.templateSet ?? builtin.hitFx) - 1][key]);
    }
    movingSlot = false;
    revision++;
    bgCache = null;
    stopSounds();
    if (!offline && mode === 'live' && isPlaying && !isSeeking) AtlasLiveAudio.refresh(audioScore());
    requestDraw();
  }
  function setProject(next, url, reset = false) {
    if (reset) {
      audition.clear();
      focused = '';
    }
    if (next === project && !reset) return;
    project = next;
    getUrl = url;
    const blobs = new Set([...next.files.values()].map(a => a.blob));
    if (draftTexture && !blobs.has(draftTexture.blob)) draftTexture = null;
    for (const key of images.keys()) if (!blobs.has(key)) images.delete(key);
    resolve();
  }
  const pendingBackground = new Set();
  function imageReady(key) {
    if (pendingBackground.delete(key)) bgCache = null;
    requestDraw();
  }
  function image(path) {
    if (offline) return offline.images.get(path);
    if (path?.startsWith('builtin:')) {
      if (!builtinImages.has(path)) {
        const img = new Image();
        img.onload = () => imageReady(path);
        AtlasImages.attach(img, path.slice(8));
        builtinImages.set(path, img);
      }
      const img = builtinImages.get(path);
      return img.complete && img.naturalWidth ? img : null;
    }
    const a = project?.files.get(path);
    if (!a || a.type !== 'png') return null;
    if (draftTexture?.blob === a.blob) return draftTexture.frame;
    if (!images.has(a.blob)) {
      const img = new Image();
      img.onload = () => imageReady(a.blob);
      img.src = getUrl(a);
      images.set(a.blob, img);
    }
    const img = images.get(a.blob);
    return img.complete && img.naturalWidth ? img : null;
  }
  function stopSounds() {
    if (!offline) AtlasLiveAudio.clear();
    lastTime = null;
  }
  function sound(key) {
    AtlasLiveAudio.one(key, slots, project.files);
  }
  function textureDraft(source, frame) {
    draftTexture = source && frame ? { blob: source.atlasBlob, frame } : null;
    if (frame) {
      holdTextures.delete(frame);
      noteTextures.delete(frame);
      planes.delete(frame);
      particleTints.delete(frame);
      AtlasHitParticles.invalidate(frame);
      AtlasSpriteRaster.invalidate(frame);
      tilePatterns.delete(frame);
    }
    bgCache = null;
    requestDraw();
  }
  function transform(v, x, y, fallback = [0, 0]) {
    const [px, py] = v?.position ?? fallback;
    return [x + px + (v?.offset?.[0] || 0), y - py - (v?.offset?.[1] || 0)];
  }
  // Preserve fixed HUD end caps. Atlas borders are left, bottom, right, top in source pixels.
  const tilePatterns = new WeakMap();
  function paintSprite(c, img, rect, left, top, w, h, v) {
    const tiled = v?.drawMode === 'tile';
    if (!v?.border && !tiled) {
      c.drawImage(img, ...rect, left, top, w, h);
      return;
    }
    const [x, y, sw, sh] = rect,
      [l, b, r, t] = v.border || [0, 0, 0, 0];
    const seamlessTile = !(l + b + r + t);
    const fx = Math.min(1, w / (l + r || 1)),
      fy = Math.min(1, h / (t + b || 1));
    const xs = [x, x + l, x + sw - r, x + sw],
      ys = [y, y + t, y + sh - b, y + sh];
    const dx = [left, left + l * fx, left + w - r * fx, left + w],
      dy = [top, top + t * fy, top + h - b * fy, top + h];
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 3; i++) {
        const a = xs[i + 1] - xs[i],
          b = ys[j + 1] - ys[j],
          dw = dx[i + 1] - dx[i],
          dh = dy[j + 1] - dy[j];
        if (Math.min(a, b, dw, dh) <= 0) continue;
        const repeatX = i === 1 && (seamlessTile || l + r > 0) && dw > a;
        const repeatY = j === 1 && (seamlessTile || ys[1] > ys[0] || ys[3] > ys[2]) && dh > b;
        if (tiled && (repeatX || repeatY)) {
          let cache = tilePatterns.get(img);
          if (!cache) {
            cache = new Map();
            tilePatterns.set(img, cache);
          }
          const id = [xs[i], ys[j], a, b].join(',');
          if (!cache.has(id)) {
            const tile = document.createElement('canvas');
            tile.width = Math.ceil(a);
            tile.height = Math.ceil(b);
            tile.getContext('2d').drawImage(img, xs[i], ys[j], a, b, 0, 0, tile.width, tile.height);
            cache.set(id, tile);
          }
          c.save();
          c.translate(dx[i], dy[j]);
          const tile = cache.get(id);
          // Repeat only a stretched centre axis; stretch the other axis to the requested height/width.
          const tw = repeatX ? a : dw,
            th = repeatY ? b : dh;
          c.scale(tw / tile.width, th / tile.height);
          c.fillStyle = c.createPattern(tile, 'repeat');
          c.fillRect(0, 0, (dw * tile.width) / tw, (dh * tile.height) / th);
          c.restore();
        } else c.drawImage(img, xs[i], ys[j], a, b, dx[i], dy[j], dw, dh);
      }
  }
  function sprite(c, key, x, y, options = {}) {
    const v = options.value || slots.get(key),
      img = options.image || image(v?.file);
    if (!img) return false;
    const rect = options.rect ||
      v?.rect || [0, 0, img.naturalWidth || img.width, img.naturalHeight || img.height];
    const factor = options.factor ?? 1,
      unit = options.unit ?? 1;
    const size = v?.size || options.size || [rect[2], rect[3]];
    const w = size[0] * (v?.scale?.[0] ?? 1) * factor * (options.prefabScale?.[0] ?? 1),
      h = size[1] * (v?.scale?.[1] ?? 1) * factor * (options.prefabScale?.[1] ?? 1);
    const p = v?.position || options.position || [0, 0],
      offset = v?.offset || [0, 0],
      pivot = v?.pivot || options.pivot || [0.5, 0.5];
    const left = x + (options.positionMatrix ? 0 : p[0] + offset[0]) * unit - pivot[0] * w,
      top = y - (options.positionMatrix ? 0 : p[1] + offset[1]) * (options.unitY ?? unit) - (1 - pivot[1]) * h;
    c.save();
    c.globalAlpha *= v?.opacity ?? 1;
    // Built-in Simple sprites keep the tight mesh baked into the Unity Sprite asset.
    // MaterialGlyph creates a FullRect mesh when the pack supplies its own image.
    if (v.outline) {
      c.beginPath();
      v.outline.forEach(([u, v], i) => {
        if (i === 0) c.moveTo(left + u * w, top + v * h);
        else c.lineTo(left + u * w, top + v * h);
      });
      c.closePath();
      c.clip();
    }
    if (options.tint || options.style) {
      const tinted = planeSource(img, { rect, color: options.tint || identityTint, style: options.style });
      paintSprite(c, tinted.img, tinted.rect, left, top, w, h, v);
    } else paintSprite(c, img, rect, left, top, w, h, v);
    c.restore();
    recordHit(c, key, left, top, w, h, p, unit, options.unitY, options.positionMatrix);
    return true;
  }
  function recordHit(c, key, left, top, w, h, p, unit, unitY = unit, positionMatrix) {
    if (!offline && key && owners.has(key)) {
      const matrix = c.getTransform();
      const corners = [
        [left, top],
        [left + w, top],
        [left, top + h],
        [left + w, top + h]
      ].map(([x, y]) => matrix.transformPoint({ x, y }));
      const xs = corners.map(point => point.x),
        ys = corners.map(point => point.y);
      hits.push({
        key,
        revision,
        position: p,
        positionMatrix: positionMatrix || matrix,
        unit, unitY,
        owner: owners.get(key),
        value: slots.get(key),
        left: Math.min(...xs),
        top: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs),
        h: Math.max(...ys) - Math.min(...ys)
      });
    }
  }
  function label(c, text, x, y, size, color = '#fff', align = 'center') {
    c.save();
    c.font = '700 ' + size + 'px system-ui,sans-serif';
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.shadowColor = '#181427';
    c.shadowBlur = 6;
    c.fillStyle = color;
    c.fillText(text, x, y);
    c.restore();
  }
  function poly(c, points, color) {
    c.fillStyle = color;
    c.beginPath();
    points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
    c.fill();
  }
  // NextRushPalette.cginc maps texture luminance through the selected midtone.
  const palette = [null, [0.5, 0.5, 0.5], [1, 0.25, 0.36], [0.22, 1, 0.60],
    [0.25, 0.57, 1], [1, 0.88, 0.25], [0.75, 0.42, 1], [0.26, 0.95, 1], [0.16, 0.16, 0.16]];
  const identityTint = [1, 1, 1];
  const planes = new WeakMap();
  const particleTints = new WeakMap();
  function planeSource(img, layer, cache = planes) {
    const r = layer.rect;
    const tint = layer.color;
    const style = layer.style || 0;
    if (!style && tint.slice(0, 3).every(n => n === 1)) return { img, rect: r };
    let map = cache.get(img);
    if (!map) {
      map = new Map();
      cache.set(img, map);
    }
    const key = [...r, ...tint, style].join(',');
    if (map.has(key)) return map.get(key);
    const part = document.createElement('canvas');
    part.width = r[2];
    part.height = r[3];
    const g = part.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, ...r, 0, 0, part.width, part.height);
    const pixels = g.getImageData(0, 0, part.width, part.height),
      data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] *= tint[0];
      data[i + 1] *= tint[1];
      data[i + 2] *= tint[2];
      if (style) {
        const light = 2 * (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
        for (let channel = 0; channel < 3; channel++) {
          const color = palette[style][channel];
          data[i + channel] = 255 * (Math.min(1, light) * color + Math.max(0, light - 1) * (1 - color));
        }
      }
    }
    g.putImageData(pixels, 0, 0);
    const entry = { img: part, rect: [0, 0, part.width, part.height] };
    if (cache === particleTints) {
      const pixels = part.width * part.height;
      while (map.size && (map.pixels || 0) + pixels > 1024 * 1024) {
        const oldest = map.keys().next().value;
        const removed = map.get(oldest).img;
        map.pixels -= removed.width * removed.height;
        map.delete(oldest);
      }
      map.pixels = (map.pixels || 0) + pixels;
    }
    map.set(key, entry);
    return entry;
  }
  // Background2DView's jacket camera keeps its vertical field of view: on a screen narrower than 16:9 the background
  // keeps its height and loses its sides, while the stage's own view grows taller than 1080 reference units.
  function backgroundView(vw, vh) {
    return vh > H ? [(vw * H) / vh, H] : [vw, vh];
  }
  function backdrop(c, width, height) {
    const vw = view.right - view.left,
      vh = view.bottom - view.top;
    const bw = width,
      bh = height;
    // The dynamic stage plays a built-in level whose song package has no jacket.
    const withJacket = hasCanvasBg && mode !== 'stage';
    const jacket = withJacket ? canvasBgImage : null;
    if (!bgCache || bgCache.width !== bw || bgCache.height !== bh || bgJacket !== jacket) {
      bgJacket = jacket;
      bgCache = document.createElement('canvas');
      bgCache.width = bw;
      bgCache.height = bh;
      const b = bgCache.getContext('2d', offline ? {willReadFrequently:true} : undefined);
      b.fillStyle = '#000';
      b.fillRect(0, 0, bw, bh);
      // Background2DView falls back to the prefab if a custom composition has no drawable planes.
      const jacketReady = withJacket && canvasBgImage?.naturalWidth;
      const layers = background?.layers?.some(l =>
        l.type === 'jacket' ? jacketReady : project.files.has(l.file)
      )
        ? background.layers
        : atlasJacketScene;
      pendingBackground.clear();
      AtlasSpriteRaster.renderBackground(b, bw, bh, ...backgroundView(vw, vh), layers, layer => {
        if (layer.type === 'jacket') return jacketReady && canvasBgImage;
        const img = image(layer.file);
        if (!img && layer.file) pendingBackground.add(project.files.get(layer.file)?.blob ?? layer.file);
        return img;
      });
    }
    c.drawImage(bgCache, view.left, view.top, vw, vh);
    c.fillStyle = 'rgba(0,0,0,' + bgDim / 100 + ')';
    c.fillRect(view.left, view.top, vw, vh);
  }
  function offlineBackdrop(c, width, height, layer) {
    const jacket = layer === 'jacket';
    const vw = view.right - view.left, vh = view.bottom - view.top;
    const custom = background?.layers?.some(l => l.type === 'jacket' ? offline.jacket : image(l.file));
    const planes = custom ? background.layers : atlasJacketScene;
    // The prefab sandwiches the two jacket faces between the window and its glass.
    const selected = planes.filter((l, i) =>
      (custom ? l.type === 'jacket' : i > 0 && i < planes.length - 1) === jacket);
    AtlasSpriteRaster.renderBackground(c, width, height, ...backgroundView(vw, vh), selected,
      l => l.type === 'jacket' ? offline.jacket : image(l.file), jacket);
    if (offline.bgDim) {
      c.globalCompositeOperation = 'source-atop';
      c.fillStyle = 'rgba(0,0,0,' + offline.bgDim / 100 + ')';
      c.fillRect(view.left, view.top, vw, vh);
    }
  }
  const farY = H / 2 - 5.46 * ppu;
  function point(lane, progress) {
    const k = progress;
    return [mid + (lane - 6) * laneWidth * k, farY + (judgeY - farY) * progress];
  }
  function lanes(c) {
    const centerY = H / 2 + 0.8 * ppu;
    if (!sprite(c, 'lane.base', mid, centerY, { size: [2164, 1249] }))
      poly(c, [point(0, 0), point(12, 0), point(12, 1.4), point(0, 1.4)], '#212535df');
    if (!sprite(c, 'lane.dividers', mid, centerY, { size: [2184, 1254] })) {
      for (let i = 0; i <= 12; i++) {
        c.strokeStyle = i === 0 || i === 12 ? '#c4a6f9' : '#ffffff40';
        c.lineWidth = i % 3 === 0 ? 3 : 1;
        c.beginPath();
        c.moveTo(...point(i, 0));
        c.lineTo(...point(i, 1.4));
        c.stroke();
      }
    }
    if (!sprite(c, 'lane.judgeLine', mid, centerY, { position: [0, -229], size: [1583, 84] })) {
      const [left] = point(0, 1),
        [right] = point(12, 1);
      c.fillStyle = '#cba8ff';
      c.fillRect(left, judgeY - 3, right - left, 6);
    }
  }
  function approachDuration() {
    const speed = offline ? offline.scrollSpeed : scrollSpeed;
    return 1000 * (0.35 + 3.65 * (1 - Math.min(1, Math.max(0, (speed - 1) / 11))) ** 1.31);
  }
  function approach(before, span, speed) {
    const raw = 1 - Math.max(0, before) * Math.abs(speed) / span;
    return raw >= 0 && speed !== 0 ? 1.06 ** ((Math.min(raw, 2) - 1) * 45) : 0;
  }
  function notePos(n, t, now, span, lane, width) {
    const scroll = n.scroll || chart?.atlasScroll;
    const afterDamage = n.kind === 'damage' && now > t;
    const speed = scroll ? (afterDamage ? scroll(t, now) : scroll(now, t)) * (n.speedRatio ?? 1) : 1;
    // Geometry for captions can follow a retired hazard beyond the line.
    const p = afterDamage && speed !== 0
      ? 1.06 ** (Math.min(1, (now - t) * Math.abs(speed) / span) * 45)
      : approach(t - now, span, speed);
    const [targetX] = point(lane + width / 2, 1);
    const sx = speed < 0 ? 2 * targetX - mid : mid,
      sy = speed < 0 ? 2 * judgeY - farY : farY;
    const unit = laneWidth * p;
    return { x: sx + (targetX - sx) * p, y: sy + (judgeY - sy) * p, w: unit * width, unit, p };
  }
  function noteKey(n) {
    if (n.kind === 'damage') return 'notes.notes_damage';
    if (n.category === 2) return 'notes.notes_long_among' + (n.critical ? '_crtcl' : '');
    const friction = [4, 6, 8].includes(n.category) || n.kind === 'trace';
    if (friction) return 'notes.notes_' + (n.critical ? 5 : n.category === 8 ? 6 : 4);
    return 'notes.notes_' + (n.critical ? 0 : n.kind === 'flick' ? 3 : n.kind === 'long' ? 1 : 2);
  }
  // noteline.shader keeps the unpressed alpha while interpolating only the two RGB bands.
  const holdTextures = new WeakMap();
  function holdBand(img, rect, critical, pressed, mesh) {
    let cache = holdTextures.get(img);
    if (!cache) holdTextures.set(img, (cache = new Map()));
    const id = [...rect, critical].join(',');
    let band = cache.get(id);
    if (!band) {
      const [x, y, w, h] = rect;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = Math.max(1, Math.round(h / 4));
      const g = canvas.getContext('2d', { willReadFrequently: true });
      function readBand(v) {
        g.clearRect(0, 0, canvas.width, canvas.height);
        g.drawImage(img, x, y + v * h, w, h / 4, 0, 0, canvas.width, canvas.height);
        return g.getImageData(0, 0, canvas.width, canvas.height);
      }
      const base = readBand(critical ? 0.75 : 0.25);
      const active = readBand(critical ? 0.5 : 0);
      band = { canvas, g, base, active, output: g.createImageData(base.width, base.height), mix: -1 };
      cache.set(id, band);
    }
    const mix = Math.round(pressed * 255);
    if (mesh) {
      if (!band.sheet) {
        // Blend both RGB bands on the GPU with the unpressed alpha, as in noteline.shader.
        const sheet = document.createElement('canvas');
        sheet.width = band.base.width;
        sheet.height = band.base.height * 2;
        const g = sheet.getContext('2d', offline ? {willReadFrequently:true} : undefined);
        for (let i = 3; i < band.active.data.length; i += 4) band.active.data[i] = band.base.data[i];
        g.putImageData(band.base, 0, 0);
        g.putImageData(band.active, 0, band.base.height);
        band.sheet = sheet;
      }
      return band.sheet;
    }
    if (band.mix !== mix) {
      const a = band.base.data,
        b = band.active.data,
        out = band.output.data,
        t = mix / 255;
      for (let i = 0; i < out.length; i += 4) {
        for (let k = i; k < i + 3; k++) out[k] = a[k] + (b[k] - a[k]) * t;
        out[i + 3] = a[i + 3];
      }
      band.g.putImageData(band.output, 0, 0);
      band.mix = mix;
    }
    return band.canvas;
  }
  function laneProgress(lineType, f) {
    if (typeof lineType === 'object' && lineType) return nextRushSpan(lineType, f); // NextRUSH connectorEase
    return lineType === 2 ? f * f : lineType === 1 ? 1 - (1 - f) ** 2 : f;
  }
  const solidBand = document.createElement('canvas');
  solidBand.width = 1;
  solidBand.height = 2;
  const solidContext = solidBand.getContext('2d', offline ? {willReadFrequently:true} : undefined);
  solidContext.fillStyle = '#fff';
  solidContext.fillRect(0, 0, 1, 2);
  const white = [1, 1, 1, 1], guideGreen = [97/255, 223/255, 195/255, 129/255],
    guideGold = [249/255, 211/255, 118/255, 156/255];
  function body(c, n, now, span, mesh) {
    const key = n.kind === 'guide' ? 'notes.line.guide' : 'notes.line.long',
      v = slots.get(key),
      img = image(v?.file);
    const start = Math.max(now, n.start),
      end = Math.min(n.end, now + displayLead(n, now, span, false));
    if (end <= start) return;
    const rect = v?.rect || (img && [0, 0, img.naturalWidth || img.width, img.naturalHeight || img.height]);
    const guide = n.kind === 'guide',
      thickness = guide ? 0 : 10.8;
    function sample(t) {
      const f = (t - n.start) / (n.end - n.start),
        k = laneProgress(n.lineType, f);
      const lane = n.lane + (n.endLane - n.lane) * k,
        width = n.width + (n.endWidth - n.width) * k;
      const p = notePos(n, t, now, span, lane, width);
      p.x += (v?.position?.[0] || 0) * p.unit;
      p.y = judgeY + (p.y - judgeY) * (v?.scale?.[1] ?? 1) - (v?.position?.[1] || 0) * p.unit;
      // NoteLineView maps one longitudinal UV range across the entire connected hold.
      p.along = n.hold ? (n.holdIndex + f) / n.hold.segments.length : f;
      p.w = (p.w - thickness * p.p) * (v?.scale?.[0] ?? 1);
      p.f = f;
      return p;
    }
    // NoteLineView uses two 0.4-world-unit borders and stitches their inner edges.
    // The shader maps the borders onto the outer eighths of the texture, independently of lane width.
    const owner = n.hold || n;
    const elapsed = now - owner.start;
    const pressed = !guide && elapsed > 0 && (n.hold?.active ?? true)
      ? 0.5 - 0.5 * Math.cos(elapsed * Math.PI / 250) : 0;
    // NoteLineView multiplies the line texture. Neutral leaves both RGB bands intact.
    const bodyTint = n.segmentStyle > 1 ? palette[n.segmentStyle] : identityTint;
    const source = img && !guide && (bodyTint === identityTint ? {img, rect} : planeSource(img, {rect, color: bodyTint}));
    const band = source ? holdBand(source.img, source.rect, n.segmentCritical ?? owner.critical, pressed, mesh) : null;
    const steps = Math.max(1, Math.ceil((100 * (end - start)) / (n.end - n.start)));
    const tint = band ? white : n.critical ? guideGold : guideGreen;
    // NextRUSH Guides interpolate their authored alpha per vertex (NoteLineView.SampleNativeSegment).
    const native = !band && n.guideTint;
    const tintAt = p => native ? [n.guideTint[0], n.guideTint[1], n.guideTint[2],
      n.guideTint[3] * Math.min(1, Math.max(0, n.guideAlpha[0] + (n.guideAlpha[1] - n.guideAlpha[0]) * p.f))] : tint;
    if (native && !(n.guideAlpha[0] > 0 || n.guideAlpha[1] > 0)) return;
    const edgeScale = 0.4 * ppu * (v?.scale?.[0] ?? 1);
    const mix = Math.round(pressed * 255) / 255;
    const matrix = c.getTransform();
    if (!mesh) {
      c.save();
      c.resetTransform();
      if (!band) c.fillStyle = n.critical ? '#f9d3769c' : '#61dfc381';
    }
    let prev = sample(start);
    for (let i = 1; i <= steps; i++) {
      const cur = sample(i === steps ? end : start + (end - start) * i / steps);
      if (cur.p <= 0) break;
      if (mesh) {
        // Leave a subpixel margin for the GPU's edge rounding at row centers.
        const y0 = prev.y * matrix.d + matrix.f, y1 = cur.y * matrix.d + matrix.f;
        const first = Math.max(0, Math.ceil(Math.min(y0, y1) - 0.51));
        const last = Math.min(c.canvas.height - 1, Math.floor(Math.max(y0, y1) - 0.49));
        if (matrix.b === 0 && first > last) {
          prev = cur;
          continue;
        }
        const l0 = prev.x - prev.w / 2, r0 = prev.x + prev.w / 2;
        const l1 = cur.x - cur.w / 2, r1 = cur.x + cur.w / 2;
        if (band) {
          AtlasEffectSurface.holdStrip(band, mix, tint, prev, cur,
            l0 - prev.p * edgeScale, l0, l1 - cur.p * edgeScale, l1, 0, 0.125);
          AtlasEffectSurface.holdStrip(band, mix, tint, prev, cur, l0, r0, l1, r1, 0.125, 0.875);
          AtlasEffectSurface.holdStrip(band, mix, tint, prev, cur,
            r0, r0 + prev.p * edgeScale, r1, r1 + cur.p * edgeScale, 0.875, 1);
        } else AtlasEffectSurface.holdStrip(solidBand, 0, tintAt(prev), prev, cur, l0, r0, l1, r1, 0, 1, tintAt(cur));
        prev = cur;
        continue;
      }
      // Each shared cross section belongs to just one span, including at fractional canvas scales.
      const first = Math.max(0, Math.round(matrix.d * Math.min(prev.y, cur.y) + matrix.f));
      const last = Math.min(c.canvas.height, Math.round(matrix.d * Math.max(prev.y, cur.y) + matrix.f));
      for (let row = first; row < last; row++) {
        const k = ((row + 0.5 - matrix.f) / matrix.d - prev.y) / (cur.y - prev.y);
        const x = (prev.x + (cur.x - prev.x) * k) * matrix.a + matrix.e;
        const w = (prev.w + (cur.w - prev.w) * k) * matrix.a;
        const left = x - w / 2, right = x + w / 2;
        if (!band) {
          if (native) {
            const [r, g, b, a] = tintAt({f: prev.f + (cur.f - prev.f) * k});
            c.fillStyle = `rgba(${r * 255},${g * 255},${b * 255},${a})`;
          }
          c.fillRect(left, row, w, 1);
          continue;
        }
        const edge = (prev.p + (cur.p - prev.p) * k) * 0.4 * ppu * (v.scale?.[0] ?? 1) * matrix.a;
        // Only the outside silhouette has fractional coverage. Adjacent texture strips share an integer edge.
        const outerLeft = left - edge, outerRight = right + edge;
        const low = Math.min(outerLeft, outerRight), high = Math.max(outerLeft, outerRight);
        const innerLeft = Math.max(low, Math.min(high, Math.round(left)));
        const innerRight = Math.max(low, Math.min(high, Math.round(right)));
        const along = prev.along + (cur.along - prev.along) * k;
        const sy = Math.max(0, Math.min(band.height - 1, (0.9 - 0.8 * along) * band.height - 0.5));
        function strip(u, section, from, to) {
          c.drawImage(band, band.width * u, sy, band.width * section, 1, from, row, to - from, 1);
        }
        strip(0, 0.125, outerLeft, innerLeft);
        strip(0.125, 0.75, innerLeft, innerRight);
        strip(0.875, 0.125, innerRight, outerRight);
      }
      prev = cur;
    }
    if (!mesh) c.restore();
  }
  const noteTextures = new WeakMap();
  const headExtents = new WeakMap();
  const projectedHeads = new WeakMap();
  function drawProjectedHead(c, texture, x, top, w, h, qTop, qBottom) {
    // q changes linearly down the note. Bake its width change in reference pixels;
    // the remaining motion of its center is an affine shear at any lane and depth.
    const maxQ = Math.max(qTop, qBottom);
    if (Math.min(qTop, qBottom) <= 0 || w <= 0 || h <= 0 || maxQ * texture.width > 4096) return false;
    let cached = projectedHeads.get(texture);
    if (!cached || cached.qTop !== qTop || cached.qBottom !== qBottom) {
      const sheet = document.createElement('canvas');
      sheet.width = Math.ceil(texture.width * maxQ) + 2;
      sheet.height = texture.height;
      const g = sheet.getContext('2d', offline ? {willReadFrequently:true} : undefined);
      for (let row = 0; row < sheet.height; row++) {
        const q = qTop + (qBottom - qTop) * (row + 0.5) / sheet.height;
        const width = texture.width * q;
        g.drawImage(texture, 0, row, texture.width, 1, (sheet.width - width) / 2, row, width, 1);
      }
      cached = { qTop, qBottom, sheet };
      projectedHeads.set(texture, cached);
    }
    const sheet = cached.sheet;
    c.save();
    c.transform(w / texture.width, 0, x * (qBottom - qTop) / sheet.height,
      h / sheet.height, mid + x * qTop, top);
    c.drawImage(sheet, -sheet.width / 2, 0);
    c.restore();
    return true;
  }
  function noteHead(c, key, x, y, width, p, measure = false, style = 0) {
    const v = slots.get(key), original = image(v?.file);
    if (!original) return false;
    const rect = v.rect || [0, 0, original.naturalWidth || original.width, original.naturalHeight || original.height];
    const {img, rect: r} = style ? planeSource(original, {rect, color: identityTint, style}) : {img: original, rect};
    // The reference 354×186 note has 100 px sliced caps and 55 px transparent body insets.
    const nominalWidth = width * laneWidth + 110,
      nominalHeight = 186;
    let cache = noteTextures.get(img);
    if (!cache) {
      cache = new Map();
      noteTextures.set(img, cache);
    }
    const density = offline && !measure ? Math.max(1, Math.min(2, Math.ceil(c.getTransform().d))) : 1;
    const id = [...r, width, density].join(',');
    if (!cache.has(id)) {
      const surface = document.createElement('canvas');
      surface.width = Math.min(4096, Math.max(1, Math.ceil(nominalWidth * density)));
      surface.height = nominalHeight * density;
      const edge = (r[2] * 100) / 354,
        caps = Math.min(100 * density, surface.width / 2);
      const g = surface.getContext('2d', offline ? {willReadFrequently:true} : undefined);
      g.drawImage(img, r[0], r[1], edge, r[3], 0, 0, caps, surface.height);
      g.drawImage(img, r[0] + edge, r[1], r[2] - 2 * edge, r[3], caps, 0, surface.width - 2 * caps, surface.height);
      g.drawImage(img, r[0] + r[2] - edge, r[1], edge, r[3], surface.width - caps, 0, caps, surface.height);
      if (cache.size >= 128) cache.clear();
      cache.set(id, surface);
    }
    const texture = cache.get(id),
      size = [nominalWidth * p, nominalHeight * p];
    // note-slide.shader bends each scanline toward the spawn point (LaneDepth = 8.42).
    const sx = v.scale?.[0] ?? 1,
      sy = v.scale?.[1] ?? 1,
      pivot = v.pivot || [0.5, 0.5];
    const cx = x + (v.position?.[0] || 0) * laneWidth * p,
      cy = y - (v.position?.[1] || 0) * laneWidth * p;
    const dx = cx - mid - size[0] * sx * pivot[0],
      top = cy - size[1] * sy * (1 - pivot[1]);
    const qSpan = nominalHeight * sy / (ppu * 8.42);
    const qTop = 1 - (1 - pivot[1]) * qSpan - (v.position?.[1] || 0) * 1.19 / 8.42;
    if (measure) {
      let rows = headExtents.get(texture);
      if (!rows) {
        const g = texture.getContext('2d'), w = texture.width, h = texture.height;
        const pixels = g.getImageData(0, 0, w, h).data;
        rows = [];
        for (let row = 0; row < h; row++) {
          let left = w, right = 0;
          for (let col = 0; col < w; col++) if (pixels[4 * (row * w + col) + 3]) {
            left = Math.min(left, col); right = col + 1;
          }
          if (left < right) rows.push([row / h, (row + 1) / h, left / w, right / w]);
        }
        headExtents.set(texture, rows);
      }
      let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
      for (const [v0, v1, u0, u1] of rows) {
        for (const v of [v0, v1]) {
          const q = Math.max(0.0001, qTop + qSpan * v);
          const x0 = mid + (dx + size[0] * sx * u0) * q, x1 = mid + (dx + size[0] * sx * u1) * q;
          left = Math.min(left, x0, x1); right = Math.max(right, x0, x1);
          const y = top + size[1] * sy * v;
          low = Math.min(low, y); high = Math.max(high, y);
        }
      }
      return rows.length ? {left, right, top: low, bottom: high} : null;
    }
    if (!drawProjectedHead(c, texture, dx + size[0] * sx / 2, top,
      size[0] * sx, size[1] * sy, qTop, qTop + qSpan)) {
      drawHeadRows(c, texture, size, sx, sy, pivot, v, dx, top);
    }
    recordHit(c, key, cx - size[0] * sx * pivot[0], top, size[0] * sx, size[1] * sy,
      v.position || [0, 0], laneWidth * p);
    return true;
  }
  // Unusually large or near-plane-crossing custom sprites retain the exact scanline path.
  function drawHeadRows(c, texture, size, sx, sy, pivot, v, dx, top) {
    const matrix = c.getTransform();
    const deviceTop = matrix.d * top + matrix.f,
      height = matrix.d * size[1] * sy;
    c.save();
    c.resetTransform();
    const first = Math.max(0, Math.round(deviceTop)),
      last = Math.min(c.canvas.height, Math.round(deviceTop + height));
    for (let row = first; row < last; row++) {
      const f = Math.max(0, Math.min(1, (row + 0.5 - deviceTop) / height));
      const ly = ((1 - pivot[1] - f) * 186 * sy) / ppu + (v.position?.[1] || 0) * 1.19;
      const q = Math.max(0.0001, 1 - ly / 8.42);
      const sh = Math.min(texture.height, texture.height / height),
        srcY = Math.max(0, Math.min(texture.height - sh, f * texture.height - sh / 2));
      c.drawImage(
        texture,
        0,
        srcY,
        texture.width,
        sh,
        matrix.a * (mid + dx * q) + matrix.e,
        row,
        matrix.a * size[0] * sx * q,
        1
      );
    }
    c.restore();
  }
  function head(c, n, now, span) {
    if (n.kind === 'damage' && now >= n.start) return;
    const { x, y, w, unit, p } = notePos(n, n.start, now, span, n.lane, n.width),
      h = Math.max(3, unit * 0.68),
      key = noteKey(n);
    if (!p) return;
    function simpleNote(key) {
      const set = builtin.notes;
      const reference = atlasBuiltinSprites['v' + set + ':' + key];
      return sprite(c, key, x, y, { size: reference?.rect.slice(2), factor: p, unit, style: n.style });
    }
    if (n.category === 2) {
      simpleNote(key);
      return;
    }
    if (n.category === 12) return;
    if (!noteHead(c, key, x, y, n.width, p, false, n.style)) {
      const colors = n.critical
        ? ['#fff9ae', '#f5b847']
        : n.kind === 'flick'
          ? ['#ffcaf8', '#f273a7']
          : n.kind === 'long'
            ? ['#dcffe4', '#56d4a7']
            : ['#e7fcff', '#65c9e9'];
      const g = c.createLinearGradient(0, y - h / 2, 0, y + h / 2);
      g.addColorStop(0, colors[0]);
      g.addColorStop(0.5, colors[1]);
      g.addColorStop(0.52, colors[0]);
      g.addColorStop(1, colors[1]);
      poly(
        c,
        [
          [x - w * 0.48, y - h * 0.5],
          [x + w * 0.48, y - h * 0.5],
          [x + w * 0.5, y + h * 0.5],
          [x - w * 0.5, y + h * 0.5]
        ],
        g
      );
    }
    if (n.kind === 'trace' || n.category === 8) {
      const icon = n.critical ? 'crtcl' : n.category === 8 ? 'flick' : 'long';
      simpleNote('notes.notes_friction_among_' + icon);
    }
    if (n.kind === 'flick') {
      // Unity's Mathf.RoundToInt chooses the even width at an exact half lane.
      const lower = Math.floor(n.width);
      const rounded = n.width - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(n.width);
      const k = Math.max(1, Math.min(6, rounded));
      const slant = [1, 2, 4, 5].includes(n.direction),
        down = n.direction >= 3;
      const baseKey = 'notes.notes_flick_arrow_' + (n.critical ? 'crtcl_' : '') +
        '0' + k + (slant ? '_diagonal' : '');
      const dedicated = down && slots.has(baseKey + '_down');
      const arrow = dedicated ? baseKey + '_down' : baseKey;
      const ref = atlasBuiltinSprites['v' + builtin.notes + ':' + baseKey];
      const phase = ((now % 500 + 500) % 500) / 500;
      c.save();
      c.translate(x, y);
      if (down) {
        const distance = ppu * p * (1 - phase);
        const horizontal = n.direction === 4 ? 1 : n.direction === 5 ? -1 : 0;
        c.translate(horizontal * distance, -2 * distance);
      } else {
        if (slant) {
          c.rotate((n.direction === 1 ? -1 : 1) * Math.PI / 6);
          c.scale(n.direction === 1 ? 1 : -1, 1);
        }
        c.translate(0, -2 * ppu * p * phase);
      }
      const positionMatrix = c.getTransform();
      const position = slots.get(arrow)?.position;
      if (position) c.translate(position[0] * unit, -position[1] * unit);
      if (down) {
        // Unity reflects the fallback within the prefab sprite's reference rectangle.
        if (!dedicated) c.translate(0, -ref.rect[3] * (1 - 2 * ref.pivot[1]) * p);
        c.scale(n.direction === 5 ? -1 : 1, dedicated ? 1 : -1);
      } else if (slant) c.rotate(Math.PI / 6);
      c.globalAlpha *= down ? 1 - phase ** 3 : Math.min(1, 2 - 2 * phase);
      sprite(c, arrow, 0, 0, { size: ref.rect.slice(2), pivot: ref.pivot, factor: p, unit, positionMatrix, style: n.style });
      c.restore();
    }
  }
  function pairLine(c, a, b, now, span, previousStrips) {
    const left = notePos(a, a.start, now, span, a.lane, a.width),
      right = notePos(b, b.start, now, span, b.lane, b.width);
    if (!left.p || !right.p) return;
    const key = 'notes.line.simultaneous',
      v = slots.get(key),
      img = image(v?.file);
    if (!img) return;
    const r = v.rect || [0, 0, img.naturalWidth || img.width, img.naturalHeight || img.height];
    const position = v.position || [0, 0],
      scale = v.scale || [1, 1];
    const center = (left.x + right.x) / 2;
    for (const end of [left, right]) {
      end.x = center + (end.x - center) * scale[0] + position[0] * end.unit;
      end.y -= position[1] * end.unit;
      end.h = 0.4 * ppu * end.p * scale[1];
    }
    AtlasSpriteRaster.pairStrip(c, img, r, left, right, previousStrips, Boolean(offline));
    const x = Math.min(left.x, right.x),
      y = Math.min(left.y - left.h / 2, right.y - right.h / 2);
    recordHit(
      c,
      key,
      x,
      y,
      Math.abs(left.x - right.x),
      Math.max(left.y + left.h / 2, right.y + right.h / 2) - y,
      position,
      left.unit
    );
  }
  function digits(c, prefix, text, x, y, factor = 1) {
    const vs = [...text].map(d => slots.get(prefix + d));
    if (!vs.every(v => v && image(v.file))) return false;
    const widths = vs.map(v => (v.advance ?? 102.6) * factor);
    let pen = x - widths.reduce((s, w) => s + w, 0) / 2;
    for (let i = 0; i < text.length; i++) {
      sprite(c, prefix + text[i], pen + widths[i] / 2, y, { factor });
      pen += widths[i];
    }
    return true;
  }
  // NumberView anchors the least significant score/life digit at index zero.
  function numberRow(c, prefix, text, x, y, spacing, scale, cellScale) {
    for (const layer of ['outline', 'digit']) {
      const key = prefix + '.' + layer,
        layout = slots.get(key + '.layout'),
        base = atlasHudPoses[key + '.layout'];
      const [dx, dy] = transform(layout, x, y, base?.[0]);
      c.save();
      c.translate(dx, dy);
      c.scale((layout?.scale?.[0] ?? 1) * scale, (layout?.scale?.[1] ?? 1) * scale);
      const significantDigits = String(Number(text)).length;
      [...text].reverse().forEach((digit, i) => {
        let tint;
        if (prefix === 'hud.score') {
          if (layer === 'outline') tint = [68 / 255, 68 / 255, 102 / 255, 1];
          else if (i >= significantDigits) tint = [0.8, 0.8, 238 / 255, 1];
        }
        sprite(c, key + '.' + digit, -spacing * i, 0, { factor: cellScale, tint });
      });
      c.restore();
    }
  }
  // ScoreView.PlayAddScoreAnimation: a judgement's points slide in from the left of their place beside the score
  // as they fade in over 0.2 s (OutQuad), hold 0.5 s, then vanish. The AddNumber node is shown at scale 1 (its prefab
  // scale is only the hidden state), and NumberView left-aligns the digits after the plus icon's cell, whose renderer
  // the game never enables.
  function addScore(c, text, x, y, elapsed) {
    if (!(elapsed >= 0 && elapsed < 700) || !(Number(text) > 0)) return;
    const t = Math.min(1, elapsed / 200),
      progress = 1 - (1 - t) * (1 - t);
    const ax = x + (progress - 1) * 0.5 * ppu,
      ay = y + 0.289 * ppu;
    for (const layer of ['outline', 'digit']) {
      const key = 'hud.add.' + layer,
        layout = slots.get(key + '.layout'),
        [dx, dy] = transform(layout, ax, ay, atlasHudPoses[key + '.layout']?.[0]);
      const tint = layer === 'outline' ? [68 / 255, 68 / 255, 102 / 255, 1] : undefined;
      c.save();
      c.translate(dx, dy);
      c.scale(...(layout?.scale || [1, 1]));
      c.globalAlpha *= progress;
      [...text].forEach((digit, i) => sprite(c, key + '.' + digit, 0.2 * ppu * (i + 1), 0, { factor: 0.6, tint }));
      c.restore();
    }
  }
  function hud(c, count, total, elapsed, now, layer) {
    count += chart?.atlasGridCount?.(now) || 0;
    total += chart?.atlasGridTotal || 0;
    // The add-score motion has moved by a frame when the judging frame is drawn (see AtlasStageScene.frame).
    if (layer !== 'combo') drawHud(c, count, total, elapsed + 1000 / 60);
    if (layer === 'hud' || autoJudgment === 'auto' || !count) return;
    drawCombo(c, count, elapsed, now);
  }
  // `elapsed` is the time in ms since the newest judgement, whose points slide in beside the score.
  function drawHud(c, count, total, elapsed = Infinity) {
    const scoreOf = n => Math.floor((n * 1000000 + Math.floor(total / 2)) / Math.max(1, total));
    const points = scoreOf(count);
    const score = String(points).padStart(8, '0');
    const sl = slots.get('hud.score.layout'),
      ll = slots.get('hud.life.layout');
    c.save();
    const [sx, sy] = transform(sl, view.left, view.top);
    c.translate(sx, sy);
    c.scale(...(sl?.scale || [1, 1]));
    if (!sprite(c, 'hud.score.base', 0, 0, { position: [350, -65] })) {
      label(c, 'SCORE', 62, 40, 19, '#b8c3da', 'left');
      label(c, score, 62, 82, 46, '#fff', 'left');
    } else {
      const [x, y] = transform(slots.get('hud.score.base'), 0, 0, [350, -65]);
      const progress = points / 1000000;
      const edges = [0, 0.9, 0.95, 0.975, 0.99, 1],
        marks = [0, 0.45, 0.6, 0.75, 0.9, 1],
        rankNames = 'DCBAS';
      let zone = 0;
      while (zone < 4 && progress >= edges[zone + 1]) zone++;
      const fill =
        marks[zone] +
        ((marks[zone + 1] - marks[zone]) * (progress - edges[zone])) / (edges[zone + 1] - edges[zone]);
      sprite(c, 'hud.score.gaugeBase', x, y);
      c.save();
      c.beginPath();
      const gauge = slots.get('hud.score.gauge'),
        gw = gauge?.size?.[0] || 532;
      const [gx, gy] = transform(gauge, x, y, [-266, -10.8]);
      c.rect(gx - (gauge?.pivot?.[0] || 0) * gw, gy - 40, gw * fill, 80);
      c.clip();
      sprite(c, 'hud.score.gauge', x, y);
      c.restore();
      sprite(c, 'hud.score.rankPlate', x, y, { factor: 26.06674 });
      const [rx, ry] = transform(null, x, y, atlasHudPoses['hud.score.rankPlate'][0]);
      for (const k of ['rank', 'rankLabel']) {
        const key = 'hud.score.' + k + '.' + rankNames[zone];
        sprite(c, key, rx, ry, {
          position: k === 'rank' ? [-0.022788, 0.267028] : [-0.01296, -1.47744],
          unit: 26.06674,
          unitY: 35.67265
        });
      }
      for (const rank of 'CBAS') {
        const stem = 'hud.score.marker.' + rank + '.',
          base = slots.get(stem + 'base');
        const [mx, my] = transform(base, x, y, atlasHudPoses[stem + 'base'][0]);
        for (const suffix of ['line', 'label']) {
          const key = stem + suffix,
            v = slots.get(key),
            scale = atlasHudPoses[key][1];
          if (v)
            sprite(c, key, mx, my, { value: { ...v, scale: scale.map((n, i) => n * (v.scale?.[i] ?? 1)) } });
        }
        sprite(c, stem + 'base', x, y);
      }
      numberRow(c, 'hud.score', score, x - 0.0672 * ppu, y + 0.247 * ppu, 0.305 * ppu, 1, 0.94);
      if (count > 0) addScore(c, String(points - scoreOf(count - 1)), x, y, elapsed);
    }
    c.restore();
    c.save();
    const [lx, ly] = transform(ll, view.right, view.top, [-65.88, -65.016]);
    c.translate(lx, ly);
    c.scale(...(ll?.scale || [1, 1]));
    if (!sprite(c, 'hud.life.base', 0, 0, { position: [-170, 0] })) {
      label(c, 'LIFE  1000', -8, 0, 28, '#c4ffec', 'right');
      c.fillStyle = '#83e5bb';
      c.fillRect(-240, 19, 232, 8);
    } else {
      const [x, y] = transform(slots.get('hud.life.base'), 0, 0, [-170, 0]);
      sprite(c, 'hud.life.normal', 0, 0);
      const [gx, gy] = transform(slots.get('hud.life.normal'), 0, 0);
      sprite(c, 'hud.life.normalGauge', gx, gy);
      sprite(c, 'hud.life.icon', 0, 0);
      numberRow(c, 'hud.life', '1000', 0, 0, 0.325 * ppu, 0.63, 1);
      sprite(c, 'hud.life.pause', 0, 0);
    }
    c.restore();
    if (autoJudgment === 'auto') {
      sprite(c, 'hud.auto.label', view.right, view.bottom);
      return;
    }
  }
  function drawCombo(c, count, elapsed, now) {
    const [cx, cy] = transform(comboLayout, mid, H / 2, [671.436, 84.996]);
    c.save();
    c.translate(cx, cy);
    c.scale(...(comboLayout?.scale || [1, 1]));
    const ap = slots.has('combo.ap.label'),
      key = ap ? 'combo.ap.' : 'combo.';
    sprite(c, key + 'label', 0, 0, { position: [2.592, 78.408] });
    const [dx, dy] = comboLayout?.digitsPosition || [0, -19.44];
    const pop = 0.6 + 0.4 * Math.min(1, elapsed / 100);
    digits(c, key + 'digit.', String(count), dx, -dy, pop);
    if (elapsed >= 100 && elapsed < 200) {
      const t = (elapsed - 100) / 100,
        [bx, by] = comboLayout?.burstPosition || [0, -19.44];
      c.save();
      c.globalAlpha = 0.5 * (1 - t);
      digits(c, key + 'digit.', String(count), bx, -by, 1 + t * 0.4);
      c.restore();
    }
    if (ap) {
      const [gx, gy] = comboLayout?.glowPosition || [0, -19.44];
      c.save();
      c.globalAlpha = (1 + Math.sin((now / 1000) * 4.1887903)) / 2;
      digits(c, 'combo.glow.digit.', String(count), gx, -gy, pop);
      sprite(c, 'combo.glow.label', 0, 0);
      c.restore();
    }
    c.restore();
  }
  function sequenceFrame(layer, elapsed) {
    let t = elapsed;
    if (layer.loopFrameRange) {
      const [a, b] = layer.loopFrameRange;
      const duration = n => layer.frames.slice(0, n).reduce((sum, f) => sum + f.durationMs, 0);
      const start = duration(a),
        end = duration(b);
      if (t >= end) t = start + ((t - start) % (end - start));
    }
    return layer.frames.find(f => {
      if (t < f.durationMs) return true;
      t -= f.durationMs;
      return false;
    });
  }
  function resultSequence(c, key, x, y, elapsed) {
    const v = slots.get(key);
    if (v?.kind !== 'sequence') return false;
    c.save();
    c.translate(x + (v.position?.[0] || 0), y - (v.position?.[1] || 0));
    c.scale(...(v.scale || [1, 1]));
    for (const layer of v.layers) {
      const frame = sequenceFrame(layer, elapsed);
      if (frame) sprite(c, key, 0, 0, { value: layer, rect: frame.rect });
    }
    c.restore();
    return true;
  }
  const effectQueue = [];
  // maps: a dynamic stage's screen maps ({ flat, standing, lane } over reference pixels), as HitFxScreenMap.
  function queueEffect(key, lane, elapsed, seed, { width = 1, angle = 0, birthLane, style = 0, maps } = {}) {
    const layers = fxTemplates.get(key);
    if (!layers) return;
    const slot = slots.get(key),
      fx = AtlasHitParticles;
    const opts = fx.options(lane, slot, width, angle);
    opts.style = style;
    opts.palette = palette[style];
    if (slot?.kind === 'sequence') {
      for (const [i, layer] of slot.layers.entries()) {
        const frame = sequenceFrame(layer, elapsed),
          img = image(layer.file);
        if (!img || !frame) continue;
        const [w, h] = layer.size || [1, frame.rect[3] / frame.rect[2]];
        const [x, y] = layer.offset || [0, 0],
          [sx, sy] = layer.scale || [1, 1];
        const pivot = layer.pivot || [0.5, 0.5],
          unit = fx.laneUnit;
        effectQueue.push({
          order: (layers[0]?.order || 0) + i,
          draw(c) {
            // A pack's sequence keeps its own renderers: the game leaves it off the screen map.
            AtlasEffectSurface.warp(c, null);
            c.globalAlpha = 1;
            c.globalCompositeOperation = layers[0]?.additive ? 'lighter' : 'source-over';
            fx.quad(
              c,
              style ? planeSource(img, {rect: frame.rect, color: identityTint, style}) : { img, rect: frame.rect },
              fx.place([x * unit, y * unit, 0], opts, true),
              fx.place([w * sx * unit, 0, 0], opts, false),
              fx.place([0, h * sy * unit, 0], opts, false),
              [0.5 - pivot[0], 0.5 - pivot[1]]
            );
          }
        });
      }
      return;
    }
    opts.laneFloor = key.startsWith('hitFx.lane.');
    if (maps) opts.maps = opts.laneFloor ? { flat: maps.lane, standing: maps.lane } : maps;
    opts.birthLane = birthLane;
    opts.holdBeam = key.endsWith('.hold.aura');
    opts.alignBeam = !slot?.file && /(?:long|flick)(?:\.hold)?\.aura$/.test(key);
    if (opts.holdBeam && opts.alignBeam) fx.alignHold(opts, judgeY);
    for (const [i, layer] of layers.entries()) {
      const file = layer.trail
        ? slots.get(key + '.trail')?.file || 'builtin:tex_note_tail_01_v2.png'
        : slot?.file || 'builtin:tex_note_common_all_v2.png';
      const img = image(file);
      if (!img) continue;
      // Pooled stars and their trails share the prefab seed XOR the burst
      // variation. Fixed-seed lane controllers replay directly without the pool.
      const layerSeed = layer.seed === undefined ? seed + Math.imul(i + 1, 2654435761)
        : opts.laneFloor ? layer.seed : seed ^ layer.seed;
      effectQueue.push({
        order: layer.order,
        draw(c) {
          fx.emit(c, layer, elapsed / 1000, opts, img, particleTile, layerSeed);
        }
      });
    }
  }
  function particleTile(img, rect, color, style) {
    return planeSource(img, { rect, color, style }, particleTints);
  }
  const judgmentCaptions = new Set(['judgment.fast', 'judgment.late', 'judgment.flickMiss']);
  function previewJudgment() {
    if (judgmentCaptions.has(focused)) return 'judgment.great';
    if (focused.startsWith('judgment.')) return focused;
    return 'judgment.' + autoJudgment;
  }
  // ScreenshotDriver exposes two autoplay modes. A different live glyph needs the local canvas.
  function nativeFakePerfect() {
    const perfect = autoJudgment !== 'auto';
    if (mode === 'live' && (judgmentCaptions.has(focused) ||
      previewJudgment() !== (perfect ? 'judgment.perfect' : 'judgment.auto'))) return null;
    return perfect;
  }
  const burstSeeds = new WeakMap();
  const randomWord = new Uint32Array(1);
  let frameNumber = 0;
  function burstSeed(note, now) {
    if (offline) return offline.seeds.get(note);
    let burst = burstSeeds.get(note);
    // Roll once per actual crossing, including a replay. A paused redraw or
    // a seek samples the existing burst at the requested age.
    const crossed = isPlaying && !isSeeking && (lastTime === null ? now === note.start : lastTime < note.start);
    if (!burst || (crossed && burst.frame !== frameNumber)) {
      burst = { seed: crypto.getRandomValues(randomWord)[0], frame: frameNumber };
      burstSeeds.set(note, burst);
    }
    return burst.seed;
  }
  const effectFps = 60;
  function effectAge(start, now) {
    // Unity starts a burst on the first simulation frame that judges the note.
    // Keep the same 60 Hz birth time when scrubbing between reference frames.
    const frame = Math.ceil(start * effectFps / 1000 - 1e-9);
    return Math.max(0, now - frame * 1000 / effectFps);
  }
  function hit(n, now, activeLanes) {
    // A dynamic stage's hit starts on the engine frame that spawned it, with a seed of its own.
    const elapsed = n.maps ? Math.max(0, now - n.start) : effectAge(n.start, now);
    const seed = n.seed ?? burstSeed(n, now);
    const maps = n.maps;
    const center = n.lane + n.width / 2;
    const prefix = 'hitFx.' + (n.critical ? 'critical.' : '');
    if (n.kind === 'guide' || n.width <= 0) return;
    if (n.category === 2 || n.category === 12 || n.kind === 'trace') {
      queueEffect(prefix + (n.kind === 'trace' ? 'trace.aura' : 'tick.aura'), center, elapsed, seed, {style: n.style, maps});
      return;
    }
    // Slot audition previews the matching effect. The autoplay text selector only changes glyphs.
    const judgment = focused.startsWith('judgment.') ? previewJudgment() : '';
    const grade = judgment === 'judgment.great' ? 'great' : judgment === 'judgment.good' ? 'good' : 'perfect';
    const base =
      n.kind === 'tap' ? (n.critical ? 'hitFx.critical' : 'hitFx.normal.' + grade) : prefix + n.kind;
    const laneKey =
      'hitFx.lane.' + (n.critical ? 'critical' : 'normal') + (n.kind === 'flick' ? '.flick' : '');
    // TapEffectView restarts one controller per lane and variant. We visit hits newest first.
    let occupied = activeLanes.get(laneKey) || 0;
    for (let i = Math.max(0, Math.floor(n.lane)); i < Math.min(12, Math.ceil(n.lane + n.width)); i++) {
      const bit = 1 << i;
      if (occupied & bit) continue;
      queueEffect(laneKey, i + 0.5, elapsed, seed + i, {style: n.style, maps});
      occupied |= bit;
    }
    activeLanes.set(laneKey, occupied);
    const count = Math.min(12, Math.ceil(n.width));
    const spacing = n.width / count;
    // TapEffectView.TapAura rents one controller per covered lane, including fractional spans.
    for (let i = 0; i < count; i++)
      queueEffect(base + '.aura', n.lane + (i + 0.5) * spacing, elapsed, seed + i * 7919, {style: n.style, maps});
    queueEffect(base + '.particles', center, elapsed, seed, {style: n.style, maps});
    if (n.kind === 'flick')
      queueEffect(base + '.flash', center, elapsed, seed, {
        width: n.width, maps,
        style: n.style, angle: [0, 15, -15, 180, 165, 195][n.direction] || 0
      });
  }
  // Unity animation clips store Hermite tangents. Infinite tangents are stepped keys.
  function sampleCurve(keys, t, fallback) {
    if (!keys?.length) return fallback;
    const i = keys.findIndex(f => f[0] > t);
    if (i < 0) return keys.at(-1)[1];
    if (!i) return keys[0][1];
    const [a, b] = [keys[i - 1], keys[i]],
      dt = b[0] - a[0],
      k = (t - a[0]) / dt;
    if (a[3] === null || b[2] === null) return a[1];
    return (
      (2 * k ** 3 - 3 * k * k + 1) * a[1] +
      (k ** 3 - 2 * k * k + k) * dt * a[3] +
      (-2 * k ** 3 + 3 * k * k) * b[1] +
      (k ** 3 - k * k) * dt * b[2]
    );
  }
  const resultTrees = new Map();
  const resultDelay = 1000, backdropFade = 200;
  // Failed results have no cue.
  function resultSound(event) {
    if (['clear', 'fullCombo', 'allPerfect'].includes(event)) sound('audio.' + event);
  }
  // BaseLiveController waits 4s after Result; SoloLiveController then fades for 2s.
  const resultHold = 4000, finishFade = 2000;
  const resultDuration = resultDelay + resultHold + finishFade;
  function previewResult(c, now, event, pass) {
    const elapsed = now - resultDelay;
    if (elapsed < 0) {
      resultCuePlayed = false;
      return;
    }
    if (offline || isSeeking || now >= resultDuration) resultCuePlayed = true;
    else if (isPlaying && !resultCuePlayed) {
      resultSound(event);
      resultCuePlayed = true;
    }
    if (pass === 'add') c.globalCompositeOperation = 'destination-out';
    result(c, elapsed, event, pass);
    if (elapsed > resultHold) {
      const t = Math.min(1, (elapsed - resultHold) / finishFade);
      c.save();
      c.globalAlpha = 1 - (1 - t) ** 2;
      c.fillStyle = '#000';
      c.fillRect(view.left, view.top, view.right - view.left, view.bottom - view.top);
      c.restore();
    }
  }
  function result(c, t, event, pass) {
    const stem = 'resultFx.' + event, clip = atlasResultClips[event];
    const fade = Math.min(1, t / backdropFade);
    c.save();
    c.globalAlpha *= 0.5 * Math.sqrt(1 - (1 - fade) ** 2);
    // FrontUIView keeps the backdrop's local scale when a pack replaces its 1×1 world-unit sprite.
    if (!sprite(c, 'resultFx.background', mid, H / 2, { size: [ppu, ppu], prefabScale: [30, 15] })) {
      c.fillStyle = '#000';
      c.fillRect(view.left, view.top, view.right - view.left, view.bottom - view.top);
    }
    c.restore();
    if (t < backdropFade) return;
    t -= backdropFade;
    if (resultSequence(c, stem, mid, H / 2, t)) return;
    const layout = slots.get(stem + '.layout'),
      [x, y] = transform(layout, mid, H / 2);
    if (!resultTrees.has(event)) {
      const nodes = new Map(clip.nodes.map(n => [n.path, n]));
      const sprites = clip.nodes.filter(n => n.key).sort((a, b) => a.order - b.order);
      resultTrees.set(
        event,
        sprites.map(n => {
          const chain = [n];
          while (chain[0].path) {
            const p = chain[0].path.split('/');
            p.pop();
            chain.unshift(nodes.get(p.join('/')));
          }
          return chain;
        })
      );
    }
    c.save();
    c.translate(x, y);
    c.scale(...(layout?.scale || [1, 1]));
    const seconds = t / 1000;
    for (const chain of resultTrees.get(event)) {
      const renderer = chain.at(-1);
      const active = renderer.active?.findLast(([time]) => time <= seconds);
      if ((active && !active[1]) || (renderer.additive && pass === 'over')) continue;
      c.save();
      for (const n of chain) {
        c.translate(
          ppu * sampleCurve(n.px, seconds, n.position[0]),
          -ppu * sampleCurve(n.py, seconds, n.position[1])
        );
        c.rotate(n.rz ? (-sampleCurve(n.rz, seconds, 0) * Math.PI) / 180 : -n.angle);
        c.scale(sampleCurve(n.sx, seconds, n.scale[0]), sampleCurve(n.sy, seconds, n.scale[1]));
        c.globalAlpha *= Math.min(1, Math.max(0, sampleCurve(n.aa, seconds, n.alpha ?? 1)));
      }
      if (renderer.additive) c.globalCompositeOperation = 'lighter';
      if (c.globalAlpha > 0) sprite(c, renderer.key, 0, 0, { tint: renderer.tint });
      c.restore();
    }
    c.restore();
  }
  function syncChart() {
    const next = offline ? offline.chart : currentBeatmap;
    if (chart === next) return;
    chart = next;
    lastTime = null;
    const notes = chart?.atlasNotes || [];
    audioCues = null;
    events = notes.filter(n => !n.hidden);
    feedback = events.filter(n => n.kind !== 'damage');
    lastNoteEnd = events.reduce((end, note) => Math.max(end, note.end, note.start), 0);
    indexedSpan = 0;
    visuals = notes.filter(n => !n.hidden || n.end > n.start);
    enters = new Float64Array(visuals.length);
    earliest = new Float64Array(visuals.length);
    latest = new Float64Array(visuals.length);
  }
  function audioScore() {
    syncChart();
    if (!audioCues) {
      const cues = [];
      for (const n of chart?.atlasNotes || []) {
        if (n.kind === 'damage') {
          if (n.avoidCue && !n.hidden) cues.push({key:'audio.' + n.avoidCue, start:n.start / 1000});
          continue;
        }
        if (!n.hidden) {
          const base = n.kind === 'flick' ? 'flick' : n.kind === 'trace' ? 'trace'
            : n.category === 2 ? 'connect' : 'perfect';
          const key = n.critical ? (base === 'perfect' ? 'critical' : base + 'Critical') : base;
          cues.push({ key: 'audio.' + key, start: n.start / 1000 });
        }
        const hold = n.hold || n;
        if (hold.start !== n.start || hold.category === 7 || !(n.hold ? hold.active : !n.hidden && n.kind !== 'guide')) continue;
        const end = n.hold ? hold.segments.at(-1).end : n.end;
        if (end > n.start) cues.push({
          key: 'audio.' + (hold.kind === 'trace' ? 'trace' : 'long') + (hold.critical ? 'Critical' : ''),
          start: n.start / 1000, end: end / 1000
        });
      }
      audioCues = cues.sort((a, b) => a.start - b.start);
      audioKeys = [...new Set(cues.map(cue => cue.key))];
    }
    return { cues: audioCues, keys: audioKeys, slots, files: project.files };
  }
  function displayLead(n, time, span, backward) {
    return (n.displayLead || chart?.atlasDisplayLead)?.(time, span, n.speedRatio ?? 1, backward) ?? span;
  }
  // A balanced tree over chart order indexes each visual's display interval.
  // Descending traversal preserves draw order and skips whole subtrees, including
  // expired taps behind a hold, on playback and arbitrary seeks alike.
  function indexVisuals(lo, hi, span) {
    const mid = (lo + hi) >>> 1;
    const note = visuals[mid];
    enters[mid] = note.start - displayLead(note, note.start, span, true);
    earliest[mid] = enters[mid];
    latest[mid] = Math.max(note.start, note.end);
    function include(child) {
      earliest[mid] = Math.min(earliest[mid], earliest[child]);
      latest[mid] = Math.max(latest[mid], latest[child]);
    }
    if (lo < mid) include(indexVisuals(lo, mid, span));
    if (mid + 1 < hi) include(indexVisuals(mid + 1, hi, span));
    return mid;
  }
  function collectVisible(lo, hi, now) {
    if (lo >= hi) return;
    const mid = (lo + hi) >>> 1;
    if (now < earliest[mid] || now > latest[mid]) return;
    collectVisible(mid + 1, hi, now);
    if (enters[mid] <= now && now <= Math.max(visuals[mid].end, visuals[mid].start)) visible.push(mid);
    collectVisible(lo, mid, now);
  }
  function upper(notes, t) {
    let lo = 0,
      hi = notes.length;
    while (lo < hi) {
      const i = (lo + hi) >> 1;
      if (notes[i].start <= t) lo = i + 1;
      else hi = i;
    }
    return lo;
  }
  function draw(c, width, height, now, layer, effectPass, resultType) {
    if (!project || !width || !height) return;
    syncChart();
    frameNumber++;
    if (!offline) AtlasNativeTimeline.observe(project, revision, now, mode, resultEvent, nativeFakePerfect(),
      Boolean(draftTexture) || movingSlot);
    hits = [];
    const scale = Math.min(width / W, height / H),
      ox = (width - W * scale) / 2,
      oy = (height - H * scale) / 2;
    c.save();
    c.translate(ox, oy);
    c.scale(scale, scale);
    try {
      view = { left: -ox / scale, top: -oy / scale, right: W + ox / scale, bottom: H + oy / scale };
      if (offline) {
        if (layer === 'background' || layer === 'jacket') {
          offlineBackdrop(c, width, height, layer);
          return;
        }
        if (layer === 'lane') { lanes(c); return; }
      } else {
        backdrop(c, width, height);
        if (mode === 'stage') {
          drawStage(c, now);
          return;
        }
        lanes(c);
      }
      if (resultType) {
        if (layer === 'result') previewResult(c, now, resultType, effectPass);
        else if (layer === 'hud' || layer === 'combo') hud(c, events.length, events.length, Infinity, lastNoteEnd, layer);
        return;
      }
      if (mode === 'result') {
        hud(c, events.length, events.length, Infinity, lastNoteEnd);
        previewResult(c, now, resultEvent);
        return;
      }
      const sustaining = [];
      const span = approachDuration(),
        count = upper(events, now),
        last = events[count - 1];
      const elapsed = last ? now - last.start : Infinity;
      if (layer === 'hud' || layer === 'combo') { hud(c, count, events.length, elapsed, now, layer); return; }
      const hitCount = upper(feedback, now), lastHit = feedback[hitCount - 1];
      if (layer === 'judgment') { drawJudgment(c, lastHit, now - lastHit?.start); return; }
      if (indexedSpan !== span) {
        if (visuals.length) indexVisuals(0, visuals.length, span);
        indexedSpan = span;
      }
      visible.length = 0;
      collectVisible(0, visuals.length, now);
      const bodies = visible.map(i => visuals[i]).filter(n => n.end > now && n.end > n.start);
      // NoteLineView emits each complete bar into the mesh in registration order.
      bodies.sort((a, b) => (a.hold?.start ?? a.start) - (b.hold?.start ?? b.start)
        || (a.hold?.id ?? 0) - (b.hold?.id ?? 0) || a.start - b.start);
      const mesh = (!layer || layer === 'holds') && bodies.length > 0 && AtlasEffectSurface.beginHolds(c);
      try {
        for (const n of bodies) {
          if (!layer || layer === 'holds') body(c, n, now, span, mesh);
          if (n.start <= now && (n.hold ? n.hold.active : !n.hidden && n.kind !== 'guide')) sustaining.push(n);
        }
      } finally {
        if (mesh) AtlasEffectSurface.endHolds(c);
      }
      if (layer === 'holds') return;
      const drawNotes = !layer || layer === 'notes';
      const drawEffects = !layer || layer === 'effects';
      const previousStrips = c.globalAlpha === 1 && c.globalCompositeOperation === 'source-over' ? [] : null;
      for (let j = 0; drawNotes && j < visible.length;) {
        const i = visible[j++], n = visuals[i];
        if (n.start < now) break;
        if (visuals[i - 1]?.start !== n.start && visuals[i + 1]?.start !== n.start) {
          if (!n.hidden) head(c, n, now, span);
          continue;
        }
        // Use the authored endpoints for the simultaneous line, even if a
        // chord contains different speeds and one outer note is off screen.
        let last = i;
        while (visuals[last + 1]?.start === n.start) last++;
        const chord = [];
        for (let k = last; k >= 0 && visuals[k].start === n.start; k--)
          if (!visuals[k].hidden) chord.push(visuals[k]);
        chord.sort((a, b) => a.lane - b.lane);
        // A NextRUSH chart's own SimLines replace the automatic line at their time.
        const authored = chart?.atlasSimLines?.get(n.start);
        if (authored) {
          for (const ids of authored) {
            const ends = ids.map(id => chord.find(member => member.id === id));
            if (ends.every(Boolean)) pairLine(c, ...ends.sort((a, b) => a.lane - b.lane), now, span, previousStrips);
          }
        } else {
          const paired = chord.filter(member => member.kind !== 'damage');
          if (paired.length > 1) pairLine(c, paired[0], paired.at(-1), now, span, previousStrips);
        }
        for (const member of chord) head(c, member, now, span);
        while (j < visible.length && visuals[visible[j]].start === n.start) j++;
      }
      effectQueue.length = 0;
      const activeLanes = new Map();
      for (let i = hitCount - 1; drawEffects && i >= 0 && now - feedback[i].start < hitWindow + 1000 / effectFps; i--)
        hit(feedback[i], now, activeLanes);
      for (const n of sustaining) {
        const owner = n.hold || n;
        const t = laneProgress(n.lineType, (now - n.start) / (n.end - n.start)),
          lane = n.lane + (n.endLane - n.lane) * t,
          width = n.width + (n.endWidth - n.width) * t;
        const center = lane + width / 2,
          critical = n.segmentCritical ?? owner.critical,
          base = 'hitFx.' + (critical ? 'critical.' : '') + 'long.hold.';
        const chain = n.hold?.segments, start = owner.start;
        const seed = burstSeed(owner, now);
        function birthLane(age) {
          const birth = Math.max(start, now - age * 1000);
          const segment = chain ? chain[Math.max(0, upper(chain, birth) - 1)] : n;
          const u = laneProgress(segment.lineType, (birth - segment.start) / (segment.end - segment.start));
          return (
            segment.lane +
            segment.width / 2 +
            (segment.endLane - segment.lane + (segment.endWidth - segment.width) / 2) * u
          );
        }
        const elapsed = effectAge(start, now);
        if (drawEffects) {
          queueEffect(base + 'aura', center, elapsed, seed, { width, birthLane, style: n.segmentStyle });
          queueEffect(base + 'particles', center, elapsed, seed, { birthLane, style: n.segmentStyle });
        }
        if (drawNotes && (owner.category === 1 || owner.category == null))
          head(c, { ...n, category: owner.category, critical, kind: owner.kind,
            style: n.segmentStyle || owner.style, lane, width, start: now }, now, span);
      }
      if (!drawEffects) return;
      c.save();
      try {
        effectQueue.sort((a, b) => a.order - b.order);
        if (effectQueue.length && !AtlasHitParticles.begin(c, effectPass) && effectPass)
          throw new Error('Layered particle output requires WebGL');
        for (const entry of effectQueue) entry.draw(c);
      } finally {
        AtlasHitParticles.end();
        c.restore();
        effectQueue.length = 0;
      }
      if (offline) return;
      drawJudgment(c, lastHit, now - lastHit?.start);
      hud(c, count, events.length, elapsed, now);
      lastTime = isPlaying && !isSeeking ? now : null;
    } finally {
      c.restore();
    }
  }
  // The dynamic stage: the engine's quads over the pack's art, the live's HUD, combo and judgement.
  let stageRenderer, stageAtlas = '';
  function stageArt() {
    const base = image('builtin:next_sekai-' + builtin.notes + '.png');
    if (!base) return null;
    const patches = [];
    for (const slot of [...AtlasNextSekaiLayout.noteSlots, ...AtlasNextSekaiLayout.stageSlots]) {
      // LiveSpriteSkin.TryGetArt: only art a pack group binds replaces the atlas's own.
      const v = owners.has(slot.key) ? slots.get(slot.key) : null;
      if (!v?.file || v.kind === 'sequence') continue;
      const img = image(v.file);
      if (!img) return null;
      const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      let rect = v.rect || [0, 0, w, h];
      // LiveNoteSkin.SliceOf keeps a note slice inside its image.
      if (slot.key.startsWith('notes.'))
        rect = [rect[0], rect[1], Math.min(rect[2], w - rect[0]), Math.min(rect[3], h - rect[1])];
      patches.push({ region: AtlasNextSekaiLayout.region(slot.region), cell: slot.cell, image: img, rect });
    }
    return { base, patches };
  }
  function drawStage(c, now) {
    const vw = view.right - view.left, vh = view.bottom - view.top;
    const status = AtlasStageScene.status;
    const f = status.ready ? AtlasStageScene.frame(now, vw / vh) : null;
    if (!f) {
      label(c, status.error ? '动态舞台载入失败：' + status.error.message : '正在载入动态舞台…', mid, H / 2, 32);
      return;
    }
    stageRenderer ??= AtlasStageRenderer.create();
    if (!stageRenderer) {
      label(c, '动态舞台预览需要 WebGL', mid, H / 2, 32);
      return;
    }
    if (stageAtlas !== revision + ':' + builtin.notes || !stageRenderer.ready) {
      const art = stageArt();
      if (art) {
        stageRenderer.setAtlas(art.base, art.patches);
        stageAtlas = revision + ':' + builtin.notes;
      }
    }
    const batch = f.batch;
    const frameCanvas = stageRenderer.render({ count: batch.count, corners: batch.corners, rects: batch.textureRects,
      colors: batch.colors, order: batch.order, flat: batch.flat, recolor: batch.recolor },
    c.canvas.width, c.canvas.height, vw / vh);
    c.drawImage(frameCanvas, view.left, view.top, vw, vh);
    stageHitEffects(c, f, now, vh);
    // Milliseconds since the newest judged note, as the combo and judgement animate from it.
    const elapsed = f.judged ? now - f.lastHit * 1000 : Infinity;
    drawJudgment(c, f.judged ? { start: now - elapsed } : null, elapsed);
    drawHud(c, f.combo, f.total, f.judged ? now - f.scoredFrom * 1000 : Infinity);
    if (autoJudgment !== 'auto' && f.combo) drawCombo(c, f.combo, elapsed, now);
  }
  // The live's own hit effects where the engine hit its notes (NextSekaiHitEffects): each laid out for the default
  // stage, then carried by its screen map to where the stage put it.
  let stageFit = null;
  function stageHitEffects(c, f, now, vh) {
    const u = vh / 2, G = AtlasSonolusHitEffects.geometry;
    // Engine screen units to the reference frame's pixels, and back.
    const toPixels = [u, 0, mid, 0, -u, H / 2, 0, 0, 1], toEngine = [1 / u, 0, -mid / u, 0, -1 / u, H / 2 / u, 0, 0, 1];
    if (stageFit?.u !== u) {
      // The effect camera's lane lines onto the engine's (NextSekaiHitEffects.RefreshLaneFit): its lanes are a
      // little wider at the line and meet elsewhere.
      const native = [[-6, 0], [-6, 3], [6, 3], [6, 0]].flatMap(([lane, depth]) => {
        const [x, y] = AtlasHitParticles.screenPoint([lane * AtlasHitParticles.laneUnit, 0, depth]);
        return [(x - mid) / u, (H / 2 - y) / u];
      });
      const scale = (view.right - view.left) / vh >= 16 / 9 ? 1 : (view.right - view.left) / vh / (16 / 9);
      const engine = G.laneLineQuad(-6, 6, native[1], native[3], scale, new Float64Array(8));
      stageFit = { u, map: G.map(native, engine, new Float64Array(9)) };
    }
    const tmp = new Float64Array(9);
    const pixels = (h, fit) => {
      const m = fit ? G.multiply(h, stageFit.map, new Float64Array(9)) : h;
      return G.multiply(G.multiply(toPixels, m, tmp), toEngine, new Float64Array(9));
    };
    const offset = f.offset * 1000, hits = f.hitFx.hits;
    effectQueue.length = 0;
    const activeLanes = new Map();
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i], start = h.time * 1000 + offset;
      if (now - start >= hitWindow + 1000 / effectFps) break;
      if (h.view?.u !== u) h.view = {
        ...h, start, u, seed: (Math.imul(h.entity + 1, 2654435761) ^ 0x53454b41) >>> 0,
        category: h.category, kind: h.kind === 'tick' ? 'tap' : h.kind,
        maps: { flat: pixels(h.flat, true), standing: pixels(h.standing, false), lane: pixels(h.laneMap, true) }
      };
      hit(h.view, now, activeLanes);
    }
    for (const hold of f.hitFx.holds) {
      const view = f.hitFx.holdView(hold);
      if (!view) continue;
      const start = hold.time * 1000 + offset, elapsed = Math.max(0, now - start);
      const maps = { flat: pixels(view.standing, true), standing: pixels(view.standing, false) };
      const base = 'hitFx.' + (hold.critical ? 'critical.' : '') + 'long.hold.';
      const seed = (Math.imul(hold.handle, 2654435761) ^ 0x484f4c44) >>> 0;
      const path = hold.path;
      const birthLane = age => {
        const t = (now - age * 1000 - offset) / 1000;
        let i = path.length - 1;
        while (i > 0 && path[i][0] > t) i--;
        return path[i]?.[1] ?? view.center;
      };
      queueEffect(base + 'aura', view.center, elapsed, seed, { width: view.width, birthLane, style: hold.style, maps });
      queueEffect(base + 'particles', view.center, elapsed, seed, { birthLane, style: hold.style, maps });
    }
    if (!effectQueue.length) return;
    c.save();
    try {
      effectQueue.sort((a, b) => a.order - b.order);
      AtlasHitParticles.begin(c, null);
      for (const entry of effectQueue) entry.draw(c);
    } finally {
      AtlasHitParticles.end();
      c.restore();
      effectQueue.length = 0;
    }
  }
  function drawJudgment(c, last, elapsed) {
    if (last && elapsed <= 300) {
      const pop = 1 - (1 - Math.min(1, elapsed / 50)) ** 3;
      const anchorY = H / 2 + 1.17 * ppu;
      // JudgmentView scales each renderer around its own pivot, after positioning it.
      sprite(c, previewJudgment(), mid, anchorY, { factor: pop });
      if (judgmentCaptions.has(focused)) sprite(c, focused, mid, anchorY, { factor: pop });
    }
  }
  function pick(px, py, w, h) {
    const x = (px * canvas.width) / w,
      y = (py * canvas.height) / h;
    return hits.findLast(b => x >= b.left && x <= b.left + b.w && y >= b.top && y <= b.top + b.h);
  }
  function moveSlot(hit, position) {
    if (hit.revision !== revision) return false;
    const group = project.manifest.groups.find(g => g.id === hit.owner);
    const original = group?.slots?.[hit.key];
    if (
      !original ||
      original.kind === 'sequence' ||
      !AtlasSchema.spriteFields(group.category, hit.key).includes('position')
    )
      return false;
    movingSlot = Boolean(position);
    slots.set(hit.key, position ? { ...hit.value, position } : hit.value);
    requestDraw();
    return true;
  }
  function auditionGroup(g) {
    if (g) audition.set(g.category, g.id);
    resolve();
  }
  function preset() {
    audition.clear();
    focused = '';
    resolve();
  }
  function focus(key) {
    focused = key || '';
    requestDraw();
  }
  return {
    draw,
    geometry() {
      const span = approachDuration();
      return Object.freeze({ vanishingPoint: Object.freeze({x: mid, y: farY}), judgeY, laneWidth,
        laneCount: 12, approachMs: span, approach: before => approach(before, span, 1) });
    },
    notePose(n, time) {
      syncChart();
      const span = approachDuration();
      let at = n.start, lane = n.lane, width = n.width, segment = n;
      if (time > at && n.holdRole === 'head' && n.hold?.active && n.category === 1 &&
          time < n.hold.segments.at(-1).end) {
        segment = n.hold.segments[Math.max(0, upper(n.hold.segments, time) - 1)];
        const k = laneProgress(segment.lineType, (time - segment.start) / (segment.end - segment.start));
        lane = segment.lane + k * (segment.endLane - segment.lane);
        width = segment.width + k * (segment.endWidth - segment.width);
        at = time;
      }
      const p = notePos(n, at, time, span, lane, width);
      const key = noteKey(n);
      let bounds;
      if (p.p && n.category !== 2) bounds = noteHead(null, key, p.x, p.y, width, p.p, true);
      else if (p.p) {
        const v = slots.get(key), ref = atlasBuiltinSprites['v' + builtin.notes + ':' + key];
        const [w, h] = (v?.size || ref.rect.slice(2)).map((s, i) => s * (v?.scale?.[i] ?? 1) * p.p);
        const pivot = v?.pivot || [0.5, 0.5];
        const left = p.x + (v?.position?.[0] || 0) * p.unit - w * pivot[0];
        const top = p.y - (v?.position?.[1] || 0) * p.unit - h * (1 - pivot[1]);
        bounds = {left, top, right: left + w, bottom: top + h};
      }
      return { x: bounds ? (bounds.left + bounds.right) / 2 : p.x,
        y: bounds ? (bounds.top + bounds.bottom) / 2 : p.y,
        anchorX: p.x, anchorY: p.y, width: p.w, scale: p.p, bounds: bounds || null,
        visible: Boolean(bounds && bounds.right > 0 && bounds.left < W && bounds.bottom > 0 && bounds.top < H &&
          n.category !== 12 && (n.kind === 'damage' ? time < at : time <= at) && time >= at - displayLead(n, at, span, true)) };
    },
    pick,
    moveSlot,
    image,
    focus,
    textureDraft,
    setProject,
    auditionGroup,
    auditionBuiltin(category) { audition.set(category, null); resolve(); },
    selection,
    preset,
    stopSounds,
    audioScore,
    nativeFakePerfect,
    resultDuration,
    seekResult(ms) { resultCuePlayed = ms >= resultDelay; },
    setAutoJudgment(value) {
      if (focused.startsWith('judgment.')) focused = '';
      autoJudgment = value;
      requestDraw();
    },
    setMode(next, event = 'clear') {
      if (next === mode && event === resultEvent) return;
      resultCuePlayed = false;
      stopSounds();
      mode = next;
      resultEvent = event;
      // The result and the dynamic stage run on the scene's own clock.
      resetSceneTransport(next !== 'live');
      requestDraw();
    },
    // The scene clock's length: the result's, or the dynamic stage level's with a margin after its last note.
    get clockDuration() {
      if (mode !== 'stage') return resultDuration;
      const { ready, end } = AtlasStageScene.status;
      return ready ? Math.ceil((end + 2) * 1000) : 1000;
    },
    get mode() { return mode; },
    source: key => owners.get(key)
  };
}
