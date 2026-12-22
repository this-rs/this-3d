// How finely, how much memory, for whom, and how many at once: the budgets of
// a cell residency beside those of `cell-residency.test.mjs`.
import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createCellResidency} from '@this-rs/3d/cell-residency';
import {seeded} from '../support/random.mjs';

const flush=()=>new Promise(resolve=>setImmediate(resolve)), keyOf=cell=>cell.join(',');
// A loader that answers when told to, and keeps the books: what it made, for whom, how big, released how often.
function loader(sizeOf=()=>undefined){
  const pending=[], made=[];
  return {pending,made,
    prepare:(cell,{signal,revision,level})=>new Promise((resolve,reject)=>pending.push({cell,revision,level,signal,fail:reason=>reject(new Error(reason)),
      finish(){const resource={cell:keyOf(cell),revision,level,bytes:sizeOf(level,cell,revision),disposed:0,dispose(){this.disposed++;}};made.push(resource);resolve(resource);}})),
    async answer(which=()=>true){await flush();for(const request of pending.filter(which)){pending.splice(pending.indexOf(request),1);request.finish();}await flush();},
    alive:()=>made.filter(resource=>!resource.disposed),
    clean:()=>deepEqual(made.filter(resource=>resource.disposed!==1),[])};
}
const rings=(residency,focus)=>{const out={};for(const {cell,level} of residency.resident()){const d=Math.max(Math.abs(cell[0]-focus[0]),Math.abs(cell[1]-focus[1]));(out[d]??=new Set()).add(level);}return Object.fromEntries(Object.entries(out).map(([d,set])=>[d,[...set].sort()]));};
// Pumps, answers and commits until nothing more happens.
const settle=async(residency,io,from)=>{let tick=from;for(let quiet=0;quiet<3;tick++){const {loading}=residency.pump();await io.answer();const {added,removed}=residency.commit(tick);quiet=loading||added.length||removed.length?0:quiet+1;ok(tick<from+400,'never settles');}return tick;};

test('a cell is as fine as it is near: finer at once, coarser only past the margin, and what shows stays until the next is there',async()=>{
  const io=loader(), residency=createCellResidency({cellSize:10,levels:[1,3,5],keepRadius:6,maxResident:169,maxLoading:64,maxReplacing:64,prepare:io.prepare});
  residency.focus([0,0]);
  let tick=await settle(residency,io,0);
  equal(residency.resident().length,121);deepEqual(rings(residency,[0,0]),{0:[0],1:[0],2:[1],3:[1],4:[2],5:[2]});
  // One cell east. Ahead, finer; behind, nothing is made coarser yet: the margin is one cell.
  residency.focus([10,0]);
  const asked=residency.pump();
  await flush();
  const sorted=list=>list.map(({cell,level})=>keyOf(cell)+':'+level).sort();
  deepEqual(sorted(io.pending),sorted([...[-1,0,1].map(j=>({cell:[2,j],level:0})),...Array.from({length:7},(_,k)=>({cell:[4,k-3],level:1})),...Array.from({length:11},(_,k)=>({cell:[6,k-5],level:2}))]));
  equal(asked.loading,21);
  // They are late: what is there stays there.
  const before=residency.resident();
  deepEqual([residency.commit(tick).added,residency.resident()],[[],before]);tick++;
  await io.answer();
  const {added,removed}=residency.commit(tick++);
  deepEqual([added.length,removed.length],[21,0]);
  deepEqual(added.filter(({cell})=>cell[0]===2),[-1,0,1].map(j=>({cell:[2,j],revision:0,level:0})));
  // Two cells east: now those left two rings behind are made coarser, and the far column leaves.
  residency.focus([20,0]);tick=await settle(residency,io,tick);
  deepEqual(rings(residency,[2,0]),{0:[0],1:[0],2:[0,1],3:[1],4:[1,2],5:[2],6:[2]});
  // Across a border and back, forty times: twenty-one finer ahead and ten coarser behind the first time, and no more.
  const started=residency.stats().started;
  for(let n=0;n<40;n++){residency.focus([n%2?20:29.9,0]);residency.pump();await io.answer();residency.commit(tick++);}
  equal(residency.stats().started-started,31);
  residency.close();io.clean();
});

