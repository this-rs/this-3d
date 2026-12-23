const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {build} = require('esbuild');
const {createServer} = require('node:http');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');

async function main() {
  const bundle = await build({stdin:{resolveDir:root, contents:`
    import {mountSceneV2} from './src/scene-v2.js';
    globalThis.mount = mountSceneV2;
  `}, bundle:true, write:false, format:'iife'});
  const server = createServer((req,res)=>{
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (req.url === '/') return res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'none'; script-src 'self'; base-uri 'none'"}).end('<canvas id="view"></canvas><script src="/bundle.js"></script>');
    if (req.url === '/bundle.js') return res.writeHead(200,{'Content-Type':'text/javascript'}).end(bundle.outputFiles[0].text);
    res.writeHead(404).end();
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try {
    browser = await chromium.launch({
      ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}),
      args:['--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
    });
    const origin='http://127.0.0.1:'+server.address().port;
    const page=await browser.newPage({serviceWorkers:'block'});
    await page.route('**/*', route=>{
      const url=new URL(route.request().url());
      return url.origin===origin&&['/','/bundle.js'].includes(url.pathname)?route.continue():route.abort();
    });
    await page.goto(origin);
    const rows=await page.evaluate(()=>{
      // Count real bufferSubData payloads after warming GPU buffers. Do not
      // count allocation, texture uploads or implementation-dependent FPS.
      const proto=WebGL2RenderingContext.prototype,original=proto.bufferSubData;
      let writes=[];
      proto.bufferSubData=function(target,offset,data,start,length){
        if(target===this.ARRAY_BUFFER)
          writes.push((length??(data.length-(start??0)))*data.BYTES_PER_ELEMENT);
        return original.apply(this,arguments);
      };
      const canvas=document.querySelector('#view');
      const view=mount(canvas,{version:'2',nodes:[{id:'one',primitive:{kind:'box'}}],
        effects:[{id:'puff',kind:'particles',rate:5000,lifetime:2,seed:9,emitter:'box',
          extent:[1,1,1],speed:[1,4],sizeOverLife:[.4,.15],colorOverLife:['#fff','#20e'],
          position:[0,1.5,0]}]});
      try{
        view.resize(96,72);
        view.render(0);
        const copy=document.createElement('canvas');
        copy.width=96;copy.height=72;
        const out=copy.getContext('2d',{willReadFrequently:true});
        function sample(t){
          writes=[];view.render(t);
          out.drawImage(canvas,0,0);
          const pixels=out.getImageData(0,0,96,72).data;
          const live=view.effects.objects.get('puff').userData.alive;
          return {writes:[...writes],live,pixels};
        }
        const early=sample(.02), changed=sample(.20), full=sample(2.1), empty=sample(-1), replay=sample(.02);
        const distance=(a,b)=>a.reduce((n,x,i)=>n+(Math.abs(x-b[i])>1),0);
        const hash=data=>data.reduce((h,x)=>Math.imul(h^x,16777619)>>>0,2166136261);
        return {early:early.writes,changed:changed.writes,full:full.writes,empty:empty.writes,
          replay:replay.writes,lives:[early.live,changed.live,full.live,empty.live,replay.live],
          repeatPixels:distance(early.pixels,replay.pixels),movingPixels:distance(early.pixels,changed.pixels),
          hashes:[early,changed,full,empty,replay].map(frame=>hash(frame.pixels))};
      } finally {view.dispose();proto.bufferSubData=original;}
    });
    console.log(JSON.stringify({version:browser.version(),...rows}));
    assert.deepEqual(rows.lives,[101,1001,10000,0,101]);
    // Twelve numbers each, and nothing of those that are not there.
    assert.deepEqual(rows.early,[101*48]);
    assert.deepEqual(rows.changed,[1001*48]);
    assert.deepEqual(rows.full,[10000*48]);
    assert.deepEqual(rows.empty,[]);
    assert.deepEqual(rows.replay,rows.early);
    assert.equal(rows.repeatPixels,0);
    assert.ok(rows.movingPixels>300);
  } finally {await browser?.close();await new Promise(ok=>server.close(ok));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
