// ============================================================================
// texture-image-editor-frame-edit.js - 编辑帧构建、预览帧与等比拉伸修复
// 由 texture-image-editor.js 按职责拆分；所有脚本共享既有经典脚本作用域。
// ============================================================================

function getCurrentEditParams() {
  const baseFrame = state.workingFrames[0];
  const hasNewCropInputs = !!(
    byId('textureImageCropLeft') ||
    byId('textureImageCropRight') ||
    byId('textureImageCropTop') ||
    byId('textureImageCropBottom')
  );
  if (hasNewCropInputs) {
    const left = parseIntegerInput('textureImageCropLeft', '左边界', -MAX_TEXTURE_DIMENSION);
    const right = parseIntegerInput('textureImageCropRight', '右边界', -MAX_TEXTURE_DIMENSION);
    const top = parseIntegerInput('textureImageCropTop', '上边界', -MAX_TEXTURE_DIMENSION);
    const bottom = parseIntegerInput('textureImageCropBottom', '下边界', -MAX_TEXTURE_DIMENSION);
    const cropRect = getCropRectFromInputValues(
      {
        left,
        right,
        top,
        bottom,
        width: null,
        height: null
      },
      baseFrame
    );
    return {
      left: -cropRect.x,
      right: cropRect.x + cropRect.width - baseFrame.width,
      top: -cropRect.y,
      bottom: cropRect.y + cropRect.height - baseFrame.height,
      cropLeft: -cropRect.x,
      cropRight: cropRect.x + cropRect.width - baseFrame.width,
      cropTop: -cropRect.y,
      cropBottom: cropRect.y + cropRect.height - baseFrame.height,
      cropX: cropRect.x,
      cropY: cropRect.y,
      imageTransform: cloneImageTransform(state.imageTransform)
    };
  }
  const widthDelta = parseIntegerInput('textureImageCropWidth', '宽度变化');
  const heightDelta = parseIntegerInput('textureImageCropHeight', '高度变化');
  const cropRect = getCropRectFromInputValues(
    {
      left: null,
      right: null,
      top: null,
      bottom: null,
      width: widthDelta,
      height: heightDelta
    },
    baseFrame
  );
  return {
    cropX: cropRect.x,
    cropY: cropRect.y,
    widthDelta: cropRect.width - baseFrame.width,
    heightDelta: cropRect.height - baseFrame.height,
    imageTransform: cloneImageTransform(state.imageTransform)
  };
}
function buildEditedFrames(sourceFrames, params) {
  if (!sourceFrames || sourceFrames.length === 0 || !params) return null;
  const baseFrame = sourceFrames[0];
  let cropX, cropY, cropWidth, cropHeight;
  if (params.left != null || params.right != null || params.top != null || params.bottom != null) {
    const left = Number(params.left) || 0;
    const right = Number(params.right) || 0;
    const top = Number(params.top) || 0;
    const bottom = Number(params.bottom) || 0;
    cropX = -left;
    cropY = -top;
    cropWidth = baseFrame.width + left + right;
    cropHeight = baseFrame.height + top + bottom;
  } else {
    cropX = Number(params.cropX) || 0;
    cropY = Number(params.cropY) || 0;
    cropWidth = baseFrame.width + (Number(params.widthDelta) || 0);
    cropHeight = baseFrame.height + (Number(params.heightDelta) || 0);
  }
  if (cropWidth < 1 || cropHeight < 1) {
    throw new Error('输出宽度和高度必须至少为 1px');
  }
  const cropRect = {
    x: cropX,
    y: cropY,
    width: cropWidth,
    height: cropHeight
  };
  const outputRect = getTransformedOutputRect(cropRect, params.imageTransform, baseFrame);
  validateOutputSize(cropWidth, cropHeight);
  validateOutputSize(outputRect.width, outputRect.height);
  const identityTransform = !hasImageTransform(params.imageTransform);
  const scaleX = outputRect.width / cropWidth;
  const scaleY = outputRect.height / cropHeight;
  const drawX = -cropX * scaleX;
  const drawY = -cropY * scaleY;
  const frames = sourceFrames.map(frame => {
    const output = document.createElement('canvas');
    output.width = outputRect.width;
    output.height = outputRect.height;
    const ctx = output.getContext('2d');
    if (identityTransform) {
      // Keep ordinary crop/extension pixel-exact. This path must not
      // pass through the scaler, otherwise some browsers slightly
      // resample even when the destination dimensions are unchanged.
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(frame, drawX, drawY);
    } else {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(frame, drawX, drawY, frame.width * scaleX, frame.height * scaleY);
    }
    return output;
  });
  return { frames, cropRect, outputRect };
}

function buildPreviewFrames() {
  if (state.workingFrames.length === 0) return [];
  const params = getCurrentEditParams();
  const result = buildEditedFrames(state.workingFrames, params);
  if (!result) return [];
  state.cropRect = result.cropRect;
  updateCropInputs(state.cropRect);
  return result.frames;
}

function parseIntegerInput(id, label, min) {
  const input = byId(id);
  const value = input ? Number(input.value) : NaN;
  if (!Number.isFinite(value) || !Number.isInteger(value) || (min != null && value < min)) {
    throw new Error(min != null ? `${label}必须是大于等于 ${min} 的整数` : `${label}必须是整数`);
  }
  return value;
}

function validateOutputSize(width, height) {
  if (
    width > MAX_TEXTURE_DIMENSION ||
    height > MAX_TEXTURE_DIMENSION ||
    width * height > MAX_TEXTURE_PIXELS
  ) {
    throw new Error(`输出尺寸过大，单边不能超过 ${MAX_TEXTURE_DIMENSION}px`);
  }
}