test('a level that nobody wants any more is not waited for, and one that comes for an empty cell is better than nothing',async()=>{
  const io=loader(), residency=createCellResidency({cellSize:1,levels:[0,2],keepRadius:3,maxResident:49,maxLoading:64,maxReplacing:8,prepare:io.prepare});
  residency.focus([0,0]);residency.pump();await flush();
  // Before anything has come, the centre moves on: the cell that was to be fine comes fine, and is replaced later.
  residency.focus([2,0]);residency.pump();
  equal(residency.stats().cancelled,5,'only the column left behind');
  await io.answer();
  deepEqual(residency.commit(0).added.find(({cell})=>keyOf(cell)==='0,0'),{cell:[0,0],revision:0,level:0});
  let tick=await settle(residency,io,1);
  // The cell ahead is asked for finer; the way turns before it comes.
  residency.focus([3,0]);residency.pump();await flush();
  const finer=io.pending.find(({cell,level})=>keyOf(cell)==='3,0'&&level===0);
  ok(finer&&!finer.signal.aborted);
  residency.focus([2,0]);residency.pump();
  equal(finer.signal.aborted,true);
  await io.answer();tick=await settle(residency,io,tick);
  equal(residency.resident().find(({cell})=>keyOf(cell)==='3,0').level,1);
  // A level that fails leaves the one that is there; so does another failure of the source, until it changes.
  residency.focus([3,0]);residency.pump();await flush();
  io.pending.splice(0).forEach(request=>request.level===0?request.fail('no such file'):request.finish());await flush();
  const said=residency.commit(tick++);
  deepEqual(said.failed,[{cell:[3,0],revision:0,reason:'no such file'}]);
  tick=await settle(residency,io,tick);
  equal(residency.resident().find(({cell})=>keyOf(cell)==='3,0').level,1);
  equal(residency.invalidate([3,0]),1);tick=await settle(residency,io,tick);
  deepEqual(residency.resident().find(({cell})=>keyOf(cell)==='3,0'),{cell:[3,0],revision:1,level:0});
  residency.close();io.clean();
});

