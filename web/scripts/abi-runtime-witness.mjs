import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {access,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {firstNativeDifference} from '../test/support/native-trace-comparison.mjs';

const root=fileURLToPath(new URL('../..',import.meta.url));
const fixture='native-conformance/fixture.json';
const input=await readFile(new URL('../examples/'+fixture,import.meta.url));
const document=JSON.parse(input);
const sceneIds=document.world.scene.nodes.map(n=>n.id);
const mutate=process.argv.slice(2);
assert.ok(mutate.length===0||mutate.length===1&&mutate[0]==='--mutate-browser-axis','unknown witness option');
assert.ok(process.env.THIS_3D_NATIVE_RUNNER,'build native CLI and set THIS_3D_NATIVE_RUNNER');
const native=JSON.parse(execFileSync(resolve(process.env.THIS_3D_NATIVE_RUNNER),[],{
  input,encoding:'utf8',timeout:10_000,maxBuffer:2*1024*1024,
}));
const stage=await mkdtemp(join(tmpdir(),'this-3d-abi-witness-'));
const npm=(args,cwd)=>execFileSync('npm',args,{cwd,encoding:'utf8',timeout:120_000});
const compare=(a,b,reference,candidate,mode)=>firstNativeDifference(a,b,
  {fixture,sceneIds,reference,candidate,mode});
const diagnose=diff=>assert.equal(diff,null,'ABI mismatch '+JSON.stringify(diff));
let server,browser;
try{
  const [pack]=JSON.parse(npm(['pack','--ignore-scripts','--json','--pack-destination',stage],root));
  await writeFile(join(stage,'package.json'),'{"name":"abi-witness","private":true,"type":"module"}');
  npm(['install','--ignore-scripts','--no-audit','--no-fund','--omit=peer',join(stage,pack.filename)],stage);
  await assert.rejects(access(join(stage,'node_modules/three')),e=>e.code==='ENOENT');
  const source=await readFile(new URL('../test/support/portable-world-trace.mjs',import.meta.url),'utf8');
  const entry=join(stage,'run.mjs');
  await writeFile(entry,"import {createWorld} from '@this-rs/3d/world';\n"+source+
    "\nexport const run=document=>makePortableTrace(createWorld,document);\n");
  const direct=await (await import(pathToFileURL(entry))).run(document);
  const compiled=await build({entryPoints:[entry],bundle:true,format:'esm',
    platform:'browser',write:false,metafile:true,logLevel:'silent'});
  const dependencies=Object.keys(compiled.metafile.inputs);
  assert.ok(dependencies.some(p=>p.endsWith('/node_modules/@this-rs/3d/web/src/world.js')));
  assert.ok(!dependencies.some(p=>p.includes('/node_modules/three/')));

  const pageScript=compiled.outputFiles[0].contents;
  const html='<meta charset="utf-8"><link rel="icon" href="data:,">'+
    '<script type="module">import {run} from "/trace.js"; window.runPortableTrace=run;</script>';
  server=createServer((req,res)=>{
    const files={'/':[html,'text/html'],'/trace.js':[pageScript,'text/javascript']};
    const item=req.method==='GET'&&Object.hasOwn(files,req.url)&&files[req.url];
    if(!item)return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':item[1],'X-Content-Type-Options':'nosniff'}).end(item[0]);
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
    args:['--no-proxy-server']});
  const page=await browser.newPage({serviceWorkers:'block'}),forbidden=[],errors=[];
  page.on('pageerror',error=>errors.push(String(error)));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin&&['/','/trace.js'].includes(url.pathname))return route.continue();
    forbidden.push(url.href);
    return route.abort();
  });
  await page.goto(origin);
  await page.waitForFunction(()=>typeof window.runPortableTrace==='function',null,{timeout:8000});
  const browserTrace=await page.evaluate(doc=>window.runPortableTrace(doc),document);
  assert.deepEqual(errors,[]);
  assert.deepEqual(forbidden,[]);
  assert.equal(direct.frames.length,120);
  // Positive run guards against two inert implementations agreeing.
  assert.ok(direct.frames[29].poses[0].position[1]<2);
  assert.ok(direct.frames[119].poses[0].position[1]>.49&&direct.frames[119].poses[0].position[1]<.51);
  assert.equal(direct.frames.flatMap(frame=>frame.despawned).length,1);
  const results=[
    compare(native,direct,'native CLI','installed Node','portable'),
    compare(native,browserTrace,'native CLI','installed Chromium','portable'),
    compare(direct,browserTrace,'installed Node','installed Chromium','same-runtime'),
  ];
  for(const diff of results)diagnose(diff);
  const changed=structuredClone(browserTrace);
  changed.frames[36].poses[0].position[1]+=.125;
  const negative=compare(direct,changed,'installed Node','Chromium axis mutant','same-runtime');
  assert.equal(negative.tick,37);
  assert.equal(negative.entity,'ball');
  assert.equal(negative.path,'frames[36].poses[0].position[1]');
  assert.throws(()=>diagnose(negative),/ABI mismatch/);
  if(mutate.length)diagnose(negative); // CLI must exit nonzero on the same mutation.
  console.log(JSON.stringify({fixture,ticks:direct.frames.length,browser:browser.version(),
    installedWithoutThree:true,compared:['native/Node','native/Chromium','Node/Chromium'],firstDifference:null,
    rejectedMutation:negative}));
}finally{
  await browser?.close();
  if(server)await new Promise(ok=>server.close(ok));
  await rm(stage,{recursive:true,force:true});
}
