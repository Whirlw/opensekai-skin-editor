const { test, expect } = require('@playwright/test');
const path = require('node:path');
const fs = require('node:fs/promises');
const JSZip = require('../../vendor/jszip.min.js');

const fixture = path.join(__dirname, '../fixtures/material-audio.zip');
const panel = (page, id) => page.locator('[data-atlas-tab="' + id + 'Panel"]').click();
const settings = async page => {
  await expect(page.locator('#playPauseBtn')).toBeEnabled();
  await page.click('#openSkinEditorBtn');
};
const apply = page => page.getByRole('button', { name: '应用', exact: true }).click();
const submit = page => page.locator('#dialogForm button[type="submit"]').click();
// Opens the export dialog and confirms its current group choices.
const exportPack = async page => {
  await page.click('#exportSkinBtn');
  await expect(page.locator('#dialogTitle')).toHaveText('导出资源包');
  await submit(page);
};

test('Atlas 上游样包可编辑、撤销并往返导入，保留所有 WAV 字节', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#startupActions')).toBeVisible();
  await page.setInputFiles('#zipInput', fixture);
  await expect(page.locator('#packTitle')).toHaveText('opensekai.sound-check');
  await settings(page);
  await page.locator('#groups').selectOption('holds');
  await expect(page.locator('#visual audio')).toHaveCount(1);
  await page.getByRole('button', { name: '编辑槽位参数' }).click();
  const area = page.locator('#dialog textarea');
  const slot = JSON.parse(await area.inputValue());
  slot.loopFrames = [10, 500];
  await area.fill(JSON.stringify(slot));
  await apply(page);
  await panel(page, 'pack');
  await page.click('#settings');
  await page.getByLabel('显示名称').fill('测试音效');
  await apply(page);
  await page.click('#canvasUndoBtn');
  await expect(page.locator('#packTitle')).toHaveText('opensekai.sound-check');
  await page.click('#canvasUndoBtn');
  await expect(page.locator('#properties')).toContainText('5280');
  await page.click('#canvasRedoBtn');
  await page.click('#canvasRedoBtn');
  const pending = page.waitForEvent('download');
  await exportPack(page);
  const download = await pending;
  const zip = await JSZip.loadAsync(await fs.readFile(await download.path()));
  const original = await JSZip.loadAsync(await fs.readFile(fixture));
  expect(Object.keys(zip.files).sort()).toEqual(Object.keys(original.files).sort());
  for (const name of ['sound/click.wav', 'sound/hold.wav'])
    expect(await zip.file(name).async('nodebuffer')).toEqual(await original.file(name).async('nodebuffer'));
  const manifest = JSON.parse(await zip.file('pack.json').async('text'));
  expect(manifest.groups[1].slots['audio.long'].loopFrames).toEqual([10, 500]);
  expect(manifest.groups[1].slots['audio.trace'].loopFrames).toEqual([480, 5280]);
  await page.setInputFiles('#zipInput', await download.path());
  await expect(page.locator('#packTitle')).toHaveText('测试音效');
  await expect(page.locator('#status')).toContainText('已导入');
});

test('新建资源组列出全部固定槽位，复制内置素材后跨面板撤销删除、重做，并保留扩展命名空间', async ({ page }) => {
  await page.goto('/index.html');
  await page.click('#startupUseDefaultSkinBtn');
  await settings(page);
  await page.click('#addGroup');
  await page.getByLabel('类别', { exact: true }).selectOption('lane');
  await page.getByLabel('资源组 ID').fill('track');
  await apply(page);
  await expect(page.locator('#addSlot')).toBeHidden();
  await expect(page.locator('#slotChoice option')).toHaveCount(9);
  await expect(page.locator('#slotChoice option.builtin-slot')).toHaveCount(9);
  await page.click('#exportSkinBtn');
  const track = page.locator('#dialog .export-group', { hasText: 'track' });
  await expect(track).toContainText('没有可导出的槽位');
  await expect(track.locator('input')).toBeDisabled();
  await page.click('#cancel');
  await page.locator('#slotChoice').selectOption('lane.base');
  await expect(page.locator('#properties')).toContainText('游戏内置');
  await page.getByRole('button', { name: '改用自定义素材' }).click();
  await expect(page.getByLabel('素材来源')).toHaveValue('builtin');
  await submit(page);
  await expect(page.locator('#status')).toContainText('已复制内置素材');
  await expect(page.locator('#slotChoice option.builtin-slot')).toHaveCount(8);
  await expect(page.locator('#properties')).toContainText('lane.base');
  await page.getByRole('button', { name: '恢复为内置' }).click();
  await expect(page.locator('#slotChoice option.builtin-slot')).toHaveCount(9);
  await expect(page.locator('#slotChoice')).toHaveValue('lane.base');
  await page.click('#canvasUndoBtn');
  await expect(page.locator('#slotChoice option.builtin-slot')).toHaveCount(8);
  await panel(page, 'pack');
  await page.click('#manifest');
  const manifest = JSON.parse(await page.locator('#dialog textarea').inputValue());
  manifest.extensions['test.vendor'] = { value: ['保留', 42] };
  await page.locator('#dialog textarea').fill(JSON.stringify(manifest));
  await apply(page);
  await panel(page, 'slot');
  await page.click('#groupSettings');
  await page.getByRole('button', { name: '移除资源组' }).click();
  await expect(page.locator('#groups option')).toHaveCount(9);
  await page.click('#canvasUndoBtn');
  await expect(page.locator('#groups option')).toHaveCount(10);
  await expect(page.locator('#properties')).toContainText('lane.base');
  await page.click('#canvasRedoBtn');
  await panel(page, 'pack');
  await page.click('#manifest');
  expect(JSON.parse(await page.locator('#dialog textarea').inputValue()).extensions['test.vendor']).toEqual({
    value: ['保留', 42]
  });
});

test('内置槽位可上传文件，导出时默认只勾选改动过的资源组并略过未引用素材', async ({ page }) => {
  const wav = await (await JSZip.loadAsync(await fs.readFile(fixture))).file('sound/click.wav').async('nodebuffer');
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await settings(page);
  const groupCount = await page.locator('#groups option').count();
  await page.locator('#groups').selectOption('default-audio');
  await page.locator('#slotChoice').selectOption('audio.countdown');
  await expect(page.locator('#slotChoice option:checked')).toHaveText('countdown · 内置');
  await page.getByRole('button', { name: '改用自定义素材' }).click();
  // The countdown cue has no built-in sample to copy.
  await expect(page.getByLabel('素材来源').locator('option[value="builtin"]')).toHaveCount(0);
  await page.getByLabel('素材来源').selectOption('upload');
  const chooser = page.waitForEvent('filechooser');
  await submit(page);
  await (await chooser).setFiles({ name: 'countdown.wav', mimeType: 'audio/wav', buffer: wav });
  await expect(page.locator('#status')).toContainText('已添加 sound/countdown.wav');
  await expect(page.locator('#slotChoice option:checked')).toHaveText('countdown · countdown.wav');
  const files = Number(await page.locator('#fileCount').textContent());
  await page.click('#canvasUndoBtn');
  await expect(page.locator('#slotChoice option:checked')).toHaveText('countdown · 内置');
  await expect(page.locator('#fileCount')).toHaveText(String(files - 1));
  await page.click('#canvasRedoBtn');
  await page.locator('#slotChoice').selectOption('audio.tap');
  await page.getByRole('button', { name: '恢复为内置' }).click();
  await expect(page.locator('#slotChoice option:checked')).toHaveText('tap · 内置');

  await page.click('#exportSkinBtn');
  const rows = page.locator('#dialog .export-groups .export-group');
  await expect(rows).toHaveCount(groupCount);
  const audio = rows.filter({ hasText: '默认音效' });
  await expect(audio.locator('input')).toBeChecked();
  const untouched = rows.filter({ hasText: '未改动的默认组' });
  await expect(untouched).toHaveCount(groupCount - 1);
  for (const box of await untouched.locator('input').all()) await expect(box).not.toBeChecked();
  const drop = page.locator('#dialog label', { hasText: '不导出未被引用的素材（1 个）' }).locator('input');
  await expect(drop).toBeChecked();
  const pending = page.waitForEvent('download');
  await submit(page);
  const out = await JSZip.loadAsync(await fs.readFile(await (await pending).path()));
  await expect(page.locator('#status')).toContainText('（1 个资源组）');
  const result = JSON.parse(await out.file('pack.json').async('text'));
  expect(result.groups.map(g => g.id)).toEqual(['default-audio']);
  const slots = result.groups[0].slots;
  expect(slots['audio.countdown']).toEqual({ file: 'sound/countdown.wav' });
  expect(slots['audio.tap']).toBeUndefined();
  expect(Object.keys(out.files).filter(n => n !== 'pack.json').sort()).toEqual(
    [...new Set(Object.values(slots).map(v => v.file))].sort()
  );

  // The choices stay for the next export; the shortcuts select every group or only edited ones.
  await page.click('#exportSkinBtn');
  await expect(audio.locator('input')).toBeChecked();
  await expect(rows.locator('input:checked')).toHaveCount(1);
  await page.getByRole('button', { name: '全选', exact: true }).click();
  await expect(rows.locator('input:checked')).toHaveCount(groupCount);
  await page.getByRole('button', { name: '只选已改动', exact: true }).click();
  await expect(rows.locator('input:checked')).toHaveCount(1);
  await page.getByRole('button', { name: '全不选', exact: true }).click();
  await submit(page);
  await expect(page.locator('#dialogError')).toHaveText('请至少选择一个资源组');
  await page.click('#cancel');
});

