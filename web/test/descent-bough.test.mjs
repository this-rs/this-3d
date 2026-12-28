import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {boughModel,boughBend} from '../examples/descent/bough.js';
import {shootShape} from '../examples/descent/shoot-shape.js';

test('a live fork follows both spans through the joint with a bisecting tangent and closed rings',()=>{
  const {position,organ,index}=boughModel();
  const first=new Vector3(.9,.35,.4),second=new Vector3(.6,-.25,.25);
  const sides=7,points=[],centres=[],axes=[];
  for(let k=0;k<position.length/3;k++){
    const [a,b,t]=position.subarray(k*3,k*3+3);
    const at=a+b,offset=boughBend(at);
    const next=k-k%sides+(k+1)%sides;
    ok(Math.abs(organ[4*k+3]-organ[4*next+3])>.02,'wood grain collapses on a face');
    ok(Math.abs(a-Math.min(at,1)-offset)<1e-6);
    ok(Math.abs(b-Math.max(at-1,0)+offset)<1e-6);
    const centre=first.clone().multiplyScalar(a).addScaledVector(second,b);
    const axis=first.clone().lerp(second,t).normalize();
    const right=new Vector3(-axis.z,0,axis.x).normalize();
    const up=right.clone().cross(axis);
    const p=centre.clone().addScaledVector(right,.04*organ[4*k+1]).addScaledVector(up,.04*organ[4*k+2]);
    points.push(p);
    if(k%sides===0){centres.push(centre);axes.push(axis);}
    ok(Math.abs(p.clone().sub(centre).dot(axis))<1e-6);
  }
  deepEqual(centres[0],new Vector3());
  deepEqual(centres.at(-1),first.clone().add(second));
  const joint=centres.findIndex(p=>p.equals(first));
  ok(joint>0&&joint<centres.length-1);
  ok(axes[joint].angleTo(first.clone().add(second))<1e-6);
  for(let i=1;i<centres.length;i++){
    const span=centres[i].clone().sub(centres[i-1]);
    ok(span.angleTo(axes[i])<.28&&span.angleTo(axes[i-1])<.28);
  }
  equal(index.length,(centres.length-1)*sides*6);
  const boundary=new Set();
  for(let i=0;i<index.length;i+=3){
    const [a,b,c]=index.subarray(i,i+3);
    const face=points[b].clone().sub(points[a]).cross(points[c].clone().sub(points[a]));
    ok(face.lengthSq()>1e-13);
    for(const [u,v] of [[a,b],[b,c],[c,a]]){
      if(!boundary.delete(v+','+u))boundary.add(u+','+v);
    }
  }
  equal(boundary.size,2*sides);
});

for(const [layer,oldCount,newCount,vertices] of [[2,16,28,4],[0,13,27,5]]){
  test('a denser tip preserves the next shoot in layer '+layer,()=>{
    function grow(young){
      const shape=shootShape(layer,768);
      shape.bud(384,600,1.3,70,young,.66);
      const n=shape.finish().position.length/3;
      equal(n,6+vertices*(young?newCount:oldCount));
      shape.bud(389,620,.7,50,false,.5);
      const {position,organ}=shape.finish();
      return [position.slice(n*3),organ.slice(n*4)];
    }
    deepEqual(grow(true),grow(false));
  });
}
