function initLeftPanelUI() {
  const leftPanel = document.getElementById('leftInfoPanel');
  const leftPanelToggle = document.getElementById('leftPanelToggle');
  if (leftPanel && leftPanelToggle) {
    leftPanelToggle.addEventListener('click', () => {
      leftPanel.classList.toggle('collapsed');
      const isCollapsed = leftPanel.classList.contains('collapsed');
      leftPanelToggle.innerHTML = isCollapsed
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><polyline points="9 18 15 12 9 6"></polyline></svg>`
        : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><polyline points="15 18 9 12 15 6"></polyline></svg>`;
      leftPanelToggle.title = isCollapsed ? '展开面板' : '收起面板';
    });
  }
}

function toggleFullscreen() {
  const elem = document.getElementById('stageViewport');
  if (!elem) return;
  if (!document.fullscreenElement && !document.webkitFullscreenElement) {
    if (elem.requestFullscreen) {
      elem.requestFullscreen().catch(() => {});
    } else if (elem.webkitRequestFullscreen) {
      elem.webkitRequestFullscreen();
    }
  } else {
    if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    } else if (document.webkitExitFullscreen) {
      document.webkitExitFullscreen();
    }
  }
}

if (ui.fullscreenBtn) {
  ui.fullscreenBtn.addEventListener('click', e => {
    e.stopPropagation();
    toggleFullscreen();
  });
}

window.addEventListener('resize', drawFrame);
document.addEventListener('fullscreenchange', () => {
  setTimeout(drawFrame, 50);
});
document.addEventListener('webkitfullscreenchange', () => {
  setTimeout(drawFrame, 50);
});

if (typeof ResizeObserver !== 'undefined' && ui.canvasWrapper) {
  const ro = new ResizeObserver(() => {
    drawFrame();
  });
  ro.observe(ui.canvasWrapper);
}

initLeftPanelUI();
initSkinEditorDialogUI();
initTextureImageEditorUI();
initStartupActionsUI();
requestAnimationFrame(drawFrame);
