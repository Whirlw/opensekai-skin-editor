// Draws the Next SEKAI engine's quads with WebGL, as OpenSekai's NextSekaiQuadMesh and its shaders do.
//   AtlasStageRenderer.create() -> renderer | null (no WebGL)
//   renderer.setAtlas(base, patches)  base: the note set's next_sekai.png; patches: [{ region: {x, y, width, height}, cell,
//     image, rect: [x, y, w, h] }] drawn over the regions as NextSekaiSkinPatch does (Sekai/NextSekai/SkinPatch)
//   renderer.render(batch, width, height, aspect) -> canvas  batch: { count, corners, rects, colors, order, flat,
//     recolor } laid out as SonolusQuadBatch's arrays (corners bl tl tr br in Sonolus units, rects left bottom right
//     top with v up, colours RGBA bytes); the canvas holds the frame with premultiplied alpha.
const AtlasStageRenderer = (() => {
  const Layout = typeof AtlasNextSekaiLayout !== 'undefined' ? AtlasNextSekaiLayout : null;

  // Sekai/NextSekai/Quad: unlit, vertex-coloured, the texture coordinate divided by its third component per pixel,
  // with the luminance recolouring of a styled sprite in the fourth. Output premultiplied, blended One/1-SrcAlpha.
  const QUAD_VS = `attribute vec2 position; attribute vec4 uvq; attribute vec4 color;
    uniform float aspect; varying vec4 v_uvq; varying vec4 v_color;
    void main() { v_uvq = uvq; v_color = color; gl_Position = vec4(position.x / aspect, position.y, 0.0, 1.0); }`;
  const QUAD_FS = `precision mediump float; uniform sampler2D tex; varying vec4 v_uvq; varying vec4 v_color;
    void main() {
      vec4 t = texture2D(tex, v_uvq.xy / v_uvq.z);
      float light = dot(t.rgb, vec3(0.299, 0.587, 0.114));
      vec3 styled = mix(vec3(0.0), v_color.rgb, clamp(light * 2.0, 0.0, 1.0));
      styled = mix(styled, vec3(1.0), clamp(light * 2.0 - 1.0, 0.0, 1.0));
      vec3 rgb = mix(t.rgb * v_color.rgb, styled, v_uvq.w);
      float a = t.a * v_color.a;
      gl_FragColor = vec4(rgb * a, a);
    }`;
  // Sekai/NextSekai/SkinPatch: the art's rectangle clamped half a texel in, alpha 0 past it (the region's gutter).
  const PATCH_VS = `attribute vec2 position; attribute vec2 uv; varying vec2 v_uv;
    void main() { v_uv = uv; gl_Position = vec4(position, 0.0, 1.0); }`;
  const PATCH_FS = `precision mediump float; uniform sampler2D tex; uniform vec4 source; uniform vec2 texel;
    varying vec2 v_uv;
    void main() {
      vec2 uv = clamp(v_uv, source.xy + texel * 0.5, source.zw - texel * 0.5);
      vec4 c = texture2D(tex, uv);
      bool inside = all(greaterThanEqual(v_uv, source.xy)) && all(lessThanEqual(v_uv, source.zw));
      gl_FragColor = vec4(c.rgb, inside ? c.a : 0.0);
    }`;

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  // The weights of a quad's corners from where its diagonals cross (SonolusQuadBatch.Weights).
  function weights(x0, y0, x1, y1, x2, y2, x3, y3, out) {
    out[0] = out[1] = out[2] = out[3] = 1;
    const ax = x2 - x0, ay = y2 - y0, bx = x3 - x1, by = y3 - y1;
    const d = ax * by - ay * bx;
    if (Math.abs(d) < 1e-12) return out;
    const t = ((x1 - x0) * by - (y1 - y0) * bx) / d;
    const s = ((x1 - x0) * ay - (y1 - y0) * ax) / d;
    if (t <= 0 || t >= 1 || s <= 0 || s >= 1) return out;
    out[0] = 1 / (1 - t);
    out[2] = 1 / t;
    out[1] = 1 / (1 - s);
    out[3] = 1 / s;
    return out;
  }

  function create() {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: true,
      preserveDrawingBuffer: true });
    if (!gl) return null;
    const quad = program(gl, QUAD_VS, QUAD_FS), patch = program(gl, PATCH_VS, PATCH_FS);
    const quadAttr = ['position', 'uvq', 'color'].map(n => gl.getAttribLocation(quad, n));
    const patchAttr = ['position', 'uv'].map(n => gl.getAttribLocation(patch, n));
    const buffers = { position: gl.createBuffer(), uvq: gl.createBuffer(), color: gl.createBuffer(),
      index: gl.createBuffer(), patch: gl.createBuffer() };
    let capacity = 0, positions, uvqs, colors, indices;
    const sources = new Map();
    let atlas = null, framebuffer = null;
    const q = [1, 1, 1, 1];

    function texture(image) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    }
    function source(image) {
      let t = sources.get(image);
      if (!t) sources.set(image, (t = texture(image)));
      return t;
    }

    // The atlas, then each slot's art over its region, into a texture the stage draws with.
    function setAtlas(base, patches = []) {
      const W = Layout?.WIDTH ?? 2048, H = Layout?.HEIGHT ?? 1536, GUTTER = Layout?.GUTTER ?? 4;
      const INSET = Layout?.CELL_INSET ?? 1;
      for (const t of sources.values()) gl.deleteTexture(t);
      sources.clear();
      if (atlas) gl.deleteTexture(atlas);
      if (framebuffer) gl.deleteFramebuffer(framebuffer);
      atlas = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, atlas, 0);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.BLEND);
      gl.useProgram(patch);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.patch);
      gl.enableVertexAttribArray(patchAttr[0]);
      gl.enableVertexAttribArray(patchAttr[1]);
      gl.vertexAttribPointer(patchAttr[0], 2, gl.FLOAT, false, 16, 0);
      gl.vertexAttribPointer(patchAttr[1], 2, gl.FLOAT, false, 16, 8);
      const clipX = x => x / W * 2 - 1, clipY = y => 1 - y / H * 2;
      function draw(image, u0, v0, u1, v1, left, above, right, below, uL, vA, uR, vB) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, source(image));
        gl.uniform1i(gl.getUniformLocation(patch, 'tex'), 0);
        gl.uniform4f(gl.getUniformLocation(patch, 'source'), u0, v0, u1, v1);
        gl.uniform2f(gl.getUniformLocation(patch, 'texel'), 1 / image.width, 1 / image.height);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
          clipX(left), clipY(below), uL, vB, clipX(left), clipY(above), uL, vA, clipX(right), clipY(above), uR, vA,
          clipX(left), clipY(below), uL, vB, clipX(right), clipY(above), uR, vA, clipX(right), clipY(below), uR, vB
        ]), gl.STREAM_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      draw(base, 0, 0, 1, 1, 0, 0, W, H, 0, 1, 1, 0);
      for (const p of patches) {
        const { region, image } = p;
        const [rx, ry, rw, rh] = p.rect ?? [0, 0, image.width, image.height];
        const inset = p.cell ? INSET : 0;
        const top = region.y + inset, height = region.height - 2 * inset, width = region.width;
        // Pack rectangles are measured from the image's top; texture coordinates run up from its bottom.
        const u0 = rx / image.width, u1 = (rx + rw) / image.width;
        const v0 = 1 - (ry + rh) / image.height, v1 = 1 - ry / image.height;
        const left = region.x - GUTTER, right = region.x + region.width + GUTTER;
        const above = region.y - GUTTER, below = region.y + region.height + GUTTER;
        draw(image, u0, v0, u1, v1, left, above, right, below,
          u0 + (left - region.x) / width * (u1 - u0), v1 - (above - top) / height * (v1 - v0),
          u0 + (right - region.x) / width * (u1 - u0), v1 - (below - top) / height * (v1 - v0));
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    function grow(count) {
      if (count <= capacity) return;
      capacity = Math.max(count, capacity * 2, 256);
      positions = new Float32Array(capacity * 8);
      uvqs = new Float32Array(capacity * 16);
      colors = new Uint8Array(capacity * 16);
      indices = new Uint32Array(capacity * 6);
      for (let i = 0; i < capacity; i++) indices.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.index);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    }

    function render(batch, width, height, aspect) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!atlas || !batch?.count) return canvas;
      if (!gl.getExtension('OES_element_index_uint')) throw new Error('WebGL 缺少 32 位索引');
      const n = batch.count;
      grow(n);
      const { corners, rects, order, flat, recolor } = batch;
      for (let i = 0; i < n; i++) {
        const k = order ? order[i] : i, c = k * 8, r = k * 4;
        const x0 = corners[c], y0 = corners[c + 1], x1 = corners[c + 2], y1 = corners[c + 3];
        const x2 = corners[c + 4], y2 = corners[c + 5], x3 = corners[c + 6], y3 = corners[c + 7];
        positions.set([x0, y0, x1, y1, x2, y2, x3, y3], i * 8);
        if (flat?.[k]) q[0] = q[1] = q[2] = q[3] = 1;
        else weights(x0, y0, x1, y1, x2, y2, x3, y3, q);
        const mode = recolor?.[k] ? 1 : 0;
        const left = rects[r], bottom = rects[r + 1], right = rects[r + 2], top = rects[r + 3];
        uvqs.set([left * q[0], bottom * q[0], q[0], mode, left * q[1], top * q[1], q[1], mode,
          right * q[2], top * q[2], q[2], mode, right * q[3], bottom * q[3], q[3], mode], i * 16);
        for (let v = 0; v < 4; v++) colors.set(batch.colors.subarray(r, r + 4), i * 16 + v * 4);
      }
      gl.useProgram(quad);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(gl.getUniformLocation(quad, 'aspect'), aspect);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      gl.uniform1i(gl.getUniformLocation(quad, 'tex'), 0);
      for (const [attr, buffer, data, size, type, normalized] of [
        [quadAttr[0], buffers.position, positions.subarray(0, n * 8), 2, gl.FLOAT, false],
        [quadAttr[1], buffers.uvq, uvqs.subarray(0, n * 16), 4, gl.FLOAT, false],
        [quadAttr[2], buffers.color, colors.subarray(0, n * 16), 4, gl.UNSIGNED_BYTE, true]]) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
        gl.enableVertexAttribArray(attr);
        gl.vertexAttribPointer(attr, size, type, normalized, 0, 0);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.index);
      gl.drawElements(gl.TRIANGLES, n * 6, gl.UNSIGNED_INT, 0);
      return canvas;
    }

    return { setAtlas, render, canvas, get ready() { return Boolean(atlas); } };
  }

  return { create, weights };
})();
if (typeof module !== 'undefined') module.exports = AtlasStageRenderer;
