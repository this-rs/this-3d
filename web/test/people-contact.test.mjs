import {test} from 'node:test';
import {ok,equal,throws,match} from 'node:assert/strict';
import {readFileSync as file} from 'node:fs';
import {join} from 'node:path';
import {Mesh,PerspectiveCamera,ShaderLib,Vector3} from 'three';
import {readAnatomy,linkDelta} from '../presentation/people-live.js';
import {createPeopleLead} from '../presentation/people-lead.js';

const dir=process.env.THIS_3D_ANATOMY_DIR;
const load=s=>file(join(dir,s));
const available=dir&&readAnatomy(load('lead.anatomy.bin')).contacts.length;
test('contact records reject invalid joint indices and non-normalized weights',{skip:!available},()=>{
  for(const [offset,bad] of [[0,53],[4,0],[4,256]]){
    const data=load('lead.anatomy.bin');
    const contacts=readAnatomy(data).contacts;
    if(offset===0)contacts[0]=bad;
    else contacts[offset]=(contacts[offset]+(bad===0?1:255))%256;
    throws(()=>readAnatomy(data),/contact weights/);
  }
  throws(()=>readAnatomy(load('lead.anatomy.bin').subarray(0,-8)),/Incomplete/);
});

test('cloth follows projected skin, including depth, ray probes, held time and origin changes',
  {skip:!available},async t=>{
    const old={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,old));
    const anatomy={wasm:new WebAssembly.Module(load('people-live.wasm')),data:load('lead.anatomy.bin')};
    const actor=await createPeopleLead(load('lead.glb'),{anatomy});
    t.after(()=>actor.dispose());
    const camera=new PerspectiveCamera(35,1,.05,30);
    camera.position.set(-.35,1.66,1);
    const pose=(seconds,reach)=>actor.update(camera,800,seconds,undefined,false,{reach});
    pose(0,0);pose(1/60,.72);
    equal(actor.movement().substeps,3);
    ok(actor.movement().slipM>0);
    const garments=[];
    actor.group.traverse(m=>{if(m.geometry?.attributes.clothContact)garments.push(m);});
    equal(garments.length,actor.contacts.length);
    ok(garments.length>=2);
    const first=[];
    for(const [j,m] of garments.entries()){
      const {clothContact:attr,liveLink}=m.geometry.attributes;
      const stats=actor.contacts[j];
      ok(stats.samples>0&&stats.touching>0);
      ok(stats.sumAfterM<stats.sumBeforeM);
      const save=attr.array.slice();
      first.push(save);
      let texture;
      for(const [material,source] of [[m.material,ShaderLib.standard],
        [m.customDepthMaterial,ShaderLib.depth],[m.customDistanceMaterial,ShaderLib.distance]]){
        const shader={...source,uniforms:{}};
        material.onBeforeCompile(shader);
        match(shader.vertexShader,/#include <skinning_vertex>\s*transformed\+=clothContact/);
        texture=shader.uniforms.livingCage.value;
      }
      const p=new Vector3(),d=new Vector3(),q=new Vector3();
      let tested=0;
      for(let i=0;i<attr.count;i++){
        ok(d.fromBufferAttribute(attr,i).length()<.011);
        if(d.lengthSq()<1e-14)continue;
        Mesh.prototype.getVertexPosition.call(m,i,p);
        m.applyBoneTransform(i,p.add(linkDelta(liveLink.array,i,texture.image.data,0,q)));
        ok(m.getVertexPosition(i,q).distanceTo(p.add(d))<1e-7);
        tested++;
      }
      ok(tested>0);
    }
    pose(1/60,.72);
    garments.forEach((m,i)=>ok(m.geometry.attributes.clothContact.array.every((v,k)=>v===first[i][k])));
    pose(1,1);
    equal(actor.movement().substeps,0);
    const bound=garments.map(m=>m.geometry.attributes.clothContact.array.slice());
    actor.group.position.set(1234.5,-25,-500);
    actor.group.rotation.y=1.1;
    pose(1,.15);pose(1,1);
    garments.forEach((m,i)=>ok(m.geometry.attributes.clothContact.array.every((v,k)=>Math.abs(v-bound[i][k])<1e-5)));
  });
