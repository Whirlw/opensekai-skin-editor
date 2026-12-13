// The editor's default mode: the player's built-in art as one complete Atlas v1 pack.
// Atlas sheets are copied whole and sliced with rect, which keeps the ZIP far below its 256 entries.
const AtlasDefaultPack = (() => {
  // Built-in WAVs shipped with the editor. The countdown cue has no built-in sample.
  const builtinAudio =
    'tap perfect great good critical long longCritical connect connectCritical flick flickCritical trace traceCritical clear fullCombo allPerfect';
  // A pack image on these auras turns off the built-in beam alignment, so they stay built-in.
  const alignedBeam = /(?:long|flick)(?:\.hold)?\.aura$/;
  const groupId = category => 'default-' + category.toLowerCase();

  // Atlas v1 rects are whole pixels outside notes. A full-image rect is the default.
  function pixelRect(rect, { width, height }) {
    if (!rect) return undefined;
    const x = Math.max(0, Math.round(rect[0])),
      y = Math.max(0, Math.round(rect[1]));
    const r = [
      x,
      y,
      Math.min(width, Math.round(rect[0] + rect[2])) - x,
      Math.min(height, Math.round(rect[1] + rect[3])) - y
    ];
    return r[0] || r[1] || r[2] !== width || r[3] !== height ? r : undefined;
  }
  const builtinSprite = key => {
    const ref = atlasBuiltinSprites[key] || atlasBuiltinSprites['v1:' + key];
    return ref?.file ? ref : null;
  };
  const stagePiece = key => {
    const stage = AtlasNextSekaiLayout.stageSlots.find(s => s.key === key);
    // The judge-line end border is pack-only.
    return stage && stage.region !== AtlasNextSekaiLayout.piece.JudgeEdge ? stage : null;
  };
  // Whether the slot has a built-in image or sound the editor can copy into a pack.
  function hasBuiltin(category, key) {
    if (category === 'audio') return builtinAudio.split(' ').includes(key.slice('audio.'.length));
    if (category === 'hitFx') return key.endsWith('.trail') || !alignedBeam.test(key);
    if (category === 'background' || key.endsWith('.layout')) return false;
    return Boolean(builtinSprite(key) || (key.startsWith('lane.stage.') && stagePiece(key)));
  }

  // One download session. onProgress(loaded, total) follows the downloads in bytes; total grows as
  // responses arrive. Each built-in source loads once and only referenced copies enter files.
  function session(onProgress) {
    const files = new Map(),
      sources = new Map(),
      sizes = new Map();
    function report(name, loaded, total) {
      sizes.set(name, [loaded, total]);
      let sum = 0,
        all = 0;
      for (const [l, t] of sizes.values()) (sum += l), (all += t);
      onProgress?.(sum, all);
    }
    function load(source) {
      const name = source.replace(/^builtin:/, '');
      if (!sources.has(name))
        sources.set(
          name,
          AtlasImages.bytes(name, (loaded, total) => report(name, loaded, total)).then(bytes =>
            AtlasArchive.asset(name, new Blob([bytes]))
          )
        );
      return sources.get(name);
    }
    async function copy(source, target) {
      const asset = await load(source);
      files.set(target, asset);
      return { path: target, asset };
    }
    const art = source => copy(source, 'art/' + source.replace(/^builtin:/, ''));
    async function crop(source, rect, target) {
      const asset = await load(source);
      const bitmap = await createImageBitmap(asset.blob, ...rect);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      bitmap.close();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      files.set(target, await AtlasArchive.asset(target, blob));
      return target;
    }
    async function sprite(category, key, ref) {
      const allowed = AtlasSchema.spriteFields(category, key).split(' ');
      const slot = {};
      if (allowed.includes('rect')) {
        const { path, asset } = await art(ref.file);
        slot.file = path;
        const rect = pixelRect(ref.rect, asset);
        if (rect) slot.rect = rect;
      } else {
        // notes.line.* take a whole image.
        slot.file = await crop(ref.file, ref.rect, 'art/' + key + '.png');
      }
      for (const field of allowed)
        if (field !== 'file' && field !== 'rect' && ref[field] !== undefined) slot[field] = ref[field];
      return slot;
    }
    // The built-in copy of one slot, or null when the slot has none (see hasBuiltin).
    async function slot(category, key) {
      if (!hasBuiltin(category, key)) return null;
      if (category === 'audio') {
        const name = key.slice('audio.'.length);
        const file = 'audio/se_live_' + name.replace(/[A-Z]/g, c => '_' + c.toLowerCase()) + '.wav';
        return { file: (await copy(file, file)).path };
      }
      // The player's particle templates sample these two textures.
      if (category === 'hitFx')
        return {
          file: (await art(key.endsWith('.trail') ? 'builtin:tex_note_tail_01_v2.png' : 'builtin:tex_note_common_all_v2.png'))
            .path
        };
      // The preview's default note set is MaterialBuiltinSelection's set 1.
      const ref = builtinSprite(key);
      if (ref) return sprite(category, key, ref);
      // The Next SEKAI stage pieces sit in set 1's skin atlas.
      const { x, y, width, height } = AtlasNextSekaiLayout.region(stagePiece(key).region);
      return { file: (await art('builtin:next_sekai-1.png')).path, rect: [x, y, width, height] };
    }
    return { files, copy, slot };
  }

  // The built-in copy of one slot with the files it needs, for an existing pack.
  async function builtinSlot(category, key) {
    const s = session();
    const value = await s.slot(category, key);
    return value && { value, files: s.files };
  }

  async function build(onProgress) {
    const { files, copy, slot } = session(onProgress);
    // Slots resolve in parallel, so every download starts at once; keys keep their catalog order.
    const slotsOf = async keys =>
      Object.fromEntries(
        (await Promise.all(keys.map(async key => [key, await slot(categoryOf(key), key)]))).filter(([, v]) => v)
      );
    const categoryOf = key => key.slice(0, key.indexOf('.'));
    const body = async category => {
      if (category === 'background') {
        const layer = async (value, mask = false) => {
          const { type, file, rect, mask: masks, ...rest } = value;
          const out = mask ? {} : { type };
          if (file) {
            const { path, asset } = await copy(file, file.replace(/^builtin:/, ''));
            out.file = path;
            const r = pixelRect(rect, asset);
            if (r) out.rect = r;
          }
          Object.assign(out, rest);
          if (masks) out.mask = await Promise.all(masks.map(m => layer(m, true)));
          return out;
        };
        return { layers: await Promise.all(atlasJacketScene.map(l => layer(l))) };
      }
      const slots = await slotsOf(atlasSlots.get(category) || []);
      if (!Object.keys(slots).length) return null;
      return category === 'hitFx' ? { templateSet: 1, slots } : { slots };
    };
    const categories = Object.keys(atlasCategories),
      bodies = await Promise.all(categories.map(body));
    const groups = categories.flatMap((category, i) =>
      bodies[i] ? [{ id: groupId(category), displayName: '默认' + atlasCategories[category], category, ...bodies[i] }] : []
    );
    const pack = {
      manifest: {
        schemaVersion: 1,
        packId: 'local.atlas-default',
        version: '1.0.0',
        groups,
        extensions: { 'opensekai.metadata': { displayName: 'Atlas 默认资源包' } }
      },
      files: new Map([...files].sort(([a], [b]) => a.localeCompare(b)))
    };
    AtlasArchive.validate(pack);
    return pack;
  }
  return { build, builtinSlot, hasBuiltin };
})();
