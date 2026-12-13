// Runs one level through the compiled Next SEKAI engine's play mode: the Sonolus play lifecycle over the engine's
// node graph, with drawing, sound and particles handed to a host. Ported from opensekai-atlas OpenSekai.Core/NextSekai
// SonolusPlayRuntime.cs, SonolusPlayRuntime.Evaluate.cs, ISonolusPlayHost.cs and SonolusTimelineBounds.cs; the golden
// baselines (sonolus.py reference interpreter) are matched within 2e-6 (tools/next-sekai-golden.mjs).
//
// API (global AtlasSonolusRuntime):
//   new SonolusPlayRuntime(engine, level, host, aspectRatio, options?, timeScale = 1, inputOffsetSeconds = 0)
//     options: { '#NOTE_SPEED': 6, '#MIRROR': 0, ... } (object or Map); unnamed options keep the engine defaults
//     host (ISonolusPlayHost): hasSprite(id), hasEffectClip(id), hasParticleEffect(id),
//       draw(spriteId, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha)   corners bl, tl, tr, br in Sonolus screen units
//       playEffect(clipId, time /* NaN = now */, minDistance), playLoopedEffect(clipId, time) -> handle,
//       stopLoopedEffect(handle, time), spawnParticleEffect(effectId, x1..y4, duration, loop) -> handle,
//       moveParticleEffect(handle, x1..y4), destroyParticleEffect(handle)
//   runtime.prepare()                       preprocess + spawnOrder; call once before the first step
//   runtime.step(time, deltaTime, touches)  one frame on the draw clock; touches: array of touch objects
//     { id, started, ended, time, startTime, x, y, startX, startY, deltaX, deltaY, velocityX, velocityY, speed, angle }
//   runtime.capturePreparedSnapshot(), runtime.resetToPrepared(),
//   runtime.seek(seekTime, endExclusiveTime = Infinity, silentHost?, skipDespawned?, drawTime?)
//   runtime.readGlobal(block, index), archetypeOf(e), stateOf(e), entityData(e, i), entityMemory(e, i),
//     entitySharedMemory(e, i), entityInput(e, i), beatToTime(beat)
//   properties: engine, entityCount, levelEntityCount, time, timeScale, currentEntity
//   NullHost (class)                         every sprite/clip/effect present, does nothing
//   timelineBounds(runtime) -> { hasNotes, firstActivity, firstNote, lastNote }   (SonolusTimelineBounds.Compute)
//   constants: BLOCK (memory block ids), STATE_WAITING/ACTIVE/DESPAWNED, TOUCH_STRIDE, ENTITY_INPUT_LENGTH,
//     NOTE_TARGET_TIME (26), NOTE_HITBOX_BOUNDS (19), NOTE_INPUT_INTERVAL_START/END, NOTE_UNADJUSTED_INPUT_INTERVAL_START/END,
//     STAGE_TOP_FIELD (15) / STAGE_BOTTOM_FIELD (16): level memory fields DynamicLayout.stage_lane_t / stage_lane_b
const AtlasSonolusRuntime = (() => {
  const M = typeof AtlasSonolusMath !== 'undefined' ? AtlasSonolusMath : require('./math.js');
  const E = typeof AtlasSonolusEngine !== 'undefined' ? AtlasSonolusEngine : require('./engine.js');
  const OP = M.OP;
  const FAST = E.FAST;
  const BLOCK = E.BLOCK;
  const CB = E.CALLBACK;
  const CALLBACK_COUNT = E.CALLBACK_COUNT;
  const toInt = M.toInt;

  const TOUCH_STRIDE = 15;
  const ENTITY_INPUT_LENGTH = 5;
  const STATE_WAITING = 0;
  const STATE_ACTIVE = 1;
  const STATE_DESPAWNED = 2;
  const NOTE_TARGET_TIME = 26;
  const NOTE_HITBOX_BOUNDS = 19;
  const NOTE_INPUT_INTERVAL_START = 33;
  const NOTE_INPUT_INTERVAL_END = 34;
  const NOTE_UNADJUSTED_INPUT_INTERVAL_START = 35;
  const NOTE_UNADJUSTED_INPUT_INTERVAL_END = 36;
  const BLOCK_SLOTS = 18;
  const UI_CONFIGURATION_SIZE = 64;
  const ENVIRONMENT_INPUT_OFFSET = 3;
  const BPM_CHANGE = '#BPM_CHANGE';
  const LOOP_BUDGET = 1 << 24;
  const NOTE_LAYOUT_MISMATCH =
    'Next SEKAI 引擎的音符数据布局与本播放器不一致（判定时间、判定区间或判定框不在约定位置），无法游玩。';

  const SLOT_RUNTIME_ENVIRONMENT = 0;
  const SLOT_RUNTIME_UPDATE = 1;
  const SLOT_RUNTIME_TOUCH_ARRAY = 2;
  const SLOT_RUNTIME_UI_CONFIGURATION = 7;
  const SLOT_LEVEL_MEMORY = 8;
  const SLOT_LEVEL_DATA = 9;
  const SLOT_LEVEL_OPTION = 10;
  const SLOT_ENGINE_ROM = 14;
  const SLOT_TEMPORARY = 17;

  const EMPTY = Object.freeze([]);

  class NullHost {
    constructor() {
      this._nextHandle = 1;
    }
    hasSprite() { return true; }
    hasEffectClip() { return true; }
    hasParticleEffect() { return true; }
    draw() {}
    playEffect() {}
    playLoopedEffect() { return this._nextHandle++; }
    stopLoopedEffect() {}
    spawnParticleEffect() { return this._nextHandle++; }
    moveParticleEffect() {}
    destroyParticleEffect() {}
  }

  class SilentHost {
    constructor(inner) {
      this._inner = inner;
    }
    hasSprite(id) { return this._inner.hasSprite(id); }
    hasEffectClip(id) { return this._inner.hasEffectClip(id); }
    hasParticleEffect(id) { return this._inner.hasParticleEffect(id); }
    draw() {}
    playEffect() {}
    playLoopedEffect() { return 0; }
    stopLoopedEffect() {}
    spawnParticleEffect() { return 0; }
    moveParticleEffect() {}
    destroyParticleEffect() {}
  }

  function grow(array, size) {
    const next = new array.constructor(size);
    next.set(array.length <= size ? array : array.subarray(0, size));
    return next;
  }

  const isFinite = Number.isFinite;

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

  function SonolusPlayRuntime(engine, level, host, aspectRatio, options, timeScale, inputOffsetSeconds) {
    if (!engine) throw new TypeError('engine is required');
    if (!host) throw new TypeError('host is required');
    if (!level) throw new TypeError('level is required');
    if (timeScale === undefined || timeScale === null) timeScale = 1.0;
    if (inputOffsetSeconds === undefined || inputOffsetSeconds === null) inputOffsetSeconds = 0.0;
    if (!(timeScale > 0.0) || !isFinite(timeScale)) throw new RangeError('Time scale must be finite and positive.');

    let activeHost = host;
    const dataLength = engine.entityDataLength;
    const memoryLength = engine.entityMemoryLength;
    const sharedLength = engine.entitySharedMemoryLength;
    const ops = engine.ops;
    const values = engine.values;
    const argumentStarts = engine.argumentStarts;
    const argumentCounts = engine.argumentCounts;
    const a = engine.args;
    const fastOps = engine.fastOps;
    const fastA = engine.fastA;
    const fastB = engine.fastB;
    const archetypeList = engine.archetypes;
    const archetypeCount = archetypeList.length;

    let breakLevels = 0;
    let breakValue = 0.0;
    let copyScratch = new Float64Array(64);
    const spawnScratch = new Float64Array(Math.max(1, memoryLength));

    // Global blocks by slot; reads past the end are 0, writes grow the block.
    const blocks = new Array(BLOCK_SLOTS);
    let temporaryBlock;
    let levelMemoryBlock;
    let levelDataBlock;
    let runtimeUpdateBlock;
    let temporaryUsed = 0;
    let touchUsed = 0;

    let hasPreparedSnapshot = false;
    let preparedData = null;
    let preparedMemory = null;
    let preparedShared = null;
    let preparedSpawnQueue = null;
    let preparedBlocks = null;
    let silentHost = null;

    let entityCount = 0;
    let levelEntityCount = 0;
    let data = new Float64Array(0);
    let memory = new Float64Array(0);
    let shared = new Float64Array(0);
    let input = new Float64Array(0);
    let despawn = new Float64Array(0);
    let archetypes = null;
    let states = new Uint8Array(0);
    let spawnOrders = new Float64Array(0);
    let activeEntities = new Int32Array(0);
    let activeCount = 0;
    let current = -1;
    let currentDataBase = 0;
    let currentMemoryBase = 0;
    let currentSharedBase = 0;
    let currentInputBase = 0;
    let loopBudget = LOOP_BUDGET;

    let spawnQueue = null;
    let spawnHead = 0;
    const functionSpawns = [];
    const spawned = [];
    const callbackOrders = new Array(CALLBACK_COUNT);
    const callbackRoots = new Array(CALLBACK_COUNT);
    const callbackArchetypeOrders = new Array(CALLBACK_COUNT);
    let bpmBeats;
    let bpmValues;
    const random = new M.NetRandom(0);
    let time = 0.0;

    // Setup ------------------------------------------------------------------------------------------------------

    function initBlocks() {
      for (let i = 0; i < BLOCK_SLOTS; i++) blocks[i] = new Float64Array(16);
      blocks[SLOT_RUNTIME_ENVIRONMENT] = Float64Array.of(0.0, aspectRatio, 0.0, 0.0, 0.0, -aspectRatio, aspectRatio, -1.0, 1.0);
      blocks[SLOT_RUNTIME_ENVIRONMENT][ENVIRONMENT_INPUT_OFFSET] = inputOffsetSeconds;
      blocks[SLOT_RUNTIME_TOUCH_ARRAY] = new Float64Array(TOUCH_STRIDE * 16);
      blocks[SLOT_RUNTIME_UI_CONFIGURATION] = new Float64Array(UI_CONFIGURATION_SIZE).fill(1.0);
      blocks[SLOT_LEVEL_MEMORY] = new Float64Array(4096);
      blocks[SLOT_LEVEL_DATA] = new Float64Array(4096);
      blocks[SLOT_TEMPORARY] = new Float64Array(4096);
      runtimeUpdateBlock = blocks[SLOT_RUNTIME_UPDATE];
      levelMemoryBlock = blocks[SLOT_LEVEL_MEMORY];
      levelDataBlock = blocks[SLOT_LEVEL_DATA];
      temporaryBlock = blocks[SLOT_TEMPORARY];

      const names = engine.optionNames;
      const optionValues = new Float64Array(Math.max(1, names.length));
      for (let i = 0; i < names.length; i++) optionValues[i] = engine.optionDefaults[i];
      if (options) {
        const entries = options instanceof Map ? options.entries() : Object.entries(options);
        for (const [key, value] of entries) {
          const index = names.indexOf(key);
          if (index < 0) throw new RangeError(`The engine has no option ${key}.`);
          optionValues[index] = Number(value);
        }
      }
      blocks[SLOT_LEVEL_OPTION] = optionValues;
      const rom = new Float64Array(Math.max(1, engine.rom.length));
      for (let i = 0; i < engine.rom.length; i++) rom[i] = engine.rom[i];
      blocks[SLOT_ENGINE_ROM] = rom;
    }

    function reserve(capacity) {
      if (archetypes !== null && archetypes.length >= capacity) return;
      data = grow(data, capacity * dataLength);
      memory = grow(memory, capacity * memoryLength);
      shared = grow(shared, capacity * sharedLength);
      input = grow(input, capacity * ENTITY_INPUT_LENGTH);
      despawn = grow(despawn, capacity);
      archetypes = archetypes === null ? new Int32Array(capacity) : grow(archetypes, capacity);
      states = grow(states, capacity);
      spawnOrders = grow(spawnOrders, capacity);
      activeEntities = grow(activeEntities, capacity);
    }

    function addEntity(archetypeId) {
      if (entityCount === archetypes.length) reserve(entityCount * 2);
      const e = entityCount++;
      archetypes[e] = archetypeId;
      states[e] = STATE_WAITING;
      return e;
    }

    function loadLevel() {
      const entities = level.entities;
      const names = new Map();
      for (let i = 0; i < entities.length; i++) if (entities[i].name != null) names.set(entities[i].name, i);
      reserve(Math.max(16, entities.length * 2));
      const bpmChanges = [];
      for (let i = 0; i < entities.length; i++) {
        const source = entities[i];
        const archetypeId = engine.archetypeId(source.archetype);
        if (archetypeId < 0) {
          throw new Error(`Entity ${i} uses archetype ${source.archetype}, which the engine does not define.`);
        }
        const archetype = archetypeList[archetypeId];
        const e = addEntity(archetypeId);
        const dataBase = e * dataLength;
        for (const [index, value] of archetype.importDefaults) data[dataBase + index] = value;
        let beat = 0.0;
        let bpm = 60.0;
        for (const value of source.data) {
          let number = value.value;
          if (value.ref != null) {
            const target = names.get(value.ref);
            number = target === undefined ? 0.0 : target;
          }
          if (value.name === '#BEAT') beat = number;
          if (value.name === '#BPM') bpm = number;
          const index = archetype.importIndex(value.name);
          if (index >= 0) data[dataBase + index] = number;
        }
        if (source.archetype === BPM_CHANGE) bpmChanges.push([beat, bpm]);
      }
      levelEntityCount = entityCount;
      stableSortBpmChanges(bpmChanges);
      if (bpmChanges.length === 0) bpmChanges.push([0.0, 60.0]);
      else if (bpmChanges[0][0] !== 0.0) bpmChanges.unshift([0.0, bpmChanges[0][1]]);
      bpmBeats = new Float64Array(bpmChanges.length);
      bpmValues = new Float64Array(bpmChanges.length);
      for (let i = 0; i < bpmChanges.length; i++) {
        bpmBeats[i] = bpmChanges[i][0];
        bpmValues[i] = bpmChanges[i][1];
      }
    }

    function distinctOrders(callback) {
      const orders = new Set();
      for (const archetype of archetypeList) if (archetype.has(callback)) orders.add(archetype.order(callback));
      return Int32Array.from([...orders].sort((x, y) => x - y));
    }

    initBlocks();
    loadLevel();
    for (let i = 0; i < CALLBACK_COUNT; i++) {
      callbackOrders[i] = distinctOrders(i);
      const roots = new Int32Array(archetypeCount);
      const orders = new Int32Array(archetypeCount);
      for (let k = 0; k < archetypeCount; k++) {
        roots[k] = archetypeList[k].root(i);
        orders[k] = archetypeList[k].order(i);
      }
      callbackRoots[i] = roots;
      callbackArchetypeOrders[i] = orders;
    }

    // Lifecycle ----------------------------------------------------------------------------------------------------

    function prepare() {
      runOrdered(CB.PREPROCESS, levelEntityCount);
      runOrdered(CB.SPAWN_ORDER, levelEntityCount);
      verifyNoteLayout();
      spawnQueue = new Int32Array(levelEntityCount);
      for (let e = 0; e < levelEntityCount; e++) spawnQueue[e] = e;
      const order = Array.from(spawnQueue);
      order.sort((x, y) => {
        const byOrder = M.compareDouble(spawnOrders[x], spawnOrders[y]);
        return byOrder !== 0 ? byOrder : x - y;
      });
      spawnQueue.set(order);
      spawnHead = 0;
    }

    function verifyNoteLayout() {
      let checkedArchetypes = null;
      let hasScored = false;
      for (let e = 0; e < levelEntityCount; e++) {
        const archetypeId = archetypes[e];
        const archetype = archetypeList[archetypeId];
        if (!archetype.hasInput) continue;
        if (!hasScored) {
          hasScored = true;
          if (dataLength <= Math.max(NOTE_TARGET_TIME, NOTE_UNADJUSTED_INPUT_INTERVAL_END) ||
            sharedLength < NOTE_HITBOX_BOUNDS + 8) {
            throw new Error(`${NOTE_LAYOUT_MISMATCH}（entityDataLength ${dataLength}、entitySharedMemoryLength ${sharedLength}）`);
          }
          checkedArchetypes = new Uint8Array(archetypeCount);
        }
        if (checkedArchetypes[archetypeId]) continue;
        checkedArchetypes[archetypeId] = 1;
        for (const [name, index] of archetype.imports) {
          if (index === NOTE_TARGET_TIME ||
            (index >= NOTE_INPUT_INTERVAL_START && index <= NOTE_UNADJUSTED_INPUT_INTERVAL_END)) {
            throw new Error(`${NOTE_LAYOUT_MISMATCH}（${archetype.name} 把 ${name} 导入到第 ${index} 项）`);
          }
        }
      }
      if (!hasScored) return;
      for (let e = 0; e < levelEntityCount; e++) {
        if (archetypeList[archetypes[e]].hasInput && hasPinnedNoteLayout(e)) return;
      }
      throw new Error(NOTE_LAYOUT_MISMATCH);
    }

    function hasPinnedNoteLayout(entity) {
      const base = entity * dataLength;
      const target = data[base + NOTE_TARGET_TIME];
      const start = data[base + NOTE_UNADJUSTED_INPUT_INTERVAL_START];
      const end = data[base + NOTE_UNADJUSTED_INPUT_INTERVAL_END];
      if (!isFinite(target) || !isFinite(start) || !isFinite(end) || target < start || target > end) return false;
      const startShift = data[base + NOTE_INPUT_INTERVAL_START] - start;
      const endShift = data[base + NOTE_INPUT_INTERVAL_END] - end;
      if (!isFinite(startShift) || !(Math.abs(startShift - endShift) <= 1e-6 * Math.max(1.0, Math.abs(end)))) return false;
      const hitbox = entity * sharedLength + NOTE_HITBOX_BOUNDS;
      let area = 0;
      for (let corner = 0; corner < 4; corner++) {
        const next = (corner + 1) % 4;
        const x = shared[hitbox + corner * 2];
        const y = shared[hitbox + corner * 2 + 1];
        if (!isFinite(x) || !isFinite(y)) return false;
        area += x * shared[hitbox + next * 2 + 1] - shared[hitbox + next * 2] * y;
      }
      return Math.abs(area) * 0.5 > 1e-9;
    }

    function capturePreparedSnapshot() {
      if (spawnQueue === null) throw new Error('Call prepare before capturePreparedSnapshot.');
      preparedData = data.slice(0, levelEntityCount * dataLength);
      preparedMemory = memory.slice(0, levelEntityCount * memoryLength);
      preparedShared = shared.slice(0, levelEntityCount * sharedLength);
      preparedSpawnQueue = spawnQueue.slice();
      preparedBlocks = new Array(BLOCK_SLOTS);
      for (let i = 0; i < BLOCK_SLOTS; i++) if (i !== SLOT_TEMPORARY) preparedBlocks[i] = blocks[i].slice();
      hasPreparedSnapshot = true;
    }

    function resetToPrepared() {
      if (!hasPreparedSnapshot) throw new Error('Call capturePreparedSnapshot after prepare before resetting.');
      data.set(preparedData);
      memory.set(preparedMemory);
      shared.set(preparedShared);
      const spawnedCount = entityCount - levelEntityCount;
      data.fill(0, preparedData.length, preparedData.length + spawnedCount * dataLength);
      memory.fill(0, preparedMemory.length, preparedMemory.length + spawnedCount * memoryLength);
      shared.fill(0, preparedShared.length, preparedShared.length + spawnedCount * sharedLength);
      spawnQueue.set(preparedSpawnQueue);
      input.fill(0, 0, entityCount * ENTITY_INPUT_LENGTH);
      despawn.fill(0, 0, entityCount);
      for (let i = 0; i < levelEntityCount; i++) states[i] = STATE_WAITING;
      for (let i = 0; i < BLOCK_SLOTS; i++) {
        if (i === SLOT_TEMPORARY) continue;
        const src = preparedBlocks[i];
        if (blocks[i].length < src.length) blocks[i] = new Float64Array(src.length);
        const dst = blocks[i];
        dst.set(src);
        if (dst.length > src.length) dst.fill(0, src.length);
      }
      runtimeUpdateBlock = blocks[SLOT_RUNTIME_UPDATE];
      levelMemoryBlock = blocks[SLOT_LEVEL_MEMORY];
      levelDataBlock = blocks[SLOT_LEVEL_DATA];
      if (temporaryUsed > 0) {
        temporaryBlock.fill(0, 0, temporaryUsed);
        temporaryUsed = 0;
      }
      touchUsed = 0;
      entityCount = levelEntityCount;
      activeCount = 0;
      spawnHead = 0;
      functionSpawns.length = 0;
      spawned.length = 0;
      time = 0.0;
    }

    function seek(seekTime, endExclusiveTime, silent, skipDespawned, drawTime) {
      if (endExclusiveTime === undefined || endExclusiveTime === null) endExclusiveTime = Infinity;
      if (!hasPreparedSnapshot) throw new Error('Call capturePreparedSnapshot after prepare before seeking.');
      resetToPrepared();
      for (let e = 0; e < levelEntityCount; e++) {
        if (!archetypeList[archetypes[e]].hasInput) continue;
        const target = data[e * dataLength + NOTE_TARGET_TIME];
        const shouldDespawn = skipDespawned ? e < skipDespawned.length && !!skipDespawned[e] : target < seekTime;
        if (shouldDespawn) {
          states[e] = STATE_DESPAWNED;
        } else if (target >= endExclusiveTime) {
          const base = e * dataLength;
          data[base + NOTE_INPUT_INTERVAL_START] = Infinity;
          data[base + NOTE_INPUT_INTERVAL_END] = Infinity;
          data[base + NOTE_UNADJUSTED_INPUT_INTERVAL_START] = Infinity;
          data[base + NOTE_UNADJUSTED_INPUT_INTERVAL_END] = Infinity;
        }
      }
      activeHost = silent || (silentHost || (silentHost = new SilentHost(host)));
      try {
        step(drawTime === undefined || drawTime === null ? seekTime + inputOffsetSeconds : drawTime, 0.0, EMPTY);
      } finally {
        activeHost = host;
      }
    }

    function step(frameTime, deltaTime, touches) {
      if (spawnQueue === null) throw new Error('Call prepare before the first step.');
      if (!touches) touches = EMPTY;
      time = frameTime;
      const update = blocks[SLOT_RUNTIME_UPDATE];
      update[0] = frameTime;
      update[1] = deltaTime;
      update[2] = frameTime;
      update[3] = touches.length;
      update[4] = 0.0;
      writeTouches(touches);

      spawned.length = 0;
      const shouldSpawnRoots = callbackRoots[CB.SHOULD_SPAWN];
      while (spawnHead < spawnQueue.length) {
        const head = spawnQueue[spawnHead];
        if (states[head] === STATE_DESPAWNED) {
          spawnHead++;
          continue;
        }
        const root = shouldSpawnRoots[archetypes[head]];
        if (root >= 0 && callbackRoot(head, root) === 0.0) break;
        spawnHead++;
        spawned.push(head);
      }
      for (let i = 0; i < functionSpawns.length; i++) spawned.push(functionSpawns[i]);
      functionSpawns.length = 0;
      for (let i = 0; i < spawned.length; i++) {
        const e = spawned[i];
        states[e] = STATE_ACTIVE;
        insertActiveEntitySorted(e);
      }

      const initRoots = callbackRoots[CB.INITIALIZE];
      for (let i = 0; i < spawned.length; i++) {
        const e = spawned[i];
        const root = initRoots[archetypes[e]];
        if (root >= 0) callbackRoot(e, root);
      }

      runOrderedActive(CB.UPDATE_SEQUENTIAL);
      if (touches.length > 0) runOrderedActive(CB.TOUCH);

      const parallelRoots = callbackRoots[CB.UPDATE_PARALLEL];
      for (let i = 0; i < activeCount; i++) {
        const e = activeEntities[i];
        const root = parallelRoots[archetypes[e]];
        if (root >= 0) callbackRoot(e, root);
      }

      const terminateRoots = callbackRoots[CB.TERMINATE];
      let kept = 0;
      for (let i = 0; i < activeCount; i++) {
        const e = activeEntities[i];
        if (despawn[e] !== 0.0) {
          const root = terminateRoots[archetypes[e]];
          if (root >= 0) callbackRoot(e, root);
          states[e] = STATE_DESPAWNED;
        } else {
          activeEntities[kept++] = e;
        }
      }
      activeCount = kept;
    }

    function insertActiveEntitySorted(e) {
      let pos = activeCount++;
      while (pos > 0 && activeEntities[pos - 1] > e) {
        activeEntities[pos] = activeEntities[pos - 1];
        pos--;
      }
      activeEntities[pos] = e;
    }

    function runOrderedActive(callback) {
      const orders = callbackOrders[callback];
      const roots = callbackRoots[callback];
      const archetypeOrders = callbackArchetypeOrders[callback];
      for (let o = 0; o < orders.length; o++) {
        const order = orders[o];
        for (let i = 0; i < activeCount; i++) {
          const e = activeEntities[i];
          const arch = archetypes[e];
          const root = roots[arch];
          if (root < 0 || archetypeOrders[arch] !== order) continue;
          callbackRoot(e, root);
        }
      }
    }

    function writeTouches(touches) {
      const length = touches.length * TOUCH_STRIDE;
      if (blocks[SLOT_RUNTIME_TOUCH_ARRAY].length < length) {
        blocks[SLOT_RUNTIME_TOUCH_ARRAY] = grow(blocks[SLOT_RUNTIME_TOUCH_ARRAY], length);
      }
      const array = blocks[SLOT_RUNTIME_TOUCH_ARRAY];
      if (touchUsed > length) array.fill(0, length, touchUsed);
      touchUsed = length;
      for (let i = 0; i < touches.length; i++) {
        const touch = touches[i];
        const o = i * TOUCH_STRIDE;
        array[o] = touch.id;
        array[o + 1] = touch.started ? 1.0 : 0.0;
        array[o + 2] = touch.ended ? 1.0 : 0.0;
        array[o + 3] = touch.time;
        array[o + 4] = touch.startTime;
        array[o + 5] = touch.x;
        array[o + 6] = touch.y;
        array[o + 7] = touch.startX;
        array[o + 8] = touch.startY;
        array[o + 9] = touch.deltaX || 0;
        array[o + 10] = touch.deltaY || 0;
        array[o + 11] = touch.velocityX || 0;
        array[o + 12] = touch.velocityY || 0;
        array[o + 13] = touch.speed || 0;
        array[o + 14] = touch.angle || 0;
      }
    }

    function runOrdered(callback, count) {
      const orders = callbackOrders[callback];
      const roots = callbackRoots[callback];
      for (let o = 0; o < orders.length; o++) {
        const order = orders[o];
        for (let e = 0; e < count; e++) {
          const archetype = archetypeList[archetypes[e]];
          if (!archetype.has(callback) || archetype.order(callback) !== order) continue;
          const result = callbackRoot(e, roots[archetypes[e]]);
          if (callback === CB.SPAWN_ORDER) spawnOrders[e] = result;
        }
      }
    }

    function callbackRoot(entity, root) {
      if (temporaryUsed > 0) {
        temporaryBlock.fill(0, 0, temporaryUsed);
        temporaryUsed = 0;
      }
      const previous = current;
      const previousDataBase = currentDataBase;
      const previousMemoryBase = currentMemoryBase;
      const previousSharedBase = currentSharedBase;
      const previousInputBase = currentInputBase;
      const previousBudget = loopBudget;
      current = entity;
      currentDataBase = entity * dataLength;
      currentMemoryBase = entity * memoryLength;
      currentSharedBase = entity * sharedLength;
      currentInputBase = entity * ENTITY_INPUT_LENGTH;
      loopBudget = LOOP_BUDGET;
      breakLevels = 0;
      try {
        return evaluate(root);
      } finally {
        current = previous;
        currentDataBase = previousDataBase;
        currentMemoryBase = previousMemoryBase;
        currentSharedBase = previousSharedBase;
        currentInputBase = previousInputBase;
        loopBudget = previousBudget;
      }
    }

    // Evaluator ------------------------------------------------------------------------------------------------------

    function spendLoopIteration() {
      if (--loopBudget < 0) throw new Error('谱面数据让引擎陷入循环，无法游玩（引用可能成环）。');
    }

    function growTemporary(i) {
      blocks[SLOT_TEMPORARY] = grow(temporaryBlock, Math.max(i + 1, temporaryBlock.length * 2));
      temporaryBlock = blocks[SLOT_TEMPORARY];
    }

    function evaluate(node) {
      switch (fastOps[node]) {
        case 1: // Value
          return values[node];
        case 2: { // GetTemp
          const i = fastA[node];
          return i < temporaryBlock.length ? temporaryBlock[i] : 0.0;
        }
        case 3: // GetEntityMemory
          return memory[currentMemoryBase + fastA[node]];
        case 4: // GetEntityData
          return data[currentDataBase + fastA[node]];
        case 5: // GetEntityShared
          return shared[currentSharedBase + fastA[node]];
        case 6: { // GetLevelMemory
          const i = fastA[node];
          return i < levelMemoryBlock.length ? levelMemoryBlock[i] : 0.0;
        }
        case 7: { // GetLevelData
          const i = fastA[node];
          return i < levelDataBlock.length ? levelDataBlock[i] : 0.0;
        }
        case 8: { // GetRuntimeUpdate
          const i = fastA[node];
          return i < runtimeUpdateBlock.length ? runtimeUpdateBlock[i] : 0.0;
        }
        case 9: { // GetGlobalBlock
          const blk = blocks[fastA[node]];
          const i = fastB[node];
          return i < blk.length ? blk[i] : 0.0;
        }
        case 10: { // SetTemp
          const i = fastA[node];
          const value = evaluate(fastB[node]);
          if (i >= temporaryBlock.length) growTemporary(i);
          temporaryBlock[i] = value;
          if (i >= temporaryUsed) temporaryUsed = i + 1;
          return value;
        }
        case 11: { // SetEntityMemory
          const value = evaluate(fastB[node]);
          memory[currentMemoryBase + fastA[node]] = value;
          return value;
        }
        case 12: { // SetEntityData
          const value = evaluate(fastB[node]);
          data[currentDataBase + fastA[node]] = value;
          return value;
        }
        case 13: { // SetEntityShared
          const value = evaluate(fastB[node]);
          shared[currentSharedBase + fastA[node]] = value;
          return value;
        }
        case 14: { // SetLevelMemory
          const i = fastA[node];
          const value = evaluate(fastB[node]);
          if (i >= levelMemoryBlock.length) {
            blocks[SLOT_LEVEL_MEMORY] = grow(levelMemoryBlock, Math.max(i + 1, levelMemoryBlock.length * 2));
            levelMemoryBlock = blocks[SLOT_LEVEL_MEMORY];
          }
          levelMemoryBlock[i] = value;
          return value;
        }
        case 15:
          return evaluate(fastA[node]) + evaluate(fastB[node]);
        case 16:
          return evaluate(fastA[node]) - evaluate(fastB[node]);
        case 17:
          return evaluate(fastA[node]) * evaluate(fastB[node]);
        case 18:
          return evaluate(fastA[node]) / evaluate(fastB[node]);
        case 19:
          return evaluate(fastA[node]) === evaluate(fastB[node]) ? 1.0 : 0.0;
        case 20:
          return evaluate(fastA[node]) !== evaluate(fastB[node]) ? 1.0 : 0.0;
        case 21:
          return evaluate(fastA[node]) > evaluate(fastB[node]) ? 1.0 : 0.0;
        case 22:
          return evaluate(fastA[node]) >= evaluate(fastB[node]) ? 1.0 : 0.0;
        case 23:
          return evaluate(fastA[node]) < evaluate(fastB[node]) ? 1.0 : 0.0;
        case 24:
          return evaluate(fastA[node]) <= evaluate(fastB[node]) ? 1.0 : 0.0;
        default:
          return evaluateGeneric(node);
      }
    }

    function evaluateGeneric(node) {
      const op = ops[node];
      if (op === OP.Value) return values[node];
      const s = argumentStarts[node];
      const n = argumentCounts[node];
      switch (op) {
        // Control flow ------------------------------------------------------------------------------------------
        case OP.Execute: {
          let result = 0.0;
          for (let i = 0; i < n; i++) {
            result = evaluate(a[s + i]);
            if (breakLevels !== 0) return 0.0;
          }
          return result;
        }
        case OP.Execute0:
          for (let i = 0; i < n; i++) {
            evaluate(a[s + i]);
            if (breakLevels !== 0) return 0.0;
          }
          return 0.0;
        case OP.If: {
          const test = evaluate(a[s]);
          if (breakLevels !== 0) return 0.0;
          return evaluate(test !== 0.0 ? a[s + 1] : a[s + 2]);
        }
        case OP.Switch:
        case OP.SwitchWithDefault: {
          const test = evaluate(a[s]);
          if (breakLevels !== 0) return 0.0;
          const end = op === OP.SwitchWithDefault ? n - 1 : n;
          for (let i = 1; i + 1 < end; i += 2) {
            const value = evaluate(a[s + i]);
            if (breakLevels !== 0) return 0.0;
            if (test === value) return evaluate(a[s + i + 1]);
          }
          return op === OP.SwitchWithDefault ? evaluate(a[s + n - 1]) : 0.0;
        }
        case OP.SwitchInteger:
        case OP.SwitchIntegerWithDefault: {
          const test = evaluate(a[s]);
          if (breakLevels !== 0) return 0.0;
          const branches = op === OP.SwitchIntegerWithDefault ? n - 2 : n - 1;
          if (test >= 0 && test < branches && toInt(test) === test) return evaluate(a[s + 1 + toInt(test)]);
          return op === OP.SwitchIntegerWithDefault ? evaluate(a[s + n - 1]) : 0.0;
        }
        case OP.While:
          for (;;) {
            spendLoopIteration();
            const test = evaluate(a[s]);
            if (breakLevels !== 0 || test === 0.0) return 0.0;
            evaluate(a[s + 1]);
            if (breakLevels !== 0) return 0.0;
          }
        case OP.DoWhile:
          for (;;) {
            spendLoopIteration();
            evaluate(a[s]);
            if (breakLevels !== 0) return 0.0;
            const test = evaluate(a[s + 1]);
            if (breakLevels !== 0 || test === 0.0) return 0.0;
          }
        case OP.And: {
          let result = 0.0;
          for (let i = 0; i < n; i++) {
            result = evaluate(a[s + i]);
            if (breakLevels !== 0) return 0.0;
            if (result === 0.0) break;
          }
          return result;
        }
        case OP.Or: {
          let result = 0.0;
          for (let i = 0; i < n; i++) {
            result = evaluate(a[s + i]);
            if (breakLevels !== 0) return 0.0;
            if (result !== 0.0) break;
          }
          return result;
        }
        case OP.JumpLoop: {
          let index = 0;
          while (index >= 0 && index < n) {
            spendLoopIteration();
            if (index === n - 1) return evaluate(a[s + index]);
            const next = evaluate(a[s + index]);
            if (breakLevels !== 0) return 0.0;
            if (!(next >= 0 && next < n && toInt(next) === next)) return 0.0;
            index = toInt(next);
          }
          return 0.0;
        }
        case OP.Block: {
          const result = evaluate(a[s]);
          if (breakLevels === 0) return result;
          if (--breakLevels > 0) return 0.0;
          return breakValue;
        }
        case OP.Break: {
          const levels = toInt(evaluate(a[s]));
          const value = evaluate(a[s + 1]);
          breakValue = value;
          breakLevels = Math.max(1, levels);
          return 0.0;
        }

        // Arithmetic ----------------------------------------------------------------------------------------------
        case OP.Add: {
          if (n === 0) return 0.0;
          let result = evaluate(a[s]);
          for (let i = 1; i < n; i++) result += evaluate(a[s + i]);
          return result;
        }
        case OP.Subtract: {
          if (n === 0) return 0.0;
          let result = evaluate(a[s]);
          for (let i = 1; i < n; i++) result -= evaluate(a[s + i]);
          return result;
        }
        case OP.Multiply: {
          if (n === 0) return 0.0;
          let result = evaluate(a[s]);
          for (let i = 1; i < n; i++) result *= evaluate(a[s + i]);
          return result;
        }
        case OP.Divide: {
          if (n === 0) return 0.0;
          let result = evaluate(a[s]);
          for (let i = 1; i < n; i++) result /= evaluate(a[s + i]);
          return result;
        }
        case OP.Mod: {
          if (n === 0) return 0.0;
          let result = evaluate(a[s]);
          for (let i = 1; i < n; i++) result = M.mod(result, evaluate(a[s + i]));
          return result;
        }
        case OP.Rem: {
          if (n === 0) return 0.0;
          let result = evaluate(a[s]);
          for (let i = 1; i < n; i++) result = result % evaluate(a[s + i]);
          return result;
        }
        case OP.Power: {
          if (n === 0) return 0.0;
          let result = evaluate(a[s]);
          for (let i = 1; i < n; i++) result = Math.pow(result, evaluate(a[s + i]));
          return result;
        }
        case OP.Negate: return -evaluate(a[s]);
        case OP.Abs: return Math.abs(evaluate(a[s]));
        case OP.Sign: return Math.sign(evaluate(a[s]));
        case OP.Floor: return Math.floor(evaluate(a[s])) + 0;
        case OP.Ceil: return Math.ceil(evaluate(a[s])) + 0;
        case OP.Trunc: return Math.trunc(evaluate(a[s])) + 0;
        case OP.Round: return M.round(evaluate(a[s]));
        case OP.Frac: return M.frac(evaluate(a[s]));
        case OP.Log: return Math.log(evaluate(a[s]));
        case OP.Sin: return Math.sin(evaluate(a[s]));
        case OP.Cos: return Math.cos(evaluate(a[s]));
        case OP.Tan: return Math.tan(evaluate(a[s]));
        case OP.Sinh: return Math.sinh(evaluate(a[s]));
        case OP.Cosh: return Math.cosh(evaluate(a[s]));
        case OP.Tanh: return Math.tanh(evaluate(a[s]));
        case OP.Arcsin: return Math.asin(evaluate(a[s]));
        case OP.Arccos: return Math.acos(evaluate(a[s]));
        case OP.Arctan: return Math.atan(evaluate(a[s]));
        case OP.Arctan2: {
          const y = evaluate(a[s]);
          return Math.atan2(y, evaluate(a[s + 1]));
        }
        case OP.Degree: return M.degrees(evaluate(a[s]));
        case OP.Radian: return M.radians(evaluate(a[s]));
        case OP.Max: {
          const x = evaluate(a[s]);
          const y = evaluate(a[s + 1]);
          return y > x ? y : x;
        }
        case OP.Min: {
          const x = evaluate(a[s]);
          const y = evaluate(a[s + 1]);
          return y < x ? y : x;
        }
        case OP.Clamp: {
          const x = evaluate(a[s]);
          const lo = evaluate(a[s + 1]);
          return M.clamp(x, lo, evaluate(a[s + 2]));
        }
        case OP.Lerp: {
          const x = evaluate(a[s]);
          const y = evaluate(a[s + 1]);
          const t = evaluate(a[s + 2]);
          return x + (y - x) * t;
        }
        case OP.LerpClamped: {
          const x = evaluate(a[s]);
          const y = evaluate(a[s + 1]);
          const t = evaluate(a[s + 2]);
          return x + (y - x) * M.clamp01(t);
        }
        case OP.Unlerp: {
          const lo = evaluate(a[s]);
          const hi = evaluate(a[s + 1]);
          const value = evaluate(a[s + 2]);
          return (value - lo) / (hi - lo);
        }
        case OP.UnlerpClamped: {
          const lo = evaluate(a[s]);
          const hi = evaluate(a[s + 1]);
          const value = evaluate(a[s + 2]);
          return M.clamp01((value - lo) / (hi - lo));
        }
        case OP.Remap:
        case OP.RemapClamped: {
          const fromMin = evaluate(a[s]);
          const fromMax = evaluate(a[s + 1]);
          const toMin = evaluate(a[s + 2]);
          const toMax = evaluate(a[s + 3]);
          const value = evaluate(a[s + 4]);
          if (op === OP.Remap) return toMin + ((toMax - toMin) * (value - fromMin)) / (fromMax - fromMin);
          return toMin + (toMax - toMin) * M.clamp01((value - fromMin) / (fromMax - fromMin));
        }

        // Comparison and logic ----------------------------------------------------------------------------------
        case OP.Equal: {
          const x = evaluate(a[s]);
          return x === evaluate(a[s + 1]) ? 1.0 : 0.0;
        }
        case OP.NotEqual: {
          const x = evaluate(a[s]);
          return x !== evaluate(a[s + 1]) ? 1.0 : 0.0;
        }
        case OP.Greater: {
          const x = evaluate(a[s]);
          return x > evaluate(a[s + 1]) ? 1.0 : 0.0;
        }
        case OP.GreaterOr: {
          const x = evaluate(a[s]);
          return x >= evaluate(a[s + 1]) ? 1.0 : 0.0;
        }
        case OP.Less: {
          const x = evaluate(a[s]);
          return x < evaluate(a[s + 1]) ? 1.0 : 0.0;
        }
        case OP.LessOr: {
          const x = evaluate(a[s]);
          return x <= evaluate(a[s + 1]) ? 1.0 : 0.0;
        }
        case OP.Not: return evaluate(a[s]) === 0.0 ? 1.0 : 0.0;

        // Memory --------------------------------------------------------------------------------------------------
        case OP.Get: {
          const block = toInt(evaluate(a[s]));
          return read(block, toInt(evaluate(a[s + 1])));
        }
        case OP.GetShifted: {
          const block = toInt(evaluate(a[s]));
          const offset = toInt(evaluate(a[s + 1]));
          const index = toInt(evaluate(a[s + 2]));
          const stride = toInt(evaluate(a[s + 3]));
          return read(block, (offset + Math.imul(index, stride)) | 0);
        }
        case OP.GetPointed: {
          const block = toInt(evaluate(a[s]));
          const index = toInt(evaluate(a[s + 1]));
          const offset = toInt(evaluate(a[s + 2]));
          return read(toInt(read(block, index)), toInt(read(block, index + 1) + offset));
        }
        case OP.Set: {
          const block = toInt(evaluate(a[s]));
          const index = toInt(evaluate(a[s + 1]));
          return write(block, index, evaluate(a[s + 2]));
        }
        case OP.SetShifted: {
          const block = toInt(evaluate(a[s]));
          const offset = toInt(evaluate(a[s + 1]));
          const index = toInt(evaluate(a[s + 2]));
          const stride = toInt(evaluate(a[s + 3]));
          return write(block, (offset + Math.imul(index, stride)) | 0, evaluate(a[s + 4]));
        }
        case OP.SetPointed: {
          const block = toInt(evaluate(a[s]));
          const index = toInt(evaluate(a[s + 1]));
          const offset = toInt(evaluate(a[s + 2]));
          const value = evaluate(a[s + 3]);
          return write(toInt(read(block, index)), toInt(read(block, index + 1) + offset), value);
        }
        case OP.SetAdd:
        case OP.SetSubtract:
        case OP.SetMultiply:
        case OP.SetDivide:
        case OP.SetMod:
        case OP.SetRem:
        case OP.SetPower: {
          const block = toInt(evaluate(a[s]));
          const index = toInt(evaluate(a[s + 1]));
          const value = evaluate(a[s + 2]);
          return write(block, index, combine(op, read(block, index), value));
        }
        case OP.SetAddShifted:
        case OP.SetSubtractShifted:
        case OP.SetMultiplyShifted:
        case OP.SetDivideShifted:
        case OP.SetModShifted:
        case OP.SetRemShifted:
        case OP.SetPowerShifted: {
          const block = toInt(evaluate(a[s]));
          const offset = toInt(evaluate(a[s + 1]));
          const index = toInt(evaluate(a[s + 2]));
          const stride = toInt(evaluate(a[s + 3]));
          const value = evaluate(a[s + 4]);
          const address = (offset + Math.imul(index, stride)) | 0;
          return write(block, address, combine(op, read(block, address), value));
        }
        case OP.SetAddPointed:
        case OP.SetSubtractPointed:
        case OP.SetMultiplyPointed:
        case OP.SetDividePointed:
        case OP.SetModPointed:
        case OP.SetRemPointed:
        case OP.SetPowerPointed: {
          const block = toInt(evaluate(a[s]));
          const index = toInt(evaluate(a[s + 1]));
          const offset = toInt(evaluate(a[s + 2]));
          const value = evaluate(a[s + 3]);
          const target = toInt(read(block, index));
          const address = toInt(read(block, index + 1) + offset);
          return write(target, address, combine(op, read(target, address), value));
        }
        case OP.IncrementPost:
        case OP.IncrementPre:
        case OP.DecrementPost:
        case OP.DecrementPre: {
          const block = toInt(evaluate(a[s]));
          const index = toInt(evaluate(a[s + 1]));
          return stepInPlace(op, block, index);
        }
        case OP.IncrementPostShifted:
        case OP.IncrementPreShifted:
        case OP.DecrementPostShifted:
        case OP.DecrementPreShifted: {
          const block = toInt(evaluate(a[s]));
          const offset = toInt(evaluate(a[s + 1]));
          const index = toInt(evaluate(a[s + 2]));
          const stride = toInt(evaluate(a[s + 3]));
          return stepInPlace(op, block, (offset + Math.imul(index, stride)) | 0);
        }
        case OP.IncrementPostPointed:
        case OP.IncrementPrePointed:
        case OP.DecrementPostPointed:
        case OP.DecrementPrePointed: {
          const block = toInt(evaluate(a[s]));
          const index = toInt(evaluate(a[s + 1]));
          const offset = toInt(evaluate(a[s + 2]));
          return stepInPlace(op, toInt(read(block, index)), toInt(read(block, index + 1) + offset));
        }
        case OP.Copy:
          return copy(s);

        // Timing and judgment -----------------------------------------------------------------------------------
        case OP.Judge: {
          const source = evaluate(a[s]);
          const target = evaluate(a[s + 1]);
          const perfectMin = evaluate(a[s + 2]);
          const perfectMax = evaluate(a[s + 3]);
          const greatMin = evaluate(a[s + 4]);
          const greatMax = evaluate(a[s + 5]);
          const goodMin = evaluate(a[s + 6]);
          const goodMax = evaluate(a[s + 7]);
          return M.judge(source - target, perfectMin, perfectMax, greatMin, greatMax, goodMin, goodMax);
        }
        case OP.JudgeSimple: {
          const source = evaluate(a[s]);
          const target = evaluate(a[s + 1]);
          const perfect = evaluate(a[s + 2]);
          const great = evaluate(a[s + 3]);
          const good = evaluate(a[s + 4]);
          return M.judge(source - target, -perfect, perfect, -great, great, -good, good);
        }
        case OP.BeatToBPM:
        case OP.BeatToStartingBeat:
        case OP.BeatToStartingTime:
        case OP.BeatToTime:
          return beatFunction(op, evaluate(a[s]));
        case OP.Random: {
          const lo = evaluate(a[s]);
          const hi = evaluate(a[s + 1]);
          return lo + (hi - lo) * random.nextDouble();
        }
        case OP.RandomInteger: {
          const lo = toInt(evaluate(a[s]));
          return random.next(lo, toInt(evaluate(a[s + 1])));
        }

        // Host functions ----------------------------------------------------------------------------------------
        case OP.HasSkinSprite: return activeHost.hasSprite(toInt(evaluate(a[s]))) ? 1.0 : 0.0;
        case OP.HasEffectClip: return activeHost.hasEffectClip(toInt(evaluate(a[s]))) ? 1.0 : 0.0;
        case OP.HasParticleEffect: return activeHost.hasParticleEffect(toInt(evaluate(a[s]))) ? 1.0 : 0.0;
        case OP.Draw: return draw(s);
        case OP.Spawn: return spawn(s, n);
        case OP.Play: {
          const clip = toInt(evaluate(a[s]));
          activeHost.playEffect(clip, NaN, evaluate(a[s + 1]));
          return 0.0;
        }
        case OP.PlayScheduled: {
          const clip = toInt(evaluate(a[s]));
          const at = evaluate(a[s + 1]);
          activeHost.playEffect(clip, at, evaluate(a[s + 2]));
          return 0.0;
        }
        case OP.PlayLooped: return Number(activeHost.playLoopedEffect(toInt(evaluate(a[s])), NaN)) | 0;
        case OP.PlayLoopedScheduled: {
          const clip = toInt(evaluate(a[s]));
          return Number(activeHost.playLoopedEffect(clip, evaluate(a[s + 1]))) | 0;
        }
        case OP.StopLooped:
          activeHost.stopLoopedEffect(toInt(evaluate(a[s])), NaN);
          return 0.0;
        case OP.StopLoopedScheduled: {
          const handle = toInt(evaluate(a[s]));
          activeHost.stopLoopedEffect(handle, evaluate(a[s + 1]));
          return 0.0;
        }
        case OP.SpawnParticleEffect: return spawnParticle(s);
        case OP.MoveParticleEffect: return moveParticle(s);
        case OP.DestroyParticleEffect:
          activeHost.destroyParticleEffect(toInt(evaluate(a[s])));
          return 0.0;
        case OP.StreamSet:
        case OP.ExportValue:
        case OP.DebugLog:
        case OP.DebugPause:
          for (let i = 0; i < n; i++) evaluate(a[s + i]);
          return 0.0;
        default:
          if (M.isEase(op)) return M.ease(op, evaluate(a[s]));
          throw new Error(`Runtime function ${M.OP_NAMES[op]} is not implemented.`);
      }
    }

    function combine(op, currentValue, value) {
      switch (op) {
        case OP.SetAdd:
        case OP.SetAddShifted:
        case OP.SetAddPointed:
          return currentValue + value;
        case OP.SetSubtract:
        case OP.SetSubtractShifted:
        case OP.SetSubtractPointed:
          return currentValue - value;
        case OP.SetMultiply:
        case OP.SetMultiplyShifted:
        case OP.SetMultiplyPointed:
          return currentValue * value;
        case OP.SetDivide:
        case OP.SetDivideShifted:
        case OP.SetDividePointed:
          return currentValue / value;
        case OP.SetMod:
        case OP.SetModShifted:
        case OP.SetModPointed:
          return M.mod(currentValue, value);
        case OP.SetRem:
        case OP.SetRemShifted:
        case OP.SetRemPointed:
          return currentValue % value;
        default:
          return Math.pow(currentValue, value);
      }
    }

    function stepInPlace(op, block, index) {
      const old = read(block, index);
      const increment = op === OP.IncrementPost || op === OP.IncrementPre || op === OP.IncrementPostShifted ||
        op === OP.IncrementPreShifted || op === OP.IncrementPostPointed || op === OP.IncrementPrePointed;
      const post = op === OP.IncrementPost || op === OP.DecrementPost || op === OP.IncrementPostShifted ||
        op === OP.DecrementPostShifted || op === OP.IncrementPostPointed || op === OP.DecrementPostPointed;
      const updated = increment ? old + 1 : old - 1;
      write(block, index, updated);
      return post ? updated : old;
    }

    function copy(s) {
      const sourceBlock = toInt(evaluate(a[s]));
      const sourceIndex = toInt(evaluate(a[s + 1]));
      const targetBlock = toInt(evaluate(a[s + 2]));
      const targetIndex = toInt(evaluate(a[s + 3]));
      const count = toInt(evaluate(a[s + 4]));
      if (count < 0) throw new Error('Copy count must be non-negative.');
      if (copyScratch.length < count) copyScratch = new Float64Array(Math.max(count, copyScratch.length * 2));
      for (let i = 0; i < count; i++) copyScratch[i] = read(sourceBlock, sourceIndex + i);
      for (let i = 0; i < count; i++) write(targetBlock, targetIndex + i, copyScratch[i]);
      return 0.0;
    }

    function beatFunction(op, beat) {
      let startBeat = bpmBeats[0];
      let bpm = bpmValues[0];
      let startTime = 0.0;
      for (let i = 1; i < bpmBeats.length; i++) {
        if (bpmBeats[i] > beat) break;
        startTime += ((bpmBeats[i] - startBeat) * 60.0) / bpm;
        startBeat = bpmBeats[i];
        bpm = bpmValues[i];
      }
      switch (op) {
        case OP.BeatToBPM: return bpm * timeScale;
        case OP.BeatToStartingBeat: return startBeat;
        case OP.BeatToStartingTime: return startTime / timeScale;
        default: return (startTime + ((beat - startBeat) * 60.0) / bpm) / timeScale;
      }
    }

    function draw(s) {
      const sprite = toInt(evaluate(a[s]));
      const x1 = evaluate(a[s + 1]);
      const y1 = evaluate(a[s + 2]);
      const x2 = evaluate(a[s + 3]);
      const y2 = evaluate(a[s + 4]);
      const x3 = evaluate(a[s + 5]);
      const y3 = evaluate(a[s + 6]);
      const x4 = evaluate(a[s + 7]);
      const y4 = evaluate(a[s + 8]);
      const z = evaluate(a[s + 9]);
      const alpha = evaluate(a[s + 10]);
      if (sprite >= 0) activeHost.draw(sprite, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha);
      return 0.0;
    }

    function spawnParticle(s) {
      const effect = toInt(evaluate(a[s]));
      const x1 = evaluate(a[s + 1]);
      const y1 = evaluate(a[s + 2]);
      const x2 = evaluate(a[s + 3]);
      const y2 = evaluate(a[s + 4]);
      const x3 = evaluate(a[s + 5]);
      const y3 = evaluate(a[s + 6]);
      const x4 = evaluate(a[s + 7]);
      const y4 = evaluate(a[s + 8]);
      const duration = evaluate(a[s + 9]);
      const loop = evaluate(a[s + 10]) !== 0.0;
      return Number(activeHost.spawnParticleEffect(effect, x1, y1, x2, y2, x3, y3, x4, y4, duration, loop)) | 0;
    }

    function moveParticle(s) {
      const handle = toInt(evaluate(a[s]));
      const x1 = evaluate(a[s + 1]);
      const y1 = evaluate(a[s + 2]);
      const x2 = evaluate(a[s + 3]);
      const y2 = evaluate(a[s + 4]);
      const x3 = evaluate(a[s + 5]);
      const y3 = evaluate(a[s + 6]);
      const x4 = evaluate(a[s + 7]);
      const y4 = evaluate(a[s + 8]);
      activeHost.moveParticleEffect(handle, x1, y1, x2, y2, x3, y3, x4, y4);
      return 0.0;
    }

    function spawn(s, n) {
      const archetype = toInt(evaluate(a[s]));
      if (archetype < 0 || archetype >= archetypeCount) throw new Error(`Spawn of unknown archetype ${archetype}.`);
      if (n - 1 > memoryLength) throw new Error('Spawn passes more values than entity memory holds.');
      for (let i = 1; i < n; i++) spawnScratch[i - 1] = evaluate(a[s + i]);
      const e = addEntity(archetype);
      const base = e * memoryLength;
      for (let i = 0; i < n - 1; i++) memory[base + i] = spawnScratch[i];
      functionSpawns.push(e);
      return 0.0;
    }

    // Memory -------------------------------------------------------------------------------------------------------

    function read(block, index) {
      if (index < 0) throw new Error(`Read of block ${block} at negative index ${index}.`);
      switch (block) {
        case 10000: return index < temporaryBlock.length ? temporaryBlock[index] : 0.0;
        case 4000: return index < memoryLength ? memory[currentMemoryBase + index] : 0.0;
        case 4001: return index < dataLength ? data[currentDataBase + index] : 0.0;
        case 4002: return index < sharedLength ? shared[currentSharedBase + index] : 0.0;
        case 2000: return index < levelMemoryBlock.length ? levelMemoryBlock[index] : 0.0;
        case 2001: return index < levelDataBlock.length ? levelDataBlock[index] : 0.0;
        case 1001: return index < runtimeUpdateBlock.length ? runtimeUpdateBlock[index] : 0.0;
        case 4003: return info(current, index);
        case 4004: return index === 0 ? despawn[current] : 0.0;
        case 4005: return index < ENTITY_INPUT_LENGTH ? input[currentInputBase + index] : 0.0;
        case 4101:
          checkEntity(Math.floor(index / dataLength), block);
          return data[index];
        case 4102:
          checkEntity(Math.floor(index / sharedLength), block);
          return shared[index];
        case 4103:
          checkEntity(Math.floor(index / 3), block);
          return info(Math.floor(index / 3), index % 3);
      }
      const slot = E.blockSlot(block);
      if (slot < 0) throw new Error(`Memory block ${block} is not supported.`);
      const blockValues = blocks[slot];
      return index < blockValues.length ? blockValues[index] : 0.0;
    }

    function write(block, index, value) {
      if (index < 0) throw new Error(`Write to block ${block} at negative index ${index}.`);
      switch (block) {
        case 10000:
          if (index >= temporaryBlock.length) growTemporary(index);
          temporaryBlock[index] = value;
          if (index >= temporaryUsed) temporaryUsed = index + 1;
          return value;
        case 4000:
          memory[currentMemoryBase + checkIndex(index, memoryLength, block)] = value;
          return value;
        case 4001:
          data[currentDataBase + checkIndex(index, dataLength, block)] = value;
          return value;
        case 4002:
          shared[currentSharedBase + checkIndex(index, sharedLength, block)] = value;
          return value;
        case 4003:
        case 4103:
          return value;
        case 4004:
          despawn[current] = checkIndex(index, 1, block) === 0 ? value : 0.0;
          return value;
        case 4005:
          input[currentInputBase + checkIndex(index, ENTITY_INPUT_LENGTH, block)] = value;
          return value;
        case 4101:
          checkEntity(Math.floor(index / dataLength), block);
          data[index] = value;
          return value;
        case 4102:
          checkEntity(Math.floor(index / sharedLength), block);
          shared[index] = value;
          return value;
      }
      const slot = E.blockSlot(block);
      if (slot < 0) throw new Error(`Memory block ${block} is not supported.`);
      let blockValues = blocks[slot];
      if (index >= blockValues.length) {
        blocks[slot] = grow(blockValues, Math.max(index + 1, blockValues.length * 2));
        blockValues = blocks[slot];
        if (block === BLOCK.LEVEL_MEMORY) levelMemoryBlock = blockValues;
        else if (block === BLOCK.LEVEL_DATA) levelDataBlock = blockValues;
        else if (block === BLOCK.RUNTIME_UPDATE) runtimeUpdateBlock = blockValues;
      }
      blockValues[index] = value;
      return value;
    }

    function info(e, index) {
      switch (index) {
        case 0: return e;
        case 1: return archetypes[e];
        case 2: return states[e];
        default: return 0.0;
      }
    }

    function checkEntity(e, block) {
      if (e >= entityCount) throw new Error(`Block ${block} names entity ${e}, past the last one.`);
    }

    function checkIndex(index, length, block) {
      if (index >= length) throw new Error(`Write past the end of block ${block} at ${index}.`);
      return index;
    }

    // Public surface -----------------------------------------------------------------------------------------------

    this.prepare = prepare;
    this.step = step;
    this.capturePreparedSnapshot = capturePreparedSnapshot;
    this.resetToPrepared = resetToPrepared;
    this.seek = seek;
    this.readGlobal = (block, index) => read(block, index);
    this.archetypeOf = e => archetypes[e];
    this.stateOf = e => states[e];
    this.entityData = (e, index) => data[e * dataLength + index];
    this.entityMemory = (e, index) => memory[e * memoryLength + index];
    this.entitySharedMemory = (e, index) => shared[e * sharedLength + index];
    this.entityInput = (e, index) => input[e * ENTITY_INPUT_LENGTH + index];
    this.beatToTime = beat => beatFunction(OP.BeatToTime, beat);
    Object.defineProperties(this, {
      engine: { value: engine, enumerable: true },
      level: { value: level, enumerable: true },
      host: { value: host, enumerable: true },
      aspectRatio: { value: aspectRatio, enumerable: true },
      timeScale: { value: timeScale, enumerable: true },
      inputOffsetSeconds: { value: inputOffsetSeconds, enumerable: true },
      entityCount: { get: () => entityCount, enumerable: true },
      levelEntityCount: { get: () => levelEntityCount, enumerable: true },
      time: { get: () => time, enumerable: true },
      currentEntity: { get: () => current, enumerable: true }
    });
  }

  // Timeline bounds (SonolusTimelineBounds) -------------------------------------------------------------------------

  const VALUE_EPSILON = 1e-9;
  const EASE_NONE = 0;
  const EASE_ZERO = 38;
  const EASE_STEP = 40;
  const stageFirstChangeFields = ['firstMaskChange', 'firstPivotChange', 'firstStyleChange', 'firstTransformChange'];
  const styleAlphaFields = ['laneAlpha', 'judgeLineAlpha', 'divisionLineAlpha', 'noteAlpha'];

  function timelineBounds(runtime) {
    let firstNote = Infinity;
    let lastNote = -Infinity;
    let firstActivity = Infinity;
    const archetypeList = runtime.engine.archetypes;
    for (let e = 0; e < runtime.levelEntityCount; e++) {
      const archetypeId = runtime.archetypeOf(e);
      const archetype = archetypeList[archetypeId];
      if (archetype.hasInput) {
        const t = runtime.entityData(e, NOTE_TARGET_TIME);
        if (!isFinite(t)) continue;
        if (t < firstNote) firstNote = t;
        if (t > lastNote) lastNote = t;
        if (t < firstActivity) firstActivity = t;
        continue;
      }
      const name = archetype.name;
      let t = NaN;
      if (name === 'AnchorNote' || (name.startsWith('Fake') && name.endsWith('Note'))) {
        const beatIndex = archetype.importIndex('#BEAT');
        if (beatIndex >= 0) {
          const beat = runtime.entityData(e, beatIndex);
          t = isFinite(beat) ? runtime.beatToTime(beat) : NaN;
        }
      } else if (name === 'CameraChange' || name === 'StageTransformChange' || name === 'StageMaskChange' ||
        name === 'StagePivotChange' || name === 'StageStyleChange') {
        t = stageOrCameraChangeTime(runtime, archetype, archetypeId, e);
      } else if (name === 'Stage') {
        t = delayedStageAppearTime(runtime, archetype, e);
      }
      if (isFinite(t) && t < firstActivity) firstActivity = t;
    }
    if (!(firstNote <= lastNote)) return { hasNotes: false, firstActivity: NaN, firstNote: NaN, lastNote: NaN };
    return { hasNotes: true, firstActivity: Math.min(firstNote, firstActivity), firstNote, lastNote };
  }

  const isIgnoredChangeField = name =>
    name === '#BEAT' || name === 'next' || name === 'ease' || name === 'stage' || name === 'editorLane';

  function stageOrCameraChangeTime(runtime, archetype, archetypeId, e) {
    const nextIndex = archetype.importIndex('next');
    const beatIndex = archetype.importIndex('#BEAT');
    const easeIndex = archetype.importIndex('ease');
    if (nextIndex < 0 || beatIndex < 0) return NaN;
    const nextEntity = toInt(M.roundEven(runtime.entityData(e, nextIndex)));
    if (nextEntity <= 0 || nextEntity >= runtime.levelEntityCount || runtime.archetypeOf(nextEntity) !== archetypeId) {
      return NaN;
    }
    let changed = false;
    for (const [name, index] of archetype.imports) {
      if (isIgnoredChangeField(name)) continue;
      if (Math.abs(runtime.entityData(e, index) - runtime.entityData(nextEntity, index)) > VALUE_EPSILON) {
        changed = true;
        break;
      }
    }
    if (!changed) return NaN;
    const startBeat = runtime.entityData(e, beatIndex);
    const endBeat = runtime.entityData(nextEntity, beatIndex);
    if (!isFinite(startBeat) || !isFinite(endBeat)) return NaN;
    const startTime = runtime.beatToTime(startBeat);
    const endTime = runtime.beatToTime(endBeat);
    const ease = easeIndex >= 0 ? toInt(M.roundEven(runtime.entityData(e, easeIndex))) : EASE_NONE;
    if (ease === EASE_NONE || ease === EASE_ZERO) return endTime;
    if (ease === EASE_STEP) return 0.5 * (startTime + endTime);
    return startTime;
  }

  function delayedStageAppearTime(runtime, stageArchetype, stageEntity) {
    const fromStartIndex = stageArchetype.importIndex('fromStart');
    if (fromStartIndex < 0 || Math.abs(runtime.entityData(stageEntity, fromStartIndex)) > VALUE_EPSILON) return NaN;
    const styleRefIndex = stageArchetype.importIndex('firstStyleChange');
    if (styleRefIndex >= 0) {
      const styleEntity = toInt(M.roundEven(runtime.entityData(stageEntity, styleRefIndex)));
      if (styleEntity > 0 && styleEntity < runtime.levelEntityCount && isCompletelyHiddenStyle(runtime, styleEntity)) {
        return NaN;
      }
    }
    let earliestBeat = Infinity;
    for (const field of stageFirstChangeFields) {
      const refIndex = stageArchetype.importIndex(field);
      if (refIndex < 0) continue;
      const target = toInt(M.roundEven(runtime.entityData(stageEntity, refIndex)));
      if (target <= 0 || target >= runtime.levelEntityCount) continue;
      const targetArchetype = runtime.engine.archetypes[runtime.archetypeOf(target)];
      const beatIndex = targetArchetype.importIndex('#BEAT');
      if (beatIndex < 0) continue;
      const beat = runtime.entityData(target, beatIndex);
      if (isFinite(beat) && beat < earliestBeat) earliestBeat = beat;
    }
    return earliestBeat === Infinity ? NaN : runtime.beatToTime(earliestBeat);
  }

  function isCompletelyHiddenStyle(runtime, styleEntity) {
    const archetype = runtime.engine.archetypes[runtime.archetypeOf(styleEntity)];
    for (const field of styleAlphaFields) {
      const index = archetype.importIndex(field);
      if (index >= 0 && runtime.entityData(styleEntity, index) > VALUE_EPSILON) return false;
    }
    return true;
  }

  /** A touch object with every field the runtime reads, zeroed. */
  const createTouch = () => ({
    id: 0, started: false, ended: false, time: 0, startTime: 0, x: 0, y: 0, startX: 0, startY: 0, deltaX: 0,
    deltaY: 0, velocityX: 0, velocityY: 0, speed: 0, angle: 0
  });

  return {
    SonolusPlayRuntime, Runtime: SonolusPlayRuntime, NullHost, SilentHost, timelineBounds, createTouch, BLOCK,
    TOUCH_STRIDE, ENTITY_INPUT_LENGTH, STATE_WAITING, STATE_ACTIVE, STATE_DESPAWNED, NOTE_TARGET_TIME, NOTE_HITBOX_BOUNDS,
    NOTE_INPUT_INTERVAL_START, NOTE_INPUT_INTERVAL_END, NOTE_UNADJUSTED_INPUT_INTERVAL_START,
    NOTE_UNADJUSTED_INPUT_INTERVAL_END, STAGE_TOP_FIELD: 15, STAGE_BOTTOM_FIELD: 16
  };
})();
if (typeof module !== 'undefined') module.exports = AtlasSonolusRuntime;
