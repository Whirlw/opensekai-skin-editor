// Encodes the built-in WAVs into the lossless .rice format that src/atlas/audio-codec.js decodes.
// The browser's decoder is loaded here too, so every file is checked to round-trip byte for byte.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const codec = new Function(
  readFileSync(path.join(root, 'src', 'atlas', 'audio-codec.js'), 'utf8') + '\nreturn AtlasAudioCodec;'
)();
const { BLOCK, predict } = codec;

function samples(wav) {
  check(wav.toString('ascii', 0, 4) === 'RIFF' && wav.toString('ascii', 8, 12) === 'WAVE', 'not a RIFF WAVE');
  let channels, data;
  for (let i = 12; i + 8 <= wav.length; ) {
    const tag = wav.toString('ascii', i, i + 4),
      size = wav.readUInt32LE(i + 4);
    if (tag === 'fmt ') {
      check(wav.readUInt16LE(i + 8) === 1 && wav.readUInt16LE(i + 22) === 16, 'not 16-bit PCM');
      channels = wav.readUInt16LE(i + 10);
    } else if (tag === 'data') data = [i + 8, size];
    i += 8 + size + (size % 2);
  }
  check(channels >= 1 && channels <= 2 && data && data[1] % (channels * 2) === 0, 'unsupported WAV layout');
  const frames = data[1] / (channels * 2);
  const lanes = Array.from({ length: channels }, (_, c) =>
    Int32Array.from({ length: frames }, (_, i) => wav.readInt16LE(data[0] + (i * channels + c) * 2))
  );
  return { channels, frames, lanes, prefix: wav.subarray(0, data[0]), suffix: wav.subarray(data[0] + data[1]) };
}

function check(ok, message) {
  if (!ok) throw new Error(message);
}

// The cheapest predictor order and Rice parameter for each block, with their residuals.
function blocks(x) {
  const out = [];
  for (let start = 0; start < x.length; start += BLOCK) {
    const end = Math.min(x.length, start + BLOCK);
    let best;
    for (let order = 0; order < predict.length; order++) {
      const u = new Uint32Array(end - start);
      for (let i = start; i < end; i++) {
        const e = x[i] - predict[order](x, i);
        u[i - start] = e >= 0 ? 2 * e : -2 * e - 1;
      }
      // Residuals stay far below 2^31. The best k sits next to log2 of the mean.
      const mean = u.reduce((sum, v) => sum + v, 0) / u.length;
      const guess = Math.max(0, Math.floor(Math.log2(mean + 1)));
      for (let k = Math.max(0, guess - 2); k <= Math.min(31, guess + 2); k++) {
        let bits = 7;
        for (const v of u) bits += (v >>> k) + 1 + k;
        if (!best || bits < best.bits) best = { bits, order, k, u };
      }
    }
    out.push(best);
  }
  return out;
}

class Bits {
  bytes = [];
  current = 0;
  used = 0;
  push(value, count) {
    for (let b = count - 1; b >= 0; b--) this.one(Math.floor(value / 2 ** b) % 2);
  }
  one(bit) {
    this.current = (this.current << 1) | bit;
    if (++this.used === 8) {
      this.bytes.push(this.current);
      this.current = this.used = 0;
    }
  }
  finish() {
    if (this.used) this.bytes.push(this.current << (8 - this.used));
    return Buffer.from(this.bytes);
  }
}

export function encode(wav) {
  const { channels, frames, lanes, prefix, suffix } = samples(wav);
  let coded = lanes.map(blocks),
    stereo = 0;
  if (channels === 2) {
    const side = blocks(lanes[0].map((l, i) => l - lanes[1][i]));
    const size = list => list.reduce((sum, b) => sum + b.bits, 0);
    if (size(side) < size(coded[1])) {
      coded = [coded[0], side];
      stereo = 1;
    }
  }
  const bits = new Bits();
  for (const list of coded)
    for (const { order, k, u } of list) {
      bits.push(order, 2);
      bits.push(k, 5);
      for (const v of u) {
        const q = Math.floor(v / 2 ** k);
        for (let i = 0; i < q; i++) bits.one(0);
        bits.one(1);
        bits.push(v % 2 ** k, k);
      }
    }
  const head = Buffer.alloc(20);
  head.write('ARC1', 0, 'ascii');
  head.writeUInt32LE(prefix.length, 4);
  head.writeUInt32LE(suffix.length, 8);
  head.writeUInt32LE(frames, 12);
  head.writeUInt16LE(channels, 16);
  head.writeUInt8(stereo, 18);
  const out = Buffer.concat([head, prefix, suffix, bits.finish()]);
  check(decodes(out, wav), 'round trip changed the WAV');
  return out;
}

// Whether a .rice file decodes to exactly these WAV bytes.
export function decodes(rice, wav) {
  try {
    return Buffer.from(codec.decode(rice)).equals(wav);
  } catch {
    return false;
  }
}
