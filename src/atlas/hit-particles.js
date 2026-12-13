// OpenSekai's LiveFrontView projects the tap-effect world through a separate perspective camera.
function createAtlasHitParticles(AtlasEffectSurface) {
  const rad = Math.PI / 180,
    sin = Math.sin(27.1 * rad),
    cos = Math.cos(27.1 * rad);
  const focal = 540 / Math.tan(25 * rad),
    laneUnit = 0.84;
  const LANE_LIGHT_WIDTH = Math.fround(Math.fround(1.267 / 1.075) * 1.02);
  const zero = [0, 0, 0],
    right = [1, 0, 0],
    up = [0, 1, 0],
    forward = [0, 0, 1];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, n) => [a[0] * n, a[1] * n, a[2] * n];
  const times = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
  const mix = (a, b, t) => a + (b - a) * t;
  function rotate([x, y, z], [a, b, c, w]) {
    const i = 2 * (b * z - c * y),
      j = 2 * (c * x - a * z),
      k = 2 * (a * y - b * x);
    return [x + w * i + b * k - c * j, y + w * j + c * i - a * k, z + w * k + a * j - b * i];
  }
  // Unity applies Euler rotations in Z, X, Y order.
  function euler([x, y, z], rx, ry, rz) {
    const a = x * Math.cos(rz) - y * Math.sin(rz),
      b = x * Math.sin(rz) + y * Math.cos(rz);
    const c = b * Math.cos(rx) - z * Math.sin(rx),
      d = b * Math.sin(rx) + z * Math.cos(rx);
    return [a * Math.cos(ry) + d * Math.sin(ry), c, d * Math.cos(ry) - a * Math.sin(ry)];
  }
  function camera([x, y, z]) {
    y -= 5.32;
    z += 5.86;
    return [x, y * cos + z * sin, z * cos - y * sin];
  }
  const project = ([x, y, z]) => [960 + (focal * x) / z, 540 - (focal * y) / z];
  const originDepth = camera(zero)[2];
  function curve(c, t, pick) {
    if (typeof c === 'number') return c;
    if (Array.isArray(c)) return mix(curve(c[0], t, pick), curve(c[1], t, pick), pick);
    const keys = c.keys;
    const i = keys.findIndex(k => k[0] > t);
    if (i === 0) return keys[0][1];
    if (i < 0) return keys.at(-1)[1];
    const a = keys[i - 1],
      b = keys[i],
      dt = b[0] - a[0],
      u = (t - a[0]) / dt;
    if (a[3] === null || b[2] === null) return a[1];
    if (a[5] != null || b[4] != null) {
      // Unity weights are handle lengths along the time axis. Invert Bezier time
      // before sampling the value, using a third of the span for an unweighted handle.
      const outWeight = a[5] ?? 1 / 3, inWeight = b[4] ?? 1 / 3;
      let lo = 0, hi = 1;
      for (let i = 0; i < 20; i++) {
        const s = (lo + hi) / 2, q = 1 - s;
        const time = 3 * q * q * s * outWeight + 3 * q * s * s * (1 - inWeight) + s ** 3;
        if (time < u) lo = s;
        else hi = s;
      }
      const s = (lo + hi) / 2, q = 1 - s;
      return q ** 3 * a[1] + 3 * q * q * s * (a[1] + dt * outWeight * a[3])
        + 3 * q * s * s * (b[1] - dt * inWeight * b[2]) + s ** 3 * b[1];
    }
    return (
      (1 - u) * (1 - u) * ((1 + 2 * u) * a[1] + u * dt * a[3]) +
      u * u * ((3 - 2 * u) * b[1] + (u - 1) * dt * b[2])
    );
  }
  function colorAt(keys, t, channel) {
    const i = keys.findIndex(k => k[0] > t);
    if (i === 0) return keys[0][channel];
    if (i < 0) return keys.at(-1)[channel];
    return mix(keys[i - 1][channel], keys[i][channel], (t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]));
  }
  function random(seed) {
    return () => {
      // Mulberry32 mixes adjacent particle seeds before sampling position and velocity.
      seed = (seed + 0x6d2b79f5) >>> 0;
      let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Emitter transforms are fixed by the prefab. Compose them once for positions
  // and directions (the two use different scaling rules in local scale mode).
  const transforms = new WeakMap();
  function composePose(e, v, position) {
    for (let i = 0; i < e.pose.length; i++) {
      const [offset, q, scale] = e.pose[i];
      if (position || e.hierarchy || i === 0) v = times(v, scale);
      v = rotate(v, q);
      if (position) v = add(v, offset);
    }
    return v;
  }
  function pose(e, v, position = false) {
    let basis = transforms.get(e);
    if (!basis) transforms.set(e, (basis = []));
    const index = position ? 1 : 0;
    let m = basis[index];
    if (!m) {
      const origin = position ? composePose(e, zero, true) : zero;
      m = basis[index] = [origin, ...[right, up, forward].map(axis => {
        const p = composePose(e, axis, position);
        return p.map((value, i) => value - origin[i]);
      })];
    }
    const [o, x, y, z] = m;
    return [o[0] + x[0]*v[0] + y[0]*v[1] + z[0]*v[2],
      o[1] + x[1]*v[0] + y[1]*v[1] + z[1]*v[2],
      o[2] + x[2]*v[0] + y[2]*v[1] + z[2]*v[2]];
  }
  function spawn(shape, roll, beam, burstPhase) {
    let p = zero,
      dir = forward;
    if (!shape) return [p, dir];
    const randomAngle = roll();
    const angle = (shape.burstSpread ? burstPhase : randomAngle) * shape.arc * rad,
      cx = Math.cos(angle),
      sy = Math.sin(angle);
    const volume = shape.type === 0 || shape.type === 2;
    const power = volume ? 3 : 2;
    const radial = mix((1 - shape.thickness) ** power, 1, roll()) ** (1 / power);
    const radius = shape.radius * radial;
    const cone = shape.angle * rad;
    switch (shape.type) {
      case 5: // Box
        p = [roll() - 0.5, roll() - 0.5, roll() - 0.5];
        break;
      case 0:
      case 2: {
        // Sphere or hemisphere
        const z = shape.type === 2 ? roll() : 2 * roll() - 1,
          r = Math.sqrt(1 - z * z);
        dir = [cx * r, sy * r, z];
        p = mul(dir, radius);
        break;
      }
      case 4: // Cone
        {
          const slope = radial * Math.tan(cone), norm = Math.hypot(1, slope);
          dir = [cx * slope / norm, sy * slope / norm, 1 / norm];
        }
        p = [cx * radius, sy * radius, 0];
        break;
      default: // Circle
        p = [cx * radius, sy * radius, 0];
        dir = [cx, sy, 0];
    }
    if (shape.randomDirection) {
      const phi = roll() * 2 * Math.PI, z = roll() * 2 - 1, r = Math.sqrt(1 - z * z);
      const scattered = [r * Math.cos(phi), r * Math.sin(phi), z];
      dir = dir.map((v, i) => mix(v, scattered[i], shape.randomDirection));
      dir = mul(dir, 1 / (Math.hypot(...dir) || 1));
    }
    const [rx, ry, rz] = shape.rotation.map(v => v * rad);
    const offset = beam ? [shape.pos[0], 0, shape.pos[2]] : shape.pos;
    return [add(offset, euler(times(p, shape.scale), rx, ry, rz)), euler(dir, rx, ry, rz)];
  }
  const histories = new WeakMap();
  let particleFrame = 0;
  function trajectory(e, seed, beam, birthPhase, burstPhase) {
    let cache = histories.get(e);
    if (!cache) {
      cache = { swept: particleFrame, tracks: new Map() };
      histories.set(e, cache);
    } else if (particleFrame - cache.swept >= 16) {
      // Evict inactive tracks, never the still-visible tail of a wide chord.
      for (const [key, track] of cache.tracks)
        if (track.seen < particleFrame - 1) cache.tracks.delete(key);
      cache.swept = particleFrame;
    }
    const existing = cache.tracks.get(seed);
    if (existing && existing.beam === beam && existing.birthPhase === birthPhase && existing.burstPhase === burstPhase) {
      existing.seen = particleFrame;
      return existing;
    }
    const roll = random(seed),
      pick = roll(),
      life = curve(e.life, birthPhase, pick);
    const [p, dir] = spawn(e.shape, roll, beam, burstPhase);
    const velocity = pose(e, mul(dir, curve(e.speed, birthPhase, roll())));
    const colorMix = roll(),
      startColor = e.randomGradient
        ? [1, 2, 3].map(i => colorAt(e.randomGradient.rgb, colorMix, i)).concat(colorAt(e.randomGradient.alpha, colorMix, 1))
        : e.tint.map((v, i) => mix(e.minTint?.[i] ?? v, v, colorMix));
    const track = {
      seen: particleFrame, beam, birthPhase, burstPhase, life,
      pick,
      sizePick: roll(),
      framePick: roll(),
      spinPick: roll(),
      startColor,
      position: [pose(e, p, true)],
      velocity,
      rotation: e.angular && typeof e.angular !== 'number' ? [0] : null,
      picks: [roll(), roll(), roll()]
    };
    track.size = curve(e.size, birthPhase, track.sizePick);
    track.height = e.height === undefined ? track.size : curve(e.height, birthPhase, track.sizePick);
    track.frameStart = e.sheet ? curve(e.sheet[2], birthPhase, track.framePick) : 0;
    if (e.orbital) track.orbitCenter = pose(e, zero, true);
    cache.tracks.set(seed, track);
    return track;
  }
  function field(e, track, name, t, beam) {
    if (!e[name]) return zero;
    const v = e[name].map((k, i) => curve(k, t, track.picks[i]));
    if (beam) v[1] = 0;
    return e[name + 'World'] ? v : pose(e, v);
  }
  // Cache fixed time steps. Pausing, seeking and exporting a frame sample the same trajectory.
  function sample(e, track, age, beam) {
    if (!e.velocity && !e.force && !e.clamp && !e.orbital && !track.rotation &&
      (e.speedModifier === undefined || typeof e.speedModifier === 'number')) {
      const v = track.velocity, dt = age * (e.speedModifier ?? 1);
      return [add(track.position[0], mul(v, dt)), mul(v, e.speedModifier ?? 1), age * (e.angular || 0)];
    }
    const hz = 60,
      idx = Math.floor(age * hz),
      pts = track.position;
    while (pts.length <= idx + 1) {
      const t = (pts.length - 0.5) / (hz * track.life);
      const dt = curve(e.speedModifier ?? 1, t, track.pick) / hz;
      let drift = field(e, track, 'velocity', t, beam);
      if (e.orbital && dt > 0) {
        // Orbital velocity rotates the offset about the emitter, in radians per second.
        let omega = e.orbital.map((k, i) => curve(k, t, track.picks[i]));
        if (!e.velocityWorld) for (const [, q] of e.pose) omega = rotate(omega, q);
        const speed = Math.hypot(...omega);
        if (speed > 0) {
          const half = speed * dt * 0.5;
          const q = [...mul(omega, Math.sin(half) / speed), Math.cos(half)];
          const offset = add(pts.at(-1), mul(track.orbitCenter, -1));
          drift = add(drift, mul(add(rotate(offset, q), mul(offset, -1)), 1 / dt));
        }
      }
      let v = add(add(track.velocity, drift), mul(field(e, track, 'force', t, beam), 1 / hz));
      if (e.clamp) {
        const speed = Math.hypot(...v),
          max = curve(e.clamp[0], t, track.pick);
        if (speed > max && speed > 0) {
          // Shuriken applies dampen to total velocity, at a 30 Hz reference step.
          const excess = (speed - max) * (1 - e.clamp[1]) ** (30 / hz);
          v = mul(v, (max + excess) / speed);
        }
      }
      track.velocity = add(v, mul(drift, -1));
      pts.push(add(pts.at(-1), mul(v, dt)));
      if (track.rotation) track.rotation.push(track.rotation.at(-1) + curve(e.angular, t, track.pick) / hz);
    }
    const a = pts[idx], b = pts[idx + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const fraction = age * hz - idx;
    const spin = track.rotation ? mix(track.rotation[idx], track.rotation[idx + 1], fraction) : age * (e.angular || 0);
    return [[a[0] + dx * fraction, a[1] + dy * fraction, a[2] + dz * fraction], [dx * hz, dy * hz, dz * hz], spin];
  }
  const near = 0.3;
  const edge = ([x, y, z]) => [x, y * cos + z * sin, z * cos - y * sin];
  const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
  const texels = new WeakMap();
  const scratch = document.createElement('canvas');
  const scratchCtx = scratch.getContext('2d');
  let output, packedOutput;
  function clipToViewport(points, axis, boundary, sign) {
    const result = [];
    let a = points.at(-1);
    for (const b of points) {
      const insideA = sign * (a[axis] - boundary) >= 0,
        insideB = sign * (b[axis] - boundary) >= 0;
      if (insideA !== insideB) {
        const t = (boundary - a[axis]) / (b[axis] - a[axis]);
        result.push([mix(a[0], b[0], t), mix(a[1], b[1], t)]);
      }
      if (insideB) result.push(b);
      a = b;
    }
    return result;
  }

  // Isolate the atlas cell before filtering. This also handles fractional frame rectangles.
  function cell(src) {
    let frames = texels.get(src.img);
    if (!frames) {
      frames = new Map();
      texels.set(src.img, frames);
    }
    const key = src.rect.join(',');
    if (frames.has(key)) return frames.get(key);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(src.rect[2]));
    canvas.height = Math.max(1, Math.round(src.rect[3]));
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(src.img, ...src.rect, 0, 0, canvas.width, canvas.height);
    const tile = { canvas };
    frames.set(key, tile);
    return tile;
  }
  function pixels(tile) {
    if (!tile.data) {
      const { width, height } = tile.canvas;
      tile.data = tile.canvas.getContext('2d').getImageData(0, 0, width, height).data;
      // Interpolate premultiplied color so transparent borders stay colorless.
      for (let i = 0; i < tile.data.length; i += 4) {
        const a = tile.data[i + 3] / 255;
        tile.data[i] *= a;
        tile.data[i + 1] *= a;
        tile.data[i + 2] *= a;
      }
    }
    return tile.data;
  }
  const fullFrame = [0, 0, 1, 1];
  function quad(c, src, center, axisX, axisY, pivot, uv = fullFrame) {
    const origin = camera(add(center, add(mul(axisX, pivot[0] - 0.5), mul(axisY, pivot[1] + 0.5))));
    const rightEdge = edge(axisX),
      down = edge(mul(axisY, -1));
    if (AtlasEffectSurface.draw(c, src, origin, rightEdge, down, uv)) return;
    const corners = [origin, add(origin, rightEdge), add(add(origin, rightEdge), down), add(origin, down)];
    const m = c.getTransform();
    // Keep depth in the third component. Dividing the other two yields physical canvas pixels.
    function homogeneous([x, y, z]) {
      const u = 960 * z + focal * x,
        v = 540 * z - focal * y;
      return [m.a * u + m.c * v + m.e * z, m.b * u + m.d * v + m.f * z, z];
    }
    const clipped = [];
    let previous = corners[3];
    for (const point of corners) {
      if (previous[2] < near !== point[2] < near) {
        const t = (near - previous[2]) / (point[2] - previous[2]);
        clipped.push(homogeneous([mix(previous[0], point[0], t), mix(previous[1], point[1], t), near]));
      }
      if (point[2] >= near) clipped.push(homogeneous(point));
      previous = point;
    }
    if (clipped.length < 3) return;
    const xs = clipped.map(p => p[0] / p[2]),
      ys = clipped.map(p => p[1] / p[2]);
    let polygon = xs.map((x, i) => [x, ys[i]]);
    // Clip the silhouette as a polygon: a corner behind the bottom of the screen
    // should not expand a thin off-center flash into a full-viewport pixel buffer.
    if (Math.min(...xs) < 0) polygon = clipToViewport(polygon, 0, 0, 1);
    if (Math.max(...xs) > c.canvas.width) polygon = clipToViewport(polygon, 0, c.canvas.width, -1);
    if (Math.min(...ys) < 0) polygon = clipToViewport(polygon, 1, 0, 1);
    if (Math.max(...ys) > c.canvas.height) polygon = clipToViewport(polygon, 1, c.canvas.height, -1);
    if (polygon.length < 3) return;
    const vx = polygon.map(p => p[0]),
      vy = polygon.map(p => p[1]);
    const left = Math.max(0, Math.floor(Math.min(...vx))),
      top = Math.max(0, Math.floor(Math.min(...vy)));
    const w = Math.min(c.canvas.width, Math.ceil(Math.max(...vx))) - left;
    const h = Math.min(c.canvas.height, Math.ceil(Math.max(...vy))) - top;
    if (w <= 0 || h <= 0) return;
    const tile = cell(src);
    const [u0, v0, du, dv] = uv;
    const sx = u0 * tile.canvas.width,
      sw = du * tile.canvas.width;
    const frameY = v0 * tile.canvas.height,
      frameHeight = dv * tile.canvas.height;
    const zMin = Math.min(...corners.map(p => p[2]));
    if (zMin >= near && (Math.max(w, h) * (Math.abs(rightEdge[2]) + Math.abs(down[2]))) / zMin < 0.08) {
      // A screen-facing sprite (or a subpixel perspective difference) needs only one native draw.
      c.save();
      c.setTransform(xs[1] - xs[0], ys[1] - ys[0], xs[3] - xs[0], ys[3] - ys[0], xs[0], ys[0]);
      c.drawImage(tile.canvas, sx, frameY, sw, frameHeight, 0, 0, 1, 1);
      c.restore();
      return;
    }
    const a = homogeneous(origin),
      b = homogeneous(rightEdge),
      d = homogeneous(down);
    if (Math.abs(b[2]) < 1e-9 && Math.abs(b[1]) < 1e-9 && b[0] > 0) {
      // The UV coordinate is affine in X on each screen row of upright and ground-aligned quads.
      c.save();
      c.resetTransform();
      for (let row = top; row < top + h; row++) {
        const y = row + 0.5,
          div = y * d[2] - d[1],
          t = (a[1] - y * a[2]) / div,
          depth = a[2] + t * d[2];
        if (!(t >= 0 && t < 1 && depth >= near)) continue;
        const x = (a[0] + t * d[0]) / depth,
          width = b[0] / depth;
        const sh = Math.min(frameHeight, Math.abs((frameHeight * depth) / div));
        const sy = frameY + Math.max(0, Math.min(frameHeight - sh, t * frameHeight - sh / 2));
        // The GPU assigns a shared edge to one quad. Fractional Canvas2D
        // rectangles antialias the edge twice, leaving a seam between lights.
        const first = Math.ceil(x - 0.5), last = Math.ceil(x + width - 0.5);
        if (last > first) c.drawImage(tile.canvas, sx, sy, sw, sh, first, row, last - first, 1);
      }
      c.restore();
      return;
    }
    const u = cross(d, a),
      v = cross(a, b),
      q = cross(b, d);
    const determinant = a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-8) return;
    // One inverse homography across the entire surface, including a clipped near edge.
    // Each destination pixel is composited once, even for translucent or additive effects.
    const source = pixels(tile),
      tw = tile.canvas.width,
      th = tile.canvas.height;
    if (scratch.width < w) scratch.width = w;
    if (scratch.height < h) scratch.height = h;
    if (!output || output.width < w || output.height < h) {
      output = scratchCtx.createImageData(scratch.width, scratch.height);
      packedOutput = new Uint32Array(output.data.buffer);
    }
    const dest = output.data,
      stride = output.width * 4;
    for (let row = 0; row < h; row++) {
      const y = top + row + 0.5;
      let lo = left + w,
        hi = left;
      let prev = polygon.at(-1);
      for (const p of polygon) {
        if (prev[1] <= y !== p[1] <= y) {
          const x = mix(prev[0], p[0], (y - prev[1]) / (p[1] - prev[1]));
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
        prev = p;
      }
      const start = Math.max(0, Math.ceil(lo - left - 0.5)),
        end = Math.min(w, Math.ceil(hi - left - 0.5));
      const base = row * output.width;
      packedOutput.fill(0, base, base + start);
      packedOutput.fill(0, base + end, base + w);
      const x0 = left + start + 0.5;
      let su = u[0] * x0 + u[1] * y + u[2],
        sv = v[0] * x0 + v[1] * y + v[2],
        den = q[0] * x0 + q[1] * y + q[2];
      for (
        let x = start, i = row * stride + 4 * start;
        x < end;
        x++, i += 4, su += u[0], sv += v[0], den += q[0]
      ) {
        const inv = 1 / den,
          s = su * inv,
          t = sv * inv;
        if (s < 0 || s >= 1 || t < 0 || t >= 1 || !(determinant * inv >= near)) {
          dest[i + 3] = 0;
          continue;
        }
        const tx = Math.max(0, Math.min(tw - 1, (u0 + s * du) * tw - 0.5)),
          ty = Math.max(0, Math.min(th - 1, (v0 + t * dv) * th - 0.5));
        const ix = Math.floor(tx),
          iy = Math.floor(ty),
          fx = tx - ix,
          fy = ty - iy;
        const p = (iy * tw + ix) * 4,
          r = ix + 1 < tw ? p + 4 : p,
          delta = iy + 1 < th ? tw * 4 : 0;
        const p00 = (1 - fx) * (1 - fy),
          p10 = fx * (1 - fy),
          p01 = (1 - fx) * fy,
          p11 = fx * fy;
        const alpha =
          source[p + 3] * p00 +
          source[r + 3] * p10 +
          source[p + delta + 3] * p01 +
          source[r + delta + 3] * p11;
        dest[i + 3] = alpha;
        if (alpha >= 0.5) {
          const gain = 255 / alpha;
          for (let ch = 0; ch < 3; ch++)
            dest[i + ch] =
              gain *
              (source[p + ch] * p00 +
                source[r + ch] * p10 +
                source[p + delta + ch] * p01 +
                source[r + delta + ch] * p11);
        }
      }
    }
    scratchCtx.putImageData(output, 0, 0, 0, 0, w, h);
    c.save();
    c.resetTransform();
    c.drawImage(scratch, 0, 0, w, h, left, top, w, h);
    c.restore();
  }
  function place(v, opts, translate, widthScale = opts.width) {
    let x = v[0] * widthScale, y = v[1];
    if (opts.angle) {
      const cosine = Math.cos(opts.angle), sine = Math.sin(opts.angle);
      [x, y] = [x * cosine - y * sine, x * sine + y * cosine];
    }
    x *= opts.scale[0];
    y *= opts.scale[1];
    return translate ? [x + opts.anchor[0], y + opts.anchor[1], v[2] + opts.anchor[2]] : [x, y, v[2]];
  }
  const emitterScales = new WeakMap();
  function emitterScale(e) {
    let scale = emitterScales.get(e);
    if (!scale) {
      scale = e.pose.reduce((s, part, i) => e.hierarchy || !i ? times(s, part[2]) : s, [1, 1, 1]);
      emitterScales.set(e, scale);
    }
    return scale;
  }
  function paint(c, e, track, age, phase, opts, img, tile) {
    if (age < 0 || age >= track.life) return;
    const t = age / track.life,
      pick = track.pick,
      beam = opts.alignBeam && ['aura', 'aura_add'].includes(e.name);
    const alpha = track.startColor[3] * (e.fade ? colorAt(e.fade.alpha, t, 1) : 1);
    if (alpha <= 0.002) return;
    const [p, velocity, rotation] = sample(e, track, age, beam);
    const [nx, ny, , animation, cycles] = e.sheet || [1, 1, 0, 0, 1];
    const frame = Math.floor(
      (track.frameStart + curve(animation, t, track.framePick) * cycles) * nx * ny + 1e-6
    );
    const index = ((frame % (nx * ny)) + nx * ny) % (nx * ny);
    const sw = (img.naturalWidth || img.width) / nx,
      sh = (img.naturalHeight || img.height) / ny;
    const rect = [(index % nx) * sw, Math.floor(index / nx) * sh, sw, sh];
    const tint = track.tint || (track.tint = [1, 1, 1]);
    for (let i = 0; i < 3; i++)
      tint[i] = Math.round(255 * track.startColor[i] * (e.fade ? colorAt(e.fade.rgb, t, i + 1) : 1)) / 255;
    const gpu = AtlasEffectSurface.active(c);
    // A dynamic stage's screen map: horizontal billboards lie on the stage, the rest stand up from it.
    if (gpu) AtlasEffectSurface.warp(c, opts.maps ? (e.mode === 2 ? opts.maps.flat : opts.maps.standing) : null);
    const opacity = Math.min(1, alpha);
    const src = gpu ? { img, rect, color: tint, palette: opts.palette, opacity: e.additive ? -opacity : opacity }
      : tile(img, rect, tint, opts.style);
    const grow = curve(e.grow ?? 1, t, pick);
    const holdSheet = opts.holdBeam && e.name === 'aura';
    // TapEffectView.FitLaneLight: a lane light's strip spans a lane and a sliver, its edges on the lane lines.
    const strip = opts.laneFloor && e.name.startsWith('white') ? LANE_LIGHT_WIDTH : track.size;
    const width = (holdSheet ? laneUnit : strip) * grow;
    const height = track.height * (e.growY === undefined ? grow : curve(e.growY, t, pick));
    const pivot = beam ? [e.pivot[0], 0.5] : e.pivot;
    if (!gpu) {
      c.globalAlpha = opacity;
      c.globalCompositeOperation = e.additive ? 'lighter' : 'source-over';
    }
    // Unity's horizontal billboard spans size / sqrt(2) on each ground axis.
    // The upright billboard spans the full particle size. The emitter position is
    // already in world units and must not be multiplied by either size factor.
    const factor = e.mode === 2 ? Math.SQRT1_2 : 1;
    // Only Hierarchy scaling stretches the emitted billboard with the controller.
    // Local emitters inherit the position of their transform, even on a wide flick.
    const widthScale = e.hierarchy || e.pose.length === 1 ? opts.width : 1;
    const emitterOffset = opts.width !== widthScale ? pose(e, zero, true)[0] * (opts.width - widthScale) : 0;
    const center = place([p[0] * widthScale + emitterOffset, p[1], p[2]], opts, true, 1);
    if (e.world && opts.birthLane) center[0] += (opts.birthLane(age) - opts.lane) * laneUnit;
    if (e.mode === 1) {
      // BakeMesh puts the U=0 edge at the particle and extends U along
      // the reverse velocity. Negative velocityScale reverses the tail.
      const speed = Math.hypot(...velocity);
      if (speed < 1e-8) return;
      const back = mul(velocity, -1 / speed);
      const normal = cross([0, -sin, cos], back);
      const crossSize = Math.hypot(...normal);
      if (crossSize < 1e-8) return;
      const scale = emitterScale(e);
      const dx = place(mul(back, height * scale[1] * e.stretch[0] + speed * e.stretch[1]), opts, false, widthScale);
      const dy = place(mul(normal, width * scale[0] / crossSize), opts, false, widthScale);
      quad(c, src, add(center, mul(dx, 0.5)), dx, dy, pivot);
      return;
    }
    let axes = track.axes;
    if (!axes) {
      const spin = curve(e.spin, phase, track.spinPick) + rotation;
      const tiltX = curve(e.tilt?.[0] ?? 0, phase, pick), tiltY = curve(e.tilt?.[1] ?? 0, phase, pick);
      const ground = e.mode === 2 || e.mode === 4;
      const scale = emitterScale(e);
      axes = [right, up].map((axis, i) => {
        const [x, y, z] = euler(axis, tiltX, tiltY, spin);
        const vector = ground ? [x, 0, z + y] : e.local ? [x, y, z] : [x, cos * y, z + sin * y];
        return e.mode === 0 && e.local ? pose(e, vector) : mul(vector, scale[i]);
      });
      if (!e.angular) track.axes = axes;
    }
    quad(
      c,
      src,
      center,
      place(mul(axes[0], width * factor), opts, false, widthScale),
      place(mul(axes[1], height * factor), opts, false, widthScale),
      pivot
    );
  }
  function emit(c, e, time, opts, img, tile, seed) {
    const roll = random(seed);
    const sinceStart = time - curve(e.delay, 0, roll());
    if (sinceStart < 0) return;
    // A prewarmed looping system already contains a full cycle at Play().
    const elapsed = sinceStart + (e.prewarm ? e.duration : 0);
    const limit = Math.max(curve(e.life, 0, 0), curve(e.life, 0, 1));
    const last = e.loop ? Math.floor(elapsed / e.duration) : 0;
    const first = e.loop ? Math.max(0, Math.floor((elapsed - limit) / e.duration)) : 0;
    const beam = opts.alignBeam && ['aura', 'aura_add'].includes(e.name);
    for (let cycle = first; cycle <= last; cycle++) {
      const now = elapsed - cycle * e.duration;
      let serial = 0;
      function birth(at, id, burstPhase = 0) {
        const age = now - at;
        if (age < 0 || age > limit) return;
        const phase = at / e.duration;
        const track = trajectory(
          e,
          (seed + Math.imul(cycle + 1, 2654435761) + Math.imul(id + 1, 2246822519)) >>> 0,
          beam,
          phase,
          burstPhase
        );
        paint(c, e, track, age, phase, opts, img, tile);
      }
      for (const [at, count] of e.bursts) {
        const n = Math.min(e.limit, Math.round(curve(count, at / e.duration, roll())));
        for (let i = 0; i < n; i++) birth(at, serial++, i / n);
      }
      const rate = curve(e.rate, 0, roll());
      if (rate > 0) {
        const start = Math.max(1, Math.ceil((now - limit) * rate));
        const end = Math.min(Math.floor(now * rate), Math.floor(e.duration * rate));
        for (let i = start; i <= end; i++) birth(i / rate, serial + i);
      }
    }
  }
  function options(lane, slot, width = 1, angle = 0) {
    const [x, y] = slot?.position || [0, 0];
    return {
      lane,
      anchor: [(lane - 6 + x) * laneUnit, y * laneUnit, 0],
      scale: slot?.scale || [1, 1],
      width,
      angle: angle * rad
    };
  }
  function alignHold(opts, judgeY) {
    const delta = ((project(camera(zero))[1] - judgeY) * originDepth) / focal;
    opts.anchor = add(opts.anchor, [0, delta * cos, delta * sin]);
  }
  return {
    emit,
    options,
    alignHold,
    quad,
    place,
    laneUnit,
    // Where a point of the effect world lands in the 1920x1080 reference frame.
    screenPoint: v => project(camera(v)),
    begin(c, pass) {
      particleFrame++;
      return AtlasEffectSurface.begin(c, focal, pass);
    },
    end: AtlasEffectSurface.end,
    invalidate(image) {
      texels.delete(image);
      AtlasEffectSurface.invalidate(image);
    }
  };
}
