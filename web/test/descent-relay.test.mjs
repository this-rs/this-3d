import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {htmlResponse,validFrame} from '../examples/descent/serve-webgl.mjs';
import {advanceRelay} from '../examples/descent/relay-steps.js';
import {relayFrame,relaySize,presentFrame} from '../examples/descent/relay-policy.js';

const frame={id:'0123456789abcdef0123456789abcdef',generation:0,w:1920,h:1080,
  lat:0,lon:0,orbit:[0,0,0,1],progress:0,yaw:0,pitch:0,third:false,swim:false,
  time:0,weatherTime:0,steps:[]};

// Exercise the actual response handler without a listening port or a browser.
async function requestHtml(serve,headers={},method='GET'){
  const result={};
  await serve({headers,method},{
    writeHead(status,fields){result.status=status;result.headers=new Headers(fields);},
    end(body){result.body=body;result.ended=true;},
  });
  assert.ok(result.ended);
  return result;
}

test('player HTML negotiates lossless gzip and respects explicit exclusions',async()=>{
  const html='<p>Nadir · forêt et rivière</p>'.repeat(64),serve=htmlResponse(html);
  for(const encoding of [undefined,'identity','br','gzip;q=0','*;q=1, GZip; q=0.000','gzip;q=0, *']){
    const reply=await requestHtml(serve,encoding?{'accept-encoding':encoding}:{});
    assert.equal(reply.status,200);
    assert.equal(reply.headers.get('content-encoding'),null);
    assert.equal(reply.headers.get('content-length'),String(Buffer.byteLength(html)));
    assert.deepEqual(reply.body,Buffer.from(html));
  }
  for(const encoding of ['gzip','br, GZip; q=0.5','*;q=0.1','*;q=0, gzip']){
    const reply=await requestHtml(serve,{'accept-encoding':encoding});
    assert.equal(reply.status,200);
    assert.equal(reply.headers.get('content-encoding'),'gzip');
    assert.equal(reply.headers.get('content-length'),String(reply.body.length));
    assert.deepEqual(gunzipSync(reply.body),Buffer.from(html));
  }
});

test('HEAD and conditional requests validate only the selected HTML representation',async()=>{
  const serve=htmlResponse(Buffer.from('<main>Nadir</main>'));
  const plain=await requestHtml(serve),gzip=await requestHtml(serve,{'accept-encoding':'gzip'});
  assert.notEqual(plain.headers.get('etag'),gzip.headers.get('etag'));
  for(const [encoding,get,other] of [['identity',plain,gzip],['gzip',gzip,plain]]){
    const headers={'accept-encoding':encoding},etag=get.headers.get('etag');
    assert.match(etag,/^".+"$/);
    assert.equal(get.headers.get('vary'),'Accept-Encoding');
    assert.equal(get.headers.get('cache-control'),'private, no-cache');
    const head=await requestHtml(serve,headers,'HEAD');
    assert.equal(head.status,200);
    assert.deepEqual([...head.headers],[...get.headers]);
    assert.equal(head.body,undefined);
    for(const tag of [etag,'W/'+etag,'"older", W/'+etag,'*']){
      const hit=await requestHtml(serve,{...headers,'if-none-match':tag});
      assert.equal(hit.status,304);
      assert.equal(hit.body,undefined);
      for(const field of ['etag','vary','cache-control'])
        assert.equal(hit.headers.get(field),get.headers.get(field));
    }
    const miss=await requestHtml(serve,{...headers,'if-none-match':other.headers.get('etag')});
    assert.equal(miss.status,200);
    assert.deepEqual(miss.body,get.body);
    const changed=await requestHtml(htmlResponse('<main>Updated</main>'),{...headers,'if-none-match':etag});
    assert.equal(changed.status,200);
    assert.notEqual(changed.headers.get('etag'),etag);
  }
});

test('remote frame uses the same resolution bounds in portrait and landscape',()=>{
  assert.ok(validFrame(frame));
  assert.ok(validFrame({...frame,w:1080,h:1920,lat:90,lon:-180}));
  for(const bad of [{h:1081},{w:1921},{w:0},{h:1.5},{lat:91},{lon:181},{orbit:[0,0,0,0]},
    {orbit:[1,NaN,0,0]},{yaw:Infinity},{weatherTime:-1},{id:'invalid'},{progress:1.01}])
    assert.equal(validFrame({...frame,...bad}),false);
});

test('motion input stays finite and bounded between GPU readbacks',()=>{
  const move=[1,0,true,1.1,.5,0];
  assert.ok(validFrame({...frame,steps:[move,move]}));
  for(const steps of [[move,move,move],[null],[[]],[[0,0,true,-1,0,0]],
    [[0,0,'true',1,0,0]],[[1,0,true,1,0,Infinity]],Array(81).fill([0,0,false,.01,0,0])])
    assert.equal(validFrame({...frame,steps}),false);
});

test('idle on land keeps the same support and coalesces stationary inputs',()=>{
  let calls=0;
  const pose={elapsed:0,distance:0};
  const view={simulate(step){
    calls++;
    assert.equal(step.footContact,true);
    assert.equal(step.elapsed,.25);
    return {hydro:{waterFraction:0}};
  }};
  const idle=[0,0,false,.25,0,0];
  const clock=advanceRelay(view,()=>assert.fail('resting walker'),pose,0,[idle,idle],false);
  assert.equal(clock,.5);
  assert.equal(pose.elapsed,.5);
  assert.equal(calls,1);
});

