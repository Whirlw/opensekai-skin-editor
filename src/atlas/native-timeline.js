// Each browser connection owns its directory. Only one published request may use its inputs at a time.
const AtlasNativeTimeline = (() => {
  let session, target, timer, imageUrl;
  const label = document.createElement('small');
  label.setAttribute('role', 'status');
  const image = new Image();
  image.className = 'atlas-native-timeline-image';
  image.alt = 'Unity 实机时间轴定帧';

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function file(dir, name) {
    return (await dir.getFileHandle(name)).getFile();
  }
  async function write(dir, name, data) {
    const stream = await (await dir.getFileHandle(name, { create: true })).createWritable();
    try {
      await stream.write(data);
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
  }
  async function remove(dir, name) {
    try {
      await dir.removeEntry(name, { recursive: true });
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
    }
  }
  function clearImage() {
    image.remove();
    image.removeAttribute('src');
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = null;
  }
  // MaterialPackArchive.Inspect hashes ordinal paths, each prefixed with its little-endian byte length.
  const hashes = new WeakMap();
  async function packDigest(project) {
    const entries = new Map([...project.files].map(([name, asset]) => [name, asset.blob]));
    entries.set('pack.json', AtlasArchive.validate(project));
    const parts = [];
    for (const name of [...entries.keys()].sort()) {
      const blob = entries.get(name);
      if (!hashes.has(blob)) hashes.set(blob, await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
      for (const bytes of [new TextEncoder().encode(name), hashes.get(blob)]) {
        const size = new ArrayBuffer(4);
        new DataView(size).setInt32(0, bytes.byteLength, true);
        parts.push(size, bytes);
      }
    }
    const digest = await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer());
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  async function prepare(connection, frame) {
    if (connection.chart !== frame.chart) {
      connection.chart = null;
      await remove(connection.dir, 'song');
      const song = await connection.dir.getDirectoryHandle('song', { create: true });
      for await (const [path, bytes] of AtlasNativePreview.songFiles(frame.chart)) {
        if (target !== frame) return;
        const parts = path.split('/');
        const name = parts.pop();
        let parent = song;
        for (const part of parts) parent = await parent.getDirectoryHandle(part, { create: true });
        await write(parent, name, bytes);
      }
      connection.chart = frame.chart;
    }
    if (target === frame && connection.project !== frame.project) {
      const pack = await AtlasArchive.write(frame.project);
      connection.project = null;
      await write(connection.dir, 'pack.zip', pack);
      connection.digest = await packDigest(frame.project);
      connection.project = frame.project;
    }
  }
  async function receive(connection, spec) {
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline) {
      await pause(250);
      let state;
      try {
        state = JSON.parse(await (await file(connection.dir, 'request.status.json')).text());
      } catch (error) {
        // Unity writes the status with File.WriteAllText. A reader may see a partial write.
        if (['NotFoundError', 'NotReadableError', 'SyntaxError'].includes(error.name)) continue;
        throw error;
      }
      if (state.status === 'running') continue;
      connection.published = false;
      if (state.status !== 'done') throw new Error(state.message || 'Unity 定帧失败');
      const frames = await connection.dir.getDirectoryHandle('frames');
      const reportFile = await file(frames, 'report.json');
      const report = JSON.parse(await reportFile.text());
      const shot = spec.shots[0], result = report.shots?.[0];
      const tolerance = shot.kind === 'finish' ? 0.5 / shot.fps + 0.00001 : 0.00051;
      if (report.editorPreviewId !== spec.editorPreview.id || report.materialPackDigest !== connection.digest ||
          report.width !== spec.width || report.height !== spec.height || report.shots?.length !== 1 ||
          result?.kind !== shot.kind || !Number.isFinite(result.time))
        throw new Error('Unity 回执与当前请求不符');
      if (Math.abs(result.time - shot.times[0]) > tolerance)
        throw new Error('Unity 返回了 ' + result.time.toFixed(3) + ' 秒的画面，请调整时间轴。' + (result.note || ''));
      if (!result.ok || !/^[^/\\]+\.png$/i.test(result.file)) throw new Error(result.note || 'Unity 截图无效');
      const loaded = await AtlasNativePreview.openFrames([reportFile, await file(frames, result.file)]);
      // A filesystem-backed File can become unreadable when the next capture replaces it.
      return { blob: new Blob([await loaded.frames[0].file.arrayBuffer()], { type: 'image/png' }), time: result.time };
    }
    throw new Error('等待 Unity 定帧超时，请检查 Unity 后重新连接目录');
  }
  async function render() {
    if (!target || session.working) return;
    const frame = target, connection = session;
    connection.working = true;
    try {
      await prepare(connection, frame);
      if (frame !== target) return;
      await remove(connection.dir, 'request.status.json');
      await remove(connection.dir, 'frames');
      await write(connection.dir, 'request.json', JSON.stringify(frame.spec));
      if (frame !== target) return;
      await connection.dir.getFileHandle('shot-' + frame.spec.editorPreview.id + '.ready', { create: true });
      connection.published = true;
      const { blob, time } = await receive(connection, frame.spec);
      if (frame !== target) return;
      imageUrl = URL.createObjectURL(blob);
      image.src = imageUrl;
      await image.decode();
      if (frame !== target) return;
      document.getElementById('canvasWrapper').append(image);
      const clock = frame.spec.shots[0].kind === 'finish' ? '末音符后 ' : '';
      label.textContent = '实机定帧 · ' + clock + time.toFixed(3) + ' 秒';
    } catch (error) {
      if (session === connection && connection.published) {
        disconnect();
        label.textContent = error.message;
      } else if (frame === target) {
        label.textContent = error.message;
      }
    } finally {
      connection.working = false;
      if (session === connection && target && frame !== target) schedule();
      if (session !== connection && !connection.published)
        await remove(connection.root, connection.dir.name).catch(error => console.warn('清理定帧目录失败', error));
    }
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(render, 140);
  }
  function observe(project, revision, ms, mode, event, perfect, editing) {
    if (!session) return;
    const chart = currentChartZip;
    let reason = '';
    if (mode === 'stage') reason = '动态舞台请用「文件 → 导出实机定帧任务」获取实机定帧';
    else if (!currentBeatmap?.atlasNotes || !chart?.file('manifest.json')) reason = '实机定帧需要完整 Atlas 曲包';
    else if (isPlaying || isSeeking || editing) reason = '暂停并完成编辑后显示实机定帧';
    else if (perfect === null) reason = '当前判定文字使用本地预览。实机打歌定帧支持 PERFECT 和 AUTO。';
    else if (mode === 'result' && ms >= AtlasScene.resultDuration) reason = '结算演出已结束';
    else if (mode === 'result' && !AtlasNativePreview.animations[event]) reason = 'Unity 截图工具不支持此结算类型';
    if (reason) {
      if (target) clearImage();
      target = null;
      if (label.textContent !== reason) label.textContent = reason;
      return;
    }
    const key = [revision, Math.round(ms), mode, event, perfect, scrollSpeed, bgDim, AtlasStudio.captureWidth].join('/');
    if (target?.key === key && target.chart === chart && target.project === project) return;
    const shot = { kind: mode === 'result' ? 'finish' : 'live', times: [Math.max(0, Math.round(ms)) / 1000], fakePerfect: perfect };
    if (mode === 'result') shot.finishAnimation = AtlasNativePreview.animations[event];
    target = { project, chart, key, spec: AtlasNativePreview.request(project, shot, AtlasScene.selection(), false) };
    clearImage();
    label.textContent = '等待 Unity · ' + shot.times[0].toFixed(3) + ' 秒';
    schedule();
  }
  const toggle = document.createElement('button');
  toggle.className = 'btn dropdown-item';
  toggle.textContent = '连接实机时间轴…';
  function disconnect() {
    const old = session;
    session = target = null;
    clearTimeout(timer);
    clearImage();
    label.textContent = '';
    toggle.textContent = '连接实机时间轴…';
    if (old && !old.working && !old.published) return remove(old.root, old.dir.name);
  }
  function install() {
    document.getElementById('fileMenu').append(toggle);
    document.getElementById('atlasSceneSettings').append(label);
    toggle.onclick = async () => {
      toggle.disabled = true;
      try {
        if (session) return await disconnect();
        if (!window.showDirectoryPicker) throw new Error('连接实机时间轴需要支持目录读写的 Chromium 浏览器');
        const root = await window.showDirectoryPicker({ id: 'opensekai-timeline', mode: 'readwrite' });
        try {
          if ((await (await file(root, 'opensekai-timeline.txt')).text()).trim() !== 'OpenSekai timeline v1')
            throw new Error();
        } catch {
          throw new Error('请先在 Unity 的 OpenSekai → Screenshots → Connect Pack Editor 中选择同一目录');
        }
        const dir = await root.getDirectoryHandle('atlas-session-' + crypto.randomUUID(), { create: true });
        session = { root, dir };
        toggle.textContent = '断开实机时间轴';
        label.textContent = '已连接 Unity 目录';
        drawFrame();
      } catch (error) {
        if (error.name !== 'AbortError') {
          const status = document.getElementById('status');
          status.textContent = error.message;
          status.classList.add('error');
        }
      } finally {
        toggle.disabled = false;
      }
    };
  }
  return { install, observe };
})();
