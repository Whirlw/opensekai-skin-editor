let startupWorkflowBeatmapReady = false;
let packReady = false;
let startupWorkflowBeatmapName = '';
let startupDragDepth = 0;

function isStartupBeatmapReady() {
  return startupWorkflowBeatmapReady;
}

function isStartupWorkspaceReady() {
  return startupWorkflowBeatmapReady && packReady;
}

function syncStartupPlayerControls() {
  const canPlay = isStartupWorkspaceReady();
  if (ui.playerControls) {
    ui.playerControls.classList.toggle('disabled', !canPlay);
  }
  if (ui.progressRange) {
    ui.progressRange.disabled = !canPlay;
  }
  if (ui.playPauseBtn) {
    ui.playPauseBtn.disabled = !canPlay;
  }
  if (!canPlay && typeof setPlayPauseUi === 'function') {
    setPlayPauseUi(false);
  }
}

function updateStartupPanelState() {
  const panel = document.getElementById('startupActions');
  if (!panel) return;

  panel.hidden = isStartupWorkspaceReady();
  const beatmapDesc = document.getElementById('startupBeatmapDesc');
  const skinDesc = document.getElementById('startupSkinDesc');
  const defaultDesc = document.getElementById('startupDefaultDesc');
  beatmapDesc.textContent = startupWorkflowBeatmapReady
    ? `已载入 ${startupWorkflowBeatmapName}，点击可更换`
    : '点击或拖放 Atlas 曲包 ZIP 或谱面 JSON';
  skinDesc.textContent = '点击或拖放含 pack.json 的资源包 ZIP';
  defaultDesc.textContent = startupWorkflowBeatmapReady
    ? '用默认资源预览当前谱面'
    : '使用默认资源包和内置演示谱面';
}

function markStartupBeatmapReady(fileName) {
  startupWorkflowBeatmapReady = true;
  startupWorkflowBeatmapName = fileName || '';
  updateStartupPanelState();
  syncStartupPlayerControls();
  drawFrame();
}

function markStartupPackReady() {
  packReady = true;
  updateStartupPanelState();
  syncStartupPlayerControls();
  drawFrame();
}

function hasDraggedFiles(dataTransfer) {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types || []).includes('Files');
}

function initStartupActionsUI() {
  const panel = document.getElementById('startupActions');
  const importBeatmapBtn = document.getElementById('startupImportBeatmapBtn');
  const importSkinBtn = document.getElementById('startupImportSkinBtn');
  const defaultSkinBtn = document.getElementById('startupUseDefaultSkinBtn');
  const dropTarget = ui.canvasWrapper || document.getElementById('canvasWrapper');
  const chartInput = document.getElementById('atlasChartInput');
  const packInput = document.getElementById('zipInput');
  const useDefault = () => window.AtlasWorkspace.startDefault();
  if (importBeatmapBtn && chartInput) {
    importBeatmapBtn.onclick = () => chartInput.click();
  }
  if (importSkinBtn && packInput) {
    importSkinBtn.onclick = () => packInput.click();
  }
  if (defaultSkinBtn) {
    defaultSkinBtn.onclick = async () => {
      defaultSkinBtn.disabled = true;
      try {
        await useDefault();
      } finally {
        defaultSkinBtn.disabled = false;
      }
    };
  }
  if (dropTarget) {
    dropTarget.addEventListener('dragenter', e => {
      if (!hasDraggedFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      startupDragDepth += 1;
      if (panel) panel.classList.add('is-dragging');
    });

    dropTarget.addEventListener('dragover', e => {
      if (!hasDraggedFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
    });

    dropTarget.addEventListener('dragleave', e => {
      if (!hasDraggedFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      startupDragDepth = Math.max(0, startupDragDepth - 1);
      if (startupDragDepth === 0 && panel) {
        panel.classList.remove('is-dragging');
      }
    });

    dropTarget.addEventListener('drop', e => {
      if (!hasDraggedFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      startupDragDepth = 0;
      if (panel) panel.classList.remove('is-dragging');
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) void window.AtlasWorkspace.drop(file);
    });
  }

  updateStartupPanelState();
  syncStartupPlayerControls();
}
