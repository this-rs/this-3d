import {test} from 'node:test';
import {ok,equal,deepEqual,throws,rejects} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {delimiter,join} from 'node:path';
import {PerspectiveCamera,Scene,Vector3} from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {districtPeople} from '../examples/descent/district-people.js';
import {measureCrowd} from '../examples/descent/crowd-measure.js';
import {crowdPlan,crowdPose,sidewalkPaths} from '../examples/descent/sidewalk.js';

const site={x:14,z:124,seed:42,streets:[{from:[0,-94],to:[0,94],width:11,sidewalk:3.5},
  {from:[-76,0],to:[76,0],width:10,sidewalk:3}],trees:[{x:7.7,z:-42}],collisions:[]};
test('crowd follows both sides of clear sidewalks, including continuous turns at the ends',()=>{
  const plan=crowdPlan(site,96);
  equal(plan.length,96);
  deepEqual(plan,crowdPlan(site,96));
  throws(()=>crowdPlan(site,257));
  equal(crowdPlan({...site,streets:site.streets.slice(1)},96).length,0);
  for(let t=0;t<310;t+=.33){
    const points=[];
    for(const slot of plan){
      const p=crowdPose(slot,t),q=crowdPose(slot,t+.0001);
      const x=p.x-site.x,z=p.z-site.z;
      ok(Math.abs(z)>8.8&&Math.abs(z)<93.1);
      ok(Math.abs(x)>6.9&&Math.abs(x)<8.2);
      ok(Math.hypot(x-7.7,z+42)>.74);
      ok(Math.abs((p.x-q.x)*1e4-p.speed*Math.sin(p.yaw))<.001);
      ok(Math.abs((p.z-q.z)*1e4-p.speed*Math.cos(p.yaw))<.001);
      for(const r of points)ok((p.x-r.x)**2+(p.z-r.z)**2>.72**2);
      points.push(p);
    }
  }
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
const sceneFile=dir?join(dir,'scene.glb'):process.env.THIS_3D_SCENE_GLB?.split(delimiter)[0];
test('a promenade keeps both residents when the first ordinary street has only one lane',{skip:!sceneFile},async t=>{
  const old={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
  Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
  t.after(()=>Object.assign(globalThis,old));
  // The straight walk starts on the first street. Only the second street
  // can accommodate a return loop, beyond the ordinary actor draw radius.
  const survey={...site,trees:[],streets:[
    {from:[0,-94],to:[0,94],width:11,sidewalk:2},
    {from:[200,-94],to:[200,94],width:11,sidewalk:3.5},
  ],collisions:[{x:-6.61,z:0,halfX:.4,halfZ:94}]};
  const paths=sidewalkPaths(survey),slots=crowdPlan(survey,2);
  equal(paths.length,1);
  equal(slots.length,2);
  const data=readFileSync(sceneFile);
  const model={textContent:data.toString('base64'),dataset:{pedestrian:createHash('sha256').update(data).digest('hex')}};
  const people=await districtPeople(survey,[model,model],undefined,false,2);
  const scene=new Scene(),material={defines:{},uniforms:{}},sun=new Vector3(1,2,1).normalize();
  const wardrobe=[],light=createDaylight({sun});
  const b=people.bind({scene,material,sun,sunMap:{uniforms:{}},light,height:()=>14.65,wardrobe});
  t.after(()=>{b.dispose();people.dispose();light.dispose();wardrobe.forEach(g=>g.dispose());});
  const camera=new PerspectiveCamera(55,16/9,.05,110);
  camera.rotation.y=Math.PI;
  for(const [crowded,path,n] of [[true,slots[0].route.path,2],[false,paths[0],1],[true,slots[0].route.path,2]]){
    // Both sides of the promenade are visible ten metres back.
    camera.position.set(crowded?path.x-7:path.x,16.3,path.z-10);
    equal(b.draw(null,camera,0,.1,true,crowded),n);
    equal(b.stats.population,n);
    equal(b.stats.detailed,n);
    equal(material.uniforms.passerOrigin1.value[3],crowded?1:0);
    equal(scene.children.filter(g=>g.visible).length,n);
  }
});

test('benchmark excludes decoding and warmup and rejects incomplete or scaled frames',async t=>{
  const old={requestAnimationFrame:globalThis.requestAnimationFrame,document:globalThis.document};
  t.after(()=>Object.assign(globalThis,old));
  t.mock.method(console,'info',()=>{});
  globalThis.requestAnimationFrame=queueMicrotask;
  globalThis.document={createElement:()=>({style:{}}),body:{append(){}}};
  const dataset={population:'96',detailed:'2',passants:'75',details:'0',triangles:'1000',peopleMs:'0'};
  let draws=0,reads=0,ready=false;
  const gl={drawingBufferWidth:5120,drawingBufferHeight:2880,readPixels(){reads++;},
    getError:()=>0,NO_ERROR:0,isContextLost:()=>false};
  const view={canvas:{width:5120,height:2880,dataset},waiting:()=>false,
    async loadPedestrianDetails(){await Promise.resolve();ready=true;dataset.details='2';return 2;},
    draw(progress,look){ok(ready&&look.crowded&&progress===1);dataset.travel=String(++draws);}};
  await measureCrowd(view,gl,{yaw:0},2,'test');
  const report=JSON.parse(dataset.benchmark);
  equal(draws,3);
  equal(reads,3);
  equal(report.warmup.frame,-1);
  equal(report.packs,2);
  deepEqual(report.frames.map(r=>r.seconds),[1/24,2/24]);
  equal(report.drawMs,undefined);
  await rejects(measureCrowd(view,gl,{yaw:0},24,'test',true),/surveyed/);
  const track=[];
  view.draw=(_,look)=>{track.push([look.x,look.z]);dataset.travel=String(++draws);};
  await measureCrowd(view,gl,{yaw:-Math.PI/2,x:12,z:7,walkLength:3},24,'test',true);
  const moving=JSON.parse(dataset.benchmark);
  equal(moving.frames.at(-1).walkMetres,1);
  deepEqual(track[0],[12,7]);
  deepEqual(track.at(-1),[13,7]);
  for(let i=1;i<track.length;i++)ok(track[i][0]>track[i-1][0]);
  ok(moving.drawMs.median<=moving.drawMs.p95&&moving.drawMs.p95<=moving.drawMs.max);
  view.loadPedestrianDetails=async()=>3;
  await rejects(measureCrowd(view,gl,{yaw:0},1,'test'),/incomplet/);
  gl.drawingBufferHeight=1080;
  await rejects(measureCrowd(view,gl,{yaw:0},1,'test'),/drawing buffer/);
});

test('the world batches distinct People poses, culls and releases the active population',{skip:!dir},async t=>{
  const old={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
  Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
  t.after(()=>Object.assign(globalThis,old));
  const models=['scene','variante/scene'].map(name=>{
    const data=readFileSync(join(dir,name+'.glb'));
    return {textContent:data.toString('base64'),dataset:{pedestrian:createHash('sha256').update(data).digest('hex')}};
  });
  const a=await districtPeople(site,models,undefined,false,96);
  const scene=new Scene(),material={defines:{},uniforms:{}},sun=new Vector3(1,2,1).normalize();
  const wardrobe=[],light=createDaylight({sun});
  const b=a.bind({scene,material,sun,sunMap:{uniforms:{}},light,height:()=>14.65,wardrobe});
  const camera=new PerspectiveCamera(55,16/9,.05,110);
  const {path}=crowdPlan(site,96)[0].route;
  camera.position.set(path.x,16.3,path.z);
  camera.rotation.y=Math.PI;
  const n=b.draw(null,camera,0,.1,true,true);
  ok(n>25);
  equal(b.stats.population,96);
  ok(b.stats.triangles>10000);
  const sections=scene.children.filter(g=>g.name==='People crowd body');
  equal(sections.reduce((sum,g)=>sum+g.count,0),n-b.stats.detailed);
  // Both UV charts meet at the same positions. A unilateral edge
  // collapse leaves a narrow slit that opens as the walker turns.
  const surfaces=name=>scene.children.filter(m=>m.name==='People crowd '+name).map(m=>{
    const g=m.geometry,p=g.attributes.position;
    const key=i=>[0,1,2].map(j=>Math.round(p.getComponent(i,j)*1e5)).join(',');
    return {all:new Set(Array.from({length:p.count},(_,i)=>key(i))),
      kept:new Set(Array.from(g.index.array,key))};
  });
  const heads=surfaces('head'),faces=surfaces('face');
  equal(heads.length,models.length);
  // The compact fit is baked once per design. Never move the full
  // solver's live mesh or inflate it again when the light changes.
  const panels=s=>s.children.filter(m=>m.name==='People crowd sweater'||m.name==='People crowd t-shirt');
  ok(panels(scene).length>0);
  for(const panel of panels(scene)){
    const id=panel.name.slice('People crowd '.length);
    let source;
    scene.traverse(m=>{if(m.isSkinnedMesh&&m.material.name===id)source=m.geometry;});
    if(!source)continue;
    const p=panel.geometry.attributes.position,original=source.attributes.position;
    ok(p!==original);
    let max=0;
    const u=new Vector3(),v=new Vector3();
    ok(p.count>=original.count,'the insert may append a second UV sample for a rim vertex');
    for(let i=0;i<original.count;i++)max=Math.max(max,u.fromBufferAttribute(p,i).distanceTo(v.fromBufferAttribute(original,i)));
    ok(max>.002&&max<.012,'outer panel fit, metres '+max);
  }
  for(const [i,head] of heads.entries()){
    const face=faces[i];
    const seam=[...head.all].filter(p=>face.all.has(p));
    ok(seam.length>0);
    for(const p of seam)equal(head.kept.has(p),face.kept.has(p),'Open seam at '+p);
  }
  const skin=name=>scene.children.filter(g=>g.name==='People crowd '+name);
  for(const [i,head] of skin('head').entries()){
    const face=skin('face')[i];
    for(const [part,peer] of [[head,face],[face,head]]){
      equal(part.material.defines.SKIN_JOIN,1);
      equal(part.material.uniforms.neighbourTint.value,peer.material.uniforms.sheet.value);
      ok(part.geometry.attributes.skinJoin.count===part.geometry.attributes.position.count);
    }
  }
  const data=sections[0].material.uniforms.bones.value.image;
  const width=data.width*4;
  ok(sections[0].count>1);
  const first=data.data.slice(0,width);
  ok(first.every(Number.isFinite));
  ok(first.some((x,i)=>x!==data.data[width+i]));
  b.draw(null,camera,0,.3,true,true);
  ok(first.some((x,i)=>x!==data.data[i]));
  const budget=b.stats.triangles;
  const full=b.stats.levels[0];
  // The detailed pair can now trigger their local shadow pass. Keep
  // its bookkeeping separate from the instanced geometry assertions.
  const renderer={autoClear:true,autoClearDepth:true,getRenderTarget:()=>null,setRenderTarget(){},render(){}};
  const visible=b.draw(renderer,camera,2880,.3,true,true);
  equal(b.stats.levels.reduce((sum,k)=>sum+k,0),visible-b.stats.detailed);
  equal(visible-b.stats.detailed,full);
  ok(b.stats.levels.every(k=>k>0));
  ok(b.stats.triangles<.9*budget);
  t.diagnostic('5K, '+full+' instances, triangles '+budget+' → '+b.stats.triangles);
  // A draw-local index is not a skeleton index once the camera moves.
  // Read back every submitted transform across distance and zoom changes.
  for(const height of [720,2880,12000,0]){
    b.draw(renderer,camera,height,.3,true,true);
    for(const body of sections){
      const seen=new Set(),bones=body.material.uniforms.bones.value;
      for(const m of skin('hair')){
        const rows=m.geometry.attributes.poseRow;
        if(!rows||m.material.uniforms.bones.value!==bones)continue;
        for(let i=0;i<m.count;i++){
          const row=rows.getX(i);
          ok(row<body.count&&!seen.has(row));
          seen.add(row);
          const matrix=(part,k)=>part.instanceMatrix.array.subarray(k*16,(k+1)*16);
          deepEqual(matrix(m,i),matrix(body,row));
        }
      }
      equal(seen.size,body.count);
    }
  }
  equal(b.stats.triangles,budget);
  equal(b.draw(null,camera,0,.4,false,true),0);
  ok(sections.every(x=>!x.visible));
  // Rebind after the detailed pair have walked, as on a lighting change.
  // At equal time the first instanced walker's palette must be identical.
  const other=new Scene();
  const relit=a.bind({scene:other,material,sun,sunMap:{uniforms:{}},light,height:()=>14.65,wardrobe});
  relit.draw(null,camera,0,.6,true,false);
  equal(relit.draw(null,camera,0,.1,true,true),n);
  const copy=other.getObjectByName('People crowd body').material.uniforms.bones.value.image;
  deepEqual(copy.data.slice(0,width),first);
  const eye=s=>s.getObjectByName('People crowd eyes').geometry.attributes.position.array;
  deepEqual(eye(other),eye(scene));
  deepEqual(panels(scene).map(m=>m.geometry.attributes.position.array),
    panels(other).map(m=>m.geometry.attributes.position.array));
  b.dispose();relit.dispose();a.dispose();light.dispose();wardrobe.forEach(g=>g.dispose());
  equal(scene.children.length,0);
  equal(other.children.length,0);
});