test('只导出部分资源组时同步裁掉预设引用和仅被它们使用的素材', async ({ page }) => {
  const zip = await JSZip.loadAsync(await fs.readFile(fixture));
  const m = JSON.parse(await zip.file('pack.json').async('text'));
  m.extensions = {
    'opensekai.preset': {
      name: '分组',
      categories: { audio: { groups: ['clicks', 'holds'], overrides: { 'audio.tap': null, 'audio.long': 'holds' } } }
    }
  };
  zip.file('pack.json', JSON.stringify(m));
  await page.goto('/');
  await page.setInputFiles('#zipInput', { name: 'preset.zip', mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  await expect(page.locator('#status')).toContainText('已导入 preset.zip');
  await page.click('#exportSkinBtn');
  const rows = page.locator('#dialog .export-groups .export-group');
  await expect(rows.locator('input:checked')).toHaveCount(2);
  await rows.filter({ hasText: 'holds' }).locator('input').uncheck();
  const pending = page.waitForEvent('download');
  await submit(page);
  const out = await JSZip.loadAsync(await fs.readFile(await (await pending).path()));
  expect(Object.keys(out.files).sort()).toEqual(['pack.json', 'sound/click.wav']);
  const result = JSON.parse(await out.file('pack.json').async('text'));
  expect(result.groups.map(g => g.id)).toEqual(['clicks']);
  expect(result.extensions['opensekai.preset'].categories.audio).toEqual({
    groups: ['clicks'],
    overrides: { 'audio.tap': null }
  });
});

test('错误包拒绝导入并保留当前项目', async ({ page }) => {
  const source = await fs.readFile(fixture);
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await expect(page.locator('#packTitle')).toHaveText('Atlas 默认资源包');
  for (const [modify, hint] of [
    [zip => zip.remove('pack.json'), '根目录缺少'],
    [zip => zip.file('extra.txt', 'test'), '文件类型无效'],
    [zip => zip.file('sound/click.wav', 'test'), 'RIFF WAVE'],
    [zip => zip.file('pack.json', '{"schemaVersion":1,"schemaVersion":1}'), '重复的 JSON 字段'],
    [zip => zip.remove('sound/hold.wav'), '找不到 WAV']
  ]) {
    const zip = await JSZip.loadAsync(source);
    modify(zip);
    await page.setInputFiles('#zipInput', {
      name: 'invalid.zip',
      mimeType: 'application/zip',
      buffer: await zip.generateAsync({ type: 'nodebuffer' })
    });
    await expect(page.locator('#status')).toContainText(hint);
    await expect(page.locator('#packTitle')).toHaveText('Atlas 默认资源包');
    await expect(page.locator('#canvasUndoBtn')).toBeDisabled();
  }
});

test('音效预设导出时逐字节保留原始清单', async ({ page }) => {
  const zip = await JSZip.loadAsync(await fs.readFile(fixture));
  const m = JSON.parse(await zip.file('pack.json').async('text'));
  m.extensions = {
    'opensekai.preset': {
      name: '回退空击',
      categories: {
        audio: { groups: ['clicks', 'holds'], overrides: { 'audio.tap': null } }
      }
    }
  };
  const source = '\ufeff' + JSON.stringify(m) + '\r\n';
  zip.file('pack.json', source);
  await page.goto('/');
  await page.setInputFiles('#zipInput', {
    name: 'preset.zip',
    mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#status')).toContainText('已导入 preset.zip');
  const pending = page.waitForEvent('download');
  await exportPack(page);
  const out = await JSZip.loadAsync(await fs.readFile(await (await pending).path()));
  expect(await out.file('pack.json').async('nodebuffer')).toEqual(Buffer.from(source));
});

test('未知槽位导入前确认：取消保留现状，确认后丢弃槽位、空资源组、预设引用和专用素材', async ({ page }) => {
  const zip = await JSZip.loadAsync(await fs.readFile(fixture));
  const m = JSON.parse(await zip.file('pack.json').async('text'));
  m.groups[0].slots['audio.startVoice'] = { file: 'sound/click.wav' };
  m.groups.push({ id: 'voices', category: 'audio', slots: { 'audio.clearVoice': { file: 'sound/voice.wav' } } });
  m.extensions = {
    'opensekai.preset': {
      name: '语音',
      categories: { audio: { groups: ['voices', 'clicks'], overrides: { 'audio.finishVoice': null } } }
    }
  };
  zip.file('pack.json', JSON.stringify(m));
  zip.file('sound/voice.wav', await zip.file('sound/click.wav').async('nodebuffer'));
  const pack = { name: 'voices.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) };
  await page.goto('/');
  await page.setInputFiles('#zipInput', pack);
  const dialog = page.locator('#dialog');
  await expect(dialog).toContainText('发现未知槽位');
  await expect(dialog.locator('li')).toHaveText([
    'clicks · audio.startVoice',
    'voices · audio.clearVoice',
    '音效预设 · audio.finishVoice'
  ]);
  await page.click('#cancel');
  await expect(page.locator('#status')).toContainText('已取消导入 voices.zip');
  await expect(page.locator('#startupActions')).toBeVisible();
  await page.setInputFiles('#zipInput', pack);
  await page.getByRole('button', { name: '丢弃并导入', exact: true }).click();
  await expect(page.locator('#status')).toContainText('已导入 voices.zip，已丢弃 3 个未知槽位');
  await settings(page);
  await expect(page.locator('#groups option')).toHaveCount(2);
  await expect(page.locator('#fileCount')).toHaveText('2');
  const pending = page.waitForEvent('download');
  await exportPack(page);
  const out = await JSZip.loadAsync(await fs.readFile(await (await pending).path()));
  expect(Object.keys(out.files).sort()).toEqual(['pack.json', 'sound/click.wav', 'sound/hold.wav']);
  const result = JSON.parse(await out.file('pack.json').async('text'));
  expect(result.groups.map(g => g.id)).toEqual(['clicks', 'holds']);
  expect(Object.keys(result.groups[0].slots)).toEqual(['audio.tap', 'audio.perfect']);
  expect(result.extensions['opensekai.preset'].categories.audio).toEqual({ groups: ['clicks'], overrides: {} });
});

test('切片表单与素材导入可撤销，序列可逐帧预览', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await settings(page);
  await page.locator('#groups').selectOption('default-judgment');
  await page.locator('#slotChoice').selectOption('judgment.fast');
  await page.locator('#assetDetail summary').click();
  await page.getByRole('button', { name: '调整切片与布局' }).click();
  const crop = page.getByRole('group', { name: '图片切片（像素）' });
  await crop.getByLabel('宽').fill('100');
  await apply(page);
  await expect(page.locator('#visual canvas')).toHaveJSProperty('width', 100);
  await page.click('#canvasUndoBtn');
  await expect(page.locator('#visual img')).toBeVisible();
  const oldURL = await page.locator('#visual img').getAttribute('src');
  const original = Buffer.from(
    await page.evaluate(
      async url => Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())),
      oldURL
    )
  );
  await page.setInputFiles('#assetInput', { name: 'new.png', mimeType: 'image/png', buffer: original });
  await expect(page.locator('#previewPath')).toHaveText('art/new.png');
  // The default pack's 41 files include art/next_sekai-1.png for its dynamic stage slots.
  await page.click('#canvasUndoBtn');
  await expect(page.locator('#fileCount')).toHaveText('41');
  await page.click('#canvasRedoBtn');
  await expect(page.locator('#fileCount')).toHaveText('42');
  await panel(page, 'pack');
  await page.click('#manifest');
  const m = JSON.parse(await page.locator('#dialog textarea').inputValue());
  m.groups.unshift({
    category: 'resultFx',
    id: 'fx',
    slots: {
      'resultFx.clear': {
        kind: 'sequence',
        layers: [
          {
            file: 'art/new.png',
            frames: [
              { rect: [0, 0, 80, 50], durationMs: 80 },
              { rect: [80, 0, 84, 50], durationMs: 80 }
            ]
          }
        ]
      }
    }
  });
  await page.locator('#dialog textarea').fill(JSON.stringify(m));
  await apply(page);
  await panel(page, 'slot');
  await page.locator('#groups').selectOption('fx');
  await expect(page.locator('#visual canvas')).toHaveJSProperty('width', 80);
  await page.locator('#visual button').click();
  await expect(page.locator('#visual canvas')).toHaveJSProperty('width', 84);
});

test('舞台按 LaneRoot 的局部坐标绘制，拖动与贴图编辑各占一个撤销步骤', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 32;
    const g = c.getContext('2d');
    g.fillStyle = '#ff3613';
    g.fillRect(0, 0, 128, 32);
    return c.toDataURL().split(',')[1];
  });
  const zip = new JSZip();
  zip.file('line.png', png, { base64: true });
  zip.file(
    'pack.json',
    JSON.stringify({
      schemaVersion: 1,
      packId: 'test.stage',
      version: '1',
      groups: [
        {
          id: 'lane',
          category: 'lane',
          slots: { 'lane.judgeLine': { file: 'line.png', size: [500, 50], position: [0, -228.96] } }
        }
      ]
    })
  );
  await page.setInputFiles('#zipInput', {
    name: 'stage.zip',
    mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#packTitle')).toHaveText('test.stage');
  const stage = page.locator('#gameCanvas');
  const box = await stage.boundingBox(),
    scale = Math.min(box.width / 1920, box.height / 1080);
  const cx = box.width / 2,
    cy = box.height / 2 + (0.8 * 108 + 228.96) * scale;
  const pixel = (x, y) =>
    stage.evaluate((c, [x, y]) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3), [x, y]);
  const red = [255, 54, 19];
  await expect.poll(() => pixel(cx, cy)).toEqual(red);
  await page.mouse.move(box.x + cx, box.y + cy);
  await page.mouse.down();
  await page.mouse.move(box.x + cx, box.y + cy - 120, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => pixel(cx, cy - 120)).toEqual(red);
  await page.click('#canvasUndoBtn');
  await expect.poll(() => pixel(cx, cy)).toEqual(red);
  await page.click('#canvasRedoBtn');
  await expect.poll(() => pixel(cx, cy - 120)).toEqual(red);
  await page.click('#openTextureImageEditorBtn');
  await expect(page.locator('#textureImageRgbRValue')).toBeVisible();
  await page.fill('#textureImageRgbRValue', '0');
  await expect.poll(() => pixel(cx, cy - 120)).toEqual([0, 54, 19]);
  await page.click('#textureImageApplyBtn');
  await expect(page.locator('#textureImageEditorModal')).toBeHidden();
  await expect.poll(() => pixel(cx, cy - 120)).toEqual([0, 54, 19]);
  await page.click('#canvasUndoBtn');
  await expect.poll(() => pixel(cx, cy - 120)).toEqual(red);
  await page.click('#canvasRedoBtn');
  await expect.poll(() => pixel(cx, cy - 120)).toEqual([0, 54, 19]);
  expect(errors).toEqual([]);
});

test('Atlas 谱面按 480 tick、BPM 和局部变速进入原播放器', async ({ page }) => {
  await page.goto('/');
  const score = {
    MusicScoreEventDataList: [
      { ticks: 0, eventType: 0, changeValue: 120 },
      { ticks: 480, eventType: 0, changeValue: 60 },
      { ticks: 480, eventType: 1, changeValue: 2 }
    ],
    NoteList: [
      { id: 1, ticks: 480, laneStart: 1, laneEnd: 3, category: 1, nextConnectionId: 2 },
      { id: 2, ticks: 960, laneStart: 3, laneEnd: 4, category: 0, nextConnectionId: -1 }
    ]
  };
  await page.setInputFiles('#atlasChartInput', {
    name: 'clock.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(score))
  });
  await expect(page.locator('#status')).toContainText('clock.json');
  await expect(page.locator('#startupActions')).toBeVisible();
  await expect(page.locator('#playPauseBtn')).toBeDisabled();
  await page.click('#startupUseDefaultSkinBtn');
  await expect(page.locator('#startupActions')).toBeHidden();
  expect(
    await page.evaluate(() => [
      currentBeatmap.atlasNotes[0].start,
      currentBeatmap.atlasNotes[0].end,
      currentBeatmap.atlasScroll(500, 1500)
    ])
  ).toEqual([500, 1500, 2]);
  await page.click('#playPauseBtn');
  await expect.poll(() => page.evaluate(() => getPlaybackTimeSeconds())).toBeGreaterThan(0.3);
  await page.click('#playPauseBtn');
  expect(await page.evaluate(() => isPlaying)).toBe(false);
  await page.locator('#progressRange').evaluate(input => {
    input.value = '0.5';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
  });
  expect(await page.evaluate(() => [getPlaybackTimeSeconds(), isPlaying])).toEqual([0.5, false]);
});

test('原生音符的投影和结算背景保持预制体比例', async ({ page }) => {
  await page.goto('/');
  const image = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 24;
    c.height = 24;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#be1885';
    ctx.fillRect(0, 0, c.width, c.height);
    return c.toDataURL().split(',')[1];
  });
  const zip = new JSZip();
  zip.file('sprite.png', image, { base64: true });
  zip.file(
    'pack.json',
    JSON.stringify({
      schemaVersion: 1,
      packId: 'test.projection',
      version: '1',
      groups: [
        { id: 'notes', category: 'notes', slots: { 'notes.notes_2': { file: 'sprite.png' } } },
        {
          id: 'result',
          category: 'resultFx',
          slots: { 'resultFx.background': { file: 'sprite.png', size: [108, 108] } }
        }
      ]
    })
  );
  await page.setInputFiles('#zipInput', {
    name: 'projection.zip',
    mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#packTitle')).toHaveText('test.projection');
  const score = {
    MusicScoreEventDataList: [{ eventType: 0, ticks: 0, changeValue: 120 }],
    NoteList: [{ id: 1, ticks: 960, laneStart: 2, laneEnd: 3, category: 0, nextConnectionId: -1 }]
  };
  await page.setInputFiles('#atlasChartInput', {
    name: 'pose.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(score))
  });
  await expect(page.locator('#status')).toContainText('pose.json');
  const sample = (mode, x, y) =>
    page.evaluate(
      ([mode, x, y]) => {
        const c = document.getElementById('gameCanvas');
        const scale = Math.min(c.width / 1920, c.height / 1080);
        const cx = c.width / 2 + x * scale,
          cy = c.height / 2 + y * scale;
        AtlasScene.setMode(mode, 'clear');
        AtlasScene.draw(c.getContext('2d'), c.width, c.height, mode === 'result' ? 1500 : 500);
        return AtlasScene.pick(cx, cy, c.width, c.height)?.key;
      },
      [mode, x, y]
    );
  // At scroll speed 6 a note 500 ms from the line is exponentially projected from y=5.46 toward -2.96.
  const lead = 1000 * (0.35 + 3.65 * (6 / 11) ** 1.31);
  const p = 1.06 ** ((-45 * 500) / lead);
  await expect
    .poll(() => sample('live', -3 * 1.19 * 108 * p, 108 * (-5.46 + 8.42 * p)))
    .toBe('notes.notes_2');
  // The 108px backdrop inherits a 30×15 prefab scale and covers even the corner of the playfield.
  await expect.poll(() => sample('result', -820, 460)).toBe('resultFx.background');
});

