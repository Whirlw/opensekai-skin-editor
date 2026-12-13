// Share one WebGL context and vertex buffer for the hold mesh and the ordered particle pass.
function createAtlasEffectSurface() {
  let renderer,
    attempted = false,
    target,
    drewEffects,
    textures = new WeakMap();
  const capacity = 512, stride = 13;
  const vertices = new Float32Array(capacity * 4 * stride);
  let count = 0, batchTexture, batchPalette, exportPass, additiveBatch;
  // The frame's canvas (A, reference pixels to clip space) and camera (P, camera space to reference pixels) maps, and
  // the screen map between them (warp): a dynamic stage carries each effect to where it put the hit.
  let canvasMap = null, cameraMap = null, warpMap = null;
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
      uniform bool backdrop, holdPass, warped;
      varying highp vec2 uv;
      void main() {
        vec3 p = position;
        vec3 clip = screen * p;
        gl_Position = backdrop ? vec4(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0) : vec4(clip.xy,p.z-0.6,p.z);
        // A screen map keeps w as the mapped one and no near plane, as the game's particle shader does.
        if (warped && !backdrop) gl_Position = vec4(clip.xy,0.5*clip.z,clip.z);
        if (holdPass) gl_Position = vec4(clip.xy,0.0,1.0);
        uv = texCoord;
        bounds = sampleBounds;
        tint = colorTint;
      }`
    );
    shader(
      gl.FRAGMENT_SHADER,
      `precision highp float;
      uniform sampler2D sheet;
      uniform vec4 palette;
      uniform bool holdPass;
      varying highp vec4 bounds, tint;
      varying highp vec2 uv;
      void main() {
        if (holdPass) {
          // Interpolate distance across the strip and its width separately so
          // a taper has one continuous U coordinate across both triangles.
          vec2 st = vec2(uv.x / bounds.y, clamp(uv.y, bounds.z, 0.5-bounds.z));
          vec4 base = texture2D(sheet,st);
          vec4 active = texture2D(sheet,st+vec2(0.0,0.5));
          gl_FragColor = vec4(mix(base.rgb,active.rgb,bounds.x)*tint.rgb,base.a)*tint.a;
          return;
        }
        vec4 color = texture2D(sheet,clamp(uv,bounds.xy,bounds.zw));
        // A negative opacity encodes the native additive pass: add RGB, keep destination alpha.
        vec3 rgb = color.rgb*tint.rgb;
        if (palette.a > 0.0 && color.a > 0.0) {
          float light = 2.0*dot(rgb/color.a,vec3(0.299,0.587,0.114));
          rgb = mix(palette.rgb*min(light,1.0),vec3(1.0),clamp(light-1.0,0.0,1.0))*color.a;
        }
        gl_FragColor = vec4(rgb*abs(tint.a),color.a*max(0.0,tint.a));
      }`
    );
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    gl.useProgram(program);
    const uniforms = {};
    for (const key of ['screen', 'backdrop', 'holdPass', 'warped', 'palette'])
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
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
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
  function prepare(c) {
    if (!attempted) {
      attempted = true;
      renderer = create();
    }
    if (!renderer || renderer.gl.isContextLost()) return false;
    const { gl, canvas } = renderer;
    const w = c.canvas.width,
      h = c.canvas.height;
    if (!w || !h || w > renderer.maxWidth || h > renderer.maxHeight) return false;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0, 0, w, h);
    return true;
  }
  function begin(c, focal, pass) {
    if (!prepare(c)) return false;
    const { gl, uniforms } = renderer;
    const w = c.canvas.width, h = c.canvas.height;
    const { a, b, c: k, d, e, f } = c.getTransform();
    canvasMap = [2 * a / w, 2 * k / w, 2 * e / w - 1, -2 * b / h, -2 * d / h, 1 - 2 * f / h, 0, 0, 1];
    cameraMap = [focal, 0, 960, 0, -focal, 540, 0, 0, 1];
    warpMap = null;
    uploadScreen();
    exportPass = pass;
    batchPalette = null;
    gl.uniform4f(uniforms.palette, 0, 0, 0, 0);
    if (pass) {
      // For compositing, normal paint and additive light have separate transparent targets.
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      target = c;
      additiveBatch = null;
      batchTexture = null;
      count = 0;
      drewEffects = false;
      return true;
    }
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
    drewEffects = false;
    return true;
  }
  const product = (x, y) => [0, 1, 2].flatMap(r => [0, 1, 2].map(col =>
    x[r * 3] * y[col] + x[r * 3 + 1] * y[3 + col] + x[r * 3 + 2] * y[6 + col]));
  function uploadScreen() {
    const m = product(warpMap ? product(canvasMap, warpMap) : canvasMap, cameraMap);
    renderer.gl.uniformMatrix3fv(renderer.uniforms.screen, false, [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
    renderer.gl.uniform1i(renderer.uniforms.warped, warpMap ? 1 : 0);
  }
  // A projective map of the reference frame's pixels (3x3 by rows, x right and y down) applied to the effects drawn
  // after it, or null for none (HitFxScreenMap in the game).
  function warp(c, map) {
    if (!renderer || c !== target || warpMap === map) return;
    flush();
    warpMap = map;
    uploadScreen();
  }
  function end() {
    if (!target) return;
    const c = target;
    target = null;
    if (!renderer) return;
    flush();
    renderer.gl.blendFunc(renderer.gl.ONE, renderer.gl.ONE_MINUS_SRC_ALPHA);
    exportPass = null;
    if (!drewEffects) return;
    c.save();
    c.resetTransform();
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'copy';
    c.drawImage(renderer.canvas, 0, 0);
    c.restore();
  }
  function draw(c, src, origin, dx, down, uv) {
    if (!renderer || c !== target) return false;
    const img = src.img;
    let opacity = src.opacity ?? (c.globalCompositeOperation === 'lighter' ? -c.globalAlpha : c.globalAlpha);
    const additive = opacity < 0;
    if (exportPass === 'over' && additive) return true;
    if (exportPass === 'add') {
      // A later normal sprite attenuates earlier light in exactly the same draw order.
      if (additiveBatch !== additive) {
        flush();
        const { gl } = renderer;
        gl.blendFunc(additive ? gl.ONE : gl.ZERO, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        additiveBatch = additive;
      }
      opacity = Math.abs(opacity);
    }
    const palette = src.palette || null;
    if (batchPalette !== palette) {
      flush();
      const {gl, uniforms} = renderer;
      if (palette) gl.uniform4f(uniforms.palette, ...palette, 1);
      else gl.uniform4f(uniforms.palette, 0, 0, 0, 0);
      batchPalette = palette;
    }
    selectTexture(img);
    drewEffects = true;
    const iw = img.naturalWidth || img.width,
      ih = img.naturalHeight || img.height;

    const [x, y, w, h] = src.rect,
      [r, g, b] = src.color || [1, 1, 1];
    const [u0, v0, du, dv] = uv;
    const hx = Math.min(1, w) / 2, hy = Math.min(1, h) / 2;
    appendQuad(origin, dx, down, (x + u0 * w) / iw, (y + v0 * h) / ih, du * w / iw, dv * h / ih,
      (x + hx) / iw, (y + hy) / ih, (x + w - hx) / iw, (y + h - hy) / ih, r, g, b, opacity);
    return true;
  }
  function selectTexture(img) {
    let texture = textures.get(img);
    if (!texture) {
      const { gl } = renderer;
      texture = newTexture(gl);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      textures.set(img, texture);
    }
    if (texture !== batchTexture || count === capacity) {
      flush();
      batchTexture = texture;
    }
  }
  // Hold bodies form a single transparent layer below the heads. Adjacent
  // mesh strips share vertices geometrically and the rasterizer owns each edge once.
  function beginHolds(c) {
    if (c.globalAlpha !== 1 || c.globalCompositeOperation !== 'source-over' || !prepare(c)) return false;
    const { gl, uniforms, canvas } = renderer;
    const { a, b, c: k, d, e, f } = c.getTransform();
    const w = canvas.width / 2, h = canvas.height / 2;
    gl.uniformMatrix3fv(uniforms.screen, false, [a/w,-b/h,0, k/w,-d/h,0, e/w-1,1-f/h,1]);
    gl.uniform1i(uniforms.holdPass, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    count = 0;
    batchTexture = null;
    return true;
  }
  function holdStrip(img, mix, tintA, a, b, leftA, rightA, leftB, rightB, u0, u1, tintB = tintA) {
    selectTexture(img);
    let i = count++ * 4 * stride;
    for (let corner = 0; corner < 4; corner++) {
      const end = corner >= 2, right = corner & 1;
      const p = end ? b : a, tint = end ? tintB : tintA;
      const l = end ? leftB : leftA, r = end ? rightB : rightA;
      const width = Math.max(Math.abs(r - l), 0.0001);
      vertices[i++] = right ? r : l;
      vertices[i++] = p.y;
      vertices[i++] = 1;
      vertices[i++] = (right ? u1 : u0) * width;
      vertices[i++] = 0.45 - 0.4 * p.along;
      vertices[i++] = mix;
      vertices[i++] = width;
      vertices[i++] = 0.5 / img.height;
      vertices[i++] = 0;
      for (let channel = 0; channel < 4; channel++) vertices[i++] = tint[channel];
    }
  }
  function endHolds(c) {
    const { gl, uniforms, canvas } = renderer;
    const drew = !!batchTexture;
    flush();
    gl.uniform1i(uniforms.holdPass, 0);
    if (!drew) return;
    c.save();
    c.resetTransform();
    c.drawImage(canvas, 0, 0);
    c.restore();
  }
  // Keep the scene's blend order. Adjacent quads with the same sheet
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
  function dispose() {
    renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext();
    renderer = null;
    target = null;
    attempted = true;
    textures = new WeakMap();
  }
  return { dispose, begin, end, draw, warp, beginHolds, holdStrip, endHolds, invalidate, active: c => !!renderer && target === c };
}
