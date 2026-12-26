import test from 'node:test';
import {deepEqual,equal,notDeepEqual,ok,throws} from 'node:assert/strict';
import {createSwell,wakeHeight} from '../presentation/swell.js';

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
    let height=0,slope=0,previous=0;
    for(const w of waves){
      const k=Math.hypot(w.kx,w.kz);
      ok(k>previous,'the shader stops at the first unresolved wave number');
      previous=k;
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

test('foam history matches strain and acceleration measured from surface samples',()=>{
  const sea=createSwell({wind:16}),dt=.125,h=1e-5;
  const ramp=(a,b,x)=>{
    const u=Math.min(1,Math.max(0,(x-a)/(b-a)));
    return u*u*(3-2*u);
  };
  // Re-evaluate the surface independently at every time step. The first
  // case is a new crest, the next two cover its counterpart in a rougher patch.
  for(const [x,z,t] of [[2,-1,9.875],[0,0,33.625],[0,0,33.75]]){
    let fresh=0,residual=0,source=0;
    let previous=sea.sample(x,z,t-4).jacobian;
    for(let i=31;i>=0;i--){
      const time=t-i*dt;
      const {jacobian}=sea.sample(x,z,time);
      const a=sea.sample(x+h,z,time).position,b=sea.sample(x-h,z,time).position;
      const c=sea.sample(x,z+h,time).position,d=sea.sample(x,z-h,time).position;
      const xx=(a[0]-b[0])/(2*h),xz=(a[2]-b[2])/(2*h),zz=(c[2]-d[2])/(2*h);
      const strain=1-(xx+zz-Math.hypot(xx-zz,2*xz))/2;
      const down=(sea.sample(x,z,time-h).velocity[1]-sea.sample(x,z,time+h).velocity[1])/(2*h*9.81);
      const convergence=Math.max(0,(previous-jacobian)/(previous*dt));
      source=18*convergence*ramp(.135,.30,strain)*ramp(.22,.5,down)*Math.max(0,down);
      residual=(residual+.25*fresh)/1.16;
      fresh=(.75*fresh+dt*source*(1-residual))/(1+dt*source);
      previous=jacobian;
    }
    const actual=sea.foam(x,z,t);
    near(actual.source,source,1e-7);
    near(actual.fresh,fresh,1e-8);
    near(actual.residual,residual,1e-8);
  }
});

test('a wake persists on expanding water and seeks are stateless',()=>{
  deepEqual(createSwell({wind:0}).foam(0,0,0),{source:0,fresh:0,residual:0});
  const sea=createSwell({wind:16});
  const crest=sea.foam(2,-1,9.875),wake=sea.foam(2,-1,10);
  ok(crest.source>0&&crest.fresh>0);
  equal(wake.source,0);
  ok(wake.fresh<crest.fresh&&wake.residual>crest.residual);
  deepEqual(sea.foam(2,-1,9.875),crest);
});

test('the bow wave narrows with speed and both sides of the wake agree',()=>{
  ok(wakeHeight(1,0,7)>0&&wakeHeight(.5,0,7)<0);
  ok(wakeHeight(1,0,7)>wakeHeight(.75,0,7));
  ok(wakeHeight(.75,0,14)>wakeHeight(1,0,14));
  for(const speed of [0,1.5,7,14]){
    for(const d of [-3,-2.5,0,2.4,4,10,90]){
      for(const x of [0,.5,1.5,2.5,5]){
        const h=wakeHeight(x,d,speed);
        equal(h,wakeHeight(-x,d,speed));
        if(speed===0)equal(h,0);
      }
    }
  }
});

test('the transom hollow closes and the crest splits into two wave trains',()=>{
  const h=(x,d)=>wakeHeight(x,d,7);
  ok(h(0,3)<-.07&&h(0,5.5)>.10);
  ok(h(.75,7.5)>h(0,7.5)+.06);
  ok(h(1.25,10)>h(.75,10)+.06);
  ok(h(2,8)<-.01&&h(3,8)>.02);
});

test('wake queries respect the rendering envelope and reject invalid inputs',()=>{
  const edge=.16+92.6*.3535534+6;
  ok(wakeHeight(edge,90,7)!==0);
  equal(wakeHeight(edge+.0001,90,7),0);
  equal(wakeHeight(0,90.01,7),0);
  equal(wakeHeight(0,-3.01,7),0);
  for(const bad of [Infinity,NaN,'7',null,-1e7-1]){
    throws(()=>wakeHeight(bad,0,0),RangeError);
    throws(()=>wakeHeight(0,bad,7),RangeError);
    throws(()=>wakeHeight(0,1,bad),RangeError);
  }
  for(const speed of [-.01,14.01])throws(()=>wakeHeight(0,0,speed),RangeError);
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
    throws(()=>sea.foam(bad,0,0),RangeError);
    throws(()=>sea.foam(0,bad,0),RangeError);
    throws(()=>sea.foam(0,0,bad),RangeError);
  }
  deepEqual(sea.sample(1,2,3),before);
});