test('默认舞台按遮罩显示曲绘，无封面谱恢复空窗框', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await page.waitForFunction(
    () =>
      window.AtlasWorkspace &&
      hasCanvasBg &&
      currentBeatmap?.atlasNotes &&
      atlasJacketScene.every(layer => !layer.file || AtlasScene.image(layer.file)?.naturalWidth)
  );
  const frame = () =>
    page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const g = c.getContext('2d');
      AtlasScene.draw(g, c.width, c.height, -10000);
      return [
        [320, 126],
        [319, 283],
        [64, 164],
        [608, 209]
      ].map(([x, y]) => Array.from(g.getImageData(x, y, 1, 1).data));
    });
  await expect(page.locator('#startupActions')).toBeHidden();
  await expect.poll(async () => (await frame())[2][0]).toBeGreaterThan(0);
  const covered = await frame();
  await page.setInputFiles('#atlasChartInput', {
    name: 'empty-cover.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        NoteList: [{ id: 1, ticks: 960, laneStart: 1, laneEnd: 2, category: 0, nextConnectionId: -1 }]
      })
    )
  });
  await expect(page.locator('#status')).toContainText('empty-cover.json');
  const empty = await frame();
  expect(empty[0]).not.toEqual(covered[0]);
  expect(empty[1]).not.toEqual(covered[1]);
  expect(empty.slice(2)).toEqual(covered.slice(2));
});

test('窄屏背景保持高度裁掉两侧，宽屏从完整背景取景，中央贴图和曲绘遮罩对齐', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await page.waitForFunction(() => hasCanvasBg && canvasBgImage?.naturalWidth &&
    atlasJacketScene.flatMap(l => [l, ...[l.mask || []].flat()])
      .every(l => !l.file || AtlasScene.image(l.file)?.naturalWidth));
  const comparisons = await page.evaluate(() => {
    function frame(w, h) {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.canvas.width = w;
      ctx.canvas.height = h;
      // Capture the scene's baked background before the lane, notes and HUD are drawn.
      const draw = ctx.drawImage.bind(ctx);
      let baked;
      ctx.drawImage = (img, ...args) => {
        if (!baked && img instanceof HTMLCanvasElement)
          baked = img.getContext('2d').getImageData(0, 0, w, h);
        draw(img, ...args);
      };
      AtlasScene.draw(ctx, w, h, 0);
      return baked;
    }
    // Background2DView's jacket camera keeps its vertical field of view: a 4:3 frame is a 16:9 frame of the same
    // height without its sides, and a frame wider than 16:9 shows more of the background beside a 16:9 frame.
    return [[[720, 540], [960, 540]], [[800, 360], [640, 360]]].map(([[w, h], [rw, rh]]) => {
      const reference = frame(rw, rh);
      const expanded = frame(w, h).data;
      const dx = (w - reference.width) / 2, dy = (h - reference.height) / 2;
      let maxDifference = 0, borderColors = new Set();
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const d = (y * w + x) * 4;
          if (x < dx || x >= w - dx || y < dy || y >= h - dy) {
            borderColors.add((expanded[d] << 16) | (expanded[d + 1] << 8) | expanded[d + 2]);
            continue;
          }
          const r = ((y - dy) * reference.width + x - dx) * 4;
          for (let c = 0; c < 3; c++)
            maxDifference = Math.max(maxDifference, Math.abs(expanded[d + c] - reference.data[r + c]));
        }
      }
      return [maxDifference, borderColors.size];
    });
  });
  const [[narrow], [wideDifference, wideColors]] = comparisons;
  expect(narrow).toBeLessThanOrEqual(1);
  expect(wideDifference).toBeLessThanOrEqual(1);
  expect(wideColors).toBeGreaterThan(32);
});

test('半透明音符和按住的长条在不同分辨率逐行保持原透明度', async ({ page }) => {
  await page.goto('/');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 32;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(255,0,255,0.5)';
    g.fillRect(0, 0, 32, 32);
    return c.toDataURL().split(',')[1];
  });
  const zip = new JSZip();
  zip.file('magenta.png', png, { base64: true });
  zip.file(
    'pack.json',
    JSON.stringify({
      schemaVersion: 1,
      packId: 'test.scanlines',
      version: '1',
      groups: [
        {
          id: 'notes',
          category: 'notes',
          slots: { 'notes.notes_2': { file: 'magenta.png' }, 'notes.line.long': { file: 'magenta.png' } }
        }
      ]
    })
  );
  await page.setInputFiles('#zipInput', {
    name: 'scanlines.zip',
    mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#packTitle')).toHaveText('test.scanlines');
  const notes = [
    { id: 1, ticks: 0, laneStart: 8, laneEnd: 9, category: 1, nextConnectionId: 3 },
    { id: 2, ticks: 960, laneStart: 2, laneEnd: 3, category: 0, nextConnectionId: -1 },
    { id: 3, ticks: 2880, laneStart: 8, laneEnd: 9, category: 1, nextConnectionId: -1 }
  ];
  await page.setInputFiles('#atlasChartInput', {
    name: 'scanlines.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        MusicScoreEventDataList: [{ eventType: 0, ticks: 0, changeValue: 120 }],
        NoteList: notes
      })
    )
  });
  await expect(page.locator('#status')).toContainText('scanlines.json');
  await page.waitForFunction(() => AtlasScene.image('magenta.png')?.naturalWidth);
  const maxErrors = await page.evaluate(() => {
    return [0.67, 1.33].map(scale => {
      const c = document.createElement('canvas');
      c.width = Math.round(1920 * scale);
      c.height = Math.round(1080 * scale);
      const g = c.getContext('2d', { willReadFrequently: true });
      AtlasScene.draw(g, c.width, c.height, -10000);
      const base = g.getImageData(0, 0, c.width, c.height).data;
      AtlasScene.draw(g, c.width, c.height, 625);
      const active = g.getImageData(0, 0, c.width, c.height).data;
      const s = Math.min(c.width / 1920, c.height / 1080);
      let error = 0;
      function check(x, y) {
        const i = (Math.round(c.height / 2 + y * s) * c.width + Math.round(c.width / 2 + x * s)) * 4;
        for (let k = 0; k < 3; k++)
          error = Math.max(error, Math.abs(active[i + k] - (base[i + k] + (k === 1 ? 0 : 255)) * 0.5));
      }
      const p = 1.06 ** ((-45 * 375) / (1000 * (0.35 + 3.65 * (6 / 11) ** 1.31)));
      for (let i = -30; i < 30; i++) check(-3 * 1.19 * 108 * p, (-5.46 + 8.42 * p) * 108 + i * p);
      // Sample the upper hold, clear of the separate additive hit particles at the judgment line.
      for (let y = -290; y < -200; y += 1 / s) check((3 * 1.19 * 108 * (y / 108 + 5.46)) / 8.42, y);
      return error;
    });
  });
  for (const error of maxErrors) expect(error).toBeLessThanOrEqual(3);
});

test('取消勾选无损素材后默认包改下 AVIF 和 Opus，尺寸与时长不变，选择会记住', async ({ page }) => {
  await page.goto('/');
  // A local server defaults to the lossless originals; the web defaults to the lossy copies.
  const box = page.locator('#startupLosslessAssets');
  await expect(box).toBeVisible();
  await expect(box).toBeChecked();
  await box.uncheck();
  await page.reload();
  await expect(box).not.toBeChecked();
  const urls = [];
  page.on('request', r => {
    if (r.url().includes('/assets/atlas')) urls.push(r.url().split('/assets/')[1]);
  });
  await page.click('#startupUseDefaultSkinBtn');
  await expect(page.locator('#packTitle')).toHaveText('Atlas 默认资源包');
  expect(urls.filter(u => u.endsWith('.avif')).length).toBeGreaterThan(10);
  expect(urls.filter(u => u.endsWith('.opus'))).toHaveLength(16);
  // Only the demo chart's cover is drawn straight from the originals.
  expect(urls.filter(u => !u.startsWith('atlas-lossy/'))).toEqual(['atlas/background/demo-jacket.png']);
  const mismatched = await page.evaluate(async () => {
    const pack = await AtlasDefaultPack.build(),
      bad = [];
    for (const [path, asset] of pack.files) {
      if (path.startsWith('art/notes.line.')) continue;
      if (path.endsWith('.wav')) {
        const rice = await (await fetch('assets/atlas/' + path.replace(/\.wav$/, '.rice'))).arrayBuffer();
        const original = await AtlasArchive.asset(path, new Blob([AtlasAudioCodec.decode(rice)]));
        if (original.frames !== asset.frames || original.channels !== asset.channels) bad.push(path);
      } else {
        const image = await createImageBitmap(await (await fetch('assets/atlas/' + path.replace(/^art\//, ''))).blob());
        if (image.width !== asset.width || image.height !== asset.height) bad.push(path);
      }
    }
    return bad;
  });
  expect(mismatched).toEqual([]);
});

test('启动卡片可选谱、导入包；取消或导入失败时可继续选择', async ({ page }) => {
  await page.goto('/');
  const start = page.locator('#startupActions');
  await expect(start.getByRole('button')).toHaveCount(3);
  await expect(start).toBeVisible();
  await expect(page.locator('#exportSkinBtn')).toBeDisabled();
  await expect(page.locator('#playPauseBtn')).toBeDisabled();
  expect(await page.evaluate(() => currentBeatmap)).toBeFalsy();
  const choose = async (button, file) => {
    const pending = page.waitForEvent('filechooser');
    await start.getByRole('button', { name: button }).click();
    await (await pending).setFiles(file);
  };
  await choose(/导入谱面/, []);
  await expect(start).toBeVisible();
  await choose(/导入资源包/, { name: 'bad.zip', mimeType: 'application/zip', buffer: Buffer.from('bad') });
  await expect(page.locator('#status')).toHaveClass(/error/);
  await expect(start).toBeVisible();
  await choose(/导入资源包/, fixture);
  await expect(start).toBeHidden();
  await expect(page.locator('#exportSkinBtn')).toBeEnabled();
  await expect(page.locator('#playPauseBtn')).toBeEnabled();
  await expect(page.locator('#packTitle')).toHaveText('opensekai.sound-check');
});

test('贴图重定向到缺少 CORS 的来源时，画布仍可读取像素', async ({ page }) => {
  const image = await fs.readFile(path.resolve(__dirname, '../../assets/atlas/sprites-1.png'));
  await page.route('**/assets/atlas/sprites-1.png', route =>
    route.fulfill({
      status: 302,
      headers: { Location: 'http://localhost:8765/assets/atlas/foreign-sprite.png' }
    })
  );
  await page.route('**/foreign-sprite.png', route =>
    route.fulfill({ contentType: 'image/png', body: image })
  );
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await expect(page.locator('#startupActions')).toBeHidden();
  await page.waitForFunction(
    () => globalThis.atlasOfflineImages && AtlasScene.image('builtin:sprites-1.png')?.naturalWidth
  );
  const readable = await page.evaluate(() => {
    drawFrame();
    const canvas = document.getElementById('gameCanvas');
    return [
      AtlasScene.image('builtin:sprites-1.png').src.startsWith('data:image/png;'),
      canvas.getContext('2d').getImageData(0, 0, 1, 1).data.length
    ];
  });
  expect(readable).toEqual([true, 4]);
});

test('两套打击模板均在判定线上方发射独立粒子，回拖能还原同一帧', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await page.waitForFunction(() => AtlasScene.image('builtin:tex_note_common_all_v2.png')?.naturalWidth);
  const results = await page.evaluate(() => {
    const image = AtlasScene.image('builtin:tex_note_common_all_v2.png');
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.scale(1 / 3, 1 / 3);
    return atlasParticleSets.map(set => {
      const emitter = set['hitFx.normal.perfect.aura'].find(e => e.name === 'Particle');
      function frame(t) {
        g.clearRect(0, 0, 1920, 1080);
        AtlasHitParticles.emit(
          g,
          emitter,
          t,
          AtlasHitParticles.options(6),
          image,
          (img, rect) => ({ img, rect }),
          83
        );
        const data = g.getImageData(0, 0, 640, 360).data;
        // Count occupied regions in the air above the beam, with only its spark emitter visible.
        const cells = new Set();
        for (let y = 0; y < 260; y++)
          for (let x = 0; x < 640; x++)
            if (data[(y * 640 + x) * 4 + 3] > 2) cells.add((y >> 3) * 80 + (x >> 3));
        return { cells: cells.size, frame: canvas.toDataURL() };
      }
      const a = frame(0.09),
        b = frame(0.16),
        c = frame(0.09);
      return [a.cells, b.cells, a.frame !== b.frame, a.frame === c.frame, frame(1).cells];
    });
  });
  for (const [first, second, moving, repeatable, expired] of results) {
    expect(first).toBeGreaterThan(4);
    expect(second).toBeGreaterThan(4);
    expect([moving, repeatable, expired]).toEqual([true, true, 0]);
  }
});

test('普通和暴击 tap 的地面光晕按预制体的加权曲线增大', async ({ page }) => {
  await page.goto('/');
  const samples = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    const original = AtlasEffectSurface.draw;
    let width;
    AtlasEffectSurface.draw = (_ctx, _src, _origin, right) => {
      width = Math.hypot(...right);
      return true;
    };
    try {
      return atlasParticleSets.flatMap(set => ['normal.perfect', 'critical'].map(type => {
        const glow = set['hitFx.' + type + '.particles'].find(e => e.name === 'glow_03');
        function span(at) {
          width = 0;
          AtlasHitParticles.emit(ctx, glow, at, AtlasHitParticles.options(6), ctx.canvas,
            (img, rect) => ({ img, rect }), 83);
          return width;
        }
        // At the midpoint of this prefab's first Bezier segment the handles give
        // about 56% of its final value. The steep unweighted tangent overshoots it.
        const t0 = 0.09420395, t1 = 0.29348075;
        const midTime = t0 + (t1 - t0) * (1 + 3 * (0.021352319 + 1 - 0.75916624)) / 8;
        return span(0.01 + 0.35 * midTime) / span(0.01 + 0.35 * t1);
      }));
    } finally {
      AtlasEffectSurface.draw = original;
    }
  });
  for (const ratio of samples) expect(ratio).toBeCloseTo(0.563, 2);
});

test('持续特效跨谱面连接点保持发射时钟，滑键闪光使用谱面方向与宽度', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  const notes = [
    { id: 0, ticks: 0, laneStart: 1, laneEnd: 2, category: 1, nextConnectionId: 1 },
    { id: 1, ticks: 480, laneStart: 3, laneEnd: 4, category: 2, nextConnectionId: 2 },
    { id: 2, ticks: 960, laneStart: 5, laneEnd: 6, category: 1, nextConnectionId: -1 },
    { id: 3, ticks: 1440, laneStart: 6, laneEnd: 8, category: 3, direction: 2, nextConnectionId: -1 }
  ];
  await page.setInputFiles('#atlasChartInput', {
    name: 'fx.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ NoteList: notes }))
  });
  await expect(page.locator('#status')).toContainText('fx.json');
  await page.waitForFunction(() => AtlasScene.image('builtin:tex_note_common_all_v2.png')?.naturalWidth);
  const actual = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const g = c.getContext('2d'),
      calls = [];
    const original = AtlasHitParticles.emit;
    AtlasHitParticles.emit = (ctx, e, time, opts, ...args) => {
      if ((opts.holdBeam && e.name === 'aura') || e.name === 'flare_01')
        calls.push([opts.holdBeam, time, opts.width, opts.angle, opts.lane]);
      return original(ctx, e, time, opts, ...args);
    };
    try {
      AtlasScene.draw(g, 300, 150, 750);
      AtlasScene.draw(g, 300, 150, 1560);
    } finally {
      AtlasHitParticles.emit = original;
    }
    return calls;
  });
  expect(actual).toContainEqual([true, 0.75, 2, 0, 5]);
  expect(actual).toContainEqual([false, 0.06, 3, -Math.PI / 12, 7.5]);
});

