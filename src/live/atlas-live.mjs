export const liveLayerOrder = Object.freeze(['background', 'jacket', 'lane', 'holds', 'notes',
  'effects', 'judgment', 'combo', 'hud']);
const resultLayers = ['background', 'jacket', 'lane', 'combo', 'hud', 'result'];

export async function createAtlasLive({assetsBase = new URL('.', import.meta.url), pack = null,
  chart, jacket = null, scrollSpeed = 6, bgDim = 0, judgment = 'perfect'} = {}) {
  if (!Number.isFinite(scrollSpeed) || !Number.isFinite(bgDim)) throw new TypeError('Invalid speed or dim');
  const base = new URL(assetsBase, import.meta.url);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const timing = parseLiveScore(chart);
  let project = pack == null ? {manifest: {groups: []}, files: new Map()}
    : await AtlasArchive.read(pack instanceof Blob ? pack : new Blob([pack]));
  const images = new Map(), seeds = new WeakMap(), sourceNotes = new WeakMap();
  const notes = Object.freeze(timing.notes.filter(n => !n.hidden && n.category !== 12).map(n => {
    const head = Object.freeze({ id: n.id, start: n.start,
      end: n.holdRole === 'head' && n.hold ? n.hold.segments.at(-1).end : n.end,
      lane: n.lane, width: n.width, kind: n.kind, holdRole: n.holdRole,
      critical: n.critical, direction: n.direction });
    sourceNotes.set(head, n);
    return head;
  }));
  timing.notes.forEach((n, i) => {
    const seed = Math.imul(i + 1, 0x9e3779b1) >>> 0;
    seeds.set(n, seed);
    if (n.hold && !seeds.has(n.hold)) seeds.set(n.hold, seed);
  });
  const offline = {chart: {atlasNotes: timing.notes, atlasScroll: timing.scroll, atlasDisplayLead: timing.displayLead,
    atlasGridCount: timing.gridCount, atlasGridTotal: timing.gridTotal,
    atlasSimLines: timing.simLines}, scrollSpeed,
    bgDim: Math.max(0, Math.min(100, bgDim)), jacket, images, seeds};
  let surface = createAtlasEffectSurface(), scene, scratch, gpuScratch;
  const staticPlates = new Map();
  function dispose() {
    staticPlates.clear();
    surface?.dispose();
    for (const bitmap of images.values()) bitmap.close();
    images.clear();
    scene = surface = scratch = gpuScratch = project = offline.chart = offline.jacket = null;
    for (const note of notes) sourceNotes.delete(note);
  }
  try {
    const assets = builtinImageFiles.map(name => ['builtin:' + name, new URL(name, base)]);
    for (const [name, asset] of project.files) if (asset.type === 'png') assets.push([name, asset.blob]);
    // Wait for all decoders even on failure, so disposal owns every successful bitmap.
    const loads = await Promise.allSettled(assets.map(async ([key, source]) => {
      if (source instanceof URL) {
        const response = await fetch(source);
        if (!response.ok) throw new Error('Cannot load ' + source + ' (' + response.status + ')');
        source = await response.blob();
      }
      images.set(key, await createImageBitmap(source, {premultiplyAlpha:'premultiply'}));
    }));
    const failed = loads.find(x => x.status === 'rejected');
    if (failed) throw failed.reason;
    scene = createAtlasScene(surface, createAtlasHitParticles(surface), createAtlasSpriteRaster(), offline);
    scene.setProject(project);
    if (!['perfect','great','good','auto'].includes(judgment)) throw new Error('Unknown judgment: ' + judgment);
    scene.setAutoJudgment(judgment);
    // A GL blit can change Chromium's 2D sampling backend mid-frame. Keep
    // the 2D sprite plate separate from the GPU hold and particle plate.
    scratch = document.createElement('canvas').getContext('2d', {willReadFrequently:true});
    gpuScratch = document.createElement('canvas').getContext('2d');
  } catch (err) { dispose(); throw err; }

  function ready() { if (!scene) throw new Error('AtlasLive instance disposed'); }
  function visit(width, height, time, options, visitor, resultType) {
    ready();
    if (!Number.isFinite(time)) throw new TypeError('timeMs must be finite');
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
      throw new RangeError('Canvas dimensions must be positive integers');
    for (const {canvas} of [scratch, gpuScratch]) {
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
    }
    const layers = options.layers || {};
    for (const key of resultType ? resultLayers : liveLayerOrder) {
      const enabled = layers[key] ?? (key === 'jacket' ? layers.background ?? true : true);
      if (!enabled) continue;
      if (key === 'background' || key === 'jacket' || key === 'lane') {
        let cached = staticPlates.get(key);
        if (!cached || cached.width !== width || cached.height !== height) {
          cached = document.createElement('canvas');
          cached.width = width;
          cached.height = height;
          scene.draw(cached.getContext('2d', {willReadFrequently:true}), width, height, time, key);
          staticPlates.set(key, cached);
        }
        visitor(cached, key, 'source-over');
        continue;
      }
      const split = key === 'effects' || key === 'result';
      const passes = split ? ['over', 'add'] : ['over'];
      for (const pass of passes) {
        const target = key === 'effects' || key === 'holds' ? gpuScratch : scratch;
        target.clearRect(0, 0, width, height);
        scene.draw(target, width, height, time, key, split ? pass : undefined, resultType);
        visitor(target.canvas, key, pass === 'add' ? 'lighter' : 'source-over');
      }
    }
  }
  function draw(ctx, time, options = {}, resultType) {
    ready();
    ctx.save();
    try {
      ctx.resetTransform();
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      ctx.shadowColor = 'transparent';
      const {width, height} = ctx.canvas;
      if (options.clear !== false) ctx.clearRect(0, 0, width, height);
      visit(width, height, time, options, (plate, key, blend) => {
        ctx.globalCompositeOperation = blend;
        ctx.drawImage(plate, 0, 0);
      }, resultType);
    } finally { ctx.restore(); }
  }
  return Object.freeze({
    draw, notes, geometry: scene.geometry(), dispose,
    renderLayers(width, height, time, options, visitor) { visit(width, height, time, options, visitor); },
    notePose(note, time) {
      ready();
      const source = sourceNotes.get(note);
      if (!source || !Number.isFinite(time)) throw new TypeError('Expected an instance note and finite timeMs');
      return scene.notePose(source, time);
    },
    audioCues() { ready(); return scene.audioScore().cues.map(cue => ({...cue})); },
    setGroup(category, id) {
      ready();
      if (id === null && Object.hasOwn(atlasCategories, category)) scene.auditionBuiltin(category);
      else {
        const group = project.manifest.groups.find(g => g.category === category && g.id === id);
        if (!group) throw new Error('Unknown group: ' + category + '/' + id);
        scene.auditionGroup(group);
      }
      staticPlates.clear();
    },
    drawResult(ctx, time, event = 'allPerfect', options = {}) {
      if (!Object.hasOwn(atlasResultClips, event)) throw new Error('Unknown result: ' + event);
      draw(ctx, time, options, event);
    }
  });
}
