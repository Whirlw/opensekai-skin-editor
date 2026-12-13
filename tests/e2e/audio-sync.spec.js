const { test, expect } = require('@playwright/test');
const JSZip = require('../../vendor/jszip.min.js');

function pulseWav(seconds, pulses) {
  const rate = 48000, length = Math.round(rate * seconds);
  const wav = Buffer.alloc(44 + 2 * length);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(length * 2, 40);
  for (const at of pulses) {
    const start = Math.round(at * rate);
    for (let i = start; i < start + 32; i++) wav.writeInt16LE(24000, 44 + i * 2);
  }
  return wav;
}

test('伴奏与连续判定在混音器中对齐，暂停撤销预排，拖入长按从对应相位续播', async ({ page }) => {
  const zip = new JSZip();
  const ticks = [480, 504, 528, 816];
  zip.file('manifest.json', JSON.stringify({ title: '同步验证', audioFileName: 'music.wav' }));
  zip.file('score.json', JSON.stringify({ NoteList: [
    ...ticks.map((ticks, id) => ({ id, ticks, category: 0, laneStart: 4, laneEnd: 4, nextConnectionId: -1 })),
    { id: 10, ticks: 1008, category: 1, laneStart: 0, laneEnd: 1, nextConnectionId: 11 },
    { id: 11, ticks: 1728, category: 5, laneStart: 0, laneEnd: 1, nextConnectionId: -1 }
  ] }));
  zip.file('music.wav', pulseWav(2, ticks.map(t => t / 960)));
  // Built-in sound effects travel as lossless .rice files.
  const { encode } = await import('../../tools/atlas-audio-codec.mjs');
  await page.route('**/se_live_perfect.rice', route => route.fulfill({
    contentType: 'application/octet-stream', body: encode(pulseWav(0.05, [0]))
  }));
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await page.setInputFiles('#atlasChartInput', {
    name: 'sync.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#status')).toContainText('sync.zip');
  await page.evaluate(async () => {
    const buses = [], connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...args) {
      if (this instanceof GainNode && target instanceof AudioDestinationNode) buses.push(this);
      return connect.call(this, target, ...args);
    };
    try { AtlasLiveAudio.unlock(); } finally { AudioNode.prototype.connect = connect; }
    const context = buses[0].context;
    const url = URL.createObjectURL(new Blob([`
      class PulseTimes extends AudioWorkletProcessor {
        last = [0, 0];
        process(inputs) {
          inputs.forEach((input, bus) => {
            for (const [i, value] of (input[0] || []).entries()) {
              if (value > 0.1 && this.last[bus] <= 0.1) this.port.postMessage([bus, currentFrame + i]);
              this.last[bus] = value;
            }
          });
          return true;
        }
      }
      registerProcessor('pulse-times', PulseTimes);`], { type: 'application/javascript' }));
    try { await context.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
    const tap = new AudioWorkletNode(context, 'pulse-times', { numberOfInputs: 2 });
    window.pulses = [[], []];
    tap.port.onmessage = ({ data: [bus, frame] }) => pulses[bus].push(frame);
    buses.forEach((bus, i) => bus.connect(tap, 0, i));
    tap.connect(context.destination);
    window.loopOffsets = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when, offset) {
      if (this.loop) loopOffsets.push(offset);
      return start.apply(this, arguments);
    };
  });
  await page.click('#playPauseBtn');
  await page.waitForFunction(() => getPlaybackTimeSeconds() >= 0.4);
  // Interrupt drawing across the three attacks. The audio rendering thread must keep their spacing.
  await page.evaluate(() => { const end = performance.now() + 130; while (performance.now() < end) {} });
  await page.waitForFunction(() => getPlaybackTimeSeconds() > 0.68);
  await page.evaluate(() => pauseAudioAndBeatmap());
  const position = await page.evaluate(() => getPlaybackTimeSeconds());
  await page.waitForTimeout(240);
  expect(await page.evaluate(() => getPlaybackTimeSeconds())).toBe(position);
  const [music, hits] = await page.evaluate(() => pulses);
  expect(music).toHaveLength(3);
  expect(hits).toHaveLength(3);
  for (let i = 0; i < hits.length; i++) expect(Math.abs(hits[i] - music[i])).toBeLessThanOrEqual(1);

  await page.evaluate(() => seekPlayback(1.35));
  await page.click('#playPauseBtn');
  await page.waitForFunction(() => loopOffsets.length === 1);
  expect(await page.evaluate(() => loopOffsets[0])).toBeCloseTo(0.3, 4);
  await page.evaluate(() => pauseAudioAndBeatmap());
});