test('隐藏长按段延续光束，图集 UV、宽滑键和重播随机遵循原版', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  const notes = [
    { id: 10, ticks: 480, category: 7, laneStart: 1, laneEnd: 2, type: 1, nextConnectionId: 11 },
    { id: 11, ticks: 720, category: 13, laneStart: 3, laneEnd: 4, nextConnectionId: 12 },
    { id: 12, ticks: 960, category: 5, laneStart: 5, laneEnd: 6, nextConnectionId: -1 },
    { id: 13, ticks: 1440, category: 3, laneStart: 0, laneEnd: 11, nextConnectionId: -1 }
  ];
  await page.setInputFiles('#atlasChartInput', {
    name: 'bursts.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ NoteList: notes }))
  });
  await expect(page.locator('#status')).toContainText('bursts.json');
  // The default pack binds the effect texture as a pack file.
  await page.waitForFunction(() => ['builtin:', 'art/'].every(
    prefix => AtlasScene.image(prefix + 'tex_note_common_all_v2.png')?.naturalWidth));
  const measured = await page.evaluate(() => {
    const c = document.createElement('canvas'), ctx = c.getContext('2d');
    const emit = AtlasHitParticles.emit, draw = AtlasEffectSurface.draw;
    const set = atlasParticleSets[0];
    const flare = set['hitFx.flick.flash'].find(e => e.name === 'flare_01');
    const sheet = set['hitFx.long.hold.aura'].find(e => e.name === 'aura');
    const opts = AtlasHitParticles.options(6);
    const atlas = AtlasScene.image('builtin:tex_note_common_all_v2.png');
    let quad;
    const holds = [], seeds = [];
    try {
      AtlasEffectSurface.draw = (_ctx, src, _pos, dx) => {
        quad = { width: Math.hypot(...dx), rect: src.rect };
        return true;
      };
      function inspect(layer, width, age = 0.125) {
        quad = null;
        opts.width = width;
        emit(ctx, layer, age, opts, atlas, (img, rect) => ({ img, rect }), 4);
        return quad;
      }
      const narrow = inspect(flare, 1), wide = inspect(flare, 12), uv = inspect(sheet, 1, 0.375).rect;
      const colors = [];
      const sparkle = set['hitFx.long.aura'].find(e => e.name === 'Particle');
      emit(ctx, sparkle, 0.06, opts, atlas, (img, rect, tint) => {
        colors.push(tint);
        return { img, rect };
      }, 4);
      AtlasHitParticles.emit = (_ctx, layer, age, options, image, tile, seed) => {
        if (options.holdBeam && layer.name === 'aura') holds.push([age, options.lane, options.width]);
        if (layer === flare) seeds.push(seed);
      };
      const frame = ms => AtlasScene.draw(ctx, c.width, c.height, ms);
      frame(875);
      const active = holds.length;
      frame(1100);
      const afterTail = holds.length;
      // A seek samples a burst. Crossing the same note on another run rerolls it.
      isPlaying = true;
      frame(1490); frame(1560); frame(1570);
      isPlaying = false;
      frame(1560); frame(1490);
      isPlaying = true;
      frame(1490); frame(1560);
      return { active, afterTail, hold: holds[0], seeds, colors, narrow, wide, uv, size: atlas.naturalWidth };
    } finally {
      isPlaying = false;
      AtlasHitParticles.emit = emit;
      AtlasEffectSurface.draw = draw;
    }
  });
  expect(measured.active).toBe(1);
  expect(measured.afterTail).toBe(1);
  expect(measured.hold).toEqual([0.375, 5, 2]);
  expect(new Set(measured.colors.map(rgb => rgb.join(','))).size).toBeGreaterThan(1);
  expect(measured.colors.every(([r, g, b]) => g > r && g > b)).toBe(true);
  expect(measured.uv[0] / measured.size).toBe(1 / 32);
  expect(measured.uv[1] / measured.size).toBe(2 / 8);
  expect(measured.narrow.width).toBeGreaterThan(0);
  expect(measured.wide.width).toBeCloseTo(measured.narrow.width, 5);
  expect(measured.seeds).toHaveLength(4);
  expect(new Set(measured.seeds.slice(0, 3)).size).toBe(1);
  expect(measured.seeds[3]).not.toBe(measured.seeds[0]);
});

test('长按星点按原版速度衰减，预热光束及时出现，滑键按等分圆弧发射', async ({ page }) => {
  await page.goto('/');
  const sample = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    const draw = AtlasEffectSurface.draw, profiles = atlasParticleSets[0];
    const opts = AtlasHitParticles.options(6);
    const cos = Math.cos(27.1 * Math.PI / 180), sin = Math.sin(27.1 * Math.PI / 180);
    let points;
    try {
      AtlasEffectSurface.draw = (_ctx, _texture, origin, dx, dy) => {
        const [x, y, z] = origin.map((v, i) => v + (dx[i] + dy[i]) / 2);
        points.push([x, y * cos - z * sin + 5.32, y * sin + z * cos - 5.86]);
        return true;
      };
      function centers(layer, age) {
        points = [];
        AtlasHitParticles.emit(ctx, layer, age, opts, ctx.canvas, () => ({}), 123);
        return points;
      }
      const spark = { ...profiles['hitFx.long.aura'].find(p => p.name === 'Particle'), fade: null };
      const heights = [0, 1, 2, 3].map(frame => centers(spark, frame / 60)[0][1]);
      const speeds = heights.slice(1).map((v, i) => (v - heights[i]) * 60);
      const beam = profiles['hitFx.long.hold.aura'].find(p => p.name === 'aura');
      const active = centers(beam, 0.125).length;
      const water = profiles['hitFx.critical.flick.flash'].find(p => p.name === 'Water_Particle_02');
      const positions = centers({ ...water, fade: null }, water.delay + water.bursts[0][0]);
      const orbit = {
        ...spark, pose: [], shape: { ...spark.shape, pos: [1, 0, 0], scale: [0, 0, 0] },
        speed: 0, velocity: [0, 1, 0], force: null, clamp: null, orbital: [0, 1, 0], speedModifier: 1.75
      };
      const orbitPoint = centers(orbit, 1 / 60)[0];
      return { active, speeds, orbitPoint, angles: positions.map(([x, , z]) => Math.atan2(-z, x) * 180 / Math.PI) };
    } finally { AtlasEffectSurface.draw = draw; }
  });
  // Unity GetParticles, sampled at 60 Hz on the long aura and critical flick flash prefabs.
  for (const [i, v] of [5.1841, 3.9017, 2.9966].entries()) expect(sample.speeds[i]).toBeCloseTo(v, 2);
  for (const [i, v] of [0.999575, 0.029167, -0.029163].entries()) expect(sample.orbitPoint[i]).toBeCloseTo(v, 5);
  expect(sample.active).toBeGreaterThan(0);
  expect(sample.angles).toHaveLength(15);
  for (const [i, angle] of sample.angles.entries()) expect((angle - i * 24 + 540) % 360 - 180).toBeCloseTo(0, 3);
});

test('相邻半透明特效贯穿斜面和近裁剪面时连续采样当前图块', async ({ page }) => {
  await page.goto('/');
  const metrics = await page.evaluate(() => {
    const sheet = document.createElement('canvas');
    sheet.width = 48;
    sheet.height = 64;
    const g = sheet.getContext('2d');
    g.fillStyle = '#00ffff';
    g.fillRect(0, 0, 48, 64);
    g.clearRect(16, 0, 16, 64);
    for (let y = 0; y < 64; y++) {
      g.fillStyle = 'rgba(255,' + Math.round(20 + (200 * (y + 0.5)) / 64) + ',0,0.5)';
      g.fillRect(16, y, 16, 1);
    }
    const src = { img: sheet, rect: [16, 0, 16, 64] };
    const results = [];
    for (const accelerated of [false, true])
      for (const tilted of [false, true]) {
        const canvas = document.createElement('canvas');
        canvas.width = 643;
        canvas.height = 376;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const scale = 0.31;
        ctx.setTransform(scale, 0, 0, scale, 16.25, 8.75);
        if (accelerated && !AtlasHitParticles.begin(ctx)) continue;
        const ax = [0.84, tilted ? 0.06 : 0, tilted ? 0.45 : 0],
          ay = [0, tilted ? 0 : 3.8, tilted ? 24 : 0];
        const center = [2, tilted ? 0 : 1.5, tilted ? 3 : 0];
        function world(u, v) {
          return center.map((n, i) => n + (u - 1.5) * ax[i] + (0.5 - v) * ay[i]);
        }
        try {
          for (let i = 0; i < 3; i++) AtlasHitParticles.quad(ctx, src, world(i + 0.5, 0.5), ax, ay, [0, 0]);
        } finally {
          if (accelerated) AtlasHitParticles.end();
        }
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let alphaError = 0,
          colorError = 0,
          blue = 0,
          count = 0;
        for (let u = 0.1; u < 2.91; u += 0.025)
          for (let v = 0.05; v < 0.96; v += 0.013) {
            const [x, y, z] = world(u, v),
              angle = (27.1 * Math.PI) / 180,
              focal = 540 / Math.tan((25 * Math.PI) / 180);
            const depth = (z + 5.86) * Math.cos(angle) - (y - 5.32) * Math.sin(angle);
            if (depth < 0.3) continue;
            const px = Math.floor(16.25 + scale * (960 + (focal * x) / depth));
            const py = Math.floor(
              8.75 +
                scale *
                  (540 - (focal * ((y - 5.32) * Math.cos(angle) + (z + 5.86) * Math.sin(angle))) / depth)
            );
            if (px < 0 || px >= canvas.width || py < 0 || py >= canvas.height) continue;
            const k = (py * canvas.width + px) * 4;
            alphaError = Math.max(alphaError, Math.abs(128 - data[k + 3]));
            colorError = Math.max(colorError, Math.abs(20 + 200 * v - data[k + 1]));
            blue = Math.max(blue, data[k + 2]);
            count++;
          }
        results.push({ alphaError, colorError, blue, count });
      }
    return results;
  });
  expect(metrics.length).toBeGreaterThanOrEqual(2);
  for (const m of metrics) {
    expect(m.count).toBeGreaterThan(1000);
    expect(m.alphaError).toBeLessThanOrEqual(2);
    expect(m.colorError).toBeLessThanOrEqual(5);
    expect(m.blue).toBe(0);
  }
});

