// ============================================================================
// texture-image-editor-preview-zoom.js - 贴图预览缩放、选中摘要与长条控件状态
// 由 texture-image-editor.js 按职责拆分；所有脚本共享既有经典脚本作用域。
// ============================================================================

function clampPreviewZoom(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 1;
  const stepped = Math.round(numeric / PREVIEW_ZOOM_STEP) * PREVIEW_ZOOM_STEP;
  return Math.max(PREVIEW_ZOOM_MIN, Math.min(PREVIEW_ZOOM_MAX, stepped));
}

function updatePreviewZoomControls() {
  const range = byId('textureImagePreviewZoom');
  const output = byId('textureImagePreviewZoomValue');
  const zoomOut = byId('textureImagePreviewZoomOut');
  const zoomIn = byId('textureImagePreviewZoomIn');
  const zoom = clampPreviewZoom(state.previewZoom);
  state.previewZoom = zoom;

  if (range) {
    range.value = String(zoom);
    updateTextureRangeFill(range);
  }
  if (output) output.textContent = `${Math.round(zoom * 100)}%`;
  if (zoomOut) zoomOut.disabled = zoom <= PREVIEW_ZOOM_MIN + 0.001;
  if (zoomIn) zoomIn.disabled = zoom >= PREVIEW_ZOOM_MAX - 0.001;
}

function calculateZoomedPreviewViewport(frame, baseViewport, zoom) {
  const canvas = byId('textureImagePreviewCanvas');
  if (!canvas || !frame || !baseViewport) return null;
  const scale = baseViewport.scale * zoom;
  return {
    scale,
    offsetX: (canvas.width - frame.width * scale) / 2,
    offsetY: (canvas.height - frame.height * scale) / 2
  };
}

function refreshPreviewZoom(options = {}) {
  const frame = state.workingFrames[0];
  if (!frame) {
    state.previewBaseViewport = null;
    state.previewViewport = null;
  } else {
    if (!state.previewBaseViewport) {
      state.previewBaseViewport = calculatePreviewViewport(frame);
    }
    state.previewViewport = calculateZoomedPreviewViewport(
      frame,
      state.previewBaseViewport,
      state.previewZoom
    );
    if (state.previewViewport && options.anchor && options.anchor.worldX != null) {
      state.previewViewport.offsetX =
        options.anchor.canvasX - options.anchor.worldX * state.previewViewport.scale;
      state.previewViewport.offsetY =
        options.anchor.canvasY - options.anchor.worldY * state.previewViewport.scale;
    }
  }
  updatePreviewZoomControls();
  if (options.render !== false) renderPreview();
}

function setPreviewZoom(value, anchor = null) {
  const next = clampPreviewZoom(value);
  if (Math.abs(next - state.previewZoom) < 0.001) {
    updatePreviewZoomControls();
    return;
  }
  let zoomAnchor = null;
  if (anchor && state.previewViewport) {
    zoomAnchor = {
      canvasX: anchor.x,
      canvasY: anchor.y,
      worldX: (anchor.x - state.previewViewport.offsetX) / state.previewViewport.scale,
      worldY: (anchor.y - state.previewViewport.offsetY) / state.previewViewport.scale
    };
  }
  state.previewZoom = next;
  refreshPreviewZoom({ anchor: zoomAnchor });
}

function getPreviewCanvasPoint(clientX, clientY) {
  const canvas = byId('textureImagePreviewCanvas');
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    x: ((clientX - rect.left) * canvas.width) / rect.width,
    y: ((clientY - rect.top) * canvas.height) / rect.height
  };
}
