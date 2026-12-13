// A compiled Sonolus engine's play mode (the Next SEKAI engine): node graph, archetypes, skin/effect/particle names,
// option defaults and ROM. Ported from opensekai-atlas OpenSekai.Core/NextSekai SonolusEngine.cs and
// SonolusGraphCheck.cs. Built once and shared by every run.
//
// API (global AtlasSonolusEngine):
//   await load(fetchBytes?)            fetchBytes(name) -> Promise<ArrayBuffer|Uint8Array> for 'EnginePlay.bytes',
//                                      'EngineConfiguration.bytes', 'EngineRom.bytes'; defaults to fetch() from
//                                      'assets/next-sekai/'. The result is cached per fetchBytes function.
//   await loadBytes(play, configuration, rom)   raw file bytes (gzip or plain JSON; rom is little-endian float32)
//   fromJson(playObject, configurationObject, romBytes) -> engine   (synchronous; objects already parsed)
//   await gunzip(bytes) -> Uint8Array  (DecompressionStream; returns the input when it is not gzip)
//   await readJson(bytesOrText) -> object   (gunzips when needed; tolerates Python's NaN / Infinity tokens)
//   parseJson(text) -> object
//   isGzip(bytes), toBytes(arrayBufferOrView) -> Uint8Array
//   CALLBACKS: ['preprocess', 'spawnOrder', 'shouldSpawn', 'initialize', 'updateSequential', 'touch',
//               'updateParallel', 'terminate'];  CALLBACK: { PREPROCESS: 0, ... TERMINATE: 7 }
//   BLOCK: { RUNTIME_ENVIRONMENT: 1000, ..., TEMPORARY_MEMORY: 10000 };  blockSlot(block) -> 0..17 or -1
//   FAST: fast node kinds (internal to the runtime)
// Engine object: ops (Uint16Array of AtlasSonolusMath.OP), values (Float64Array), argumentStarts, argumentCounts,
//   args (Int32Array), fastOps (Uint8Array), fastA, fastB (Int32Array), archetypes (Archetype[]), entityDataLength,
//   entityMemoryLength, entitySharedMemoryLength, spriteNames, effectClipNames, particleEffectNames (string[] by id),
//   optionNames (string[]), optionDefaults (number[]), rom (Float32Array), archetypeId(name) -> id or -1.
// Archetype: name, hasInput, imports (Map name -> data index, level order), importDefaults ([index, value][]),
//   root(cb) -> node or -1, order(cb), has(cb), importIndex(name) -> index or -1.
const AtlasSonolusEngine = (() => {
  const M = typeof AtlasSonolusMath !== 'undefined' ? AtlasSonolusMath : require('./math.js');
  const OP = M.OP;

  const CALLBACKS = Object.freeze([
    'preprocess', 'spawnOrder', 'shouldSpawn', 'initialize', 'updateSequential', 'touch', 'updateParallel', 'terminate'
  ]);
  const CALLBACK = Object.freeze({
    PREPROCESS: 0, SPAWN_ORDER: 1, SHOULD_SPAWN: 2, INITIALIZE: 3, UPDATE_SEQUENTIAL: 4, TOUCH: 5, UPDATE_PARALLEL: 6,
    TERMINATE: 7
  });
  const CALLBACK_COUNT = 8;

  const BLOCK = Object.freeze({
    RUNTIME_ENVIRONMENT: 1000, RUNTIME_UPDATE: 1001, RUNTIME_TOUCH_ARRAY: 1002, RUNTIME_SKIN_TRANSFORM: 1003,
    RUNTIME_PARTICLE_TRANSFORM: 1004, RUNTIME_BACKGROUND: 1005, RUNTIME_UI: 1006, RUNTIME_UI_CONFIGURATION: 1007,
    LEVEL_MEMORY: 2000, LEVEL_DATA: 2001, LEVEL_OPTION: 2002, LEVEL_BUCKET: 2003, LEVEL_SCORE: 2004, LEVEL_LIFE: 2005,
    ENGINE_ROM: 3000, ENTITY_MEMORY: 4000, ENTITY_DATA: 4001, ENTITY_SHARED_MEMORY: 4002, ENTITY_INFO: 4003,
    ENTITY_DESPAWN: 4004, ENTITY_INPUT: 4005, ENTITY_DATA_ARRAY: 4101, ENTITY_SHARED_MEMORY_ARRAY: 4102,
    ENTITY_INFO_ARRAY: 4103, ARCHETYPE_LIFE: 5000, ARCHETYPE_SCORE: 5001, TEMPORARY_MEMORY: 10000
  });

  function blockSlot(block) {
    switch (block) {
      case 1000: return 0;
      case 1001: return 1;
      case 1002: return 2;
      case 1003: return 3;
      case 1004: return 4;
      case 1005: return 5;
      case 1006: return 6;
      case 1007: return 7;
      case 2000: return 8;
      case 2001: return 9;
      case 2002: return 10;
      case 2003: return 11;
      case 2004: return 12;
      case 2005: return 13;
      case 3000: return 14;
      case 5000: return 15;
      case 5001: return 16;
      case 10000: return 17;
      default: return -1;
    }
  }

  const FAST = Object.freeze({
    Generic: 0, Value: 1, GetTemp: 2, GetEntityMemory: 3, GetEntityData: 4, GetEntityShared: 5, GetLevelMemory: 6,
    GetLevelData: 7, GetRuntimeUpdate: 8, GetGlobalBlock: 9, SetTemp: 10, SetEntityMemory: 11, SetEntityData: 12,
    SetEntityShared: 13, SetLevelMemory: 14, Add2: 15, Sub2: 16, Mul2: 17, Div2: 18, Equal2: 19, NotEqual2: 20,
    Greater2: 21, GreaterOr2: 22, Less2: 23, LessOr2: 24
  });

  // Bytes and JSON ----------------------------------------------------------------------------------------------

  function toBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new TypeError('Expected an ArrayBuffer or a typed array.');
  }

  const isGzip = bytes => bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

  async function gunzip(data) {
    const bytes = toBytes(data);
    if (!isGzip(bytes)) return bytes;
    if (typeof DecompressionStream === 'undefined') throw new Error('DecompressionStream is not available.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // Python's json writes NaN, Infinity and -Infinity, which Newtonsoft reads and JSON.parse does not.
  const NON_FINITE = /([:,[]\s*)(-?Infinity|NaN)(?=\s*[,\]}])/g;
  const NON_FINITE_VALUES = { NaN: NaN, Infinity: Infinity, '-Infinity': -Infinity };
  const MARK = '__sonolus_non_finite__:';

  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch (error) {
      if (!/Infinity|NaN/.test(text)) throw error;
      const marked = text.replace(NON_FINITE, (_, lead, token) => lead + '"' + MARK + token + '"');
      return JSON.parse(marked, (_, value) =>
        typeof value === 'string' && value.startsWith(MARK) ? NON_FINITE_VALUES[value.slice(MARK.length)] : value
      );
    }
  }

  async function readJson(data) {
    if (typeof data === 'string') return parseJson(data);
    if (data && typeof data === 'object' && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return data;
    const bytes = await gunzip(data);
    return parseJson(new TextDecoder('utf-8').decode(bytes));
  }

  // Archetypes and engine ---------------------------------------------------------------------------------------

  class Archetype {
    constructor(source) {
      this.name = String(source.name);
      this.hasInput = source.hasInput === true;
      this.imports = new Map();
      this.importDefaults = [];
      this._roots = new Int32Array(CALLBACK_COUNT).fill(-1);
      this._orders = new Int32Array(CALLBACK_COUNT);
      if (Array.isArray(source.imports)) {
        for (const token of source.imports) {
          const index = M.toInt(Number(token.index));
          this.imports.set(String(token.name), index);
          if (token.def !== undefined && token.def !== null) this.importDefaults.push([index, Number(token.def)]);
        }
      }
      for (let i = 0; i < CALLBACK_COUNT; i++) {
        const callback = source[CALLBACKS[i]];
        if (!callback || typeof callback !== 'object' || Array.isArray(callback)) continue;
        this._roots[i] = M.toInt(Number(callback.index));
        this._orders[i] = callback.order == null ? 0 : M.toInt(Number(callback.order));
      }
    }

    root(callback) {
      return this._roots[callback];
    }

    order(callback) {
      return this._orders[callback];
    }

    has(callback) {
      return this._roots[callback] >= 0;
    }

    importIndex(name) {
      const index = this.imports.get(name);
      return index === undefined ? -1 : index;
    }
  }

  function readNames(items) {
    const names = [];
    if (!Array.isArray(items)) return names;
    for (const item of items) {
      const id = M.toInt(Number(item.id));
      while (names.length <= id) names.push(null);
      names[id] = item.name == null ? null : String(item.name);
    }
    return names;
  }

  function readRom(rom) {
    if (rom == null) return new Float32Array(0);
    const bytes = toBytes(rom);
    if (bytes.length % 4 !== 0) throw new Error('The ROM length is not a multiple of four bytes.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const values = new Float32Array(bytes.length / 4);
    for (let i = 0; i < values.length; i++) values[i] = view.getFloat32(i * 4, true);
    return values;
  }

  function readGraph(nodes) {
    if (!Array.isArray(nodes) || nodes.length === 0) throw new Error('The play data has no nodes.');
    const count = nodes.length;
    const ops = new Uint16Array(count);
    const values = new Float64Array(count);
    const starts = new Int32Array(count);
    const counts = new Int32Array(count);
    let total = 0;
    for (let i = 0; i < count; i++) if (nodes[i].func !== undefined && Array.isArray(nodes[i].args)) total += nodes[i].args.length;
    const args = new Int32Array(total);
    let used = 0;
    for (let node = 0; node < count; node++) {
      const source = nodes[node];
      let op = OP.Value;
      if (source.func !== undefined) {
        const found = OP[source.func];
        if (found === undefined || found === OP.Value) throw new Error(`Node ${node} calls unknown function ${source.func}.`);
        op = found;
      }
      ops[node] = op;
      values[node] = typeof source.value === 'number' ? source.value : source.value == null ? 0 : Number(source.value);
      starts[node] = used;
      if (op !== OP.Value && Array.isArray(source.args)) {
        for (const argument of source.args) {
          if (argument >= node) throw new Error(`Node ${node} refers forward.`);
          args[used++] = argument;
        }
      }
      counts[node] = used - starts[node];
    }
    return { ops, values, starts, counts, args: used === total ? args : args.slice(0, used) };
  }

  class SonolusEngine {
    constructor(play, configuration, rom) {
      const graph = readGraph(play.nodes);
      this.ops = graph.ops;
      this.values = graph.values;
      this.argumentStarts = graph.starts;
      this.argumentCounts = graph.counts;
      this.args = graph.args;
      this.entityDataLength = M.toInt(Number(play.entityDataLength));
      this.entityMemoryLength = M.toInt(Number(play.entityMemoryLength));
      this.entitySharedMemoryLength = M.toInt(Number(play.entitySharedMemoryLength));
      this._archetypeIds = new Map();
      this.archetypes = [];
      for (const token of play.archetypes || []) {
        const archetype = new Archetype(token);
        this._archetypeIds.set(archetype.name, this.archetypes.length);
        this.archetypes.push(archetype);
      }
      this.spriteNames = readNames(play.skin && play.skin.sprites);
      this.effectClipNames = readNames(play.effect && play.effect.clips);
      this.particleEffectNames = readNames(play.particle && play.particle.effects);
      this.optionNames = [];
      this.optionDefaults = [];
      if (configuration && Array.isArray(configuration.options)) {
        for (const option of configuration.options) {
          this.optionNames.push(option.name == null ? null : String(option.name));
          this.optionDefaults.push(option.def == null ? 0.0 : Number(option.def));
        }
      }
      this.rom = rom instanceof Float32Array ? rom : readRom(rom);
      verify(this);
      this._buildFastNodes();
    }

    archetypeId(name) {
      const id = this._archetypeIds.get(name);
      return id === undefined ? -1 : id;
    }

    _constInt(node) {
      if (this.ops[node] !== OP.Value) return null;
      const raw = this.values[node];
      return raw >= M.INT_MIN && raw <= M.INT_MAX ? M.toInt(raw) : null;
    }

    _buildFastNodes() {
      const length = this.ops.length;
      const fastOps = (this.fastOps = new Uint8Array(length));
      const fastA = (this.fastA = new Int32Array(length));
      const fastB = (this.fastB = new Int32Array(length));
      const binary = {
        [OP.Add]: FAST.Add2, [OP.Subtract]: FAST.Sub2, [OP.Multiply]: FAST.Mul2, [OP.Divide]: FAST.Div2,
        [OP.Equal]: FAST.Equal2, [OP.NotEqual]: FAST.NotEqual2, [OP.Greater]: FAST.Greater2,
        [OP.GreaterOr]: FAST.GreaterOr2, [OP.Less]: FAST.Less2, [OP.LessOr]: FAST.LessOr2
      };
      const args = this.args;
      for (let node = 0; node < length; node++) {
        const op = this.ops[node];
        if (op === OP.Value) {
          fastOps[node] = FAST.Value;
          continue;
        }
        const s = this.argumentStarts[node];
        const n = this.argumentCounts[node];
        if (op === OP.Get) {
          if (n !== 2) continue;
          const block = this._constInt(args[s]);
          const index = this._constInt(args[s + 1]);
          if (block === null || index === null || index < 0) continue;
          fastA[node] = index;
          fastOps[node] = this._classifyGet(block, index, node, fastA, fastB);
        } else if (op === OP.Set) {
          if (n !== 3) continue;
          const block = this._constInt(args[s]);
          const index = this._constInt(args[s + 1]);
          if (block === null || index === null || index < 0) continue;
          fastA[node] = index;
          fastB[node] = args[s + 2];
          fastOps[node] = this._classifySet(block, index);
        } else if (binary[op] !== undefined && n === 2) {
          fastOps[node] = binary[op];
          fastA[node] = args[s];
          fastB[node] = args[s + 1];
        }
      }
    }

    _classifyGet(block, index, node, fastA, fastB) {
      switch (block) {
        case BLOCK.TEMPORARY_MEMORY: return FAST.GetTemp;
        case BLOCK.ENTITY_MEMORY: return index < this.entityMemoryLength ? FAST.GetEntityMemory : FAST.Generic;
        case BLOCK.ENTITY_DATA: return index < this.entityDataLength ? FAST.GetEntityData : FAST.Generic;
        case BLOCK.ENTITY_SHARED_MEMORY: return index < this.entitySharedMemoryLength ? FAST.GetEntityShared : FAST.Generic;
        case BLOCK.LEVEL_MEMORY: return FAST.GetLevelMemory;
        case BLOCK.LEVEL_DATA: return FAST.GetLevelData;
        case BLOCK.RUNTIME_UPDATE: return FAST.GetRuntimeUpdate;
        default: {
          const slot = blockSlot(block);
          if (slot < 0) return FAST.Generic;
          fastA[node] = slot;
          fastB[node] = index;
          return FAST.GetGlobalBlock;
        }
      }
    }

    _classifySet(block, index) {
      switch (block) {
        case BLOCK.TEMPORARY_MEMORY: return FAST.SetTemp;
        case BLOCK.ENTITY_MEMORY: return index < this.entityMemoryLength ? FAST.SetEntityMemory : FAST.Generic;
        case BLOCK.ENTITY_DATA: return index < this.entityDataLength ? FAST.SetEntityData : FAST.Generic;
        case BLOCK.ENTITY_SHARED_MEMORY: return index < this.entitySharedMemoryLength ? FAST.SetEntityShared : FAST.Generic;
        case BLOCK.LEVEL_MEMORY: return FAST.SetLevelMemory;
        default: return FAST.Generic;
      }
    }
  }

  // Graph check (SonolusGraphCheck) ------------------------------------------------------------------------------

  function isSupported(op) {
    switch (op) {
      case OP.AddLifeScheduled:
      case OP.DrawCurvedB:
      case OP.DrawCurvedBT:
      case OP.DrawCurvedL:
      case OP.DrawCurvedLR:
      case OP.DrawCurvedR:
      case OP.DrawCurvedT:
      case OP.Paint:
      case OP.Print:
      case OP.StreamGetNextKey:
      case OP.StreamGetPreviousKey:
      case OP.StreamGetValue:
      case OP.StreamHas:
      case OP.TimeToScaledTime:
      case OP.TimeToStartingScaledTime:
      case OP.TimeToStartingTime:
      case OP.TimeToTimeScale:
        return false;
      default:
        return op < OP.StackEnter || op > OP.StackSetPointer;
    }
  }

  function isControlFlow(op) {
    switch (op) {
      case OP.Execute:
      case OP.Execute0:
      case OP.If:
      case OP.Switch:
      case OP.SwitchWithDefault:
      case OP.SwitchInteger:
      case OP.SwitchIntegerWithDefault:
      case OP.While:
      case OP.DoWhile:
      case OP.And:
      case OP.Or:
      case OP.JumpLoop:
      case OP.Block:
        return true;
      default:
        return false;
    }
  }

  function verify(engine) {
    const ops = engine.ops;
    const unsupported = new Set();
    const escaping = new Int32Array(ops.length);
    const MAX = M.INT_MAX;
    for (let node = 0; node < ops.length; node++) {
      const op = ops[node];
      if (op === OP.Value) continue;
      if (!isSupported(op)) unsupported.add(M.OP_NAMES[op]);
      const start = engine.argumentStarts[node];
      const count = engine.argumentCounts[node];
      if (op === OP.Break) {
        const first = engine.args[start];
        const levels = ops[first] === OP.Value ? Math.max(1, M.toInt(engine.values[first])) : MAX;
        if (levels === MAX || escaping[engine.args[start + 1]] !== 0) {
          throw new Error(`Break at node ${node} has a computed level or value.`);
        }
        escaping[node] = levels;
        continue;
      }
      let inner = 0;
      for (let i = 0; i < count; i++) inner = Math.max(inner, escaping[engine.args[start + i]]);
      if (inner === 0) continue;
      if (!isControlFlow(op)) throw new Error(`A Break unwinds through ${M.OP_NAMES[op]} at node ${node}.`);
      escaping[node] = op === OP.Block ? inner - 1 : inner;
    }
    if (unsupported.size > 0) {
      throw new Error('The engine uses runtime functions this player does not implement: ' +
        [...unsupported].sort().join(', '));
    }
    for (const archetype of engine.archetypes) {
      for (let i = 0; i < CALLBACK_COUNT; i++) {
        const root = archetype.root(i);
        if (root >= ops.length) throw new Error(`${archetype.name} has a callback past the last node.`);
        if (root >= 0 && escaping[root] !== 0) throw new Error(`A Break escapes ${archetype.name}.${CALLBACKS[i]}.`);
      }
    }
  }

  // Loading ------------------------------------------------------------------------------------------------------

  function fromJson(play, configuration, rom) {
    if (!play) throw new TypeError('play data is required');
    return new SonolusEngine(play, configuration || null, rom);
  }

  async function loadBytes(play, configuration, rom) {
    const [playJson, configurationJson] = await Promise.all([
      readJson(play),
      configuration == null ? Promise.resolve(null) : readJson(configuration)
    ]);
    return fromJson(playJson, configurationJson, rom == null ? null : toBytes(rom));
  }

  const defaultFetch = async name => {
    const response = await fetch('assets/next-sekai/' + name);
    if (!response.ok) throw new Error(`Could not load ${name} (${response.status}).`);
    return response.arrayBuffer();
  };
  const cache = new Map();

  function load(fetchBytes) {
    const key = fetchBytes || defaultFetch;
    let pending = cache.get(key);
    if (!pending) {
      pending = Promise.all([
        key('EnginePlay.bytes'), key('EngineConfiguration.bytes'), key('EngineRom.bytes')
      ]).then(([play, configuration, rom]) => loadBytes(play, configuration, rom));
      pending.catch(() => cache.delete(key));
      cache.set(key, pending);
    }
    return pending;
  }

  return {
    load, loadBytes, fromJson, gunzip, readJson, parseJson, isGzip, toBytes, SonolusEngine, Archetype, CALLBACKS,
    CALLBACK, CALLBACK_COUNT, BLOCK, FAST, blockSlot, isSupported, isControlFlow
  };
})();
if (typeof module !== 'undefined') module.exports = AtlasSonolusEngine;