test('原版地面闪光的边缘跨过轨道交界和判定线', async ({ page }) => {
  await page.goto('/');
  const samples = await page.evaluate(() => {
    const sheet = document.createElement('canvas');
    sheet.width = sheet.height = 256;
    const g = sheet.getContext('2d');
    g.fillStyle = 'white';
    g.fillRect(0, 0, 256, 256);
    const measurements = [];
    for (const set of atlasParticleSets)
      for (const accelerated of [false, true]) {
        const c = document.createElement('canvas');
        c.width = 960;
        c.height = 540;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.scale(0.5, 0.5);
        if (accelerated && !AtlasHitParticles.begin(ctx)) continue;
        try {
          for (const lane of [7.5, 8.5, 9.5]) {
            const options = AtlasHitParticles.options(lane);
            options.laneFloor = true;
            AtlasHitParticles.emit(
              ctx,
              set['hitFx.lane.critical'][0],
              0.055,
              options,
              sheet,
              (img, rect) => ({ img, rect }),
              83
            );
          }
        } finally {
          if (accelerated) AtlasHitParticles.end();
        }
        const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
        function alpha(lane, z) {
          const angle = (27.1 * Math.PI) / 180,
            focal = 540 / Math.tan((25 * Math.PI) / 180);
          const y = -0.01 - 5.32,
            dz = z + 5.86,
            depth = dz * Math.cos(angle) - y * Math.sin(angle);
          const px = Math.floor(0.5 * (960 + (focal * (lane - 6) * 0.84) / depth));
          const py = Math.floor(0.5 * (540 - (focal * (y * Math.cos(angle) + dz * Math.sin(angle))) / depth));
          return pixels[4 * (py * c.width + px) + 3];
        }
        for (const z of [2, 8]) {
          const inside = Array.from({ length: 57 }, (_, i) => alpha(7.1 + 0.05 * i, z));
          measurements.push([Math.min(...inside), Math.max(...inside), alpha(6.85, z), alpha(10.15, z), alpha(8.5, -0.4)]);
        }
      }
    return measurements;
  });
  expect(samples.length).toBeGreaterThanOrEqual(4);
  for (const [min, max, left, right, front] of samples) {
    // TapEffectView.FitLaneLight draws the strip a lane and a sliver wide (1.267 / 1.075 * 1.02 instead of the
    // prefab's 1.267): neighbouring lights meet without a seam and overlap at most by the sliver, where the strip
    // composites twice. Its front edge extends below z=0.
    expect(min).toBeGreaterThan(10);
    expect(max).toBeGreaterThanOrEqual(min);
    expect(max).toBeLessThanOrEqual(Math.ceil(255 - (255 - min) ** 2 / 255) + 1);
    expect([left, right, front]).toEqual([0, 0, min]);
  }
});

test('连续打击同一轨道时地面闪光从最后一次打击重新计时', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  const notes = [0, 96].map((ticks, id) => ({
    id,
    ticks,
    laneStart: 7,
    laneEnd: 8,
    category: 0,
    nextConnectionId: -1
  }));
  await page.setInputFiles('#atlasChartInput', {
    name: 'retrigger.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ NoteList: notes }))
  });
  await expect(page.locator('#status')).toContainText('retrigger.json');
  await page.waitForFunction(() => AtlasScene.image('builtin:tex_note_common_all_v2.png')?.naturalWidth);
  const calls = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    const emit = AtlasHitParticles.emit;
    const lanes = [];
    AtlasHitParticles.emit = (_ctx, emitter, time, opts) => {
      if (opts.laneFloor) lanes.push([opts.lane, Math.round(time * 1000)]);
    };
    try {
      AtlasScene.draw(ctx, 300, 150, 145);
    } finally {
      AtlasHitParticles.emit = emit;
    }
    return lanes;
  });
  expect(calls).toEqual([
    [7.5, 45],
    [8.5, 45]
  ]);
});

test('窗口和全屏只缩放所选的横屏比例，原版截图请求使用相同尺寸', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  const aspect = page.getByLabel('横屏比例');
  const stage = page.locator('#gameCanvas');
  async function check(width) {
    await expect.poll(async () => {
      const box = await stage.boundingBox();
      return Math.abs(box.width - box.height * width / 1080);
    }).toBeLessThan(1);
    const spec = await page.evaluate(() =>
      AtlasNativePreview.request({ manifest: {} }, {}, {}, false));
    expect([spec.width, spec.height]).toEqual([width, 1080]);
  }
  await check(1920);
  for (const width of [2160, 2340, 2376, 2400, 1440]) {
    await aspect.selectOption(String(width));
    await check(width);
  }
  await page.setViewportSize({ width: 780, height: 950 });
  await check(1440);
  await page.locator('#fullscreenBtn').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('stageViewport');
  await check(1440);
  await page.evaluate(() => document.exitFullscreen());
  await check(1440);
});

test('九个判定槽位各自继承原版尺寸，附加提示叠在主判定上并围绕独立轴心缩放', async ({ page }) => {
  await page.goto('/');
  const names = ['auto', 'miss', 'bad', 'good', 'great', 'perfect', 'fast', 'late', 'flickMiss'];
  const sheet = await page.evaluate(() => {
    const strip = document.createElement('canvas');
    strip.width = 9;
    strip.height = 1;
    strip.getContext('2d').fillRect(0, 0, 9, 1);
    return strip.toDataURL().split(',')[1];
  });
  const zip = new JSZip();
  const slots = Object.fromEntries(names.map((name, x) => ['judgment.' + name,
    { file: 'strip.png', rect: [x, 0, 1, 1] }]));
  Object.assign(slots['judgment.late'], { pivot: [0, 1], position: [40, 100], offset: [-2, 16] });
  zip.file('pack.json', JSON.stringify({ schemaVersion: 1, packId: 'test.judgments', version: '1',
    groups: [{ id: 'letters', category: 'judgment', slots }] }));
  zip.file('strip.png', sheet, { base64: true });
  await page.setInputFiles('#zipInput', { name: 'judgments.zip', mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  await expect(page.locator('#packTitle')).toHaveText('test.judgments');
  await page.waitForFunction(() => AtlasScene.image('strip.png')?.naturalWidth === 9);
  await page.locator('#atlasMode').selectOption('result');
  await settings(page);
  const measure = elapsed => page.evaluate(ms => {
    const stage = document.createElement('canvas');
    const c = stage.getContext('2d'), paint = c.drawImage.bind(c), glyphs = [];
    c.drawImage = (img, ...args) => {
      if (img.naturalWidth === 9 && img.naturalHeight === 1) {
        const [id, , , , x, y, w, h] = args;
        const origin = c.getTransform().transformPoint({ x, y });
        glyphs.push({ id, x: origin.x, y: origin.y, w, h });
      }
      paint(img, ...args);
    };
    AtlasScene.draw(c, 1920, 1080, currentBeatmap.atlasNotes.find(n => !n.hidden).start + ms);
    return glyphs;
  }, elapsed);
  const sizes = [[201,82], [183,82], [161,81], [217,82], [238,81], [310,81],
    [164,50], [164,50], [220.32,54]];
  for (const [id, name] of names.entries()) {
    await page.selectOption('#slotChoice', 'judgment.' + name);
    await expect(page.locator('#atlasMode')).toHaveValue('live');
    const draws = await measure(60);
    expect(draws.map(g => g.id)).toEqual(id < 6 ? [id] : [4, id]);
    const glyph = draws.at(-1);
    expect([glyph.w, glyph.h]).toEqual(sizes[id]);
    if (name === 'great') expect(glyph.x).toBeCloseTo(960 - 238 * 0.4957956);
    if (name === 'fast') expect(glyph.y).toBeCloseTo(540 + 1.17 * 108 - 74.52 - 25);
    if (name === 'late') {
      const popping = (await measure(25)).at(-1);
      expect(popping.x).toBeCloseTo(998);
      expect(popping.y).toBeCloseTo(540 + 1.17 * 108 - 116);
      expect(popping.w).toBeCloseTo(164 * 0.875);
    }
  }
  await page.click('#closeSkinEditorBtn');
  const selector = page.getByLabel('自动游玩判定');
  await expect(selector).toHaveValue('perfect');
  for (const name of ['great', 'good', 'bad', 'miss', 'auto', 'perfect']) {
    await selector.selectOption(name);
    expect((await measure(60)).map(g => g.id)).toEqual([names.indexOf(name)]);
    expect(await page.evaluate(() => AtlasScene.nativeFakePerfect()))
      .toBe(name === 'perfect' ? true : name === 'auto' ? false : null);
  }
});

test('AUTO 保留原图比例，FC 光晕使用预制体染色与加法混合', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await page.locator('#atlasAutoJudgment').selectOption('auto');
  await page.waitForFunction(() => ['sprites-1.png', 'result-1.png'].every(
    name => AtlasScene.image('art/' + name)?.naturalWidth));
  const actual = await page.evaluate(() => {
    const stage = document.createElement('canvas');
    stage.width = 640;
    stage.height = 360;
    const c = stage.getContext('2d');
    const paint = c.drawImage.bind(c);
    let auto, glow;
    c.drawImage = (image, ...args) => {
      const [x, y, w, h] = args;
      if (x === 887 && y === 1918 && w === 201 && h === 82) auto = args.slice(-2);
      if (image instanceof HTMLCanvasElement && image.width === 118 && image.height === 120) {
        const rgba = image.getContext('2d').getImageData(59, 60, 1, 1).data;
        glow = [c.globalCompositeOperation, ...rgba];
      }
      paint(image, ...args);
    };
    AtlasScene.draw(c, 640, 360, currentBeatmap.atlasNotes.find(n => !n.hidden).start + 60);
    AtlasScene.setMode('result', 'fullCombo');
    AtlasScene.draw(c, 640, 360, 1500);
    return { auto, glow };
  });
  expect(actual.auto).toEqual([201, 82]);
  expect(actual.glow[0]).toBe('lighter');
  const [, red, green, blue, alpha] = actual.glow;
  expect(alpha).toBe(255);
  expect(red).toBeGreaterThan(blue);
  expect(blue).toBeGreaterThan(green);
  expect(red).toBeLessThanOrEqual(128);
});

test('结算场景独立播放，切回打歌不会补发结算期间的打击', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  const notes = [
    { id: 0, ticks: 0, laneStart: 2, laneEnd: 3, category: 1, nextConnectionId: 1 },
    { id: 1, ticks: 960, laneStart: 2, laneEnd: 3, category: 0, nextConnectionId: -1 },
    ...[96, 192, 288].map((ticks, i) => ({
      id: i + 2,
      ticks,
      laneStart: 6,
      laneEnd: 7,
      category: 0,
      nextConnectionId: -1
    }))
  ];
  await page.setInputFiles('#atlasChartInput', {
    name: 'result.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ NoteList: notes }))
  });
  await expect(page.locator('#status')).toContainText('result.json');
  await page.waitForFunction(() => AtlasScene.image('builtin:tex_note_common_all_v2.png')?.naturalWidth);
  const actual = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    const ctx = c.getContext('2d');
    const draw = t => AtlasScene.draw(ctx, c.width, c.height, t);
    const mode = value => {
      const input = document.getElementById('atlasMode');
      input.value = value;
      input.dispatchEvent(new Event('change'));
    };
    let bursts = 0,
      clears = 0;
    const cues = [];
    const audioMethods = { ...AtlasLiveAudio },
      emit = AtlasHitParticles.emit;
    const beatmap = currentBeatmap,
      priorPlaying = isPlaying;
    try {
      AtlasHitParticles.emit = () => {
        bursts++;
      };
      AtlasLiveAudio.one = key => cues.push(key);
      // The scheduler owns live cues. Drawing another frame must never replay them.
      const plan = AtlasScene.audioScore().cues;
      const hold = plan.some(cue => cue.start === 0 && cue.end === 1 && cue.key === 'audio.long');
      const tap = plan.some(cue => cue.start === 0.1 && cue.key === 'audio.perfect');
      AtlasLiveAudio.clear = () => {
        clears++;
        audioMethods.clear();
      };
      isPlaying = true;
      draw(50);
      draw(110);
      const live = [bursts > 0, hold, tap, ...cues];
      mode('result');
      bursts = 0;
      cues.length = 0;
      draw(160);
      draw(210);
      const frame = c.toDataURL();
      currentBeatmap = {
        ...beatmap,
        atlasNotes: beatmap.atlasNotes.map(n => ({ ...n, lane: n.lane + 2, endLane: n.endLane + 2 }))
      };
      draw(160);
      draw(210);
      const sameBackdrop = frame === c.toDataURL();
      draw(1460);
      const preview = [bursts, ...cues];
      cues.length = 0;
      mode('live');
      draw(285);
      const resumed = [bursts > 0, ...cues];
      draw(305);
      draw(1980);
      draw(2000);
      draw(2020);
      return { live, preview, sameBackdrop, resumed, clears, cues };
    } finally {
      currentBeatmap = beatmap;
      isPlaying = priorPlaying;
      AtlasHitParticles.emit = emit;
      Object.assign(AtlasLiveAudio, audioMethods);
      mode('live');
    }
  });
  expect(actual.live).toEqual([true, true, true]);
  expect(actual.preview).toEqual([0, 'audio.clear']);
  expect(actual.sameBackdrop).toBe(true);
  expect(actual.resumed).toEqual([true]);
  expect(actual.clears).toBeGreaterThanOrEqual(2);
  expect(actual.cues).toEqual([]);
});

