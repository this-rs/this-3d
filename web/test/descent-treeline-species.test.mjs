import {test} from 'node:test';
import {deepEqual,equal,notDeepEqual,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {crownAtlas} from '../examples/descent/forest.js';
import {bakeTreeline,createTreeline} from '../examples/descent/treeline.js';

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

test('each family keeps its height, width, colour and stable record through promotion',t=>{
  const {all}=stand,silhouettes=crownAtlas();
  let visit,disposed=false;
  silhouettes.addEventListener('dispose',()=>{disposed=true;});
  const forest={origin,silhouettes,attachTreeline(query){visit=query;}};
  const layer=createTreeline(null,null,sun,{},forest,stand);
  t.after(()=>silhouettes.dispose());
  const {material,geometry}=layer.mesh;
  equal(material.uniforms.atlas.value,silhouettes);
  equal(silhouettes.image.depth,36);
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
    ok(tree[8]<=1.25&&Math.abs(tree[8]*.56-all[k+5])<1e-6);
    visit({x:0,y:5000,z:0},()=>{throw Error('promoted from orbit');});
    equal(promote(),tree);
  }
  layer.dispose();
  equal(visit,null);
  equal(disposed,false);
});
