const {test, expect} = require('@playwright/test');
const {createStaticServer} = require('../../electron/static-server.cjs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const JSZip = require('../../vendor/jszip.min.js');
const root = path.resolve(__dirname,'../..');
let server, base;
if (process.platform === 'win32') test.use({launchOptions:{args:['--use-angle=d3d11']}});

test.beforeAll(async () => {
  execFileSync(process.execPath, ['tools/build-live.mjs'], {cwd:root});
  server = createStaticServer(path.join(root,'dist'), {extraAllowedPrefixes:['live/']});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/live/';
});
test.afterAll(async () => { server?.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
const chart = {MusicScoreEventDataList:[{eventType:0,ticks:0,changeValue:120},{eventType:1,ticks:480,changeValue:1.5}],
  NoteList:[[0,480,1,2,0,-1],[1,480,8,9,3,-1],[2,720,3,5,1,3],[3,1008,6,8,13,4],
    [4,1248,4,6,3,-1],[5,960,8,9,4,-1],[6,1536,4,6,0,-1]].map(([id,ticks,laneStart,laneEnd,category,nextConnectionId])=>
    ({id,ticks,laneStart,laneEnd,category,nextConnectionId,direction:category===3?2:0,type:id===5?1:0}))};

async function boot(page) {
  // No editor HTML or boot script is loaded. Watch for forbidden work even during import.
  await page.route('**/live/host.html', route => route.fulfill({contentType:'text/html',body:'<!doctype html><title>host</title>'}));
  await page.goto(base+'host.html');
  await page.evaluate(async ({base,chart})=>{
    const forbidden = () => {throw Error('Used editor DOM, audio, animation clock or global listener')};
    const originals=[window.Audio, window.requestAnimationFrame, window.addEventListener, document.getElementById, document.querySelector];
    window.Audio=window.requestAnimationFrame=window.addEventListener=document.getElementById=document.querySelector=forbidden;
    try {
      const module=await import(base+'atlas-live.js');
      window.factory=module.createAtlasLive; window.order=module.liveLayerOrder;
      window.input=chart; window.live=await factory({assetsBase:base,chart:JSON.stringify(chart),scrollSpeed:9});
    } finally {
      [window.Audio, window.requestAnimationFrame, window.addEventListener, document.getElementById, document.querySelector]=originals;
    }
    window.layer = name => Object.fromEntries(order.map(k=>[k,k===name]));
    window.context = (w=384,h=216) => new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true});
    window.bytes = c => c.getImageData(0,0,c.canvas.width,c.canvas.height).data;
    window.maxDiff = (a,b) => {let max=0;for(let i=0;i<a.length;i++)max=Math.max(max,Math.abs(a[i]-b[i]));return max};
  },{base,chart});
}
test('独立模块同步解码并在交错、回拖和亚帧取样时逐像素复现',async({page})=>{
  await boot(page);
  const late=[];
  page.on('request',r=>late.push(r.url()));
  const values=await page.evaluate(()=>{
    const c=context(), times=[-50,375.25,499.125,500,516.7,560.1,751.25,822.3,1010,1330.5];
    const sample=t=>{live.draw(c,t);return bytes(c)};
    const refs=times.map(sample);
    let delta=0;
    for(const t of [...times].reverse().concat(times,times)) {
      sample(t+1);
      delta=Math.max(delta,maxDiff(refs[times.indexOf(t)],sample(t)));
    }
    const motion=maxDiff(refs[1],refs[2]);
    const result=t=>{live.drawResult(c,t,'allPerfect');return bytes(c)};
    const image=result(3400);result(5800);
    return {delta,motion,result:maxDiff(image,result(3400)),cues:live.audioCues(),notes:live.notes.length};
  });
  expect(values.delta).toBe(0);expect(values.result).toBe(0);expect(values.motion).toBeGreaterThan(0);
  expect(values.cues.some(c=>c.key==='audio.long'&&c.end>c.start)).toBe(true);
  expect(values.notes).toBe(6);expect(late).toEqual([]);
});
test('透明层、封面、普通粒子和加色光可在任意背景重组',async({page})=>{
  await boot(page);
  const values=await page.evaluate(async()=>{
    const tile=context(32,32); tile.fillStyle='magenta';tile.fillRect(0,0,32,32);
    const jacket=await createImageBitmap(tile.canvas);
    const compositor=await factory({assetsBase:'./',chart:input,jacket});
    const c=context(), all=context(), part=context(), t=563.75;
    compositor.draw(all,t);
    for (const key of order) {
      if (key==='effects') compositor.renderLayers(384,216,t,{layers:layer(key)},(plate,k,blend)=>{
        c.globalCompositeOperation=blend;c.drawImage(plate,0,0);
      });
      else {compositor.draw(part,t,{layers:layer(key)});c.globalCompositeOperation='source-over';c.drawImage(part.canvas,0,0);}
    }
    const delta=maxDiff(bytes(c),bytes(all));
    let light=0,normal=0;
    for(const g of [c,all]){g.globalCompositeOperation='source-over';g.fillStyle='#234567';g.fillRect(0,0,384,216);}
    compositor.draw(all,t,{layers:layer('effects'),clear:false});
    compositor.renderLayers(384,216,t,{layers:layer('effects')},(plate,k,blend)=>{
      const b=bytes(plate.getContext('2d'));let sum=0;for(let i=3;i<b.length;i+=4)sum+=b[i];
      if(blend==='lighter')light=sum;else normal=sum;
      c.globalCompositeOperation=blend;c.drawImage(plate,0,0);
    });
    const onColor=maxDiff(bytes(c),bytes(all));
    compositor.draw(c,-3000,{layers:layer('jacket')});const pixels=bytes(c);
    const coverage=pixels.some((v,i)=>i%4===3&&v>0), corner=pixels[3];
    compositor.draw(c,-3000,{layers:layer('effects')});const empty=bytes(c).every(v=>v===0);
    compositor.dispose();jacket.close();return {delta,onColor,light,normal,coverage,corner,empty};
  });
  expect(values.delta).toBeLessThanOrEqual(1);expect(values.onColor).toBeLessThanOrEqual(1);
  expect(values.light).toBeGreaterThan(0);expect(values.normal).toBeGreaterThan(0);
  expect(values.coverage&&values.empty).toBe(true);expect(values.corner).toBe(0);
});
async function pack(page,color) {
  const png=await page.evaluate(color=>{const c=document.createElement('canvas');c.width=354;c.height=186;
    const g=c.getContext('2d');g.fillStyle=color;g.fillRect(55,78,244,30);return c.toDataURL().split(',')[1]},color);
  const z=new JSZip();z.file('head.png',png,{base64:true});
  z.file('pack.json',JSON.stringify({schemaVersion:1,packId:'test.live',version:'1',groups:[
    {id:'keys',category:'notes',slots:{'notes.notes_2':{file:'head.png'}}}]}));
  return z.generateAsync({type:'base64'});
}
test('notePose 与 1080p 变速谱面可见贴图中心一致，4K 可直接画到目标',async({page})=>{
  await boot(page);const skin=await pack(page,'#ff00ff');
  const value=await page.evaluate(async skin=>{
    const chart=structuredClone(input);chart.NoteList=[
      {id:1,ticks:480,laneStart:1,laneEnd:3,category:0,speedRatio:0.8,nextConnectionId:-1},
      {id:2,ticks:1920,laneStart:7,laneEnd:8,category:0,speedRatio:1.2,nextConnectionId:-1}];
    const l=await factory({assetsBase:'./',chart,pack:Uint8Array.from(atob(skin),c=>c.charCodeAt(0)).buffer,scrollSpeed:8});
    const c=context(1920,1080);let error=0;
    for(const n of l.notes)for(const before of [0,100,300]){
      const t=n.start-before,p=l.notePose(n,t);if(!p.visible)throw Error('missing head');
      l.draw(c,t,{layers:layer('notes')});const b=bytes(c);let x0=1920,x1=-1,y0=1080,y1=-1;
      for(let y=0;y<1080;y++)for(let x=0;x<1920;x++){
        const i=(1920*y+x)*4;
        if(b[i+3]>16&&b[i]>240&&b[i+2]>240){
          x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
        }
      }
      if(x1<0)throw Error('empty render');
      error=Math.max(error,Math.abs((x0+x1+1)/2-p.x),Math.abs((y0+y1+1)/2-p.y));
    }
    const g=context(3840,2160);l.draw(g,2000,{layers:layer('notes')});
    const hi=l.notePose(l.notes[1],2000);
    return {error,alpha:g.getImageData(2*hi.x,2*hi.y,1,1).data[3],approach:l.geometry.approach(0)};
  },skin);
  expect(value.error).toBeLessThanOrEqual(2);expect(value.alpha).toBeGreaterThan(200);expect(value.approach).toBe(1);
});
test('两种 ZIP 皮肤交替取帧与单独绘制一致，释放实例互不影响',async({page})=>{
  await boot(page);const skins=[await pack(page,'red'),await pack(page,'lime')];
  const value=await page.evaluate(async skins=>{
    const c=context();const opts=skins.map(s=>({chart:input,assetsBase:'./',pack:new Blob([Uint8Array.from(atob(s),c=>c.charCodeAt(0))]),scrollSpeed:7}));
    const times=[455,532.5,781];const sample=(l,t)=>{l.draw(c,t);return bytes(c)};
    const refs=[];for(const o of opts){const l=await factory(o);refs.push(times.map(t=>sample(l,t)));l.dispose();}
    const [a,b]=await Promise.all(opts.map(factory));let delta=0;
    for(let i=2;i>=0;i--)for(const [j,l] of [a,b].entries())delta=Math.max(delta,maxDiff(sample(l,times[i]),refs[j][i]));
    a.dispose();a.dispose();delta=Math.max(delta,maxDiff(sample(b,times[1]),refs[1][1]));b.dispose();
    return {delta,different:maxDiff(refs[0][0],refs[1][0])};
  },skins);
  expect(value.delta).toBe(0);expect(value.different).toBeGreaterThan(0);
});

test('宣传片 entities 格式保留 BPM、偏移、浮点宽度、长条引用和局部变速',async({page})=>{
  await boot(page);
  const result=await page.evaluate(async()=>{
    const entity=(archetype,fields,name)=>({archetype,name,data:Object.entries(fields).map(([name,value])=>
      typeof value==='string'?{name,ref:value}:{name,value})});
    const source={bgmOffset:0.125,entities:[
      entity('#BPM_CHANGE',{'#BEAT':0,'#BPM':120}),entity('#TIMESCALE_GROUP',{first:'s'},'slow'),
      entity('#TIMESCALE_CHANGE',{'#BEAT':0,'#TIMESCALE':0.5,'#TIMESCALE_GROUP':'slow'},'s'),
      entity('NormalHeadTapNote',{'#BEAT':2,lane:-2,size:1.25,next:'tail',connectorEase:8},'head'),
      entity('NormalTailFlickNote',{'#BEAT':4,lane:1,size:1.5,activeHead:'head',direction:2},'tail'),
      entity('CriticalTraceNote',{'#BEAT':4,lane:3,size:0.75,'#TIMESCALE_GROUP':'slow'})]};
    const l=await factory({chart:source,scrollSpeed:10.4});const [head,tail,trace]=l.notes;
    const fast=l.notePose(tail,1925),slow=l.notePose(trace,1925),held=l.notePose(head,1625);
    const data={head,tail,trace,slow:slow.scale,fast:fast.scale,held:held.visible,cues:l.audioCues()};
    l.dispose();return data;
  });
  expect(result.head).toMatchObject({start:1125,end:2125,width:2.5,holdRole:'head'});
  expect(result.tail).toMatchObject({kind:'flick',direction:2,holdRole:'tail'});
  expect(result.trace).toMatchObject({critical:true,width:1.5,kind:'trace'});
  expect(result.slow).toBeGreaterThan(result.fast);expect(result.held).toBe(true);
  expect(result.cues).toContainEqual({key:'audio.long',start:1.125,end:2.125});
});

test('伤害键在目标拍退场，同拍普通键独立出声和显示反馈', async ({page}) => {
  await boot(page);
  const result = await page.evaluate(async () => {
    const entity = (archetype, lane) => ({archetype, data: [
      {name:'#BEAT', value:2}, {name:'lane', value:lane}, {name:'size', value:1}]});
    const tap = entity('NormalTapNote', -2), hazard = entity('DamageNote', 3);
    const make = (...entities) => factory({chart:{entities}});
    const single = await make(tap), mixed = await make(tap, hazard), avoided = await make(hazard);
    const c = context(), n = avoided.notes[0];
    function sample(l, t, key) { l.draw(c, t, {layers:layer(key)}); return bytes(c); }
    const before = sample(avoided, 976, 'notes');
    const approach = avoided.notePose(n, 976);
    const scale = c.canvas.height / 1080;
    const col = Math.round(approach.anchorX * scale);
    let solidRows = 0;
    for (let y = 0; y < c.canvas.height; y++)
      if (before[4 * (y * c.canvas.width + col) + 3] > 180) solidRows++;
    const override = entity('DamageNote', 0);
    override.data.push({name:'effectKind', value:3});
    const audible = await make(override);
    const middle = mixed.notes.find(note => note.kind === 'damage');
    const pose = avoided.notePose(n, 999);
    const result = {cues:avoided.audioCues(), mixedCues:mixed.audioCues(), kind:middle.kind,
      // Unity's 354×186 Damage sprite has 44 solid rows at its center, plus a translucent glow.
      thin:Math.abs(solidRows - 44 * approach.scale * scale) <= 1,
      override:audible.audioCues(),
      purple:before.some((v, i) => i % 4 === 0 && before[i+3] > 180 && before[i+2] > before[i+1] && v > before[i+1]),
      visible:pose.visible, retired:!avoided.notePose(n, 1000).visible,
      after:avoided.notePose(n, 1020).anchorY > avoided.geometry.judgeY,
      empty:['effects','judgment','notes'].every(k => sample(avoided, 1020, k).every(v => v === 0)),
      combo:sample(avoided, 1020, 'combo').some(v => v !== 0),
      same:['effects','judgment'].every(k => !maxDiff(sample(mixed, 1050, k), sample(single, 1050, k)))};
    for (const l of [single, mixed, avoided, audible]) l.dispose();
    return result;
  });
  expect(result).toEqual({cues:[], mixedCues:[{key:'audio.perfect', start:1}], kind:'damage',
    thin:true, purple:true, visible:true, retired:true, after:true, empty:true, combo:true, same:true,
    override:[{key:'audio.flick', start:1}]});
});

test('长条端点、条身和持续粒子分别取色，分类可往返内置美术', async ({page}) => {
  await boot(page);
  const skin = await pack(page, 'magenta');
  const result = await page.evaluate(async skin => {
    const c = context();
    const sample = (l, t, k) => { l.draw(c, t, {layers:layer(k)}); return bytes(c); };
    const make = (style, segmentKind) => {
      const entities = ['NormalHeadTapNote', 'NormalTailReleaseNote'].map((archetype, i) => ({
        archetype, name:i ? 'tail' : 'head', data:[
          {name:'#BEAT', value:i ? 5 : 2}, {name:'lane', value:0}, {name:'size', value:1.5},
          {name:'style', value:style}, {name:'segmentKind', value:segmentKind},
          i ? {name:'activeHead', ref:'head'} : {name:'next', ref:'tail'}]}));
      return factory({chart:{entities}});
    };
    const blue = await make(4, 14), green = await make(3, 13), split = await make(3, 14);
    const matches = (a,b,t,k) => !maxDiff(sample(a,t,k), sample(b,t,k));
    const checks = [matches(split,green,950,'notes'), !matches(blue,green,950,'notes'),
      matches(split,blue,1400,'holds'), !matches(blue,green,1400,'holds'),
      matches(split,blue,2100,'effects'), !matches(blue,green,2100,'effects'),
      !matches(blue,green,1040,'effects')];
    for (const l of [blue,green,split]) l.dispose();
    for (const [style,kind] of [[9,1],[0,19]]) {
      try { (await make(style,kind)).dispose(); checks.push(false); }
      catch (err) { checks.push(/Unsupported NextRUSH/.test(err.message)); }
    }
    const packed = await factory({chart:input, scrollSpeed:9, pack:Uint8Array.from(atob(skin), v => v.charCodeAt(0))});
    const custom = sample(packed,485,'notes');
    packed.setGroup('notes',null);
    checks.push(matches(packed,live,485,'notes'), !!maxDiff(custom,sample(packed,485,'notes')));
    packed.setGroup('notes','keys');
    checks.push(!maxDiff(custom,sample(packed,485,'notes')));
    packed.dispose();
    return checks;
  },skin);
  expect(result).toEqual(Array(result.length).fill(true));
});

test('NextRUSH 缓动、附着点、隐藏节点连击和手写同按线与游戏一致', async ({page}) => {
  await boot(page);
  const result = await page.evaluate(async () => {
    const entity = (archetype, fields, name) => ({archetype, name, data:Object.entries(fields).map(([name, value]) =>
      typeof value === 'string' ? {name, ref:value} : {name, value})});
    const hold = (ease, extra = []) => [
      entity('NormalHeadTapNote', {'#BEAT':2, lane:-4, size:1, connectorEase:ease, next:'t'}, 'h'),
      entity('NormalTailReleaseNote', {'#BEAT':4, lane:4, size:1, activeHead:'h'}, 't'),
      entity('Connector', {head:'h', tail:'t', activeHead:'h', activeTail:'t', segmentHead:'h', segmentTail:'t'}), ...extra];
    const make = entities => factory({chart:{entities}});
    const checks = {};
    // connectorEase 2 is in (quad), 3 out: a quarter of the way the head is 1/16 and 7/16 across.
    for (const [ease, k] of [[1, .25], [2, .0625], [3, .4375]]) {
      const l = await make(hold(ease)), head = l.notes.find(n => n.holdRole === 'head');
      const at = l.notePose(head, 1250).anchorX, from = l.notePose(head, 1000).anchorX;
      const to = l.notePose(l.notes.find(n => n.holdRole === 'tail'), 2000).anchorX;
      checks['ease' + ease] = Math.abs((at - from) / (to - from) - k) < 0.02;
      l.dispose();
    }
    // An attached tick lies on the eased connector whatever lane it was written with.
    const attached = await make(hold(2, [entity('NormalTickNote', {'#BEAT':3, lane:5, size:3, isAttached:1, attachHead:'h', attachTail:'t'})]));
    const free = await make(hold(2, [entity('NormalTickNote', {'#BEAT':3, lane:-2, size:1})]));
    const tickOf = l => l.notes.find(n => n.start === 1500 && n.holdRole !== 'head');
    checks.attached = Math.abs(attached.notePose(tickOf(attached), 1400).anchorX - free.notePose(tickOf(free), 1400).anchorX) < 0.5;
    // A hidden tick is judged: one more combo after it, nothing drawn before it.
    const c = context(), sample = (l, t, k) => { l.draw(c, t, {layers:layer(k)}); return bytes(c); };
    const plain = await make(hold(1)), hidden = await make(hold(1, [entity('TransientHiddenTickNote', {'#BEAT':3, isAttached:1, attachHead:'h', attachTail:'t'})]));
    checks.hiddenBefore = !maxDiff(sample(plain, 1450, 'combo'), sample(hidden, 1450, 'combo'));
    checks.hiddenAfter = !!maxDiff(sample(plain, 1550, 'combo'), sample(hidden, 1550, 'combo'));
    checks.hiddenNotes = !maxDiff(sample(plain, 1450, 'notes'), sample(hidden, 1450, 'notes'));
    // Authored SimLines replace the automatic one at their beat.
    const chord = [-4, 0, 4].map((lane, i) => entity('NormalTapNote', {'#BEAT':2, lane, size:1}, 'n' + i));
    const sim = (a, b) => entity('SimLine', {left:a, right:b});
    const auto = await make(chord), wide = await make([...chord, sim('n0', 'n2')]), short = await make([...chord, sim('n0', 'n1')]);
    checks.simSame = !maxDiff(sample(auto, 900, 'notes'), sample(wide, 900, 'notes'));
    checks.simShort = !!maxDiff(sample(auto, 900, 'notes'), sample(short, 900, 'notes'));
    for (const l of [attached, free, plain, hidden, auto, wide, short]) l.dispose();
    for (const [name, entities] of [['across', [...chord, entity('NormalTapNote', {'#BEAT':3, lane:0, size:1}, 'late'), sim('n0', 'late')]],
      ['skip', [...chord, entity('#TIMESCALE_CHANGE', {'#BEAT':0, '#TIMESCALE':1, '#TIMESCALE_SKIP':1})]]]) {
      try { (await make(entities)).dispose(); checks[name] = false; }
      catch (err) { checks[name] = /Unsupported NextRUSH/.test(err.message); }
    }
    return checks;
  });
  expect(result).toEqual(Object.fromEntries(Object.keys(result).map(k => [k, true])));
  expect(Object.keys(result).length).toBe(11);
});
