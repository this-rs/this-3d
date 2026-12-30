import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {PlaneGeometry,PerspectiveCamera,Scene,Vector3} from 'three';
import {createSceneEffects} from '../src/scene-effects.js';
import {coastalWater,joinCoast,joinGround} from '../examples/descent/game-coast.js';
import {distantRelief,gameLandscape} from '../examples/descent/game-landscape.js';
import {worldFrame} from '../examples/descent/world.js';

test('a complete rectangular world joins the first ring without altering the cached survey',()=>{
  for(const [x,z] of [[64,64],[32,64],[160,8],[8,160]]){
    const half=24,cell=.5,cote=8,datum=210;
    const geometry=distantRelief({...worldFrame(),height:()=>datum},Math.max(x,z)+cell,false,false,half);
    const count=geometry.index.count,first=geometry.attributes.position.count;
    const original=geometry.attributes.position.array,saved=original.slice();
    const ground=(a,b)=>3+.125*a-.5*b;
    // The last chart has an odd number of authored tiles, drawn whole.
    const terrain={cell,cote,etendue:{max:[x,z===160?z-4:z]},surface(a,b,n,c){
      if(a>=x||b>=z||a< -x||b< -z)return null;
      n?.set([0,1,0]);c?.set([24,75,180]);
      return ground(a,b);
    }};
    const missing={...terrain,surface:(a,b)=>a===4&&b===4?null:ground(a,b)};
    equal(joinGround(geometry,half,missing,datum),0);
    equal(geometry.attributes.position.array,original);
    const added=joinGround(geometry,half,terrain,datum);
    equal(added,4*(x+z)/cell+4*half);
    equal(geometry.index.count,count+3*added);
    deepEqual(original,saved);
    const {position:p,normal,tint,altitude}=geometry.attributes;
    for(let i=first;i<p.count;i++){
      ok(Math.abs(p.getY(i)-ground(p.getX(i),p.getZ(i)))<1e-8);
      equal(altitude.getX(i),datum+p.getY(i));
      equal(normal.getY(i),1);
      equal(tint.getY(i),Math.fround(75/255));
    }
    let area=0;
    for(let i=0;i<geometry.index.count;i+=3){
      const a=geometry.index.getX(i),b=geometry.index.getX(i+1),c=geometry.index.getX(i+2);
      const cross=(p.getZ(b)-p.getZ(a))*(p.getX(c)-p.getX(a))-(p.getX(b)-p.getX(a))*(p.getZ(c)-p.getZ(a));
      ok(cross>0);
      if(i>=count)area+=.5*cross;
    }
    ok(Math.abs(area-4*((x+cell)*(z+cell)-x*z))<.0001);
    geometry.dispose();
  }
});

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

test('planet tiles meet water knots offshore and physical knots on land without flattening the first ring',t=>{
  const site=worldFrame(),datum=site.height(0,0),half=24,extent=64.5;
  const water={id:'inlet',kind:'water',size:[128,128],segments:160,position:[0,-datum,0],depth:12};
  const terrain={cell:.5,cote:32,nadir:true,etendue:{max:[64,64]},surface(x,z,n,c){
    n?.set([0,1,0]);c?.set([24,75,180]);
    return z-1.25-datum;
  }};
  const effects=createSceneEffects([water],new Map(),new Scene());
  t.after(()=>effects.dispose());
  const geometry=distantRelief(site,extent,false,false,half,0,true);
  t.after(()=>geometry.dispose());
  const attributes=Object.entries(geometry.attributes).map(([name,{array,itemSize}])=>({name,array,itemSize}));
  const index=geometry.index.array,first=geometry.attributes.position.count;
  const baked={attributes,index,detail:{half,triangles:index.length/3,budget:250000}};
  const sky=gameLandscape({terrain,nadir:true,effects,waterId:'inlet',center:[0,0,0],sea:null,extent},{},'',baked);
  t.after(()=>sky.dispose());
  const {mesh}=sky,{position:p,altitude}=mesh.geometry.attributes;
  const local=coastalWater(effects,water.id);
  equal(mesh.material.uniforms.uWaves,local.material.uniforms.uWaves);
  ok(sky.transition);
  const corner=half/2*(2*half+2);
  ok(Math.abs(p.getY(corner)-geometry.attributes.position.getY(corner))<1e-6);
  ok(Math.abs(p.getY(corner)+datum)<.02);
  const wet=new Set();
  for(let i=0;i<local.geometry.attributes.position.count;i++){
    const q=local.geometry.attributes.position,x=q.getX(i),z=q.getZ(i);
    if(Math.max(Math.abs(x),Math.abs(z))===64&&z<1.25)wet.add(x+','+z);
  }
  for(let i=first;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i);
    if(altitude.getX(i)<0){
      equal(p.getY(i),Math.fround(-datum));
      ok(wet.delete(x+','+z),[x,z]);
    }else{
      ok(Number.isInteger(2*x)&&Number.isInteger(2*z));
      equal(p.getY(i),Math.fround(z-1.25-datum));
    }
  }
  equal(wet.size,0);
  for(let i=index.length;i<mesh.geometry.index.count;i+=3){
    const [a,b,c]=Array.from(mesh.geometry.index.array.subarray(i,i+3),j=>new Vector3().fromBufferAttribute(p,j));
    ok(b.sub(a).cross(c.sub(a)).y>0);
  }
});
