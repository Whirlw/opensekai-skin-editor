function resetTransformInputs() {
  const frame = state.workingFrames[0];
  if (!frame) return;
  state.cropRect = {
    x: 0,
    y: 0,
    width: frame.width,
    height: frame.height
  };
  state.imageTransform = createDefaultImageTransform();
  updateCropInputs(state.cropRect);
  updateImageTransformInputs();
  state.previewBaseViewport = null;
  state.previewViewport = null;
  state.snapGuides = null;
}

function calculatePreviewViewport(frame) {
  const canvas = byId('textureImagePreviewCanvas');
  if (!canvas || !frame) return null;
  const margin = Math.max(12, Math.round(Math.max(frame.width, frame.height) * 0.08));
  const workspace = {
    x: -margin,
    y: -margin,
    width: frame.width + margin * 2,
    height: frame.height + margin * 2
  };
  const scale = Math.min((canvas.width - 20) / workspace.width, (canvas.height - 20) / workspace.height, 4);
  return {
    scale,
    offsetX: (canvas.width - workspace.width * scale) / 2 - workspace.x * scale,
    offsetY: (canvas.height - workspace.height * scale) / 2 - workspace.y * scale
  };
}

function drawPreviewTransparencyBackground(ctx, left, top, width, height) {
  const right = left + width;
  const bottom = top + height;
  const visibleLeft = Math.max(0, Math.floor(left));
  const visibleTop = Math.max(0, Math.floor(top));
  const visibleRight = Math.min(ctx.canvas.width, Math.ceil(right));
  const visibleBottom = Math.min(ctx.canvas.height, Math.ceil(bottom));
  if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) return;

  const tileSize = 9;
  const originX = Math.floor(left / tileSize) * tileSize;
  const originY = Math.floor(top / tileSize) * tileSize;
  const startColumn = Math.floor((visibleLeft - originX) / tileSize);
  const endColumn = Math.ceil((visibleRight - originX) / tileSize);
  const startRow = Math.floor((visibleTop - originY) / tileSize);
  const endRow = Math.ceil((visibleBottom - originY) / tileSize);

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  for (let row = startRow; row < endRow; row++) {
    const tileTop = originY + row * tileSize;
    const fillTop = Math.max(visibleTop, tileTop);
    const fillBottom = Math.min(visibleBottom, tileTop + tileSize);
    if (fillBottom <= fillTop) continue;
    for (let column = startColumn; column < endColumn; column++) {
      const tileLeft = originX + column * tileSize;
      const fillLeft = Math.max(visibleLeft, tileLeft);
      const fillRight = Math.min(visibleRight, tileLeft + tileSize);
      if (fillRight <= fillLeft) continue;
      ctx.fillStyle = (row + column) % 2 === 0 ? '#1c1a20' : '#0e0d13';
      ctx.fillRect(fillLeft, fillTop, fillRight - fillLeft, fillBottom - fillTop);
    }
  }
  ctx.restore();
}

function fillPreviewOutsideBounds(ctx, left, top, right, bottom) {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, ctx.canvas.width, Math.max(0, top));
  ctx.fillRect(0, bottom, ctx.canvas.width, Math.max(0, ctx.canvas.height - bottom));
  ctx.fillRect(0, Math.max(0, top), Math.max(0, left), Math.max(0, bottom - top));
  ctx.fillRect(right, Math.max(0, top), Math.max(0, ctx.canvas.width - right), Math.max(0, bottom - top));
}

function renderPreview() {
  const canvas = byId('textureImagePreviewCanvas');
  const frame = state.workingFrames[0];
  const cropRect = state.cropRect;
  if (!canvas || !frame || !cropRect) return;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (!state.previewBaseViewport) {
    state.previewBaseViewport = calculatePreviewViewport(frame);
  }
  if (!state.previewViewport) {
    state.previewViewport = calculateZoomedPreviewViewport(
      frame,
      state.previewBaseViewport,
      state.previewZoom
    );
  }
  if (!state.previewViewport) return;
  const { scale, offsetX, offsetY } = state.previewViewport;
  const renderedFrame = state.previewFrames[0] || frame;
  const outputRect = getTransformedOutputRect(cropRect);

  const outputLeft = offsetX + outputRect.x * scale;
  const outputTop = offsetY + outputRect.y * scale;
  const outputWidth = Math.max(1, outputRect.width * scale);
  const outputHeight = Math.max(1, outputRect.height * scale);
  const outputRight = outputLeft + outputWidth;
  const outputBottom = outputTop + outputHeight;

  drawPreviewTransparencyBackground(ctx, outputLeft, outputTop, outputWidth, outputHeight);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(renderedFrame, outputLeft, outputTop, outputWidth, outputHeight);

  ctx.save();
  fillPreviewOutsideBounds(ctx, outputLeft, outputTop, outputRight, outputBottom);

  ctx.strokeStyle = 'rgba(255, 102, 170, 0.95)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(outputLeft, outputTop, outputWidth, outputHeight);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 2; i++) {
    const gx = outputLeft + (outputWidth * i) / 3;
    const gy = outputTop + (outputHeight * i) / 3;
    ctx.beginPath();
    ctx.moveTo(gx, outputTop);
    ctx.lineTo(gx, outputBottom);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(outputLeft, gy);
    ctx.lineTo(outputRight, gy);
    ctx.stroke();
  }

  const handles = getCropHandlePoints(outputLeft, outputTop, outputRight, outputBottom);
  ctx.fillStyle = '#f4f4f5';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
  ctx.lineWidth = 1;
  for (const point of Object.values(handles)) {
    const size = 7;
    ctx.fillRect(point.x - size / 2, point.y - size / 2, size, size);
    ctx.strokeRect(point.x - size / 2, point.y - size / 2, size, size);
  }

  if (state.snapGuides) {
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = 'rgba(120, 220, 255, 0.95)';
    ctx.lineWidth = 1.25;
    if (Number.isFinite(state.snapGuides.x)) {
      const guideX =
        outputLeft +
        (state.snapGuides.x - cropRect.x) * (outputRect.width / Math.max(1, cropRect.width)) * scale;
      ctx.beginPath();
      ctx.moveTo(guideX, 0);
      ctx.lineTo(guideX, canvas.height);
      ctx.stroke();
    }
    if (Number.isFinite(state.snapGuides.y)) {
      const guideY =
        outputTop +
        (state.snapGuides.y - cropRect.y) * (outputRect.height / Math.max(1, cropRect.height)) * scale;
      ctx.beginPath();
      ctx.moveTo(0, guideY);
      ctx.lineTo(canvas.width, guideY);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function updateMeta() {
  const frame = state.previewFrames[0] || state.workingFrames[0];
  const original = state.originalFrames[0];
  if (!frame || !original) return;
  const sourceSize = byId('textureImageSourceSize');
  const workingSize = byId('textureImageWorkingSize');
  if (sourceSize) sourceSize.textContent = `原始: ${original.width} × ${original.height}px`;
  if (workingSize) workingSize.textContent = `当前: ${frame.width} × ${frame.height}px`;
  renderPreview();
}
