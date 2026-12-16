const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {resolve,sep} = require('node:path');
const root=resolve(__dirname,'..');
const imports={
  three:'/dep/three/build/three.module.js',
  'three/addons/':'/dep/three/examples/jsm/',
  '@dimforge/rapier3d-compat':'/dep/rapier/dist/rapier.mjs',
};
const html='<meta charset=utf-8><canvas id=view></canvas><script type=importmap>'+JSON.stringify({imports})+'</script>';
async function main(){
  const server=createServer(async(req,res)=>{
    if(req.method!=='GET')return res.writeHead(405).end();
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if(path==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end(html);
    const entries=[['/src/',resolve(root,'src')],['/dep/three/',resolve(root,'node_modules/three')],['/dep/rapier/',resolve(root,'node_modules/@dimforge/rapier3d-compat')]];
    const [prefix,dir]=entries.find(([prefix])=>path.startsWith(prefix))??[];
    if(!dir||!/\.(m?js|wasm)$/.test(path))return res.writeHead(404).end();
    const target=resolve(dir,path.slice(prefix.length));
    if(!target.startsWith(dir+sep))return res.writeHead(404).end();
    try{
      const data=await readFile(target);
      res.writeHead(200,{'Content-Type':path.endsWith('.wasm')?'application/wasm':'text/javascript'}).end(data);
    }catch{res.writeHead(404).end();}
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try{
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
      args:['--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const origin='http://127.0.0.1:'+server.address().port;
    const page=await browser.newPage({serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.goto(origin);
    const r=await page.evaluate(async()=>{
      const {mountSceneV2}=await import('/src/scene-v2.js');
      const {createWorld}=await import('/src/world.js');
      const scene={version:'2',camera:{position:[5,3,8],target:[0,1.5,4]},
        nodes:[{id:'box',position:[0,1.5,4],primitive:{kind:'box',width:1,height:1,depth:1}}]};
      const doc={format:'this.world/1',scene,simulation:{gravity:[0,0,0],
        bodies:[{id:'box',resizeBox:true,mode:'fixed',shape:{kind:'box',halfExtents:[.5,.5,.5]}}]}};
      const canvas=document.querySelector('#view'), view=mountSceneV2(canvas,scene);
      view.resize(112,84,1);
      const copy=document.createElement('canvas');copy.width=112;copy.height=84;
      const ctx=copy.getContext('2d',{willReadFrequently:true});
      const image=()=>{view.render(0);ctx.drawImage(canvas,0,0);return ctx.getImageData(0,0,112,84).data;};
      const delta=(a,b)=>a.reduce((n,x,i)=>n+(Math.abs(x-b[i])>1),0);
      const ray={origin:[0,1.5,0],direction:[0,0,1],maxDistance:10};
      const w=await createWorld(doc);
      try{
        const base=view.syncCommittedBox(w,'box'), before=image(), baseline=w.raycast(ray);
        view.objects.get('box').scale.z=2.5;
        const falsePixels=delta(before,image()), falseDistance=w.raycast(ray).distance;
        view.syncCommittedBox(w,'box',base.tick);
        const returned=delta(before,image());
        const receipt=w.step([],{boxResizes:[{body:'box',atTick:0,halfExtents:[.5,.5,1.25]}]});
        const delayedDistance=w.raycast(ray), stalePixels=delta(before,image());
        const sample=view.syncCommittedBox(w,'box',receipt.tick);
        const after=image(), changedPixels=delta(before,after);
        const replay=await createWorld(doc,{snapshot:w.checkpoint()});
        try{
          view.syncCommittedBox(replay,'box',receipt.tick);
          return {baseline,delayedDistance,stalePixels,returned,changedPixels,falsePixels,falseDistance,
            tick:sample.tick,geometry:sample.halfExtents,replayPixels:delta(after,image())};
        } finally {replay.dispose();}
      } finally {view.dispose();w.dispose();}
    });
    assert.deepEqual(errors,[]);
    assert.equal(r.baseline.distance,3.5);
    assert.equal(r.delayedDistance.distance,2.75);
    assert.equal(r.delayedDistance.tick,r.tick);
    assert.deepEqual(r.geometry,[.5,.5,1.25]);
    assert.ok(r.falsePixels>100&&r.changedPixels>100,'both visual-only control and committed continuation visibly move');
    assert.equal(r.falseDistance,3.5,'visual-only control cannot change physical bounds');
    assert.equal(r.returned+r.stalePixels+r.replayPixels,0);
    console.log(JSON.stringify(r));
  }finally{await browser?.close();await new Promise(ok=>server.close(ok));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
