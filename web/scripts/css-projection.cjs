const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const src=resolve(process.env.PROJECTION_SOURCE_ROOT??resolve(__dirname,'../src'));
const three=resolve(process.env.PROJECTION_THREE_ROOT??resolve(__dirname,'../node_modules/three'));

const html=`<!doctype html><meta charset="utf-8">
<style>body{margin:0;height:1500px}canvas{position:absolute;left:63px;top:147px;display:block}</style>
<script type="importmap">{"imports":{"three":"/three/three.module.js","@this-rs/3d/three":"/src/three.js"}}</script>
<canvas></canvas>`;
function browserProbe({kind,width,height,scroll}){
  return (async()=>{
    const [T,M]=await Promise.all([import('three'),import('@this-rs/3d/three')]);
    const canvas=document.querySelector('canvas'), a=width/height;
    canvas.style.width=width+'px';canvas.style.height=height+'px';
    window.scrollTo(0,scroll);
    const renderer=new T.WebGLRenderer({canvas,preserveDrawingBuffer:true});
    const scene=new T.Scene(), camera=kind==='perspective'
      ?new T.PerspectiveCamera(90,a,1,20):new T.OrthographicCamera(-2*a,2*a,2,-2,1,20);
    const rect=canvas.getBoundingClientRect();
    const point=[.75,.5,0], factor=kind==='perspective'?2/3:1;
    const geometry=new T.BoxGeometry(.4,.4,.4), red=new T.MeshBasicMaterial({color:0xff0000}),
      green=new T.MeshBasicMaterial({color:0x00ff00});
    try{
      camera.position.z=6;
      const back=new T.Mesh(geometry,green), front=new T.Mesh(geometry,red);
      back.position.fromArray(point);front.position.set(point[0]*factor,point[1]*factor,2);
      scene.add(back,front);
      renderer.setPixelRatio(devicePixelRatio);renderer.setSize(width,height,false);
      renderer.render(scene,camera);
      const css=M.projectScenePoint(camera,point,rect), pointer={...css,rect};
      const items=new Map([['front',front],['back',back]]);
      const hit=M.pickSceneObject(camera,items,pointer);
      const ray=M.rayFromClientPoint(camera,pointer);
      const delta=new T.Vector3(...hit.point).sub(new T.Vector3(...ray.origin));
      const rayError=delta.cross(new T.Vector3(...ray.direction)).length();
      const depthClipped=M.projectScenePoint(camera,[0,0,5.75],rect);
      const x=Math.floor((css.clientX-rect.left)*devicePixelRatio);
      const y=canvas.height-1-Math.floor((css.clientY-rect.top)*devicePixelRatio);
      const pixel=()=>{const p=new Uint8Array(4),gl=renderer.getContext();
        gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);return [...p];};
      const occluded=pixel();
      front.visible=false;renderer.render(scene,camera);
      return {kind,width,height,dpr:devicePixelRatio,rect:rect.toJSON(),css,
        backing:[canvas.width,canvas.height],hit:hit.id,rayError,depthClipped,
        occluded,revealed:pixel(),revealedHit:M.pickSceneObject(camera,items,pointer)?.id};
    }finally{geometry.dispose();red.dispose();green.dispose();renderer.dispose();}
  })();
}
async function main(){
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if(path==='/')return res.setHeader('content-type','text/html').end(html);
    const m=/^\/(src|three)\/([\w.-]+\.js)$/.exec(path);
    if(m&&!m[2].includes('..'))try{
      return res.setHeader('content-type','text/javascript')
        .end(await readFile(resolve(m[1]==='src'?src:resolve(three,'build'),m[2])));
    }catch{}
    res.writeHead(404).end();
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
      args:['--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const origin='http://127.0.0.1:'+server.address().port, observations=[];
    for(const dpr of [1,2]){
      const context=await browser.newContext({deviceScaleFactor:dpr,viewport:{width:720,height:540}});
      try{
        const page=await context.newPage(), denied=[];
        await page.route('**/*',route=>{
          if(new URL(route.request().url()).origin===origin)return route.continue();
          denied.push(route.request().url());return route.abort();
        });
        await page.goto(origin);
        for(const [width,height,scroll] of [[400,220,37],[227,310,88]]){
          for(const kind of ['perspective','orthographic']){
            const p=await page.evaluate(browserProbe,{kind,width,height,scroll});
            const denom=kind==='perspective'?6:2;
            assert.equal(p.dpr,dpr);assert.equal(p.rect.left,63);assert.equal(p.rect.top,147-scroll);
            const x=63+width/2+(.75*height)/(2*denom);
            const y=147-scroll+height/2-(.5*height)/(2*denom);
            assert.ok(Math.abs(p.css.clientX-x)<1e-8);
            assert.ok(Math.abs(p.css.clientY-y)<1e-8);
            assert.deepEqual(p.backing,[width*dpr,height*dpr]);
            assert.deepEqual(p.occluded,[255,0,0,255]);assert.deepEqual(p.revealed,[0,255,0,255]);
            assert.equal(p.hit,'front');assert.equal(p.revealedHit,'back');
            assert.ok(p.rayError<1e-9);assert.equal(p.depthClipped,null);
            observations.push(p);
          }
        }
        assert.deepEqual(denied,[]);
      }finally{await context.close();}
    }
    console.log(JSON.stringify({version:browser.version(),observations},null,2));
  }finally{await browser?.close();await new Promise(ok=>server.close(ok));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
