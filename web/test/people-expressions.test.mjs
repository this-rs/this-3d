import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {AnimationClip,Group,NumberKeyframeTrack,PerspectiveCamera,Quaternion,Vector3} from 'three';
import {createExpressions,expressionLayer} from '../presentation/people-expressions.js';
import {createPeopleLead} from '../presentation/people-lead.js';

const near=(a,b,tolerance=1e-8)=>ok(Math.abs(a-b)<tolerance,a+' ≠ '+b);
test('facial dynamics keep position and velocity through reversals, with the same result at different frame rates',()=>{
  const ends=[];
  for(const fps of [15,30,60,120]){
    const layer=expressionLayer(4,0,.48);
    const step=(dt,i)=>layer.advance(dt,i,.92,1);
    for(let i=0;i<fps/5;i++)step(1/fps,1);
    const a=layer.weight[1];
    step(1e-6,1);
    const b=layer.weight[1];
    step(0,2);
    equal(layer.weight[1],b);
    step(1e-6,2);
    near((b-a)*1e6,(layer.weight[1]-b)*1e6,.001);
    for(let i=0;i<fps/5;i++)step(1/fps,2);
    for(let i=0;i<fps/5;i++)step(1/fps,3);
    ends.push(layer.weight.slice());
    for(let i=0;i<240;i++){
      step(.004,i%4);
      near(layer.weight.reduce((a,x)=>a+x,0),1);
      ok(layer.weight.every(x=>x>=0&&x<=1));
    }
  }
  for(const sample of ends)sample.forEach((v,i)=>near(v,ends[0][i]));
});

test('legacy lead limits lip closure, honours a preset on frame zero and retains live blink during retargeting',()=>{
  const root=new Group(),face=new Group(),head=new Group();
  root.add(face,head);
  head.name='Head';
  const names=['jaw-open','mouth-close','mouth-round','mouth-smile','mouth-frown','eye-blink','brow-up','brow-down'];
  face.morphTargetDictionary=Object.fromEntries(names.map((s,i)=>[s,i]));
  const w=face.morphTargetInfluences=Array(8).fill(0);
  const clip=(name,p,mid=p)=>new AnimationClip(name,1,[
    new NumberKeyframeTrack('face.morphTargetInfluences',[0,.5,1],[...p,...mid,...p])]);
  const rig=createExpressions(root,[clip('rest',w,[0,0,0,0,0,1,0,0]),
    clip('anger',[0,.3625,0,0,.475,.048,0,1]),clip('joy',[.05,0,0,.68,0,.206,0,0])],'anger');
  function sample(t){rig.restore();rig.update(t,false);return [...w,...head.quaternion.toArray()];}
  const initial=sample(0);
  near(w[7],1);near(w[1],.085);
  rig.play('joy');
  deepEqual(sample(0),initial);
  const middle=sample(.15);
  ok(w[3]>0&&w[3]<.68&&w[7]>0&&w[7]<1);
  near(w[1],.085*w[7]);
  rig.play('anger',.5);
  deepEqual(sample(.15),middle);
  sample(.5);
  equal(w[5],1);
  sample(2);
  near(w[7],.5,1e-6);
  rig.play('anger',0);
  sample(4);
  near(w[7],0);
  throws(()=>rig.play('unknown'),/Missing expression/);
});

test('gaze and brows precede the jaw, independently of transition speed',()=>{
  for(const tempo of [.5,1,2]){
    const values=[.24,.32,.48,.63].map(seconds=>{
      const layer=expressionLayer(2,0,seconds);
      layer.advance(.16*tempo,1,1,tempo);
      return layer.weight[1];
    });
    ok(values[0]>values[1]&&values[1]>values[2]&&values[2]>values[3]);
    near(values[0],.824, .01);
  }
});

