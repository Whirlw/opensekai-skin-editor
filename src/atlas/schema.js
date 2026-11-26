// Atlas MaterialPackManifest v1. Keep extension namespaces intact when editing.
const AtlasSchema = (() => {
  const id = /^[a-z][a-z0-9.-]*$/;
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const required = value => typeof value === 'string' && value.trim().length > 0;
  const number = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  const check = (ok, message) => {
    if (!ok) throw new Error(message);
  };

  function path(name) {
    check(
      required(name) &&
        name.length <= 512 &&
        name === name.normalize() &&
        !/[\x00-\x1f\\:"*?<>|]/.test(name) &&
        name
          .split('/')
          .every(
            part =>
              part && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(part)
          ),
      '无效的包内路径：' + name
    );
  }

  function fields(value, allowed) {
    check(object(value), '需要 JSON 对象');
    for (const key of Object.keys(value)) {
      check(allowed.split(' ').includes(key), '未知字段：' + key);
      if (key === 'extensions') check(object(value[key]), 'extensions 必须是对象');
    }
  }

  function vector(value, size, min, max, positive = false) {
    return (
      Array.isArray(value) &&
      value.length === size &&
      value.every(n => number(n, min, max) && (!positive || n > 0))
    );
  }

  function geometry(value) {
    for (const key of [
      'position',
      'offset',
      'digitsPosition',
      'burstPosition',
      'glowPosition',
      'scale',
      'size',
      'pivot',
      'rotation',
      'color'
    ]) {
      if (!(key in value)) continue;
      const ranges = {
        scale: [2, 0, 64, true],
        size: [2, 0, 8192, true],
        pivot: [2, 0, 1],
        rotation: [3, -360, 360],
        color: [4, 0, 1]
      };
      check(vector(value[key], ...(ranges[key] || [2, -8192, 8192])), key + ' 数值越界');
    }
  }

  function media(files, name, type) {
    const asset = files.get(name);
    check(asset && asset.type === type, '找不到 ' + type.toUpperCase() + ' 素材：' + name);
    return asset;
  }

  function rectangle(rect, image, fractional = false) {
    const [w, h] = [image.width, image.height];
    const tol = fractional ? 1e-7 : 0;
    check(
      vector(rect, 4, 0, 2048) &&
        (fractional || rect.every(Number.isInteger)) &&
        rect[2] > 0 &&
        rect[3] > 0 &&
        rect[0] < w &&
        rect[1] < h &&
        rect[0] + rect[2] <= w * (1 + tol) &&
        rect[1] + rect[3] <= h * (1 + tol),
      'rect 超出图片尺寸'
    );
  }

  function sequence(key, slot, files) {
    fields(slot, 'kind layers position scale extensions');
    check(
      slot.kind === 'sequence' &&
        Array.isArray(slot.layers) &&
        slot.layers.length >= 1 &&
        slot.layers.length <= 8,
      '特效序列需要 1–8 层'
    );
    for (const layer of slot.layers) {
      fields(layer, 'file anchor size scale offset pivot frames loopFrameRange extensions');
      geometry(layer);
      const image = media(files, layer.file, 'png');
      const anchor = key.startsWith('resultFx.') || key === 'hitFx.screen.damage' ? 'center' : 'hit';
      if ('anchor' in layer) check(layer.anchor === anchor, 'anchor 应为 ' + anchor);
      check(
        Array.isArray(layer.frames) && layer.frames.length && layer.frames.length <= 256,
        '序列需要 1–256 帧'
      );
      for (const frame of layer.frames) {
        fields(frame, 'rect durationMs');
        rectangle(frame.rect, image);
        check(
          Number.isInteger(frame.durationMs) && number(frame.durationMs, 1, 60000),
          '帧时长应为 1–60000 毫秒'
        );
      }
      if ('loopFrameRange' in layer)
        check(key.includes('.hold.') && range(layer.loopFrameRange, layer.frames.length), '循环帧越界');
    }
  }

  function range(value, end) {
    return vector(value, 2, 0, end) && value.every(Number.isInteger) && value[0] < value[1];
  }

  function spriteFields(category, key) {
    let allowed = 'file rect pivot size scale position';
    if (category === 'hitFx') allowed = key.endsWith('.trail') ? 'file' : 'file scale position';
    if (category === 'notes')
      allowed = key.startsWith('notes.line.') ? 'file scale position' : 'file rect pivot scale position';
    if (category === 'hud')
      allowed = key.endsWith('.ring') ? 'file scale position' : allowed + ' border drawMode';
    if (category === 'resultFx' && key !== 'resultFx.background') {
      allowed = /\.(mesh|particles)$/.test(key) ? 'file' : 'file rect pivot size scale';
    }
    if (category === 'combo' || category === 'judgment') {
      allowed = 'file rect pivot size scale offset';
      if (category === 'judgment' || key.endsWith('.label')) allowed += ' position';
      if (key.startsWith('combo.glow.')) allowed += ' opacity';
      else if (key.includes('.digit.')) allowed += ' advance';
    }
    return allowed;
  }

  function slotValue(category, key, slot, files) {
    check(atlasSlots.get(category).includes(key), '未知槽位 ' + key);
    check(object(slot), '槽位需要对象');
    geometry(slot);
    if (category === 'audio') {
      fields(slot, 'file loopFrames extensions');
      const wave = media(files, slot.file, 'wav');
      if ('loopFrames' in slot)
        check(
          ['audio.long', 'audio.longCritical', 'audio.trace', 'audio.traceCritical'].includes(key) &&
            range(slot.loopFrames, wave.frames),
          '此槽位的循环采样帧无效'
        );
      return;
    }
    if (key.endsWith('.layout')) {
      fields(slot, 'position scale extensions');
      check('position' in slot || 'scale' in slot, '布局需要 position 或 scale');
      return;
    }
    if (
      (category === 'resultFx' && key !== 'resultFx.background' && key.split('.').length === 2) ||
      (category === 'hitFx' && !key.endsWith('.trail') && slot.kind === 'sequence')
    ) {
      sequence(key, slot, files);
      return;
    }
    const allowed = spriteFields(category, key);
    fields(slot, allowed + ' extensions');
    const image = media(files, slot.file, 'png');
    if ('rect' in slot) rectangle(slot.rect, image, category === 'notes');
    if ('border' in slot) {
      const b = slot.border;
      const [, , w, h] = slot.rect || [0, 0, image.width, image.height];
      check(vector(b, 4, 0, 2048) && b[0] + b[2] <= w && b[1] + b[3] <= h, 'border 超出切片范围');
    }
    if ('drawMode' in slot) check(['stretch', 'tile'].includes(slot.drawMode), 'drawMode 无效');
    if ('opacity' in slot) check(number(slot.opacity, 0, 1), 'opacity 超出范围');
    if ('advance' in slot) check(number(slot.advance, 0, 8192) && slot.advance > 0, 'advance 超出范围');
  }

  function background(layer, files, mask = false) {
    const common = 'size scale position pivot rotation depth extensions';
    check(object(layer), '需要背景图层对象');
    if (mask) fields(layer, common + ' file rect cutoff');
    else {
      check(['image', 'jacket'].includes(layer.type), '背景类型应为 image 或 jacket');
      fields(
        layer,
        common + ' type fit color mask flipX flipY' + (layer.type === 'image' ? ' file rect' : '')
      );
    }
    geometry(layer);
    if (mask || layer.type === 'image') {
      const image = media(files, layer.file, 'png');
      if ('rect' in layer) rectangle(layer.rect, image);
    }
    if ('fit' in layer) check(['cover', 'contain'].includes(layer.fit), '图层 fit 无效');
    if ('depth' in layer) check(number(layer.depth, -8192, 8192), 'depth 超出范围');
    if ('cutoff' in layer) check(number(layer.cutoff, 0, 1), 'cutoff 超出范围');
    for (const flag of ['flipX', 'flipY'])
      if (flag in layer) check(typeof layer[flag] === 'boolean', flag + ' 需要布尔值');
    if ('mask' in layer) {
      const masks = Array.isArray(layer.mask) ? layer.mask : [layer.mask];
      check(masks.length >= 1 && masks.length <= 16, '每层允许 1–16 个遮罩');
      masks.forEach(m => background(m, files, true));
    }
  }

  function extensions(root, files, allowOverrides) {
    const ext = root.extensions || {};
    if ('opensekai.metadata' in ext) {
      const meta = ext['opensekai.metadata'];
      fields(meta, 'displayName icon extensions');
      if ('displayName' in meta) check(required(meta.displayName), '资源包名称不能为空');
      if ('icon' in meta) media(files, meta.icon, 'png');
    }
    if (!('opensekai.preset' in ext)) return;
    const preset = ext['opensekai.preset'];
    fields(preset, 'name categories extensions');
    check(required(preset.name) && object(preset.categories), '预设需要名称和 categories');
    for (const [category, config] of Object.entries(preset.categories)) {
      check(Object.hasOwn(atlasCategories, category), '未知预设类别 ' + category);
      fields(
        config,
        'groups builtinSet extensions' + (allowOverrides && category === 'audio' ? ' overrides' : '')
      );
      if ('overrides' in config) {
        check(object(config.overrides), '音效预设 overrides 需要对象');
        for (const [key, source] of Object.entries(config.overrides)) {
          check(
            atlasSlots.get('audio').includes(key) &&
              (source === null ||
                root.groups.some(
                  group =>
                    group.category === 'audio' && group.id === source && Object.hasOwn(group.slots, key)
                )),
            '无效的音效预设逐槽指定：' + key
          );
        }
      }
      if ('builtinSet' in config)
        check(
          ['notes', 'hitFx', 'audio'].includes(category) && [1, 2].includes(config.builtinSet),
          'builtinSet 无效'
        );
      if ('groups' in config) {
        const groups = config.groups;
        check(
          Array.isArray(groups) &&
            new Set(groups).size === groups.length &&
            groups.every(id => root.groups.some(g => g.id === id && g.category === category)),
          '预设引用了重复或无效的资源组'
        );
      }
    }
  }

  function validate(root, files, { allowOverrides = false } = {}) {
    fields(root, 'schemaVersion packId version groups extensions');
    check(root.schemaVersion === 1, '仅支持 schemaVersion 1');
    check(
      required(root.packId) && id.test(root.packId),
      '包 ID 须以小写字母开头，仅含小写字母、数字、点或短横线'
    );
    path(root.packId);
    check(required(root.version), '版本不能为空');
    check(Array.isArray(root.groups) && root.groups.length, '资源包至少需要一个资源组');
    const ids = new Set();
    for (const group of root.groups) {
      check(
        object(group) && required(group.id) && id.test(group.id) && !ids.has(group.id),
        '无效或重复的资源组 ID'
      );
      ids.add(group.id);
      try {
        if ('displayName' in group) check(required(group.displayName), '资源组名称不能为空');
        check(Object.hasOwn(atlasCategories, group.category), '未知资源类别 ' + group.category);
        if (group.category === 'background') {
          fields(group, 'id category displayName layers preferVideo extensions');
          check(
            Array.isArray(group.layers) && group.layers.length && group.layers.length <= 256,
            '背景需要 1–256 个图层'
          );
          if ('preferVideo' in group) check(typeof group.preferVideo === 'boolean', 'preferVideo 需要布尔值');
          group.layers.forEach(layer => background(layer, files));
        } else {
          fields(group, 'id category displayName slots layout templateSet extensions');
          if ('layout' in group) {
            check(group.category === 'combo', 'layout 仅适用于 combo');
            fields(group.layout, 'position scale digitsPosition burstPosition glowPosition');
            geometry(group.layout);
          }
          if ('templateSet' in group)
            check(group.category === 'hitFx' && [1, 2].includes(group.templateSet), 'templateSet 无效');
          check(
            object(group.slots) && (Object.keys(group.slots).length || group.layout),
            '请添加槽位或 COMBO 布局'
          );
          for (const [key, slot] of Object.entries(group.slots)) {
            try {
              slotValue(group.category, key, slot, files);
            } catch (error) {
              throw new Error(key + ' · ' + error.message);
            }
          }
        }
      } catch (error) {
        throw new Error(group.id + ' · ' + error.message);
      }
    }
    extensions(root, files, allowOverrides);
  }

  return { validate, path, check, spriteFields };
})();
