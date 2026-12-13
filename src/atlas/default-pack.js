// The editor's default mode: the player's built-in art as one complete Atlas v1 pack.
// Atlas sheets are copied whole and sliced with rect, which keeps the ZIP far below its 256 entries.
const AtlasDefaultPack = (() => {
  // Built-in WAVs shipped with the editor. The countdown cue has no built-in sample.
  const builtinAudio =
    'tap perfect great good critical long longCritical connect connectCritical flick flickCritical trace traceCritical clear fullCombo allPerfect';
  // A pack image on these auras turns off the built-in beam alignment, so they stay built-in.
  const alignedBeam = /(?:long|flick)(?:\.hold)?\.aura$/;
  const groupId = category => 'default-' + category.toLowerCase();

  // onProgress(loaded, total) follows the downloads in bytes; total grows as responses arrive.
  async function build(onProgress) {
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
    // Loads each built-in source once. Only referenced copies enter the pack.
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

    // Slots resolve in parallel, so every download starts at once; keys keep their catalog order.
    const slotsOf = async (keys, make) =>
      Object.fromEntries(
        (await Promise.all(keys.map(async key => [key, await make(key)]))).filter(([, slot]) => slot)
      );
    const body = async category => {
      const keys = atlasSlots.get(category) || [];
      if (category === 'audio')
        return {
          slots: await slotsOf(keys, async key => {
            const name = key.slice('audio.'.length);
            if (!builtinAudio.split(' ').includes(name)) return null;
            const file = 'audio/se_live_' + name.replace(/[A-Z]/g, c => '_' + c.toLowerCase()) + '.wav';
            return { file: (await copy(file, file)).path };
          })
        };
      if (category === 'hitFx')
        // The player's particle templates sample these two textures.
        return {
          templateSet: 1,
          slots: await slotsOf(keys, async key => {
            if (key.endsWith('.trail')) return { file: (await art('builtin:tex_note_tail_01_v2.png')).path };
            if (alignedBeam.test(key)) return null;
            return { file: (await art('builtin:tex_note_common_all_v2.png')).path };
          })
        };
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
      // The preview's default note set is MaterialBuiltinSelection's set 1.
      const slots = await slotsOf(keys, async key => {
        const ref = atlasBuiltinSprites[key] || atlasBuiltinSprites['v1:' + key];
        if (ref?.file) return sprite(category, key, ref);
        if (!key.startsWith('lane.stage.')) return null;
        // The Next SEKAI stage pieces sit in set 1's skin atlas. The judge-line end border is pack-only.
        const stage = AtlasNextSekaiLayout.stageSlots.find(s => s.key === key);
        if (stage.region === AtlasNextSekaiLayout.piece.JudgeEdge) return null;
        const { x, y, width, height } = AtlasNextSekaiLayout.region(stage.region);
        return { file: (await art('builtin:next_sekai-1.png')).path, rect: [x, y, width, height] };
      });
      return Object.keys(slots).length ? { slots } : null;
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
  return { build };
})();
