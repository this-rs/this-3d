import assert from 'node:assert/strict';
import test from 'node:test';
import {couponFootprint} from '../src/coupling-sides.js';
import {TRAY,trayBalance,trayRecipe} from '../support/tray-recipe.mjs';

const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,(label??'value')+': '+actual+' is not within '+tolerance+' of '+expected);
const run=(recipe,seconds)=>{
  const windows=Math.round(seconds/recipe.dt);
  for(let i=0;i<windows;i++)recipe.port.advance(recipe.port.tick);
  return trayBalance(recipe.port);
};
const millilitres=value=>value*1e6;

test('convergence in space and in time, and the three closures on the same tray',()=>{
  // Space: three grids at the same step. Absorbed at 100 s and gone at 200 s settle as the grid is refined.
  const grids=[[12,6],[24,12],[48,24]].map(([nx,ny])=>{
    const recipe=trayRecipe({nx,ny}), early=run(recipe,100), late=run(recipe,100);
    assert.ok(Math.abs(late.error)<1e-15);
    return {absorbed:early.absorbed,exited:late.exited};
  });
  for(const name of ['absorbed','exited']){
    const coarse=Math.abs(grids[1][name]-grids[0][name]), fine=Math.abs(grids[2][name]-grids[1][name]);
    assert.ok(fine<.7*coarse,name+' settles with the grid: steps of '+millilitres(coarse)+' then '+millilitres(fine)+' mL');
  }
  near(millilitres(grids[2].absorbed),6.65,.05,'absorbed at 100 s on the finest grid, mL');
  near(millilitres(grids[2].exited),31.3,.3,'gone at 200 s on the finest grid, mL');
  // Time: the port's step, on one grid. The uptake of a film that is being drunk is first order in it.
  const steps=[.4,.2,.1,.05].map(dt=>run(trayRecipe({dt}),100).absorbed);
  for(let i=2;i<steps.length;i++)near((steps[i-1]-steps[i-2])/(steps[i]-steps[i-1]),2,.15,'first order in the step');
  assert.ok(Math.abs(steps[3]-steps[2])<2e-8,'from 100 ms to 50 ms the step moves the uptake by '+millilitres(Math.abs(steps[3]-steps[2]))+' mL');
  // Closures: one tray, three materials. None is the law of the others, and each closes its account.
  const closures=['front','linear','brooks-corey'].map(closure=>{
    const recipe=trayRecipe({closure}), early=run(recipe,100), late=run(recipe,200);
    assert.ok(Math.abs(late.error)<1e-15,closure+' unaccounted: '+late.error);
    assert.ok(late.absorbed<=recipe.capacity*(1+1e-12));
    return {early:early.absorbed,late:late.absorbed};
  });
  assert.ok(closures[0].early>closures[1].early&&closures[1].early>closures[2].early,'at 100 s: front '+closures.map(row=>millilitres(row.early)));
  near(closures[0].late,1e-5,1e-17);
  assert.ok(closures[1].late>.99e-5&&closures[1].late<1e-5&&closures[2].late>.8e-5&&closures[2].late<.9e-5,'at 300 s: '+closures.map(row=>millilitres(row.late)));
});

