// Regenerate the three gallery images or export 12 s at 24 frames per second.
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {inStudio} from './browser.mjs';

const [destination,mode]=process.argv.slice(2);
if(!destination || (mode && mode!=='--film'))throw Error('Usage: node capture.mjs directory [--film]');
await mkdir(destination,{recursive:true});
const film=mode==='--film';
const frames=film ? Array.from({length:288},(_,i)=>[String(i).padStart(3,'0'),i*2.5])
  : [['cadran',0],['rouages',249],['balancier',548]];
await inStudio(async page=>{
  await page.evaluate(film=>{
    const canvas=document.createElement('canvas');
    const studio=Meridian.createStudio(canvas);
    studio.resize(...(film?[960,540]:[1600,900]));
    window.capture=async tick=>{
      if(film)studio.draw(tick);
      else await studio.photo(tick);
      return canvas.toDataURL('image/jpeg',film ? .96 : .94).split(',')[1];
    };
  },film);
  for(const [name,tick] of frames){
    const jpeg=await page.evaluate(tick=>window.capture(tick),tick);
    await writeFile(join(destination,name+'.jpg'),Buffer.from(jpeg,'base64'));
  }
});
