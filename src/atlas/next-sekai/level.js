// A Sonolus level's data (LevelData JSON): entities in level order and the background music offset. Ported from
// opensekai-atlas OpenSekai.Core/NextSekai SonolusLevel.cs (and NextRushCompatibility.Classify for playableBy).
//
// API (global AtlasSonolusLevel):
//   parse(object) -> level                      LevelData JSON already parsed
//   await load(bytesOrTextOrObject) -> level    gzip or plain JSON bytes (via AtlasSonolusEngine.readJson)
//   new SonolusLevel(bgmOffset, entities)       entities: [{ archetype, name|null, data: [{ name, value, ref|null }] }]
//   isScoredArchetype(name), isDamageArchetype(name), classify(name) -> NextRushCompatibility status string
// Level object:
//   bgmOffset, entities, hasStages, initialLife, hasScoredNotes
//   computeNoteBounds(engine) -> { hasNotes, firstNote, lastNote }   chart seconds (NaN when none)
//   transformScroll(engine, constantScroll, scrollMultiplier) -> level   (无变速 / practice speeds)
//   playableBy(engine) -> level   drops authored copies of engine-spawned managers and unused authoring entities
const AtlasSonolusLevel = (() => {
  const M = typeof AtlasSonolusMath !== 'undefined' ? AtlasSonolusMath : require('./math.js');
  const E = typeof AtlasSonolusEngine !== 'undefined' ? AtlasSonolusEngine : require('./engine.js');

  const STAGE = 'Stage';
  const INITIALIZATION = 'Initialization';
  const BPM_CHANGE = '#BPM_CHANGE';
  const TIMESCALE_GROUP = '#TIMESCALE_GROUP';
  const TIMESCALE_CHANGE = '#TIMESCALE_CHANGE';
  const STAGE_PIVOT_CHANGE = 'StagePivotChange';

  const scoredArchetypes = new Set([
    'NormalTapNote', 'CriticalTapNote', 'NormalFlickNote', 'CriticalFlickNote', 'NormalTraceNote', 'CriticalTraceNote',
    'NormalTraceFlickNote', 'CriticalTraceFlickNote', 'NormalReleaseNote', 'CriticalReleaseNote', 'NormalHeadTapNote',
    'CriticalHeadTapNote', 'NormalHeadFlickNote', 'CriticalHeadFlickNote', 'NormalHeadTraceNote',
    'CriticalHeadTraceNote', 'NormalHeadTraceFlickNote', 'CriticalHeadTraceFlickNote', 'NormalHeadReleaseNote',
    'CriticalHeadReleaseNote', 'NormalTailTapNote', 'CriticalTailTapNote', 'NormalTailFlickNote',
    'CriticalTailFlickNote', 'NormalTailTraceNote', 'CriticalTailTraceNote', 'NormalTailTraceFlickNote',
    'CriticalTailTraceFlickNote', 'NormalTailReleaseNote', 'CriticalTailReleaseNote', 'NormalTickNote',
    'CriticalTickNote', 'DamageNote', 'TransientHiddenTickNote', 'TransientHiddenDamageTickNote'
  ]);

  const isScoredArchetype = name => name != null && scoredArchetypes.has(name);
  const isDamageArchetype = name => name === 'DamageNote' || name === 'TransientHiddenDamageTickNote';
  const isFinite = Number.isFinite;

  const value = (name, number, ref) => ({ name, value: number, ref: ref == null ? null : ref });
  const entity = (archetype, name, data) => {
    if (archetype == null) throw new TypeError('archetype is required');
    return { archetype, name: name == null ? null : name, data: data || [] };
  };

  // NextRushCompatibility (OpenSekai.Core/Charts) ------------------------------------------------------------------
  const noteKinds = new Set([
    'TapNote', 'FlickNote', 'TraceNote', 'TraceFlickNote', 'ReleaseNote', 'HeadTapNote', 'HeadFlickNote',
    'HeadTraceNote', 'HeadTraceFlickNote', 'HeadReleaseNote', 'TailTapNote', 'TailFlickNote', 'TailTraceNote',
    'TailTraceFlickNote', 'TailReleaseNote', 'TickNote'
  ]);

  function noteKind(archetype) {
    if (archetype.startsWith('Normal')) return archetype.slice(6);
    if (archetype.startsWith('Critical')) return archetype.slice(8);
    return null;
  }

  function classify(archetype) {
    switch (archetype) {
      case 'Skill': case 'FeverChance': case 'FeverStart': case 'EditorGroupFolder': case 'EditorStageFolder':
        return 'IgnoredByProject';
      case 'Initialization': case '#BPM_CHANGE': case '#TIMESCALE_GROUP': case '#TIMESCALE_CHANGE':
      case 'Connector': case 'SimLine': case 'TransientHiddenTickNote': case 'AnchorNote': case 'DamageNote':
      case 'TransientHiddenDamageTickNote': case 'FakeAnchorNote': case 'FakeDamageNote':
      case 'FakeTransientHiddenTickNote': case 'FakeTransientHiddenDamageTickNote':
        return 'CompilerCandidate';
      case 'Stage': case 'CameraChange': case 'StageTransformChange': case 'StageMaskChange':
      case 'StagePivotChange': case 'StageStyleChange':
        return 'Unsupported';
      case 'StaticStage': case '_InputManager': case 'ParticleManager': case 'SlideManager':
      case 'ConnectorSfxManager': case 'SlotGlowEffect': case 'SlotEffect': case 'ComboJudge':
      case 'JudgmentAccuracy': case 'DamageFlash':
        return 'RuntimeOnly';
    }
    if (archetype == null) return 'Unknown';
    const kind = noteKind(archetype.startsWith('Fake') ? archetype.slice(4) : archetype);
    if (kind == null || !noteKinds.has(kind)) return 'Unknown';
    return 'CompilerCandidate';
  }

  /** Insertion sort by beat; equal beats keep level order, like Python's sorted. */
  function stableSortBpmChanges(changes) {
    for (let i = 1; i < changes.length; i++) {
      const item = changes[i];
      let j = i - 1;
      while (j >= 0 && changes[j][0] > item[0]) {
        changes[j + 1] = changes[j];
        j--;
      }
      changes[j + 1] = item;
    }
  }

  function beatToTime(bpmChanges, beat) {
    let startBeat = bpmChanges[0][0];
    let bpm = bpmChanges[0][1];
    let startTime = 0.0;
    for (let i = 1; i < bpmChanges.length; i++) {
      if (bpmChanges[i][0] > beat) break;
      startTime += ((bpmChanges[i][0] - startBeat) * 60.0) / bpm;
      startBeat = bpmChanges[i][0];
      bpm = bpmChanges[i][1];
    }
    return startTime + ((beat - startBeat) * 60.0) / bpm;
  }

  class SonolusLevel {
    constructor(bgmOffset, entities) {
      if (!Array.isArray(entities)) throw new TypeError('entities is required');
      this.bgmOffset = bgmOffset;
      this.entities = entities;
    }

    get hasStages() {
      return this.entities.some(e => e.archetype === STAGE);
    }

    get initialLife() {
      for (const e of this.entities) {
        if (e.archetype !== INITIALIZATION) continue;
        for (const v of e.data) {
          if (v.name !== 'initialLife' || v.ref != null) continue;
          const life = M.toInt(M.roundEven(v.value));
          return life >= 0 ? life : 1000;
        }
      }
      return 1000;
    }

    get hasScoredNotes() {
      return this.entities.some(e => isScoredArchetype(e.archetype));
    }

    computeNoteBounds(engine) {
      if (!engine) throw new TypeError('engine is required');
      const bpmChanges = [];
      for (const e of this.entities) {
        if (e.archetype !== BPM_CHANGE) continue;
        let beat = 0.0;
        let bpm = 60.0;
        for (const v of e.data) {
          if (v.ref != null) continue;
          if (v.name === '#BEAT') beat = v.value;
          else if (v.name === '#BPM') bpm = v.value;
        }
        bpmChanges.push([beat, bpm]);
      }
      stableSortBpmChanges(bpmChanges);
      if (bpmChanges.length === 0) bpmChanges.push([0.0, 60.0]);
      else if (bpmChanges[0][0] !== 0.0) bpmChanges.unshift([0.0, bpmChanges[0][1]]);

      let first = Infinity;
      let last = -Infinity;
      for (const e of this.entities) {
        const id = engine.archetypeId(e.archetype);
        if (id < 0 || !engine.archetypes[id].hasInput) continue;
        let beat = 0.0;
        for (const v of e.data) if (v.name === '#BEAT' && v.ref == null) beat = v.value;
        if (!isFinite(beat)) continue;
        const time = beatToTime(bpmChanges, beat);
        if (!isFinite(time)) continue;
        if (time < first) first = time;
        if (time > last) last = time;
      }
      return first <= last
        ? { hasNotes: true, firstNote: first, lastNote: last }
        : { hasNotes: false, firstNote: NaN, lastNote: NaN };
    }

    transformScroll(engine, constantScroll, scrollMultiplier) {
      if (!engine) throw new TypeError('engine is required');
      const scaleScroll = Math.abs(scrollMultiplier - 1.0) > 1e-9;
      if (!constantScroll && !scaleScroll) return this;

      const existingNames = new Set();
      const byName = new Map();
      let minBeat = 0.0;
      let maxBpm = 60.0;
      for (const e of this.entities) {
        if (e.name) {
          existingNames.add(e.name);
          byName.set(e.name, e);
        }
        for (const v of e.data) {
          if (v.ref != null) continue;
          if (v.name === '#BEAT' && isFinite(v.value)) {
            if (v.value < minBeat) minBeat = v.value;
          } else if (e.archetype === BPM_CHANGE && v.name === '#BPM' && v.value > maxBpm && v.value !== Infinity) {
            maxBpm = v.value;
          }
        }
      }

      let syntheticIndex = 0;
      const nextName = prefix => {
        let candidate;
        do candidate = prefix + String(syntheticIndex++);
        while (existingNames.has(candidate) || (existingNames.add(candidate), false));
        return candidate;
      };

      const earliestBeat = minBeat - Math.max(100.0, (100.0 * maxBpm) / 60.0);
      const result = [];
      const syntheticMarkers = [];
      let defaultGroupName = null;
      const ensureDefaultGroup = () => {
        if (defaultGroupName != null) return defaultGroupName;
        defaultGroupName = nextName('__os_ts_group_');
        const markerName = nextName('__os_ts_mark_');
        syntheticMarkers.push(entity(TIMESCALE_CHANGE, markerName, [
          value('#BEAT', earliestBeat, null),
          value('#TIMESCALE', scrollMultiplier, null),
          value('#TIMESCALE_GROUP', 0.0, defaultGroupName)
        ]));
        syntheticMarkers.push(entity(TIMESCALE_GROUP, defaultGroupName, [value('first', 0.0, markerName)]));
        return defaultGroupName;
      };

      for (const e of this.entities) {
        if (e.archetype === TIMESCALE_GROUP) {
          result.push(transformGroup(e, constantScroll, scaleScroll, scrollMultiplier, earliestBeat, byName, nextName,
            syntheticMarkers));
          continue;
        }
        if (e.archetype === TIMESCALE_CHANGE) {
          result.push(transformChange(e, constantScroll, scaleScroll, scrollMultiplier));
          continue;
        }
        if (e.archetype === STAGE_PIVOT_CHANGE && scaleScroll) {
          result.push(transformPivotChange(e, scrollMultiplier));
          continue;
        }
        if (scaleScroll) {
          const id = engine.archetypeId(e.archetype);
          if (id >= 0 && engine.archetypes[id].importIndex(TIMESCALE_GROUP) >= 0) {
            result.push(assignDefaultGroupIfMissing(e, byName, ensureDefaultGroup));
            continue;
          }
        }
        result.push(e);
      }
      result.push(...syntheticMarkers);
      return new SonolusLevel(this.bgmOffset, result);
    }

    playableBy(engine) {
      if (!engine) throw new TypeError('engine is required');
      const keep = e => {
        const status = classify(e.archetype);
        return status !== 'RuntimeOnly' && (status !== 'IgnoredByProject' || engine.archetypeId(e.archetype) >= 0);
      };
      if (this.entities.every(keep)) return this;
      return new SonolusLevel(this.bgmOffset, this.entities.filter(keep));
    }
  }

  function transformGroup(e, constantScroll, scaleScroll, scrollMultiplier, earliestBeat, byName, nextName, markers) {
    let groupName = e.name;
    if (scaleScroll && !groupName) groupName = nextName('__os_ts_group_');
    let firstRef = null;
    const data = [];
    for (const v of e.data) {
      if (constantScroll && v.name === 'forceNoteSpeed') continue;
      if (v.name === 'first' && v.ref != null) firstRef = v.ref;
      data.push(v);
    }
    if (scaleScroll) {
      const firstEntity = firstRef != null ? byName.get(firstRef) : undefined;
      const hasValidFirst = firstEntity !== undefined && firstEntity.archetype === TIMESCALE_CHANGE;
      if (firstRef == null) {
        const markerName = nextName('__os_ts_mark_');
        markers.push(entity(TIMESCALE_CHANGE, markerName, [
          value('#BEAT', earliestBeat, null),
          value('#TIMESCALE', scrollMultiplier, null),
          value('#TIMESCALE_GROUP', 0.0, groupName)
        ]));
        data.push(value('first', 0.0, markerName));
      } else if (hasValidFirst) {
        const markerName = nextName('__os_ts_mark_');
        markers.push(entity(TIMESCALE_CHANGE, markerName, [
          value('#BEAT', earliestBeat, null),
          value('#TIMESCALE', scrollMultiplier, null),
          value('#TIMESCALE_SKIP', 0.0, null),
          value('#TIMESCALE_EASE', 0.0, null),
          value('transitionStyle', 0.0, null),
          value('hideNotes', 0.0, null),
          value('#TIMESCALE_GROUP', 0.0, groupName),
          value('next', 0.0, firstRef)
        ]));
        for (let i = 0; i < data.length; i++) {
          if (data[i].name === 'first' && data[i].ref != null) data[i] = value('first', 0.0, markerName);
        }
      }
    }
    return entity(e.archetype, groupName, data);
  }

  function transformChange(e, constantScroll, scaleScroll, scrollMultiplier) {
    const data = [];
    let hasTimescale = false;
    for (const v of e.data) {
      if (v.name === '#TIMESCALE' && v.ref == null) {
        hasTimescale = true;
        data.push(value('#TIMESCALE', constantScroll ? scrollMultiplier : v.value * scrollMultiplier, null));
      } else if (v.name === '#TIMESCALE_SKIP' && v.ref == null) {
        data.push(value('#TIMESCALE_SKIP', constantScroll ? 0.0 : v.value * scrollMultiplier, null));
      } else if (constantScroll && v.name === '#TIMESCALE_EASE' && v.ref == null) {
        data.push(value('#TIMESCALE_EASE', 0.0, null));
      } else if (constantScroll && v.name === 'transitionStyle' && v.ref == null) {
        data.push(value('transitionStyle', 0.0, null));
      } else {
        data.push(v);
      }
    }
    if ((constantScroll || scaleScroll) && !hasTimescale) data.push(value('#TIMESCALE', scrollMultiplier, null));
    return entity(e.archetype, e.name, data);
  }

  function transformPivotChange(e, scrollMultiplier) {
    let changed = false;
    const data = e.data.map(v => {
      if (v.name === 'yBeatOffset' && v.ref == null && v.value !== 0.0) {
        changed = true;
        return value('yBeatOffset', v.value * scrollMultiplier, null);
      }
      return v;
    });
    return changed ? entity(e.archetype, e.name, data) : e;
  }

  function assignDefaultGroupIfMissing(e, byName, ensureDefaultGroup) {
    let groupIndex = -1;
    for (let i = 0; i < e.data.length; i++) if (e.data[i].name === TIMESCALE_GROUP) groupIndex = i;
    if (groupIndex >= 0) {
      const target = e.data[groupIndex].ref;
      const group = target != null ? byName.get(target) : undefined;
      if (group !== undefined && group.archetype === TIMESCALE_GROUP) return e;
    }
    const data = e.data.filter(v => v.name !== TIMESCALE_GROUP);
    data.push(value(TIMESCALE_GROUP, 0.0, ensureDefaultGroup()));
    return entity(e.archetype, e.name, data);
  }

  function parse(source) {
    const entities = [];
    if (source && Array.isArray(source.entities)) {
      for (const item of source.entities) {
        const data = [];
        if (Array.isArray(item.data)) {
          for (const v of item.data) {
            const ref = typeof v.ref === 'string' ? v.ref : null;
            const number = ref == null && typeof v.value === 'number' ? v.value : 0.0;
            data.push(value(v.name == null ? null : String(v.name), number, ref));
          }
        }
        const name = typeof item.name === 'string' ? item.name : null;
        entities.push(entity(item.archetype, name, data));
      }
    }
    return new SonolusLevel(source && typeof source.bgmOffset === 'number' ? source.bgmOffset : 0.0, entities);
  }

  async function load(data) {
    return parse(await E.readJson(data));
  }

  return {
    parse, load, SonolusLevel, isScoredArchetype, isDamageArchetype, classify, stableSortBpmChanges, value, entity
  };
})();
if (typeof module !== 'undefined') module.exports = AtlasSonolusLevel;
