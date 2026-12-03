// NextRUSH connectorEase 0–41, as OpenSekai evaluates it (NextRushScrollTimeline.EaseValue): 1 linear, then
// in / out / in-out / out-in for quad, sine, cubic, quart, quint, expo, circ, back and elastic from 2, and
// 38 none, 39 end, 40 step, 41 middle.
function nextRushEase(ease, u) {
  const back = (u, s) => u * u * (1 + (s + 1) * (u - 1));
  const elastic = (u, p) => u === 0 || u === 1 ? u : -(2 ** (10 * u - 10)) * Math.sin((u - 1 - p / 4) * 2 * Math.PI / p);
  const curve = (family, u) => [u => u * u, u => 1 - Math.cos(u * Math.PI / 2), u => u ** 3, u => u ** 4, u => u ** 5,
    u => u === 0 ? 0 : 2 ** (10 * u - 10), u => 1 - Math.sqrt(Math.max(0, 1 - u * u)), u => back(u, 1.70158),
    u => elastic(u, 0.3)][family](u);
  if (ease === 0 || ease === 38) return 0;
  if (ease === 1) return u;
  if (ease === 32) { const b = back(u <= 0.5 ? 2 * u : 2 - 2 * u, 1.70158 * 1.525) / 2; return u <= 0.5 ? b : 1 - b; }
  if (ease === 36) { const e = elastic(u <= 0.5 ? 2 * u : 2 - 2 * u, 0.45) / 2; return u <= 0.5 ? e : 1 - e; }
  if (ease === 39) return 1;
  if (ease === 40) return u < 0.5 ? 0 : 1;
  if (ease === 41) return 0.5;
  const family = Math.floor((ease - 2) / 4);
  switch ((ease - 2) % 4) {
    case 0: return curve(family, u);
    case 1: return 1 - curve(family, 1 - u);
    case 2: return u <= 0.5 ? curve(family, 2 * u) / 2 : 1 - curve(family, 2 - 2 * u) / 2;
    default: return u <= 0.5 ? (1 - curve(family, 1 - 2 * u)) / 2 : (1 + curve(family, 2 * u - 1)) / 2;
  }
}
// A piece of a NextRUSH connector from fraction `from` to `to` of the whole: its share of the whole curve,
// rescaled to the piece (NextRushConnectorSegment.Progress).
function nextRushSpan({ease, from, to}, f) {
  f = Math.min(1, Math.max(0, f));
  if (from === 0 && to === 1) return nextRushEase(ease, f);
  if (ease === 0 || ease === 38) return 0;
  const end = v => v <= 0 ? 0 : v >= 1 ? 1 : nextRushEase(ease, v), first = end(from), extent = end(to) - first;
  return extent === 0 ? f : (nextRushEase(ease, from + (to - from) * f) - first) / extent;
}
function parseAtlasScore(score, fillerSec = 0) {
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
      id: n.id,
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
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    notes[i].holdRole = n.nextConnectionId >= 0 ? (incoming.has(n.id) ? "segment" : "head") : incoming.has(n.id) ? "tail" : null;
  }
  const visited = new Set();
  const extraJudgments = [];
  for (const head of list) {
    if (incoming.has(head.id) || head.nextConnectionId == null || head.nextConnectionId < 0) continue;
    const owner = segments.get(head.id);
    const hasComboGrid = [1, 6, 7].includes(owner.category);
    // NextRUSH holds have no beat grid: their ticks, hidden ones included, are the judgments (comboTicks).
    const gridded = hasComboGrid && score.comboGrid !== false;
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
      if (!gridded || !note) continue;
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
  for (const ticks of score.comboTicks ?? []) extraJudgments.push(time(ticks));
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
