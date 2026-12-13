const { test, expect } = require('@playwright/test');
const path = require('node:path');
const fs = require('node:fs/promises');
const JSZip = require('../../vendor/jszip.min.js');
const layout = require('../../src/atlas/next-sekai-layout.js');

const fixture = path.join(__dirname, '../fixtures/material-audio.zip');
const stageKeys = ['floor', 'divider', 'border', 'judgeLine', 'judgeTick', 'judgeEdge'].map(k => 'lane.stage.' + k);
const settings = async page => {
  await expect(page.locator('#playPauseBtn')).toBeEnabled();
  await page.click('#openSkinEditorBtn');
};
const apply = page => page.getByRole('button', { name: '应用', exact: true }).click();
// Exports the groups the dialog suggests, or every group when all is set.
const exported = async (page, all = false) => {
  const pending = page.waitForEvent('download');
  await page.click('#exportSkinBtn');
  if (all) await page.getByRole('button', { name: '全选', exact: true }).click();
  await page.locator('#dialogForm button[type="submit"]').click();
  const download = await pending;
  return { path: await download.path(), zip: await JSZip.loadAsync(await fs.readFile(await download.path())) };
};

// A PNG of the given size, filled with one color, made by the page's canvas.
async function png(page, width, height, color) {
  const data = await page.evaluate(
    ([w, h, c]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d');
      g.fillStyle = c;
      g.fillRect(0, 0, w, h);
      return canvas.toDataURL('image/png').split(',')[1];
    },
    [width, height, color]
  );
  return Buffer.from(data, 'base64');
}

test('布局移植与游戏图集一致：舞台格子尺寸、判定线两端粗边留空', () => {
  const size = name => {
    const r = layout.region(layout.piece[name]);
    return [r.width, r.height];
  };
  expect(size('StageFloor')).toEqual([32, 256]);
  expect(size('StageDivider')).toEqual([16, 256]);
  expect(size('StageBorder')).toEqual([32, 256]);
  expect(size('JudgeBar')).toEqual([352, 95]);
  expect(size('JudgeTick')).toEqual([16, 64]);
  expect(size('JudgeEdge')).toEqual([16, 16]);
  expect(layout.stageSlots.map(s => s.key)).toEqual(stageKeys);
  expect(layout.noteSlots).toHaveLength(8 + 7 + 24);
  for (const r of layout.regions) {
    expect(r.x + r.width).toBeLessThanOrEqual(layout.WIDTH - layout.GUTTER);
    expect(r.y + r.height).toBeLessThanOrEqual(layout.HEIGHT - layout.GUTTER);
  }
});

test('默认资源包带动态舞台五个内置槽位，导出再导入保留', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await expect(page.locator('#packTitle')).toHaveText('Atlas 默认资源包');
  const { path: zipPath, zip } = await exported(page, true);
  const manifest = JSON.parse(await zip.file('pack.json').async('text'));
  const lane = manifest.groups.find(g => g.category === 'lane');
  for (const slot of layout.stageSlots) {
    if (slot.key === 'lane.stage.judgeEdge') {
      expect(lane.slots[slot.key]).toBeUndefined();
      continue;
    }
    const { x, y, width, height } = layout.region(slot.region);
    expect(lane.slots[slot.key]).toEqual({ file: 'art/next_sekai-1.png', rect: [x, y, width, height] });
  }
  expect(zip.file('art/next_sekai-1.png')).toBeTruthy();
  await page.setInputFiles('#zipInput', zipPath);
  await expect(page.locator('#status')).toContainText('已导入');
  await expect(page.locator('#status')).not.toContainText('丢弃');
});

