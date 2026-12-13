// Autoplay for the Next SEKAI play mode: after prepare() every scored note has its judgment time and hitbox in
// memory; this plans touches that land on those hitboxes at those times and feeds them through the same input path
// as a player, so the engine judges them itself (every scored note Perfect). Ported from opensekai-atlas
// OpenSekai.Core/NextSekai SonolusAutoplay.cs (see its remarks for the plan: slides are one finger, spare fingers
// come down and lift off the stage along the lane axis, flicks swipe along the hitbox's up).
//
// API (global AtlasSonolusAutoplay):
//   new SonolusAutoplay(runtime)       runtime after prepare() and before its first step
//   autoplay.touches(time, deltaTime) -> touch[]   this frame's touches (reused objects; valid until the next call);
//                                      call once per step with the time passed to runtime.step; time must not go back
//   autoplay.seek(engineTime, endExclusiveEngineTime = Infinity)
//   autoplay.contactCount
//   NOTE_TARGET_TIME (26), NOTE_HITBOX_BOUNDS (19)
const AtlasSonolusAutoplay = (() => {
  const M = typeof AtlasSonolusMath !== 'undefined' ? AtlasSonolusMath : require('./math.js');
  const R = typeof AtlasSonolusRuntime !== 'undefined' ? AtlasSonolusRuntime : require('./runtime.js');

  const NOTE_TARGET_TIME = 26;
  const NOTE_HITBOX_BOUNDS = 19;
  const FLICK_SPEED = 1000.0;
  const FLICK_STEP = 1e-4;
  const MAXIMUM_TOUCHES = 32;
  const FLICK_TILT = Math.PI / 4;
  const APPROACH_SECONDS = 0.05;
  const NOTE_REACH_SECONDS = 0.25;
  const BAND_MARGIN = 0.25;
  const MIRROR_OPTION = '#MIRROR';
  const OFF_STAGE_OFFSETS = [3, -3, 6, -6, 12, -12, 50];

  const PRESS = 1;
  const RELEASE = 2;
  const FLICK = 4;
  const FOLLOW = 8;

  const waypoint = (time, x, y, angle) => ({ time, x, y, angle });
  const NO_PARK = waypoint(NaN, NaN, NaN, NaN);

  function inputOf(name) {
    if (name.includes('Damage')) return 0;
    if (name.includes('Release')) return RELEASE;
    const flick = name.includes('Flick');
    const follow = name.includes('Trace') || name.includes('Tick') || (flick && name.includes('Tail'));
    const kind = follow ? FOLLOW : PRESS;
    return flick ? kind | FLICK : kind;
  }

  const targetTime = (runtime, e) => runtime.entityData(e, NOTE_TARGET_TIME);
  const corner = (runtime, e, c, axis) => runtime.entitySharedMemory(e, NOTE_HITBOX_BOUNDS + c * 2 + axis);

  function reference(runtime, e, archetype, name, count) {
    const index = archetype.importIndex(name);
    if (index < 0) return -1;
    const value = runtime.entityData(e, index);
    return value > 0 && value < count ? M.toInt(value) : -1;
  }

  function lowerBound(runtime, sorted, time) {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (targetTime(runtime, sorted[middle]) < time) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  function side(runtime, e, from, to, x, y) {
    const ax = corner(runtime, e, from, 0);
    const ay = corner(runtime, e, from, 1);
    const dx = corner(runtime, e, to, 0) - ax;
    const dy = corner(runtime, e, to, 1) - ay;
    const length = Math.sqrt(dx * dx + dy * dy);
    if (length < 1e-9) return 0;
    return (dx * (y - ay) - dy * (x - ax)) / length;
  }

  function inBand(runtime, e, x, y) {
    const left = side(runtime, e, 0, 1, x, y);
    const right = side(runtime, e, 3, 2, x, y);
    return (left > -BAND_MARGIN && right < BAND_MARGIN) || (left < BAND_MARGIN && right > -BAND_MARGIN);
  }

  function offStage(runtime, e, notes, from) {
    const time = from.time;
    let axisX = corner(runtime, e, 3, 0) - corner(runtime, e, 0, 0);
    let axisY = corner(runtime, e, 3, 1) - corner(runtime, e, 0, 1);
    const length = Math.sqrt(axisX * axisX + axisY * axisY);
    if (length > 1e-9) {
      axisX /= length;
      axisY /= length;
    } else {
      axisX = 1;
      axisY = 0;
    }
    const first = lowerBound(runtime, notes, time - NOTE_REACH_SECONDS);
    let x = from.x;
    let y = from.y;
    for (const offset of OFF_STAGE_OFFSETS) {
      x = from.x + axisX * offset;
      y = from.y + axisY * offset;
      let taken = false;
      for (let i = first; i < notes.length && targetTime(runtime, notes[i]) <= time + NOTE_REACH_SECONDS; i++) {
        if (inBand(runtime, notes[i], x, y)) {
          taken = true;
          break;
        }
      }
      if (!taken) break;
    }
    return waypoint(time, x, y, NaN);
  }

  function isMirrored(runtime) {
    const names = runtime.engine.optionNames;
    for (let i = 0; i < names.length; i++) {
      if (names[i] === MIRROR_OPTION) return runtime.readGlobal(R.BLOCK.LEVEL_OPTION, i) !== 0;
    }
    return false;
  }

  function flickAngle(runtime, e, archetype, mirror) {
    const c = (k, axis) => corner(runtime, e, k, axis);
    let upX = (c(1, 0) + c(2, 0) - c(0, 0) - c(3, 0)) / 2;
    let upY = (c(1, 1) + c(2, 1) - c(0, 1) - c(3, 1)) / 2;
    if (!(upX * upX + upY * upY > 1e-12)) {
      upX = 0;
      upY = 1;
    }
    const index = archetype.importIndex('direction');
    const direction = index >= 0 ? M.toInt(runtime.entityData(e, index)) : 0;
    let angle = Math.atan2(upY, upX);
    if (direction >= 3) angle += Math.PI;
    let sideIndex = direction % 3;
    if (mirror && sideIndex !== 0) sideIndex = 3 - sideIndex;
    const down = direction >= 3;
    if (sideIndex === 1) angle += down ? -FLICK_TILT : FLICK_TILT;
    if (sideIndex === 2) angle += down ? FLICK_TILT : -FLICK_TILT;
    return angle;
  }

  function centerOf(runtime, e) {
    let x = 0;
    let y = 0;
    for (let k = 0; k < 4; k++) {
      x += runtime.entitySharedMemory(e, NOTE_HITBOX_BOUNDS + k * 2);
      y += runtime.entitySharedMemory(e, NOTE_HITBOX_BOUNDS + k * 2 + 1);
    }
    return waypoint(targetTime(runtime, e), x / 4, y / 4, 0);
  }

  function waypointOf(runtime, e, engine, kind, mirror) {
    const point = centerOf(runtime, e);
    point.angle = (kind & FLICK) !== 0
      ? flickAngle(runtime, e, engine.archetypes[runtime.archetypeOf(e)], mirror)
      : NaN;
    return point;
  }

  function buildPlan(runtime) {
    const engine = runtime.engine;
    const count = runtime.levelEntityCount;
    const mirror = isMirrored(runtime);
    const input = new Uint8Array(count);
    const next = new Int32Array(count);
    const attachHead = new Int32Array(count);
    const isNext = new Uint8Array(count);
    for (let e = 0; e < count; e++) {
      const archetype = engine.archetypes[runtime.archetypeOf(e)];
      next[e] = reference(runtime, e, archetype, 'next', count);
      attachHead[e] = reference(runtime, e, archetype, 'attachHead', count);
      if (next[e] >= 0) isNext[next[e]] = 1;
      if (archetype.hasInput) input[e] = inputOf(archetype.name);
    }
    const attached = new Array(count).fill(null);
    for (let e = 0; e < count; e++) {
      if (input[e] === 0 || attachHead[e] < 0) continue;
      (attached[attachHead[e]] || (attached[attachHead[e]] = [])).push(e);
    }
    const byTime = (x, y) => M.compareDouble(targetTime(runtime, x), targetTime(runtime, y));
    const scored = [];
    for (let e = 0; e < count; e++) if (engine.archetypes[runtime.archetypeOf(e)].hasInput) scored.push(e);
    M.introSort(scored, byTime);

    const contacts = [];
    const waypoints = [];
    const add = (path, releaseAtEnd, park, jumpsIn) => {
      contacts.push({
        first: waypoints.length, count: path.length, isSwipe: !Number.isNaN(path[0].angle), releaseAtEnd,
        jumpsIn: !!jumpsIn, parkX: park.x, parkY: park.y, id: 0, cursor: 0, ending: false, x: 0, y: 0
      });
      for (const point of path) waypoints.push(waypoint(point.time, point.x, point.y, point.angle));
    };

    const covered = new Uint8Array(count);
    const visited = new Uint8Array(count);
    for (let root = 0; root < count; root++) {
      if (next[root] < 0 || isNext[root]) continue;
      const members = [];
      for (let e = root; e >= 0 && !visited[e]; e = next[e]) {
        visited[e] = 1;
        if (input[e] !== 0) members.push(e);
        if (attached[e] !== null) members.push(...attached[e]);
      }
      if (members.length < 2) continue;
      M.introSort(members, byTime);
      const path = [];
      const jumpsIn = (input[members[0]] & PRESS) === 0;
      if (jumpsIn) {
        const first = centerOf(runtime, members[0]);
        first.time -= APPROACH_SECONDS;
        path.push(offStage(runtime, members[0], scored, first));
      }
      for (let i = 0; i < members.length; i++) {
        const e = members[i];
        path.push(waypointOf(runtime, e, engine, input[e], mirror));
        const kind = input[e];
        covered[e] = (i === 0
          ? (kind & RELEASE) === 0
          : (kind & PRESS) === 0 && ((kind & RELEASE) === 0 || i === members.length - 1)) ? 1 : 0;
      }
      const end = members[members.length - 1];
      const releaseAtEnd = (input[end] & RELEASE) !== 0;
      const park = releaseAtEnd ? NO_PARK : offStage(runtime, end, scored, path[path.length - 1]);
      add(path, releaseAtEnd, park, jumpsIn);
    }

    for (let e = 0; e < count; e++) {
      const kind = input[e];
      if (kind === 0 || covered[e]) continue;
      const point = waypointOf(runtime, e, engine, kind, mirror);
      if ((kind & PRESS) !== 0) {
        add([point], false, offStage(runtime, e, scored, point), false);
        continue;
      }
      const release = (kind & RELEASE) !== 0;
      const start = waypoint(point.time - APPROACH_SECONDS, point.x, point.y, point.angle);
      const approach = [offStage(runtime, e, scored, start), point];
      add(approach, release, release ? NO_PARK : offStage(runtime, e, scored, point), true);
    }
    return { contacts, waypoints };
  }

  class SonolusAutoplay {
    constructor(runtime) {
      if (!runtime) throw new TypeError('runtime is required');
      const plan = buildPlan(runtime);
      const order = plan.contacts.map((_, i) => i);
      order.sort((x, y) => {
        const first = plan.contacts[x];
        const second = plan.contacts[y];
        const byTime = M.compareDouble(plan.waypoints[first.first].time, plan.waypoints[second.first].time);
        if (byTime !== 0) return byTime;
        const bySwipe = (first.isSwipe ? 1 : 0) - (second.isSwipe ? 1 : 0);
        return bySwipe !== 0 ? bySwipe : x - y;
      });
      this._contacts = order.map(i => plan.contacts[i]);
      const n = plan.waypoints.length;
      this._times = new Float64Array(n);
      this._xs = new Float64Array(n);
      this._ys = new Float64Array(n);
      this._angles = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        this._times[i] = plan.waypoints[i].time;
        this._xs[i] = plan.waypoints[i].x;
        this._ys[i] = plan.waypoints[i].y;
        this._angles[i] = plan.waypoints[i].angle;
      }
      this._active = new Int32Array(this._contacts.length);
      this._activeCount = 0;
      this._next = 0;
      this._nextId = 1;
      this._endExclusive = Infinity;
      this._pool = Array.from({ length: MAXIMUM_TOUCHES }, R.createTouch);
      this._result = [];
    }

    get contactCount() {
      return this._contacts.length;
    }

    seek(engineTime, endExclusiveEngineTime = Infinity) {
      this._activeCount = 0;
      this._next = 0;
      this._nextId = 1;
      this._endExclusive = endExclusiveEngineTime;
      const times = this._times;
      for (let c = 0; c < this._contacts.length; c++) {
        const contact = this._contacts[c];
        const first = contact.first;
        if (times[first] >= endExclusiveEngineTime) break;
        if (times[first] >= engineTime) break;
        this._next = c + 1;
        const last = first + contact.count - 1;
        if (times[last] < engineTime) continue;
        let k = first + 1;
        while (k <= last && times[k] < engineTime) k++;
        let x = this._xs[first];
        let y = this._ys[first];
        if (k <= last && (!contact.jumpsIn || k > first + 1)) {
          const span = times[k] - times[k - 1];
          const f = span > 0 ? (engineTime - times[k - 1]) / span : 1.0;
          x = this._xs[k - 1] + (this._xs[k] - this._xs[k - 1]) * f;
          y = this._ys[k - 1] + (this._ys[k] - this._ys[k - 1]) * f;
        }
        contact.id = this._nextId++;
        contact.cursor = k;
        contact.ending = k <= last && times[k] >= endExclusiveEngineTime;
        contact.x = x;
        contact.y = y;
        this._active[this._activeCount++] = c;
      }
    }

    touches(time, deltaTime) {
      let count = 0;
      let kept = 0;
      const pool = this._pool;
      for (let i = 0; i < this._activeCount; i++) {
        const c = this._active[i];
        if (count >= MAXIMUM_TOUCHES || this._continue(this._contacts[c], time, deltaTime, pool[count++])) {
          this._active[kept++] = c;
        }
      }
      this._activeCount = kept;
      const contacts = this._contacts;
      while (this._next < contacts.length && this._times[contacts[this._next].first] <= time &&
        this._times[contacts[this._next].first] < this._endExclusive) {
        const c = this._next++;
        if (count >= MAXIMUM_TOUCHES) continue;
        if (this._start(contacts[c], pool[count])) this._active[this._activeCount++] = c;
        count++;
      }
      const result = this._result;
      result.length = count;
      for (let i = 0; i < count; i++) result[i] = pool[i];
      return result;
    }

    _reset(touch, id, started, ended, time, startTime, x, y, startX, startY, deltaX, deltaY) {
      touch.id = id;
      touch.started = started;
      touch.ended = ended;
      touch.time = time;
      touch.startTime = startTime;
      touch.x = x;
      touch.y = y;
      touch.startX = startX;
      touch.startY = startY;
      touch.deltaX = deltaX;
      touch.deltaY = deltaY;
      touch.velocityX = 0;
      touch.velocityY = 0;
      touch.speed = 0;
      touch.angle = 0;
    }

    _start(contact, touch) {
      const w = contact.first;
      const t = this._times[w];
      contact.id = this._nextId++;
      contact.cursor = w + 1;
      contact.ending = false;
      contact.x = this._xs[w];
      contact.y = this._ys[w];
      this._reset(touch, contact.id, true, false, t, t, this._xs[w], this._ys[w], this._xs[w], this._ys[w], 0, 0);
      if (!Number.isNaN(this._angles[w])) swipe(touch, this._angles[w]);
      return !this._finish(contact, touch, t);
    }

    _continue(contact, time, deltaTime, touch) {
      const times = this._times;
      const start = contact.first;
      let x = contact.x;
      let y = contact.y;
      const touchTime = time;
      let angle = NaN;
      let teleport = false;
      if (contact.ending) {
        if (!Number.isNaN(contact.parkX)) {
          x = contact.parkX;
          y = contact.parkY;
          teleport = true;
        }
      } else {
        const k = contact.cursor;
        if (times[k] >= this._endExclusive) {
          contact.ending = true;
          if (!Number.isNaN(contact.parkX)) {
            x = contact.parkX;
            y = contact.parkY;
            teleport = true;
          }
        } else if (times[k] <= time) {
          x = this._xs[k];
          y = this._ys[k];
          angle = this._angles[k];
          contact.cursor = k + 1;
          teleport = contact.jumpsIn && k === start + 1;
        } else if (!contact.jumpsIn || k > start + 1) {
          const span = times[k] - times[k - 1];
          const f = span > 0 ? (time - times[k - 1]) / span : 1.0;
          x = this._xs[k - 1] + (this._xs[k] - this._xs[k - 1]) * f;
          y = this._ys[k - 1] + (this._ys[k] - this._ys[k - 1]) * f;
        }
      }
      const dx = x - contact.x;
      const dy = y - contact.y;
      this._reset(touch, contact.id, false, contact.ending, touchTime, times[start], x, y, this._xs[start],
        this._ys[start], dx, dy);
      if (deltaTime > 0 && !teleport) {
        touch.velocityX = dx / deltaTime;
        touch.velocityY = dy / deltaTime;
        touch.speed = Math.sqrt(touch.velocityX * touch.velocityX + touch.velocityY * touch.velocityY);
        touch.angle = Math.atan2(dy, dx);
      }
      if (!Number.isNaN(angle)) swipe(touch, angle);
      contact.x = x;
      contact.y = y;
      if (contact.ending) return false;
      return !this._finish(contact, touch, touchTime);
    }

    _finish(contact, touch) {
      const last = contact.first + contact.count - 1;
      if (contact.cursor <= last && this._times[contact.cursor] < this._endExclusive) return false;
      if (contact.releaseAtEnd && contact.cursor > last) {
        touch.ended = true;
        touch.time = Math.max(this._times[last], touch.startTime);
        return true;
      }
      contact.ending = true;
      return false;
    }
  }

  function swipe(touch, angle) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    touch.deltaX = dx * FLICK_STEP;
    touch.deltaY = dy * FLICK_STEP;
    touch.velocityX = dx * FLICK_SPEED;
    touch.velocityY = dy * FLICK_SPEED;
    touch.speed = FLICK_SPEED;
    touch.angle = angle;
  }

  return { SonolusAutoplay, Autoplay: SonolusAutoplay, NOTE_TARGET_TIME, NOTE_HITBOX_BOUNDS };
})();
if (typeof module !== 'undefined') module.exports = AtlasSonolusAutoplay;
