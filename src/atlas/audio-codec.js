// Lossless transport for the built-in 16-bit PCM WAVs, decoded back to the original bytes.
// tools/atlas-audio-codec.mjs writes the .rice files and checks every round trip at build time.
//
// Layout, little-endian: 'ARC1', u32 prefix length, u32 suffix length, u32 frames, u16 channels,
// u8 stereo (1: the second channel holds left - right), u8 0, the WAV bytes before the samples,
// the WAV bytes after them, then an MSB-first bit stream. Each channel is cut into blocks of
// BLOCK samples; a block starts with 2 bits of predictor order and 5 bits of Rice parameter k,
// then one Rice code per zigzagged prediction residual. Predictors run over the whole channel
// and read zero before its first sample.
const AtlasAudioCodec = (() => {
  const BLOCK = 4096;
  const predict = [
    () => 0,
    (x, i) => (i > 0 ? x[i - 1] : 0),
    (x, i) => 2 * (i > 0 ? x[i - 1] : 0) - (i > 1 ? x[i - 2] : 0),
    (x, i) => 3 * (i > 0 ? x[i - 1] : 0) - 3 * (i > 1 ? x[i - 2] : 0) + (i > 2 ? x[i - 3] : 0)
  ];

  function decode(buffer) {
    const bytes = new Uint8Array(buffer),
      view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0) !== 0x41524331) throw new Error('内置音效数据无效');
    const prefixLength = view.getUint32(4, true),
      suffixLength = view.getUint32(8, true),
      frames = view.getUint32(12, true),
      channels = view.getUint16(16, true),
      stereo = view.getUint8(18);
    const head = 20,
      body = head + prefixLength + suffixLength;
    // A 32-bit bits over the stream: its low `count` bits are the next unread ones.
    let pos = body,
      bits = 0,
      count = 0;
    const lanes = [];
    for (let c = 0; c < channels; c++) {
      const x = new Int32Array(frames);
      let p1 = 0,
        p2 = 0,
        p3 = 0;
      for (let start = 0; start < frames; start += BLOCK) {
        while (count <= 24) (bits = (bits << 8) | bytes[pos++]), (count += 8);
        const order = (bits >>> (count - 2)) & 3,
          k = (bits >>> (count - 7)) & 31;
        count -= 7;
        for (let i = start, end = Math.min(frames, start + BLOCK); i < end; i++) {
          let q = 0;
          for (;;) {
            while (count <= 24) (bits = (bits << 8) | bytes[pos++]), (count += 8);
            const top = bits << (32 - count);
            if (top) {
              const zeros = Math.clz32(top);
              q += zeros;
              count -= zeros + 1;
              break;
            }
            q += count;
            count = 0;
            if (pos > bytes.length) throw new Error('内置音效数据不完整');
          }
          while (count <= 24) (bits = (bits << 8) | bytes[pos++]), (count += 8);
          const u = (q << k) | (k ? (bits >>> (count - k)) & ((1 << k) - 1) : 0);
          count -= k;
          const guess = order === 0 ? 0 : order === 1 ? p1 : order === 2 ? 2 * p1 - p2 : 3 * p1 - 3 * p2 + p3;
          p3 = p2;
          p2 = p1;
          p1 = x[i] = guess + ((u >>> 1) ^ -(u & 1));
        }
      }
      lanes.push(x);
    }
    if (stereo) for (let i = 0; i < frames; i++) lanes[1][i] = lanes[0][i] - lanes[1][i];
    const wav = new Uint8Array(prefixLength + frames * channels * 2 + suffixLength);
    wav.set(bytes.subarray(head, head + prefixLength));
    for (let i = 0, o = prefixLength; i < frames; i++)
      for (let c = 0; c < channels; c++, o += 2) (wav[o] = lanes[c][i] & 255), (wav[o + 1] = (lanes[c][i] >> 8) & 255);
    wav.set(bytes.subarray(head + prefixLength, body), wav.length - suffixLength);
    return wav.buffer;
  }
  return { BLOCK, predict, decode };
})();
