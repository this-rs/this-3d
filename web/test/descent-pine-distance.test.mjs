import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {createForest} from '../examples/descent/forest.js';

test('pine needles continue fading in after the stem meets the near model',t=>{
  const h=5.35,sun=new Vector3(.748,.36,-.567).normalize();
  const pine=new Float32Array([0,0,0,h,1,0,1,1,1,0,0,4.05,1,1,1,.09]);
  const forest=createForest(null,sun,0,null,{
    packed:pine,runs:[16],boxes:[-2,-1,-2,2,6,2],obstacles:[0,0,.1],shade:new Uint8Array(1024**2),
  },{atlas:{},silhouettes:{}});
  t.after(()=>forest.dispose());
  const [stand,near]=forest.mesh.children.map(mesh=>mesh.geometry);
  const camera=new PerspectiveCamera();
  const weight=g=>g.instanceCount?g.attributes.shape.getW(0):0;
  let fade=0;
  const promoted=pine.slice();
  forest.attachTreeline((position,show)=>show(promoted,0,fade));
  for(const scale of [.45,1,2.4]){
    let previous=0;
    for(let i=0;i<=200;i++){
      const s=i/200,far=s*s*(3-2*s);
      camera.position.set(0,.41*h,scale*Math.sqrt((1-s)*(9+1.13*h)**2+s*(19+1.9*h)**2));
      fade=0;
      forest.update(1.7,camera,false,{detail:()=>scale});
      const w=weight(stand);
      equal(stand.instanceCount,+(far*1.47>=.0599));
      equal(near.instanceCount,+((1-far)*1.47>=.0599));
      ok(w>=previous&&w-previous<.08);
      if(i===100)ok(Math.abs(w-.6)<1e-6&&weight(near)===1);
      if(i===200)equal(w,1);
      previous=w;
      // A promotion has its own visibility ramp. It must not replace
      // the local fade, even when both trees share an upload frame.
      fade=.35;
      forest.update(1.7,camera,false,{detail:()=>scale});
      if(w*fade>.06){
        equal(stand.instanceCount,2);
        ok(Math.abs(stand.attributes.shape.getW(1)-fade*w)<1e-6);
      }
    }
  }
});

test('all three crown transfers bound each quarter-metre change and retrace the same ramp',t=>{
  const h=5.35,sun=new Vector3(.748,.36,-.567).normalize();
  const packed=new Float32Array([0,1,2].flatMap(family=>
    [0,0,0,h,1,0,1,1,1,0,0,2*family+.05,1,1,1,.09]));
  const forest=createForest(null,sun,0,null,{
    packed,runs:[48],boxes:[-2,-1,-2,2,6,2],obstacles:[0,0,.1,0,0,.1,0,0,.1],
    shade:new Uint8Array(1024**2),
  },{atlas:{},silhouettes:{}});
  t.after(()=>forest.dispose());
  const camera=new PerspectiveCamera();
  const layers=forest.mesh.children.slice(0,2).map(m=>m.geometry);
  function sample(d){
    camera.position.set(0,1.65,d);
    forest.update(1.7,camera,false);
    return layers.flatMap(g=>[0,1,2].map(i=>g.instanceCount?g.attributes.shape.getW(i):0));
  }
  const outward=Array.from({length:41},(_,i)=>sample(20+i*.25));
  for(let i=40;i>=0;i--){
    const back=sample(20+i*.25);
    for(let k=0;k<6;k++){
      equal(back[k],outward[i][k]);
      if(!i)continue;
      const change=(k<3?1:-1)*(back[k]-outward[i-1][k]);
      ok(change>=0&&change<.09,'unbounded fade at '+(20+i*.25)+' m');
    }
  }
});
