import http from 'node:http';
import fs from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from 'playwright-core';
const root=resolve(import.meta.dirname,'..');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.jpg':'image/jpeg','.png':'image/png','.wasm':'application/wasm','.glb':'model/gltf-binary','.bin':'application/octet-stream'};
const server=http.createServer(async(req,res)=>{
  try{
    const file=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname));
    if(!file.startsWith(root+sep))throw Error('outside witness');
    const bytes=await fs.readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)]??'application/octet-stream'});res.end(bytes);
  }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_BIN,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')console.log(m.type(),m.text().slice(0,600));});
  page.on('pageerror',e=>console.log('pageerror',String(e)));
  const mode='?'+[process.argv.includes('--decode-only')?'decode-only':'',process.argv.includes('--materials455')?'materials455':''].filter(Boolean).join('&');
  await page.goto('http://127.0.0.1:'+server.address().port+'/examples/descent/parcel-preview-test.html'+mode);
  await page.waitForFunction(()=>['decoded','rendered','error'].includes(window.result?.status),null,{timeout:240000});
  const result=await page.evaluate(()=>window.result);
  console.log(JSON.stringify(result));
  if(result.status==='error')process.exitCode=1;
  else if(result.status==='rendered'){
    const output=process.argv[2]??'nadir-native-preview.png';
    await page.locator('canvas').screenshot({path:output,timeout:60000});
  }
}finally{await browser?.close();server.close();}
