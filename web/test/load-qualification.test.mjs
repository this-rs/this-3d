import test from 'node:test';
import {equal, deepEqual, throws, ok} from 'node:assert/strict';
import {judge, gate, middleOf, growth, curveOf, qualificationExit} from '../examples/load-budget/measure.mjs';
import {PROFILES} from '../examples/load-budget/profiles.mjs';

const profile={name:'synthetic',hardware:'controlled clock',fixedAt:'2026-12-24',budget:{tick:5,cycles:{worlds:0,heapGrowth:0}}};
const fine={tick:4,cycles:{worlds:0,heapGrowth:-1}};
const match={matches:true};

test('a qualification needs positive explicit identity and a real date, not just a label',()=>{
  equal(judge(fine,profile).verdict,'unqualified');
  equal(judge(fine,profile,{matches:1}).verdict,'unqualified');
  equal(judge(fine,profile,match).verdict,'pass');
  for(const name of ['', ' '])throws(()=>judge(fine,{...profile,name},match),/profile/);
  for(const fixedAt of ['2026-02-29','2026-02-31','2026-99-99','2026-12-24T00:00:00Z'])throws(()=>judge(fine,{...profile,fixedAt},match),/profile/);
  equal(judge(fine,{...profile,fixedAt:'2028-02-29'},match).verdict,'pass');
});

test('missing and nonfinite durations are distinct; signed growth is allowed only on known paths',()=>{
  for(const tick of [null,undefined,'4']) {
    const verdict=judge({...fine,tick},profile,match);
    deepEqual([verdict.verdict,verdict.missing],['unqualified',['tick']]);
  }
  for(const tick of [-1,NaN,Infinity,-Infinity]) {
    const verdict=judge({...fine,tick},profile,match);
    deepEqual([verdict.verdict,verdict.invalid],['fail',['tick']]);
  }
  const bad=judge({...fine,cycles:{...fine.cycles,worlds:-1}},profile,match);
  deepEqual([bad.verdict,bad.invalid],['fail',['cycles.worlds']]);
  equal(judge(fine,profile,match).verdict,'pass');
  equal(judge({...fine,cycles:{...fine.cycles,heapGrowth:1}},profile,match).verdict,'fail');
});

test('legacy file gate remains diagnostic without identity; null is not a measurement',()=>{
  const budget={profile:'synthetic clock',fixedAt:'2026-12-24',p95Ms:5,heapGrowthPerCycle:0};
  const row={run:{p95:4},residency:{heapGrowthPerCycle:-1}};
  equal(gate(row,budget).verdict,'unqualified');
  equal(gate(row,budget,match).verdict,'pass');
  equal(gate({...row,run:{p95:null}},budget,match).verdict,'unqualified');
  equal(gate({...row,run:{p95:-Infinity}},budget,match).verdict,'fail');
  equal(gate(row,{...budget,fixedAt:'2026-02-31'},match).verdict,'unqualified');
});

test('aggregate invalid samples cannot become valid by a median or curve',()=>{
  for(const value of [-1,NaN,Infinity,-Infinity,undefined])equal(middleOf([1,value,2]),null);
  equal(middleOf([1,4,2]),2);
  equal(growth([1,2,Infinity,4]),null);
  equal(growth([1,2,-1,4]),null);
  equal(growth([3,3,3,2,1,0]),-1);
  deepEqual(curveOf({bodies:{1:{tick:{p50:1}},4:{tick:{p50:Infinity}}}},['bodies']),{});
});

