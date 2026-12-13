// Checks the JavaScript Next SEKAI port (src/atlas/next-sekai) against the game's golden baselines, as
// opensekai-atlas Assets/Tests/Core/NextSekaiStageGoldenTests.cs and NextSekaiAutoplayTests.cs do:
//   1. every fixture level: level data and entity fields after prepare, then on sampled frames the level memory,
//      every stage's shared memory and every draw call, within 2e-6 (plus the scripted-touch baselines and their
//      final note inputs);
//   2. autoplay: every scored note of every fixture level despawns with a Perfect judgment;
//   3. a quad-batch sanity run on a few frames, and timing.
// Baselines are read from the game repository: OPENSEKAI_ATLAS_ROOT (default ../opensekai-atlas).
// Usage: node tools/next-sekai-golden.mjs [level ...] [--no-golden] [--no-autoplay]
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const moduleDir = path.join(root, 'src', 'atlas', 'next-sekai');
const Engine = require(path.join(moduleDir, 'engine.js'));
const Level = require(path.join(moduleDir, 'level.js'));
const Runtime = require(path.join(moduleDir, 'runtime.js'));
const Autoplay = require(path.join(moduleDir, 'autoplay.js'));
const QuadBatch = require(path.join(moduleDir, 'quad-batch.js'));
const SkinMap = require(path.join(moduleDir, 'skin-map.js'));

const LEVELS = [
  'arc-test', 'color-demo', 'elevation-demo', 'note-elevation-test', 'mask-notes-test', 'test', 'easing-demo',
  'lane-color-demo'
];
const TOUCH_LEVELS = ['arc-test', 'color-demo', 'note-elevation-test'];
const TOLERANCE = 2e-6;
const MAX_REPORTED = 25;
const FPS = 60;

const args = process.argv.slice(2);
const runGolden = !args.includes('--no-golden');
const runAutoplay = !args.includes('--no-autoplay');
const selected = args.filter(a => !a.startsWith('--'));
const levels = selected.length > 0 ? selected : LEVELS;

const atlasRoot = path.resolve(root, process.env.OPENSEKAI_ATLAS_ROOT || '../opensekai-atlas');
const fixtureDir = path.join(atlasRoot, 'Tools', 'fixtures', 'next-sekai-stage');
const assetDir = path.join(root, 'assets', 'next-sekai');

let failed = false;
const fail = message => {
  failed = true;
  console.log('  FAIL ' + message);
};

// Engine ------------------------------------------------------------------------------------------------------------
const playBytes = readFileSync(path.join(assetDir, 'EnginePlay.bytes'));
let started = performance.now();
const engine = await Engine.loadBytes(
  playBytes,
  readFileSync(path.join(assetDir, 'EngineConfiguration.bytes')),
  readFileSync(path.join(assetDir, 'EngineRom.bytes'))
);
console.log(`engine: ${engine.ops.length} nodes, ${engine.archetypes.length} archetypes, ` +
  `${engine.spriteNames.length} sprites, loaded in ${(performance.now() - started).toFixed(0)} ms`);
if (engine.archetypes.length !== 89 || engine.archetypeId('Stage') < 0 || engine.entityDataLength !== 37) {
  fail(`EngineLoadsEveryArchetype: ${engine.archetypes.length} archetypes, entityDataLength ${engine.entityDataLength}`);
}
const engineSha1 = createHash('sha1').update(gunzipSync(playBytes)).digest('hex');

const loadLevel = async name => Level.load(readFileSync(path.join(assetDir, 'levels', name, 'level-data.json.gz')));
const readGz = file => Engine.parseJson(gunzipSync(readFileSync(file)).toString('utf8'));

// Golden -----------------------------------------------------------------------------------------------------------
class Report {
  constructor(level) {
    this.level = level;
    this.mismatches = [];
    this.total = 0;
    this.compared = 0;
    this.maxError = 0;
    this.maxWhere = '';
  }
  get full() {
    return this.mismatches.length >= MAX_REPORTED;
  }
  close(what, actual, expected) {
    this.compared++;
    if (Number.isNaN(expected) ? Number.isNaN(actual) : Math.abs(actual - expected) <= TOLERANCE + Math.abs(expected) * 1e-12) {
      if (Number.isFinite(expected)) {
        const error = Math.abs(actual - expected);
        if (error > this.maxError) {
          this.maxError = error;
          this.maxWhere = what;
        }
      }
      return;
    }
    if (!Number.isNaN(expected) && !Number.isFinite(expected) && actual === expected) return;
    this.add(`${what}: ${actual}, expected ${expected}`);
  }
  equal(what, actual, expected) {
    if (actual !== expected) this.add(`${what}: ${actual}, expected ${expected}`);
  }
  add(message) {
    this.total++;
    if (this.mismatches.length < MAX_REPORTED) this.mismatches.push(message);
  }
}

class RecordingHost extends Runtime.NullHost {
  constructor() {
    super();
    this.draws = [];
  }
  draw(spriteId, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha) {
    this.draws.push([spriteId, x1, y1, x2, y2, x3, y3, x4, y4, z, alpha]);
  }
}