test('cut cells and openings: a coupon off the grid absorbs its true area; an opening the grid cannot hold is refused',()=>{
  // The same 0.1 m × 0.1 m coupon, 3.1 mm and 3.7 mm off the cell boundaries, on three grids.
  const rectangle={x:[.2531,.3531],y:[.1037,.2037]};
  for(const [nx,ny,columns] of [[24,12,25],[20,9,16],[25,15,30]]){
    const recipe=trayRecipe({nx,ny,rectangle});
    assert.equal(recipe.footprint.cells.length,columns);
    near(recipe.footprint.areas.reduce((sum,area)=>sum+area,0),.01,1e-15,'covered area on '+nx+'×'+ny);
    assert.ok(recipe.footprint.areas.some(area=>area<.5*TRAY.length/nx*TRAY.width/ny),'some cells are less than half covered');
    const balance=run(recipe,300);
    near(balance.absorbed,1e-5,1e-16,'pore volume reached on '+nx+'×'+ny);
    assert.ok(Math.abs(balance.error)<1e-15);
  }
  // Independent of the footprint code: the covered share of each cell, sampled on a 64×64 lattice of points.
  const grid={nx:10,ny:6,dx:.06,dy:.05}, {cells,areas}=couponFootprint(grid,rectangle);
  for(let k=0;k<cells.length;k++){
    const i=cells[k]%10, j=Math.floor(cells[k]/10);
    let inside=0;
    for(let a=0;a<64;a++)for(let b=0;b<64;b++){
      const x=(i+(a+.5)/64)*.06, y=(j+(b+.5)/64)*.05;
      if(x>=rectangle.x[0]&&x<rectangle.x[1]&&y>=rectangle.y[0]&&y<rectangle.y[1])inside++;
    }
    near(areas[k],inside/4096*.06*.05,.06*.05/40,'covered area of cell '+cells[k]);
  }
  // A coupon whose edges fall on cell boundaries covers whole cells only: no sliver from rounding.
  // (0.6 / 48 is not 0.0125 to the last bit: twenty such cells end a rounding short of 0.25.)
  const aligned=couponFootprint({nx:48,ny:24,dx:.6/48,dy:.3/24},{x:[.25,.35],y:[.1,.2]});
  assert.equal(aligned.cells.length,64);
  assert.ok(aligned.areas.every(area=>Math.abs(area-.6/48*.3/24)<1e-18));
  // The same plane turned a quarter: the rounding now falls along the plane.
  assert.equal(couponFootprint({nx:24,ny:48,dx:.3/24,dy:.6/48},{x:[.1,.2],y:[.25,.35]}).cells.length,64);
  for(const bad of [{x:[.5,.7],y:[.1,.2]},{x:[.3,.3],y:[.1,.2]},{x:[.2,.1],y:[.1,.2]},{x:[.1,.2],y:[-.1,.2]}])
    assert.throws(()=>couponFootprint({nx:48,ny:24,dx:.0125,dy:.0125},bad),/must lie on the plane and have an area/);
  // Openings: narrower than a cell, or with an edge inside a cell — refused, never rounded.
  assert.throws(()=>trayRecipe({outlet:{from:.1,to:.11}}),/outlet narrower than one cell/);
  assert.throws(()=>trayRecipe({outlet:{from:.1,to:.2031}}),/outlet edges off the cell boundaries/);
  assert.throws(()=>trayRecipe({nx:20,ny:10}),/outlet edges off the cell boundaries/);
  // The opening against its reference, on three grids: once steady, the mean of h³ over the open cells is
  // 3 nu Q / (g sin(slope) w), whatever the resolution; beside it the film pools against the closed edge.
  const pools=[];
  for(const [nx,ny] of [[12,6],[24,12],[48,24]]){
    const recipe=trayRecipe({nx,ny,permeability:0});
    run(recipe,360);
    const film=recipe.port.side('film'), dy=TRAY.width/ny;
    let cube=0, open=0, pool=0;
    for(let j=0;j<ny;j++){
      const h=film.thickness[j*nx+nx-1];
      if(j*dy>=TRAY.outlet.from-1e-9&&(j+1)*dy<=TRAY.outlet.to+1e-9){cube+=h**3;open++;}else pool=Math.max(pool,h);
    }
    near(cube/open,3*TRAY.kinematicViscosity*TRAY.inflow/(9.81*Math.sin(TRAY.slope)*(TRAY.outlet.to-TRAY.outlet.from)),2e-6*cube/open,'mean h³ in the opening on '+nx+'×'+ny);
    // Against the closed edge the pool is a wedge with a level surface: its depth at the wall is the last cell's plus half a cell of slope.
    pools.push(pool+Math.tan(TRAY.slope)*TRAY.length/nx/2);
  }
  assert.ok(Math.abs(pools[2]-pools[1])<.5*Math.abs(pools[1]-pools[0]),'the pool beside the opening settles with the grid: '+pools);
  near(pools[2],4.6e-3,2e-4,'depth of the pool at the wall on the finest grid');
});
