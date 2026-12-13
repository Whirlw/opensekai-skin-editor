// Numeric helpers shared by the Next SEKAI (Sonolus play mode) port. Ported from opensekai-atlas
// OpenSekai.Core/NextSekai SonolusOp.cs and SonolusMath.cs (sonolus.py 1.3.0 interpreter semantics), plus the .NET
// pieces the C# relies on: System.Random(seed) and List<T>.Sort's introsort, so results match the game bit for bit.
//
// API (global AtlasSonolusMath):
//   OP_NAMES: string[]            function names in SonolusOp order (index 0 is 'Value')
//   OP: { [name]: number }        name -> op index
//   isEase(op), ease(op, x)
//   mod(a, b), rem(a, b), frac(x), sign(x), floor(x), ceil(x), trunc(x), round(x), roundEven(x)
//   degrees(x), radians(x), max(a, b), min(a, b), clamp01(x), clamp(x, a, b), judge(diff, pMin, pMax, gMin, gMax, dMin, dMax)
//   toInt(x)                      C# (int)double on x64: truncation, NaN / out of range -> int.MinValue
//   compareDouble(a, b)           C# double.CompareTo (NaN sorts first)
//   NetRandom(seed)               System.Random's seeded (legacy subtractive) generator: nextDouble(), next(lo, hi)
//   introSort(array, comparison, length?)  .NET ArraySortHelper introsort (List<T>.Sort): same order for ties
const AtlasSonolusMath = (() => {
  const OP_NAMES = [
    'Value', 'Abs', 'Add', 'AddLifeScheduled', 'And', 'Arccos', 'Arcsin', 'Arctan', 'Arctan2', 'BeatToBPM',
    'BeatToStartingBeat', 'BeatToStartingTime', 'BeatToTime', 'Block', 'Break', 'Ceil', 'Clamp', 'Copy', 'Cos', 'Cosh',
    'DebugLog', 'DebugPause', 'DecrementPost', 'DecrementPostPointed', 'DecrementPostShifted', 'DecrementPre',
    'DecrementPrePointed', 'DecrementPreShifted', 'Degree', 'DestroyParticleEffect', 'Divide', 'DoWhile', 'Draw',
    'DrawCurvedB', 'DrawCurvedBT', 'DrawCurvedL', 'DrawCurvedLR', 'DrawCurvedR', 'DrawCurvedT', 'EaseInBack',
    'EaseInCirc', 'EaseInCubic', 'EaseInElastic', 'EaseInExpo', 'EaseInOutBack', 'EaseInOutCirc', 'EaseInOutCubic',
    'EaseInOutElastic', 'EaseInOutExpo', 'EaseInOutQuad', 'EaseInOutQuart', 'EaseInOutQuint', 'EaseInOutSine',
    'EaseInQuad', 'EaseInQuart', 'EaseInQuint', 'EaseInSine', 'EaseOutBack', 'EaseOutCirc', 'EaseOutCubic',
    'EaseOutElastic', 'EaseOutExpo', 'EaseOutInBack', 'EaseOutInCirc', 'EaseOutInCubic', 'EaseOutInElastic',
    'EaseOutInExpo', 'EaseOutInQuad', 'EaseOutInQuart', 'EaseOutInQuint', 'EaseOutInSine', 'EaseOutQuad',
    'EaseOutQuart', 'EaseOutQuint', 'EaseOutSine', 'Equal', 'Execute', 'Execute0', 'ExportValue', 'Floor', 'Frac',
    'Get', 'GetPointed', 'GetShifted', 'Greater', 'GreaterOr', 'HasEffectClip', 'HasParticleEffect', 'HasSkinSprite',
    'If', 'IncrementPost', 'IncrementPostPointed', 'IncrementPostShifted', 'IncrementPre', 'IncrementPrePointed',
    'IncrementPreShifted', 'Judge', 'JudgeSimple', 'JumpLoop', 'Lerp', 'LerpClamped', 'Less', 'LessOr', 'Log', 'Max',
    'Min', 'Mod', 'MoveParticleEffect', 'Multiply', 'Negate', 'Not', 'NotEqual', 'Or', 'Paint', 'Play', 'PlayLooped',
    'PlayLoopedScheduled', 'PlayScheduled', 'Power', 'Print', 'Radian', 'Random', 'RandomInteger', 'Rem', 'Remap',
    'RemapClamped', 'Round', 'Set', 'SetAdd', 'SetAddPointed', 'SetAddShifted', 'SetDivide', 'SetDividePointed',
    'SetDivideShifted', 'SetMod', 'SetModPointed', 'SetModShifted', 'SetMultiply', 'SetMultiplyPointed',
    'SetMultiplyShifted', 'SetPointed', 'SetPower', 'SetPowerPointed', 'SetPowerShifted', 'SetRem', 'SetRemPointed',
    'SetRemShifted', 'SetShifted', 'SetSubtract', 'SetSubtractPointed', 'SetSubtractShifted', 'Sign', 'Sin', 'Sinh',
    'Spawn', 'SpawnParticleEffect', 'StackEnter', 'StackGet', 'StackGetFrame', 'StackGetFramePointer',
    'StackGetPointer', 'StackGrow', 'StackInit', 'StackLeave', 'StackPop', 'StackPush', 'StackSet', 'StackSetFrame',
    'StackSetFramePointer', 'StackSetPointer', 'StopLooped', 'StopLoopedScheduled', 'StreamGetNextKey',
    'StreamGetPreviousKey', 'StreamGetValue', 'StreamHas', 'StreamSet', 'Subtract', 'Switch', 'SwitchInteger',
    'SwitchIntegerWithDefault', 'SwitchWithDefault', 'Tan', 'Tanh', 'TimeToScaledTime', 'TimeToStartingScaledTime',
    'TimeToStartingTime', 'TimeToTimeScale', 'Trunc', 'Unlerp', 'UnlerpClamped', 'While'
  ];
  const OP = Object.freeze(Object.fromEntries(OP_NAMES.map((name, i) => [name, i])));

  const DEGREES_TO_RADIANS = Math.PI / 180.0;
  const INT_MIN = -2147483648;
  const INT_MAX = 2147483647;

  /** C# unchecked (int)double on x64 (cvttsd2si): truncates; NaN and out of range give int.MinValue. */
  function toInt(x) {
    return x > -2147483649 && x < 2147483648 ? x | 0 : INT_MIN;
  }

  /** Python's float %: the result takes the divisor's sign. */
  function mod(a, b) {
    let m = a % b;
    if (m !== 0) {
      if (b < 0 !== m < 0) m += b;
    } else {
      m = b < 0 || Object.is(b, -0) ? -0 : 0;
    }
    return m;
  }

  const rem = (a, b) => a % b;

  function frac(x) {
    const result = mod(x, 1);
    return result >= 0 ? result : result + 1;
  }

  const sign = x => Math.sign(x);
  const floor = x => Math.floor(x) + 0;
  const ceil = x => Math.ceil(x) + 0;
  const trunc = x => Math.trunc(x) + 0;

  /** Math.Round(x) / MidpointRounding.ToEven. */
  function roundEven(x) {
    const f = Math.floor(x);
    const diff = x - f;
    if (diff > 0.5) return f + 1;
    if (diff < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }

  const round = x => roundEven(x) + 0;
  const degrees = x => x / DEGREES_TO_RADIANS;
  const radians = x => x * DEGREES_TO_RADIANS;
  const max = (a, b) => (b > a ? b : a);
  const min = (a, b) => (b < a ? b : a);
  const clamp01 = x => max(0, min(1, x));
  const clamp = (x, a, b) => max(a, min(b, x));

  function judge(diff, perfectMin, perfectMax, greatMin, greatMax, goodMin, goodMax) {
    if (perfectMin <= diff && diff <= perfectMax) return 1.0;
    if (greatMin <= diff && diff <= greatMax) return 2.0;
    if (goodMin <= diff && diff <= goodMax) return 3.0;
    return 0.0;
  }

  const isEase = op => op >= OP.EaseInBack && op <= OP.EaseOutSine;
  const pow = Math.pow;

  function ease(op, x) {
    x = clamp01(x);
    const C1 = 1.70158;
    const C3 = C1 + 1;
    switch (op) {
      case OP.EaseInBack:
        return C3 * pow(x, 3) - C1 * pow(x, 2);
      case OP.EaseOutBack:
        return 1 + C3 * pow(x - 1, 3) + C1 * pow(x - 1, 2);
      case OP.EaseInOutBack: {
        const C2 = C1 * 1.525;
        if (x < 0.5) return (pow(2 * x, 2) * ((C2 + 1) * 2 * x - C2)) / 2;
        return (pow(2 * x - 2, 2) * ((C2 + 1) * (2 * x - 2) + C2) + 2) / 2;
      }
      case OP.EaseOutInBack:
        if (x < 0.5) return (1 + C3 * pow(2 * x - 1, 3) + C1 * pow(2 * x - 1, 2)) / 2;
        return (C3 * pow(2 * x - 1, 3) - C1 * pow(2 * x - 1, 2)) / 2 + 0.5;
      case OP.EaseInCirc:
        return 1 - Math.sqrt(1 - pow(x, 2));
      case OP.EaseOutCirc:
        return Math.sqrt(1 - pow(x - 1, 2));
      case OP.EaseInOutCirc:
        if (x < 0.5) return (1 - Math.sqrt(1 - pow(2 * x, 2))) / 2;
        return (Math.sqrt(1 - pow(2 * x - 2, 2)) + 1) / 2;
      case OP.EaseOutInCirc:
        if (x < 0.5) return Math.sqrt(1 - pow(2 * x - 1, 2)) / 2;
        return (1 - Math.sqrt(1 - pow(2 * x - 1, 2))) / 2 + 0.5;
      case OP.EaseInCubic:
        return pow(x, 3);
      case OP.EaseOutCubic:
        return 1 - pow(1 - x, 3);
      case OP.EaseInOutCubic:
        if (x < 0.5) return 4 * pow(x, 3);
        return 1 - pow(-2 * x + 2, 3) / 2;
      case OP.EaseOutInCubic:
        if (x < 0.5) return (1 - pow(1 - 2 * x, 3)) / 2;
        return pow(2 * x - 1, 3) / 2 + 0.5;
      case OP.EaseInElastic: {
        const C4 = (2 * Math.PI) / 3;
        if (x === 0 || x === 1) return x;
        return -pow(2, 10 * x - 10) * Math.sin((x * 10 - 10.75) * C4);
      }
      case OP.EaseOutElastic: {
        const C4 = (2 * Math.PI) / 3;
        if (x === 0 || x === 1) return x;
        return pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * C4) + 1;
      }
      case OP.EaseInOutElastic: {
        const C5 = (2 * Math.PI) / 4.5;
        if (x === 0 || x === 1) return x;
        if (x < 0.5) return -(pow(2, 20 * x - 10) * Math.sin((20 * x - 11.125) * C5)) / 2;
        return (pow(2, -20 * x + 10) * Math.sin((20 * x - 11.125) * C5)) / 2 + 1;
      }
      case OP.EaseOutInElastic: {
        const C4 = (2 * Math.PI) / 3;
        if (x < 0.5) {
          if (x === 0) return 0;
          return (pow(2, -20 * x) * Math.sin((20 * x - 0.75) * C4)) / 2 + 0.5;
        }
        if (x === 1) return 1;
        return (-pow(2, 10 * (2 * x - 1) - 10) * Math.sin((20 * x - 20.75) * C4)) / 2 + 0.5;
      }
      case OP.EaseInExpo:
        return x === 0 ? 0 : pow(2, 10 * x - 10);
      case OP.EaseOutExpo:
        return x === 1 ? 1 : 1 - pow(2, -10 * x);
      case OP.EaseInOutExpo:
        if (x === 0 || x === 1) return x;
        if (x < 0.5) return pow(2, 20 * x - 10) / 2;
        return (2 - pow(2, -20 * x + 10)) / 2;
      case OP.EaseOutInExpo:
        if (x === 0 || x === 1) return x;
        if (x < 0.5) return (1 - pow(2, -20 * x)) / 2;
        return pow(2, 20 * x - 20) / 2 + 0.5;
      case OP.EaseInQuad:
        return pow(x, 2);
      case OP.EaseOutQuad:
        return 1 - pow(1 - x, 2);
      case OP.EaseInOutQuad:
        if (x < 0.5) return 2 * pow(x, 2);
        return 1 - pow(-2 * x + 2, 2) / 2;
      case OP.EaseOutInQuad:
        if (x < 0.5) return (1 - pow(1 - 2 * x, 2)) / 2;
        return pow(2 * x - 1, 2) / 2 + 0.5;
      case OP.EaseInQuart:
        return pow(x, 4);
      case OP.EaseOutQuart:
        return 1 - pow(1 - x, 4);
      case OP.EaseInOutQuart:
        if (x < 0.5) return 8 * pow(x, 4);
        return 1 - pow(-2 * x + 2, 4) / 2;
      case OP.EaseOutInQuart:
        if (x < 0.5) return (1 - pow(1 - 2 * x, 4)) / 2;
        return pow(2 * x - 1, 4) / 2 + 0.5;
      case OP.EaseInQuint:
        return pow(x, 5);
      case OP.EaseOutQuint:
        return 1 - pow(1 - x, 5);
      case OP.EaseInOutQuint:
        if (x < 0.5) return 16 * pow(x, 5);
        return 1 - pow(-2 * x + 2, 5) / 2;
      case OP.EaseOutInQuint:
        if (x < 0.5) return (1 - pow(1 - 2 * x, 5)) / 2;
        return pow(2 * x - 1, 5) / 2 + 0.5;
      case OP.EaseInSine:
        return 1 - Math.cos((x * Math.PI) / 2);
      case OP.EaseOutSine:
        return Math.sin((x * Math.PI) / 2);
      case OP.EaseInOutSine:
        return -(Math.cos(Math.PI * x) - 1) / 2;
      case OP.EaseOutInSine:
        if (x < 0.5) return Math.sin(Math.PI * x) / 2;
        return 1 - Math.sin(Math.PI * x) / 2;
      default:
        throw new RangeError('Not an easing function: ' + OP_NAMES[op]);
    }
  }

  /** double.CompareTo: NaN is less than every number and equal to itself. */
  function compareDouble(a, b) {
    if (a < b) return -1;
    if (a > b) return 1;
    if (a === b) return 0;
    if (a !== a) return b !== b ? 0 : -1;
    return 1;
  }

  /** System.Random(seed): Knuth's subtractive generator as .NET seeds it. */
  class NetRandom {
    constructor(seed) {
      const MBIG = INT_MAX;
      const MSEED = 161803398;
      const seeds = (this._seedArray = new Int32Array(56));
      const subtraction = seed === INT_MIN ? INT_MAX : Math.abs(seed);
      let mj = MSEED - subtraction;
      seeds[55] = mj;
      let mk = 1;
      let ii = 0;
      for (let i = 1; i < 55; i++) {
        if ((ii += 21) >= 55) ii -= 55;
        seeds[ii] = mk;
        mk = mj - mk;
        if (mk < 0) mk += MBIG;
        mj = seeds[ii];
      }
      for (let k = 1; k < 5; k++) {
        for (let i = 1; i < 56; i++) {
          let n = i + 30;
          if (n >= 55) n -= 55;
          seeds[i] -= seeds[1 + n];
          if (seeds[i] < 0) seeds[i] += MBIG;
        }
      }
      this._inext = 0;
      this._inextp = 21;
    }

    _internalSample() {
      let locINext = this._inext;
      if (++locINext >= 56) locINext = 1;
      let locINextp = this._inextp;
      if (++locINextp >= 56) locINextp = 1;
      const seeds = this._seedArray;
      let retVal = seeds[locINext] - seeds[locINextp];
      if (retVal === INT_MAX) retVal--;
      if (retVal < 0) retVal += INT_MAX;
      seeds[locINext] = retVal;
      this._inext = locINext;
      this._inextp = locINextp;
      return retVal;
    }

    nextDouble() {
      return this._internalSample() * (1.0 / INT_MAX);
    }

    next(minValue, maxValue) {
      if (minValue > maxValue) throw new RangeError('minValue is greater than maxValue.');
      const range = maxValue - minValue;
      if (range <= INT_MAX) return toInt(this.nextDouble() * range) + minValue;
      let result = this._internalSample();
      if (this._internalSample() % 2 === 0) result = -result;
      let d = result;
      d += INT_MAX - 1;
      d /= 2 * 2147483647 - 1;
      return toInt(Math.trunc(d * range) + minValue);
    }
  }

  // .NET Core ArraySortHelper<T>.IntrospectiveSort with a Comparison<T>, which List<T>.Sort uses.
  function introSort(keys, comparer, length = keys.length) {
    if (length > 1) introSortRange(keys, 0, length, 2 * (31 - Math.clz32(length) + 1), comparer);
    return keys;
  }

  function swap(keys, i, j) {
    const t = keys[i];
    keys[i] = keys[j];
    keys[j] = t;
  }

  function swapIfGreater(keys, comparer, i, j) {
    if (comparer(keys[i], keys[j]) > 0) swap(keys, i, j);
  }

  function introSortRange(keys, lo, length, depthLimit, comparer) {
    let partitionSize = length;
    while (partitionSize > 1) {
      if (partitionSize <= 16) {
        if (partitionSize === 2) {
          swapIfGreater(keys, comparer, lo, lo + 1);
          return;
        }
        if (partitionSize === 3) {
          swapIfGreater(keys, comparer, lo, lo + 1);
          swapIfGreater(keys, comparer, lo, lo + 2);
          swapIfGreater(keys, comparer, lo + 1, lo + 2);
          return;
        }
        insertionSort(keys, lo, partitionSize, comparer);
        return;
      }
      if (depthLimit === 0) {
        heapSort(keys, lo, partitionSize, comparer);
        return;
      }
      depthLimit--;
      const p = pickPivotAndPartition(keys, lo, partitionSize, comparer);
      introSortRange(keys, lo + p + 1, partitionSize - (p + 1), depthLimit, comparer);
      partitionSize = p;
    }
  }

  function pickPivotAndPartition(keys, lo, length, comparer) {
    const hi = length - 1;
    const middle = hi >> 1;
    swapIfGreater(keys, comparer, lo, lo + middle);
    swapIfGreater(keys, comparer, lo, lo + hi);
    swapIfGreater(keys, comparer, lo + middle, lo + hi);
    const pivot = keys[lo + middle];
    swap(keys, lo + middle, lo + hi - 1);
    let left = 0;
    let right = hi - 1;
    while (left < right) {
      while (comparer(keys[lo + ++left], pivot) < 0);
      while (comparer(pivot, keys[lo + --right]) < 0);
      if (left >= right) break;
      swap(keys, lo + left, lo + right);
    }
    if (left !== hi - 1) swap(keys, lo + left, lo + hi - 1);
    return left;
  }

  function insertionSort(keys, lo, length, comparer) {
    for (let i = 0; i < length - 1; i++) {
      const t = keys[lo + i + 1];
      let j = i;
      while (j >= 0 && comparer(t, keys[lo + j]) < 0) {
        keys[lo + j + 1] = keys[lo + j];
        j--;
      }
      keys[lo + j + 1] = t;
    }
  }

  function heapSort(keys, lo, n, comparer) {
    for (let i = n >> 1; i >= 1; i--) downHeap(keys, lo, i, n, comparer);
    for (let i = n; i > 1; i--) {
      swap(keys, lo, lo + i - 1);
      downHeap(keys, lo, 1, i - 1, comparer);
    }
  }

  function downHeap(keys, lo, i, n, comparer) {
    const d = keys[lo + i - 1];
    while (i <= n >> 1) {
      let child = 2 * i;
      if (child < n && comparer(keys[lo + child - 1], keys[lo + child]) < 0) child++;
      if (!(comparer(d, keys[lo + child - 1]) < 0)) break;
      keys[lo + i - 1] = keys[lo + child - 1];
      i = child;
    }
    keys[lo + i - 1] = d;
  }

  return {
    OP_NAMES, OP, INT_MIN, INT_MAX, toInt, mod, rem, frac, sign, floor, ceil, trunc, round, roundEven, degrees,
    radians, max, min, clamp01, clamp, judge, isEase, ease, compareDouble, NetRandom, introSort
  };
})();
if (typeof module !== 'undefined') module.exports = AtlasSonolusMath;
