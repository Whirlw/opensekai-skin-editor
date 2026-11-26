// Project particle quads into the existing Canvas2D scene in one ordered blending pass.
const AtlasEffectSurface = (() => {
  let renderer,
    attempted = false,
    target,
    blend,
    textures = new WeakMap();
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
      `attribute vec2 corner;
      uniform vec3 origin, horizontal, vertical;
      uniform mat3 screen;
      uniform bool backdrop;
      varying highp vec2 uv;
      void main() {
        vec3 p = origin + corner.x*horizontal + corner.y*vertical;
        vec3 clip = screen * p;
        gl_Position = backdrop ? vec4(corner.x*2.0-1.0,1.0-corner.y*2.0,0.0,1.0) : vec4(clip.xy,p.z-0.6,p.z);
        uv = corner;
      }`
    );
    shader(
      gl.FRAGMENT_SHADER,
      `precision highp float;
      uniform sampler2D sheet;
      uniform vec4 rect, bounds, tint;
      varying highp vec2 uv;
      void main() {
        vec4 color = texture2D(sheet,clamp(rect.xy + uv*rect.zw, bounds.xy,bounds.zw));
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
    for (const key of ['origin', 'horizontal', 'vertical', 'screen', 'rect', 'bounds', 'tint', 'backdrop'])
      uniforms[key] = gl.getUniformLocation(program, key);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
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
    gl.uniform4f(uniforms.rect, 0, 0, 1, 1);
    gl.uniform4f(uniforms.bounds, 0, 0, 1, 1);
    gl.uniform4f(uniforms.tint, 1, 1, 1, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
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
    c.save();
    c.resetTransform();
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'copy';
    c.drawImage(renderer.canvas, 0, 0);
    c.restore();
  }
  function draw(c, src, origin, dx, down, uv) {
    if (!renderer || c !== target) return false;
    const { gl, uniforms } = renderer;
    if (blend !== c.globalCompositeOperation) {
      blend = c.globalCompositeOperation;
      gl.blendFunc(gl.ONE, blend === 'lighter' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    }
    const img = src.img;
    let texture = textures.get(img);
    if (!texture) {
      texture = newTexture(gl);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      textures.set(img, texture);
    } else gl.bindTexture(gl.TEXTURE_2D, texture);
    const iw = img.naturalWidth || img.width,
      ih = img.naturalHeight || img.height;
    const [x, y, w, h] = src.rect,
      [r, g, b] = src.color || [1, 1, 1];
    const [u0, v0, du, dv] = uv;
    gl.uniform4f(uniforms.rect, (x + u0 * w) / iw, (y + v0 * h) / ih, (du * w) / iw, (dv * h) / ih);
    const hx = Math.min(1, w) / 2,
      hy = Math.min(1, h) / 2;
    gl.uniform4f(uniforms.bounds, (x + hx) / iw, (y + hy) / ih, (x + w - hx) / iw, (y + h - hy) / ih);
    gl.uniform4f(uniforms.tint, r, g, b, c.globalAlpha);
    gl.uniform3fv(uniforms.origin, origin);
    gl.uniform3fv(uniforms.horizontal, dx);
    gl.uniform3fv(uniforms.vertical, down);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }
  function invalidate(img) {
    const texture = textures.get(img);
    if (texture) renderer?.gl.deleteTexture(texture);
    textures.delete(img);
  }
  return { begin, end, draw, invalidate, active: c => !!renderer && target === c };
})();
