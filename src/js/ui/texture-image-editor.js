function cloneFrame(source) {
  const frame = document.createElement('canvas');
  frame.width = source.naturalWidth || source.width;
  frame.height = source.naturalHeight || source.height;
  frame.getContext('2d').drawImage(source, 0, 0);
  return frame;
}

function refreshLivePreview() {
  state.previewFrames = buildPreviewFrames().map(frame =>
    applyRgbAdjustmentToCanvas(frame, state.rgbAdjustment)
  );
  AtlasScene.textureDraft(state.selected, state.previewFrames[0]);
  updateMeta();
}

function scheduleLivePreview() {
  clearTimeout(state.livePreviewTimer);
  state.livePreviewTimer = setTimeout(() => {
    state.livePreviewTimer = null;
    try {
      refreshLivePreview();
    } catch (error) {
      showToast('预览参数无效', error.message);
    }
  }, 120);
}

function isTabDirty(tab) {
  return !!tab.editorHistoryTransaction || tab.editorUndoStack.length > 0;
}

function activateTab(id) {
  if (state.selected && state.id !== id) commitEditorHistory();
  if (state.id === id) return;
  state = tabs.find(tab => tab.id === id);
  updateCropInputs(state.cropRect);
  updateImageTransformInputs();
  updateRgbAdjustmentInputs();
  updatePreviewZoomControls();
  refreshLivePreview();
  updateEditorHistoryButtons();
}

function openLibraryEditor(source) {
  let tab = tabs.find(t => t.selected.path === source.path && t.selected.atlasBlob === source.atlasBlob);
  if (!tab) {
    tab = createEditorState();
    tab.id = nextTextureTabId++;
    tab.selected = source;
    const frame = cloneFrame(source.image);
    tab.originalFrames = [frame];
    tab.workingFrames = [frame];
    tab.cropRect = { x: 0, y: 0, width: frame.width, height: frame.height };
    tabs.push(tab);
  }
  const modal = byId('textureImageEditorModal');
  modal.style.display = 'flex';
  modal.classList.add('active');
  bringFloatingWindowToFront('texture-editor');
  activateTab(tab.id);
}

function removeTextureTab(tab) {
  clearTimeout(tab.livePreviewTimer);
  clearTimeout(tab.editorHistoryTimer);
  tabs.splice(tabs.indexOf(tab), 1);
  if (tab !== state) {
    renderTabs();
    return;
  }
  state = createEditorState();
  if (tabs.length) activateTab(tabs[tabs.length - 1].id);
  else {
    AtlasScene.textureDraft(null);
    const modal = byId('textureImageEditorModal');
    modal.classList.remove('active');
    modal.style.display = 'none';
    renderTabs();
  }
}

let closingTextures = false;
async function closeTextureTabs(items, decision) {
  if (closingTextures || !items.length) return;
  closingTextures = true;
  const modal = byId('textureImageEditorDialog');
  modal.inert = true;
  try {
    const dirty = items.filter(isTabDirty);
    if (!decision && dirty.length) {
      decision = await requestUnsavedDecision({ count: dirty.length, title: dirty[0].selected.path });
      if (decision === 'cancel') return;
    }
    for (const tab of items) {
      if (decision === 'save' && (items.length === 1 || isTabDirty(tab))) {
        activateTab(tab.id);
        commitEditorHistory();
        refreshLivePreview();
        await AtlasWorkspace.saveTexture(tab.selected, tab.previewFrames[0]);
      }
      removeTextureTab(tab);
    }
  } catch (error) {
    showToast('贴图操作失败', error.message);
  } finally {
    modal.inert = false;
    closingTextures = false;
  }
}

function replaceWorkingFrame(frame, description) {
  beginEditorHistory(description);
  state.workingFrames = [frame];
  state.contentBoundsCache = null;
  resetTransformInputs();
  resetRgbAdjustmentInputs();
  refreshLivePreview();
  commitEditorHistory();
}

const textureImageEditorUi = {
  openLibraryEditor,
  undo: undoEditorHistory,
  redo: redoEditorHistory,
  getState: () => ({ dirtyTabCount: tabs.filter(isTabDirty).length })
};

function requestUnsavedDecision(options = {}) {
  const modal = byId('textureImageUnsavedModal');
  if (!modal) return Promise.resolve(options.count > 1 ? 'save' : 'discard');
  const titleEl = byId('textureImageUnsavedTitle');
  const textEl = byId('textureImageUnsavedText');
  const saveBtn = byId('textureImageUnsavedSaveBtn');
  const discardBtn = byId('textureImageUnsavedDiscardBtn');
  const cancelBtn = byId('textureImageUnsavedCancelBtn');
  const backdrop = byId('textureImageUnsavedBackdrop');

  if (titleEl) titleEl.textContent = window.I18n.t('保存未提交的编辑？');
  if (textEl) {
    textEl.textContent =
      options.count > 1
        ? window.I18n.t('有 {count} 个贴图标签包含未保存的编辑。', { count: options.count })
        : window.I18n.t('“{title}”有未保存的编辑。', {
            title: window.I18n.t(options.title || '当前贴图')
          });
  }
  if (saveBtn) saveBtn.textContent = window.I18n.t(options.count > 1 ? '保存全部' : '保存');

  return new Promise(resolve => {
    const finish = decision => {
      modal.style.display = 'none';
      if (saveBtn) saveBtn.onclick = null;
      if (discardBtn) discardBtn.onclick = null;
      if (cancelBtn) cancelBtn.onclick = null;
      if (backdrop) backdrop.onclick = null;
      window.removeEventListener('keydown', onKeyDown, true);
      resolve(decision);
    };
    const onKeyDown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish('cancel');
    };
    if (saveBtn) saveBtn.onclick = () => finish('save');
    if (discardBtn) discardBtn.onclick = () => finish('discard');
    if (cancelBtn) cancelBtn.onclick = () => finish('cancel');
    if (backdrop) backdrop.onclick = () => finish('cancel');
    window.addEventListener('keydown', onKeyDown, true);
    modal.style.display = 'flex';
  });
}

