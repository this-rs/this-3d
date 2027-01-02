import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {bakeTreeline,createTreeline} from '../examples/descent/treeline.js';
import {impostors} from './support/grown-stand.mjs';

const origin=worldFrame(),sun=new Vector3(.748,.36,-.567).normalize();
const stand=bakeTreeline(null,sun,origin,origin.height);

test('moving the sun keeps roots, species and silhouettes but changes the projected shadows',()=>{
  const {all:a,shade}=stand;
  const {all:b,shade:other}=bakeTreeline(null,new Vector3(-sun.x,sun.y,-sun.z),origin,origin.height);
  equal(a.length,b.length);
  const counts=[0,0,0];
  let islands=0,inlet=0,lit=0,last=Infinity;
  for(let k=0;k<a.length;k+=8){
    const r=Math.hypot(a[k],a[k+2]);
    ok(r<=last+.001);
    last=r;
    for(const j of [0,1,2,3,5,6,7])equal(a[k+j],b[k+j]);
    if(a[k+4]!==b[k+4])lit++;
    if(Math.abs(a[k])<448&&a[k+2]<-45&&a[k+2]>-421)islands++;
    if(r<1100)inlet++;
    const family=a[k+7];
    ok(family===0||family===1||family===2);
    counts[family]++;
  }
  ok(counts.every(n=>n>100));
  ok(islands>60&&inlet>3000&&lit>1000);
  notDeepEqual(shade,other);
});

test('each family keeps its height, width, colour and stable record through promotion',()=>{
  const {all}=stand;
  let visit;
  const forest={origin,attachTreeline(query){visit=query;}};
  const layer=createTreeline(null,impostors,sun,{},forest,stand);
  const {geometry}=layer.mesh;
  layer.update(2,null,false);
  equal(geometry.attributes.form.data.stride,8);
  equal(geometry.instanceCount,all.length/8);
  deepEqual(geometry.attributes.form.data.array,all);
  for(let family=0;family<3;family++){
    const k=all.findIndex((v,i)=>i%8===7&&v===family)-7;
    ok(k>=0);
    const [x,y,z,h]=all.subarray(k,k+4);
    function promote(){
      let found;
      visit({x,y,z},(record,i,alpha)=>{
        if(record[i]===x&&record[i+2]===z){
          equal(alpha,1);
          found=record;
        }
      });
      return found;
    }
    const tree=promote();
    equal(tree.length,16);
    equal(tree[3],h);
    equal(Math.floor(.5+.5*tree[11]),family);
    ok(Math.abs(tree[11]-2*family-(all[k+6]-.5))<1e-6);
    ok(tree[8]<=1.35&&Math.abs((tree[8]-.12)/1.7-all[k+5])<1e-6);
    visit({x:0,y:5000,z:0},()=>{throw Error('promoted from orbit');});
    equal(promote(),tree);
  }
  layer.dispose();
  equal(visit,null);
});

test('both charts have close groups and clearings on the far slopes',t=>{
  for(const [lat,lon] of [[-48,-140],[-57,49.66]]){
    const frame=worldFrame(lat,lon);
    const {all}=bakeTreeline(null,sun,frame,frame.height);
    // Inspect a band outside the detailed stand. Count neighbours in
    // ground metres, independent of the chart magnification.
    const cells=new Map();
    for(let i=0;i<all.length;i+=8){
      const x=all[i],z=all[i+2],d=Math.hypot(x,z);
      if(d<500||d>1400)continue;
      const key=Math.floor(x/10)+1024*Math.floor(z/10);
      if(!cells.has(key))cells.set(key,[]);
      cells.get(key).push({x,z});
    }
    let count=0,grouped=0;
    for(const [key,roots] of cells)for(const p of roots){
      let close=false;
      for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
        const neighbours=cells.get(key+i+1024*j);
        if(neighbours?.some(q=>q!==p&&(p.x-q.x)**2+(p.z-q.z)**2<=100))close=true;
      }
      count++;
      if(close)grouped++;
    }
    t.diagnostic(lat+','+lon+' within 10 m of another stem: '+grouped+'/'+count);
    ok(count>800&&count<12500);
    ok(grouped>.25*count&&grouped<.95*count);
  }
});

test('the riverbed and inhabited terraces exclude stems at both scales',async()=>{
  const {channel,occupied}=await import('../examples/descent/basin.js');
  const {bakeForest}=await import('../examples/descent/forest.js');
  const {radius}=await import('../examples/descent/site.js');
  const u=channel(340),v=340;
  const {lat,lon}=origin.location(u,radius-(u*u+v*v)/(4*radius),v);
  const frame=worldFrame(lat,lon);
  const {packed}=bakeForest(frame.height,sun,frame);
  function survey(data,stride,source){
    let nearby=0;
    for(let i=0;i<data.length;i+=stride){
      const x=data[i],z=data[i+2];
      if(Math.hypot(x,z)>1000)continue;
      const y=radius-(x*x+z*z)/(4*radius);
      const b=source.basis,dot=k=>x*b[k]+y*b[k+3]+z*b[k+6];
      const scale=2*radius/(Math.hypot(x,y,z)+dot(1));
      const a=dot(0)*scale,c=dot(2)*scale;
      if(Math.abs(a-u)>190||Math.abs(c-v)>200)continue;
      ok(!occupied(a,c,1),'occupied root '+a+','+c);
      nearby++;
    }
    ok(nearby>50,'empty river banks');
  }
  survey(packed,16,frame);
  survey(stand.all,8,origin);
});