test('memory has a budget: what is resident never passes it; everything coarse first, then the nearest finer, then the next',async t=>{
  const sizes=[100,30,10], kinds=level=>({ram:sizes[level],gpu:2*sizes[level]});
  // What an allocation done by hand gives: the coarsest to all, nearest first, then as fine as is wanted, nearest first.
  const byHand=(focus,most)=>{
    const near=({cell})=>Math.max(Math.abs(cell[0]-focus[0]),Math.abs(cell[1]-focus[1])), out=[];
    let left=most.gpu;
    for(let i=-5;i<=5;i++)for(let j=-5;j<=5;j++)out.push({cell:[focus[0]+i,focus[1]+j]});
    out.sort((a,b)=>near(a)-near(b)||a.cell[0]-b.cell[0]||a.cell[1]-b.cell[1]);
    for(const row of out)if(left>=20){row.level=2;left-=20;}
    for(const row of out)if(row.level!==undefined)for(let level=near(row)<=1?0:near(row)<=2?1:2;level<2;level++)if(left>=2*sizes[level]-20){left-=2*sizes[level]-20;row.level=level;break;}
    return out.filter(({level})=>level!==undefined).map(({cell,level})=>keyOf(cell)+':'+level).sort();
  };
  // Not enough for all of them at their coarsest; enough for that and four fine ones; for nine and eight more; for all.
  for(const [most,fine] of [[{ram:1500,gpu:2000},0],[{ram:1700,gpu:3200},4],[{ram:4000,gpu:4400},9],[{ram:9000,gpu:9000},9]]){
    const io=loader(kinds), residency=createCellResidency({cellSize:10,levels:[1,2,5],keepRadius:6,maxResident:169,maxLoading:8,maxReplacing:4,maxBytes:most,prepare:io.prepare});
    const random=seeded(5), at=[0,0];
    let tick=0, full=0;
    const books=()=>{
      const {bytes,loading,ready}=residency.stats(), alive=io.alive(), list=residency.resident();
      for(const kind of ['ram','gpu']){
        ok(bytes[kind].resident<=most[kind],kind+' at '+tick+': '+bytes[kind].resident);
        equal(bytes[kind].resident,list.reduce((sum,{level})=>sum+kinds(level)[kind],0));
        ok(bytes[kind].held>=alive.reduce((sum,resource)=>sum+resource.bytes[kind],0));
        if(!loading&&!ready)equal(bytes[kind].held,bytes[kind].resident);
      }
      if(bytes.gpu.resident>.85*most.gpu)full++;
    };
    for(;tick<500;tick++){
      if(tick%7===0){at[0]+=Math.round(random()*4-2)*5;at[1]+=Math.round(random()*4-2)*5;residency.focus(at);}
      residency.pump();await io.answer(()=>random()<.4);residency.commit(tick);books();
    }
    tick=await settle(residency,io,tick);books();
    // From afar, so that nothing is finer than asked because it was so before.
    residency.focus([at[0]+500,at[1]]);tick=await settle(residency,io,tick);
    residency.focus(at);tick=await settle(residency,io,tick);books();
    const focus=residency.cellOf(at), there=residency.resident().filter(({cell})=>Math.max(Math.abs(cell[0]-focus[0]),Math.abs(cell[1]-focus[1]))<=5).map(({cell,level})=>keyOf(cell)+':'+level).sort();
    deepEqual(there,byHand(focus,most));equal(there.filter(row=>row.endsWith(':0')).length,fine);
    if(most.gpu<9000)ok(full>250,'the budget was used: '+full);
    t.diagnostic(most.gpu+' bytes: '+JSON.stringify(residency.stats()));
    residency.close();io.clean();
  }
});

test('cells that weigh more than was thought: what is published fits all the same, and nothing is asked for without end',async()=>{
  // From ten to a hundred and ten bytes. Nobody says beforehand how many, or someone says twenty.
  for(const told of [undefined,()=>({ram:20})]){
    const weigh=(level,[i,j])=>({ram:10+Math.abs(i*7919+j*104729)%101}), io=loader(weigh), most={ram:900};
    const residency=createCellResidency({cellSize:10,loadRadius:2,keepRadius:3,maxResident:49,maxLoading:25,maxReplacing:4,maxBytes:most,...(told?{bytesOf:told}:{}),prepare:io.prepare}), random=seeded(12);
    let tick=0, short=0;
    for(const at=[0,0];tick<600;tick++){
      if(tick%9===0){at[0]+=Math.round(random()*4-2)*10;at[1]+=Math.round(random()*4-2)*10;residency.focus(at);}
      residency.pump();await io.answer(()=>random()<.5);
      const {ready}=residency.stats(), {added}=residency.commit(tick), {bytes}=residency.stats();
      ok(bytes.ram.resident<=most.ram,'at '+tick+': '+bytes.ram.resident);if(added.length<ready)short++;
    }
    ok(short>(told?20:0),'some had to wait for their place: '+short);
    tick=await settle(residency,io,tick);
    const {started,cancelled,bytes}=residency.stats();
    // What a cell weighed when it was here is remembered: it is not asked for again in vain.
    ok(cancelled<.2*started&&bytes.ram.resident>.8*most.ram,JSON.stringify(residency.stats()));equal(bytes.ram.held,bytes.ram.resident);
    residency.close();io.clean();
  }
});

