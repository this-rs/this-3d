import {test} from 'node:test';
import {ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {Ray,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createDaylight} from '@this-rs/3d/three';
import {crowdWalker} from '../examples/descent/district-crowd.js';
import {bindWalker} from '../presentation/people-lead.js';

const dir=process.env.THIS_3D_ANATOMY_DIR;
const designs=['scene','variante/scene'];
const level=14.65;
function setup(t){
  const old={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
  Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
  const sun=new Vector3(1,2,1).normalize(),light=createDaylight({sun}),wardrobe=[];
  t.after(()=>{
    Object.assign(globalThis,old);
    wardrobe.forEach(g=>g.dispose());
    light.dispose();
  });
  return {sun,light,wardrobe,height:()=>level};
}
async function load(name){
  const data=readFileSync(join(dir,name+'.glb'));
  const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
  return scene;
}
function stride(t){
  const speed=1.28,distance=t*speed;
  return {x:-7.55,z:43.2+distance,yaw:-Math.PI,base:level,speed,distance};
}

test('small and tall crowd walkers keep the planted ball fixed in world metres',{skip:!dir},async t=>{
  const options=setup(t),point=new Vector3();
  for(const name of designs){
    const root=await load(name),walk=bindWalker(root);
    const feet=['Right','Left'].map(side=>{
      const toe=root.getObjectByName(side+'ToeBase');
      return {toe,pad:toe.getWorldPosition(point).y};
    });
    for(const scale of [.93,1.06]){
      const update=crowdWalker(options,{scale,phase:.71});
      t.after(update.dispose);
      const anchors=[null,null],samples=[0,0];
      let drift=0;
      for(let i=0;i<120;i++){
        const time=i/60,pose=stride(time),{mesh,soles}=update(pose,time);
        walk(mesh.material.uniforms.joints.value,soles);
        root.quaternion.copy(mesh.quaternion);
        root.position.copy(mesh.position);
        root.scale.setScalar(scale);
        root.updateMatrixWorld(true);
        feet.forEach(({toe,pad},j)=>{
          // The heel lands first. The ball only bears weight once the
          // initial dorsiflexion has rolled down to the support plane.
          if(!soles[j].fixed||soles[j].pitchDelta<0){anchors[j]=null;return;}
          toe.localToWorld(point.set(0,-pad,0));
          ok(Math.abs(point.y-level)<.002,'ball reaches the surveyed sidewalk');
          if(!anchors[j]||!soles[j].sameSupport)anchors[j]=point.clone();
          else{
            samples[j]++;
            drift=Math.max(drift,anchors[j].distanceTo(point));
          }
        });
      }
      t.diagnostic(name+' × '+scale+' maximum planted drift '+(drift*1000).toFixed(2)+' mm');
      ok(samples.every(n=>n>30),'both feet completed sustained support');
      ok(drift<.002,'the stance foot must not slide as the pelvis advances');
    }
  }
});

// Shoot transverse rays from outside the posed hip through the actual hand
// vertices. Bin them in the sagittal plane to avoid an all-pairs query.
function handClearance(body,pants){
  const {skinIndex}=body.geometry.attributes,vertices=[];
  for(let i=0;i<skinIndex.count;i++){
    const bone=body.skeleton.bones[skinIndex.getX(i)].name;
    if(/^(Left|Right)Hand/.test(bone))vertices.push({i,side:bone.startsWith('Left')?1:-1,v:new Vector3()});
  }
  const points=Array.from({length:pants.geometry.attributes.position.count},()=>new Vector3());
  const index=pants.geometry.index.array,ray=new Ray(),hit=new Vector3();
  const cell=x=>Math.floor(32*x);
  return clearance=>{
    const bins=new Map();
    for(const sample of vertices){
      const v=body.getVertexPosition(sample.i,sample.v);
      const key=cell(v.y)+','+cell(v.z);
      if(!bins.has(key))bins.set(key,[]);
      bins.get(key).push(sample);
    }
    for(let i=0;i<points.length;i++)pants.getVertexPosition(i,points[i]);
    for(let i=0;i<index.length;i+=3){
      const a=points[index[i]],b=points[index[i+1]],c=points[index[i+2]];
      const top=cell(Math.max(a.y,b.y,c.y)),front=cell(Math.max(a.z,b.z,c.z));
      for(let y=cell(Math.min(a.y,b.y,c.y));y<=top;y++)for(let z=cell(Math.min(a.z,b.z,c.z));z<=front;z++){
        const candidates=bins.get(y+','+z);
        if(!candidates)continue;
        for(const {v,side} of candidates){
          ray.origin.set(side,v.y,v.z);
          ray.direction.set(-side,0,0);
          if(ray.intersectTriangle(a,b,c,false,hit)&&side*hit.x>0)
            clearance[side]=Math.min(clearance[side],side*(v.x-hit.x));
        }
      }
    }
  };
}

test('swinging fingers and thumbs stay outside the fitted jeans and trousers',{skip:!dir},async t=>{
  const options=setup(t);
  for(const name of designs){
    const root=await load(name),walk=bindWalker(root);
    let body,pants;
    root.traverse(o=>{
      if(o.material?.name==='body')body=o;
      if(['jeans','leggings','trousers'].includes(o.material?.name))pants=o;
    });
    const check=handClearance(body,pants),clearance={1:Infinity,'-1':Infinity};
    const update=crowdWalker(options,{scale:1,phase:0});
    t.after(update.dispose);
    for(let i=0;i<32;i++){
      const time=i/24,{mesh,soles}=update(stride(time),time);
      walk(mesh.material.uniforms.joints.value,soles);
      root.updateMatrixWorld(true);
      check(clearance);
    }
    const gaps=Object.values(clearance);
    t.diagnostic(pants.material.name+' minimum projected clearance '+(1000*Math.min(...gaps)).toFixed(2)+' mm');
    ok(gaps.every(Number.isFinite),'both hands swept across their own thigh');
    ok(gaps.every(gap=>gap>.002),'all projected hand samples clear the trouser panel');
  }
});
