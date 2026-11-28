// Background2DView first bakes sprites to an ARGB32 target. LiveFrontView then
// samples that target again at display resolution. Both samplers are bilinear.
function createAtlasSpriteRaster() {
  const textures = new WeakMap();
  function texture(img) {
    let pixels = textures.get(img);
    if (!pixels) {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      pixels = ctx.getImageData(0, 0, c.width, c.height);
      textures.set(img, pixels);
    }
    return pixels;
  }
  function lerp(data, i, j, stride, fx, fy) {
    // Mesa unorm texture filtering uses eight fractional bits per coordinate.
    const top = data[i] + (((data[j] - data[i]) * fx + 128) >> 8);
    const bottom = data[i + stride] + (((data[j + stride] - data[i + stride]) * fx + 128) >> 8);
    return top + (((bottom - top) * fy + 128) >> 8);
  }
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  function plane(layer, src, dst, bw, bh, viewWidth, viewHeight, stencil, writeMask) {
    const img = src(layer);
    if (!img || img.complete === false) return;
    const { width: iw, height: ih, data } = texture(img);
    const side = Math.min(iw, ih);
    const [u, v, sw, sh] =
      layer.rect ||
      (layer.type === 'jacket' ? [(iw - side) / 2, (ih - side) / 2, side, side] : [0, 0, iw, ih]);
    let [w, h] = layer.size || [viewWidth, viewHeight];
    if (layer.fit || !layer.size) {
      const fit = (layer.fit === 'contain' ? Math.min : Math.max)(w / sw, h / sh);
      w = sw * fit;
      h = sh * fit;
    }
    const [px, py] = layer.position || [0, 0],
      [ax, ay] = layer.pivot || [0.5, 0.5],
      [sx, sy] = layer.scale || [1, 1];
    const [rx, ry, rz] = (layer.rotation || [0, 0, 0]).map(a => (a * Math.PI) / 180);
    // Depth is authored in 1080-high reference units. The stage viewport sets the framing.
    const focal = 540 / Math.tan((21 * Math.PI) / 180);
    function corner(s, t) {
      const x = (s - ax) * w * sx * (layer.flipX ? -1 : 1),
        y = (1 - t - ay) * h * sy * (layer.flipY ? -1 : 1);
      const a = x * Math.cos(rz) - y * Math.sin(rz),
        b = x * Math.sin(rz) + y * Math.cos(rz);
      const depth = 1 + ((layer.depth || 0) - a * Math.sin(ry) + b * Math.sin(rx) * Math.cos(ry)) / focal;
      return [
        (bw / 2) * depth + ((px + a * Math.cos(ry) + b * Math.sin(rx) * Math.sin(ry)) * bw) / viewWidth,
        (bh / 2) * depth - ((py + b * Math.cos(rx)) * bh) / viewHeight,
        depth
      ];
    }
    const corners = [corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)];
    const [origin, right, down] = corners,
      horizontal = sub(right, origin),
      vertical = sub(down, origin);
    const U = cross(vertical, origin),
      V = cross(origin, horizontal),
      D = cross(horizontal, vertical);
    const det = origin.reduce((sum, n, i) => sum + n * D[i], 0);
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12 || corners.every(p => p[2] <= 0)) return;
    let left = 0,
      top = 0,
      endX = bw,
      endY = bh;
    if (corners.every(p => p[2] > 0)) {
      const xs = corners.map(p => p[0] / p[2]),
        ys = corners.map(p => p[1] / p[2]);
      left = Math.max(0, Math.floor(Math.min(...xs)));
      endX = Math.min(bw, Math.ceil(Math.max(...xs)));
      top = Math.max(0, Math.floor(Math.min(...ys)));
      endY = Math.min(bh, Math.ceil(Math.max(...ys)));
    }
    const tint = layer.color || [1, 1, 1, 1];
    const threshold = (layer.cutoff ?? 0.5) * 255;
    for (let y = top; y < endY; y++) {
      const at = a => a[0] * (left + 0.5) + a[1] * (y + 0.5) + a[2];
      let su = at(U),
        sv = at(V),
        den = at(D);
      for (let x = left, p = y * bw + x; x < endX; x++, p++, su += U[0], sv += V[0], den += D[0]) {
        if (stencil && !writeMask && !stencil[p]) continue;
        const k = 1 / den,
          s = su * k,
          t = sv * k;
        if (s < 0 || s >= 1 || t < 0 || t >= 1 || det * k <= 0) continue;
        const tx = Math.max(0, Math.min(iw - 1, u + s * sw - 0.5)),
          ty = Math.max(0, Math.min(ih - 1, v + t * sh - 0.5));
        const ix = Math.floor(tx),
          iy = Math.floor(ty);
        const i = (iy * iw + ix) * 4,
          j = ix < iw - 1 ? i + 4 : i,
          stride = iy < ih - 1 ? iw * 4 : 0;
        const fx = Math.round((tx - ix) * 256),
          fy = Math.round((ty - iy) * 256);
        const alpha = lerp(data, i + 3, j + 3, stride, fx, fy);
        if (writeMask) {
          if (alpha > threshold) stencil[p] = 1;
          continue;
        }
        const a = (alpha * tint[3]) / 255;
        if (!a) continue;
        dst[p * 4 + 3] = 255 * a + dst[p * 4 + 3] * (1 - a);
        for (let ch = 0; ch < 3; ch++) {
          const d = p * 4 + ch;
          dst[d] = lerp(data, i + ch, j + ch, stride, fx, fy) * tint[ch] * a + dst[d] * (1 - a);
        }
      }
    }
  }
  function renderBackground(ctx, width, height, viewWidth, viewHeight, layers, src, transparent = false) {
    // Default live quality in ScreenConfig, with the aspect correction in BaseLiveController.
    const bh = Math.max(1, Math.floor(Math.min(height, 1080, Math.max(560, height * 0.6))));
    const bw = Math.max(1, Math.round((bh * width) / height));
    const result = ctx.createImageData(width, height);
    const dst = new Uint8ClampedArray(bw * bh * 4);
    let mask;
    for (const layer of layers) {
      if (layer.mask) {
        mask ??= new Uint8Array(bw * bh);
        mask.fill(0);
        for (const m of [layer.mask].flat()) plane(m, src, dst, bw, bh, viewWidth, viewHeight, mask, true);
      }
      plane(layer, src, dst, bw, bh, viewWidth, viewHeight, layer.mask ? mask : null, false);
    }
    const xs = new Int32Array(width),
      xf = new Uint16Array(width);
    for (let x = 0; x < width; x++) {
      const tx = Math.max(0, Math.min(bw - 1, ((x + 0.5) * bw) / width - 0.5));
      xs[x] = Math.floor(tx);
      xf[x] = Math.round((tx - xs[x]) * 256);
    }
    for (let y = 0; y < height; y++) {
      const ty = Math.max(0, Math.min(bh - 1, ((y + 0.5) * bh) / height - 0.5)),
        iy = Math.floor(ty);
      const fy = Math.round((ty - iy) * 256),
        stride = iy < bh - 1 ? bw * 4 : 0;
      for (let x = 0, d = y * width * 4; x < width; x++, d += 4) {
        const i = (iy * bw + xs[x]) * 4,
          j = xs[x] < bw - 1 ? i + 4 : i;
        for (let ch = 0; ch < 3; ch++) result.data[d + ch] = lerp(dst, i + ch, j + ch, stride, xf[x], fy);
        const alpha = transparent ? lerp(dst, i + 3, j + 3, stride, xf[x], fy) : 255;
        result.data[d + 3] = alpha;
        if (alpha > 0 && alpha < 255)
          for (let ch = 0; ch < 3; ch++) result.data[d + ch] *= 255 / alpha;
      }
    }
    ctx.putImageData(result, 0, 0);
  }
  // NotePairLine uses SrcAlpha / OneMinusSrcAlpha for all four channels.
  // Canvas source-over uses a different alpha equation. Blend the strip in
  // framebuffer coordinates before its heads and the subsequent HUD are drawn.
  const stripCanvas = document.createElement('canvas');
  const stripContext = stripCanvas.getContext('2d', { willReadFrequently: true });
  function readStrip(c, x, y, width, height) {
    // Overlaps need the actual destination alpha. Read just their bounds on a
    // scratch surface so Chromium keeps the main playback canvas accelerated.
    if (stripCanvas.width < width) stripCanvas.width = width;
    if (stripCanvas.height < height) stripCanvas.height = height;
    stripContext.clearRect(0, 0, width, height);
    stripContext.drawImage(c.canvas, x, y, width, height, 0, 0, width, height);
    return stripContext.getImageData(0, 0, width, height);
  }
  function pairStrip(c, img, rect, left, right, previousStrips, compositable = false) {
    if (img.complete === false || left.x === right.x) return;
    const { width: iw, height: ih, data } = texture(img);
    const tr = c.getTransform();
    const x0 = left.x * tr.a + tr.e,
      x1 = right.x * tr.a + tr.e;
    const top0 = (left.y - left.h / 2) * tr.d + tr.f,
      top1 = (right.y - right.h / 2) * tr.d + tr.f;
    const h0 = left.h * tr.d,
      h1 = right.h * tr.d;
    if (h0 <= 0 || h1 <= 0 || x0 === x1) return;
    const x = Math.max(0, Math.ceil(Math.min(x0, x1) - 0.5)),
      y = Math.max(0, Math.ceil(Math.min(top0, top1) - 0.5));
    const width = Math.min(c.canvas.width, Math.ceil(Math.max(x0, x1) - 0.5)) - x;
    const height = Math.min(c.canvas.height, Math.ceil(Math.max(top0 + h0, top1 + h1) - 0.5)) - y;
    if (width <= 0 || height <= 0) return;
    const rightEdge = x + width, bottom = y + height;
    // The stage starts opaque. Only earlier pair strips can have reduced its alpha.
    const opaque = compositable || previousStrips && !previousStrips.some(box =>
      x < box.right && rightEdge > box.x && y < box.bottom && bottom > box.y);
    previousStrips?.push({ x, y, right: rightEdge, bottom });
    const dest = opaque ? stripContext.createImageData(width, height * 2) : readStrip(c, x, y, width, height);
    const maskOffset = width * height * 4;
    const [rx, ry, rw, rh] = rect;
    for (let col = 0; col < width; col++) {
      const u = (x + col + 0.5 - x0) / (x1 - x0);
      const tx = Math.max(0, Math.min(iw - 1, rx + rw * u - 0.5)),
        ix = Math.floor(tx),
        fx = Math.round((tx - ix) * 256);
      const top = top0 + (top1 - top0) * u,
        diagonal = (1 - u) * h0;
      for (let row = 0; row < height; row++) {
        const offset = y + row + 0.5 - top;
        const v = offset <= diagonal ? offset / h0 : 1 - u + (offset - diagonal) / h1;
        if (v < 0 || v >= 1) continue;
        const ty = Math.max(0, Math.min(ih - 1, ry + rh * (1 - v) - 0.5)),
          iy = Math.floor(ty),
          fy = Math.round((ty - iy) * 256);
        const i = (iy * iw + ix) * 4,
          j = ix < iw - 1 ? i + 4 : i,
          stride = iy < ih - 1 ? iw * 4 : 0;
        const alpha = lerp(data, i + 3, j + 3, stride, fx, fy);
        if (!alpha) continue;
        const d = (row * width + col) * 4;
        if (opaque) {
          for (let ch = 0; ch < 3; ch++) dest.data[d + ch] = lerp(data, i + ch, j + ch, stride, fx, fy);
          dest.data[d + 3] = alpha;
          dest.data[maskOffset + d + 3] = alpha * (1 - alpha / 255);
          continue;
        }
        for (let ch = 0; ch < 4; ch++) {
          const source = ch === 3 ? alpha : lerp(data, i + ch, j + ch, stride, fx, fy);
          dest.data[d + ch] = (source * alpha + dest.data[d + ch] * (255 - alpha)) / 255;
        }
      }
    }
    if (!opaque) {
      c.putImageData(dest, x, y);
      return;
    }
    // Over an opaque destination, source-over gives the shader's RGB. Removing
    // a*(1-a) of the result then gives its alpha, a*a + (1-a), without a readback.
    if (stripCanvas.width < width) stripCanvas.width = width;
    if (stripCanvas.height < height * 2) stripCanvas.height = height * 2;
    stripContext.putImageData(dest, 0, 0);
    c.save();
    c.resetTransform();
    c.drawImage(stripCanvas, 0, 0, width, height, x, y, width, height);
    if (!compositable) {
      c.globalCompositeOperation = 'destination-out';
      c.drawImage(stripCanvas, 0, height, width, height, x, y, width, height);
    }
    c.restore();
  }
  return { renderBackground, pairStrip, invalidate: img => textures.delete(img) };
}
