// Native frames are captured by OpenSekai's ScreenshotDriver. Keep their PNG blobs intact.
const AtlasNativePreview = (() => {
  function times(input) {
    const parts = input.trim().split(/[\s,，]+/);
    if (!parts.every(s => /^\d+(\.\d{1,3})?$/.test(s) && Number.isSafeInteger(Math.round(Number(s) * 1000))))
      throw new Error('请输入非负秒数，最多三位小数，可用逗号分隔');
    return [...new Set(parts.map(Number))].sort((a, b) => a - b);
  }

  async function* songFiles(chart) {
    if (!chart?.file('manifest.json')) throw new Error('实机定帧需要含 manifest.json 的 Atlas 曲包 ZIP');
    for (const entry of Object.values(chart.files)) {
      if (entry.dir) continue;
      if (entry.name !== (entry.unsafeOriginalName ?? entry.name) ||
          entry.name.includes('\\') || entry.name.includes(':') ||
          entry.name.split('/').some(part => !part || part === '.' || part === '..'))
        throw new Error('曲包内的文件路径无效');
      yield [entry.name, await entry.async('uint8array')];
    }
  }

  function request(project, shot, selections, quitWhenDone) {
    return {
      outDir: 'frames',
      width: AtlasStudio.captureWidth, height: 1080, quitWhenDone,
      editorPreview: {
        id: crypto.randomUUID(),
        packId: project.manifest.packId,
        categories: selections,
        noteSpeed: Number(scrollSpeed),
        brightness: 1 - bgDim / 100
      },
      shots: [{ ...shot, package: 'song', fps: 60, lead: 1.5 }]
    };
  }

  async function createJob(project, chart, shot, selections) {
    const spec = request(project, shot, selections, true);
    const zip = new JSZip();
    for await (const [name, bytes] of songFiles(chart)) zip.file('song/' + name, bytes);
    zip.file('pack.zip', await (await AtlasArchive.write(project)).arrayBuffer());
    zip.file('request.json', JSON.stringify(spec, null, 2));
    return zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
  }

  // Silence the length of the level and a margin: PlayService plays a chart only with its audio file.
  function silence(seconds) {
    const rate = 22050, frames = Math.ceil(seconds * rate), bytes = new Uint8Array(44 + frames * 2);
    const view = new DataView(bytes.buffer);
    const text = (at, value) => [...value].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + frames * 2, true); text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true);
    view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, frames * 2, true);
    return bytes;
  }

  // A dynamic-stage level (Sonolus LevelData, gzip) as an Atlas song package the game sends to the Next SEKAI engine.
  function stageSong(level) {
    if (!/^[a-z0-9-]+$/.test(level.name)) throw new Error('动态舞台关卡名称无效');
    const manifest = {
      formatVersion: 1, id: 'nextsekai' + level.name.replace(/-/g, ''), title: level.title || level.name,
      scoreTitle: level.title || level.name, composer: 'Next SEKAI', chartFormat: 'next-rush',
      audioFileName: 'audio.wav', jacketFileName: '', scoreFileName: 'level-data.json.gz', videoFileName: '',
      fillerSec: 0, previewStartTimeSec: 0, musicDifficultyType: 'master', playLevel: 30
    };
    return [['manifest.json', JSON.stringify(manifest, null, 2)], ['level-data.json.gz', level.bytes],
      ['audio.wav', silence(Math.max(1, level.end) + 4)]];
  }

  async function createStageJob(project, level, shot, selections) {
    const spec = request(project, shot, selections, true);
    const zip = new JSZip();
    for (const [name, bytes] of stageSong(level)) zip.file('song/' + name, bytes);
    zip.file('pack.zip', await (await AtlasArchive.write(project)).arrayBuffer());
    zip.file('request.json', JSON.stringify(spec, null, 2));
    return zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
  }

  function openFrames(files) {
    // Limit the selection to one report and its siblings, including reports copied from older Atlas runs.
    const reports = files.filter(f => f.name === 'report.json');
    if (reports.length !== 1) throw new Error('请选择含一个 report.json 和对应 PNG 的截图目录');
    const reportFile = reports[0];
    const path = f => f.webkitRelativePath || f.name;
    const folder = path(reportFile).slice(0, -reportFile.name.length);
    const contents = new Map(files.map(f => [path(f), f]));
    return reportFile.text().then(async text => {
      const report = JSON.parse(text);
      if (!Array.isArray(report.shots) || !report.shots.length) throw new Error('原版报告中没有截图');
      const frames = [];
      for (const shot of report.shots) {
        if (!shot.ok) throw new Error(shot.note || '原版报告记录了截图失败');
        if (!/^[^/\\]+\.png$/i.test(shot.file)) throw new Error('报告中的截图文件名无效');
        const file = contents.get(folder + shot.file);
        if (!file) throw new Error('缺少原版截图 ' + shot.file);
        const header = new DataView(await file.slice(0, 24).arrayBuffer());
        if (header.byteLength < 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
            header.getUint32(12) !== 0x49484452 || header.getUint32(16) !== shot.width ||
            header.getUint32(20) !== shot.height || shot.width !== report.width || shot.height !== report.height)
          throw new Error('截图尺寸或格式与报告不符：' + shot.file);
        frames.push({ file, shot });
      }
      return { frames, id: report.editorPreviewId };
    });
  }

  let overlay, url;
  function close() {
    overlay?.remove();
    overlay = null;
    if (url) URL.revokeObjectURL(url);
    url = null;
  }
  function show({ frames, id }) {
    close();
    if (isPlaying) document.getElementById('playPauseBtn').click();
    overlay = document.createElement('div');
    overlay.className = 'atlas-native-frame';
    const img = new Image();
    img.alt = 'OpenSekai 实机定帧';
    const controls = document.createElement('div');
    const picker = document.createElement('select');
    picker.setAttribute('aria-label', '实机截图');
    for (const { shot } of frames) picker.add(new Option(shot.detail || shot.file));
    const label = document.createElement('span');
    label.textContent = id ? '实机定帧' : '原版参考帧';
    if (id) label.title = String(id);
    const done = document.createElement('button');
    done.className = 'btn btn-secondary';
    done.textContent = '返回编辑';
    done.onclick = close;
    function selectFrame() {
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(frames[picker.selectedIndex].file);
      img.src = url;
    }
    picker.onchange = selectFrame;
    img.onerror = () => {
      close();
      const status = document.getElementById('status');
      status.textContent = '实机截图无法解码';
      status.classList.add('error');
    };
    controls.append(label, picker, done);
    overlay.append(img, controls);
    document.getElementById('canvasWrapper').append(overlay);
    selectFrame();
    done.focus();
  }
  const animations = { clear: 'clear', fullCombo: 'fullcombo', allPerfect: 'allperfect', lifeZero: 'finish' };
  return { animations, request, songFiles, createJob, stageSong, createStageJob, times, openFrames, show, close };
})();
