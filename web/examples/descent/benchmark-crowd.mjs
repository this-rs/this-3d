// Time the standalone player with the same assets and render passes
// that visitors see in the district, including GPU completion.
import assert from 'node:assert/strict';
import {createReadStream} from 'node:fs';
import {access,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';

const [file,prefix='crowd',requested='96',samples='24',mode='fixed']=process.argv.slice(2);
const count=Number(samples),population=Number(requested);
assert.ok(mode==='fixed'||mode==='walk','Camera mode must be fixed or walk');
assert.ok(file,'Pass monde.html, an output prefix, population, sample count');
await access(file);
assert.ok(Number.isInteger(count)&&count>=1&&count<=600);
assert.ok(Number.isInteger(population)&&population>=3&&population<=256);
const software=process.env.THIS_3D_SOFTWARE==='1';
const browser=await chromium.launch({
  executablePath:process.env.THIS_3D_CHROMIUM,
  args:software?['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-gpu-watchdog']:[]
});
const server=createServer((req,res)=>{
  if(req.url.split('?')[0]!=='/monde.html'){res.writeHead(204);res.end();return;}
  res.setHeader('content-type','text/html; charset=utf-8');
  createReadStream(file).on('error',error=>res.destroy(error)).pipe(res);
});
try{
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const page=await browser.newPage({viewport:{width:5120,height:2880},deviceScaleFactor:1});
  const errors=[];
  page.on('console',e=>{
    if(e.type()==='error'||/Pedestrian detail|THREE.WebGLProgram: Shader Error/.test(e.text()))errors.push(e.text());
    if(e.text().startsWith('Nadir '))console.error(e.text());
  });
  page.on('pageerror',error=>errors.push(String(error)));
  page.setDefaultTimeout(software?3600000:300000);
  const url=new URL('http://127.0.0.1:'+server.address().port+'/monde.html#foule');
  url.search=new URLSearchParams({meteo:0,heure:14,jour:345,natif:1,foule:population,mesure:count,definition:'5k'});
  if(mode==='walk')url.searchParams.set('marche','1');
  await page.goto(url.href);
  await page.waitForFunction(()=>document.querySelector('canvas[data-benchmark]')||
    document.querySelector('#status pre')?.textContent?.trim(),null,{polling:1000});
  const data=await page.evaluate(()=>document.querySelector('canvas[data-benchmark]')?.dataset.benchmark);
  if(!data)throw Error(await page.locator('#status').innerText());
  const report=JSON.parse(data);
  await writeFile(prefix+'.json',JSON.stringify(report,null,2)+'\n');
  await page.screenshot({path:prefix+'.png',timeout:240000});
  assert.deepEqual(errors,[]);
  assert.equal(report.width,5120);
  assert.equal(report.height,2880);
  assert.equal(report.frames.length,count);
  let previous=report.warmup;
  for(const frame of report.frames){
    assert.equal(frame.population,population,'Survey cannot accommodate the requested population');
    assert.ok(frame.visible>frame.detailed&&frame.triangles>0,'Missing instanced walkers');
    assert.equal(frame.levels.reduce((sum,n)=>sum+n,0),frame.visible-frame.detailed);
    if(mode==='walk')assert.ok(frame.walkMetres>previous.walkMetres,'Stationary camera');
    else assert.equal(frame.walkMetres,0);
    assert.ok(frame.travel>previous.travel,'Stationary crowd');
    assert.ok(frame.completeMs>=frame.submitMs&&frame.submitMs>=frame.peopleMs);
    previous=frame;
  }
  console.log(report.driver,report.fps,'frames/s');
}finally{
  server.close();
  await browser.close();
}