test('歌曲和结算分别归零，结算单次淡出并保持黑屏', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  const song = page.getByLabel('歌曲进度'), finish = page.getByLabel('结算进度');
  const mode = page.locator('#atlasMode'), play = page.locator('#playPauseBtn');
  async function seek(slider, seconds) {
    await slider.evaluate((el, t) => {
      el.value = t;
      el.dispatchEvent(new Event('input'));
      el.dispatchEvent(new Event('change'));
    }, seconds);
  }
  await seek(song, 2);
  await mode.selectOption('result');
  await expect(song).toBeHidden();
  await expect(finish).toBeVisible();
  await expect(finish).toHaveValue('0');
  await expect(finish).toHaveAttribute('max', '7');
  await seek(finish, 3);
  await page.locator('#atlasResult').selectOption('fullCombo');
  await expect(finish).toHaveValue('0');
  await mode.selectOption('live');
  await expect(song).toHaveValue('0');
  await expect(finish).toBeHidden();

  await play.click();
  await expect.poll(() => page.evaluate(() => getPlaybackTimeSeconds())).toBeGreaterThan(0);
  await mode.selectOption('result');
  await expect.poll(async () => Number(await finish.inputValue())).toBeGreaterThan(0);
  await play.click();
  expect(await page.evaluate(() => [audio.paused, audio.currentTime, isPlaying])).toEqual([true, 0, false]);
  const pixel = () => page.evaluate(() => {
    drawFrame();
    const { width, height } = canvas;
    return Array.from(ctx.getImageData(Math.floor(width / 3), Math.floor(height / 2), 1, 1).data);
  });
  await seek(finish, 5);
  const before = await pixel();
  expect(Math.max(...before.slice(0, 3))).toBeGreaterThan(4);
  await seek(finish, 6);
  const middle = await pixel();
  for (let channel = 0; channel < 3; channel++)
    expect(Math.abs(middle[channel] - before[channel] * 0.25)).toBeLessThanOrEqual(1);
  await seek(finish, 6.8);
  await play.click();
  await expect.poll(() => page.evaluate(() => isPlaying)).toBe(false);
  await expect(finish).toHaveValue('7');
  expect(await pixel()).toEqual([0, 0, 0, 255]);
  await expect(page.locator('#remainTimeText')).toHaveText('-00:00');

  // Finishing the song also enters the same independent presentation exactly once.
  await mode.selectOption('live');
  await seek(song, await song.evaluate(el => Number(el.max) - 0.2));
  await play.click();
  await expect(mode).toHaveValue('result');
  await expect(finish).toBeVisible();
  expect(await page.evaluate(() => audio.paused && isPlaying)).toBe(true);
});

test('通关结算按资源槽播放音效，失败结算无音效，反复绘制同一帧只触发一次', async ({ page }) => {
  const zip = await JSZip.loadAsync(await fs.readFile(fixture));
  const file = Object.keys(zip.files).find(name => name.endsWith('.wav'));
  const cues = ['clear', 'fullCombo', 'allPerfect'];
  const slots = Object.fromEntries(cues.map(cue => ['audio.' + cue, { file }]));
  zip.file('pack.json', JSON.stringify({ schemaVersion: 1, packId: 'test.results', version: '1',
    groups: [{ id: 'results', category: 'audio', slots }] }));
  await page.goto('/');
  await page.setInputFiles('#zipInput', { name: 'results.zip', mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  await expect(page.locator('#packTitle')).toHaveText('test.results');
  const played = await page.evaluate(() => {
    const cues = [], play = AtlasLiveAudio.one;
    AtlasLiveAudio.one = key => cues.push(key);
    const c = document.createElement('canvas').getContext('2d');
    try {
      for (const event of ['clear', 'fullCombo', 'allPerfect', 'lifeZero', 'failure']) {
        AtlasScene.setMode('result', event);
        isPlaying = false;
        AtlasScene.draw(c, 300, 150, 1200);
        isPlaying = true;
        for (const ms of [990, 1000, 1000, 1010]) AtlasScene.draw(c, 300, 150, ms);
      }
    } finally {
      isPlaying = false;
      AtlasLiveAudio.one = play;
    }
    return cues;
  });
  expect(played).toEqual(['audio.clear', 'audio.fullCombo', 'audio.allPerfect']);
});

test('两套点击模板的判定框宽度与轨道对齐，资源包缩放围绕命中点生效', async ({ page }) => {
  await page.goto('/');
  const bounds = await page.evaluate(() => {
    // Paint the measured 88.26-texel lane footprint in the tap base's 128px atlas cell.
    const img = document.createElement('canvas');
    img.width = img.height = 1024;
    const g = img.getContext('2d');
    g.fillStyle = 'white';
    g.fillRect(128 + (128 - 88.26) / 2, 256, 88.26, 128);
    const c = document.createElement('canvas');
    c.width = 960;
    c.height = 540;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.scale(0.5, 0.5);
    const out = [];
    for (const set of atlasParticleSets)
      for (const scale of [0.5, 1, 1.5]) {
        ctx.clearRect(0, 0, 1920, 1080);
        const e = set['hitFx.normal.perfect.aura'].find(e => e.name === 'base');
        AtlasHitParticles.emit(
          ctx,
          e,
          0.045,
          AtlasHitParticles.options(6, { scale: [scale, 1] }),
          img,
          (img, rect) => ({ img, rect }),
          83
        );
        const y = 429;
        const row = ctx.getImageData(0, y, c.width, 1).data;
        const xs = [];
        for (let i = 3; i < row.length; i += 4) if (row[i] > 15) xs.push((i - 3) / 4);
        out.push([scale, xs[0], xs.at(-1)]);
      }
    return out;
  });
  for (const [scale, left, right] of bounds) {
    const angle = 27.1 * Math.PI / 180, focal = 270 / Math.tan(25 * Math.PI / 180);
    const depth = 5.32 / (Math.sin(angle) + Math.cos(angle) * (429.5 - 270) / focal);
    const footprint = 1.8 * Math.SQRT1_2 * (88.26 / 128) * focal / depth;
    expect(Math.abs(right - left + 1 - footprint * scale)).toBeLessThanOrEqual(2);
    expect(Math.abs((right + left) / 2 - 480)).toBeLessThan(2);
  }
});

test('按原版预制体逐轨绘制上升光柱，判定线上的覆盖连续', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  const notes = [
    [0, 5, 5],
    [960, 4, 6],
    [1920, 4, 4],
    [1920, 5, 5],
    [1920, 6, 6]
  ].map(([ticks, laneStart, laneEnd], id) => ({
    id,
    ticks,
    laneStart,
    laneEnd,
    category: 0,
    type: ticks === 960 ? 1 : 0,
    nextConnectionId: -1
  }));
  await page.setInputFiles('#atlasChartInput', {
    name: 'beam.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ NoteList: notes }))
  });
  await expect(page.locator('#status')).toContainText('beam.json');
  await page.waitForFunction(() => AtlasScene.image('builtin:tex_note_common_all_v2.png')?.naturalWidth);
  const frames = await page.evaluate(() => {
    const makeCanvas = () => {
      const c = document.createElement('canvas');
      c.width = 768;
      c.height = 432;
      return c;
    };
    const stage = makeCanvas(),
      beam = makeCanvas();
    const dest = beam.getContext('2d', { willReadFrequently: true });
    dest.scale(0.4, 0.4);
    const original = AtlasHitParticles.emit;
    const drawQuad = AtlasEffectSurface.draw;
    let sheets;
    AtlasEffectSurface.draw = (ctx, src, origin, dx, down, uv) => {
      if (ctx === dest) sheets.push([origin[0] + dx[0] / 2, dx[0]]);
      return drawQuad(ctx, src, origin, dx, down, uv);
    };
    // Isolate the actual textured sheet so particles and notes cannot hide a gap.
    AtlasHitParticles.emit = (_ctx, e, ...args) => {
      if (e.name === 'aura') original(dest, e, ...args);
    };
    try {
      return [65, 110].map(age =>
        [0, 1000, 2000].map(start => {
          sheets = [];
          dest.clearRect(0, 0, 1920, 1080);
          AtlasScene.draw(stage.getContext('2d'), 768, 432, start + age);
          const pixels = dest.getImageData(0, 0, 768, 432).data;
          // Measure a lit row nearest the judgment line as the beam rises and fades.
          for (let y = 344; y >= 270; y--) {
            const row = [];
            for (let x = 0; x < 768; x++) {
              if (pixels[(y * 768 + x) * 4 + 3] <= 3) continue;
              if (!row.length || row.at(-1)[1] !== x - 1) row.push([x, x]);
              else row.at(-1)[1] = x;
            }
            if (row.length) return { sheets, row };
          }
          throw new Error('Missing tap aura');
        })
      );
    } finally {
      AtlasHitParticles.emit = original;
      AtlasEffectSurface.draw = drawQuad;
    }
  });
  for (const [single, wide, chord] of frames) {
    // TapEffectView places all three controllers independently, also on chords.
    for (const [frame, centers, width] of [
      [single, [-0.42], 0.855],
      [wide, [-1.26, -0.42, 0.42], 0.867],
      [chord, [-1.26, -0.42, 0.42], 0.855]
    ]) {
      const sorted = frame.sheets.sort((a, b) => a[0] - b[0]);
      expect(sorted).toHaveLength(centers.length);
      sorted.forEach(([center, w], i) => {
        expect(center).toBeCloseTo(centers[i], 3);
        expect(w).toBeCloseTo(width, 4);
      });
    }
    expect(wide.row).toHaveLength(1);
    expect(wide.row[0][1] - wide.row[0][0] + 1).toBeGreaterThan(145);
  }
});

test('自动判定按每条长按的 240 tick 网格计分，跳转后保持一致', async ({ page }) => {
  await page.goto('/');
  const notes = [
    [1, 480, 1, 2],
    [2, 960, 2, 3],
    [3, 2400, 0, -1],
    [4, 480, 6, 5],
    [5, 1200, 4, -1],
    [6, 480, 9, 7],
    [7, 2400, 10, -1]
  ].map(([id, ticks, category, nextConnectionId]) => ({
    id,
    ticks,
    category,
    nextConnectionId,
    laneStart: 1,
    laneEnd: 2
  }));
  await page.setInputFiles('#atlasChartInput', {
    name: 'holds.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        NoteList: notes,
        MusicScoreEventDataList: [{ ticks: 960, eventType: 0, changeValue: 60 }]
      })
    )
  });
  await expect(page.locator('#status')).toContainText('holds.json');
  expect(
    await page.evaluate(() => [
      currentBeatmap.atlasGridTotal,
      ...[0, 750, 999, 1000, 1500, 3500, 4000, 750].map(ms => currentBeatmap.atlasGridCount(ms))
    ])
  ).toEqual([8, 0, 2, 2, 3, 4, 8, 8, 2]);
});

