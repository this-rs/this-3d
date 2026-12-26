// Regenerate the gallery, export the film or record a physical experiment.
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {inStudio} from './browser.mjs';

const [destination,mode]=process.argv.slice(2);
if(!destination||![undefined,'--film','--workshop','--escapement'].includes(mode))
  throw Error('Usage: node capture.mjs directory [--film|--workshop|--escapement]');
await mkdir(destination,{recursive:true});
const frames=mode ? Array.from({length:288},(_,i)=>[String(i).padStart(3,'0'),i*2.5])
  : [['cadran',0],['rouages',249],['balancier',548],['ancre',1.25]];
await inStudio(async page=>{
  await page.evaluate(mode=>{
    const canvas=document.createElement('canvas');
    const studio=Meridian.createStudio(canvas);
    const inspection=mode==='--escapement';
    studio.resize(...(inspection?[1152,648]:mode?[960,540]:[1600,900]));
    const workshop=mode==='--workshop';
    const meter=document.createElement('canvas');
    meter.width=canvas.width;
    meter.height=canvas.height+90;
    const ctx=meter.getContext('2d');
    const watch=studio.mechanics;
    if(workshop)watch.control('empty');
    if(inspection)watch.control('run');

    function annotate(fields,positions){
      ctx.fillStyle='#10100f';
      ctx.fillRect(0,0,meter.width,meter.height);
      ctx.drawImage(canvas,0,0);
      for(const [j,[name,value]] of fields.entries()){
        ctx.fillStyle='#ccb990';
        ctx.font='15px monospace';
        ctx.fillText(name,positions[j],canvas.height+30);
        ctx.fillStyle='#f8f2e7';
        ctx.font='25px sans-serif';
        ctx.fillText(value,positions[j],canvas.height+66);
      }
    }

    function closeUp(i){
      if(i)Meridian.advanceInspectionFrame(watch);
      const s=watch.state(),orbit=2*Math.PI*i/288;
      studio.draw(0,.29*Math.sin(orbit),.15*(1-Math.cos(orbit)),true);
      const progress=(1+(s.beats%2?-1:1)*s.lever)*50;
      const phase=s.locked?'Au repos':'Levée '+Math.floor(progress)+' %';
      annotate([['MÉRIDIEN   /   ÉCHAPPEMENT',phase],
        ['TEMPS SIMULÉ',(1000*watch.seconds()).toFixed(2).replace('.',',')+' ms'],
        ['VITESSE',s.locked?'× 0,2':'× 0,02'],['ALTERNANCES',String(s.beats)]],
        [32,416,721,945]);
    }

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
      const fields=[['MÉRIDIEN   /   ATELIER',label],['RESSORT',Math.round(s.wind*100)+' %'],
        ['ÉNERGIE',s.energy.toFixed(2).replace('.',',')+' µJ'],['ALTERNANCES',String(s.beats)]];
      annotate(fields,[26,313,509,744]);
    }
    window.capture=async ([name,tick])=>{
      if(inspection)closeUp(tick/2.5);
      else if(workshop)record(tick/2.5);
      else if(mode)studio.draw(tick);
      else await studio.photo(tick,0,0,name==='ancre');
      return (workshop||inspection?meter:canvas).toDataURL('image/jpeg',mode ? .96 : .94).split(',')[1];
    };
  },mode);
  for(const [name,tick] of frames){
    const jpeg=await page.evaluate(args=>window.capture(args),[name,tick]);
    await writeFile(join(destination,name+'.jpg'),Buffer.from(jpeg,'base64'));
  }
});
