const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {createServer}=require('node:http');
const {stat, readFile}=require('node:fs/promises');
const {resolve, sep, extname}=require('node:path');
const root=resolve(__dirname,'..');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.css':'text/css'};
function localServer(){
  const server=createServer(async(req,res)=>{
    try{
      const path=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
      let file=resolve(root,'.'+path);
      if(!file.startsWith(root+sep))throw new Error('root');
      if((await stat(file)).isDirectory())file=resolve(file,'index.html');
      const bytes=await readFile(file);
      res.writeHead(200,{'Content-Type':types[extname(file)]??'application/octet-stream'});
      res.end(bytes);
    }catch{res.writeHead(404).end()}
  });
  return new Promise((ok,fail)=>{
    server.once('error',fail).listen(0,'127.0.0.1',()=>ok(server));
  });
}
(async()=>{
 const server=await localServer();
 const address='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
   args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-proxy-server']});
  for(const viewport of [{width:1024,height:740},{width:390,height:844}]){
   const page=await browser.newPage({viewport});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(address+'/examples/world/');
   await page.waitForFunction(()=>Number(document.querySelector('#receipt').dataset.tick)>2);
   assert.match(await page.locator('#receipt').textContent(),/Pilot: target visible \| Observer: target hidden/);
   assert.ok(await page.locator('[data-scene-label="pilot"]').isVisible());
   if(viewport.width===390){
    const button=await page.getByRole('button',{name:'→'}).boundingBox();
    await page.mouse.move(button.x+button.width/2,button.y+button.height/2);await page.mouse.down();
   }else await page.keyboard.down('ArrowRight');
   await page.waitForFunction(()=>document.querySelector('#receipt').textContent.includes('contact with obstacle'),null,{timeout:15000});
   if(viewport.width===390)await page.mouse.up();else await page.keyboard.up('ArrowRight');
   await page.getByRole('button',{name:'Pause'}).click();
   const label=page.locator('[data-scene-label="pilot"]');
   const old=await label.evaluate(el=>[el.style.left,el.style.top]);
   const canvas=await page.locator('canvas').boundingBox();
   await page.mouse.move(canvas.x+canvas.width*.5,canvas.y+canvas.height*.5);await page.mouse.down();
   await page.mouse.move(canvas.x+canvas.width*.7,canvas.y+canvas.height*.57,{steps:5});await page.mouse.up();
   assert.notDeepEqual(await label.evaluate(el=>[el.style.left,el.style.top]),old);
   await page.getByRole('button',{name:'Frame'}).click();
   assert.ok(await label.isVisible());
   await page.getByRole('button',{name:'Replay'}).click();
   await page.waitForFunction(()=>document.querySelector('#receipt').textContent.includes('replaying'));
   await page.waitForFunction(()=>document.querySelector('#receipt').textContent.includes('contact with obstacle'),null,{timeout:15000});
   assert.deepEqual(errors,[]);
   if(viewport.width===1024){
    const differs=await page.evaluate(async()=>{
      const {mountSceneV2}=await import('/src/scene-v2.js');
      const scene=(await (await fetch('./world.json')).json()).scene;
      const shot=()=>{
        const c=document.createElement('canvas'),v=mountSceneV2(c,scene);
        v.resize(420,300);v.render();
        const result=c.toDataURL();v.dispose();return result;
      };
      const withShadows=shot();delete scene.lights[1].castsShadow;
      return shot()!==withShadows;
    });
    assert.ok(differs,'shadow toggle must change WebGL pixels');
   }
   const pickPoint=await page.evaluate(async()=>{
    const {mountSceneV2}=await import('/src/scene-v2.js');
    const {pickSceneObject}=await import('/src/three.js');
    const c=document.createElement('canvas');
    Object.assign(c.style,{position:'fixed',left:'27px',top:'19px',width:'180px',height:'100px',zIndex:'1000'});
    document.body.append(c);
    const v=mountSceneV2(c,{version:'2',camera:{kind:'orthographic',position:[0,0,5]},
      nodes:[{id:'interface-control',primitive:{kind:'box'}}]});
    v.resize(180,100,2);v.render();
    const rect=c.getBoundingClientRect();
    c.addEventListener('pointerdown',e=>{
      c.dataset.picked=pickSceneObject(v.camera,v.objects,{clientX:e.clientX,clientY:e.clientY,
        rect:c.getBoundingClientRect()})?.id??'none';
      v.dispose();
    },{once:true});
    c.id='picking-witness';
    return {x:rect.left+rect.width/2,y:rect.top+rect.height/2,pixels:c.width,css:rect.width};
   });
   assert.equal(pickPoint.pixels,2*pickPoint.css);
   await page.mouse.click(pickPoint.x,pickPoint.y);
   assert.equal(await page.locator('#picking-witness').getAttribute('data-picked'),'interface-control');
   assert.deepEqual(errors,[]);
   console.log(viewport.width,'px: visible label, orbit, framing, command collision, replay and pointer selection passed'+(viewport.width===1024?' (shadow pixels differ)':''));
   await page.close();
  }
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
