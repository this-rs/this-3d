import test from 'node:test';
import {deepEqual,equal,notDeepEqual,ok,throws} from 'node:assert/strict';
import {createSwell} from '../presentation/swell.js';

const near=(a,b,tol=1e-12)=>ok(Math.abs(a-b)<=tol,a+' vs '+b);

test('the frozen spectrum is reproducible and seeks are stateless',()=>{
  const sea=createSwell();
  equal(sea.waves.length,24);
  deepEqual(sea.waves,createSwell({wind:10,direction:.42,depth:80,seed:1}).waves);
  notDeepEqual(sea.waves,createSwell({seed:2}).waves);
  throws(()=>{sea.waves[0].kx=123;},TypeError);
  throws(()=>sea.waves.pop(),TypeError);
  const state=sea.sample(.75,-2,30);
  sea.sample(.75,-2,100);
  deepEqual(sea.sample(.75,-2,30),state);
  deepEqual(createSwell({wind:0}).sample(3,5,120),{
    position:[3,0,5],normal:[0,1,0],velocity:[0,0,0],jacobian:1});
});

test('direction rotates the field and the displaced particle labels together',()=>{
  const a=createSwell({direction:0}).sample(3,-2,1.7);
  const b=createSwell({direction:Math.PI/2}).sample(-2,-3,1.7);
  for(const key of ['position','normal','velocity']){
    near(a[key][0],-b[key][2]);
    near(a[key][1],b[key][1]);
    near(a[key][2],b[key][0]);
  }
  near(a.jacobian,b.jacobian);
});

test('finite-depth modes disperse, respect the bottom and cannot overturn',()=>{
  for(const wind of [0,3,10,16,30])for(const depth of [.1,1,5,80,11000]){
    const {waves}=createSwell({wind,depth,seed:0xffffffff});
    let height=0,slope=0;
    for(const w of waves){
      const k=Math.hypot(w.kx,w.kz);
      near(w.omega,Math.sqrt(9.81*k*Math.tanh(depth*k)),2e-14);
      height+=w.amplitude;
      slope+=w.amplitude*w.steepness*k;
    }
    ok(height<depth);
    ok(slope<.96);
  }
});

test('normals, compression and particle velocities match numerical derivatives',()=>{
  const sea=createSwell({wind:16,depth:9});
  for(let n=0;n<12;n++){
    const p=[Math.cos(n),-4.9*n,n/3];
    const {normal,velocity,jacobian}=sea.sample(...p);
    function derivative(axis){
      const h=1e-5, left=p.slice(), right=p.slice();
      left[axis]-=h;
      right[axis]+=h;
      const a=sea.sample(...left).position, b=sea.sample(...right).position;
      return b.map((v,i)=>(v-a[i])/(2*h));
    }
    const dx=derivative(0),dz=derivative(1);
    derivative(2).forEach((v,i)=>near(velocity[i],v,1e-8));
    near(Math.hypot(...normal),1);
    ok(normal[1]>0);
    for(const d of [dx,dz])near(d.reduce((s,v,i)=>s+v*normal[i],0),0,1e-8);
    near(jacobian,dx[0]*dz[2]-dx[2]*dz[0],1e-8);
  }
});

test('bad configuration or samples fail without changing the spectrum',()=>{
  for(const bad of [{seed:-1},{seed:2**32},{seed:.1},{direction:NaN},{depth:.001},
    {depth:11001},{wind:-1},{wind:'3'},{wind:Infinity},{wind:31}])
    throws(()=>createSwell(bad),RangeError);
  throws(()=>createSwell({speed:1}),TypeError);
  const sea=createSwell(),before=sea.sample(1,2,3);
  for(const bad of [Infinity,NaN,'12',1e7+1,-1e7-1]){
    throws(()=>sea.sample(bad,0,0),RangeError);
    throws(()=>sea.sample(0,bad,0),RangeError);
    throws(()=>sea.sample(0,0,bad),RangeError);
  }
  deepEqual(sea.sample(1,2,3),before);
});
