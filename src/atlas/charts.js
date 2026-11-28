// Adapt native Atlas scores to the existing player's difficulty, audio and seek pipeline.
const AtlasCharts = (() => {
  function demo() {
    const notes = [];
    // Exercise the prefab's width slots and all six flick directions in the starter preview.
    let flick = 0;
    for (let i = 0; i < 64; i++) {
      const kind = ['tap', 'tap', 'long', 'flick', 'trace', 'tap', 'flick', 'tap'][i % 8];
      const width = kind === 'flick' ? [4, 3, 6, 1, 5, 2][flick % 6] : 3;
      const direction = kind === 'flick' ? flick++ % 6 : 0;
      const lane = Math.min(12 - width, [1, 7, 4, 8, 2, 6, 0, 5][i % 8]);
      const start = 380 + i * 400;
      notes.push({
        lane,
        width,
        endLane: kind === 'long' ? lane - 2 : lane,
        endWidth: width,
        start,
        end: start + (kind === 'long' ? 640 : 0),
        kind,
        critical: i % 7 === 1,
        direction
      });
    }
    return install(
      notes,
      { title: '打歌预览', artist: '内置演示谱面', version: '演示', creator: '' },
      null,
      '',
      '',
      { demo: true }
    );
  }

  async function install(notes, metadata, zip = null, music = '', jacket = '', timing = {}) {
    const lastNoteMs = notes.reduce((end, n) => Math.max(end, n.start, n.end), 0);
    const lengthMs = Math.max(1, lastNoteMs);
    if (!Number.isFinite(lengthMs)) throw new Error('谱面时长无效');
    const data = {
      atlasNotes: notes,
      atlasScroll: timing.scroll,
      atlasGridCount: timing.gridCount,
      atlasGridTotal: timing.gridTotal || 0,
      atlasDisplayLead: timing.displayLead,
      metadata
    };
    const info = {
      atlasDemo: timing.demo === true,
      data,
      stats: {
        notes: notes.filter(n => !n.hidden && n.end === n.start).length,
        holds: notes.filter(n => n.end > n.start && n.kind !== 'guide').length,
        lengthMs
      }
    };
    const audioPath = findZipEntry(zip, music);
    const coverPath = findZipEntry(zip, jacket);
    const soundtrack = audioPath ? await zip.file(audioPath).async('blob') : null;
    let cover = null;
    if (coverPath || info.atlasDemo) {
      cover = new Image();
      const url = coverPath ? URL.createObjectURL(await zip.file(coverPath).async('blob')) : null;
      try {
        await new Promise((resolve, reject) => {
          cover.onload = resolve;
          cover.onerror = reject;
          if (url) cover.src = url;
          else AtlasImages.attach(cover, 'background/demo-jacket.png');
        });
      } catch {
        cover = null;
      } finally {
        if (url) URL.revokeObjectURL(url);
      }
    }
    if (isPlaying) pauseAudioAndBeatmap();
    AtlasLiveAudio.setTrack(soundtrack);
    isSeeking = false;
    if (seekRafId) cancelAnimationFrame(seekRafId);
    seekRafId = null;
    if (audioBlobUrl) URL.revokeObjectURL(audioBlobUrl);
    audioBlobUrl = soundtrack ? URL.createObjectURL(soundtrack) : null;
    if (soundtrack) audio.src = audioBlobUrl;
    else {
      audio.removeAttribute('src');
      audio.load();
    }
    currentChartZip = zip;
    currentBeatmap = data;
    beatmaps = [info];
    canvasBgImage = cover;
    hasCanvasBg = !!cover;
    ui.diff.replaceChildren(new Option(metadata.version, '0'));
    updateStatsDisplay();
    renderDiffDropdownMenu();
    chartEndSeconds = lastNoteMs / 1000;
    songRange.max = lengthMs / 1000;
    resetSceneTransport(ui.progressRange === resultRange);
    markStartupBeatmapReady(metadata.title);
  }

  function findZipEntry(zip, targetPath) {
    if (!zip || !targetPath) return null;
    let clean = targetPath
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\\/g, '/');
    if (!clean) return null;
    const cleanLower = clean.toLowerCase();
    const baseNameLower = cleanLower.split('/').pop();
    const keys = Object.keys(zip.files);

    // 1. 完全路径匹配（大小写不敏感）
    let found = keys.find(k => k.replace(/\\/g, '/').toLowerCase() === cleanLower);
    if (found) return found;

    // 2. 结尾匹配（处理 zip 内有父目录的情况）
    found = keys.find(k =>
      k
        .replace(/\\/g, '/')
        .toLowerCase()
        .endsWith('/' + cleanLower)
    );
    if (found) return found;

    // 3. 仅比对文件名（处理路径层级不一致的情况）
    found = keys.find(k => {
      const kBase = k.replace(/\\/g, '/').split('/').pop().toLowerCase();
      return kBase === baseNameLower;
    });
    if (found) return found;

    return null;
  }

  async function open(file) {
    if (!/\.(json|zip)$/i.test(file.name)) throw new Error('请选择 Atlas 曲包 ZIP 或谱面 JSON');
    let score,
      meta = {},
      zip = null;
    if (/\.zip$/i.test(file.name)) {
      zip = await JSZip.loadAsync(file);
      if (zip.file('pack.json')) throw new Error('这是资源包，请从「文件 → 导入资源包」打开');
      if (!zip.file('manifest.json')) throw new Error('Atlas 曲包缺少 manifest.json');
      meta = JSON.parse(await zip.file('manifest.json').async('string'));
      const source = zip.file(meta.scoreFileName || 'score.json');
      if (!source || !/\.json$/i.test(source.name)) throw new Error('此预览支持含 JSON 谱面的 Atlas 曲包');
      score = JSON.parse(await source.async('string'));
    } else score = JSON.parse(await file.text());
    const timing = parseAtlasScore(score, Number(meta.fillerSec) || 0);
    await install(
      timing.notes,
      {
        title: meta.title || file.name,
        artist: meta.composer || '',
        creator: meta.userName || '',
        version: meta.musicDifficultyType || 'Atlas'
      },
      zip,
      meta.audioFileName,
      meta.jacketFileName,
      timing
    );
  }
  return { demo, open };
})();
window.AtlasCharts = AtlasCharts;