class TouchScript {
  constructor(script) {
    this.touches = (script || []).map(t => ({ id: t.id, path: t.path }));
    this.last = new Map();
    this.ended = new Set();
  }
  frame(time, deltaTime) {
    const frame = [];
    for (const { id, path: p } of this.touches) {
      const start = p[0][0];
      const end = p[p.length - 1][0];
      if (start > time || this.ended.has(id)) continue;
      const [x, y] = position(p, time);
      const isStarted = !this.last.has(id);
      const isEnded = time >= end;
      const [lastX, lastY] = isStarted ? [x, y] : this.last.get(id);
      const dx = x - lastX;
      const dy = y - lastY;
      const vx = deltaTime > 0 ? dx / deltaTime : 0.0;
      const vy = deltaTime > 0 ? dy / deltaTime : 0.0;
      const [startX, startY] = position(p, start);
      frame.push({
        id, started: isStarted, ended: isEnded, time: Math.min(time, end), startTime: start, x, y, startX, startY,
        deltaX: dx, deltaY: dy, velocityX: vx, velocityY: vy, speed: Math.sqrt(vx * vx + vy * vy),
        angle: Math.atan2(vy, vx)
      });
      this.last.set(id, [x, y]);
      if (isEnded) this.ended.add(id);
    }
    return frame;
  }
}

function position(p, time) {
  if (time <= p[0][0]) return [p[0][1], p[0][2]];
  for (let i = 1; i < p.length; i++) {
    if (time > p[i][0]) continue;
    const t0 = p[i - 1][0];
    const t1 = p[i][0];
    const u = t1 === t0 ? 0.0 : (time - t0) / (t1 - t0);
    return [p[i - 1][1] + (p[i][1] - p[i - 1][1]) * u, p[i - 1][2] + (p[i][2] - p[i - 1][2]) * u];
  }
  const last = p[p.length - 1];
  return [last[1], last[2]];
}

let layout = null;

function compareGlobals(runtime, expected, where, report) {
  const globals = layout.globals;
  for (const [key, fields] of Object.entries(expected)) {
    const info = globals[key];
    for (const [field, value] of Object.entries(fields)) {
      report.close(`${where} ${key}.${field}`, runtime.readGlobal(info.block, info.offset + info.fields[field]), value);
    }
  }
}

function compareFields(runtime, entity, archetype, storage, expected, where, report) {
  const offsets = layout.archetypes[archetype] && layout.archetypes[archetype][storage];
  for (const [field, value] of Object.entries(expected)) {
    const offset = offsets[field];
    const actual = storage === 'data' ? runtime.entityData(entity, offset) : runtime.entitySharedMemory(entity, offset);
    report.close(`${where} ${field}`, actual, value);
  }
}

async function compare(levelName, baselineFile) {
  const baseline = readGz(path.join(fixtureDir, levelName, baselineFile));
  const report = new Report(levelName);
  report.equal('engineSha1', engineSha1, baseline.engineSha1);
  const level = await loadLevel(levelName);
  const host = new RecordingHost();
  const runtime = new Runtime.SonolusPlayRuntime(engine, level, host, baseline.aspectRatio);
  runtime.prepare();

  compareGlobals(runtime, baseline.levelData, 'levelData', report);
  for (const entity of baseline.entities) {
    const index = entity.index;
    report.equal(`entity ${index} archetype`, engine.archetypes[runtime.archetypeOf(index)].name, entity.archetype);
    compareFields(runtime, index, entity.archetype, 'data', entity.data, `entity ${index} data`, report);
    compareFields(runtime, index, entity.archetype, 'shared', entity.shared, `entity ${index} shared`, report);
  }

  const deltaTime = 1 / baseline.fps;
  const frames = baseline.frames;
  const lastFrame = frames[frames.length - 1].frame;
  const script = new TouchScript(baseline.touches);
  let next = 0;
  let framesCompared = 0;
  let drawsCompared = 0;
  let stepTime = 0;
  for (let n = 0; n <= lastFrame && !report.full; n++) {
    host.draws.length = 0;
    const time = n * deltaTime;
    const touches = script.frame(time, deltaTime);
    const t0 = performance.now();
    runtime.step(time, deltaTime, touches);
    stepTime += performance.now() - t0;
    const frame = frames[next];
    if (frame.frame !== n) continue;
    next++;
    framesCompared++;
    const where = `frame ${n}`;
    compareGlobals(runtime, frame.levelMemory, where + ' levelMemory', report);
    for (const stage of frame.stages) {
      report.equal(`${where} stage ${stage.index} state`, runtime.stateOf(stage.index), stage.state);
      compareFields(runtime, stage.index, 'Stage', 'shared', stage.shared, `${where} stage ${stage.index}`, report);
    }
    if (Array.isArray(frame.draws)) {
      const actual = host.draws;
      const expected = frame.draws;
      report.equal(`${where} draw count`, actual.length, expected.length);
      const count = Math.min(actual.length, expected.length);
      for (let i = 0; i < count && !report.full; i++) {
        const draw = actual[i];
        const row = expected[i];
        report.equal(`${where} draw ${i} sprite`, engine.spriteNames[draw[0]], row[0]);
        for (let k = 1; k < row.length; k++) report.close(`${where} draw ${i} [${k}]`, draw[k], row[k]);
      }
      drawsCompared += count;
    }
  }
  if (Array.isArray(baseline.inputs)) {
    for (const entity of baseline.inputs) {
      const where = `entity ${entity.index} (${engine.archetypes[runtime.archetypeOf(entity.index)].name})`;
      report.equal(`${where} state`, runtime.stateOf(entity.index), entity.state);
      entity.input.forEach((value, k) => report.close(`${where} input[${k}]`, runtime.entityInput(entity.index, k), value));
    }
  }
  const steps = lastFrame + 1;
  const label = `${levelName}${baselineFile === 'baseline.json.gz' ? '' : ' (touches)'}`;
  const summary = `${label}: ${framesCompared} frames, ${drawsCompared} draws, ${report.compared} values, ` +
    `max error ${report.maxError.toExponential(2)}, ${(stepTime / steps).toFixed(3)} ms/step over ${steps} steps`;
  if (report.total === 0) {
    console.log('  ok   ' + summary);
  } else {
    fail(`${summary}\n       ${report.total} mismatches (first ${report.mismatches.length}):\n       ` +
      report.mismatches.join('\n       '));
  }
  return { framesCompared, maxError: report.maxError, msPerStep: stepTime / steps };
}