test('六个动态舞台槽位直接导入，只开放切片编辑，切片修改可撤销重做', async ({ page }) => {
  await page.goto('/');
  const zip = await JSZip.loadAsync(await fs.readFile(fixture));
  const m = JSON.parse(await zip.file('pack.json').async('text'));
  const slots = {};
  for (const { key, region } of layout.stageSlots) {
    const { width, height } = layout.region(region);
    const file = 'stage/' + key.split('.').pop() + '.png';
    zip.file(file, await png(page, width, height, '#7a3cff'));
    slots[key] = { file };
  }
  m.groups.push({ id: 'stage', category: 'lane', displayName: '动态舞台', slots });
  zip.file('pack.json', JSON.stringify(m));
  await page.setInputFiles('#zipInput', {
    name: 'stage.zip',
    mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#status')).toContainText('已导入 stage.zip');
  await expect(page.locator('#status')).not.toContainText('丢弃');
  await expect(page.locator('#dialog')).not.toContainText('发现未知槽位');
  await settings(page);
  await page.locator('#groups').selectOption('stage');
  // A lane group lists all nine fixed lane slots; this one provides the six stage pieces.
  await expect(page.locator('#slotChoice option')).toHaveCount(9);
  await expect(page.locator('#slotChoice option:not(.builtin-slot)')).toHaveCount(6);
  await page.locator('#slotChoice').selectOption('lane.stage.judgeLine');
  await page.getByRole('button', { name: '调整切片与布局' }).click();
  const legends = page.locator('#dialog fieldset legend');
  await expect(legends).toHaveText(['图片切片（像素）']);
  const inputs = page.locator('#dialog fieldset input');
  for (const [i, v] of ['6', '6', '340', '83'].entries()) await inputs.nth(i).fill(v);
  await apply(page);
  await expect(page.locator('#properties')).toContainText('340');
  await page.click('#canvasUndoBtn');
  await expect(page.locator('#properties')).not.toContainText('340');
  await page.click('#canvasRedoBtn');
  await expect(page.locator('#properties')).toContainText('340');
  const { zip: out } = await exported(page);
  const result = JSON.parse(await out.file('pack.json').async('text'));
  const stage = result.groups.find(g => g.id === 'stage');
  expect(Object.keys(stage.slots)).toEqual(stageKeys);
  expect(stage.slots['lane.stage.judgeLine'].rect).toEqual([6, 6, 340, 83]);
});

// The user's complete pack, kept outside the repository: OPENSEKAI_PACK_ZIP=E:\Download\original-collection.zip
const realPack = process.env.OPENSEKAI_PACK_ZIP;
test('完整资源包导入无未知槽位，动态舞台槽位齐全，未修改时逐字节导出', async ({ page }) => {
  test.skip(!realPack, '设置 OPENSEKAI_PACK_ZIP 指向完整资源包');
  await page.goto('/');
  await page.setInputFiles('#zipInput', realPack);
  const name = path.basename(realPack);
  await expect(page.locator('#status')).toContainText('已导入 ' + name, { timeout: 20000 });
  await expect(page.locator('#status')).not.toContainText('丢弃');
  await settings(page);
  const source = await fs.readFile(realPack);
  const original = JSON.parse(await (await JSZip.loadAsync(source)).file('pack.json').async('text'));
  await expect(page.locator('#groups option')).toHaveCount(original.groups.length);
  await page.locator('#groups').selectOption('lane');
  for (const key of stageKeys) await expect(page.locator('#slotChoice option[value="' + key + '"]')).toHaveCount(1);
  const pending = page.waitForEvent('download');
  await page.click('#exportSkinBtn');
  await page.locator('#dialogForm button[type="submit"]').click();
  expect(await fs.readFile(await (await pending).path())).toEqual(source);
});

// Writes the exported jobs here for the native check (tools/native-preview/capture.py): OPENSEKAI_STAGE_JOBS=<dir>
const stageJobs = process.env.OPENSEKAI_STAGE_JOBS;
test('动态舞台预览场景：内置关卡自动游玩、绘制资源包舞台，并导出实机定帧任务', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  if (realPack) {
    await page.setInputFiles('#zipInput', realPack);
    await expect(page.locator('#status')).toContainText('已导入', { timeout: 20000 });
  } else {
    await page.click('#startupUseDefaultSkinBtn');
    await expect(page.locator('#packTitle')).toHaveText('Atlas 默认资源包');
  }
  await page.evaluate(() => { document.getElementById('atlasSceneSettings').hidden = false; });
  await page.locator('#atlasMode').selectOption('stage');
  await expect(page.locator('#atlasStageLevel')).toBeVisible();
  await expect(page.locator('#atlasStageLevel option')).toHaveCount(8);
  await expect.poll(() => page.evaluate(() => AtlasStageScene.status.ready), { timeout: 30000 }).toBe(true);
  // arc-test at 60 BPM: the last note at 10.5 s, the clock runs 2 s past it.
  await expect(page.getByLabel('动态舞台进度')).toHaveAttribute('max', '12.5');
  const frame = await page.evaluate(() => {
    seekPlayback(5);
    displayProgress(5);
    drawFrame();
    const f = AtlasStageScene.frame(5000, 16 / 9);
    return { quads: f.batch.count, combo: f.combo, total: f.total };
  });
  // Seven notes from 2 s to 3.5 s and the head at 5 s: the game's own frame shows COMBO 8 of 17.
  expect(frame).toMatchObject({ combo: 8, total: 17 });
  expect(frame.quads).toBeGreaterThan(20);
  // The WebGL frame is not empty where the stage is drawn.
  const lit = await page.evaluate(() => {
    const c = document.getElementById('gameCanvas');
    const g = c.getContext('2d').getImageData(c.width / 2 - 2, c.height * 0.9, 4, 4).data;
    return Math.max(...g);
  });
  expect(lit).toBeGreaterThan(0);
  // The engine's particle effects come back as the notes the live's own hit effects play for (NextSekaiHitEffects):
  // the hold head at 2 s, two lanes wide on lanes 5 and 6, then the arc's ticks; the head's hold glows meanwhile.
  const hitFx = await page.evaluate(() => {
    const view = f => ({
      scored: [f.lastHit, f.scoredFrom],
      hits: f.hitFx.hits.map(h => ({ time: h.time, kind: h.kind, lane: h.lane, width: h.width })),
      holds: f.hitFx.holds.map(h => f.hitFx.holdView(h)).map(v => v && { center: v.center, width: v.width })
    });
    const early = view(AtlasStageScene.frame(2050, 16 / 9));
    return { early, late: view(AtlasStageScene.frame(3500, 16 / 9)) };
  });
  // Autoplay judges the head on the first 60 fps frame at or after 2 s.
  expect(hitFx.early.hits).toEqual([{ time: expect.any(Number), kind: 'long', lane: 5, width: 2 }]);
  expect(hitFx.early.hits[0].time).toBeGreaterThanOrEqual(2);
  expect(hitFx.early.hits[0].time).toBeLessThan(2 + 1 / 60 + 1e-9);
  expect(hitFx.early.holds).toHaveLength(1);
  expect(hitFx.early.holds[0].width).toBe(2);
  expect(hitFx.late.hits.map(h => h.kind)).toEqual(['long', 'tick', 'tick', 'tick', 'tick', 'tick', 'long']);
  // The add-score motion starts from the beginning of the frame that judged the newest note.
  for (const [hit, from] of [hitFx.early.scored, hitFx.late.scored]) {
    expect(from).toBeLessThan(hit);
    expect(hit - from).toBeLessThanOrEqual(0.1 + 1e-9);
  }

  const job = async (aspect, times) => {
    await page.getByLabel('横屏比例').selectOption(String(aspect));
    await page.click('#fileMenuBtn');
    await page.getByRole('button', { name: '导出实机定帧任务' }).click();
    await page.getByLabel('音乐时间（秒）').fill(times);
    const pending = page.waitForEvent('download');
    await apply(page);
    const download = await pending;
    const bytes = await fs.readFile(await download.path());
    return { bytes, zip: await JSZip.loadAsync(bytes) };
  };
  await page.getByLabel('自动游玩判定').selectOption('perfect');
  for (const aspect of [1920, 1440, 2376]) {
    const { bytes, zip } = await job(aspect, '2.05, 3.5, 5, 8, 10.55');
    const request = JSON.parse(await zip.file('request.json').async('string'));
    expect([request.width, request.height]).toEqual([aspect, 1080]);
    expect(request.shots[0]).toMatchObject({ kind: 'live', package: 'song', times: [2.05, 3.5, 5, 8, 10.55], fakePerfect: true });
    const manifest = JSON.parse(await zip.file('song/manifest.json').async('string'));
    expect(manifest).toMatchObject({ chartFormat: 'next-rush', scoreFileName: 'level-data.json.gz', audioFileName: 'audio.wav' });
    expect(Buffer.from(await zip.file('song/level-data.json.gz').async('uint8array')))
      .toEqual(await fs.readFile(path.join(__dirname, '../../assets/next-sekai/levels/arc-test/level-data.json.gz')));
    // 22050 Hz mono 16-bit silence past the last note.
    const wav = Buffer.from(await zip.file('song/audio.wav').async('uint8array'));
    expect(wav.readUInt32LE(40) / 2 / 22050).toBeGreaterThan(10.5);
    if (stageJobs) await fs.writeFile(path.join(stageJobs, `editor-${aspect}.zip`), bytes);
  }
});
