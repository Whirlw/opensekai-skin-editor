// The editor's default mode: the player's built-in art as one complete Atlas v1 pack.
// Atlas sheets are copied whole and sliced with rect, which keeps the ZIP far below its 256 entries.
const AtlasDefaultPack = (() => {
  // Built-in WAVs shipped with the editor. The countdown cue has no built-in sample.
  const builtinAudio =
    'tap perfect great good critical long longCritical connect connectCritical flick flickCritical trace traceCritical clear fullCombo allPerfect';
  // A pack image on these auras turns off the built-in beam alignment, so they stay built-in.
  const alignedBeam = /(?:long|flick)(?:\.hold)?\.aura$/;
  const groupId = category => 'default-' + category.toLowerCase();

  async function build() {
    const files = new Map(),
      sources = new Map();
    // Loads each built-in source once. Only referenced copies enter the pack.
    function load(source) {
      const name = source.replace(/^builtin:/, '');
      if (!sources.has(name))
        sources.set(
          name,
          AtlasImages.bytes(name).then(bytes => AtlasArchive.asset(name, new Blob([bytes])))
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

    const groups = [];
    const add = (category, body) =>
      groups.push({ id: groupId(category), displayName: '默认' + atlasCategories[category], category, ...body });
    for (const category of Object.keys(atlasCategories)) {
      const keys = atlasSlots.get(category) || [];
      const slots = {};
      if (category === 'audio') {
        for (const key of keys) {
          const name = key.slice('audio.'.length);
          if (!builtinAudio.split(' ').includes(name)) continue;
          const file = 'audio/se_live_' + name.replace(/[A-Z]/g, c => '_' + c.toLowerCase()) + '.wav';
          slots[key] = { file: (await copy(file, file)).path };
        }
        add(category, { slots });
      } else if (category === 'hitFx') {
        // The player's particle templates sample these two textures.
        for (const key of keys) {
          if (key.endsWith('.trail')) slots[key] = { file: (await art('builtin:tex_note_tail_01_v2.png')).path };
          else if (!alignedBeam.test(key))
            slots[key] = { file: (await art('builtin:tex_note_common_all_v2.png')).path };
        }
        add(category, { templateSet: 1, slots });
      } else if (category === 'background') {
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
        add(category, { layers: await Promise.all(atlasJacketScene.map(l => layer(l))) });
      } else {
        // The preview's default note set is MaterialBuiltinSelection's set 1.
        for (const key of keys) {
          const ref = atlasBuiltinSprites[key] || atlasBuiltinSprites['v1:' + key];
          if (ref?.file) slots[key] = await sprite(category, key, ref);
          else if (key.startsWith('lane.stage.')) {
            // The Next SEKAI stage pieces sit in set 1's skin atlas. The judge-line end border is pack-only.
            const stage = AtlasNextSekaiLayout.stageSlots.find(s => s.key === key);
            if (stage.region === AtlasNextSekaiLayout.piece.JudgeEdge) continue;
            const { x, y, width, height } = AtlasNextSekaiLayout.region(stage.region);
            slots[key] = { file: (await art('builtin:next_sekai-1.png')).path, rect: [x, y, width, height] };
          }
        }
        if (Object.keys(slots).length) add(category, { slots });
      }
    }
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
