// Adapt native Atlas scores to the existing player's difficulty, audio and seek pipeline.
const AtlasCharts = (() => {
  function nativeNotes(score, fillerSec = 0) {
    const list = score.NoteList?.$values ?? score.NoteList;
    if (!Array.isArray(list) || !list.length) throw new Error('需要包含 NoteList 的 Atlas score.json');
    const events = score.MusicScoreEventDataList?.$values ?? score.MusicScoreEventDataList ?? [];
    const tempo = [{ tick: 0, ms: fillerSec * 1000, bpm: 120 }];
    for (const e of events.filter(e => Number(e.eventType) === 0).sort((a, b) => a.ticks - b.ticks)) {
      const last = tempo.at(-1),
        bpm = Number(e.changeValue);
      if (!Number.isFinite(bpm) || bpm <= 0 || !Number.isFinite(e.ticks))
        throw new Error('谱面 BPM 或 tick 无效');
      tempo.push({ tick: e.ticks, ms: last.ms + ((e.ticks - last.tick) * 60000) / (480 * last.bpm), bpm });
    }
    const time = tick => {
      let lo = 0,
        hi = tempo.length;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (tempo[mid].tick <= tick) lo = mid;
        else hi = mid;
      }
      return tempo[lo].ms + ((tick - tempo[lo].tick) * 60000) / (480 * tempo[lo].bpm);
    };
    // Scroll events are averaged over chart ticks (NoteSpeedRatio.Resolve).
    // Integrate the same piecewise speeds once, so seeking works across BPM changes.
    const speedEvents = [{ tick: 0, rate: 1, distance: 0 }];
    for (const e of events.filter(e => Number(e.eventType) === 1).sort((a, b) => a.ticks - b.ticks)) {
      const rate = Number(e.changeValue),
        prev = speedEvents.at(-1);
      if (!Number.isFinite(rate) || !Number.isFinite(e.ticks)) throw new Error('谱面流速事件无效');
      speedEvents.push({ tick: e.ticks, rate, distance: prev.distance + (e.ticks - prev.tick) * prev.rate });
    }
    function at(points, key, value) {
      let lo = 0,
        hi = points.length;
      while (lo + 1 < hi) {
        const i = (lo + hi) >> 1;
        if (points[i][key] <= value) lo = i;
        else hi = i;
      }
      return points[lo];
    }
    const tickAt = ms => {
      const t = at(tempo, 'ms', ms);
      return t.tick + ((ms - t.ms) * 480 * t.bpm) / 60000;
    };
    const distance = t => {
      const s = at(speedEvents, 'tick', t);
      return s.distance + (t - s.tick) * s.rate;
    };
    const scroll = (a, b) => {
      const start = tickAt(a),
        end = tickAt(b);
      return end <= start
        ? at(speedEvents, 'tick', start).rate
        : (distance(end) - distance(start)) / (end - start);
    };
    const byId = new Map(list.map(n => [n.id, n]));
    const notes = list.map(n => {
      if (![n.ticks, n.laneStart, n.laneEnd].every(Number.isFinite))
        throw new Error('音符缺少时间或轨道位置');
      const next = n.nextConnectionId >= 0 ? byId.get(n.nextConnectionId) : null;
      const category = Number(n.category);
      return {
        category,
        speedRatio: Number.isFinite(n.speedRatio) ? n.speedRatio : 1,
        lineType: n.noteLineType || 0,
        start: time(n.ticks),
        end: next ? time(next.ticks) : time(n.ticks),
        lane: n.laneStart,
        width: n.laneEnd - n.laneStart + 1,
        endLane: next?.laneStart ?? n.laneStart,
        endWidth: next ? next.laneEnd - next.laneStart + 1 : n.laneEnd - n.laneStart + 1,
        kind: [9, 10, 11].includes(category)
          ? 'guide'
          : [3, 8].includes(category)
            ? 'flick'
            : [4, 5, 6, 7].includes(category)
              ? 'trace'
              : next || category === 1
                ? 'long'
                : 'tap',
        hidden: !!n.isSkip || !!n.isDecoration || [5, 7, 9, 10, 11, 13, 14].includes(category),
        critical: Number(n.type) === 1,
        direction: Number(n.direction) || 0
      };
    });
    // A connected hold uses one particle clock as its center moves through score segments.
    const segments = new Map(list.map((note, i) => [note.id, notes[i]]));
    const incoming = new Set(
      list.filter(note => note.nextConnectionId >= 0).map(note => note.nextConnectionId)
    );
    // A hold owns the 240-tick combo grid strictly between its authored points.
    // Store changes of multiplicity so a long silent interval costs two entries.
    const gridChanges = new Map();
    function addGridChange(index, delta) {
      gridChanges.set(index, (gridChanges.get(index) || 0) + delta);
    }
    const visited = new Set();
    const extraJudgments = [];
    for (const head of list) {
      if (incoming.has(head.id) || head.nextConnectionId == null || head.nextConnectionId < 0) continue;
      const owner = segments.get(head.id);
      const hasComboGrid = [1, 6, 7].includes(owner.category);
      const hold = {
        start: owner.start, category: owner.category, kind: owner.kind, critical: owner.critical,
        active: hasComboGrid && !head.isSkip && !head.isDecoration,
        id: head.id, segments: []
      };
      let note = head;
      let previousAnchor = head.ticks;
      while (note && !visited.has(note.id)) {
        visited.add(note.id);
        const segment = segments.get(note.id);
        if (segment.kind === 'guide') break;
        if (segment.end > segment.start) {
          segment.hold = hold;
          segment.holdIndex = hold.segments.length;
          const { start, end, lane, width, endLane, endWidth, lineType } = segment;
          hold.segments.push({ start, end, lane, width, endLane, endWidth, lineType });
        }
        note = byId.get(note.nextConnectionId);
        if (!hasComboGrid || !note) continue;
        const skippedCombo = note.isSkip && (note.noteBaseType === 7 || note.category === 12);
        if (skippedCombo && !note.isDecoration) extraJudgments.push(time(note.ticks));
        if (!skippedCombo || note.nextConnectionId < 0) {
          const first = Math.floor(previousAnchor / 240) + 1,
            end = Math.ceil(note.ticks / 240);
          if (first < end) {
            addGridChange(first, 1);
            addGridChange(end, -1);
          }
          previousAnchor = note.ticks;
        }
      }
    }
    let rate = 0,
      count = 0,
      prev = 0;
    const grid = [...gridChanges.keys()]
      .sort((a, b) => a - b)
      .map(index => {
        count += (index - prev) * rate;
        rate += gridChanges.get(index);
        prev = index;
        return { index, count, rate };
      });
    extraJudgments.sort((a, b) => a - b);
    function gridCount(ms) {
      let lo = 0,
        hi = extraJudgments.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (extraJudgments[mid] <= ms) lo = mid + 1;
        else hi = mid;
      }
      if (!grid.length || ms < time(grid[0].index * 240)) return lo;
      const index = Math.min(grid.at(-1).index, Math.floor(tickAt(ms) / 240 + 1e-9));
      const point = at(grid, 'index', index);
      return lo + point.count + (index - point.index + 1) * point.rate;
    }
    // Only the connected approach to a hit is visible across scroll reversals
    // (NoteSpeedRatio.FindApproachStart). Use the same tick-weighted distance as
    // scroll(), walking changes in either direction for heads and hold bodies.
    const sections = [];
    for (let i = 0; i < speedEvents.length; i++) {
      const e = speedEvents[i];
      if (speedEvents[i + 1]?.tick === e.tick || e.rate === (sections.at(-1)?.rate ?? 1)) continue;
      sections.push({ ...e, ms: time(e.tick) });
    }
    function displayLead(ms, span, ratio, backward) {
      if (ratio === 0) return 0;
      const window = span / Math.abs(ratio);
      const direction = backward ? -1 : 1;
      let i = upperSection(ms, backward);
      let minRate = Infinity, prevRate = 0, prevDistance = 0, prevElapsed = 0;
      let originTick, originDistance;
      for (;;) {
        const rate = sections[i]?.rate ?? 1;
        minRate = prevRate * rate < 0 ? 0 : Math.min(minRate, Math.abs(rate));
        const boundary = sections[backward ? i : i + 1];
        const elapsed = boundary ? Math.abs(ms - boundary.ms) : Infinity;
        // The average of same-sign rates cannot be slower than their minimum.
        if (minRate > 0 && window / minRate <= elapsed) return window / minRate;
        if (!boundary) {
          if (!rate) return Infinity;
          // Beyond the final change, signed distance is linear in ticks. A
          // reversal ends the approach at its zero crossing. Otherwise once
          // the old distance contributes less than half the new one, twice
          // the constant-speed window is a safe bound, including BPM changes.
          const prevTick = tickAt(ms + direction * prevElapsed);
          const crossing = -prevDistance / rate;
          if (prevDistance && direction * crossing > 0)
            return Math.abs(time(prevTick + crossing) - ms);
          const bias = prevDistance - rate * (prevTick - originTick);
          const tickBound = originTick + direction * 2 * Math.abs(bias / rate);
          return Math.max(prevElapsed, Math.abs(time(tickBound) - ms), 2 * window / Math.abs(rate));
        }
        if (originTick === undefined) {
          originTick = tickAt(ms);
          originDistance = distance(originTick);
        }
        const signedDistance = boundary.distance - originDistance;
        if (prevDistance * signedDistance <= 0 && prevDistance !== 0)
          return prevElapsed + (elapsed - prevElapsed) * prevDistance / (prevDistance - signedDistance);
        const ticks = Math.abs(boundary.tick - originTick);
        if (ticks > 0 && Math.abs(signedDistance) * elapsed >= window * ticks) return elapsed;
        prevRate = rate;
        prevDistance = signedDistance;
        prevElapsed = elapsed;
        i += direction;
      }
    }
    // A head at a change approaches in the preceding section. A body projected
    // forward from the same instant uses the new section.
    function upperSection(ms, backward) {
      let lo = 0, hi = sections.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (backward ? sections[mid].ms < ms : sections[mid].ms <= ms) lo = mid + 1;
        else hi = mid;
      }
      return lo - 1;
    }
    return {
      gridCount,
      gridTotal: count + extraJudgments.length,
      notes: notes.sort((a, b) => a.start - b.start),
      scroll,
      displayLead
    };
  }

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
    const timing = nativeNotes(score, Number(meta.fillerSec) || 0);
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
