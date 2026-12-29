import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Mesh,MeshBasicMaterial,Raycaster,Vector3} from 'three';
import {groundRelief} from '../presentation/ground-relief.js';
import {buildRings,stride} from '../presentation/planet-rings.js';
import {groundForm,groundMix} from '../examples/descent/ground-form.js';
import {noise,radius} from '../examples/descent/site.js';
import {createTread} from '../examples/descent/tread.js';
import {worldFrame} from '../examples/descent/world.js';

const home=worldFrame(),unit=1/32;
const substrates=['earth','grass','sand','snow','rock'];
function pureField({basis},name){
  const weights={earth:0,grass:0,sand:0,snow:0,rock:0,[name]:1};
  return groundRelief({basis,radius,noise,mixture:()=>weights});
}
const near=(a,b,tolerance=1e-8)=>ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`);

test('undisturbed ground shares one material budget between trail, pasture, beach, cliff and ice',()=>{
  equal(groundMix(home,0,0,4).earth,1);
  equal(groundMix(home,3,0,4).grass,1);
  equal(groundMix(home,3,0,.03).sand,1);
  equal(groundMix(home,3,0,4,.5).rock,1);
  const arid=worldFrame(25,95);
  ok(groundMix(arid,0,0,9).sand>.7);
  equal(groundMix(arid,0,0,9,.5).sand,0);
  equal(groundMix(worldFrame(90,0),3,0,4).snow,1);
  for(const frame of [home,worldFrame(-21,57),worldFrame(75,150)])
    for(const y of [-.22,.13,.45,1.3,25,630,875,1300])
      for(const up of [.44,.73,.82,.95,1]){
        const weights=Object.values(groundMix(frame,.7,0,y,up));
        ok(weights.every(w=>w>=-1e-12&&w<=1));
        near(weights.reduce((a,b)=>a+b),1);
      }
});

test('each substrate shapes the landing square at both ring and foot scales',()=>{
  const spans={};
  for(const name of substrates){
    const field=pureField(home,name);
    equal(field.sample(0,0,2,1,field.maxStep),0);
    spans[name]=[];
    for(const step of [unit,0]){
      equal(field.sample(0,0,-.22,1,step),0);
      const samples=[];
      for(let j=-16;j<=16;j++)for(let i=-16;i<=16;i++)
        samples.push(field.sample(i*unit,j*unit,2,1,step));
      const span=Math.max(...samples)-Math.min(...samples);
      ok(span>.01&&span<.6,name);
      spans[name].push(span);
    }
  }
  ok(spans.rock[0]>spans.grass[0]&&spans.grass[0]>spans.earth[0]);
  ok(spans.rock[1]>spans.sand[1]&&spans.earth[1]>spans.snow[1]);
});

test('a change of landing chart preserves relief across the date line and near a pole',()=>{
  for(const [first,second] of [
    [worldFrame(15,179.9999),worldFrame(15,-179.9999)],
    [worldFrame(89.9999,40),worldFrame(89.9999,-90)],
  ]){
    // Express the first chart's centre in the second stereographic chart.
    const direction=new Vector3().fromArray(first.basis,3);
    const dot=i=>direction.dot(new Vector3().fromArray(second.basis,i));
    const scale=2*radius/(1+dot(3)),x=scale*dot(0),z=scale*dot(6);
    // Hold each material constant to isolate geographical phase from climate.
    for(const name of substrates){
      const a=pureField(first,name),b=pureField(second,name);
      for(const step of [0,unit,.125,.5])
        near(a.sample(0,0,5,1,step),b.sample(x,z,5,1,step),1e-7);
    }
  }
});

test('ring cache reuses the bed without carrying parent displacement onto finer knots',()=>{
  const relief=groundForm(home),half=8,levels=7;
  let probes=0;
  const settings={half,levels,minStep:unit,radius,relief,height:()=>{probes++;return 4;}};
  const full=buildRings(settings),calls=probes;
  probes=0;
  const {vertices}=buildRings({...settings,reuseKnots:true});
  ok(probes<calls);
  deepEqual(vertices,full.vertices);
  const count=(2*half+1)**2;
  for(let level=0;level<levels;level++){
    const k=stride*(level*count+(count-1)/2);
    const expected=Math.fround(4+relief.sample(0,0,4,1,unit*2**level));
    equal(vertices[k+1],expected);
    equal(vertices[k+3],expected);
    if(level<levels-1)equal(vertices[k+11],vertices[k+stride*count+3]);
  }
});

test('contact matches the rendered triangles and their normals across a 25 cm tread move',t=>{
  let probes=0;
  const bed=(x,z,n)=>{
    probes++;
    n?.set([-.12,1,.05]);
    return 3+.12*x-.05*z;
  };
  const tread=createTread(bed,0,{origin:home});
  const mesh=new Mesh(tread.geometry,new MeshBasicMaterial());
  t.after(()=>{mesh.geometry.dispose();mesh.material.dispose();});
  const normal=new Float64Array(3);
  const points=[[.77,.22],[.17,.71],[-2.8,-1.23]].map(([u,v])=>{
    const x=u*unit,z=v*unit,y=tread.contact(x,z,normal);
    return {x,z,y,n:normal.slice()};
  });
  const ray=new Raycaster(new Vector3(),new Vector3(0,-1,0));
  for(const center of [0,.25]){
    tread.move(center,0);
    probes=0;
    for(const {x,z,y,n} of points){
      ray.ray.origin.set(x,8,z);
      const [hit]=ray.intersectObject(mesh);
      ok(hit);
      equal(tread.contact(x,z,normal),y);
      near(hit.point.y,y);
      deepEqual(normal,n);
      near(hit.face.normal.distanceTo(new Vector3().fromArray(normal)),0);
    }
    equal(probes,0);
  }
});

test('height-only beds keep the same contact when the geographic tread is first built',t=>{
  const tread=createTread(()=>3,0,{origin:home});
  t.after(()=>tread.geometry.dispose());
  const before=tread.contact(0,0);
  tread.move(0,0);
  equal(tread.contact(0,0),before);
});
