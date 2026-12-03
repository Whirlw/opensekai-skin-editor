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
  // Original bytes of a built-in PNG or WAV, e.g. sprites-1.png or audio/se_live_tap.wav.
  async function bytes(path) {
    if (!local) {
      try {
        const response = await fetch('assets/atlas/' + path);
        if (response.ok) return await response.arrayBuffer();
      } catch { /* The portable bundle also covers cross-origin redirects. */ }
    }
    await loadBundle();
    const audio = /\.wav$/i.test(path);
    const data = (audio ? globalThis.atlasOfflineAudio : globalThis.atlasOfflineImages)?.[path];
    if (!data) throw new Error((audio ? '找不到内置音效：' : '找不到内置贴图：') + path);
    return Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer;
  }
  return { audioBytes: bytes, bytes, ready: () => (local ? loadBundle() : Promise.resolve()), attach };
})();
