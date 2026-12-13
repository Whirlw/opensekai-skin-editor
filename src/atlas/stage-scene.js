// The dynamic-stage preview scene: one of the Next SEKAI engine's own test levels (the levels OpenSekai's dynamic
// stage play-mode tests play) run by the ported engine with autoplay, drawn with the pack's note and lane.stage art
// over the note set's next_sekai atlas. The clock advances as the native capture's does: 100 ms steps up to 1.5 s
// before the shown time, then frames of 1/60 s, so the browser follows the same path the game's frames are taken on.
//   AtlasStageScene.levels                 [{ name, title }]
//   AtlasStageScene.select(name)           loads the level (and the engine, once); onChange is called when ready
//   AtlasStageScene.level                  the selected level's name
//   AtlasStageScene.status                 { ready, error, title, end (s), first (s) }
//   AtlasStageScene.frame(ms, aspect)      steps to ms of music time; -> { batch, hitFx (AtlasSonolusHitEffects
//                                          tracker), offset (s, music minus engine time), time, combo, total,
//                                          judged, lastHit (s), scoredFrom (s: the start of the frame that judged
//                                          the newest note, where the game's add-score motion starts) }
//   AtlasStageScene.song()                 -> { name, title, bytes, end } for an Atlas song package (native capture)
//   AtlasStageScene.onChange               callback
const AtlasStageScene = (() => {
  const LEVELS = Object.freeze([
    { name: 'arc-test', title: 'Arc Test' },
    { name: 'test', title: 'Test' },
    { name: 'color-demo', title: 'Color Demo' },
    { name: 'easing-demo', title: 'Easing Demo' },
    { name: 'elevation-demo', title: 'Elevation Demo' },
    { name: 'lane-color-demo', title: 'Lane Color Demo' },
    { name: 'mask-notes-test', title: 'Mask Notes Test' },
    { name: 'note-elevation-test', title: 'Note Elevation Test' }
  ]);
  const FAST_FORWARD = 0.1, LEAD = 1.5, FPS = 60;
  // The live's options for an autoplay run with the default settings (NextSekaiLiveController.Begin).
  const OPTIONS = { '#NOTE_SPEED': 6, '#MIRROR': 0, '#EFFECT_AUTO': 1 };
  const local = location.protocol === 'file:' || self.origin === 'null';
  let engineLoad = null, selected = LEVELS[0].name, token = 0;
  let data = null, run = null, error = null;
  const api = { levels: LEVELS, onChange: null };

  async function bytes(path) {
    if (!local) {
      try {
        const response = await fetch('assets/next-sekai/' + path);
        if (response.ok) return new Uint8Array(await response.arrayBuffer());
      } catch { /* The portable bundle also covers a CDN without CORS headers. */ }
    }
    if (!globalThis.atlasNextSekaiData)
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'assets/next-sekai/offline-data.js';
        script.onload = resolve;
        script.onerror = () => reject(new Error('缺少动态舞台引擎数据，请完整解压编辑器 ZIP'));
        document.head.append(script);
      });
    const encoded = globalThis.atlasNextSekaiData?.[path];
    if (!encoded) throw new Error('找不到动态舞台数据：' + path);
    return Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  }

  function engine() {
    engineLoad ??= AtlasSonolusEngine.load(name => bytes(name)).catch(e => {
      engineLoad = null;
      throw e;
    });
    return engineLoad;
  }

  async function load(name) {
    const mine = ++token;
    data = null;
    run = null;
    error = null;
    api.onChange?.();
    try {
      const [e, raw] = await Promise.all([engine(), bytes('levels/' + name + '/level-data.json.gz')]);
      const level = (await AtlasSonolusLevel.load(raw)).playableBy(e);
      const bounds = level.computeNoteBounds(e);
      if (mine !== token) return;
      data = { name, engine: e, level, raw, bounds, title: LEVELS.find(l => l.name === name)?.title || name };
    } catch (e) {
      if (mine !== token) return;
      console.error(e);
      error = e;
    }
    api.onChange?.();
  }

  // The engine's draw calls go to the quad batch; its particle effects are read back into the notes and holds the
  // live's own hit effects play for (AtlasSonolusHitEffects, NextSekaiHitEffects in the game).
  function createRun(aspect) {
    const { engine: e, level } = data;
    const batch = new AtlasSonolusQuadBatch.SonolusQuadBatch(e.spriteNames,
      { ribbonOpacity: 1, defaultStage: !level.hasStages, hideSlotEffects: true });
    const hitFx = AtlasSonolusHitEffects.createTracker(e, aspect);
    const drawn = e.particleEffectNames.map(name => AtlasSonolusHitEffects.kindOf(name || '') !== AtlasSonolusHitEffects.KIND.None);
    let sounds = 1;
    const host = {
      hasSprite: id => batch.hasSprite(id),
      hasEffectClip: () => false,
      hasParticleEffect: id => Boolean(drawn[id]),
      draw: (id, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha) => batch.draw(id, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha),
      playEffect() {},
      playLoopedEffect: () => sounds++,
      stopLoopedEffect() {},
      spawnParticleEffect: (id, x1, y1, x2, y2, x3, y3, x4, y4, duration, loop) =>
        hitFx.spawn(id, [x1, y1, x2, y2, x3, y3, x4, y4], loop),
      moveParticleEffect: (handle, x1, y1, x2, y2, x3, y3, x4, y4) => hitFx.move(handle, [x1, y1, x2, y2, x3, y3, x4, y4]),
      destroyParticleEffect: handle => hitFx.destroy(handle)
    };
    const runtime = new AtlasSonolusRuntime.SonolusPlayRuntime(e, level, host, aspect, OPTIONS);
    runtime.prepare();
    const targets = [];
    for (let i = 0; i < runtime.levelEntityCount; i++) {
      const archetype = e.archetypes[runtime.archetypeOf(i)];
      const beat = archetype ? archetype.importIndex('#BEAT') : -1;
      // The combo counts a scored note at its time (autoplay judges every one Perfect on time).
      if (beat >= 0 && AtlasSonolusLevel.isScoredArchetype(archetype.name))
        targets.push(runtime.beatToTime(runtime.entityData(i, beat)));
    }
    targets.sort((a, b) => a - b);
    return { aspect, runtime, batch, hitFx, targets, autoplay: new AtlasSonolusAutoplay.SonolusAutoplay(runtime),
      time: -Infinity, started: false };
  }

  function step(r, time, delta) {
    const touches = r.autoplay.touches(time, delta);
    r.batch.clear();
    r.batch.setStageDepths(r.runtime);
    r.hitFx.beginFrame(r.runtime, time);
    r.runtime.step(time, delta, touches);
    r.batch.sort();
    r.hitFx.endFrame();
    r.hitFx.prune(time, 3);
    r.time = time;
  }

  function frame(ms, aspect) {
    if (!data) return null;
    const target = Math.round(ms) / 1000 - data.level.bgmOffset;
    if (!run || run.aspect !== aspect || target < run.time - 1e-9) run = createRun(aspect);
    const r = run;
    if (!r.started) {
      // A live starts its clock at the first note's lead-in; earlier times show that first frame.
      const first = data.bounds.hasNotes ? Math.min(0, data.bounds.firstNote - 1) : 0;
      step(r, Math.min(first, target), 0);
      r.started = true;
    }
    const playFrom = Math.max(r.time, target - LEAD);
    let frames = 0;
    while (r.time < target - 1e-9) {
      const from = r.time;
      const next = from < playFrom - 1e-9 ? Math.min(from + FAST_FORWARD, playFrom)
        : Math.min(target, Math.max(from + 0.001, playFrom + ++frames / FPS));
      const before = upper(r.targets, from);
      step(r, next, next - from);
      // A motion the judgement starts runs a whole frame before the frame is drawn (the motion clock ticks after
      // gameplay), so it has already moved by the frame's length.
      if (upper(r.targets, next) > before) r.scoredFrom = from;
    }
    const judged = upper(r.targets, r.time);
    return { batch: r.batch, hitFx: r.hitFx, offset: data.level.bgmOffset, time: r.time, combo: judged,
      total: r.targets.length, judged,
      lastHit: judged ? r.targets[judged - 1] + data.level.bgmOffset : -Infinity,
      scoredFrom: judged ? (r.scoredFrom ?? r.targets[judged - 1]) + data.level.bgmOffset : -Infinity };
  }
  function upper(sorted, value) {
    let lo = 0, hi = sorted.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (sorted[m] <= value) lo = m + 1; else hi = m;
    }
    return lo;
  }

  function select(name) {
    if (!LEVELS.some(l => l.name === name)) throw new Error('未知的动态舞台关卡：' + name);
    selected = name;
    return load(name);
  }

  api.select = select;
  api.frame = frame;
  api.reset = () => { run = null; };
  api.song = () => {
    if (!data) throw new Error('动态舞台关卡尚未载入');
    return { name: data.name, title: data.title, bytes: data.raw, end: data.bounds.lastNote + data.level.bgmOffset };
  };
  // Getters stay live (Object.assign would copy their first values).
  Object.defineProperties(api, {
    level: { get: () => selected },
    status: {
      get: () => ({ ready: Boolean(data), error, title: data?.title ?? LEVELS.find(l => l.name === selected)?.title,
        first: data?.bounds.hasNotes ? data.bounds.firstNote : 0,
        end: data?.bounds.hasNotes ? data.bounds.lastNote + data.level.bgmOffset : 0 })
    }
  });
  return api;
})();