test('host and engine identity are checked, not inferred from requested profile',()=>{
  const host={name:'GitHub-hosted macos26',cpu:'Apple M1 (Virtual)',cores:3,memoryGB:7,node:'v24.24.0'};
  const chrome={...host,engine:'chrome 159.0.8154.59',drawnBy:'ANGLE (Apple, ANGLE Metal Renderer: Apple Paravirtual device, Unspecified Version)'};
  const m=PROFILES['web-m1-chrome'].matches;
  ok(m(chrome));ok(PROFILES['headless-m1'].matches(host));
  for(const row of [{...chrome,name:'local'},{...chrome,cpu:'Apple M1 Pro'},{...chrome,cores:4},{...chrome,memoryGB:8},{...chrome,node:'v22.1.0'},{...chrome,platform:'linux'},{...chrome,arch:'x64'},{...chrome,drawnBy:null},{...chrome,drawnBy:'unknown'},{...chrome,drawnBy:'SwiftShader'},{...chrome,engine:'Safari 27.2'}])equal(m(row),false);
  ok(PROFILES['web-m1-safari'].matches({...host,engine:'Safari 27.2',drawnBy:'Apple GPU'}));
  equal(PROFILES['desktop-m1'].matches({...host,engine:'Safari 27.2',drawnBy:'Apple GPU'}),false);
  const linux={name:'GitHub-hosted ubuntu24',platform:'linux',arch:'x64',node:'v24.1.0',engine:'chrome 159',drawnBy:'ANGLE SwiftShader'};
  ok(PROFILES['headless-ci'].matches(linux));ok(PROFILES['web-ci'].matches(linux));
  for(const engine of ['firefox 162','WebKitGTK 2.50','MiniBrowser 2.50'])ok(PROFILES['web-ci'].matches({...linux,engine,drawnBy:'llvmpipe'}));
  // As the hosted machines tell it, on the day that the profiles were written: WebKit says `Apple GPU` wherever it is.
  for(const [engine,drawnBy] of [['chrome 158.0.8127.88','ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'],['firefox 161.0','llvmpipe, or similar'],['MiniBrowser 2.52.6','Apple GPU']])
    ok(PROFILES['web-ci'].matches({...linux,engine,drawnBy}),engine);
  // `ubuntu-latest` is one image or the next, from one job to another: what is held there is no time.
  for(const name of ['GitHub-hosted ubuntu24','GitHub-hosted ubuntu26'])ok(PROFILES['headless-ci'].matches({...linux,name}),name);
  for(const engine of ['chrome 158.0.8127.88','firefox 161.0'])equal(PROFILES['web-ci'].matches({...linux,engine,drawnBy:'Apple GPU'}),false);
  equal(PROFILES['web-m1-safari'].matches({...linux,engine:'MiniBrowser 2.52.6',drawnBy:'Apple GPU'}),false);
  equal(PROFILES['web-ci'].matches({...linux,name:'local'}),false);
  equal(PROFILES['web-ci'].matches({...linux,drawnBy:null}),false);
});

test('command success requires all profiles pass; controlled failure needs its own cause',()=>{
  const pass={verdict:'pass',exceeded:[]},unqualified={verdict:'unqualified',exceeded:[]},fail=path=>({verdict:'fail',exceeded:[{path}]});
  equal(qualificationExit([]),0); // report only
  equal(qualificationExit([],{qualify:true}),2);
  equal(qualificationExit([pass,unqualified],{qualify:true}),2);
  equal(qualificationExit([pass,fail('cycles.worlds')],{qualify:true}),1);
  equal(qualificationExit([pass],{qualify:true}),0);
  // On any machine, to look for a failure alone: nothing is claimed of it, and a failure is still one.
  equal(qualificationExit([pass,unqualified],{qualify:true,elsewhere:true}),0);
  equal(qualificationExit([unqualified,fail('cycles.worlds')],{qualify:true,elsewhere:true}),1);
  equal(qualificationExit([],{qualify:true,elsewhere:true}),2);
  equal(qualificationExit([fail('bodies.4.tick.p95')],{qualify:true,expectedFault:'slow'}),0);
  equal(qualificationExit([fail('cycles.worlds')],{qualify:true,expectedFault:'kept'}),0);
  equal(qualificationExit([fail('cycles.worlds')],{qualify:true,expectedFault:'slow'}),1);
  equal(qualificationExit([fail('bodies.4.tick.p95')],{qualify:true,expectedFault:'kept'}),1);
  equal(qualificationExit([unqualified],{qualify:true,expectedFault:'slow'}),1);
});