test('双押连接线按原版着色器同时混合 RGB 和 Alpha', async ({ page }) => {
  await page.goto('/');
  const pixels = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 8;
    c.height = 6;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 8, 6);
    const line = document.createElement('canvas');
    line.width = line.height = 1;
    const tex = line.getContext('2d');
    const rgba = tex.createImageData(1, 1);
    rgba.data.set([255, 255, 255, 128]);
    tex.putImageData(rgba, 0, 0);
    // The first line lies over an opaque stage. A second chord overlaps it.
    const previousStrips = [];
    const read = ctx.getImageData.bind(ctx);
    let reads = 0;
    ctx.getImageData = (...args) => { reads++; return read(...args); };
    const strip = (x0, x1) => AtlasSpriteRaster.pairStrip(ctx, line, [0, 0, 1, 1],
      { x: x0, y: 3, h: 4 }, { x: x1, y: 3, h: 4 }, previousStrips);
    strip(1, 7);
    strip(2, 4);
    return {
      reads,
      rgba: [[0, 0], [4, 3], [7, 3], [3, 3]].map(([x, y]) => [...read(x, y, 1, 1).data])
    };
  });
  expect(pixels.reads).toBe(0);
  expect(pixels.rgba[3][3]).toBe(159);
  expect(Math.abs(pixels.rgba[3][0] - 192)).toBeLessThanOrEqual(2);
  expect(pixels.rgba[0]).toEqual([0, 0, 0, 255]);
  expect(pixels.rgba[2]).toEqual(pixels.rgba[0]);
  expect(pixels.rgba[1][3]).toBe(191);
  expect(Math.abs(pixels.rgba[1][0] - 128)).toBeLessThanOrEqual(1);
});

test('实机定帧任务传递当前预设、编辑后的素材和原始曲包', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#zipInput', fixture);
  await expect(page.locator('#packTitle')).toHaveText('opensekai.sound-check');
  const song = new JSZip();
  song.file('manifest.json', JSON.stringify({ title: '定帧测试', scoreFileName: 'score.json' }));
  const score = JSON.stringify({ NoteList: [{ id: 1, ticks: 960, category: 0, laneStart: 1, laneEnd: 2 }] });
  song.file('score.json', score);
  await page.setInputFiles('#atlasChartInput', {
    name: 'song.zip', mimeType: 'application/zip', buffer: await song.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#status')).toContainText('song.zip');
  await settings(page);
  await page.locator('#groups').selectOption('holds');
  await page.getByRole('button', { name: '编辑槽位参数' }).click();
  const area = page.locator('#dialog textarea');
  const slot = JSON.parse(await area.inputValue());
  slot.loopFrames = [10, 500];
  await area.fill(JSON.stringify(slot));
  await apply(page);
  await page.click('#closeSkinEditorBtn');
  await page.getByLabel('横屏比例').selectOption('1440');
  await page.getByLabel('自动游玩判定').selectOption('miss');
  await page.click('#fileMenuBtn');
  await page.getByRole('button', { name: '导出实机定帧任务' }).click();
  await expect(page.locator('#status')).toContainText('支持 PERFECT 和 AUTO');
  await page.getByLabel('自动游玩判定').selectOption('perfect');
  await page.click('#fileMenuBtn');
  await page.getByRole('button', { name: '导出实机定帧任务' }).click();
  await page.getByLabel('音乐时间（秒）').fill('9.150, 8.950, 9.050');
  const pending = page.waitForEvent('download');
  await apply(page);
  const zip = await JSZip.loadAsync(await fs.readFile(await (await pending).path()));
  const request = JSON.parse(await zip.file('request.json').async('string'));
  expect([request.width, request.height]).toEqual([1440, 1080]);
  expect(request.shots[0]).toMatchObject({ times: [8.95, 9.05, 9.15], fakePerfect: true, kind: 'live', package: 'song' });
  expect(request.editorPreview.categories.audio.groups[0]).toBe('holds');
  expect(request.editorPreview.noteSpeed).toBe(6);
  expect(request.editorPreview.brightness).toBe(1);
  expect(await zip.file('song/score.json').async('string')).toBe(score);
  const pack = await JSZip.loadAsync(await zip.file('pack.zip').async('uint8array'));
  const manifest = JSON.parse(await pack.file('pack.json').async('string'));
  expect(Object.values(manifest.groups.find(g => g.id === 'holds').slots)[0].loopFrames).toEqual([10, 500]);
});

test('实机帧保留返回的 PNG，拒绝缺帧与尺寸不符的报告', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    canvas.getContext('2d').fillRect(0, 0, 1, 1);
    const png = new File([await new Promise(r => canvas.toBlob(r))], 'frame.png');
    const report = width => new File([JSON.stringify({ width, height: 2, shots: [
      { ok: true, kind: 'live', file: png.name, width, height: 2, time: 1.5 }
    ] })], 'report.json');
    const data = await AtlasNativePreview.openFrames([report(2), png]);
    AtlasNativePreview.show(data);
    const img = document.querySelector('.atlas-native-frame img');
    await img.decode();
    const original = new Uint8Array(await png.arrayBuffer());
    const result = new Uint8Array(await (await fetch(img.src)).arrayBuffer());
    const errors = [];
    for (const files of [[report(2)], [report(3), png]]) {
      try { await AtlasNativePreview.openFrames(files); } catch (e) { errors.push(e.message); }
    }
    AtlasNativePreview.close();
    return [result.length === original.length && result.every((b, i) => b === original[i]), errors];
  });
  expect(result[0]).toBe(true);
  expect(result[1]).toEqual(['缺少原版截图 frame.png', '截图尺寸或格式与报告不符：frame.png']);
});

test('实机时间轴等待旧任务结束后只显示最新请求，并校验回执', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#zipInput', fixture);
  const song = new JSZip();
  song.file('manifest.json', JSON.stringify({ title: '时间轴测试', scoreFileName: 'score.json' }));
  song.file('score.json', JSON.stringify({ NoteList: [{ id: 1, ticks: 19200, category: 0, laneStart: 1, laneEnd: 2 }] }));
  await page.setInputFiles('#atlasChartInput', {
    name: 'clock.zip', mimeType: 'application/zip', buffer: await song.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#status')).toContainText('clock.zip');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    async function write(dir, name, bytes) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(bytes);
      await w.close();
    }
    await write(root, 'opensekai-timeline.txt', 'OpenSekai timeline v1');
    window.showDirectoryPicker = async () => root;
    const canvas = document.createElement('canvas');

    // Replay a response through the same file protocol as ScreenshotSession.
    window.takeTimelineRequest = async () => {
      for await (const dir of root.values()) {
        if (dir.kind !== 'directory') continue;
        for await (const f of dir.values()) {
          if (!f.name.endsWith('.ready')) continue;
          const req = JSON.parse(await (await (await dir.getFileHandle('request.json')).getFile()).text());
          if (f.name !== 'shot-' + req.editorPreview.id + '.ready') throw Error('unexpected marker');
          await dir.removeEntry(f.name);
          window.replyTimeline = async valid => {
            const frames = await dir.getDirectoryHandle('frames', { create: true });
            const { width, height } = req;
            canvas.width = width;
            canvas.height = height;
            await write(frames, 'capture.png', await new Promise(resolve => canvas.toBlob(resolve)));
            await write(frames, 'report.json', JSON.stringify({
              editorPreviewId: valid ? req.editorPreview.id : 'wrong-id', materialPackDigest: '73c7027d1512575d756b2d88cfaddb77397ba511f84d4ce93abbe6afb3fbfba3',
              width, height, shots: [{ ok: true, kind: req.shots[0].kind, time: req.shots[0].times[0],
                width, height, file: 'capture.png' }]
            }));
            await write(dir, 'request.status.json', '{"status":"done"}');
          };
          return req;
        }
      }
    };
  });
  await page.click('#fileMenuBtn');
  await page.getByRole('button', { name: '连接实机时间轴…' }).click();
  async function take() {
    let request;
    await expect.poll(async () => {
      request = await page.evaluate(() => window.takeTimelineRequest());
      return Boolean(request);
    }).toBe(true);
    return request;
  }
  const seek = ms => page.locator('#progressRange').evaluate((slider, ms) => {
    slider.value = ms / 1000;
    slider.dispatchEvent(new Event('input'));
    slider.dispatchEvent(new Event('change'));
  }, ms);
  expect((await take()).quitWhenDone).toBe(false);
  await seek(350);
  await seek(250);
  await page.evaluate(() => window.replyTimeline(true));
  const img = page.locator('.atlas-native-timeline-image');
  expect((await take()).shots[0].times).toEqual([0.25]);
  await expect(img).toHaveCount(0);
  await page.evaluate(() => window.replyTimeline(true));
  await expect(img).toBeVisible();
  await seek(100);
  expect((await take()).shots[0].times).toEqual([0.1]);
  await page.evaluate(() => window.replyTimeline(false));
  await expect(page.locator('#atlasSceneSettings')).toContainText('回执与当前请求不符');
  await expect(img).toHaveCount(0);
  await page.locator('#atlasMode').selectOption('result');
  const finish = await take();
  expect(finish.shots[0]).toMatchObject({ kind: 'finish', times: [0], finishAnimation: 'clear' });
  await page.evaluate(() => window.replyTimeline(true));
  await expect(page.locator('#atlasSceneSettings')).toContainText('末音符后 0.000 秒');
  await page.getByLabel('横屏比例').selectOption('2340');
  expect(await take()).toMatchObject({ width: 2340, height: 1080 });
  await page.evaluate(() => window.replyTimeline(true));
  await expect.poll(() => img.evaluate(el => el.naturalWidth)).toBe(2340);
  await page.click('#playPauseBtn');
  await expect(img).toHaveCount(0);

});

test('资源包贴图裁剪可局部撤回、重做和放弃，保存后可从主界面撤回', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  const open = () => page.click('#openTextureImageEditorBtn');
  const size = page.locator('#textureImageWorkingSize');
  const crop = page.locator('#textureImageCropRight');
  await open();
  const initial = await size.textContent();
  await crop.fill('2');
  await expect(size).not.toHaveText(initial);
  const changed = await size.textContent();
  await page.click('#textureImageUndoBtn');
  await expect(size).toHaveText(initial);
  await page.click('#textureImageRedoBtn');
  await expect(size).toHaveText(changed);
  await page.click('#textureImageEditorCloseBtn');
  await page.click('#textureImageUnsavedCancelBtn');
  await expect(size).toHaveText(changed);
  await page.click('#textureImageCancelBtn');
  await open();
  await expect(size).toHaveText(initial);
  await crop.fill('2');
  await page.click('#textureImageApplyBtn');
  await expect(page.locator('#textureImageEditorModal')).toBeHidden();
  await open();
  await expect(size).toHaveText(changed);
  await page.click('#textureImageCancelBtn');
  await page.click('#canvasUndoBtn');
  await open();
  await expect(size).toHaveText(initial);
  expect(errors).toEqual([]);
});

