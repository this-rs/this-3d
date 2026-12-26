import test from 'node:test';
import assert from 'node:assert/strict';
import {createRelease,wakeHeight} from '../presentation/swell.js';

const stop=[{time:0,speed:8},{time:2,speed:0}];

test('the disappearing hull wave becomes a continuous, spreading free surface',()=>{
  const map=createRelease();
  assert.equal(map.width,128);
  assert.equal(map.height,256);
  assert.equal(map.update(1.999,stop),false);
  assert.equal(map.update(2,stop),true);
  for(let j=52;j<=128;j++)for(let i=24;i<=104;i++){
    const expected=wakeHeight((i-64)/4,(j-64)/4,8);
    assert.ok(Math.abs(map.data[j*128+i]-expected)<1e-7);
  }
  function spread(){
    let energy=0,moment=0;
    for(let i=0;i<map.data.length;i++){
      const e=map.data[i]**2;
      energy+=e;
      moment+=e*Math.abs(i%map.width-64)/4;
    }
    return {energy,radius:moment/energy};
  }
  const initial=spread();
  map.update(3,stop);
  const later=spread();
  assert.ok(later.energy>0&&later.energy<initial.energy);
  assert.ok(later.radius>initial.radius+.5);
  for(let i=1;i<64;i++)for(let j=0;j<256;j++){
    assert.ok(Math.abs(map.data[j*128+64+i]-map.data[j*128+64-i])<1e-7);
  }
});

test('each transverse Fourier mode follows deep-water dispersion after a stop',()=>{
  const map=createRelease();
  // Direct projection of the real height field, without the solver's FFT.
  // Summing over the aft axis leaves only kd=0, so initial vertical velocity vanishes.
  function project(n){
    let h=0;
    for(let i=0;i<map.data.length;i++)h+=map.data[i]*Math.cos(2*Math.PI*n*(i%128-64)/128);
    return h;
  }
  const modes=[3,5,9,15];
  map.update(2,stop);
  const amplitudes=modes.map(project);
  for(const dt of [.37,1.27]){
    map.update(2+dt,stop);
    modes.forEach((n,i)=>{
      const k=2*Math.PI*n/32;
      const expected=amplitudes[i]*Math.cos(Math.sqrt(9.81*k)*dt)*Math.exp(-(.38+.024*k*k)*dt);
      assert.ok(Math.abs(amplitudes[i])>.01);
      assert.ok(Math.abs(project(n)-expected)<1e-5);
    });
  }
});

test('a moving grid leaves free waves in the water frame on acceleration',()=>{
  const map=createRelease();
  const speed=3,course=[{time:0,speed:0},{time:1,speed}];
  const k=2*Math.PI*2/64,omega=Math.sqrt(9.81*k),dt=.75;
  // Integrate an axial mode over the grid. At the second sample, convert
  // the local aft coordinate back to the original stationary frame.
  function axial(t){
    map.update(1+t,course);
    let c=0,s=0;
    for(let j=0;j<map.height;j++){
      let sum=0;
      for(let i=0;i<map.width;i++)sum+=map.data[j*map.width+i];
      const phase=k*((j-64)*.25-speed*t);
      c+=sum*Math.cos(phase);
      s+=sum*Math.sin(phase);
    }
    return [c,s];
  }
  const [c0,s0]=axial(0),[c,s]=axial(dt);
  const loss=Math.exp(-(.38+.024*k*k+.094*speed)*dt);
  const position=Math.cos(omega*dt),velocity=k*speed/omega*Math.sin(omega*dt);
  assert.ok(Math.hypot(c0,s0)>.01);
  assert.ok(Math.abs(c-loss*(c0*position+s0*velocity))<1e-5);
  assert.ok(Math.abs(s-loss*(s0*position-c0*velocity))<1e-5);
});

test('speed log replay tolerates skipped frames, repeated values, seeks and in-place edits',()=>{
  const map=createRelease();
  const log=[...stop,{time:2.1,speed:0},{time:2.6,speed:4},{time:2.61,speed:0}];
  for(const t of [2,2.1,2.6,2.61,3,8.61,2.7,1,3]){
    const fresh=createRelease();
    assert.equal(map.update(t,log),fresh.update(t,log.filter(({time})=>time!==2.1)));
    assert.deepEqual(map.data,fresh.data);
  }
  const before=map.data.slice();
  log[3].speed=9;
  map.update(3,log);
  assert.notDeepEqual(map.data,before);
  const replay=createRelease();
  replay.update(3,log);
  assert.deepEqual(map.data,replay.data);
});

test('age or distance erases a free wave between speed changes',()=>{
  const map=createRelease();
  const course=[...stop,{time:9,speed:10},{time:13,speed:0}];
  for(const time of [8,12.4,19]){
    assert.equal(map.update(time-.01,course),true);
    assert.equal(map.update(time,course),false);
    assert.ok(map.data.every(h=>h===0));
  }
  map.update(13.5,course);
  const fresh=createRelease();
  fresh.update(13.5,[{time:0,speed:10},course[3]]);
  assert.deepEqual(map.data,fresh.data);
});

test('invalid input preserves the last valid map and cache',()=>{
  const map=createRelease();
  map.update(3,stop);
  const before=map.data.slice();
  for(const [t,log] of [[-1,stop],[NaN,stop],[1,[]],[1,undefined],[3,[...stop,{time:4,speed:15}]]]){
    assert.throws(()=>map.update(t,log),RangeError);
    assert.deepEqual(map.data,before);
  }
  assert.equal(map.update(3,stop),true);
  assert.deepEqual(map.data,before);
});