// Autoplay -----------------------------------------------------------------------------------------------------------
async function autoplayPerfect(levelName) {
  const level = await loadLevel(levelName);
  const runtime = new Runtime.SonolusPlayRuntime(engine, level, new Runtime.NullHost(), 16.0 / 9.0);
  runtime.prepare();
  const autoplay = new Autoplay.SonolusAutoplay(runtime);
  const scored = [];
  let end = 0;
  for (let e = 0; e < runtime.levelEntityCount; e++) {
    if (!engine.archetypes[runtime.archetypeOf(e)].hasInput) continue;
    scored.push(e);
    end = Math.max(end, runtime.entityData(e, Runtime.NOTE_TARGET_TIME));
  }
  if (scored.length === 0) {
    fail(`${levelName}: no scored notes`);
    return;
  }
  const deltaTime = 1 / FPS;
  const t0 = performance.now();
  let steps = 0;
  for (let n = 0; n * deltaTime < end + 3 && scored.some(e => runtime.stateOf(e) !== Runtime.STATE_DESPAWNED); n++) {
    const time = n * deltaTime;
    runtime.step(time, deltaTime, autoplay.touches(time, deltaTime));
    steps++;
  }
  const elapsed = performance.now() - t0;
  const failures = [];
  for (const e of scored) {
    const judgment = runtime.entityInput(e, 0);
    if (runtime.stateOf(e) === Runtime.STATE_DESPAWNED && judgment === 1) continue;
    failures.push(`${engine.archetypes[runtime.archetypeOf(e)].name} #${e} at ` +
      `${runtime.entityData(e, Runtime.NOTE_TARGET_TIME).toFixed(3)}: state ${runtime.stateOf(e)}, judgment ${judgment}, ` +
      `accuracy ${runtime.entityInput(e, 1).toFixed(4)}`);
  }
  const summary = `${levelName}: ${scored.length - failures.length}/${scored.length} Perfect, ` +
    `${autoplay.contactCount} contacts, ${steps} steps, ${(elapsed / steps).toFixed(3)} ms/step`;
  if (failures.length === 0) console.log('  ok   ' + summary);
  else fail(`${summary}\n       ` + failures.slice(0, 25).join('\n       '));
}

// Quad batch ----------------------------------------------------------------------------------------------------------
async function quadBatchSanity(levelName, sampleTimes) {
  const level = await loadLevel(levelName);
  const batch = new QuadBatch.SonolusQuadBatch(engine.spriteNames, { defaultStage: !level.hasStages });
  const host = QuadBatch.asHost(batch);
  const runtime = new Runtime.SonolusPlayRuntime(engine, level, host, 16 / 9);
  runtime.prepare();
  const autoplay = new Autoplay.SonolusAutoplay(runtime);
  const deltaTime = 1 / FPS;
  const lastFrame = Math.round(Math.max(...sampleTimes) * FPS);
  const samples = new Set(sampleTimes.map(t => Math.round(t * FPS)));
  let batchTime = 0;
  const kindNames = Object.keys(SkinMap.KIND);
  const layerNames = Object.keys(SkinMap.LAYER);
  for (let n = 0; n <= lastFrame; n++) {
    const time = n * deltaTime;
    batch.clear();
    batch.setStageDepths(runtime);
    runtime.step(time, deltaTime, autoplay.touches(time, deltaTime));
    const t0 = performance.now();
    batch.sort();
    const positions = new Float32Array(batch.count * 8);
    const uvq = new Float32Array(batch.count * 16);
    const colors = new Uint8Array(batch.count * 16);
    batch.writeVertices(positions, uvq, colors);
    batchTime += performance.now() - t0;
    if (!samples.has(n)) continue;
    const kinds = {};
    const layers = {};
    let bad = 0;
    for (let i = 0; i < batch.count; i++) {
      const q = batch.order[i];
      kinds[kindNames[batch.kinds[q]]] = (kinds[kindNames[batch.kinds[q]]] || 0) + 1;
      layers[layerNames[batch.layers[q]]] = (layers[layerNames[batch.layers[q]]] || 0) + 1;
      for (let k = 0; k < 8; k++) if (!Number.isFinite(batch.corners[q * 8 + k])) bad++;
      for (let k = 0; k < 4; k++) if (!Number.isFinite(batch.textureRects[q * 4 + k])) bad++;
      if (i > 0 && batch.depths[batch.order[i - 1]] > batch.depths[q]) bad++;
    }
    for (let i = 0; i < uvq.length; i++) if (!Number.isFinite(uvq[i])) bad++;
    const fmt = o => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', ');
    const line = `${levelName} t=${time.toFixed(2)}s: ${batch.count} quads (kinds: ${fmt(kinds)}; layers: ${fmt(layers)}), ` +
      `stage depths ${batch.stageTop.toFixed(4)}..${batch.stageBottom.toFixed(4)}`;
    if (bad > 0 || batch.count === 0) fail(`${line}; ${bad} non-finite or unsorted values`);
    else console.log('  ok   ' + line);
  }
  console.log(`       quad batch sort + vertex write: ${(batchTime / (lastFrame + 1)).toFixed(3)} ms/frame`);
}

