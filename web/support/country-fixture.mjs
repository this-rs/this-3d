// An open country as a function of where one is, and its tiles as files: what
// the streaming tests, the native twin and the browser witness share. Not part
// of the published API.
import {encodeTile,skirtOf} from './cell-tiles.js';

export const SIZE=64, CELLS=32, STEPS=[1,2,4,8], APRON=1;
/** Metres. Long hills, shorter ones across them, and furrows that only the finest level tells. */
export const heightAt=(x,z)=>9*Math.sin(x/97)*Math.cos(z/83)+2.2*Math.sin(x/23+z/31)+.35*Math.sin(x/4.7)*Math.sin(z/5.9)+4;
const grid=(cell,cells,apron,height)=>{
  const heights=[], step=SIZE/cells;
  for(let i=-apron;i<=cells+apron;i++)for(let j=-apron;j<=cells+apron;j++)heights.push(height((cell[0]-.5)*SIZE+i*step,(cell[1]-.5)*SIZE+j*step));
  return {cells:[cells,cells],size:[SIZE,SIZE],apron,heights};
};
/** The file of one level of one cell; each level is read off the country itself, so that its apron is as wide as its cells. */
export const tileFile=(cell,level,{height=heightAt,cells=CELLS,steps=STEPS,quantum}={})=>
  encodeTile({...grid(cell,cells/steps[level],APRON,height),skirt:skirtOf(grid(cell,cells,0,height),steps),...(quantum?{quantum}:{})});
export const nameOf=(cell,level,revision=0)=>cell[0]+'_'+cell[1]+'_'+level+(revision?'_'+revision:'')+'.t3d';
/** The country once the source of a cell has changed: a mound more each time, that its neighbours know nothing of. */
export const changedAt=(cell,revision)=>(x,z)=>heightAt(x,z)+(Math.round(x/SIZE)===cell[0]&&Math.round(z/SIZE)===cell[1]?revision*1.2*(Math.cos(Math.PI*x/SIZE)*Math.cos(Math.PI*z/SIZE))**2:0);
export const cellsOf=([i0,j0],[i1,j1])=>{const out=[];for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++)out.push([i,j]);return out;};
/** A document with nobody in it but who is given: `tile` is what every piece of ground is a copy of. */
export const documentOf=(bodies=[],actors=[],simulation={})=>({format:'this.world/1',scene:{version:'2',nodes:[{id:'tile',position:[0,0,0],primitive:{kind:'box',width:1,height:1,depth:1}},
    ...[...bodies,...actors].map(({id,position,radius=.3})=>({id,position,primitive:{kind:'sphere',radius}}))]},
  simulation:{belowWorld:-100,...simulation,surfaces:[{id:'flat',kind:'heights',cells:[1,1],size:[SIZE,SIZE],heights:[0,0,0,0]}],
    actors:actors.map(({position,radius,...actor})=>actor),bodies:[{id:'tile',mode:'fixed',activation:'streamed',friction:.9,shape:{kind:'surface',surface:'flat'}},...bodies.map(({position,radius,...body})=>body)]}});
/** What the ground of a cell is to the world, from what a loader brought. */
export const groundOf=(cell,{cells,size,apron,heights},revision=0)=>({body:'cell-'+cell.map(v=>v<0?'n'+-v:v).join('-')+(revision?'-r'+revision:''),like:'tile',position:[cell[0]*SIZE,0,cell[1]*SIZE],surface:{kind:'heights',cells,size,...(apron?{apron}:{}),heights}});
