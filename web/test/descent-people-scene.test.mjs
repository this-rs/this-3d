import {test} from 'node:test';
import {ok,equal,deepEqual,rejects} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {delimiter,join} from 'node:path';
import {PerspectiveCamera,Scene,ShaderLib,Vector3} from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {readAnatomy} from '../presentation/people-live.js';
import {districtPeople,sidewalkGesture} from '../examples/descent/district-people.js';
import {sidewalkPaths,sidewalkPose} from '../examples/descent/sidewalk.js';

const dir=process.env.THIS_3D_ANATOMY_DIR,names=['scene','variante/scene'];
const files=dir?names.map(name=>join(dir,name+'.glb')):process.env.THIS_3D_SCENE_GLB?.split(delimiter)??[];
test('two actual Scene rigs use the walker, retain shoulder lengths and transfer solar footprints across relighting',
  {skip:files.length!==2},async t=>{
    const old={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,old));
    const elements=files.map(file=>{
      const bytes=readFileSync(file);
      return {textContent:bytes.toString('base64'),dataset:{pedestrian:createHash('sha256').update(bytes).digest('hex')}};
    });
    const site={x:0,z:124,streets:[{from:[0,-94],to:[0,94],width:11,sidewalk:3.5}],trees:[],collisions:[]};
    await rejects(districtPeople(site,[{...elements[0],dataset:{pedestrian:'0'.repeat(64)}}]),/hash mismatch/);
    const calls=[],wasm=dir&&new WebAssembly.Module(readFileSync(join(dir,'people-live.wasm')));
    const anatomy=dir?i=>{
      calls.push(i);
      return {wasm,data:readFileSync(join(dir,names[i-1]+'.anatomy.bin'))};
    }:undefined;
    const people=await districtPeople(site,elements,anatomy);
    const reports=dir?names.map(name=>JSON.parse(readFileSync(join(dir,name+'.anatomy.json'))).native):[];
    if(dir){
      deepEqual(calls,[1,2]);
      deepEqual(people.anatomyPoints,reports.map(r=>r.points));
      deepEqual(people.columns,reports.map(r=>r.volume?.columns??0));
    }
    const route=sidewalkPaths(site),camera=new PerspectiveCamera(55,1.4,.05,110);
    camera.position.set((route[0].x+route[1].x)/2,16.3,route[0].z-2);
    camera.rotation.y=Math.PI;
    const wardrobe=[];
    t.after(()=>wardrobe.forEach(g=>g.dispose()));
    function make(){
      const scene=new Scene(),material={defines:{},uniforms:{}};
      const sun=new Vector3(.65,.55,.42).normalize(),light=createDaylight({sun});
      const view=people.bind({scene,material,sun,sunMap:{uniforms:{}},light,height:()=>14.65,wardrobe});
      t.after(()=>{view.dispose();light.dispose();});
      return {draw:seconds=>view.draw(null,camera,0,seconds,true),scene,uniforms:material.uniforms};
    }
    const a=make(),b=make();
    equal(a.draw(0),2);
    function cage(group,report){
      const meshes=[];
      group.traverse(o=>{if(o.geometry?.attributes.liveLink)meshes.push(o);});
      const src=readAnatomy(readFileSync(join(dir,names[reports.indexOf(report)]+'.anatomy.bin')));
      deepEqual(src.links.map(l=>l.length/4),report.parts.map(p=>p.vertices));
      equal(meshes.length,src.links.length);
      for(const [k,m] of meshes.entries()){
        const {liveLink,position,skinIndex}=m.geometry.attributes;
        equal(liveLink.count,position.count);
        deepEqual(liveLink.array.subarray(0,src.links[k].length),src.links[k]);
        for(let i=report.parts[k].vertices;i<liveLink.count;i++){
          equal(m.material.name,'body');
          ok(/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(m.skeleton.bones[skinIndex.getX(i)].name));
          for(let j=0;j<3;j++)ok(liveLink.getComponent(i,j)<report.points);
        }
      }
      const shader={...ShaderLib.standard,uniforms:{}};
      meshes[0].material.onBeforeCompile(shader);
      const texture=shader.uniforms.livingCage.value;
      equal(texture.image.height,Math.ceil(report.points/128));
      ok(texture.image.data.some(x=>x!==0));
      return texture;
    }
    const cages=reports.map((r,i)=>cage(a.scene.children[i],r));
    const versions=cages.map(tex=>tex.version);
    if(dir)ok(cages[0]!==cages[1]);
    const arms=a.scene.children.map(group=>{
      const point=name=>group.getObjectByName('Right'+name).getWorldPosition(new Vector3());
      return ()=>[point('Arm').distanceTo(point('ForeArm')),point('ForeArm').distanceTo(point('Hand'))];
    });
    const lengths=arms.map(read=>read());
    ok(Math.abs(lengths[0][0]-lengths[1][0])>.02);
    for(let i=1;i<=110;i++){
      equal(a.draw(i/30),2);
      for(const [j,read] of arms.entries()){
        read().forEach((value,k)=>ok(Math.abs(value-lengths[j][k])<1e-5));
        const origin=a.uniforms['passerOrigin'+j].value;
        equal(origin[3],1);
        ok(origin[1]>15.2&&origin[1]<16.1);
        ok(a.uniforms['passerJoints'+j].value.every(Number.isFinite));
        const feet=a.uniforms['passerFeet'+j].value;
        const low=Math.min(feet[1],feet[4],feet[7],feet[10])+origin[1];
        ok(Math.abs(low-14.65)<.008,'sole height '+low);
      }
    }
    equal(b.scene.children.length,0);
    equal(b.draw(4),2);
    equal(a.scene.children.length,0);
    for(const [i,tex] of cages.entries()){
      ok(tex.version>versions[i]);
      equal(cage(b.scene.children[i],reports[i]),tex);
    }
    const held=b.scene.children.map(g=>g.position.toArray());
    equal(b.draw(4),2);
    deepEqual(b.scene.children.map(g=>g.position.toArray()),held);
    camera.rotation.y=0;
    equal(b.draw(4.1),0);
    equal(b.uniforms.passerOrigin0.value[3],0);
    equal(b.uniforms.passerOrigin1.value[3],0);
    ok(b.scene.children.every(g=>!g.visible));
    camera.rotation.y=Math.PI;
    equal(b.draw(7),2);
    if(dir){
      const z=camera.position.z;
      camera.position.z-=36;
      equal(b.draw(7.5),2);
      const far=cages.map(tex=>tex.version);
      const oldPose=b.scene.children.map(g=>g.position.clone());
      equal(b.draw(7.53),2);
      deepEqual(cages.map(tex=>tex.version),far);
      ok(b.scene.children.some((g,i)=>g.position.distanceTo(oldPose[i])>.001));
      camera.position.z=z;
      equal(b.draw(7.54),2);
      ok(cages.every((tex,i)=>tex.version>far[i]));
    }
    people.dispose();
    equal(b.scene.children.length,0);
  });

test('pedestrians anticipate a turn and can resume mid-gesture after culling',()=>{
  const path={x:0,z:0,dx:1,dz:0,length:40};
  const at=t=>sidewalkGesture(path,0,t,sidewalkPose(path,0,t));
  const before=at(4.44);
  ok(before.neck>.20);
  ok(Math.abs(at(2).neck)<.1);
  ok(Math.abs(at(6).neck)<.1);
  ok(at(2).fingers!==at(2.4).fingers);
  deepEqual(at(4.44),before);
});
