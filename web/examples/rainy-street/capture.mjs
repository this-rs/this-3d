// Reproducible, silent JPEG sequence. Encode separately at 24 frames per second.
import {mkdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {buildStreet} from './offline.mjs';
import {duration} from './traffic.mjs';

const dir=resolve(process.argv[2]??'rainy-street-frames');
const outside=process.argv.includes('--outside');
const still=process.argv.includes('--still');
const afterSweep=process.argv.includes('--after-sweep');
const previews=process.argv.includes('--previews');
if(afterSweep&&(!still||outside))throw Error('Use --after-sweep with --still from the driver camera');
if(previews&&(still||outside))throw Error('Use --previews alone to capture both angles');
const width=still?1920:1280;
const shots=previews?[
  {time:1.335,outside:false,name:'habitacle'},
  {time:1.335,outside:true,name:'trottoir'}
]:still?[{
  time:afterSweep?4.65:1.335,outside,name:outside?'trottoir':afterSweep?'balayage':'carrefour'
}]:Array.from({length:Math.round(duration*24)},(_,i)=>({time:i/24,outside,name:String(i).padStart(3,'0')}));
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.CHROME_PATH,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']
});
try{
  const page=await browser.newPage({offline:true});
  page.on('pageerror',error=>console.error(error));
  await page.evaluate(({width,photo})=>{
    window.offlineCapture=width;
    window.offlinePhoto=photo;
  },{width,photo:previews||still});
  await page.setContent(buildStreet({capture:true}),{timeout:120_000});
  for(const [i,{time,outside,name}] of shots.entries()){
    const url=await page.evaluate(({time,outside,quality})=>{
      window.renderFrame(time,outside);
      return document.querySelector('canvas').toDataURL('image/jpeg',quality);
    },{time,outside,quality:previews?.954:.961});
    await writeFile(resolve(dir,name+'.jpg'),Buffer.from(url.split(',')[1],'base64'));
    if(i%24===0)console.log(i+1,'/',shots.length);
  }
}finally{await browser.close()}
