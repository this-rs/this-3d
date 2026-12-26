import {deepEqual, equal, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {cinematic as opening} from '../web/examples/cinematic-sequencer/opening.js';
import {document3d as rainyStreet} from '../web/examples/rainy-street/traffic.mjs';
import {sampleCinematic, eventsBetween, validateCinematic} from '../web/src/cinematic.js';

const fixture = JSON.parse(readFileSync(new URL('../web/test/support/cinematic-cases.json',import.meta.url)));
const focused={format:'this.cinematic/1', duration:6, tracks:[
  {type:'camera',path:'catmullRom',keys:[
    {at:0,position:[0,1,6],target:[0,0,0]},
    {at:1,position:[2,2,6],target:[0,1,0],ease:'easeIn'},
    {at:2,position:[4,3,4],target:[0,3,-2]},
    {at:2,cut:true,follow:{node:'actor'},lookAt:{node:'door',offset:[0,1,0]}},
    {at:6,follow:{node:'actor',offset:[0,2,4]},lookAt:{node:'door'},ease:'easeInOut'},
  ]},
  {type:'node',node:'actor',path:'catmullRom',keys:[
    {at:0,position:[0,0,0],scale:1,visible:true},{at:1,position:[1,1,1]},
    {at:2,scale:[2,3,4],rotation:[30,90,110],visible:false},
    {at:3,position:[2,2,0],ease:'step'},{at:4,position:[3,2,0]},
    {at:6,position:[4,0,0],rotation:[-30,20,45],ease:'easeInOut'}
  ]},
  {type:'light',light:1,keys:[{at:0,color:[1,1,1]}, {at:1,intensity:0},{at:2,color:[1,.8,.2]},
    {at:6,intensity:5,color:[0,.9,.8],ease:'easeOut'}]},
  {type:'clip',node:'actor',keys:[{at:1,clip:'walk'}, {at:3,stop:true},{at:4,clip:'run',loop:true,speed:2}]},
  {type:'fade',color:[1,0,0],keys:[{at:0,value:1},{at:1,value:0},{at:6,value:.5,ease:'easeIn'}]},
  {type:'letterbox',keys:[{at:0,value:0},{at:2,value:.15,ease:'step'},{at:6,value:0}]},
  {type:'events',events:[{at:0,name:'begin'}, {at:2,name:'gate.open',data:{ok:true}},{at:2,name:'same'}]},
  {type:'events',events:[{at:2,name:'second.track'},{at:6,name:'finish',data:null}]},
]};
const docs=[opening,focused,rainyStreet,...fixture.filter(f=>!f.errors.length).map(f=>f.doc)];
const eps=1e-10;
const cases=docs.map(doc=>{
  const anchors=[...new Set([0,doc.duration,...doc.tracks.flatMap(tr=>(tr.keys??tr.events).map(k=>k.at))])].sort((a,b)=>a-b);
  const samples=[-1,doc.duration+1,...anchors.flatMap(t=>[t-eps,t,t+eps]),
    ...Array.from({length:121},(_,i)=>doc.duration*i/120)];
  if(doc===rainyStreet){
    // Cover every exported video frame and every fixed simulation tick.
    for(const hz of [24,60])for(let i=0;i<doc.duration*hz;i++)samples.push(i/hz);
  }
  const windows=anchors.flatMap((t,i)=>[[t,t,false],[t,t,true],[t-eps,t+eps,false],
    [t,anchors[i+1]??t,false]]);
  windows.push([-1,doc.duration+1,false],[doc.duration,0,true],[0,doc.duration,true]);
  return [doc,samples.reverse(),windows];
});
const run=spawnSync('cargo',['run','--quiet','--locked','-p','this-3d-cinematic','--example','sample_tracks'],{
  cwd:fileURLToPath(new URL('../',import.meta.url)),input:JSON.stringify(cases),
  encoding:'utf8',timeout:120_000,maxBuffer:16*1024*1024,
});
if(run.error||run.status!==0)throw new Error(run.stderr,{cause:run.error});
const result=JSON.parse(run.stdout);
equal(result.length,cases.length);
let frames=0,intervals=0,worst=0;
function compare(a,b,path){
  if(typeof b==='number'){
    equal(typeof a,'number',path);
    const delta=Math.abs(a-b);worst=Math.max(worst,delta);
    ok(delta<=1e-10,path+': '+a+' != '+b);return;
  }
  if(b===null||typeof b!=='object'){equal(a,b,path);return;}
  equal(Array.isArray(a),Array.isArray(b),path);
  deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),path);
  for(const key of Object.keys(b))compare(a[key],b[key],path+'.'+key);
}
for(const [i,[document,times,windows]] of cases.entries()){
  const seq=validateCinematic(document), {samples,events}=result[i];
  equal(samples.length,times.length);equal(events.length,windows.length);
  for(const [j,t] of times.entries()){
    compare(samples[j],sampleCinematic(seq,t),i+'@'+t);frames++;
  }
  for(const [j,[from,to,inclusiveStart]] of windows.entries()){
    deepEqual(events[j],eventsBetween(seq,from,to,{inclusiveStart}),i+' events '+from+'>'+to);intervals++;
  }
}
console.log(`Cinematic tracks: ${frames} frames, ${intervals} event windows, max numeric delta ${worst}.`);
