// Convert the playable entities used by the promo into the editor's common timing model.
// NextRushConnectorSegment.GuideColor: Guides 101–108 (neutral, red, green, blue, yellow, purple, cyan, black).
const guideSwatches = [[237, 237, 237, 255], [214, 115, 123, 255], [99, 255, 172, 252], [115, 123, 214, 255],
  [255, 205, 53, 252], [214, 115, 205, 255], [115, 172, 214, 255], [0, 0, 0, 255]];
const isGuide = kind => kind >= 101 && kind <= 108;
function parseLiveScore(input) {
  const score = typeof input === 'string' ? JSON.parse(input) : input;
  if (!Array.isArray(score?.entities)) return parseAtlasScore(score);
  const tempo = [], groups = new Map(), notes = [], references = new Map(), connectors = [];
  // Every named entity's beat, for SimLines that point at notes this model does not keep.
  const beats = new Map(), simLines = [], hiddenTicks = [];
  const category = { TapNote: 0, HeadTapNote: 1, TailTapNote: 1, TailReleaseNote: 1,
    FlickNote: 3, TailFlickNote: 3, TraceNote: 4, HeadTraceNote: 6, TailTraceNote: 4,
    TraceFlickNote: 8, TickNote: 2, AnchorNote: 13, DamageNote: 0 };
  for (const e of score.entities) {
    const d = Object.fromEntries(e.data.map(v => [v.name, v.ref ?? v.value]));
    const ticks = d['#BEAT'] * 480;
    if (e.name && d['#BEAT'] !== undefined) beats.set(e.name, ticks);
    if (e.archetype === '#BPM_CHANGE') {
      tempo.push({ticks, eventType: 0, changeValue: d['#BPM']});
      continue;
    }
    if (e.archetype === '#TIMESCALE_CHANGE') {
      if (d['#TIMESCALE_EASE']) throw new Error('Unsupported NextRUSH time-scale easing');
      if (d['#TIMESCALE_SKIP']) throw new Error('Unsupported NextRUSH time-scale skip');
      if (d.hideNotes) throw new Error('Unsupported NextRUSH hideNotes');
      const id = d['#TIMESCALE_GROUP'];
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ticks, eventType: 1, changeValue: d['#TIMESCALE']});
      continue;
    }
    if (e.archetype === 'Connector') {
      connectors.push(d);
      continue;
    }
    if (e.archetype === 'SimLine') {
      simLines.push(d);
      continue;
    }
    // A hidden tick draws nothing but is judged: OpenSekai scores a NextRUSH hold by its ticks, not a beat grid.
    if (e.archetype === 'TransientHiddenTickNote') {
      hiddenTicks.push(ticks);
      continue;
    }
    if (['Initialization', '#TIMESCALE_GROUP'].includes(e.archetype)) continue;
    const type = e.archetype.replace(/^(Normal|Critical)/, '');
    if (!Object.hasOwn(category, type)) throw new Error('Unsupported NextRUSH note: ' + e.archetype);
    const ease = d.connectorEase ?? 1;
    if (!Number.isInteger(ease) || ease < 0 || ease > 41) throw new Error('Unsupported NextRUSH connectorEase: ' + ease);
    const style = d.style ?? 0, segmentKind = d.segmentKind ?? 0;
    if (!Number.isInteger(style) || style < 0 || style > 8)
      throw new Error('Unsupported NextRUSH style: ' + style);
    if (![0, 1, 2].includes(segmentKind) && !(Number.isInteger(segmentKind) &&
        (segmentKind >= 11 && segmentKind <= 18 || segmentKind >= 21 && segmentKind <= 28 ||
         segmentKind >= 101 && segmentKind <= 108)))
      throw new Error('Unsupported NextRUSH segmentKind: ' + segmentKind);
    const segmentAlpha = d.segmentAlpha ?? 1;
    if (!(segmentAlpha >= 0 && segmentAlpha <= 3.4e38)) throw new Error('Invalid NextRUSH segmentAlpha: ' + segmentAlpha);
    if (d.isAttached && (d.attachHead == null || d.attachTail == null)) throw new Error('Invalid NextRUSH attachment');
    const n = {segmentAlpha,id: notes.length, ticks, category: category[type], type: Number(e.archetype.startsWith('Critical')),
      direction: d.direction || 0, laneStart: 6 + d.lane - d.size, laneEnd: 5 + d.lane + d.size, ease,
      next: d.next, group: d['#TIMESCALE_GROUP'], attach: d.isAttached ? [d.attachHead, d.attachTail] : null,
      damage: type === 'DamageNote', style, segmentKind, effectKind: d.effectKind ?? 0};
    if (e.name) references.set(e.name, n);
    notes.push(n);
  }
  // Seconds of a tick on the BPM changes alone (OpenSekai places attachments by time, not beat).
  tempo.sort((a, b) => a.ticks - b.ticks);
  const time = ticks => {
    let ms = 0, at = 0, bpm = 120;
    for (const c of tempo) {
      if (c.ticks > ticks) break;
      ms += (c.ticks - at) * 60000 / (480 * bpm);
      at = c.ticks;
      bpm = c.changeValue;
    }
    return ms + (ticks - at) * 60000 / (480 * bpm);
  };
  // An attached point lies on its head-to-tail connector at its time's fraction, eased with the head's
  // ease (or, when the head is attached itself, the ease that head inherited). NextRushChartLoader.ResolveAttachment.
  const resolving = new Set();
  function attachment(n) {
    if (n.attachment || !n.attach) return n.attachment;
    const [head, tail] = n.attach.map(ref => references.get(ref));
    if (!head || !tail || n.ticks < head.ticks || n.ticks > tail.ticks) throw new Error('Invalid NextRUSH attachment');
    if (resolving.has(n)) throw new Error('Circular NextRUSH attachment');
    resolving.add(n);
    const parent = attachment(head);
    attachment(tail);
    resolving.delete(n);
    if (head === tail && parent) return n.attachment = parent;
    const start = time(head.ticks), end = time(tail.ticks);
    n.attachment = {head, tail, ease: parent ? parent.ease : head.ease,
      fraction: start === end ? 0.5 : (time(n.ticks) - start) / (end - start)};
    const k = nextRushEase(n.attachment.ease, n.attachment.fraction);
    n.laneStart = head.laneStart + (tail.laneStart - head.laneStart) * k;
    n.laneEnd = head.laneEnd + (tail.laneEnd - head.laneEnd) * k;
    return n.attachment;
  }
  for (const n of notes) attachment(n);
  for (const edge of connectors) {
    const head = references.get(edge.head), source = references.get(edge.segmentHead);
    if (head && source) head.edgeKind = source.segmentKind;
    if (head) head.edge = {tail: references.get(edge.tail), segmentHead: source ?? head,
      segmentTail: references.get(edge.segmentTail) ?? references.get(edge.tail)};
  }
  for (const n of notes) {
    if (n.next != null && !references.has(n.next)) throw new Error('Missing NextRUSH note: ' + n.next);
    n.nextConnectionId = references.get(n.next)?.id ?? -1;
    // A Guide (segmentKind 101–108) has no judgment, combo, sustain or hold texture.
    if (n.nextConnectionId >= 0 && isGuide(n.edgeKind ?? n.segmentKind)) {
      if (n.category !== category.AnchorNote)
        throw new Error('Unsupported NextRUSH Guide starting at a playable note');
      n.category = 9;
    }
  }
  // A connector's lane follows its head's ease. A piece between attached points takes its share of the whole
  // connector's curve (NextRushConnectorSegment easeFrom/easeTo), so the points sit on the curve the game draws.
  for (const n of notes) {
    const next = notes[n.nextConnectionId], on = next?.attachment ?? n.attachment;
    const along = p => p === on?.head ? 0 : p === on?.tail ? 1
      : p?.attachment?.head === on?.head && p?.attachment?.tail === on?.tail ? p.attachment.fraction : null;
    const from = on && along(n), to = on && along(next);
    n.noteLineType = on && from != null && to != null ? {ease: on.ease, from, to}
      : n.ease === 1 ? 0 : {ease: n.ease, from: 0, to: 1};
  }
  const offset = score.bgmOffset ?? 0;
  const timing = parseAtlasScore({NoteList: notes, MusicScoreEventDataList: tempo, comboTicks: hiddenTicks,
    comboGrid: false}, offset);
  const clocks = new Map();
  for (const [group, changes] of groups)
    clocks.set(group, parseAtlasScore({NoteList: [notes[0]], MusicScoreEventDataList: [...tempo, ...changes]}, offset));
  for (const n of timing.notes) {
    const source = notes[n.id];
    if (source.damage) {
      n.kind = 'damage';
      // Upstream selects an explicit SFX override before suppressing avoidance effects.
      const cues = [null, null, 'perfect', 'flick', 'trace', 'connect', 'critical',
        'flickCritical', 'traceCritical', 'connectCritical', null];
      if (!Object.hasOwn(cues, source.effectKind) || !Number.isInteger(source.effectKind))
        throw new Error('Unsupported NextRUSH effectKind: ' + source.effectKind);
      n.avoidCue = cues[source.effectKind];
    }
    n.style = source.style;
    const kind = source.edgeKind ?? source.segmentKind;
    if (kind === 1 || kind === 2 || kind >= 11 && kind <= 28) {
      n.segmentStyle = kind < 10 ? 0 : kind % 10;
      n.segmentCritical = kind === 2 || kind >= 21;
    } else if (source.category === 9) {
      // OpenSekai fills a Guide with the NextRUSH+ v3 swatch and fades it between the style endpoints.
      const {tail, segmentHead, segmentTail} = source.edge ?? {tail: notes[source.nextConnectionId]};
      const at = point => {
        const head = segmentHead ?? source, end = segmentTail ?? tail;
        const from = timing.notes[head.id].start, to = timing.notes[end.id].start;
        const progress = point === head ? 0 : point === end ? 1 : from === to ? 0.5
          : Math.min(1, Math.max(0, (timing.notes[point.id].start - from) / (to - from)));
        const alpha = head.segmentAlpha;
        return alpha + (end.segmentAlpha - alpha) * progress;
      };
      n.guideTint = guideSwatches[kind - 101].map(v => v / 255);
      n.guideAlpha = [at(source), at(tail)];
    }
    if (n.holdRole === 'head' && n.hold) n.hold.style = n.style;
    if (source.group === undefined) continue;
    const clock = clocks.get(source.group);
    if (!clock) throw new Error('Missing NextRUSH time-scale group: ' + source.group);
    n.scroll = clock.scroll;
    n.displayLead = clock.displayLead;
  }
  // Authored SimLines replace the automatic chord line at their times (NextRushChartLoader.BindSimLines).
  // One end on a note that draws nothing (an anchor, a hidden tick) still claims its time and draws no line.
  const byId = new Map(timing.notes.map(n => [n.id, n]));
  timing.simLines = new Map();
  for (const line of simLines) {
    const ends = [line.left, line.right];
    for (const ref of ends) if (!beats.has(ref)) throw new Error('Missing NextRUSH note: ' + ref);
    if (beats.get(line.left) !== beats.get(line.right)) throw new Error('Unsupported NextRUSH SimLine across times');
    const [a, b] = ends.map(ref => references.get(ref)), kept = a ?? b;
    const at = kept ? byId.get(kept.id).start : offset * 1000 + time(beats.get(line.left));
    if (!timing.simLines.has(at)) timing.simLines.set(at, []);
    if (a && b && a !== b) timing.simLines.get(at).push([a.id, b.id]);
  }
  return timing;
}
