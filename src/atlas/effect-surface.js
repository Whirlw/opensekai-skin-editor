// Project particle quads into the existing Canvas2D scene in one ordered blending pass.
const AtlasEffectSurface = (() => {
  let renderer,
    attempted = false,
    target,
    blend,
    textures = new WeakMap();
  const capacity = 512, stride = 13;
  const vertices = new Float32Array(capacity * 4 * stride);
  let count = 0, batchTexture;
  function create() {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false
    });
    if (!gl) return null;
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      renderer = null;
      textures = new WeakMap();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      attempted = false;
    });
    const program = gl.createProgram();
    function shader(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    shader(
      gl.VERTEX_SHADER,
      `attribute vec3 position;
      attribute vec2 texCoord;
      attribute vec4 sampleBounds, colorTint;
      varying highp vec4 bounds, tint;
      uniform mat3 screen;
      uniform bool backdrop;
      varying highp vec2 uv;
      void main() {
        vec3 p = position;
        vec3 clip = screen * p;
        gl_Position = backdrop ? vec4(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0) : vec4(clip.xy,p.z-0.6,p.z);
        uv = texCoord;
        bounds = sampleBounds;
        tint = colorTint;
      }`
    );
    shader(
      gl.FRAGMENT_SHADER,
      `precision highp float;
      uniform sampler2D sheet;
      varying highp vec4 bounds, tint;
      varying highp vec2 uv;
      void main() {
        vec4 color = texture2D(sheet,clamp(uv,bounds.xy,bounds.zw));
        gl_FragColor = vec4(color.rgb*tint.rgb,color.a)*tint.a;
      }`
    );
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    gl.useProgram(program);
    const uniforms = {};
    for (const key of ['screen', 'backdrop'])
      uniforms[key] = gl.getUniformLocation(program, key);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW);
    let offset = 0;
    for (const [name, size] of [['position', 3], ['texCoord', 2], ['sampleBounds', 4], ['colorTint', 4]]) {
      const location = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4);
      offset += size;
    }
    const indices = new Uint16Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      const v = i * 4;
      indices.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], i * 6);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.enable(gl.BLEND);
    const background = newTexture(gl);
    const max = gl.getParameter(gl.MAX_VIEWPORT_DIMS),
      texLimit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    return {
      gl,
      canvas,
      uniforms,
      background,
      maxWidth: Math.min(max[0], texLimit),
      maxHeight: Math.min(max[1], texLimit)
    };
  }
  function newTexture(gl) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }
  function begin(c, focal) {
    if (!attempted) {
      attempted = true;
      renderer = create();
    }
    if (!renderer || renderer.gl.isContextLost()) return false;
    const { gl, canvas, uniforms } = renderer;
    const w = c.canvas.width,
      h = c.canvas.height;
    if (!w || !h || w > renderer.maxWidth || h > renderer.maxHeight) return false;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0, 0, w, h);
    const { a, b, c: k, d, e, f } = c.getTransform();
    gl.uniformMatrix3fv(uniforms.screen, false, [
      (2 * a * focal) / w,
      (-2 * b * focal) / h,
      0,
      (-2 * k * focal) / w,
      (2 * d * focal) / h,
      0,
      (2 * (960 * a + 540 * k + e)) / w - 1,
      1 - (2 * (960 * b + 540 * d + f)) / h,
      1
    ]);
    // Include the existing scene so additive RGB can exceed alpha without an intermediate
    // Canvas2D premultiplication. The final composite is copied back only once per frame.
    gl.bindTexture(gl.TEXTURE_2D, renderer.background);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c.canvas);
    } catch (error) {
      if (error.name === 'SecurityError') return false;
      throw error;
    }
    gl.disable(gl.BLEND);
    gl.uniform1i(uniforms.backdrop, 1);
    count = 0;
    batchTexture = renderer.background;
    appendQuad([0, 0, 1], [1, 0, 0], [0, 1, 0], 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1);
    flush();
    gl.uniform1i(uniforms.backdrop, 0);
    gl.enable(gl.BLEND);
    target = c;
    blend = null;
    return true;
  }
  function end() {
    if (!target) return;
    const c = target;
    target = null;
    if (!renderer || !blend) return;
    flush();
    c.save();
    c.resetTransform();
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'copy';
    c.drawImage(renderer.canvas, 0, 0);
    c.restore();
  }
  function draw(c, src, origin, dx, down, uv) {
    if (!renderer || c !== target) return false;
    const { gl } = renderer;
    const img = src.img;
    let texture = textures.get(img);
    if (!texture) {
      texture = newTexture(gl);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      textures.set(img, texture);
    }
    const op = c.globalCompositeOperation;
    if (op !== blend || texture !== batchTexture || count === capacity) {
      flush();
      if (op !== blend) {
        // The native additive pass contributes RGB and writes zero source alpha.
        const additive = op === 'lighter';
        gl.blendFuncSeparate(gl.ONE, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA,
          additive ? gl.ZERO : gl.ONE, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      }
      blend = op;
      batchTexture = texture;
    }
    const iw = img.naturalWidth || img.width,
      ih = img.naturalHeight || img.height;
    const [x, y, w, h] = src.rect,
      [r, g, b] = src.color || [1, 1, 1];
    const [u0, v0, du, dv] = uv;
    const hx = Math.min(1, w) / 2, hy = Math.min(1, h) / 2;
    appendQuad(origin, dx, down, (x + u0 * w) / iw, (y + v0 * h) / ih, du * w / iw, dv * h / ih,
      (x + hx) / iw, (y + hy) / ih, (x + w - hx) / iw, (y + h - hy) / ih, r, g, b, c.globalAlpha);
    return true;
  }
  // Keep the scene's blend order. Adjacent quads with the same sheet and blend mode
  // share one upload and draw, including particles with different UVs, tint or depth.
  function appendQuad(origin, dx, dy, u, v, du, dv, x0, y0, x1, y1, r, g, b, alpha) {
    let i = count++ * 4 * stride;
    for (let corner = 0; corner < 4; corner++) {
      const right = corner & 1, bottom = corner >> 1;
      for (let axis = 0; axis < 3; axis++)
        vertices[i++] = origin[axis] + right * dx[axis] + bottom * dy[axis];
      vertices[i++] = u + right * du;
      vertices[i++] = v + bottom * dv;
      vertices[i++] = x0;
      vertices[i++] = y0;
      vertices[i++] = x1;
      vertices[i++] = y1;
      vertices[i++] = r;
      vertices[i++] = g;
      vertices[i++] = b;
      vertices[i++] = alpha;
    }
  }
  function flush() {
    if (!count) return;
    const { gl } = renderer;
    gl.bindTexture(gl.TEXTURE_2D, batchTexture);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices.subarray(0, count * 4 * stride));
    gl.drawElements(gl.TRIANGLES, count * 6, gl.UNSIGNED_SHORT, 0);
    count = 0;
  }
  function invalidate(img) {
    const texture = textures.get(img);
    if (texture) renderer?.gl.deleteTexture(texture);
    textures.delete(img);
  }
  return { begin, end, draw, invalidate, active: c => !!renderer && target === c };
})();