function initTextureImageEditorUI() {
  byId('textureImageEditorCloseBtn').onclick = byId('textureImageEditorBackdrop').onclick = () =>
    closeTextureTabs([...tabs]);
  byId('textureImageCancelBtn').onclick = () => closeTextureTabs([state], 'discard');
  byId('textureImageApplyBtn').onclick = () => closeTextureTabs([state], 'save');
  byId('textureImageResetBtn').onclick = () => replaceWorkingFrame(state.originalFrames[0], '重置贴图');
  byId('textureImageBlankBtn').onclick = () => {
    const blank = document.createElement('canvas');
    blank.width = blank.height = 1;
    replaceWorkingFrame(blank, '设为空白');
  };
  byId('textureImageUndoBtn').onclick = undoEditorHistory;
  byId('textureImageRedoBtn').onclick = redoEditorHistory;
  byId('textureImagePreviewZoom').oninput = e => setPreviewZoom(e.target.value);
  byId('textureImagePreviewZoomIn').onclick = () => setPreviewZoom(state.previewZoom + PREVIEW_ZOOM_STEP);
  byId('textureImagePreviewZoomOut').onclick = () => setPreviewZoom(state.previewZoom - PREVIEW_ZOOM_STEP);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && tabs.length && !closingTextures) {
      event.preventDefault();
      void closeTextureTabs([...tabs]);
    }
  });
  initCropCanvasInteractions();
  const liveInputIds = [
    'textureImageCropLeft',
    'textureImageCropRight',
    'textureImageCropTop',
    'textureImageCropBottom'
  ];
  const transformInputIds = ['textureImageScalePercent', 'textureImageStretchX', 'textureImageStretchY'];
  for (const id of liveInputIds) {
    const input = byId(id);
    if (input) {
      input.addEventListener('input', () => {
        if (!state.selected) return;
        beginEditorHistory('调整裁剪与扩边', { group: 'crop-input', autoCommitMs: 450 });
        scheduleLivePreview();
      });
    }
  }
  for (const id of transformInputIds) {
    const input = byId(id);
    if (input) {
      input.addEventListener('input', () => {
        if (!state.selected) return;
        if (input.value === '') return;
        beginEditorHistory('调整拉伸与缩放', {
          group: 'image-transform-input',
          autoCommitMs: 450
        });
        try {
          const next = cloneImageTransform(state.imageTransform);
          if (id === 'textureImageScalePercent') {
            const value = Number(input.value);
            if (!Number.isFinite(value) || value < 1 || value > 5000) {
              throw new Error('放大百分比必须在 1 到 5000 之间');
            }
            next.scalePercent = value;
          } else if (id === 'textureImageStretchX') {
            const value = Number(input.value);
            if (!Number.isFinite(value) || !Number.isInteger(value)) {
              throw new Error('横向拉伸必须是整数');
            }
            next.stretchX = value;
          } else {
            const value = Number(input.value);
            if (!Number.isFinite(value) || !Number.isInteger(value)) {
              throw new Error('纵向拉伸必须是整数');
            }
            next.stretchY = value;
          }
          setImageTransform(next, { centerAnchor: true, refresh: false });
          scheduleLivePreview();
        } catch (err) {
          updateImageTransformInputs();
          showToast('拉伸与缩放参数无效', err.message || '请检查输入值');
        }
      });
    }
  }
  for (const channel of ['r', 'g', 'b']) {
    const range = byId(`textureImageRgb${channel.toUpperCase()}`);
    const number = byId(`textureImageRgb${channel.toUpperCase()}Value`);
    const onInput = rawValue => {
      if (!state.selected) return;
      if (rawValue === '') return;
      const value = normalizeRgbAdjustmentChannel(rawValue);
      beginEditorHistory('调整贴图RGB通道', {
        group: 'rgb-adjustment-input',
        autoCommitMs: 140
      });
      state.rgbAdjustment[channel] = value;
      if (range && range.value !== String(value)) {
        range.value = String(value);
      }
      if (number && number.value !== String(value)) {
        number.value = String(value);
      }
      if (range) updateTextureRangeFill(range);
      scheduleLivePreview();
    };
    if (range) {
      range.addEventListener('input', () => onInput(range.value));
      range.addEventListener('change', () => commitEditorHistory());
    }
    if (number) {
      number.addEventListener('input', () => onInput(number.value));
      number.addEventListener('change', () => commitEditorHistory());
      number.addEventListener('blur', () => commitEditorHistory());
    }
  }
  const rgbResetBtn = byId('textureImageRgbResetBtn');
  if (rgbResetBtn) {
    rgbResetBtn.onclick = () => {
      if (!state.selected) return;
      beginEditorHistory('重置贴图RGB通道', { group: 'rgb-adjustment-reset' });
      resetRgbAdjustmentInputs();
      scheduleLivePreview();
    };
  }
}