// Skin map and quad batch unit checks (NextSekaiSkinTests.cs) ---------------------------------------------------------
function skinChecks() {
  const Layout = require(path.join(root, 'src', 'atlas', 'next-sekai-layout.js'));
  const { KIND, LAYER } = SkinMap;
  const G = SkinMap.geometry;
  const P = Layout.piece;
  const styleFor = SkinMap.styleFor;
  let checks = 0;
  const problems = [];
  const check = (condition, what) => {
    checks++;
    if (!condition) problems.push(what);
  };
  const near = (actual, expected, tolerance, what) =>
    check(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, expected ${expected}`);
  const sameOrder = (batch, expected, what) => {
    const order = Array.from(batch.order.subarray(0, batch.count));
    check(order.join() === expected.join(), `${what}: order ${order.join()}, expected ${expected.join()}`);
  };
  const texel = Math.fround(1 / Layout.WIDTH);
  const batchOf = (names, options) => new QuadBatch.SonolusQuadBatch(names, options);
  const drawBody = (batch, x0, x1, end, z) => {
    const cut = Math.min(end, (x1 - x0) / 2);
    batch.draw(0, x0, 0, x0, 1, x0 + cut, 1, x0 + cut, 0, z, 1);
    batch.draw(1, x0 + cut, 0, x0 + cut, 1, x1 - cut, 1, x1 - cut, 0, z, 1);
    batch.draw(2, x1 - cut, 0, x1 - cut, 1, x1, 1, x1, 0, z, 1);
  };

  // EverySpriteTheEngineNeedsIsDrawn
  const missing = [];
  for (const name of engine.spriteNames) {
    const style = styleFor(name);
    if (style.kind === KIND.Hidden) continue;
    if (style.isDrawn) {
      const region = Layout.regions[style.region];
      check(region && style.x0 >= 0 && style.x1 <= region.width && style.y0 >= 0 && style.y1 <= region.height &&
        style.x1 >= 0 && style.y1 >= 0 && style.a > 0, `sprite ${name} rectangle inside its region`);
      continue;
    }
    if (name.includes('Preview') || name.startsWith('#') || name.endsWith(' Basic') || name === 'Sekai Stage') continue;
    missing.push(name);
  }
  check(missing.length === 0, `sprites not drawn: ${missing.join(', ')}`);

  // StyledNotesKeepTheirShapeAndRecolourInAllEightColours / NoteSpritesUseTheirKindsCell
  const red = styleFor('Sekai Normal Note Left Red');
  check(red.region === P.TapNote && red.kind === KIND.BodyLeft && red.recolor && red.r > 0.9, 'red note style');
  const neutral = styleFor('Sekai Slide Note Left Neutral');
  check(neutral.region === P.HoldNote && neutral.recolor && neutral.r === 0.5 && neutral.b === 0.5, 'neutral note style');
  check(styleFor('Sekai Flick Note Middle Black').r === Math.fround(0.16), 'black note style');
  check(!styleFor('Sekai Normal Note Left').recolor, 'plain note is not recoloured');
  check(styleFor('Sekai Normal Trace Note Right Green').slim, 'trace is slim');
  check(styleFor('Sekai Flick Arrow Up 3 Yellow').region === Layout.arrowIndex(3, false, false), 'yellow arrow region');
  check(styleFor('Sekai Critical Slide Diamond Black').region === P.CriticalNode, 'black critical diamond');
  check(!styleFor('Sekai Diamond Green').recolor, 'legacy diamond untinted');
  check(styleFor('Sekai Normal Active Slide Connection Active Black').y0 <
    styleFor('Sekai Normal Active Slide Connection Normal Black').y0, 'held band above the normal band');
  check(styleFor('Sekai Guide Black').a === 1 && styleFor('Sekai Guide Black').r === 0, 'black guide');
  for (const [name, piece] of [
    ['Sekai Normal Note Left', 'TapNote'], ['Sekai Critical Note Middle', 'CriticalNote'], ['Sekai Flick Note Right', 'FlickNote'],
    ['Sekai Down Flick Note Left', 'FlickNote'], ['Sekai Slide Note Left', 'HoldNote'], ['Sekai Critical Slide Note Left', 'CriticalNote'],
    ['Sekai Normal Trace Note Left', 'TraceNote'], ['Sekai Critical Trace Note Left', 'CriticalTraceNote'],
    ['Sekai Trace Flick Note Left', 'FlickTraceNote'], ['Sekai Damage Note Middle', 'DamageNote']
  ]) check(styleFor(name).region === P[piece], `${name} uses ${piece}`);
  const downArrow = styleFor('Sekai Critical Flick Arrow Down Left 3');
  check(downArrow.region === Layout.arrowIndex(3, true, true) && downArrow.v0 > downArrow.v1, 'down arrow turned over');

  // SpritesBelongToTheLayerTheirNameSays
  for (const [name, layer] of [
    ['Sekai Normal Note Left', 'Note'], ['Sekai Critical Flick Note Middle', 'Note'], ['Sekai Normal Slide Note Right', 'Note'],
    ['Sekai Critical Trace Diamond', 'Note'], ['Sekai Flick Arrow Up Left 6', 'Note'],
    ['Sekai Normal Active Slide Connection Active', 'Ribbon'], ['Sekai Critical Active Slide Connection Normal', 'Ribbon'],
    ['Sekai Guide Yellow', 'Ribbon'], ['Sekai Lane Background', 'Stage'], ['Sekai Lane Divider', 'Stage'],
    ['Sekai Stage Border', 'Stage'], ['Sekai Judgment Center Green', 'Stage'], ['#SIMULTANEOUS_CONNECTION_NEUTRAL', 'Ribbon'],
    ['#JUDGMENT_LINE', 'Stage'], ['#STAGE_COVER', 'Cover'], ['Sekai Normal Note Left Red', 'Note']
  ]) check(SkinMap.layerOf(name) === LAYER[layer], `${name} is on the ${layer} layer`);

  // ResliceKeepsTheSkinsEndWidth / ResliceSplitsANarrowBodyInHalf
  const reslice = (lanes, slim) => {
    const end = Math.min(slim ? G.UPSTREAM_SLIM_END_LANES : G.UPSTREAM_END_LANES, lanes / 2);
    const slices = new Float64Array(24);
    const endShare = G.reslice([0, 0, 0, 1, end, 1, end, 0], [lanes - end, 0, lanes - end, 1, lanes, 1, lanes, 0], slim, slices);
    return { left: slices[6] - slices[0], middle: slices[14] - slices[8], right: slices[22] - slices[16], endShare };
  };
  for (const lanes of [1, 2, 6, 12]) {
    for (const slim of [false, true]) {
      const r = reslice(lanes, slim);
      near(r.left, G.BODY_END_LANES, 1e-9, `reslice ${lanes} left`);
      near(r.right, G.BODY_END_LANES, 1e-9, `reslice ${lanes} right`);
      if (!slim) near(r.middle, lanes - 2 * G.BODY_END_LANES, 1e-9, `reslice ${lanes} middle`);
    }
  }
  const narrow = reslice(0.5, false);
  near(narrow.left, 0.25, 1e-9, 'narrow left');
  near(narrow.middle, 0, 1e-9, 'narrow middle');
  near(narrow.endShare, 0.25 / G.BODY_END_LANES, 1e-9, 'narrow end share');

  // BatchCutsAWholeBodyIntoTheSkinsSlices / BatchLaysNoteBodiesFlatAndEverythingElseInPerspective
  const bodyNames = ['Sekai Normal Note Left', 'Sekai Normal Note Middle', 'Sekai Normal Note Right', 'Sekai Guide Green'];
  let batch = batchOf(bodyNames);
  drawBody(batch, 0, 3, 0.25, 1);
  batch.draw(3, 0, 0, 0, 1, 1, 1, 1, 0, 2, 1);
  batch.sort();
  check(batch.count === 4, 'body cut into three slices');
  const glow = SkinMap.BODY_GLOW / SkinMap.LANE_PIXELS;
  near(batch.corners[0], -glow, 1e-4, 'body left glow');
  near(batch.corners[6], G.BODY_END_LANES, 1e-4, 'body left end');
  near(batch.corners[14], 3 - G.BODY_END_LANES, 1e-4, 'body middle end');
  near(batch.corners[22], 3 + glow, 1e-4, 'body right glow');
  const unit = 1 / (SkinMap.BODY_BOTTOM - SkinMap.BODY_TOP);
  near(batch.corners[1], -(187 - SkinMap.BODY_BOTTOM) * unit, 1e-4, 'body bottom');
  near(batch.corners[3], 1 + (SkinMap.BODY_TOP - 1) * unit, 1e-4, 'body top');
  const tapCell = Layout.regions[P.TapNote];
  near(batch.textureRects[0], (tapCell.x + SkinMap.BODY_LEFT - SkinMap.BODY_GLOW) * texel, 1e-6, 'body left texture');
  near(batch.textureRects[4], (tapCell.x + SkinMap.BODY_LEFT + SkinMap.BODY_END) * texel, 1e-6, 'body middle texture');
  near(batch.textureRects[10], (tapCell.x + SkinMap.BODY_RIGHT + SkinMap.BODY_GLOW) * texel, 1e-6, 'body right texture');
  check(batch.flat[0] && batch.flat[1] && batch.flat[2] && !batch.flat[3], 'bodies flat, the rest in perspective');

  // BatchDrawsStraySlicesAndSortsByDepthKeepingCallOrder
  batch = batchOf(bodyNames);
  batch.draw(3, 0, 0, 0, 1, 1, 1, 1, 0, 5, 1);
  batch.draw(0, 0, 0, 0, 1, 0.25, 1, 0.25, 0, 2, 1);
  batch.draw(3, 0, 0, 0, 1, 1, 1, 1, 0, 5, 0.5);
  drawBody(batch, 0, 2, 0.25, 2);
  batch.draw(2, 0, 0, 0, 1, 0.25, 1, 0.25, 0, 1, 1);
  batch.draw(3, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0);
  batch.sort();
  check(batch.count === 7, 'stray slices count');
  sameOrder(batch, [6, 1, 3, 4, 5, 0, 2], 'stray slices');
  near(batch.colors[11], Math.round(255 * 0.5), 1, 'half alpha');

  // BatchDrawsHoldRibbonsUnderTheNotesOfTheSameDepth
  batch = batchOf(['#JUDGMENT_LINE', 'Sekai Normal Slide Diamond', 'Sekai Normal Active Slide Connection Normal',
    'Sekai Guide Green', 'Sekai Flick Arrow Up 2']);
  for (const [sprite, z] of [[0, 16], [1, 16], [2, 16], [4, 16], [3, 16], [2, 20], [1, 12]]) {
    batch.draw(sprite, 0, 0, 0, 1, 1, 1, 1, 0, z, 1);
  }
  batch.sort();
  sameOrder(batch, [6, 0, 2, 4, 1, 3, 5], 'ribbons under notes');

  // BatchFoldsAHeldRibbonIntoTheNormalPieceUnderIt
  batch = batchOf(['Sekai Critical Active Slide Connection Normal', 'Sekai Critical Active Slide Connection Active',
    'Sekai Normal Active Slide Connection Active']);
  const line = Layout.regions[P.HoldLine];
  const rowV = row => Math.fround(1 - Math.fround((line.y + row) / Layout.HEIGHT));
  batch.draw(0, 0, 0, 0, 1, 1, 1, 1, 0, 16, 0.8);
  batch.draw(1, 0, 0, 0, 1, 1, 1, 1, 0, 16, 0.6);
  check(batch.count === 1, 'held ribbon folded');
  near(batch.textureRects[1], rowV(12.5 - 0.6 / 0.92), 1e-5, 'folded ribbon row');
  near(batch.colors[3], Math.round(255 * 0.92), 1, 'folded ribbon alpha');
  batch.draw(0, 0, 0, 0, 1, 1, 1, 1, 0, 16, 0.5);
  batch.draw(1, 0, 0, 0, 1, 1, 1, 1, 0, 16, 1);
  check(batch.count === 2 && batch.colors[7] === 255, 'held layer covers all');
  near(batch.textureRects[5], rowV(11.5), 1e-6, 'held band last row');
  batch.draw(0, 0, 0, 0, 1, 1, 1, 1, 0, 16, 1);
  batch.draw(1, 0, 0, 0, 2, 1, 2, 1, 0, 16, 1);
  batch.draw(0, 0, 0, 0, 1, 1, 1, 1, 0, 16, 1);
  batch.draw(2, 0, 0, 0, 1, 1, 1, 1, 0, 16, 1);
  batch.draw(0, 0, 0, 0, 1, 1, 1, 1, 0, 16, 1);
  batch.draw(1, 0, 0, 0, 1, 1, 1, 1, 0, 20, 1);
  check(batch.count === 8, 'unmatched held pieces drawn as called');
  near(batch.textureRects[9], rowV(15), 1e-6, 'critical band own rows');

  // BatchLeavesTheOrderAlone...
  batch = batchOf(['#JUDGMENT_LINE', 'Sekai Normal Slide Diamond', 'Sekai Normal Active Slide Connection Normal']);
  for (const [sprite, z] of [[0, 1], [2, 1], [2, 2], [1, 2], [2, 3], [2, 3], [0, 4], [1, 4]]) {
    batch.draw(sprite, 0, 0, 0, 1, 1, 1, 1, 0, z, 1);
  }
  batch.sort();
  sameOrder(batch, [0, 1, 2, 3, 4, 5, 6, 7], 'order left alone');

  // BatchDrawsTheStageUnderTheNotesAndRibbonsOfTheSameDepth
  batch = batchOf(['Sekai Normal Slide Diamond', 'Sekai Normal Active Slide Connection Normal',
    '#SIMULTANEOUS_CONNECTION_NEUTRAL', 'Sekai Lane Background', 'Sekai Lane Divider', 'Sekai Judgment Center Purple',
    '#STAGE_COVER']);
  for (let sprite = 0; sprite < 7; sprite++) batch.draw(sprite, 0, 0, 0, 1, 1, 1, 1, 0, 16, 1);
  batch.sort();
  const runs = [];
  for (let i = 0; i < batch.count; i++) {
    const layer = batch.layers[batch.order[i]];
    if (runs[runs.length - 1] !== layer) runs.push(layer);
  }
  check(runs.join() === [LAYER.Stage, LAYER.Cover, LAYER.Ribbon, LAYER.Note].join(), `stage runs ${runs.join()}`);

  // OnlyTheDefaultStagesPurpleJudgementLineIsTheLiveViewsOwn
  const judgeNames = [];
  for (const piece of ['Background', 'Center', 'Edge', 'Single Line']) {
    judgeNames.push(`Sekai Judgment ${piece} Purple`, `Sekai Judgment ${piece} Red`);
  }
  const levelStages = batchOf(judgeNames);
  const defaultStage = batchOf(judgeNames, { defaultStage: true });
  for (let i = 0; i < judgeNames.length; i += 2) {
    const plain = styleFor(SkinMap.onDefaultStage(judgeNames[i]));
    check(levelStages.styleOf(i).g < defaultStage.styleOf(i).g, `${judgeNames[i]}: a level's purple is purple`);
    check(defaultStage.styleOf(i).r === plain.r && defaultStage.styleOf(i).a === plain.a, `${judgeNames[i]} untinted`);
    check(defaultStage.styleOf(i + 1).g === levelStages.styleOf(i + 1).g, `${judgeNames[i + 1]} unchanged`);
  }

  // BatchLaysStagePiecesOutAlongTheirDepth
  batch = batchOf(['Sekai Lane Background']);
  batch.setStageDepths(0.0, 3.0);
  batch.draw(0, -1, 0, -1, 3, 1, 3, 1, 0, 0, 1);
  batch.sort();
  check(batch.count === QuadBatch.STAGE_STRIPS, 'stage strips');
  const floor = Layout.regions[P.StageFloor];
  for (let k = 0; k < batch.count; k++) {
    const y = (3.0 * k) / QuadBatch.STAGE_STRIPS;
    near(batch.corners[k * 8 + 1], y, 1e-5, `strip ${k} y`);
    const row = Math.max(0.5, Math.min(Layout.STAGE_ROWS - 0.5, ((3.0 - y) / Layout.STAGE_DEPTH) * Layout.STAGE_ROWS));
    near(batch.textureRects[k * 4 + 1], Math.fround(1 - Math.fround(floor.y + row) / Layout.HEIGHT), 1e-6, `strip ${k} row`);
  }

  // BatchKeepsTheJudgementLinesEndsAtTheirShape
  const SLAB = Layout.BAR_SLAB, MARGIN = Layout.BAR_MARGIN, CAP = Layout.BAR_CAP;
  batch = batchOf(['Sekai Judgment Background', 'Sekai Judgment Gradient Neutral']);
  batch.draw(0, 0, 0, 0, SLAB * 0.01, 10, SLAB * 0.01, 10, 0, 0, 1);
  batch.draw(1, 0, 0, 0, 1, 10, 1, 10, 0, 0, 1);
  batch.sort();
  check(batch.count === 3 && batch.hasSprite(1), 'judgement line in three slices, gradient hidden');
  near(batch.corners[0], -MARGIN * 0.01, 1e-4, 'bar left margin');
  near(batch.corners[6], (CAP - MARGIN) * 0.01, 1e-4, 'bar cap');
  near(batch.corners[22], 10 + MARGIN * 0.01, 1e-4, 'bar right margin');
  near(batch.corners[1], -MARGIN * 0.01, 1e-4, 'bar bottom margin');
  const bar = Layout.regions[P.JudgeBar];
  near(batch.textureRects[2], (bar.x + CAP) * texel, 1e-6, 'bar cap texture');
  near(batch.textureRects[6], (bar.x + CAP + Layout.BAR_MIDDLE) * texel, 1e-6, 'bar middle texture');
  batch.clear();
  batch.draw(0, 0, 0, 0, SLAB * 0.01, 0.5, SLAB * 0.01, 0.5, 0, 0, 1);
  batch.sort();
  check(batch.count === 2, 'short bar has two ends');
  near(batch.corners[6], 0.25, 1e-4, 'short bar middle');
  near(batch.textureRects[2], (bar.x + MARGIN + 25) * texel, 1e-6, 'short bar texture');

  // RibbonsKeepTheirRailsInsideTheirLanesAtThePlayersOpacity
  batch = batchOf(['Sekai Normal Active Slide Connection Normal'], { ribbonOpacity: 0.5 });
  batch.draw(0, 0, 0, 0, 1, 3, 1, 3, 0, 0, 1);
  batch.sort();
  near(batch.corners[6], 3, 1e-6, 'ribbon width');
  near(batch.textureRects[0], (line.x + 33.5) * texel, 1e-6, 'ribbon left rail');
  near(batch.textureRects[2], (line.x + 272.5) * texel, 1e-6, 'ribbon right rail');
  near(batch.colors[3], 128, 1, 'ribbon opacity');

  // SlotEffectsCanBeHiddenWithoutFallback
  const slotNames = ['Sekai Slot Glow Normal', 'Sekai Normal Slide Slot Glow', 'Sekai Critical Slide Slot Glow Cyan',
    'Sekai Slot Normal', 'Sekai Slot Critical Slide', 'Sekai Normal Note Left'];
  const hidden = batchOf(slotNames, { hideSlotEffects: true });
  const shown = batchOf(slotNames);
  for (let i = 0; i < 5; i++) {
    check(hidden.hasSprite(i), `${slotNames[i]} reported present`);
    hidden.draw(i, 0, 0, 0, 1, 1, 1, 1, 0, 16, 0.8);
    shown.draw(i, 0, 0, 0, 1, 1, 1, 1, 0, 16, 0.8);
  }
  hidden.sort();
  shown.sort();
  check(hidden.count === 0 && shown.count === 5, 'slot effects hidden / shown');

  // ALevelWith(out)AStageEntityHasStages
  check(!new Level.SonolusLevel(0, [Level.entity('Initialization', null, []), Level.entity('StageStyleChange', null, [])]).hasStages,
    'stage events alone make no stage');

  if (problems.length === 0) console.log(`  ok   ${checks} skin map / quad batch checks`);
  else fail(`${problems.length} of ${checks} skin map / quad batch checks:\n       ` + problems.join('\n       '));
}

