(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = (text, click, cls = '') => {
    const b = el('button', text, 'btn ' + cls);
    b.type = 'button';
    b.addEventListener('click', click);
    return b;
  };
  const field = (title, control) => {
    const label = el('label', title);
    control.setAttribute('aria-label', title);
    label.append(control);
    return label;
  };
  const input = (title, value) => {
    const control = el('input');
    control.value = value;
    control.required = true;
    return field(title, control);
  };
  function select(entries, current) {
    const control = el('select');
    for (const [value, label] of entries) control.add(new Option(label, value));
    if (current !== undefined) control.value = current;
    return control;
  }
  const val = label => label.lastElementChild.value.trim();
  const errorText = error => error?.message || String(error);
  function status(text, error = false) {
    $('status').textContent = text;
    $('status').classList.toggle('error', error);
  }

  let project,
    saved,
    groupId,
    itemKey,
    assetPath,
    busy = false,
    applyDialog;
  const past = [],
    future = [];
  const urls = new Map();
  const group = () => project.manifest.groups.find(g => g.id === groupId);
  const isBackground = () => group()?.category === 'background';
  const items = () => Object.entries((isBackground() ? group().layers : group()?.slots) || {});
  const item = () => items().find(([k]) => k === itemKey)?.[1];
  const packMeta = () => project.manifest.extensions?.['opensekai.metadata'];
  const title = () => packMeta()?.displayName || project.manifest.packId;
  const slotName = key => (isBackground() ? '图层 ' + (Number(key) + 1) : key.slice(key.indexOf('.') + 1));
  const entryFile = value => value?.file || value?.layers?.[0]?.file;
  const currentPath = () => assetPath || entryFile(item());
  const snapshot = () => ({ project, groupId, itemKey, assetPath });

  function commit(next, message, selection = {}) {
    AtlasNativePreview.close();
    if (project) past.push(snapshot());
    // Blobs are shared across revisions. Bound both history depth and retained media.
    let bytes = 0;
    const blobs = new Set();
    for (let i = past.length - 1; i >= 0; i--) {
      for (const { blob } of past[i].project.files.values()) {
        if (!blobs.has(blob)) {
          blobs.add(blob);
          bytes += blob.size;
        }
      }
      if (past.length - i > 60 || bytes > 96 * 1024 * 1024) {
        past.splice(0, i + 1);
        break;
      }
    }
    future.length = 0;
    project = next;
    AtlasScene.setProject(next, url, selection.groupId === null);
    if ('groupId' in selection) groupId = selection.groupId;
    if ('itemKey' in selection) itemKey = selection.itemKey;
    if ('assetPath' in selection) assetPath = selection.assetPath;
    render();
    status(message);
  }
  function editManifest(change, message, selection) {
    const manifest = structuredClone(project.manifest);
    change(
      manifest,
      manifest.groups.find(g => g.id === groupId)
    );
    if (JSON.stringify(manifest) !== JSON.stringify(project.manifest))
      commit({ ...project, manifest }, message, selection);
  }
  function travel(from, to, message) {
    if (!from.length || busy) return;
    AtlasNativePreview.close();
    to.push(snapshot());
    ({ project, groupId, itemKey, assetPath } = from.pop());
    render();
    status(message);
  }
  function showDialog(name, nodes, apply, wide = false, submit = '应用') {
    $('dialogTitle').textContent = name;
    $('dialogForm').querySelector('button[type="submit"]').textContent = submit;
    $('dialogBody').replaceChildren(...nodes);
    $('dialogError').textContent = '';
    $('dialog').classList.toggle('wide', wide);
    applyDialog = apply;
    $('dialog').showModal();
  }
  $('cancel').onclick = () => $('dialog').close();
  $('dialogForm').onsubmit = e => {
    e.preventDefault();
    try {
      applyDialog();
      $('dialog').close();
    } catch (error) {
      $('dialogError').textContent = errorText(error);
    }
  };
  function jsonDialog(name, value, apply) {
    const area = el('textarea');
    area.value = AtlasArchive.pretty(value);
    area.spellcheck = false;
    showDialog(
      name,
      [field('JSON', area)],
      () => {
        if (new Blob([area.value]).size > 256 * 1024) throw new Error('JSON 超过 256 KiB');
        apply(AtlasArchive.parseJson(area.value));
      },
      true
    );
  }

  let pendingWork = Promise.resolve();
  function run(action) {
    pendingWork = pendingWork.then(() => perform(action));
    return pendingWork;
  }
  async function perform(action) {
    busy = true;
    $('startupActions').inert = true;
    $('workspace').inert = true;
    $('canvasTopBar').inert = true;
    try {
      await AtlasImages.ready();
      await action();
    } catch (error) {
      status(errorText(error), true);
    } finally {
      busy = false;
      $('startupActions').inert = false;
      $('workspace').inert = false;
      $('canvasTopBar').inert = false;
    }
  }
  function url(asset) {
    if (!urls.has(asset.blob)) urls.set(asset.blob, URL.createObjectURL(asset.blob));
    return urls.get(asset.blob);
  }
  function selectItem(key) {
    itemKey = key;
    if (key?.startsWith('resultFx.')) {
      const kind = key.split('.')[1];
      if (Object.hasOwn(atlasResultClips, kind)) $('atlasResult').value = kind;
      $('atlasMode').value = 'result';
      $('atlasMode').dispatchEvent(new Event('change'));
    } else if (key?.startsWith('judgment.') && $('atlasMode').value !== 'live') {
      $('atlasMode').value = 'live';
      $('atlasMode').dispatchEvent(new Event('change'));
    }
    AtlasScene.focus(key);
    assetPath = null;
    render();
  }
  const describe = asset =>
    asset.type === 'png'
      ? asset.width + ' × ' + asset.height
      : asset.rate / 1000 + ' kHz · ' + asset.channels + ' ch';

  let stopSequence;
  function renderPreview() {
    const ref = currentPath(),
      asset = project.files.get(ref),
      value = item();
    const visual = $('visual');
    stopSequence?.();
    visual.querySelector('audio')?.pause();
    visual.replaceChildren();
    $('previewName').textContent = assetPath
      ? ref.split('/').pop()
      : itemKey != null
        ? slotName(itemKey)
        : '未选择槽位';
    $('previewPath').textContent = ref || group()?.id || '';
    $('mediaInfo').textContent = asset ? describe(asset) : '';
    if (!asset) {
      visual.textContent =
        value?.type === 'jacket'
          ? '歌曲封面 · 游戏内随曲目载入'
          : itemKey?.endsWith('.layout')
            ? '布局槽位 · 可在属性中调整位置和缩放'
            : '选择一个槽位或包内素材以预览';
    } else if (asset.type === 'wav') {
      const player = el('audio');
      player.controls = true;
      player.src = url(asset);
      visual.append(player);
    } else if (!assetPath && value?.kind === 'sequence') {
      stopSequence = previewSequence(visual, value.layers, project.files, url);
    } else {
      const img = el('img');
      img.alt = ref;
      const rect = !assetPath && value?.rect;
      if (rect) {
        const canvas = el('canvas');
        canvas.width = Math.max(1, Math.ceil(rect[2]));
        canvas.height = Math.max(1, Math.ceil(rect[3]));
        canvas.setAttribute('aria-label', ref + ' 切片');
        img.onload = () => canvas.getContext('2d').drawImage(img, ...rect, 0, 0, canvas.width, canvas.height);
        visual.append(canvas);
      } else visual.append(img);
      img.src = url(asset);
    }
  }
  function numericSettings(g, value, asset) {
    const definitions = [];
    if (g.category === 'audio') {
      if (['audio.long', 'audio.longCritical', 'audio.trace', 'audio.traceCritical'].includes(itemKey)) {
        definitions.push(['loopFrames', '循环范围（采样帧）', ['起始', '结束'], [0, asset.frames]]);
      }
    } else {
      const transformOnly = isBackground() || itemKey.endsWith('.layout') || value.kind === 'sequence';
      // The Next SEKAI engine scales a stage piece's slice whole into its atlas region; only rect applies.
      const allowed = transformOnly
        ? 'position scale'
        : itemKey.startsWith('lane.stage.')
          ? 'file rect'
          : AtlasSchema.spriteFields(g.category, itemKey);
      if (allowed.includes('rect') && asset)
        definitions.push([
          'rect',
          '图片切片（像素）',
          ['X', 'Y', '宽', '高'],
          [0, 0, asset.width, asset.height]
        ]);
      if (allowed.includes('position')) definitions.push(['position', '位置', ['X', 'Y'], []]);
      if (allowed.includes('scale')) definitions.push(['scale', '缩放', ['X', 'Y'], [1, 1]]);
      if (allowed.includes('pivot')) definitions.push(['pivot', '轴心', ['X', 'Y'], []]);
    }
    if (!definitions.length) return null;
    return button(g.category === 'audio' ? '调整循环范围' : '调整切片与布局', () => {
      const fields = definitions.map(([key, name, labels, defaults]) => {
        const section = el('fieldset');
        section.append(el('legend', name));
        const controls = labels.map((axis, i) => {
          const control = el('input');
          control.type = 'number';
          control.step = 'any';
          control.value = value[key]?.[i] ?? '';
          control.placeholder = defaults[i] ?? '默认';
          section.append(field(axis, control));
          return control;
        });
        return { key, section, controls, defaults };
      });
      showDialog(
        g.category === 'audio' ? '循环采样帧' : '切片与布局',
        fields.map(f => f.section),
        () => {
          const updated = { ...value };
          for (const { key, controls, defaults } of fields) {
            if (controls.every(c => c.value === '')) delete updated[key];
            else {
              const vector = controls.map((c, i) => (c.value === '' ? defaults[i] : c.valueAsNumber));
              AtlasSchema.check(vector.every(Number.isFinite), key + ' 需要完整的数值');
              updated[key] = vector;
            }
          }
          saveItem(updated);
        }
      );
    });
  }

  function renderProperties() {
    const box = $('properties'),
      g = group(),
      value = item();
    const ref = currentPath(),
      asset = project.files.get(ref);
    box.replaceChildren();
    const readout = (label, text) => {
      const wrapper = el('div', label, 'field');
      wrapper.append(el('span', text, 'readout mono'));
      box.append(wrapper);
    };
    if (asset?.type === 'png') box.append(button('编辑贴图', () => window.AtlasWorkspace.openTexture()));
    if (assetPath) {
      readout('包内路径', ref);
      readout('文件规格', describe(asset));
      readout('文件大小', (asset.blob.size / 1024).toFixed(1) + ' KiB');
      box.append(
        button('替换文件', pickReplacement),
        button('移除素材', () => {
          const files = new Map(project.files);
          if (references(project.manifest).has(ref)) {
            status('素材仍被引用，请先修改对应槽位、图层或图标。', true);
            return;
          }
          files.delete(ref);
          commit({ ...project, files }, '已移除素材', { assetPath: null });
        })
      );
      return;
    }
    if (!value) {
      box.append(el('p', '添加槽位后可编辑属性。', 'hint'));
      return;
    }
    readout('类别', atlasCategories[g.category] + ' / ' + g.category);
    readout(isBackground() ? '图层类型' : '槽位 ID', isBackground() ? value.type : itemKey);
    if (value.file) {
      const type = g.category === 'audio' ? 'wav' : 'png';
      const choices = [...project.files].filter(([, a]) => a.type === type).map(([p]) => [p, p]);
      const fileSelect = select(choices, value.file);
      fileSelect.onchange = () => {
        const replacement = { ...value, file: fileSelect.value };
        try {
          saveItem(replacement);
        } catch (e) {
          fileSelect.value = value.file;
          status(errorText(e), true);
        }
      };
      box.append(field('引用素材', fileSelect));
    }
    const quickEdit = numericSettings(g, value, asset);
    if (quickEdit) box.append(quickEdit);
    if (isBackground()) {
      const order = el('div', undefined, 'actions');
      for (const [label, step] of [
        ['向底层移动', -1],
        ['向顶层移动', 1]
      ]) {
        const index = Number(itemKey),
          next = index + step;
        const move = button(label, () =>
          editManifest(
            (m, draft) => {
              [draft.layers[index], draft.layers[next]] = [draft.layers[next], draft.layers[index]];
            },
            '已调整图层顺序',
            { itemKey: String(next) }
          )
        );
        move.disabled = next < 0 || next >= g.layers.length;
        order.append(move);
      }
      box.append(order);
    }
    const values = { ...value };
    delete values.file;
    if (Object.keys(values).length) {
      const pre = el('pre', AtlasArchive.pretty(values));
      pre.className = 'readout';
      box.append(pre);
    }
    box.append(
      button('编辑' + (isBackground() ? '图层' : '槽位') + '参数', () =>
        jsonDialog(isBackground() ? '编辑图层' : itemKey, value, saveItem)
      )
    );
    if (asset) box.append(button('替换包内文件', pickReplacement));
    box.append(
      button(isBackground() ? '移除图层' : '移除槽位', () => {
        editManifest(
          (m, draft) => {
            if (isBackground()) draft.layers.splice(Number(itemKey), 1);
            else delete draft.slots[itemKey];
          },
          '已移除，可撤销',
          { itemKey: null }
        );
      })
    );
  }
  // Vendor extension objects are opaque and can contain arbitrary strings.
  function references(manifest) {
    const refs = new Set();
    function visit(value) {
      if (!value || typeof value !== 'object') return;
      if (typeof value.file === 'string') refs.add(value.file);
      for (const [key, child] of Object.entries(value)) if (key !== 'extensions') visit(child);
    }
    visit(manifest.groups);
    refs.add(manifest.extensions?.['opensekai.metadata']?.icon);
    return refs;
  }
  function saveItem(value) {
    const g = structuredClone(group());
    if (isBackground()) g.layers[Number(itemKey)] = value;
    else g.slots[itemKey] = value;
    AtlasSchema.validate({ schemaVersion: 1, packId: 'draft', version: '1', groups: [g] }, project.files);
    editManifest((m, draft) => Object.assign(draft, g), '已更新参数');
  }
  let filteredGroup;
  function renderSlots() {
    const all = items();
    const term = $('slotFilter').value.trim().toLowerCase();
    const visible = all.filter(
      ([key, v]) => !term || [key, slotName(key), entryFile(v), v.type].join(' ').toLowerCase().includes(term)
    );
    const picker = $('slotChoice');
    picker.replaceChildren(
      ...visible.map(
        ([key, value]) =>
          new Option(
            slotName(key) + ' · ' + (entryFile(value)?.split('/').pop() || value.type || '布局'),
            key
          )
      )
    );
    picker.value = itemKey ?? '';
    picker.disabled = !visible.length;
  }
  $('slotChoice').onchange = e => selectItem(e.target.value);
  $('groups').onchange = e => {
    groupId = e.target.value;
    AtlasScene.auditionGroup(group());
    selectItem(null);
  };
  $('slotFilter').oninput = renderSlots;
  function render() {
    const groups = project.manifest.groups;
    if (!group()) {
      const first = groups[0];
      groupId =
        project.manifest.extensions?.['opensekai.preset']?.categories?.[first?.category]?.groups?.[0] ||
        first?.id;
    }
    if (!items().some(([key]) => key === itemKey)) itemKey = items()[0]?.[0] ?? null;
    if (!project.files.has(assetPath)) assetPath = null;
    const live = new Set([...project.files.values()].map(a => a.blob));
    for (const [blob, u] of urls)
      if (!live.has(blob)) {
        URL.revokeObjectURL(u);
        urls.delete(blob);
      }
    $('packTitle').textContent = title();
    $('packIdentity').textContent = project.manifest.packId + '  /  v' + project.manifest.version;
    for (const [id, count, label] of [
      ['canvasUndoBtn', past.length, '撤回'],
      ['canvasRedoBtn', future.length, '重做']
    ]) {
      const b = $(id);
      b.style.removeProperty('opacity');
      b.style.removeProperty('cursor');
      b.title = label;
    }
    $('canvasUndoBtn').disabled = !past.length;
    $('canvasRedoBtn').disabled = !future.length;
    $('groups').replaceChildren(
      ...groups.map(g => new Option((g.displayName || g.id) + ' · ' + atlasCategories[g.category], g.id))
    );
    $('groups').value = groupId ?? '';
    AtlasScene.setProject(project, url);
    $('slotFilter').hidden = items().length <= 8;
    if (filteredGroup !== groupId || $('slotFilter').hidden) $('slotFilter').value = '';
    filteredGroup = groupId;
    renderSlots();
    $('groupSettings').disabled = !group();
    $('addSlot').disabled = !group();
    $('fileCount').textContent = String(project.files.size);
    $('files').replaceChildren(
      ...Array.from(project.files, ([name, asset]) => {
        const b = button(
          '',
          () => {
            assetPath = name;
            render();
          },
          'file-card' + (assetPath === name ? ' selected' : '')
        );
        b.title = name;
        const thumb = asset.type === 'png' ? el('img') : el('div', '♫', 'file-icon');
        if (asset.type === 'png') {
          thumb.src = url(asset);
          thumb.alt = '';
          thumb.loading = 'lazy';
        }
        b.append(thumb, el('span', name.split('/').pop()), el('small', describe(asset)));
        return b;
      })
    );
    if (!project.files.size) $('files').append(el('p', '暂无 PNG 或 WAV 素材', 'empty'));
    renderPreview();
    renderProperties();
  }

  $('settings').onclick = () => {
    const name = input('显示名称', packMeta()?.displayName || ''),
      id = input('包 ID', project.manifest.packId),
      version = input('版本', project.manifest.version);
    name.lastElementChild.required = false;
    showDialog('资源包设置', [name, id, version], () => {
      AtlasSchema.path(val(id));
      AtlasSchema.check(/^[a-z][a-z0-9.-]*$/.test(val(id)) && val(version), '包 ID 或版本无效');
      editManifest(m => {
        m.packId = val(id);
        m.version = val(version);
        if (val(name)) {
          m.extensions ??= {};
          (m.extensions['opensekai.metadata'] ??= {}).displayName = val(name);
        } else if (m.extensions?.['opensekai.metadata'])
          delete m.extensions['opensekai.metadata'].displayName;
      }, '已更新资源包设置');
    });
  };
  $('manifest').onclick = () =>
    jsonDialog('编辑 pack.json', project.manifest, manifest => {
      const next = { ...project, manifest };
      AtlasArchive.validate(next);
      if (JSON.stringify(project.manifest) !== JSON.stringify(manifest)) commit(next, '已应用清单');
    });
  function groupDialog(adding) {
    const g = group(),
      id = input('资源组 ID', adding ? '' : g.id),
      name = input('显示名称', adding ? '' : g.displayName || '');
    name.lastElementChild.required = false;
    const category = select(Object.entries(atlasCategories), adding ? 'notes' : g.category);
    category.disabled = !adding;
    const nodes = [field('类别', category), id, name];
    const video = select(
      [
        ['true', '优先播放视频'],
        ['false', '优先使用背景图层']
      ],
      String(g?.preferVideo ?? true)
    );
    if (!adding && g.category === 'background') nodes.push(field('有可用 MV 时', video));
    if (!adding)
      nodes.push(
        button('移除资源组', () => {
          editManifest(m => {
            m.groups = m.groups.filter(other => other.id !== g.id);
            for (const c of Object.values(m.extensions?.['opensekai.preset']?.categories || {})) {
              if (c.groups) c.groups = c.groups.filter(id => id !== g.id);
              for (const [key, source] of Object.entries(c.overrides || {}))
                if (source === g.id) delete c.overrides[key];
            }
          }, '已移除资源组，可撤销');
          $('dialog').close();
        })
      );
    showDialog(adding ? '添加资源组' : '编辑资源组', nodes, () => {
      const key = val(id),
        cat = category.value;
      AtlasSchema.check(
        /^[a-z][a-z0-9.-]*$/.test(key) &&
          !project.manifest.groups.some(other => other.id === key && (adding || other !== g)),
        '资源组 ID 无效或已存在'
      );
      editManifest(
        (m, draft) => {
          if (adding) {
            draft = cat === 'background' ? { layers: [{ type: 'jacket' }] } : { slots: {} };
            draft.category = cat;
            m.groups.push(draft);
          } else {
            for (const c of Object.values(m.extensions?.['opensekai.preset']?.categories || {})) {
              if (c.groups) c.groups = c.groups.map(id => (id === g.id ? key : id));
              for (const [slot, source] of Object.entries(c.overrides || {}))
                if (source === g.id) c.overrides[slot] = key;
            }
          }
          if (
            !adding &&
            g.category === 'background' &&
            (g.preferVideo !== undefined || video.value === 'false')
          )
            draft.preferVideo = video.value === 'true';
          draft.id = key;
          if (val(name)) draft.displayName = val(name);
          else delete draft.displayName;
        },
        '已更新资源组',
        { groupId: key, assetPath: null }
      );
    });
  }
  $('addGroup').onclick = () => groupDialog(true);
  $('groupSettings').onclick = () => groupDialog(false);

  $('addSlot').onclick = () => {
    const g = group(),
      bg = isBackground();
    const available = bg
      ? ['image', 'jacket']
      : atlasSlots.get(g.category).filter(key => !Object.hasOwn(g.slots, key));
    if (!available.length) {
      status('该组已包含全部可用槽位');
      return;
    }
    const target = select(available.map(k => [k, k]));
    const type = g.category === 'audio' ? 'wav' : 'png';
    const assets = select([...project.files].filter(([, a]) => a.type === type).map(([p]) => [p, p]));
    const assetLabel = field('引用素材', assets);
    function toggleAsset() {
      assetLabel.hidden = target.value.endsWith('.layout') || target.value === 'jacket';
    }
    target.onchange = toggleAsset;
    toggleAsset();
    showDialog(bg ? '添加图层' : '添加槽位', [field(bg ? '图层类型' : '槽位 ID', target), assetLabel], () => {
      const key = target.value,
        file = assets.value;
      if (!assetLabel.hidden && !file)
        throw new Error('请先在「包内素材」中添加 ' + type.toUpperCase() + ' 文件');
      let value = { file };
      if (bg) value = key === 'image' ? { type: key, file } : { type: key };
      else if (key.endsWith('.layout')) value = { position: [0, 0] };
      else if (g.category === 'resultFx' && key !== 'resultFx.background' && key.split('.').length === 2) {
        const a = project.files.get(file);
        value = {
          kind: 'sequence',
          layers: [{ file, frames: [{ rect: [0, 0, a.width, a.height], durationMs: 100 }] }]
        };
      }
      editManifest(
        (m, draft) => {
          if (bg) draft.layers.push(value);
          else draft.slots[key] = value;
        },
        '已添加' + (bg ? '图层' : '槽位'),
        { itemKey: bg ? String(g.layers.length) : key, assetPath: null }
      );
    });
  };

  $('addFiles').onclick = () => $('assetInput').click();
  $('assetInput').onchange = e => {
    const chosen = [...e.target.files];
    e.target.value = '';
    if (!chosen.length) return;
    run(async () => {
      const files = new Map(project.files);
      let last;
      for (const f of chosen) {
        last = (/\.wav$/i.test(f.name) ? 'sound/' : 'art/') + f.name;
        AtlasSchema.check(!files.has(last), '路径已存在，请在属性中替换：' + last);
        files.set(last, await AtlasArchive.asset(last, f));
      }
      AtlasArchive.checkFiles(project.manifest, files, project.source);
      commit({ ...project, files }, '已添加 ' + chosen.length + ' 个素材', { assetPath: last });
    });
  };
  function pickReplacement() {
    $('replaceInput').accept = /\.wav$/i.test(currentPath()) ? '.wav' : '.png';
    $('replaceInput').click();
  }
  $('replaceInput').onchange = e => {
    const f = e.target.files[0],
      ref = currentPath();
    e.target.value = '';
    if (!f || !ref) return;
    run(async () => {
      const files = new Map(project.files);
      files.set(ref, await AtlasArchive.asset(ref, f));
      AtlasArchive.checkFiles(project.manifest, files, project.source);
      commit({ ...project, files }, '已替换 ' + ref + '，所有引用已同步');
    });
  };
  async function installPack(next, message, clean) {
    if (!isStartupBeatmapReady()) await AtlasCharts.demo();
    commit(next, message, { groupId: null, itemKey: null, assetPath: null });
    if (clean) saved = next;
    markStartupPackReady();
    setWorkspaceAvailable(true);
  }
  function setWorkspaceAvailable(ready) {
    for (const id of ['exportSkinBtn', 'openSkinEditorBtn', 'openTextureImageEditorBtn']) $(id).disabled = !ready;
    $('atlasSceneSettings').hidden = !ready;
    capture.disabled = !ready;
  }
  function confirmUnknownSlots(name, labels) {
    return new Promise(resolve => {
      let accepted = false;
      const list = el('ul', undefined, 'dialog-list');
      list.append(...labels.map(label => el('li', label)));
      showDialog(
        '发现未知槽位',
        [el('p', name + ' 含有 ' + labels.length + ' 个当前游戏不支持的槽位（例如已移除的语音）。丢弃后继续导入？', 'dialog-note'), list],
        () => {
          accepted = true;
        },
        false,
        '丢弃并导入'
      );
      $('dialog').addEventListener('close', () => resolve(accepted), { once: true });
    });
  }
  function importPack(file) {
    return run(async () => {
      let dropped = 0;
      const next = await AtlasArchive.read(file, labels => {
        dropped = labels.length;
        return confirmUnknownSlots(file.name, labels);
      });
      if (!next) {
        status('已取消导入 ' + file.name);
        return;
      }
      // The trimmed pack differs from the file, so it counts as unexported.
      await installPack(next, '已导入 ' + file.name + (dropped ? '，已丢弃 ' + dropped + ' 个未知槽位' : ''), !dropped);
    });
  }
  $('zipInput').onchange = e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) importPack(file);
  };
  $('newPack').onclick = () => {
    const name = input('显示名称', '我的资源包'),
      id = input('包 ID', 'my.pack');
    showDialog('新建资源包', [name, id], () => {
      const next = {
        manifest: {
          schemaVersion: 1,
          packId: val(id),
          version: '1.0.0',
          groups: [{ id: 'background', category: 'background', layers: [{ type: 'jacket' }] }],
          extensions: { 'opensekai.metadata': { displayName: val(name) } }
        },
        files: new Map()
      };
      AtlasArchive.validate(next);
      run(() => installPack(next, '已新建资源包', false));
    });
  };
  $('exportSkinBtn').onclick = () => exportZip();
  const capture = button('导出实机定帧任务', () => {
    const stage = $('atlasMode').value === 'stage';
    if (stage && !AtlasStageScene.status.ready) {
      status('动态舞台关卡尚未载入', true);
      return;
    }
    if (!stage && (!currentBeatmap?.atlasNotes || !currentChartZip?.file('manifest.json'))) {
      status('请先导入完整的 Atlas 曲包 ZIP，再导出实机任务', true);
      return;
    }
    if (textureImageEditorUi?.getState().dirtyTabCount) {
      status('请先应用贴图工作区的改动，以便实机使用这次编辑的素材', true);
      return;
    }
    const finish = $('atlasMode').value === 'result';
    const fakePerfect = AtlasScene.nativeFakePerfect();
    if (fakePerfect === null) {
      status('实机打歌定帧支持 PERFECT 和 AUTO，请先在自动游玩判定中选择其中一项', true);
      return;
    }
    const animation = AtlasNativePreview.animations[$('atlasResult').value];
    if (finish && !animation) {
      status('这个原版截图工具支持 CLEAR、FULL COMBO、ALL PERFECT 和 LIVE FINISH 演出', true);
      return;
    }
    const seconds = input(finish ? '末个音符结束后的秒数' : '音乐时间（秒）',
      Math.max(0, getPlaybackTimeSeconds()).toFixed(3));
    const note = el('p', stage
      ? '多个时间用逗号分隔。任务包含当前资源包、所选动态舞台关卡的曲包和原版截图请求。'
      : '多个时间用逗号分隔。任务包含当前资源包、曲包和原版截图请求。');
    showDialog('导出实机定帧任务', [seconds, note], () => {
      const shot = { kind: finish ? 'finish' : 'live', times: AtlasNativePreview.times(val(seconds)),
        fakePerfect };
      if (finish) shot.finishAnimation = animation;
      const current = project, chart = currentChartZip, selections = AtlasScene.selection();
      const level = stage ? AtlasStageScene.song() : null;
      run(async () => {
        const job = level ? await AtlasNativePreview.createStageJob(current, level, shot, selections)
          : await AtlasNativePreview.createJob(current, chart, shot, selections);
        if (await downloadBlob(job, current.manifest.packId + '-native-preview.zip'))
          status('已导出实机定帧任务');
      });
    });
  }, 'dropdown-item');
  const frameInput = document.createElement('input');
  frameInput.type = 'file';
  frameInput.webkitdirectory = true;
  frameInput.hidden = true;
  frameInput.id = 'atlasNativeFramesInput';
  document.body.append(frameInput);
  frameInput.onchange = () => {
    const files = Array.from(frameInput.files);
    frameInput.value = '';
    if (files.length) run(async () => AtlasNativePreview.show(await AtlasNativePreview.openFrames(files)));
  };
  $('fileMenu').append(capture, button('打开实机截图目录', () => frameInput.click(), 'dropdown-item'));
  AtlasNativeTimeline.install();
  $('playPauseBtn').addEventListener('click', AtlasNativePreview.close);
  async function downloadBlob(blob, name) {
    const link = el('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    const download = window.skinEditorDesktop?.waitForNextDownload();
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    if (download && (await download.promise) !== 'completed') {
      status('已取消或中断导出');
      return false;
    }
    return true;
  }
  function exportZip() {
    return run(async () => {
      const current = project;
      const name = current.manifest.packId + '.zip';
      if (!await downloadBlob(await AtlasArchive.write(current), name)) return;
      saved = current;
      status('已导出 ' + name);
    });
  }
  $('canvasUndoBtn').onclick = () => travel(past, future, '已撤销');
  $('canvasRedoBtn').onclick = () => travel(future, past, '已重做');
  window.addEventListener('keydown', e => {
    if (busy || $('dialog').open || e.target.matches('input, textarea, select') || !(e.ctrlKey || e.metaKey))
      return;
    if (['z', 'y'].includes(e.key.toLowerCase())) {
      if (e.defaultPrevented) return;
      if ($('textureImageEditorModal').classList.contains('active')) {
        e.preventDefault();
        if (e.shiftKey || e.key.toLowerCase() === 'y') textureImageEditorUi.redo();
        else textureImageEditorUi.undo();
        return;
      }
      e.preventDefault();
      if (e.shiftKey || e.key.toLowerCase() === 'y') $('canvasRedoBtn').click();
      else $('canvasUndoBtn').click();
    }
  });
  const dirty = () =>
    project && (project !== saved || $('dialog').open || textureImageEditorUi?.getState().dirtyTabCount);
  let leaving = false;
  window.addEventListener('beforeunload', e => {
    if (!leaving && dirty()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  window.skinEditorDesktop?.onCloseRequested(() => {
    if (!dirty() || confirm('有未导出的编辑，确定退出吗？')) {
      leaving = true;
      window.skinEditorDesktop.allowClose();
    }
  });
  window.skinEditorDesktop?.notifyCloseGuardReady();
  async function loadChart(file) {
    AtlasNativePreview.close();
    return run(async () => {
      if (file) await AtlasCharts.open(file);
      else await AtlasCharts.demo();
      status('已载入' + (file?.name || '内置演示谱面'));
    });
  }
  // The canvas loading card, shown only when the work outlasts a short delay so fast loads do not flash.
  function loadingCard(title) {
    const overlay = $('loadingOverlay');
    let shown = 0;
    $('loadingTitle').textContent = title;
    $('loadingPercent').textContent = '0%';
    $('progressBarFill').style.width = '0%';
    $('loadingFileText').textContent = '';
    const timer = setTimeout(() => overlay.classList.add('active'), 200);
    const mb = bytes => (bytes / 1048576).toFixed(1);
    return {
      progress(loaded, total) {
        if (!total) return;
        // Totals grow as responses arrive, so the bar never moves backwards.
        shown = Math.max(shown, Math.min(1, loaded / total));
        $('loadingPercent').textContent = Math.round(shown * 100) + '%';
        $('progressBarFill').style.width = shown * 100 + '%';
        $('loadingFileText').textContent = mb(loaded) + ' / ' + mb(total) + ' MB';
      },
      close() {
        clearTimeout(timer);
        overlay.classList.remove('active');
      }
    };
  }
  // The web chooses between lossy and lossless built-in downloads; file:// always has the originals.
  {
    const box = $('startupLosslessAssets');
    $('startupLosslessOption').hidden = !AtlasImages.canChoose;
    box.checked = AtlasImages.lossless();
    box.onchange = () => AtlasImages.setLossless(box.checked);
  }
  window.AtlasWorkspace = {
    startDefault() {
      return run(async () => {
        if (project) return;
        const card = loadingCard('正在下载默认资源包');
        try {
          await installPack(await AtlasDefaultPack.build(card.progress), '默认资源包已就绪', true);
        } finally {
          card.close();
        }
      });
    },
    loadChart,
    tabChanged(id) {
      if (!project) return;
      if (id === 'slotPanel') assetPath = null;
      if (id === 'assetPanel' && !assetPath) assetPath = currentPath() || project.files.keys().next().value;
      render();
    },
    pick(hit) {
      groupId = hit.owner;
      selectItem(hit.key);
    },
    move(hit, position) {
      if (!AtlasScene.moveSlot(hit, null)) return;
      groupId = hit.owner;
      itemKey = hit.key;
      assetPath = null;
      try {
        saveItem({ ...item(), position });
      } catch (e) {
        status(errorText(e), true);
      }
    },
    async drop(file) {
      if (/\.zip$/i.test(file.name)) {
        try {
          const zip = await JSZip.loadAsync(file);
          if (zip.file('pack.json')) return importPack(file);
        } catch (e) {
          status(errorText(e), true);
          return;
        }
      }
      return loadChart(file);
    },
    async openTexture() {
      const path = currentPath(),
        asset = project.files.get(path);
      if (asset?.type !== 'png') {
        AtlasStudio.show('assetPanel');
        return;
      }
      try {
        const img = new Image();
        img.src = url(asset);
        await img.decode();
        textureImageEditorUi.openLibraryEditor({ path, image: img, atlasBlob: asset.blob });
      } catch (e) {
        status(errorText(e), true);
      }
    },
    async saveTexture(source, canvas) {
      if (project.files.get(source.path)?.blob !== source.atlasBlob)
        throw new Error('素材已更换，请关闭此标签后重新打开');
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const asset = await AtlasArchive.asset(source.path, blob);
      if (project.files.get(source.path)?.blob !== source.atlasBlob) throw new Error('素材已更换');
      const files = new Map(project.files);
      files.set(source.path, asset);
      AtlasArchive.checkFiles(project.manifest, files, project.source);
      for (const g of project.manifest.groups.filter(g => references({ groups: [g] }).has(source.path))) {
        AtlasSchema.validate({ schemaVersion: 1, packId: 'preview', version: '1', groups: [g] }, files);
      }
      commit({ ...project, files }, '已应用贴图编辑');
    }
  };
  setWorkspaceAvailable(false);
  $('canvasUndoBtn').disabled = true;
  $('canvasRedoBtn').disabled = true;
})();