// Check the skinned lead's facial targets in bind space. On the People UV
// chart, sample the facing surfaces over the central 32 mm of the lips.
// Compare heights at the same x AND depth to distinguish self-intersection
// from harmless projection overlap. All coordinates below are millimetres.
function lipProbe(face){
  const g=face.geometry,{uv}=g.attributes,indices=g.index.array;
  const triangles=[[],[]],ids=new Set(),point=new Vector3();
  for(let i=0;i<indices.length;i+=3){
    const tri=[indices[i],indices[i+1],indices[i+2]];
    if(tri.some(k=>uv.getX(k)*1024<390||uv.getX(k)*1024>634))continue;
    const inside=(a,b)=>tri.every(k=>uv.getY(k)*1024>a&&uv.getY(k)*1024<b);
    const side=inside(490,579)?0:inside(581,668)?1:-1;
    if(side<0)continue;
    triangles[side].push(...tri);
    for(const k of tri)ids.add(k);
  }
  const pos=new Float64Array(3*g.attributes.position.count);
  const planes=[new Float64Array(65*450),new Float64Array(65*450)];
  const edges=[new Float64Array(65),new Float64Array(65)];
  return ()=>{
    for(const k of ids){
      point.fromBufferAttribute(g.attributes.position,k);
      for(let j=0;j<face.morphTargetInfluences.length;j++){
        const w=face.morphTargetInfluences[j],delta=g.morphAttributes.position[j];
        if(!w)continue;
        point.x+=w*delta.getX(k);point.y+=w*delta.getY(k);point.z+=w*delta.getZ(k);
      }
      point.multiplyScalar(1000).toArray(pos,3*k);
    }
    for(let side=0;side<2;side++){
      const list=triangles[side],surface=planes[side],edge=edges[side],extreme=side?Math.max:Math.min;
      surface.fill(side?-Infinity:Infinity);edge.fill(side?-Infinity:Infinity);
      for(let i=0;i<list.length;i+=3){
        const a=list[i]*3,b=list[i+1]*3,c=list[i+2]*3,x=pos[a],z=pos[a+2],y=pos[a+1];
        const u=pos[b]-x,v=pos[b+2]-z,r=pos[c]-x,s=pos[c+2]-z,det=u*s-v*r;
        if(Math.abs(det)<1e-10)continue;
        const x0=Math.max(-32,Math.ceil(Math.min(x,pos[b],pos[c])*2));
        const x1=Math.min(32,Math.floor(Math.max(x,pos[b],pos[c])*2));
        const z0=Math.max(0,Math.ceil((Math.min(z,pos[b+2],pos[c+2])-90)*10));
        const z1=Math.min(449,Math.floor((Math.max(z,pos[b+2],pos[c+2])-90)*10));
        for(let xx=x0;xx<=x1;xx++)for(let zz=z0;zz<=z1;zz++){
          const dx=xx/2-x,dz=90+zz/10-z,h=(dx*s-dz*r)/det,k=(dz*u-dx*v)/det;
          if(h<0||k<0||h+k>1)continue;
          const yy=y+h*(pos[b+1]-y)+k*(pos[c+1]-y);
          const j=xx+32,m=j*450+zz;
          surface[m]=extreme(surface[m],yy);edge[j]=extreme(edge[j],yy);
        }
      }
    }
    let gap=Infinity,opening=-Infinity;
    for(let i=0;i<planes[0].length;i++)gap=Math.min(gap,planes[0][i]-planes[1][i]);
    for(let i=0;i<65;i++)opening=Math.max(opening,edges[0][i]-edges[1][i]);
    ok(Number.isFinite(gap)&&Number.isFinite(opening));
    return {gap,opening};
  };
}

const file=process.env.THIS_3D_PEOPLE_GLB;
test('quarter lead keeps jaw, lashes, eyes and head continuous during mood changes and speech',
  {skip:!file},async t=>{
    const original={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,original));
    const lead=await createPeopleLead(readFileSync(file),{expression:'anger'});
    t.after(()=>lead.dispose());
    const camera=new PerspectiveCamera(35,1,.05,30);
    camera.position.set(0,1.66,1);
    const get=n=>lead.group.getObjectByName(n);
    const face=get('mesh_0'),hair=get('mesh_0_3'),weights=face.morphTargetInfluences;
    const detailed=face.morphTargetDictionary.press!==undefined;
    const measure=lipProbe(face);
    const head=()=>get('Head').getWorldQuaternion(new Quaternion());
    let time=0;
    const update=(dt=0,performance)=>lead.update(camera,800,time+=dt,undefined,false,performance);
    update();
    ok(weights[7]>.9);
    ok(weights[1]<.1);
    ok(measure().opening<.08);
    if(detailed){
      equal(weights.length,19);
      ok(weights[face.morphTargetDictionary.press]>.3);
      ok(hair.morphTargetInfluences[hair.morphTargetDictionary.knit]>.9);
      ok(hair.morphTargetDictionary.squint!==undefined);
    }
    const saved=weights.slice(),q=head();
    for(let i=0;i<12;i++)update();
    deepEqual(weights,saved);
    near(q.angleTo(head()),0,1e-6);
    for(const mood of lead.expressions){
      lead.play(mood);update(2);
      const original=weights.slice();
      for(const text of ['b','m','p']){
        update(0,{text,elapsed:.0425});
        const {gap,opening}=measure();
        ok(gap>-.24&&opening<.05,mood+' '+text+' gap='+gap+' opening='+opening);
        update();
        deepEqual(weights,original);
      }
    }
    for(const from of lead.expressions)for(const to of lead.expressions){
      if(from===to)continue;
      lead.play(from);update(2);
      const source=weights.slice();
      lead.play(to);update();
      deepEqual(weights,source);
      for(let k=0;k<10;k++){
        update(.055);
        const {gap}=measure();
        ok(gap>-.25,from+' → '+to+' lip gap '+gap);
      }
    }
  });
