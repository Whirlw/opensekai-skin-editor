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
  byId('useDefaultSkinBtn').onclick = () => byId('newPack').click();
  const demo = document.createElement('button');
  demo.type = 'button';
  demo.className = 'dropdown-item';
  demo.textContent = '载入内置演示谱面';
  demo.onclick = () => window.AtlasWorkspace?.loadChart(null);
  byId('fileMenu').append(demo);
  byId('openTextureImageEditorBtn').onclick = () => window.AtlasWorkspace?.openTexture();
  byId('openSkinEditorBtn').onclick = () => show();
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
  for (const grade of ['perfect', 'auto', 'great', 'good', 'bad', 'miss'])
    autoJudgment.add(new Option('自动游玩 · ' + grade.toUpperCase(), grade));
  autoJudgment.onchange = () => AtlasScene.setAutoJudgment(autoJudgment.value);
  const aspect = document.createElement('select');
  aspect.id = 'atlasAspect';
  const aspectLabel = document.createElement('label');
  aspectLabel.className = 'info-section-tag';
  aspectLabel.htmlFor = aspect.id;
  aspectLabel.textContent = '横屏比例';
  for (const numerator of [16, 18, 19.5, 20])
    aspect.add(new Option(numerator + ':9', String(numerator * 120)));
  aspect.add(new Option('4:3', '1440'));
  aspect.onchange = () => {
    byId('stageViewport').style.setProperty('--stage-ratio', Number(aspect.value) / 1080);
    drawFrame();
  };
  preview.append(tag, scenes, results, autoJudgment, aspectLabel, aspect, reset);
  byId('leftInfoPanel').append(preview);
  preview.id = 'atlasSceneSettings';
  preview.hidden = true;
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
      dx: stage.width / b.width,
      dy: stage.height / b.height,
      inverse: hit.positionMatrix.inverse()
    };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', e => {
    if (!gesture || isPlaying) return;
    const g = gesture,
      dx = e.clientX - g.x,
      dy = e.clientY - g.y;
    if (!g.position && Math.hypot(dx, dy) < 4) return;
    const delta = g.inverse.transformPoint(new DOMPoint(dx * g.dx, dy * g.dy, 0, 0));
    const pos = [g.hit.position[0] + delta.x / g.hit.unit, g.hit.position[1] - delta.y / g.hit.unitY].map(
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
  function showSongResult() {
    results.value = 'allPerfect';
    scenes.value = 'result';
    scenes.onchange();
  }
  return { show, tab, showSongResult, get captureWidth() { return Number(aspect.value); } };
})();