test('water and momentum retain substeps without wall-clock gaps or lost contacts',()=>{
  for(const pose of [{hydro:{waterFraction:.4}},{coasting:true}]){
    let last=10,calls=0;
    Object.assign(pose,{distance:0,elapsed:0,x:0,z:0});
    const view={simulate(step){
      assert.ok(step.time-last<=.04001&&step.footContact);
      last=step.time;
      return {hydro:pose.hydro};
    }};
    const time=advanceRelay(view,()=>{calls++;return false;},pose,10,[[0,0,false,.25,0,0]],true);
    assert.equal(calls,7);
    assert.ok(Math.abs(time-10.25)<1e-8);
  }
});

test('a command takes precedence over time-only renders and gets a single full-size refinement',()=>{
  const base={software:true,ground:true,weather:true,now:10,deadline:9,progressive:true};
  assert.equal(relayFrame(base),undefined);
  assert.equal(relayFrame({...base,animation:true}),'full');
  assert.equal(relayFrame({...base,software:false}),'full');
  assert.equal(relayFrame({...base,now:8,refine:true}),undefined);
  assert.equal(relayFrame({...base,now:8,dirty:true,interaction:true}),'preview');
  assert.equal(relayFrame({...base,refine:true}),'full');
  assert.equal(relayFrame({...base,dirty:true,interaction:true,progressive:false}),'full');
  assert.equal(relayFrame({...base,coasting:true}),'preview');
  assert.equal(relayFrame({...base,flight:-1}),'preview');
  assert.deepEqual(relaySize(1180,757,1,'preview'),{w:480,h:308});
  assert.deepEqual(relaySize(1180,757,1,'full'),{w:1180,h:757});
  assert.deepEqual(relaySize(1080,1920,2,'full'),{w:1080,h:1920});
});

test('resume in a fresh renderer only accepts finite, bounded position and heading',()=>{
  assert.ok(validFrame({...frame,resume:[11.5,-18.5,2]}));
  for(const resume of [null,{},[],[1,2],[0,0,1,1],[0,Infinity,0],[1e6,0,0],[0,0,'0']])
    assert.equal(validFrame({...frame,resume}),false);
});

test('retry only refused frames, cancel the pending wait on local takeover',async()=>{
  const {fetchFrame}=await import('../examples/descent/relay-request.js');
  const controller=new AbortController();
  const refused=[],life=controller.signal;
  await assert.rejects(fetchFrame(frame,life,attempt=>{
    assert.equal(attempt,1);
    controller.abort();
  },async(path,init)=>{
    refused.push(JSON.parse(init.body));
    return new Response(null,{status:429});
  }),{name:'AbortError'});
  assert.deepEqual(refused,[frame]);
  const signal=new AbortController().signal;
  for(const reply of [()=>Promise.reject(Error('offline')),()=>new Response('html'),
    ()=>new Response(null,{status:500})]){
    let count=0;
    await assert.rejects(fetchFrame(frame,signal,assert.fail,()=>{count++;return reply();}));
    assert.equal(count,1);
  }
});

test('the relay accepts known scene presets and rejects arbitrary camera overrides',()=>{
  for(const scene of ['#sentier','#sol=-49,-20.5','#neige','#lac','#nage','#plongee','#nuages=0.482'])
    assert.ok(validFrame({...frame,scene}));
  for(const scene of [null,7,'#any','#nuages=0.'+'1'.repeat(100),{x:50}])
    assert.equal(validFrame({...frame,scene}),false);
});

test('continuous zoom presents intermediate frames without overshoot or stale jumps',()=>{
  assert.equal(presentFrame(0,.1,.25,true),true);
  assert.equal(presentFrame(1,.9,.4,true),true);
  assert.equal(presentFrame(.3,.4,.35,true),false);
  assert.equal(presentFrame(.3,.2,.4,true),false);
  assert.equal(presentFrame(0,.1,1,false),false);
  assert.equal(presentFrame(undefined,.1,.2,true),false);
  assert.equal(presentFrame(undefined,1,1,false),true);
});

test('Relay accepts legacy steps and a bounded sprint profile, then repays the effort at rest',async()=>{
  const {createWalker,runSpeed}=await import('../examples/descent/walk.js');
  const move=[1,0,false,2,0,0],dash=[...move,true];
  assert.ok(validFrame({...frame,steps:[move]}));
  assert.ok(validFrame({...frame,fitness:1,power:1,steps:[dash]}));
  for(const bad of [{fitness:1.1},{power:-.1},{steps:[[...move,2]]},{steps:[[...dash,true]]}])
    assert.equal(validFrame({...frame,...bad}),false);
  const pose={x:0,z:0,yaw:0,distance:0,elapsed:0};
  const walk=createWalker(()=>2,[],{swim:true,inertia:true,fitness:1,power:1});
  const view={simulate(){return {hydro:{waterFraction:0}};}};
  let time=advanceRelay(view,walk,pose,0,[dash],false);
  assert.ok(pose.pace>runSpeed&&pose.distance>2*runSpeed);
  const idle=[0,0,false,.25,0,0];
  for(let i=0;i<5;i++)time=advanceRelay(view,walk,pose,time,[idle],false);
  assert.equal(pose.coasting,false);
  const energy=pose.exertion.energy;
  advanceRelay(view,walk,pose,time,[idle],false);
  assert.ok(pose.exertion.energy>energy);
});
