const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {build} = require('esbuild');
const {createServer} = require('node:http');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');

async function main() {
  const {createAssetCatalog,POSITION_MORPH_PROFILE} = await import('../src/asset-catalog.js');
  const {cookLevelPack,loadPackedLevel,POSITION_MORPH_LEVEL_PACK_FORMAT} = await import('../authoring/level-pack.js');
  const {leafAsset} = await import('../test/fixtures/rig-glb.mjs');
  const source = leafAsset(2,true,false,{animatedMorph:false});
  const catalog = await createAssetCatalog([source],{},POSITION_MORPH_PROFILE);
  const scene = {version:'2',camera:{kind:'orthographic',position:[0,3,8],target:[0,.5,0],
    left:-3,right:3,bottom:-1.6,top:1.6},
    nodes:[{id:'one',asset:'leaf',position:[-2,0,0]},{id:'two',asset:'leaf',position:[1,0,0]}]};
  const options = {format:POSITION_MORPH_LEVEL_PACK_FORMAT};
  const text = await cookLevelPack([{id:'pair',document:{format:'this.world/1',scene,simulation:{}}}],{assetCatalog:catalog,...options});
  const admitted = await loadPackedLevel(text,'pair',options);
  const wire = {scene:admitted.document.scene, records:admitted.assetCatalog.list().map(({id})=>{
    const {sha256,license,provenance}=admitted.assetCatalog.metadata(id);
    return {id,sha256,license,provenance,bytes:Array.from(new Uint8Array(admitted.assetCatalog.read(id)))};
  })};
  const bundle = await build({stdin:{resolveDir:root, contents:`
    import {mountSceneV2WithAssets} from './src/scene-v2.js';
    import {createAssetCatalog,POSITION_MORPH_PROFILE} from './src/asset-catalog.js';
    import {setAssetMorphWeights} from './src/asset-animation.js';
    globalThis.mount = async (canvas,scene,records) => mountSceneV2WithAssets(canvas,scene,{
      assetCatalog:await createAssetCatalog(records.map(r=>({...r,bytes:Uint8Array.from(r.bytes)})),{},POSITION_MORPH_PROFILE),
    });
    globalThis.setWeights = setAssetMorphWeights;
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
    const rows=await page.evaluate(async ({scene,records})=>{
      const canvas=document.querySelector('#view');
      const view=await globalThis.mount(canvas,scene,records);
      try{
        const W=240,H=128;
        view.resize(W,H,1);
        const copy=document.createElement('canvas');
        copy.width=W;copy.height=H;
        const out=copy.getContext('2d',{willReadFrequently:true});
        const a=view.objects.get('one'), b=view.objects.get('two');
        const snap=()=>{view.render(0);out.drawImage(canvas,0,0);return out.getImageData(0,0,W,H).data;};
        const diff=(p,q,side)=>p.reduce((hits,x,i)=>{
          const left=(Math.floor(i/4)%W)<W/2;
          return hits+(left===side&&Math.abs(q[i]-x)>1?1:0);
        },0);
        globalThis.setWeights(a,{bow:.25});globalThis.setWeights(b,{bow:.75});
        const first=snap();
        globalThis.setWeights(a,{bow:0});
        const cut=snap();
        globalThis.setWeights(a,{bow:.25});
        const replay=snap();
        return {changedLeft:diff(first,cut,true),changedRight:diff(first,cut,false),
          replayLeft:diff(first,replay,true),replayRight:diff(first,replay,false),
          weights:[a,b].map(root=>root.getObjectByName('Sheet').morphTargetInfluences[0])};
      } finally {view.dispose();}
    },wire);
    console.log(JSON.stringify({version:browser.version(),...rows}));
    assert.ok(rows.changedLeft>30);
    assert.equal(rows.changedRight,0);
    assert.equal(rows.replayLeft,0);
    assert.equal(rows.replayRight,0);
    assert.deepEqual(rows.weights,[.25,.75]);
  } finally {await browser?.close();await new Promise(ok=>server.close(ok));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
