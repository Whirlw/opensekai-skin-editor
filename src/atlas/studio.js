// Bind the Atlas document to the original toolbar, floating parameter window and transport.
const AtlasStudio = (() => {
  const byId = id => document.getElementById(id);
  const workspace = byId('workspace');
  byId('skinEditorDialog').append(workspace);
  workspace.hidden = false;
  function tab(id) {
    workspace.querySelectorAll('[role=tabpanel]').forEach(p => (p.hidden = p.id !== id));
    workspace.querySelectorAll('[data-atlas-tab]').forEach(b => {
      const active = b.dataset.atlasTab === id;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    byId('atlasInspector').hidden = id === 'packPanel';
    if (id !== 'packPanel')
      byId(id === 'assetPanel' ? 'assetProperties' : 'slotProperties').append(byId('atlasInspector'));
  }
  workspace.querySelectorAll('[data-atlas-tab]').forEach(
    b =>
      (b.onclick = () => {
        tab(b.dataset.atlasTab);
        window.AtlasWorkspace?.tabChanged(b.dataset.atlasTab);
      })
  );
  function show(id = 'slotPanel') {
    if (!isStartupWorkspaceReady()) return;
    openSkinEditorDialog();
    byId('skinEditorDialog').classList.remove('is-collapsed');
    tab(id);
    window.AtlasWorkspace?.tabChanged(id);
  }
  tab('slotPanel');
  byId('startupImportSkinBtn').querySelector('.startup-action-title').textContent = '导入资源包';
  byId('startupUseDefaultSkinBtn').querySelector('.startup-action-title').textContent = '从默认资源包开始';
  function fileItem(id, input, title, desc) {
    const node = byId(id);
    node.htmlFor = input;
    node.title = title;
    node.querySelector('.title').textContent = title;
    node.querySelector('.desc').textContent = desc;
  }
  fileItem('oskWrapper', 'zipInput', '导入资源包', '打开含 pack.json 的 Atlas ZIP');
  fileItem('oszWrapper', 'atlasChartInput', '导入预览谱面', 'Atlas 曲包 ZIP、score.json 或 osu!mania 谱面');
  byId('fileMenuBtn').title = '资源包与预览谱面';
  const newBtn = byId('useDefaultSkinBtn');
  newBtn.querySelector('.title').textContent = '新建资源包';
  newBtn.querySelector('.desc').textContent = '创建可导入 Atlas 的 v1 资源包';
  newBtn.title = '新建资源包';
  newBtn.onclick = () => byId('newPack').click();
  const demo = document.createElement('button');
  demo.type = 'button';
  demo.className = 'dropdown-item';
  demo.textContent = '载入内置演示谱面';
  demo.onclick = () => window.AtlasWorkspace?.loadChart(null);
  byId('fileMenu').append(demo);
  byId('exportSkinBtn').querySelector('span').textContent = '导出资源包';
  byId('exportSkinBtn').title = '导出 Atlas ZIP';
  byId('openTextureImageEditorBtn').querySelector('span').textContent = '素材与贴图';
  byId('openTextureImageEditorBtn').title = '浏览素材，或编辑当前槽位的贴图';
  byId('openTextureImageEditorBtn').onclick = () => window.AtlasWorkspace?.openTexture();
  byId('openSkinEditorBtn').onclick = () => show();
  byId('skinEditorHeader').querySelector('h2').textContent = '详细设置 · 资源包';
  const info = byId('leftInfoPanel').querySelector('.skin-section');
  info.querySelector('.info-section-tag').textContent = '资源包';
  const name = document.createElement('span');
  name.id = 'packTitle';
  name.textContent = '等待选择资源包';
  byId('infoSkinName').replaceChildren(name);
  const identity = document.createElement('span');
  identity.id = 'packIdentity';
  identity.textContent = '请选择默认资源包或导入资源包';
  byId('infoSkinAuthor').replaceChildren(identity);
  const status = document.createElement('div');
  status.id = 'status';
  status.setAttribute('role', 'status');
  info.append(status);
  const preview = document.createElement('div');
  preview.className = 'info-section';
  const tag = document.createElement('label');
  tag.className = 'info-section-tag';
  tag.htmlFor = 'atlasMode';
  tag.textContent = '预览场景';
  const scenes = document.createElement('select');
  scenes.id = 'atlasMode';
  scenes.add(new Option('打歌', 'live'));
  scenes.add(new Option('结算演出', 'result'));
  const results = document.createElement('select');
  results.id = 'atlasResult';
  results.setAttribute('aria-label', '结算类型');
  results.hidden = true;
  for (const [key, label] of Object.entries({
    clear: 'LIVE CLEAR',
    fullCombo: 'FULL COMBO',
    allPerfect: 'ALL PERFECT',
    lifeZero: 'LIVE FINISH',
    failure: 'FAILED'
  }))
    results.add(new Option(label, key));
  scenes.onchange = results.onchange = () => {
    results.hidden = scenes.value !== 'result';
    AtlasScene.setMode(scenes.value, results.value);
  };
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'btn btn-secondary';
  reset.textContent = '按包内预设预览';
  reset.onclick = () => {
    AtlasScene.preset();
    byId('status').textContent = '已恢复随包预设的资源组合';
  };
  const autoJudgment = document.createElement('select');
  autoJudgment.id = 'atlasAutoJudgment';
  autoJudgment.setAttribute('aria-label', '自动游玩判定');
  autoJudgment.add(new Option('自动游玩 · PERFECT', 'perfect'));
  autoJudgment.add(new Option('自动游玩 · AUTO', 'auto'));
  autoJudgment.onchange = () => AtlasScene.setFakePerfect(autoJudgment.value === 'perfect');
  preview.append(tag, scenes, results, autoJudgment, reset);
  byId('leftInfoPanel').append(preview);
  preview.id = 'atlasSceneSettings';
  preview.hidden = true;
  byId('otherMenu').replaceChildren();
  const legacy = document.createElement('a');
  legacy.href = 'mania.html';
  legacy.className = 'dropdown-item';
  legacy.textContent = 'osu!mania 编辑器';
  byId('otherMenu').append(legacy);
  byId('comboburstPreviewToggle')?.closest('.tweak-switch-item')?.setAttribute('hidden', '');
  byId('previewJudgementToggle')?.closest('.tweak-switch-item')?.setAttribute('hidden', '');
  ui.speedRange.max = 12;
  ui.speedRange.step = 0.1;
  ui.speedRange.value = 6;
  ui.speedRange.dispatchEvent(new Event('input'));
  ui.dimRange.value = 0;
  ui.dimRange.dispatchEvent(new Event('input'));
  const stage = byId('gameCanvas');
  stage.title = '点击定位槽位，暂停时拖动可调整位置';
  let gesture;
  stage.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary) return;
    const b = stage.getBoundingClientRect(),
      hit = AtlasScene.pick(e.clientX - b.left, e.clientY - b.top, b.width, b.height);
    if (!hit) return;
    gesture = {
      hit,
      x: e.clientX,
      y: e.clientY,
      dx: stage.width / b.width / hit.unitX,
      dy: stage.height / b.height / hit.unitY
    };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', e => {
    if (!gesture || isPlaying) return;
    const g = gesture,
      dx = e.clientX - g.x,
      dy = e.clientY - g.y;
    if (!g.position && Math.hypot(dx, dy) < 4) return;
    const pos = [g.hit.position[0] + dx * g.dx, g.hit.position[1] - dy * g.dy].map(
      n => Math.round(n * 1000) / 1000
    );
    if (AtlasScene.moveSlot(g.hit, pos)) g.position = pos;
  });
  stage.addEventListener('pointerup', () => {
    if (!gesture) return;
    const { hit, position } = gesture;
    gesture = null;
    if (position) window.AtlasWorkspace.move(hit, position);
    else {
      show();
      window.AtlasWorkspace.pick(hit);
    }
  });
  stage.addEventListener('lostpointercapture', () => {
    if (gesture) AtlasScene.moveSlot(gesture.hit, null);
    gesture = null;
  });
  byId('atlasChartInput').onchange = e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) window.AtlasWorkspace?.loadChart(f);
  };
  document.addEventListener('keydown', e => {
    if (
      e.defaultPrevented ||
      byId('dialog').open ||
      e.target.closest('input,textarea,select,[contenteditable=true]')
    )
      return;
    if (byId('textureImageEditorModal')?.classList.contains('active')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space' && !e.target.closest('button')) {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key.toLowerCase() === 'e') {
      if (byId('skinEditorModal').classList.contains('active')) closeSkinEditorDialog();
      else show();
    } else if (e.key.toLowerCase() === 'f') toggleFullscreen();
    else if (e.key === 'Escape') closeSkinEditorDialog();
  });
  ui.playPauseBtn.addEventListener('click', AtlasLiveAudio.unlock, { capture: true });
  document.addEventListener('keydown', e => {
    if (e.code === 'Space') AtlasLiveAudio.unlock();
  });
  ui.effectsVolumeRange.addEventListener('input', AtlasLiveAudio.volume);
  ui.effectsVolumeMuteBtn.addEventListener('click', AtlasLiveAudio.volume);
  audio.addEventListener('pause', () => AtlasScene.stopSounds());
  audio.addEventListener('seeking', () => AtlasScene.stopSounds());
  return { show, tab };
})();
