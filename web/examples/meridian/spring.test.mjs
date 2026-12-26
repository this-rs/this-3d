import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MeshStandardMaterial,Vector2,Vector3} from 'three';
import {balance} from './balance.js';

const metal=new MeshStandardMaterial();
const {group,setAngle}=balance({brass:metal,gold:metal,copper:metal,steel:metal,blue:metal,spring:metal});
const geometry=group.children[1].geometry;
const {position,normal}=geometry.attributes;
const point=i=>new Vector2().fromBufferAttribute(position,i);
const centre=i=>point(i).lerp(point(i+1),.5);
const stations=position.count/4;

test('the moving ribbon keeps its length, section and outward normals',()=>{
  setAngle(0);
  const chords=Array.from({length:stations-1},(_,i)=>centre(4*i).distanceTo(centre(4*i+4)));
  const length=chords.reduce((a,b)=>a+b);
  const origin=new Vector2(),end=4*(stations-1);
  const mounts=[0,4,end-4,end].map(i=>({i,rest:centre(i)}));
  const n=new Vector3();
  for(let k=-100;k<=100;k++){
    const angle=2.2*k/100;
    setAngle(angle);
    for(const {i,rest} of mounts){
      const target=i<=4?rest.clone().rotateAround(origin,angle):rest;
      assert.ok(centre(i).distanceTo(target)<1e-6);
    }
    let total=0;
    for(let i=0;i<stations;i++){
      const j=4*i;
      if(i){
        const chord=centre(j).distanceTo(centre(j-4));
        assert.ok(Math.abs(chord-chords[i-1])<1e-6);
        total+=chord;
      }
      const width=point(j+1).sub(point(j));
      assert.ok(Math.abs(width.length()-.094)<1e-6);
      assert.ok(Math.abs(position.getZ(j+2)-position.getZ(j)-.25)<1e-6);
      for(let corner=0;corner<4;corner++){
        n.fromBufferAttribute(normal,j+corner);
        assert.ok(Math.abs(n.length()-1)<1e-6);
        assert.ok((n.z>0)===(corner>=2));
        assert.ok((width.dot(n)>0)===(corner===1||corner===2));
      }
    }
    assert.ok(Math.abs(total-length)<2e-6);
  }
});

test('successive turns stay clear throughout a sweep of the balance',()=>{
  const radii=new Float64Array(stations);
  for(let k=-100;k<=100;k++){
    setAngle(2.2*k/100);
    let last;
    for(let i=0;i<stations;i++){
      const p=centre(4*i);
      radii[i]=p.length();
      // Within 36 chords the total angular sweep is less than one turn.
      // The corners stay within .01 rad of their station, so nonadjacent
      // strips in this range occupy disjoint angular sectors.
      for(let j=0;j<2;j++){
        const q=point(4*i+j);
        assert.ok(Math.abs(Math.atan2(p.cross(q),p.dot(q)))<.01);
      }
      if(i){
        const step=Math.atan2(last.cross(p),last.dot(p));
        assert.ok(step>.11 && step<.15);
        assert.ok(radii[i]>radii[i-1]);
        if(i>=36){
          // Project the whole chord onto its angular bisector. All earlier
          // turns fit inside the disk of radius radii[i-36]. Allow for a
          // half-width on each turn and require another 0.15 mm of air.
          assert.ok(radii[i-1]*Math.cos(step/2)>radii[i-36]+.094+.15);
        }
      }
      last=p;
    }
  }
});