test('one that alone is too big is told; told beforehand how big each is, no more is asked for than there is room for',async()=>{
  const sizes=[100,30,10], kinds=level=>({ram:sizes[level]}), most={ram:1500};
  const huge=loader(()=>({ram:9e9})), single=createCellResidency({cellSize:1,loadRadius:0,maxResident:1,maxBytes:{ram:1e6},prepare:huge.prepare});
  single.pump();await huge.answer();
  deepEqual(single.commit(0).failed.map(({reason})=>reason),['the cell takes 9000000000 bytes of ram and all of them may take 1000000']);
  equal(single.pump().loading,0);
  const exact=loader(kinds), careful=createCellResidency({cellSize:10,levels:[1,2,5],maxResident:169,maxLoading:64,maxReplacing:8,maxBytes:most,bytesOf:(cell,{level})=>kinds(level),prepare:exact.prepare});
  let when=0;
  for(let n=0;n<12;n++){careful.focus([n*10,0]);when=await settle(careful,exact,when);}
  // Both versions of a cell that is being replaced are held for a while: eight at most, a hundred bytes each.
  const {ram}=careful.stats().bytes;
  ok(ram.peakResident<=most.ram&&ram.peakResident>.95*most.ram&&ram.peakHeld<=most.ram+8*100,JSON.stringify(ram));
  equal(careful.stats().cancelled,0,'nothing was asked for in vain');
  for(const bytes of [{ram:-1},{ram:NaN},{ram:'1'},7,null]){
    const lying=loader(()=>bytes), odd=createCellResidency({cellSize:1,loadRadius:0,maxResident:1,prepare:lying.prepare});
    odd.pump();await lying.answer();
    equal(odd.commit(0).failed[0].reason,'bytes must be a number of bytes for each kind of memory');
    odd.close();lying.clean();
  }
  single.close();careful.close();huge.clean();exact.clean();
});

test('several who move: ground for each, the nearest to any of them first, and one that is left alone keeps nothing',async()=>{
  const io=loader(), residency=createCellResidency({cellSize:10,loadRadius:1,keepRadius:2,maxResident:20,maxLoading:20,prepare:io.prepare});
  deepEqual(residency.focus([[0,0],[1000,0]]),[[0,0],[100,0]]);
  let tick=await settle(residency,io,0);
  equal(residency.resident().length,18);deepEqual(residency.missing(),[]);
  // A third, and room for twenty: the three centres are there, and as much around each as fits.
  residency.focus([[0,0],[1000,0],[0,1000]]);tick=await settle(residency,io,tick);
  const there=new Set(residency.resident().map(({cell})=>keyOf(cell)));
  equal(there.size,20);ok(['0,0','100,0','0,100'].every(key=>there.has(key)));
  ok(residency.missing().length===7&&residency.missing().every(([i,j])=>Math.max(Math.abs(i),Math.abs(j))%100<=1||i>=99||j>=99));
  // They meet: one neighbourhood.
  residency.focus([[0,0],[4,4],[-3,2]]);tick=await settle(residency,io,tick);
  deepEqual(residency.resident().map(({cell})=>keyOf(cell)),['-1,-1','-1,0','-1,1','0,-1','0,0','0,1','1,-1','1,0','1,1']);
  for(const bad of [[],[[0]],[[0,NaN]],Array.from({length:65},()=>[0,0]),'0,0'])throws(()=>residency.focus(bad),/focus/);
  residency.close();io.clean();
});

