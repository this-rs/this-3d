// Real files, from a disk and over a network, read and decoded off the main thread.
import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {createCellLoader} from '@this-rs/3d/cell-loader/node';
import {createCellLoader as createPageLoader} from '@this-rs/3d/cell-loader';
import {decodeTile,encodeTile,tileMesh} from '@this-rs/3d/cell-tiles';
import {serveCells} from '../support/cell-work.js';
import {cellsOf,heightAt,nameOf,tileFile} from '../support/country-fixture.mjs';

const folder=async(t,rows)=>{
  const dir=await mkdtemp(join(tmpdir(),'cells-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await Promise.all(rows.map(([name,bytes])=>writeFile(join(dir,name),bytes)));
  return dir;
};
const inFolder=dir=>(cell,{level})=>pathToFileURL(join(dir,nameOf(cell,level)));
// A server that reads those files, and does what it is told with the requests it gets.
const served=async(t,dir,rule=()=>undefined)=>{
  const seen=[], open=new Set(), server=createServer(async(req,res)=>{
    const row={url:req.url,closed:false};
    seen.push(row);open.add(res);res.on('close',()=>{row.closed=!res.writableFinished;open.delete(res);});
    const said=await rule(req,res,seen.filter(({url})=>url===req.url).length);
    if(said==='mine')return;
    try{const bytes=await readFile(join(dir,req.url.slice(1)));res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length}).end(said?.change?said.change(bytes):bytes);}
    catch{res.writeHead(404).end();}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>{for(const res of open)res.destroy();return new Promise(done=>server.close(done));});
  const base='http://127.0.0.1:'+server.address().port+'/';
  return {seen,urlOf:(cell,{level})=>base+nameOf(cell,level)};
};
const plain=({took,network,tries,...answer})=>JSON.parse(JSON.stringify(answer,(_,v)=>ArrayBuffer.isView(v)?[...v]:v));

test('the same tiles from a disk and from a network, by one worker, by three and by none',async t=>{
  const cells=cellsOf([-1,-1],[1,1]), files=cells.flatMap(cell=>[0,1,2,3].map(level=>[nameOf(cell,level),tileFile(cell,level)])), dir=await folder(t,files), net=await served(t,dir);
  const expected=(cell,level,{heights,mesh})=>{const {heights:grid,...rest}=decodeTile(files.find(([name])=>name===nameOf(cell,level))[1]);
    return plain({tile:heights?{...rest,heights:grid}:rest,...(mesh?{mesh:tileMesh({...rest,heights:grid})}:{}),size:files.find(([name])=>name===nameOf(cell,level))[1].length});};
  for(const [urlOf,network] of [[inFolder(dir),false],[net.urlOf,true]])for(const workers of [0,1,3]){
    const loader=createCellLoader({urlOf,workers});
    t.after(()=>loader.close());
    const asks=cells.flatMap(cell=>[[0,{heights:true}],[1,{mesh:true}],[3,{heights:true,mesh:true}]].map(([level,what])=>({cell,level,what})));
    const answers=await Promise.all(asks.map(({cell,level,what})=>loader.load(cell,{level,...what})));
    answers.forEach((answer,n)=>{
      const {cell,level,what}=asks[n];
      deepEqual(plain(answer),expected(cell,level,what));
      // Arrays of their own, whole: nothing else keeps them alive.
      for(const array of [answer.tile.heights,answer.mesh?.positions,answer.mesh?.normals])if(array)equal(array.buffer.byteLength,array.byteLength);
      equal(answer.network,answer.size);
    });
    const {asked,loaded,bytes,ms,pending}=loader.stats();
    deepEqual([asked,loaded,pending,bytes],[27,27,0,answers.reduce((sum,{size})=>sum+size,0)]);
    ok(ms.read>0&&ms.decode>0&&ms.mesh>0);
    // Asked for again, a file is not read again.
    const again=await loader.load([0,0],{level:0,heights:true});
    deepEqual([again.network,loader.stats().cached],[0,1]);
    deepEqual(plain(again),plain(answers[asks.findIndex(({cell,level})=>nameOf(cell,level)==='0_0_0.t3d')]));
    loader.close();
    await rejects(loader.load([0,0],{heights:true}),/closed/);
    if(network)equal(net.seen.splice(0).length,27);
  }
});

test('a request that is given up is given up at once, and on the wire',async t=>{
  const dir=await folder(t,[[nameOf([0,0],0),tileFile([0,0],0)],[nameOf([1,0],0),tileFile([1,0],0)]]), waiting=[];
  const net=await served(t,dir,(req,res)=>{if(req.url.includes('1_0_0')&&waiting.length<1){waiting.push(res);return 'mine';}});
  for(const workers of [0,1]){
    waiting.length=0;net.seen.length=0;
    const loader=createCellLoader({urlOf:net.urlOf,workers}), controller=new AbortController();
    t.after(()=>loader.close());
    const late=loader.load([1,0],{heights:true,signal:controller.signal}), other=loader.load([0,0],{heights:true});
    await other;
    while(!waiting.length)await new Promise(done=>setTimeout(done,2));
    controller.abort(new Error('not that way'));
    await rejects(late,/not that way/);
    for(let n=0;!net.seen.some(({closed})=>closed);n++){ok(n<500,'the connection stays open');await new Promise(done=>setTimeout(done,2));}
    await rejects(loader.load([1,0],{heights:true,signal:controller.signal}),/not that way/);
    // Asked for afresh, it comes.
    equal((await loader.load([1,0],{heights:true})).tile.cells[0],32);
    const {asked,loaded,cancelled,failed,pending}=loader.stats();
    deepEqual({asked,loaded,cancelled,failed,pending},{asked:3,loaded:2,cancelled:1,failed:0,pending:0});
    loader.close();
  }
});

test('what may pass is tried again, later each time; what will not is told at once',async t=>{
  const dir=await folder(t,[0,1,2,3,4].map(i=>[nameOf([i,0],0),tileFile([i,0],0)]));
  const at=new Map(), rules={
    '/0_0_0.t3d':(res,n)=>n<=2&&(res.writeHead(503).end(),'mine'),
    '/1_0_0.t3d':(res,n)=>n<=1&&(res.destroy(),'mine'),
    // Changed on its way, once: past every cache, the next is whole.
    '/2_0_0.t3d':(res,n)=>n<=1&&{change:bytes=>{const copy=Buffer.from(bytes);copy[90]^=4;return copy;}},
    '/3_0_0.t3d':res=>(res.writeHead(500).end(),'mine')};
  const net=await served(t,dir,(req,res,n)=>{(at.get(req.url)??at.set(req.url,[]).get(req.url)).push(performance.now());return rules[req.url]?.(res,n)||undefined;});
  const loader=createCellLoader({urlOf:net.urlOf,retries:2,backoff:20});
  t.after(()=>loader.close());
  const ask=cell=>loader.load(cell,{heights:true});
  deepEqual((await Promise.all([[0,0],[1,0],[2,0],[4,0]].map(ask))).map(({tries})=>tries),[2,1,1,0]);
  await rejects(ask([3,0]),/3_0_0\.t3d answers 500/);
  await rejects(ask([9,9]),/9_9_0\.t3d answers 404/);
  const count=name=>net.seen.filter(({url})=>url===name).length;
  deepEqual(['/0_0_0.t3d','/3_0_0.t3d','/9_9_0.t3d'].map(count),[3,3,1]);
  const [first,second,third]=at.get('/3_0_0.t3d');
  ok(second-first>=19&&third-second>=39,JSON.stringify([second-first,third-second]));
  deepEqual([loader.stats().failed,loader.stats().retried],[2,6]);
  // From a disk: a file that is not there, and one that is no tile.
  await writeFile(join(dir,nameOf([7,7],0)),'no tile at all, whatever its name says');
  const disk=createCellLoader({urlOf:inFolder(dir),retries:1,backoff:1});
  t.after(()=>disk.close());
  await rejects(disk.load([8,8],{heights:true}),/ENOENT/);await rejects(disk.load([7,7],{heights:true}),/this is no tile/);
  equal(disk.stats().retried,1);
});

test('a worker that dies takes only what it was doing, and a loader that closes answers everybody',{timeout:10_000},async t=>{
  const dir=await folder(t,[[nameOf([0,0],0),tileFile([0,0],0)]]), made=[];
  const loader=createCellLoader({urlOf:inFolder(dir),worker(){
    let answer, crash;
    const worker={post(message){if(worker.dead)throw new Error('dead');worker.last=message;if(!worker.mute)answer({id:message.id,network:0,tries:0,took:{},tile:{},size:0});},listen(a,c){answer=a;crash=c;},stop(){worker.dead=true;},busy(on){worker.held=on;},die(){crash(new Error('out of memory'));}};
    made.push(worker);return worker;
  }});
  await loader.load([0,0]);equal(made[0].held,false);
  made[0].mute=true;
  const lost=[loader.load([0,0]),loader.load([3,0])];
  equal(made[0].held,true);
  made[0].die();
  for(const each of lost)await rejects(each,/out of memory/);
  equal(made[0].dead,true);
  await loader.load([0,0]);equal(made.length,2);
  made[1].mute=true;
  const left=loader.load([0,0]);
  loader.close();loader.close();
  await rejects(left,/closed/);equal(made[1].dead,true);
  // A page has its own workers, and none here.
  const page=createPageLoader({urlOf:inFolder(dir)});
  throws(()=>page.load([0,0]),/Worker/);
  for(const bad of [{},{urlOf:'x'},{urlOf(){},workers:9},{urlOf(){},retries:-1},{urlOf(){},backoff:NaN},{urlOf(){},maxCached:-1},{urlOf(){},worker:3}])throws(()=>createCellLoader(bad),/cell loader/,JSON.stringify(bad));
  const fine=createCellLoader({urlOf:inFolder(dir)});
  t.after(()=>fine.close());
  for(const bad of [null,[1],[1.5,0],'0,0'])throws(()=>fine.load(bad),/invalid cell/);
});

test('the main thread does other things meanwhile',async t=>{
  // Big tiles, so that the difference is one of work and not of messages.
  const cells=cellsOf([0,0],[5,3]), dir=await folder(t,cells.map(cell=>[nameOf(cell,0),tileFile(cell,0,{cells:128,steps:[1]})]));
  // A local reader is not a worker's reader. Check placement independently
  // of startup, warm-up, cache and event loop timing, using the same real tile.
  let localReads=0;
  const read=async url=>{localReads++;return readFile(new URL(url));};
  const bytes=await readFile(inFolder(dir)(cells[0],{level:0})), tile=decodeTile(bytes);
  const expected=plain({tile,mesh:tileMesh(tile),size:bytes.length});
  for(const workers of [0,1]){
    const loader=createCellLoader({urlOf:inFolder(dir),workers,read});
    t.after(()=>loader.close());
    const before=localReads;
    const answer=await loader.load(cells[0],{heights:true,mesh:true});
    deepEqual(plain(answer),expected);
    equal(localReads-before,1-workers,'a worker must not call the local reader');
    loader.close();
  }
  const loaders=[0,1].map(workers=>{
    const loader=createCellLoader({urlOf:inFolder(dir),workers});
    t.after(()=>loader.close());
    return loader;
  });
  const run=loader=>Promise.all(cells.map(cell=>loader.load(cell,{heights:true,mesh:true})));
  // Warm both file caches. Each pass still decodes and meshes all 24 tiles.
  for(const loader of loaders)await run(loader);
  // An isolated scheduling pause can dominate a short event loop reading.
  // Alternate which loader runs first and compare their median busy times.
  const samples=[[],[]];
  for(let pass=0;pass<5;pass++)for(const k of (pass%2?[1,0]:[0,1])){
    const before=performance.eventLoopUtilization();
    await run(loaders[k]);
    samples[k].push(performance.eventLoopUtilization(before).active);
  }
  const [here,there]=samples.map(times=>times.toSorted((a,b)=>a-b)[2]);
  t.diagnostic('24 tiles of 128 by 128 cells: median main thread busy time '+here.toFixed(1)+' ms without a worker, '+there.toFixed(1)+' ms with one');
  ok(there<.5*here,JSON.stringify({samples,here,there}));
});

test('every array of an answer is handed over, none is copied',async()=>{
  const said=[], serve=serveCells({read:async()=>tileFile([0,0],1),post:(answer,handed)=>said.push({answer,handed})}), ask={url:'a',retries:0,backoff:0,maxCached:1e6};
  for(const [id,what] of [{heights:true},{mesh:true},{heights:true,mesh:true}].entries()){
    await serve({...ask,id,...what});
    const {answer,handed}=said.at(-1), held=[answer.tile.heights,answer.mesh?.positions,answer.mesh?.normals].filter(Boolean);
    deepEqual(new Set(handed),new Set(held.map(({buffer})=>buffer)));equal(held.length,[1,2,3][id]);
    // The file itself is kept to be read again: it is not among them.
    ok(structuredClone(answer,{transfer:handed}).tile.cells[0]===16&&held.every(array=>array.length===0));
  }
  equal(said.at(-1).answer.network,0);
});

test('a height told by a file is the height of the country, to half a quantum',async t=>{
  const dir=await folder(t,[[nameOf([12,-5],0),tileFile([12,-5],0)]]), loader=createCellLoader({urlOf:inFolder(dir)});
  t.after(()=>loader.close());
  const {tile:{heights,cells,apron}}=await loader.load([12,-5],{heights:true}), row=cells[1]+1+2*apron;
  heights.forEach((value,n)=>ok(Math.abs(value-heightAt(11.5*64+(Math.floor(n/row)-apron)*2,-5.5*64+(n%row-apron)*2))<=1/256+1e-6));
  equal(encodeTile({cells:[1,1],size:[1,1],heights:[0,0,0,0]}).length,42);
});
