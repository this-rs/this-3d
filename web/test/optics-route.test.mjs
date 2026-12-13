import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import fixture from '../scripts/support/optics-route.cjs';

const origin='https://optics.test';
const web=resolve(import.meta.dirname,'..');

function request(handler, url, method='GET') {
  return handler({
    request:()=>({url:()=>url,method:()=>method}),
    abort:()=>({aborted:true}),
    fulfill:options=>({fulfilled:options}),
  });
}

test('the offline browser fixture serves assets used by all three optics runners',()=>{
  const errors=[];
  const handler=fixture.opticsRoute(origin,errors);
  for(const [path,contentType] of [
    ['/examples/optics/index.html','text/html'],
    ['/examples/optics/style.css','text/css'],
    ['/examples/optics/scene.json','application/json'],
    ['/examples/optics/trace-worker.js','text/javascript'],
    ['/src/optics-shader.js','text/javascript'],
    ['/node_modules/three/build/three.module.js','text/javascript'],
    ['/build/optics.wasm','application/wasm'],
    ['/build/leptos/scene.js','text/javascript'],
    ['/build/leptos/scene_bg.wasm','application/wasm'],
  ]) assert.deepEqual(request(handler,origin+path),{fulfilled:{path:resolve(web,'.'+path),contentType}});
  assert.deepEqual(errors,[]);
});

test('rejects external targets, non-GET and undeclared paths before an oracle can override',()=>{
  const errors=[], visited=[];
  const handler=fixture.opticsRoute(origin,errors,path=>{
    visited.push(path);
    if(path==='/examples/optics/scene.json')return {json:{fixture:true}};
  });
  const denied=[
    ['https://optics.test.example/examples/optics/scene.json','GET'],
    [origin+'/examples/optics/scene.json','POST'],
    [origin+'/examples/optics/%2e%2e/%2e%2e/docs/secret.js','GET'],
    [origin+'/examples/optics/../world/index.html','GET'],
    [origin+'/examples/optics/%2f..%2fother.js','GET'],
    [origin+'/examples/optics/README.md','GET'],
    [origin+'/build/leptos/unrelated.wasm','GET'],
  ];
  for(const [url,method] of denied)assert.deepEqual(request(handler,url,method),{aborted:true});
  assert.deepEqual(errors,denied.map(([url])=>new URL(url).href));
  assert.deepEqual(visited,[]);
  assert.deepEqual(request(handler,origin+'/examples/optics/scene.json'),{fulfilled:{json:{fixture:true}}});
  assert.deepEqual(visited,['/examples/optics/scene.json']);
});
