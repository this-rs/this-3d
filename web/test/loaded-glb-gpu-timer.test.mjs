import test from 'node:test';
import {deepEqual,equal,ok,rejects} from 'node:assert/strict';
import {collectGpuPass,elapsedTimer} from '../examples/loaded-glb-profile/gpu-timer.mjs';

const ext={TIME_ELAPSED_EXT:0x88bf,QUERY_COUNTER_BITS_EXT:0x8864,GPU_DISJOINT_EXT:0x8fbb};
function fixture({readyAfter=1,disjointAt=-1,loseAt=-1,durations=[2_000_000],disjointOnRead=false}={}){
  let frame=0,number=0,active,disjoint=false;
  const queries=[],deleted=[],reads=[];
  const gl={
    QUERY_RESULT_AVAILABLE:0x8867,QUERY_RESULT:0x8866,
    isContextLost:()=>frame>=loseAt&&loseAt>=0,
    getParameter(k){equal(k,ext.GPU_DISJOINT_EXT);const value=disjoint;disjoint=false;return value;},
    createQuery(){const query={number:number++,issued:frame};queries.push(query);return query;},
    beginQuery(target,query){equal(target,ext.TIME_ELAPSED_EXT);equal(active,undefined);active=query;},
    endQuery(target){equal(target,ext.TIME_ELAPSED_EXT);ok(active);active=undefined;},
    getQueryParameter(query,pname){
      ok(query!==active);
      if(pname===this.QUERY_RESULT_AVAILABLE)return frame-query.issued>=readyAfter;
      equal(pname,this.QUERY_RESULT);
      ok(frame-query.issued>=readyAfter,'must not read an unavailable timer result');
      if(disjointOnRead)disjoint=true;
      reads.push(query);
      return durations[query.number%durations.length];
    },
    deleteQuery(query){ok(query!==active);deleted.push(query);},
  };
  return {gl,queries,deleted,reads,nextFrame:async()=>{frame++;if(frame===disjointAt)disjoint=true;}};
}

test('absent GL extension or zero counter bits cannot supply timings',()=>{
  deepEqual(elapsedTimer({getExtension:()=>null}),{ext:null,counterBits:null});
  const gl={getExtension:()=>ext,getQuery:()=>0};
  deepEqual(elapsedTimer(gl),{ext:null,counterBits:0});
  gl.getQuery=(target,pname)=>{equal(target,ext.TIME_ELAPSED_EXT);equal(pname,ext.QUERY_COUNTER_BITS_EXT);return 64;};
  deepEqual(elapsedTimer(gl),{ext,counterBits:64});
});

test('each complete GPU elapsed query is read later and deleted once',async()=>{
  const {gl,queries,deleted,reads,nextFrame}=fixture({readyAfter:2});
  let draws=0;
  const result=await collectGpuPass(gl,ext,()=>draws++,nextFrame,{frames:4});
  equal(draws,4);
  deepEqual(result,{status:'measured',attempted:4,invalid:0,unallocated:0,unready:0,nanoseconds:Array(4).fill(2_000_000)});
  deepEqual(reads,queries);deepEqual(deleted,queries);
});

test('a late disjoint or context loss discards the whole pass, including previously read timestamps',async()=>{
  for(const [status,options] of [['disjoint',{disjointAt:4}],['context-lost',{loseAt:4}]]){
    const {gl,queries,deleted,reads,nextFrame}=fixture(options);
    const result=await collectGpuPass(gl,ext,()=>{},nextFrame,{frames:6});
    equal(result.status,status);ok(reads.length>0);
    deepEqual(result.nanoseconds,[]);deepEqual(deleted,queries);
  }
  const {gl,nextFrame}=fixture({disjointOnRead:true});
  const late=await collectGpuPass(gl,ext,()=>{},nextFrame,{frames:4});
  equal(late.status,'disjoint');deepEqual(late.nanoseconds,[]);
});

test('pending timers are dropped at the polling bound and invalid values are not timings',async()=>{
  const waiting=fixture({readyAfter:100});
  const unavailable=await collectGpuPass(waiting.gl,ext,()=>{},waiting.nextFrame,{frames:4,maxWaitFrames:2});
  equal(unavailable.status,'unavailable');
  equal(unavailable.unready,4);
  deepEqual(waiting.reads,[]);deepEqual(waiting.deleted,waiting.queries);
  const partial=fixture({durations:[0,Infinity,2_000_000]});
  const result=await collectGpuPass(partial.gl,ext,()=>{},partial.nextFrame,{frames:3});
  equal(result.status,'partial');equal(result.invalid,2);deepEqual(result.nanoseconds,[2_000_000]);
});

test('a render failure still ends and deletes its active query',async()=>{
  const {gl,deleted,queries,nextFrame}=fixture();
  await rejects(collectGpuPass(gl,ext,()=>{throw new Error('test render failure');},nextFrame,{frames:2}),/test render failure/);
  deepEqual(deleted,queries);equal(queries.length,1);
});

test('prepare samples the pose before opening each WebGL elapsed query',async()=>{
  const {gl,nextFrame}=fixture();
  const events=[],begin=gl.beginQuery;
  gl.beginQuery=(target,query)=>{events.push('begin');begin(target,query);};
  await collectGpuPass(gl,ext,()=>events.push('render'),nextFrame,{
    frames:2,prepare:i=>events.push('sample-'+i),
  });
  deepEqual(events,['sample-0','begin','render','sample-1','begin','render']);
});
