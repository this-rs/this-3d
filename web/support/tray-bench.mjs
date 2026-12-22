// Cost of the tray recipe on this machine: one port window (one film step, one coupon step), in microseconds.
// Nothing here is asserted by a test.   node web/support/tray-bench.mjs
import {trayRecipe} from './tray-recipe.mjs';

const figures=samples=>{
  const sorted=[...samples].sort((a,b)=>a-b);
  return [sorted[Math.floor(sorted.length/2)],sorted[Math.floor(sorted.length*.99)],sorted.at(-1)].map(value=>Math.round(value*1000)).join(' / ');
};
console.log('port window, µs: median / p99 / peak — while the film crosses a dry tray, then with the coupon drinking, then steady');
for(const [nx,ny,closure] of [[24,12,'front'],[48,24,'front'],[96,48,'front'],[48,24,'brooks-corey']]){
  const dt=.1, recipe=trayRecipe({nx,ny,dt,closure}), phases=[[],[],[]];
  for(let i=0;i<3000;i++){
    const start=performance.now();
    recipe.port.advance(i);
    phases[i<500?0:i<1300?1:2].push(performance.now()-start);
  }
  console.log('  '+nx+'×'+ny+' cells, '+recipe.footprint.cells.length+' columns, '+closure+': '+phases.map(figures).join('   |   '));
}