test('so many at a time: the nearest come first, the farthest go first, and none is lost',async()=>{
  const io=loader(), residency=createCellResidency({cellSize:10,loadRadius:2,keepRadius:2,maxResident:60,maxLoading:64,maxPublishing:4,maxRetiring:3,prepare:io.prepare});
  residency.focus([0,0]);residency.pump();await io.answer();
  const order=[];
  for(let tick=0;tick<8;tick++){const {added}=residency.commit(tick);ok(added.length<=4);order.push(...added.map(({cell})=>Math.max(...cell.map(Math.abs))).sort());}
  deepEqual(order,[...order].sort());equal(order.length,25);
  residency.focus([50,0]);residency.pump();await io.answer();
  let left=0;
  for(let tick=8;left<25;tick++){const {removed}=residency.commit(tick);ok(removed.length<=3&&tick<30);left+=removed.length;}
  // A host may have less room than that in one tick.
  residency.focus([0,0]);residency.pump();await io.answer();
  deepEqual([residency.commit(40,()=>{},{publish:0,retire:0}),residency.commit(41,()=>{},{publish:1,retire:2})].map(({added,removed})=>[added.length,removed.length]),[[0,0],[1,2]]);
  residency.close();io.clean();
});

test('what the host refuses is released and what it was to replace stays; what it withdraws leaves, and is not asked for until it changes',async()=>{
  const io=loader(), residency=createCellResidency({cellSize:10,loadRadius:1,maxResident:9,maxLoading:9,keepRadius:1,maxReplacing:9,prepare:io.prepare});
  residency.pump();await io.answer();
  const first=residency.commit(0,()=>({refused:[{cell:[1,1],reason:'no room on stage'}]}));
  deepEqual([first.added.length,first.failed],[8,[{cell:[1,1],revision:0,reason:'no room on stage'}]]);
  equal(residency.pump().loading,0);deepEqual(residency.missing(),[[1,1]]);
  const old=io.made.find(({cell})=>cell==='0,0');
  residency.invalidate([0,0]);residency.pump();await io.answer();
  const second=residency.commit(1,()=>({refused:[{cell:[0,0],reason:'not this one'}]}));
  deepEqual([second.added,second.failed,old.disposed],[[],[{cell:[0,0],revision:1,reason:'not this one'}],0]);
  deepEqual(residency.resident().find(({cell})=>keyOf(cell)==='0,0'),{cell:[0,0],revision:0});
  equal(residency.pump().loading,0,'asked for once');
  equal(residency.withdraw([0,0],'nobody sees it'),true);equal(residency.withdraw([5,5],''),false);
  equal(residency.pump().loading,0);
  const third=residency.commit(2);
  deepEqual([third.removed,third.failed,old.disposed],[[[0,0]],[{cell:[0,0],revision:0,reason:'nobody sees it'}],1]);
  equal(residency.pump().loading,1,'the revision that was refused is not the one withdrawn: that one may be tried');
  await io.answer();deepEqual(residency.commit(3).added,[{cell:[0,0],revision:1}]);
  residency.withdraw([0,0],'nor this');residency.commit(4);equal(residency.pump().loading,0);
  // Its source changes: it is asked for. So is one that was left behind and is met again.
  residency.invalidate([0,0]);equal(residency.pump().loading,1);await io.answer();residency.commit(5);
  residency.focus([1000,0]);const tick=await settle(residency,io,6);
  residency.focus([0,0]);await settle(residency,io,tick);
  deepEqual([residency.resident().length,residency.missing()],[9,[]]);
  residency.close();io.clean();
});

test('options that mean nothing are refused',()=>{
  const fine={cellSize:1,levels:[1,2],maxResident:25,prepare(){}};
  createCellResidency(fine).close();
  for(const more of [{levels:[]},{levels:[2,1]},{levels:[1,1]},{levels:[1.5]},{levels:[0,1,2,3,4,5,6,7,8]},{levels:[1,25],maxResident:4096},{levels:'1'},{loadRadius:3,maxResident:49},{maxPublishing:0},{maxRetiring:.5},{maxBytes:null},{maxBytes:{ram:0}},{maxBytes:{ram:'1'}},{bytesOf:4},{maxResident:24}])
    throws(()=>createCellResidency({...fine,...more}),/cell residency/,JSON.stringify(more));
});
