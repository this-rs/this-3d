import test from 'node:test';
import {deepEqual,ok} from 'node:assert/strict';
import {Vector2,Vector4} from 'three';
import {rippleFrame,foamFrame,updatePhases} from '../presentation/sea-phases.js';

function phases(x,z,time,wind){
  const state={bedOffset:new Vector2(x,z),gridShift:new Vector2(),sprayClock:new Vector4(),
    ripplePhase:rippleFrame.create(),foamPhase:foamFrame.create()};
  updatePhases(state,time,wind);
  return state;
}

function nearTurn(actual,expected){
  const error=actual-expected;
  ok(Math.abs(error-Math.round(error))<2e-7,'UV phase error '+error+' turns');
}

test('rotated ripples and foam retain material coordinates at the longest voyage',()=>{
  const time=1e7,wind=14,x=14e7*(5/13),z=14e7*(-12/13);
  const state=phases(x,z,time,wind),{ripplePhase,foamPhase,gridShift}=state;
  for(const a of [ripplePhase,foamPhase,gridShift.toArray()])ok(a.every(v=>Math.abs(v)<=1));
  const u=x-.66*.24*1.3*time,v=z-.66*.73*1.3*time;
  nearTurn(ripplePhase[2],.218*(.83*u+.55*v));
  nearTurn(ripplePhase[3],.414*(-.55*u+.83*v));
  const a=.913*x-.408*z,b=.408*x+.913*z;
  nearTurn(foamPhase[0],.084*a+17*time/4096);
  nearTurn(foamPhase[1],.117*b-23*time/4096);
  nearTurn(foamPhase[2],.091*b-17*time/4096);
  nearTurn(foamPhase[3],.077*a+23*time/4096);
  nearTurn(foamPhase[8],.24*(1.41*a-.63*b));
  nearTurn(foamPhase[9],.353*(.63*a+1.41*b));
  nearTurn(gridShift.x,.5*x);
  nearTurn(gridShift.y,.5*z);
  updatePhases(state,1,1);
  updatePhases(state,time,wind);
  deepEqual(state,phases(x,z,time,wind));
});

test('each droplet keeps its launch cycle and pulse through clock boundaries',()=>{
  const tau=2*Math.PI;
  for(const centre of [0.54,540,4096,9999999.54]){
    for(const t of [centre-1e-6,centre+1e-6]){
      // Round exactly as on upload to WebGL.
      const [fraction,cycle,a,b]=phases(0,0,t,0).sprayClock.toArray().map(Math.fround);
      const site=.12,flight=site+fraction,age=.54*(flight%1);
      const birth=t-age;
      const expected=Math.floor(t/.54+site);
      ok((cycle+Math.floor(flight))%1000===expected%1000);
      ok(Math.abs(birth-.54*(expected-site))<1e-7);
      nearTurn((a-14.8*age)/tau,14.8*birth/tau);
      nearTurn((b-23.1*age)/tau,23.1*birth/tau);
    }
  }
});
