const AtlasArchive = (() => {
  const originals = new WeakMap();
  const MiB = 1024 * 1024;
  const check = AtlasSchema.check;
  const preserveSignedZero = (_, value) =>
    Object.is(value, -0) && JSON.rawJSON ? JSON.rawJSON('-0') : value;
  const pretty = object => JSON.stringify(object, preserveSignedZero, 2) + '\n';

  function parseJson(text) {
    const value = JSON.parse(text);
    // JSON.parse alone silently replaces duplicate keys, including escaped spellings.
    const objects = [];
    for (const match of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"\s*:?|[{}]/g)) {
      const token = match[0];
      if (token === '{') objects.push(new Set());
      else if (token === '}') objects.pop();
      else if (token.endsWith(':')) {
        const key = JSON.parse(token.slice(0, -1));
        check(!objects.at(-1).has(key), '重复的 JSON 字段：' + key);
        objects.at(-1).add(key);
      }
    }
    return value;
  }

  function pngInfo(v) {
    const end = v.byteLength - 12;
    check(
      end >= 33 &&
        v.getUint32(0) === 0x89504e47 &&
        v.getUint32(4) === 0x0d0a1a0a &&
        v.getUint32(8) === 13 &&
        v.getUint32(12) === 0x49484452 &&
        !v.getUint32(end) &&
        v.getUint32(end + 4) === 0x49454e44 &&
        v.getUint32(end + 8) === 0xae426082,
      'PNG 文件不完整'
    );
    const width = v.getUint32(16),
      height = v.getUint32(20);
    const depth = v.getUint8(24),
      color = v.getUint8(25);
    check(width && height && width <= 2048 && height <= 2048, 'PNG 每边须为 1–2048 像素');
    check(
      ([0, 3].includes(color) && [1, 2, 4, 8].includes(depth)) || ([2, 4, 6].includes(color) && depth === 8),
      'PNG 不支持此色深'
    );
    return { type: 'png', width, height };
  }

  function wavInfo(v) {
    const u32 = offset => v.getUint32(offset, true);
    const u16 = offset => v.getUint16(offset, true);
    check(
      v.byteLength >= 12 &&
        v.getUint32(0) === 0x52494646 &&
        u32(4) === v.byteLength - 8 &&
        v.getUint32(8) === 0x57415645,
      '需要 RIFF WAVE 文件'
    );
    let channels, rate, dataSize;
    for (let i = 12; i < v.byteLength; ) {
      check(i + 8 <= v.byteLength, 'WAV 块头不完整');
      const tag = v.getUint32(i),
        size = u32(i + 4);
      const end = i + 8 + size + (size % 2);
      check(end <= v.byteLength, 'WAV 块越界');
      if (tag === 0x666d7420) {
        check(!channels && size >= 16 && u16(i + 8) === 1, '需要单个 PCM fmt 块');
        channels = u16(i + 10);
        rate = u32(i + 12);
        check(
          [1, 2].includes(channels) &&
            [44100, 48000].includes(rate) &&
            u32(i + 16) === rate * channels * 2 &&
            u16(i + 20) === channels * 2 &&
            u16(i + 22) === 16,
          '需要 44.1 或 48 kHz、16 位、单声道或双声道 PCM WAV'
        );
      } else if (tag === 0x64617461) {
        check(!dataSize && size, '需要单个非空 WAV data 块');
        dataSize = size;
      }
      i = end;
    }
    check(channels && dataSize && dataSize % (channels * 2) === 0, 'WAV 缺少完整采样帧');
    return { type: 'wav', rate, channels, frames: dataSize / (channels * 2) };
  }

  async function asset(name, blob) {
    AtlasSchema.path(name);
    check(blob.size <= 8 * MiB, name + ' 超过 8 MiB');
    check(/\.(wav|png)$/i.test(name), '仅支持 PNG 或 WAV：' + name);
    const v = new DataView(await blob.arrayBuffer());
    try {
      const info = /\.wav$/i.test(name) ? wavInfo(v) : pngInfo(v);
      const typed = blob.slice(0, blob.size, info.type === 'png' ? 'image/png' : 'audio/wav');
      if (info.type === 'png' && typeof createImageBitmap === 'function') {
        const image = await createImageBitmap(typed);
        image.close();
      }
      return { ...info, blob: typed };
    } catch (error) {
      throw new Error(name + ' · ' + error.message);
    }
  }

  function checkEntries(entries) {
    check(entries.length <= 256, 'ZIP 最多容纳 256 项');
    const paths = new Map(),
      explicit = new Set();
    let total = 0;
    for (const { name, size, dir } of entries) {
      AtlasSchema.path(name);
      check(!explicit.has(name), '重复 ZIP 路径：' + name);
      explicit.add(name);
      let prefix = '';
      const parts = name.split('/');
      parts.forEach((part, i) => {
        prefix += (i ? '/' : '') + part;
        const key = prefix.toUpperCase(),
          directory = i < parts.length - 1 || dir;
        const previous = paths.get(key);
        check(
          !previous || (previous.name === prefix && previous.dir === directory),
          'ZIP 路径冲突：' + prefix
        );
        paths.set(key, { name: prefix, dir: directory });
      });
      total += size;
      const limit = dir ? 0 : name === 'pack.json' ? 256 * 1024 : 8 * MiB;
      check(size <= limit && total <= 64 * MiB, '资源包超过大小限制：' + name);
      if (!dir) check(name === 'pack.json' || /\.(png|wav)$/i.test(name), '包内文件类型无效：' + name);
    }
    check(
      paths.get('PACK.JSON')?.name === 'pack.json' && !paths.get('PACK.JSON').dir,
      'ZIP 根目录缺少 pack.json'
    );
  }

  function unpackEntry(entry, size) {
    // Bound actual output too, before collecting chunks into a Blob.
    return new Promise((resolve, reject) => {
      const chunks = [];
      let count = 0;
      const stream = entry.internalStream('uint8array');
      stream.on('data', chunk => {
        count += chunk.length;
        if (count > size) {
          stream.pause();
          reject(new Error(entry.name + ' 的解压大小与 ZIP 目录不符'));
        } else chunks.push(chunk);
      });
      stream.on('error', reject);
      stream.on('end', () =>
        count === size ? resolve(new Blob(chunks)) : reject(new Error(entry.name + ' 的数据不完整'))
      );
      stream.resume();
    });
  }

  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  // Slots outside the catalog, e.g. voice cues the game has since removed.
  function unknownSlots(manifest) {
    const found = [];
    for (const group of Array.isArray(manifest?.groups) ? manifest.groups : []) {
      const known = isObject(group) && atlasSlots.get(group.category);
      if (!known || !isObject(group.slots)) continue;
      for (const key of Object.keys(group.slots)) if (!known.includes(key)) found.push({ group, key });
    }
    const audio = manifest?.extensions?.['opensekai.preset']?.categories?.audio;
    if (isObject(audio?.overrides))
      for (const key of Object.keys(audio.overrides))
        if (!atlasSlots.get('audio').includes(key)) found.push({ preset: audio, key });
    return found;
  }
  function fileRefs(value, refs = new Set()) {
    if (!value || typeof value !== 'object') return refs;
    if (typeof value.file === 'string') refs.add(value.file);
    for (const [key, child] of Object.entries(value)) if (key !== 'extensions') fileRefs(child, refs);
    return refs;
  }
  // Removes the slots, groups left empty with their preset references, and files only they used.
  function dropUnknown(manifest, files, found) {
    const emptied = new Set(),
      released = new Set();
    for (const { group, preset, key } of found) {
      if (preset) {
        delete preset.overrides[key];
        continue;
      }
      fileRefs(group.slots[key], released);
      delete group.slots[key];
      if (!Object.keys(group.slots).length && !group.layout) emptied.add(group);
    }
    if (emptied.size) {
      const ids = new Set([...emptied].map(g => g.id));
      manifest.groups = manifest.groups.filter(g => !emptied.has(g));
      for (const config of Object.values(manifest.extensions?.['opensekai.preset']?.categories || {})) {
        if (Array.isArray(config?.groups)) config.groups = config.groups.filter(id => !ids.has(id));
        if (isObject(config?.overrides))
          for (const [key, source] of Object.entries(config.overrides)) if (ids.has(source)) delete config.overrides[key];
      }
    }
    const kept = fileRefs(manifest.groups);
    kept.add(manifest.extensions?.['opensekai.metadata']?.icon);
    for (const name of released) if (!kept.has(name)) files.delete(name);
  }

  // confirmUnknown(labels) decides whether unknown slots are dropped. Declining cancels the import (null).
  async function read(file, confirmUnknown) {
    check(file.size <= 65 * MiB, '资源包 ZIP 超过 65 MiB');
    const bytes = await file.arrayBuffer();
    const view = new DataView(bytes);
    let eocd = bytes.byteLength - 22;
    const first = Math.max(0, eocd - 65535);
    while (
      eocd >= first &&
      (view.getUint32(eocd, true) !== 0x06054b50 ||
        eocd + 22 + view.getUint16(eocd + 20, true) !== bytes.byteLength)
    )
      eocd--;
    check(eocd >= first, 'ZIP 目录不完整');
    const count = view.getUint16(eocd + 10, true);
    check(count <= 256, 'ZIP 最多容纳 256 项');
    const zip = await JSZip.loadAsync(bytes);
    const entries = Object.values(zip.files).map(entry => ({
      name: entry.dir ? entry.name.replace(/\/$/, '') : (entry.unsafeOriginalName ?? entry.name),
      dir: entry.dir,
      size: entry._data?.uncompressedSize || 0,
      entry
    }));
    check(entries.length === count, 'ZIP 目录含重复或冲突的路径');
    checkEntries(entries);
    const files = new Map();
    let manifest, source;
    for (const { name, size, entry, dir } of entries) {
      if (dir) continue;
      const blob = await unpackEntry(entry, size);
      if (name === 'pack.json') {
        manifest = parseJson(new TextDecoder('utf-8', { fatal: true }).decode(await blob.arrayBuffer()));
        source = { manifest, blob };
      } else files.set(name, await asset(name, blob));
    }
    const unknown = unknownSlots(manifest);
    if (unknown.length && confirmUnknown) {
      const labels = unknown.map(({ group, preset, key }) => (preset ? '音效预设' : group.id) + ' · ' + key);
      if (!(await confirmUnknown(labels))) return null;
      dropUnknown(manifest, files, unknown);
    }
    AtlasSchema.validate(manifest, files);
    // A trimmed manifest no longer matches the ZIP's bytes.
    const project = { manifest, files, source: unknown.length ? undefined : source };
    if (!unknown.length) originals.set(project, file);
    return project;
  }

  function checkFiles(manifest, files, source) {
    let json = source?.manifest === manifest ? source.blob : new Blob([pretty(manifest)]);
    if (json.size > 256 * 1024) json = new Blob([JSON.stringify(manifest, preserveSignedZero)]);
    checkEntries([
      { name: 'pack.json', size: json.size, dir: false },
      ...Array.from(files, ([name, asset]) => ({ name, size: asset.blob.size, dir: false }))
    ]);
    return json;
  }

  function validate(project) {
    const json = checkFiles(project.manifest, project.files, project.source);
    AtlasSchema.validate(project.manifest, project.files);
    return json;
  }

  // Files the pack's groups and icon do not reference.
  function unreferenced(project) {
    const refs = fileRefs(project.manifest.groups);
    refs.add(project.manifest.extensions?.['opensekai.metadata']?.icon);
    return [...project.files.keys()].filter(name => !refs.has(name));
  }
  // The pack with only the groups in keep: preset references to the others go, and so do files only
  // they used, plus every unreferenced file when dropUnreferenced is set. Unchanged packs stay as they are.
  function subset(project, keep, dropUnreferenced) {
    const manifest = structuredClone(project.manifest);
    const before = fileRefs(manifest.groups);
    manifest.groups = manifest.groups.filter(g => keep.has(g.id));
    const preset = manifest.extensions?.['opensekai.preset'];
    if (isObject(preset?.categories) && Object.keys(preset.categories).length) {
      for (const [category, config] of Object.entries(preset.categories)) {
        if (!isObject(config)) continue;
        if (isObject(config.overrides))
          for (const [key, source] of Object.entries(config.overrides))
            if (source !== null && !keep.has(source)) delete config.overrides[key];
        if (Array.isArray(config.groups) && config.groups.length) {
          config.groups = config.groups.filter(id => keep.has(id));
          if (!config.groups.length) delete preset.categories[category];
        }
      }
      if (!Object.keys(preset.categories).length) delete manifest.extensions['opensekai.preset'];
    }
    const kept = fileRefs(manifest.groups);
    const icon = manifest.extensions?.['opensekai.metadata']?.icon;
    kept.add(icon);
    before.add(icon);
    const files = new Map(
      [...project.files].filter(([name]) => kept.has(name) || (!dropUnreferenced && !before.has(name)))
    );
    if (manifest.groups.length === project.manifest.groups.length && files.size === project.files.size)
      return project;
    return { manifest, files };
  }

  async function write(project) {
    if (originals.has(project)) return originals.get(project);
    const zip = new JSZip();
    zip.file('pack.json', await validate(project).arrayBuffer());
    for (const [name, asset] of project.files)
      zip.file(name, await asset.blob.arrayBuffer(), {
        createFolders: false,
        compression: asset.type === 'png' ? 'STORE' : 'DEFLATE'
      });
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/zip' });
  }

  return { read, write, subset, unreferenced, validate, checkFiles, asset, parseJson, pretty };
})();
