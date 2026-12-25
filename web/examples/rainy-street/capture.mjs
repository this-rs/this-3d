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
if(afterSweep&&(!still||outside))throw Error('Use --after-sweep with --still from the driver camera');
const width=still?1920:1280;
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.CHROME_PATH,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']
});
try{
  const page=await browser.newPage({offline:true});
  page.on('pageerror',error=>console.error(error));
  await page.evaluate(w=>{window.offlineCapture=w},width);
  await page.setContent(buildStreet(),{timeout:120_000});
  const count=still?1:Math.round(duration*24);
  for(let i=0;i<count;i++){
    const time=still?(afterSweep?4.65:1.335):i/24;
    const url=await page.evaluate(({time,outside})=>{
      window.renderFrame(time,outside);
      return document.querySelector('canvas').toDataURL('image/jpeg',.961);
    },{time,outside});
    const name=still?(outside?'trottoir':afterSweep?'balayage':'carrefour'):String(i).padStart(3,'0');
    await writeFile(resolve(dir,name+'.jpg'),Buffer.from(url.split(',')[1],'base64'));
    if(i%24===0)console.log(i+1,'/',count);
  }
}finally{await browser.close()}
