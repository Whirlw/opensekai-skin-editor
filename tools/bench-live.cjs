// Usage: npm run bench:live -- <score.json> [startMs]
const {chromium} = require('playwright');
const {readFileSync} = require('node:fs');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const {createStaticServer} = require('../electron/static-server.cjs');

async function main() {
  const [file, start = '30000'] = process.argv.slice(2);
  if (!file || !Number.isFinite(Number(start))) throw new Error('Expected <score.json> [startMs]');
  const chart = JSON.parse(readFileSync(file,'utf8'));
  const root = path.resolve(__dirname,'..');
  execFileSync(process.execPath,['tools/build-live.mjs'],{cwd:root});
  const server = createStaticServer(path.join(root,'dist'),{extraAllowedPrefixes:['live/']});
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    browser = await chromium.launch({channel:'chrome',headless:true,
      args:process.platform === 'win32' ? ['--headless=new','--use-angle=d3d11'] : []});
    const page = await browser.newPage();
    await page.route('**/host.html',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Bench</title>'}));
    await page.goto('http://127.0.0.1:'+server.address().port+'/live/host.html');
    const measurements=await page.evaluate(async({chart,start})=>{
      const {createAtlasLive}=await import('./atlas-live.js');
      const live=await createAtlasLive({chart,scrollSpeed:10.4});
      const c=new OffscreenCanvas(1920,1080).getContext('2d');
      const gl=new OffscreenCanvas(1,1).getContext('webgl');
      gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1920,1080,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      const stats=values=>{
        values.sort((a,b)=>a-b);
        return {medianMs:+values[Math.floor(values.length/2)].toFixed(2),p95Ms:+values[Math.ceil(values.length*.95)-1].toFixed(2)};
      };
      const results={notes:live.notes.length,audioCues:live.audioCues().length,startMs:start,samples:120};
      for (const name of ['promo','all']) {
        const options=name==='all'?{}:{layers:{background:false,jacket:false,combo:false,hud:false}};
        const draws=[], uploads=[];
        for(let i=-6;i<120;i++){
          // Six warm-up samples then fifteen 60 Hz frames with eight subframes each.
          const t0=performance.now();live.draw(c,start+i*1000/480,options);const t1=performance.now();
          gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,c.canvas);gl.finish();
          if(i>=0){draws.push(t1-t0);uploads.push(performance.now()-t0);}
        }
        results[name]={draw:stats(draws),withTextureUpload:stats(uploads)};
      }
      live.dispose();gl.getExtension('WEBGL_lose_context')?.loseContext();return results;
    },{chart,start:Number(start)});
    console.log(JSON.stringify(measurements,null,2));
  } finally { await browser?.close();server.closeAllConnections();server.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
