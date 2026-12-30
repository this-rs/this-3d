import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {PlaneGeometry,PerspectiveCamera,Scene,Vector3} from 'three';
import {createSceneEffects} from '../src/scene-effects.js';
import {coastalWater,joinCoast} from '../examples/descent/game-coast.js';
import {distantRelief,gameLandscape} from '../examples/descent/game-landscape.js';
import {worldFrame} from '../examples/descent/world.js';

test('the sea meets all four authored edges, even on a rectangular chart with different knot counts',()=>{
  for(const [w,d,n,half] of [[320,320,152,48],[20,12,65,24],[4,80,2,24],[180,20,255,36]]){
    const local=new PlaneGeometry(w,d,n,n).rotateX(-Math.PI/2);
    const guard=Math.max(w,d)*(.5+1/n);
    const ring=distantRelief(worldFrame(-50,-75),guard,true,false,half);
    const before=ring.index.count,first=ring.attributes.position.count;
    equal(joinCoast(ring,half,local),4*(n+half));
    const {position,altitude}=ring.attributes;
    const point=i=>new Vector3().fromBufferAttribute(position,i);
    const expected=new Set(),edges=new Map();
    for(let i=0;i<local.attributes.position.count;i++){
      const row=Math.floor(i/(n+1)),col=i%(n+1);
      if(!row||!col||row===n||col===n)
        expected.add(new Vector3().fromBufferAttribute(local.attributes.position,i).toArray().join(','));
    }
    for(let i=first;i<position.count;i++){
      ok(expected.delete(point(i).toArray().join(',')));
      ok(altitude.getX(i)<0);
    }
    equal(expected.size,0);
    for(let i=before;i<ring.index.count;i+=3){
      const ids=ring.index.array.subarray(i,i+3),[a,b,c]=Array.from(ids,point);
      ok(b.sub(a).cross(c.sub(a)).y>0);
      for(let j=0;j<3;j++){
        const u=ids[j],v=ids[(j+1)%3];
        const e=[Math.min(u,v),Math.max(u,v)].join(',');
        edges.set(e,(edges.get(e)??0)+1);
      }
    }
    let inside=0,outside=0;
    for(const [key,count] of edges){
      const [a,b]=key.split(',').map(Number);
      if(a<first&&b>=first)equal(count,2,'no open diagonal');
      else{
        equal(count,1);
        if(a>=first)inside++;else outside++;
      }
    }
    equal(inside,4*n);
    equal(outside,4*half);
    ring.dispose();local.dispose();
  }
});

test('the coast borrows the active phases and optical inputs without modifying the terrain or disposing the playable sheet',t=>{
  const water={id:'bay',kind:'water',size:[320,320],segments:152,waveLength:72,waveHeight:5/3,depth:12,foam:.85,windDirection:58};
  const effects=createSceneEffects([water],new Map(),new Scene());
  t.after(()=>effects.dispose());
  const source=coastalWater(effects,water.id);
  const local=source.material.uniforms;
  const half=24,extent=162.1;
  const geometry=distantRelief(worldFrame(0,0),extent,true,false,half);
  t.after(()=>geometry.dispose());
  const attributes=Object.entries(geometry.attributes).map(([name,{array,itemSize}])=>({name,array,itemSize}));
  const index=geometry.index.array;
  const baked={attributes,index,detail:{half,triangles:index.length/3}};
  const stage=gameLandscape({effects,waterId:'bay',center:[0,0,0],sea:false,extent},{},'',baked);
  equal(stage.mesh.geometry.index.array,index);
  equal(stage.mesh.material.defines.FX_WATER_LIGHT,undefined);
  stage.dispose();
  const sky=gameLandscape({effects,waterId:'bay',center:[0,0,0],sea:'storm',extent},{},'',baked);
  const {mesh}=sky,u=mesh.material.uniforms;
  equal(mesh.geometry.index.count/3,sky.detail.triangles);
  equal(mesh.geometry.index.count,index.length+3*4*(water.segments+half));
  deepEqual(mesh.geometry.index.array.subarray(0,index.length),index);
  for(const {name,array} of attributes)deepEqual(mesh.geometry.attributes[name].array.subarray(0,array.length),array);
  for(const key of ['uWaves','uWaterWind','uWaterLight','uWaterEnvironment','uBreakSin','uBreakCos','uFoam','fxLattice'])
    equal(u[key],local[key]);
  const start=u.uWaves.value[0].w;
  effects.objects.get('bay').rotation.z=1e-7;
  effects.update(2,new PerspectiveCamera(),{cullWater:true});
  sky.animate(2);
  ok(mesh.quaternion.equals(effects.objects.get('bay').quaternion));
  ok(start!==u.uWaves.value[0].w);
  equal(u.uTime.value,u.seconds.value);
  const {x,y}=u.uWaterWind.value,[a,b,c,d]=u.seaChart.value.elements;
  ok(Math.abs(a*x+c*y)<1e-7&&Math.abs(b*x+d*y+1)<1e-7);
  let disposed=0;
  for(const owner of [source.geometry,source.material,local.fxLattice.value])
    owner.addEventListener('dispose',()=>disposed++);
  sky.dispose();
  equal(disposed,0);
  effects.dispose();
  equal(disposed,3);
});
