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
   const external=[];
   await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===address)return route.continue();
    external.push(route.request().url());return route.abort();
   });
   await page.goto(address+'/examples/point-handle/');
   const receipt=page.locator('#receipt');
   const state=name=>page.waitForFunction(value=>document.querySelector('#receipt').dataset.state===value,name,{timeout:15000});
   const number=async key=>Number(await receipt.getAttribute('data-'+key));
   await state('ready');
   const lift=page.getByRole('button',{name:'Lift',exact:true});
   const clickLabel=async id=>{
    const label=page.locator(`[data-scene-label="${id}"]`);
    assert.ok(await label.isVisible());
    const pos=await label.boundingBox();
    await page.mouse.click(pos.x+pos.width/2,pos.y+pos.height/2);
   };
   assert.ok(await lift.isDisabled());
   await clickLabel('guide');
   assert.equal(await receipt.getAttribute('data-hit'),'none','visible guide is not a collider');
   await clickLabel('block');
   assert.equal(await receipt.getAttribute('data-hit'),'block');
   assert.ok(await lift.isDisabled(),'fixed hit cannot be lifted');
   assert.equal(await number('tick'),0);
   await clickLabel('spare');
   assert.equal(await receipt.getAttribute('data-selected'),'spare');
   await clickLabel('payload');
   assert.equal(await receipt.getAttribute('data-selected'),'payload');
   assert.equal(await number('tick'),0,'selection never advances simulation');
   const start=await number('height');
   const canvasOnly=async()=>{
    const labels=page.locator('#labels');
    await labels.evaluate(node=>{node.style.visibility='hidden';});
    try{return await page.locator('canvas').screenshot();}
    finally{await labels.evaluate(node=>{node.style.visibility='';});}
   };
   const ground=await canvasOnly();
   await page.getByRole('button',{name:'Lift',exact:true}).click();
   await state('lifted');
   assert.equal(await number('tick'),180);
   const height=await number('height');
   assert.ok(height>2.5&&height<2.6);
   assert.ok(Math.abs((await number('other-height'))-start)<.01,'unselected body stays down');
   assert.ok(Math.abs((await number('force'))-64.21)<.2);
   assert.notDeepEqual(await canvasOnly(),ground,'lift changes rendered pixels even with HUD hidden');
   await page.getByRole('button',{name:'Release',exact:true}).click();
   await state('released');
   assert.equal(await number('tick'),195);
   assert.equal(await number('force'),0);
   const fallen=await number('height');
   assert.ok(fallen<height-.25&&(await number('vertical-speed'))<-2.4);
   await page.getByRole('button',{name:'Replay inputs'}).click();
   await state('replayed exactly');
   assert.equal(await number('height'),fallen);
   await page.getByRole('button',{name:'Reset',exact:true}).click();
   await state('ready');
   assert.equal(await number('tick'),0);
   assert.ok(await lift.isDisabled(),'reset also clears selection');
   await clickLabel('spare');
   assert.equal(await number('height'),start);
   await lift.click();await state('lifted');
   assert.equal(await receipt.getAttribute('data-selected'),'spare');
   assert.ok((await number('height'))>2.5);
   assert.ok(Math.abs((await number('other-height'))-start)<.01,'first body stays down when second is lifted');
   assert.deepEqual(external,[]);
   assert.deepEqual(errors,[]);
   console.log(viewport.width,'px: physical selection, lift of either body, release, exact replay and reset passed');
   await page.goto(address+'/examples/vivarium/');
   const status=page.locator('#status');
   const metric=async key=>Number(await status.getAttribute('data-'+key));
   await page.waitForFunction(()=>Number(document.querySelector('#status').dataset.tick)>1);
   await page.locator('#toggle').click();
   const paused=await metric('tick');
   await page.locator('#step').click();
   assert.equal(await metric('tick'),paused+1);
   await page.locator('#grip').click();
   assert.equal(await status.getAttribute('data-grip'),'holding');
   const startX=await metric('x');
   if(viewport.width===390)await page.locator('[data-key="ArrowRight"]').click();
   else {
    await page.keyboard.down('ArrowRight');
    await page.locator('#step').click();
    await page.keyboard.up('ArrowRight');
   }
   assert.ok(await metric('x')>startX);
   await page.locator('#grip').click();
   assert.equal(await status.getAttribute('data-grip'),'released');
   assert.ok(Math.abs((await metric('total'))-8-(await metric('tick'))*28/60)<1e-8);
   const tank=page.locator('canvas');
   const mapped=await tank.screenshot();
   await page.locator('#field').uncheck();
   assert.notDeepEqual(await tank.screenshot(),mapped,'rendered field responds while physics is paused');
   await page.locator('#reset').click();
   await page.waitForFunction(()=>document.querySelector('#status').dataset.tick==='0');
   assert.equal(await metric('total'),8);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert.deepEqual(external,[]);
   assert.deepEqual(errors,[]);
   console.log(viewport.width,'px: coupled field pixels, isolated ticks, drone, grip and reset passed');
   await page.close();
  }
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