test('缺少曲包清单的 ZIP 被拒绝后，当前 Atlas 谱面仍可播放', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await expect(page.locator('#playPauseBtn')).toBeEnabled();
  const title = await page.locator('#infoBeatmapTitle').textContent();
  const invalid = new JSZip();
  invalid.file('score.json', '{}');
  await page.setInputFiles('#atlasChartInput', {
    name: 'missing-manifest.zip',
    mimeType: 'application/zip',
    buffer: await invalid.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#status')).toContainText('缺少 manifest.json');
  await expect(page.locator('#infoBeatmapTitle')).toHaveText(title);
  await page.click('#playPauseBtn');
  await expect.poll(() => page.evaluate(() => getPlaybackTimeSeconds())).toBeGreaterThan(0);
});

test('滑键按预制体宽度选图，箭头贴图和移动方向分别变换', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await expect(page.locator('#startupActions')).toBeHidden();
  const samples = [];
  for (const critical of [0, 1])
    for (const width of [1, 2, 2.5, 3, 3.5, 4, 5, 6, 8])
      for (let direction = 0; direction < 6; direction++)
        samples.push({ id: samples.length, ticks: (samples.length + 1) * 3840, laneStart: 2,
          laneEnd: 1 + width, category: direction % 2 ? 8 : 3, type: critical, direction });
  await page.setInputFiles('#atlasChartInput', {
    name: 'arrows.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ NoteList: samples }))
  });
  await expect(page.locator('#status')).toContainText('arrows.json');
  // The default pack draws its own copy of each sheet; unbound slots keep the built-in one.
  await page.waitForFunction(() => ['builtin:sprites-0.png', 'builtin:sprites-1.png', 'art/sprites-0.png', 'art/sprites-1.png']
    .every(file => AtlasScene.image(file)?.naturalWidth));
  const rows = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 270;
    const g = c.getContext('2d');
    const arrows = Object.entries(atlasBuiltinSprites).filter(([key]) => key.startsWith('v1:notes.notes_flick_arrow_'));
    let call;
    g.drawImage = function (img, x, y, w, h, dx, dy, dw, dh) {
      const ref = arrows.find(([, s]) => s.rect[0] === x && s.rect[1] === y && s.rect[2] === w &&
        s.rect[3] === h && [s.file, s.file.replace('builtin:', 'art/')].some(file => AtlasScene.image(file) === img));
      if (!ref) return;
      const m = this.getTransform();
      const pivot = m.transformPoint({ x: dx + dw / 2, y: dy + dh });
      call = { key: ref[0].split('arrow_')[1], linear: [m.a, m.b, m.c, m.d].map(v => Math.round(4 * v * 100)),
        x: pivot.x * 4, y: pivot.y * 4, height: h, alpha: this.globalAlpha };
    };
    return currentBeatmap.atlasNotes.map(n => {
      call = null;
      AtlasScene.draw(g, c.width, c.height, n.start - 125);
      return call;
    });
  });
  const span = 1000 * (0.35 + 3.65 * (6 / 11) ** 1.31);
  const p = 1.06 ** (-45 * 125 / span), travel = 2 * 108 * 0.75 * p;
  for (const [i, note] of samples.entries()) {
    const width = note.laneEnd - note.laneStart + 1;
    const dir = note.direction, slant = dir % 3 !== 0, down = dir >= 3;
    const slot = width === 2.5 ? 2 : width === 3.5 ? 4 : Math.min(width, 6);
    expect(rows[i]?.key).toBe((note.type ? 'crtcl_' : '') + '0' + slot + (slant ? '_diagonal' : ''));
    expect(rows[i].linear.map(v => v || 0)).toEqual([[2, 5].includes(dir) ? -100 : 100, 0, 0, down ? -100 : 100]);
    const x = 960 + (2 + width / 2 - 6) * 1.19 * 108 * p;
    const y = 540 - 5.46 * 108 + 8.42 * 108 * p;
    if (down) {
      const distance = 108 * 0.25 * p;
      expect(rows[i].x).toBeCloseTo(x + (dir === 4 ? 1 : dir === 5 ? -1 : 0) * distance, 4);
      expect(rows[i].y).toBeCloseTo(y - 2 * distance - rows[i].height * p, 4);
      expect(rows[i].alpha).toBeCloseTo(1 - 0.75 ** 3);
    } else {
      expect(rows[i].x).toBeCloseTo(x + (dir === 1 ? -0.5 : dir === 2 ? 0.5 : 0) * travel, 4);
      expect(rows[i].y).toBeCloseTo(y - travel * (slant ? Math.sqrt(3) / 2 : 1), 4);
    }
  }
});

test('下滑专图覆盖同宽斜箭头，撤销后恢复翻转，导出再导入保留选图', async ({ page }) => {
  await page.goto('/');
  const base = 'notes.notes_flick_arrow_04_diagonal';
  const down = base + '_down';
  const sheet = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 1;
    c.getContext('2d').fillRect(0, 0, 2, 1);
    return c.toDataURL().split(',')[1];
  });
  const zip = new JSZip();
  zip.file('arrows.png', sheet, { base64: true });
  zip.file('pack.json', JSON.stringify({ schemaVersion: 1, packId: 'test.arrows', version: '1',
    groups: [{ category: 'notes', id: 'keys', slots: { [base]: { file: 'arrows.png', rect: [0, 0, 1, 1] } } }] }));
  await page.setInputFiles('#zipInput', { name: 'keys.zip', mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  await expect(page.locator('#packTitle')).toHaveText('test.arrows');
  const chart = { name: 'flicks.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    NoteList: [4, 5].map((direction, i) => ({ id: i, ticks: (i + 1) * 3840, category: 3,
      laneStart: 2, laneEnd: 5, direction }))
  })) };
  await page.setInputFiles('#atlasChartInput', chart);
  await expect(page.locator('#status')).toContainText(chart.name);
  async function checkPreview(dedicated) {
    await page.waitForFunction(() => AtlasScene.image('arrows.png')?.naturalWidth === 2);
    const markers = await page.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d');
      c.canvas.width = 480;
      c.canvas.height = 270;
      const calls = [];
      c.drawImage = function (image, sx, sy, sw, sh, x, y, w, h) {
        if (image !== AtlasScene.image('arrows.png')) return;
        const m = this.getTransform();
        calls.push([sw, Math.sign(m.a), Math.sign(m.d), -y / h]);
      };
      for (const n of currentBeatmap.atlasNotes) AtlasScene.draw(c, 480, 270, n.start - 125);
      return calls;
    });
    expect(markers).toEqual([1, -1].map(sign => [dedicated ? 2 : 1, sign, dedicated ? 1 : -1, 1]));
  }
  await checkPreview(false);
  await settings(page);
  await expect(page.locator('#slotChoice option.builtin-slot[value$="_down"]')).toHaveCount(24);
  await page.locator('#slotChoice').selectOption(down);
  await page.getByRole('button', { name: '改用自定义素材' }).click();
  await page.getByLabel('素材来源').selectOption('file:arrows.png');
  await submit(page);
  await expect(page.locator('#properties')).toContainText(down);
  await checkPreview(true);
  await panel(page, 'pack');
  await page.click('#canvasUndoBtn');
  await checkPreview(false);
  await page.click('#canvasRedoBtn');
  await checkPreview(true);
  const pending = page.waitForEvent('download');
  await exportPack(page);
  const file = await (await pending).path();
  const output = await JSZip.loadAsync(await fs.readFile(file));
  expect(JSON.parse(await output.file('pack.json').async('text')).groups[0].slots).toEqual({
    [base]: { file: 'arrows.png', rect: [0, 0, 1, 1] }, [down]: { file: 'arrows.png' }
  });
  await page.setInputFiles('#zipInput', { name: 'edited.zip', mimeType: 'application/zip', buffer: await fs.readFile(file) });
  await expect(page.locator('#status')).toContainText('已导入 edited.zip');
  await page.setInputFiles('#atlasChartInput', chart);
  await expect(page.locator('#status')).toContainText(chart.name);
  await checkPreview(true);
});

test('长谱面前后跳转只投影当前音符，无伴奏使用播放时钟', async ({ page }) => {
  await page.goto('/');
  await page.click('#startupUseDefaultSkinBtn');
  await expect(page.locator('#startupActions')).toBeHidden();
  const result = await page.evaluate(async () => {
    const notes = Array.from({length: 20000}, (_, id) =>
      ({ id, ticks: id * 96, category: 0, laneStart: 1, laneEnd: 2, nextConnectionId: -1 }));
    notes[0].category = 9;
    notes[0].nextConnectionId = notes.length - 2;
    notes.at(-1).speedRatio = 0.00005;
    await AtlasCharts.open(new File([JSON.stringify({NoteList: notes})], 'long.json'));
    const counts = [];
    const scroll = currentBeatmap.atlasScroll;
    let hits = 0;
    currentBeatmap.atlasScroll = (...args) => { hits++; return scroll(...args); };
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 180;
    for (const time of [1400000, 100000, 1400000]) {
      hits = 0;
      seekPlayback(time / 1000);
      AtlasScene.draw(c.getContext('2d'), c.width, c.height, getPlaybackTimeSeconds() * 1000);
      counts.push(hits);
    }
    return { counts, src: audio.getAttribute('src'), seconds: getPlaybackTimeSeconds() };
  });
  expect(result.src).toBeNull();
  expect(result.seconds).toBe(1400);
  expect(result.counts[0]).toBe(result.counts[2]);
  for (const count of result.counts) {
    expect(count).toBeGreaterThan(10);
    expect(count).toBeLessThan(40);
  }
});

test('音符显示窗口按自身速度跨越停速和反向流速', async ({ page }) => {
  await page.goto('/');
  const leads = await page.evaluate(async () => {
    await AtlasCharts.open(new File([JSON.stringify({
      NoteList: [{ id: 1, category: 3, ticks: 48000, laneStart: 2, laneEnd: 3 }],
      MusicScoreEventDataList: [[9600, -1], [19200, 0], [28800, 1]].map(([ticks, changeValue]) =>
        ({ ticks, changeValue, eventType: 1 }))
    })], 'scroll.json'));
    const lead = currentBeatmap.atlasDisplayLead;
    return [lead(10700, 2000, 1, true), lead(9300, 2000, 1, false),
      lead(44250, 2000, -2, true), lead(44250, 2000, 0, true),
      lead(30500, 2000, 1, true)];
  });
  expect(leads.slice(0, 4)).toEqual([1400, 1400, 1000, 0]);
  // A short stretch after a ten-second stop can still be visible from before it.
  expect(leads[4]).toBeGreaterThanOrEqual(10500);
});

test('弯折变宽的长条在连接点连续采样，边带和引导线只混合一次', async ({ page }) => {
  await page.goto('/');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 256;
    const g = c.getContext('2d');
    for (let y = 0; y < c.height; y++) {
      g.fillStyle = `rgba(${32 + 3 * (y % 64)},0,255,0.5)`;
      g.fillRect(0, y, c.width, 1);
    }
    return c.toDataURL().split(',')[1];
  });
  const zip = new JSZip();
  zip.file('line.png', png, { base64: true });
  zip.file('pack.json', JSON.stringify({
    schemaVersion: 1, packId: 'test.hold-seams', version: '1',
    groups: [{ id: 'notes', category: 'notes', slots: { 'notes.line.long': { file: 'line.png' } } }]
  }));
  await page.setInputFiles('#zipInput', {
    name: 'line.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('#packTitle')).toHaveText('test.hold-seams');
  const notes = [
    [1, 288, 8, 8, 1, 2], [2, 720, 6, 9, 13, 3], [3, 1152, 10, 11, 3, -1],
    [4, 288, 3, 4, 9, 5], [5, 720, 1, 2, 11, 6], [6, 1152, 4, 4, 10, -1]
  ].map(([id, ticks, laneStart, laneEnd, category, nextConnectionId]) =>
    ({ id, ticks, laneStart, laneEnd, category, nextConnectionId, noteLineType: id % 2 + 1 }));
  await page.setInputFiles('#atlasChartInput', {
    name: 'joins.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ NoteList: notes }))
  });
  await expect(page.locator('#status')).toContainText('joins.json');
  await page.waitForFunction(() => AtlasScene.image('line.png')?.naturalWidth);
  const errors = await page.evaluate(() => {
    const errors = { texture: 0, borders: 0, guide: 0 };
    const span = 1000 * (0.35 + 3.65 * (1 - (scrollSpeed - 1) / 11) ** 1.31);
    for (const [w, h] of [[854, 480], [1024, 768], [1600, 900]]) {
      const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      g.canvas.width = w;
      g.canvas.height = h;
      const scale = Math.min(w / 1920, h / 1080);
      AtlasScene.draw(g, w, h, -10000);
      const base = g.getImageData(0, 0, w, h).data;
      for (const now of [95, 186, 239, 380]) {
        AtlasScene.draw(g, w, h, now);
        const active = g.getImageData(0, 0, w, h).data;
        const p = 1.06 ** (-45 * (750 - now) / span);
        const y = h / 2 + (-5.46 + 8.42 * p) * 108 * scale;
        const lane = 1.19 * 108 * p * scale;
        function check(key, x, row, color, alpha) {
          const i = (row * w + Math.floor(x)) * 4;
          for (let k = 0; k < 3; k++) {
            const expected = base[i + k] * (1 - alpha) + color[k] * alpha;
            errors[key] = Math.max(errors[key], Math.abs(active[i + k] - expected));
          }
        }
        const center = w / 2 + 2 * lane, half = 2 * lane - 5.4 * p * scale;
        for (let row = Math.floor(y) - 2; row <= Math.floor(y) + 2; row++) {
          check('texture', center, row, [127, 0, 255], 0.5);
          for (const edge of [center - half, center + half]) {
            for (let dx = -2; dx <= 2; dx++) check('borders', edge + dx, row, [127, 0, 255], 0.5);
          }
          check('guide', w / 2 - 4 * lane, row, [97, 223, 195], 129 / 255);
        }
      }
    }
    return errors;
  });
  expect(errors.texture).toBeLessThan(5);
  expect(errors.borders).toBeLessThan(5);
  expect(errors.guide).toBeLessThan(3);
});
