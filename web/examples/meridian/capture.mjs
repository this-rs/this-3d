// Regenerate the gallery, export the film or record a physical experiment.
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {inStudio} from './browser.mjs';

const [destination,mode]=process.argv.slice(2);
if(!destination||![undefined,'--film','--workshop'].includes(mode))
  throw Error('Usage: node capture.mjs directory [--film|--workshop]');
await mkdir(destination,{recursive:true});
const frames=mode ? Array.from({length:288},(_,i)=>[String(i).padStart(3,'0'),i*2.5])
  : [['cadran',0],['rouages',249],['balancier',548]];
await inStudio(async page=>{
  await page.evaluate(mode=>{
    const canvas=document.createElement('canvas');
    const studio=Meridian.createStudio(canvas);
    studio.resize(...(mode?[960,540]:[1600,900]));
    const workshop=mode==='--workshop';
    const meter=document.createElement('canvas');
    meter.width=960;
    meter.height=630;
    const ctx=meter.getContext('2d');
    const watch=studio.mechanics;
    if(workshop)watch.control('empty');

    // Only the external controls are scripted. The stop and the readings
    // are determined by the solver. Hold the camera still to see the fork.
    function record(i){
      if(i)watch.advance(1/24);
      if(i===12||i===254)watch.control('wind');
      if(i===54||i===78)watch.control('brake');
      studio.draw(695);
      const s=watch.state();
      const label=s.brake?'Frein serré':s.stopped?'À l’arrêt':
        (i<30||i>=254)?'Remontage':i<100&&i>=78?'Frein libéré':'En marche';
      ctx.fillStyle='#10100f';
      ctx.fillRect(0,0,960,630);
      ctx.drawImage(canvas,0,0);
      const fields=[['MÉRIDIEN   /   ATELIER',label],['RESSORT',Math.round(s.wind*100)+' %'],
        ['ÉNERGIE',s.energy.toFixed(2).replace('.',',')+' µJ'],['ALTERNANCES',String(s.beats)]];
      for(const [j,[name,value]] of fields.entries()){
        const x=[26,313,509,744][j];
        ctx.fillStyle='#ccb990';
        ctx.font='15px monospace';
        ctx.fillText(name,x,570);
        ctx.fillStyle='#f8f2e7';
        ctx.font='25px sans-serif';
        ctx.fillText(value,x,606);
      }
    }
    window.capture=async tick=>{
      if(workshop)record(tick/2.5);
      else if(mode)studio.draw(tick);
      else await studio.photo(tick);
      return (workshop?meter:canvas).toDataURL('image/jpeg',mode ? .96 : .94).split(',')[1];
    };
  },mode);
  for(const [name,tick] of frames){
    const jpeg=await page.evaluate(tick=>window.capture(tick),tick);
    await writeFile(join(destination,name+'.jpg'),Buffer.from(jpeg,'base64'));
  }
});
