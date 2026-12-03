// Convert the playable entities used by the promo into the editor's common timing model.
// NextRushConnectorSegment.GuideColor: Guides 101–108 (neutral, red, green, blue, yellow, purple, cyan, black).
const guideSwatches = [[237, 237, 237, 255], [214, 115, 123, 255], [99, 255, 172, 252], [115, 123, 214, 255],
  [255, 205, 53, 252], [214, 115, 205, 255], [115, 172, 214, 255], [0, 0, 0, 255]];
const isGuide = kind => kind >= 101 && kind <= 108;
function parseLiveScore(input) {
  const score = typeof input === 'string' ? JSON.parse(input) : input;
  if (!Array.isArray(score?.entities)) return parseAtlasScore(score);
  const tempo = [], groups = new Map(), notes = [], references = new Map(), connectors = [];
  const category = { TapNote: 0, HeadTapNote: 1, TailTapNote: 1, TailReleaseNote: 1,
    FlickNote: 3, TailFlickNote: 3, TraceNote: 4, HeadTraceNote: 6, TailTraceNote: 4,
    TraceFlickNote: 8, TickNote: 2, AnchorNote: 13, DamageNote: 0 };
  for (const e of score.entities) {
    const d = Object.fromEntries(e.data.map(v => [v.name, v.ref ?? v.value]));
    const ticks = d['#BEAT'] * 480;
    if (e.archetype === '#BPM_CHANGE') {
      tempo.push({ticks, eventType: 0, changeValue: d['#BPM']});
      continue;
    }
    if (e.archetype === '#TIMESCALE_CHANGE') {
      if (d['#TIMESCALE_EASE']) throw new Error('Unsupported NextRUSH time-scale easing');
      const id = d['#TIMESCALE_GROUP'];
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ticks, eventType: 1, changeValue: d['#TIMESCALE']});
      continue;
    }
    if (e.archetype === 'Connector') {
      connectors.push(d);
      continue;
    }
    if (['Initialization', '#TIMESCALE_GROUP', 'TransientHiddenTickNote'].includes(e.archetype)) continue;
    const type = e.archetype.replace(/^(Normal|Critical)/, '');
    if (!Object.hasOwn(category, type) || d.isAttached) throw new Error('Unsupported NextRUSH note: ' + e.archetype);
    const ease = d.connectorEase ?? 1;
    if (![1, 8].includes(ease)) throw new Error('Unsupported NextRUSH connectorEase: ' + ease);
    const style = d.style ?? 0, segmentKind = d.segmentKind ?? 0;
    if (!Number.isInteger(style) || style < 0 || style > 8)
      throw new Error('Unsupported NextRUSH style: ' + style);
    if (![0, 1, 2].includes(segmentKind) && !(Number.isInteger(segmentKind) &&
        (segmentKind >= 11 && segmentKind <= 18 || segmentKind >= 21 && segmentKind <= 28 ||
         segmentKind >= 101 && segmentKind <= 108)))
      throw new Error('Unsupported NextRUSH segmentKind: ' + segmentKind);
    const segmentAlpha = d.segmentAlpha ?? 1;
    if (!(segmentAlpha >= 0 && segmentAlpha <= 3.4e38)) throw new Error('Invalid NextRUSH segmentAlpha: ' + segmentAlpha);
    const n = {segmentAlpha,id: notes.length, ticks, category: category[type], type: Number(e.archetype.startsWith('Critical')),
      direction: d.direction || 0, laneStart: 6 + d.lane - d.size, laneEnd: 5 + d.lane + d.size,
      noteLineType: ease === 8 ? 'sineInOut' : 0, next: d.next, group: d['#TIMESCALE_GROUP'],
      damage: type === 'DamageNote', style, segmentKind, effectKind: d.effectKind ?? 0};
    if (e.name) references.set(e.name, n);
    notes.push(n);
  }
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
  const offset = score.bgmOffset ?? 0;
  const timing = parseAtlasScore({NoteList: notes, MusicScoreEventDataList: tempo}, offset);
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
  return timing;
}
