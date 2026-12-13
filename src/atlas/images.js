// Sibling files may be displayable but unreadable by canvas under file://.
// Use the original PNG bytes from the portable image bundle for opaque origins.
const AtlasImages = (() => {
  const local = location.protocol === 'file:' || self.origin === 'null';
  let loading;
  function loadBundle() {
    if (globalThis.atlasOfflineImages) return Promise.resolve();
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'assets/atlas/offline-images.js';
        script.onload = () =>
          globalThis.atlasOfflineImages ? resolve() : reject(new Error('离线贴图数据无效'));
        script.onerror = () => reject(new Error('缺少离线贴图文件，请完整解压编辑器 ZIP'));
        document.head.append(script);
      }).catch(error => {
        loading = null;
        throw error;
      });
    }
    return loading;
  }
  function embedded(name) {
    const data = globalThis.atlasOfflineImages?.[name];
    if (!data) throw new Error('找不到内置贴图：' + name);
    return 'data:image/png;base64,' + data;
  }
  function attach(image, name) {
    if (local || globalThis.atlasOfflineImages) {
      image.src = embedded(name);
      return;
    }
    const failed = image.onerror;
    image.crossOrigin = 'anonymous';
    image.onerror = () => {
      image.onerror = failed;
      // A hosting service may redirect an asset to a CDN without CORS headers.
      loadBundle()
        .then(() => {
          image.src = embedded(name);
        })
        .catch(error => {
          console.error(error);
          failed?.call(image, new Event('error'));
        });
    };
    image.src = 'assets/atlas/' + name;
  }
  // Reads a response body, reporting (loaded, total) bytes; total is 0 when the server omits it.
  async function download(response, progress) {
    const total = Number(response.headers.get('content-length')) || 0;
    if (!progress || !response.body) return response.arrayBuffer();
    const reader = response.body.getReader(),
      chunks = [];
    let loaded = 0;
    progress(0, total);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      progress(loaded, Math.max(total, loaded));
    }
    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out.buffer;
  }
  // The web downloads the lossy copies in assets/atlas-lossy unless lossless is chosen. A local
  // server (the desktop app, tests) and file:// default to the lossless originals.
  const losslessKey = 'opensekai-atlas-editor.losslessAssets';
  const nearby = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  function lossless() {
    try {
      const stored = localStorage.getItem(losslessKey);
      if (stored !== null) return stored === '1';
    } catch { /* Storage may be unavailable; fall back to the default. */ }
    return local || nearby;
  }
  function setLossless(value) {
    try {
      localStorage.setItem(losslessKey, value ? '1' : '0');
    } catch { /* The choice then lasts only for this page. */ }
  }
  // A lossy copy turned back into a PNG or a 16-bit PCM WAV of the original's size and rate.
  async function fromLossy(path, progress) {
    const audio = /\.wav$/i.test(path);
    const response = await fetch('assets/atlas-lossy/' + path.replace(/\.(png|wav)$/i, audio ? '.opus' : '.avif'));
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await download(response, progress);
    if (!audio) {
      const bitmap = await createImageBitmap(new Blob([data], { type: 'image/avif' }), {
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none'
      });
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      bitmap.close();
      return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
    }
    // Opus decodes at 48 kHz, the rate of every built-in WAV, so nothing is resampled.
    const sound = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(data);
    const channels = sound.numberOfChannels,
      frames = sound.length,
      wav = new DataView(new ArrayBuffer(44 + frames * channels * 2));
    const text = (offset, value) => [...value].forEach((c, i) => wav.setUint8(offset + i, c.charCodeAt(0)));
    text(0, 'RIFF');
    wav.setUint32(4, wav.byteLength - 8, true);
    text(8, 'WAVEfmt ');
    wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true);
    wav.setUint16(22, channels, true);
    wav.setUint32(24, 48000, true);
    wav.setUint32(28, 48000 * channels * 2, true);
    wav.setUint16(32, channels * 2, true);
    wav.setUint16(34, 16, true);
    text(36, 'data');
    wav.setUint32(40, frames * channels * 2, true);
    const lanes = Array.from({ length: channels }, (_, c) => sound.getChannelData(c));
    for (let i = 0, o = 44; i < frames; i++)
      for (let c = 0; c < channels; c++, o += 2)
        wav.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(lanes[c][i] * 32768))), true);
    return wav.buffer;
  }
  // Bytes of a built-in PNG or WAV, e.g. sprites-1.png or audio/se_live_tap.wav: the lossy copy
  // when chosen, otherwise the original. Original WAVs are stored as lossless .rice files.
  async function bytes(path, progress) {
    const audio = /\.wav$/i.test(path);
    const original = data => (audio ? AtlasAudioCodec.decode(data) : data);
    if (!local && !lossless()) {
      try {
        return await fromLossy(path, progress);
      } catch (error) {
        // A browser that cannot decode AVIF or Ogg Opus takes the original instead.
        console.warn('有损素材不可用，改用原版：' + path, error);
      }
    }
    if (!local) {
      try {
        const response = await fetch('assets/atlas/' + (audio ? path.replace(/\.wav$/i, '.rice') : path));
        if (response.ok) return original(await download(response, progress));
      } catch { /* The portable bundle also covers cross-origin redirects. */ }
    }
    await loadBundle();
    const data = (audio ? globalThis.atlasOfflineAudio : globalThis.atlasOfflineImages)?.[path];
    if (!data) throw new Error((audio ? '找不到内置音效：' : '找不到内置贴图：') + path);
    return original(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer);
  }
  return {
    audioBytes: bytes,
    bytes,
    ready: () => (local ? loadBundle() : Promise.resolve()),
    attach,
    lossless,
    setLossless,
    canChoose: !local
  };
})();