async function batchedLevelChecks() {
  // TestLevelFramesStayInsideTheAtlas and StageCoverOptionDrawsCoverAndKeepsAutoplayFullScore (autoplay all Perfect).
  const level = (await loadLevel('test')).playableBy(engine);
  for (const withCover of [false, true]) {
    const options = withCover
      ? { '#STAGE_COVER_VERTICAL': 0.5, 'Stage Cover Mode': 1.0, '#STAGE_COVER_ALPHA': 0.6, 'Stage Cover Note Speed Compensation': 0.0 }
      : undefined;
    const batch = new QuadBatch.SonolusQuadBatch(engine.spriteNames);
    const runtime = new Runtime.SonolusPlayRuntime(engine, level, QuadBatch.asHost(batch), 16 / 9, options);
    runtime.prepare();
    const autoplay = new Autoplay.SonolusAutoplay(runtime);
    const bounds = Runtime.timelineBounds(runtime);
    const step = withCover ? 1 / 60 : 1 / 30;
    const endTime = withCover ? bounds.lastNote + 1 : 20;
    let quads = 0;
    let outside = 0;
    let sawCover = false;
    let misordered = 0;
    for (let time = -1; time < endTime; time += step) {
      batch.clear();
      batch.setStageDepths(runtime);
      runtime.step(time, step, autoplay.touches(time, step));
      batch.sort();
      quads = Math.max(quads, batch.count);
      for (let i = 0; i < batch.count * 4; i++) if (!(batch.textureRects[i] >= 0 && batch.textureRects[i] <= 1)) outside++;
      let lastStage = -1, firstCover = Infinity, lastCover = -1, firstNote = Infinity;
      for (let i = 0; i < batch.count; i++) {
        const layer = batch.layers[batch.order[i]];
        if (layer === SkinMap.LAYER.Stage) lastStage = i;
        else if (layer === SkinMap.LAYER.Cover) {
          sawCover = true;
          if (firstCover === Infinity) firstCover = i;
          lastCover = i;
        } else if (layer === SkinMap.LAYER.Note && firstNote === Infinity) firstNote = i;
      }
      if (firstCover !== Infinity && (firstCover <= lastStage || (firstNote !== Infinity && firstNote <= lastCover))) misordered++;
    }
    let notPerfect = 0;
    let scored = 0;
    for (let e = 0; e < runtime.levelEntityCount; e++) {
      if (!engine.archetypes[runtime.archetypeOf(e)].hasInput) continue;
      scored++;
      if (runtime.stateOf(e) !== Runtime.STATE_DESPAWNED || runtime.entityInput(e, 0) !== 1) notPerfect++;
    }
    const label = withCover ? 'test with stage cover' : 'test frames inside the atlas';
    const summary = `${label}: max ${quads} quads, ${outside} texture coordinates outside 0..1` +
      (withCover ? `, cover ${sawCover ? 'drawn' : 'missing'}, ${misordered} misordered frames, ` +
        `${scored - notPerfect}/${scored} Perfect` : '');
    if (quads <= 100 || outside > 0 || (withCover && (!sawCover || misordered > 0 || notPerfect > 0))) fail(summary);
    else console.log('  ok   ' + summary);
  }
}

// Run -----------------------------------------------------------------------------------------------------------------
if (runGolden) {
  console.log(`\ngolden baselines (${fixtureDir}):`);
  if (!existsSync(fixtureDir)) {
    console.log(`  SKIP the game repository was not found at ${atlasRoot}; set OPENSEKAI_ATLAS_ROOT to check the baselines.`);
  } else {
    layout = readGz(path.join(fixtureDir, 'engine-layout.json.gz'));
    for (const name of levels) await compare(name, 'baseline.json.gz');
    for (const name of levels.filter(l => TOUCH_LEVELS.includes(l))) await compare(name, 'baseline-touches.json.gz');
  }
}

if (runAutoplay) {
  console.log('\nautoplay (every scored note Perfect):');
  for (const name of levels) await autoplayPerfect(name);
}

console.log('\nskin map and quad batch (NextSekaiSkinTests):');
skinChecks();
await batchedLevelChecks();

console.log('\nquad batch:');
await quadBatchSanity(levels.includes('lane-color-demo') ? 'lane-color-demo' : levels[0], [4, 12]);
await quadBatchSanity(levels.includes('test') ? 'test' : levels[0], [6]);

console.log(failed ? '\nFAILED' : '\nall checks passed');
process.exit(failed ? 1 : 0);
