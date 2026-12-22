// What the free-surface solver of this package does at its limits, against closed forms: a wave that would
// break, a dry bed, a basin at rest, a small wave, a step it cannot afford. The two-dimensional solver has
// its own witnesses (test/shallow-water-2d.test.mjs); this file makes the limits explicit in one dimension.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createShallowWater1D} from '../src/shallow-water.js';
import {createThinFilm2D} from '../src/thin-film.js';

const g=9.81;
const near=(actual,expected,tolerance,label)=>assert.ok(Math.abs(actual-expected)<=tolerance,(label??'value')+': '+actual+' is not within '+tolerance+' of '+expected);
const energy=(state,dx)=>{let sum=0;for(let i=0;i<state.depth.length;i++)sum+=state.depth[i]>0?.5*state.discharge[i]**2/state.depth[i]+.5*g*state.depth[i]**2:0;return sum*dx;};
const volume=(state,dx)=>{let sum=0;for(const depth of state.depth)sum+=depth;return sum*dx;};

test('breaking: a dam over water becomes a bore of the Rankine-Hugoniot speed and height, and loses the energy a bore loses',()=>{
  // Stoker's problem, solved here by bisection: a rarefaction on the deep side, u = 2 (sqrt(g hL) - sqrt(g h)),
  // meets a shock on the shallow side, u = (h - hR) sqrt(g (h + hR) / (2 h hR)).
  const deep=1, shallow=.25;
  let low=shallow, high=deep;
  const gap=h=>2*(Math.sqrt(g*deep)-Math.sqrt(g*h))-(h-shallow)*Math.sqrt(g/2*(h+shallow)/(h*shallow));
  for(let i=0;i<200;i++){const middle=(low+high)/2;if(gap(middle)>0)low=middle;else high=middle;}
  const plateau=(low+high)/2, speed=2*(Math.sqrt(g*deep)-Math.sqrt(g*plateau)), bore=speed*plateau/(plateau-shallow);
  // A bore of this strength takes g (h2 - h1)³ / (4 h1 h2) of energy from every unit of flux it swallows.
  const loss=g*bore*(plateau-shallow)**3/(4*plateau);
  near(plateau,.551747,1e-6);near(bore,2.946036,1e-6);near(loss,.359779,1e-6);
  const rows=[200,400,800].map(cells=>{
    const dx=10/cells, water=createShallowWater1D({cellWidth:dx,boundary:'reflecting',gravity:g,depth:Array.from({length:cells},(_,i)=>(i+.5)*dx<5?deep:shallow)});
    const start=water.state();
    let half;
    for(let k=0;k<60;k++){water.advance(.01);if(k===29)half=water.state();}
    const end=water.state(), level=(plateau+shallow)/2;
    // The bore is where the depth crosses half the jump; the plateau is read midway between it and the rarefaction.
    let at=null, wide=0;
    for(let i=cells-1;i>0&&at===null;i--)if(end.depth[i]<level&&end.depth[i-1]>=level)at=i*dx;
    for(let i=0;i<cells;i++)if((i+.5)*dx>6&&end.depth[i]<shallow+.9*(plateau-shallow)&&end.depth[i]>shallow+.1*(plateau-shallow))wide++;
    const middle=5+.6*(speed-Math.sqrt(g*plateau)+bore)/2;
    // The surface is one depth per cell, and it never rises above the water behind the dam.
    assert.ok(end.depth.every(depth=>depth>=shallow-1e-12&&depth<=deep+1e-12),'depths stay between the two levels');
    near(volume(end,dx),volume(start,dx),1e-13,'volume on '+cells+' cells');
    return {dx,at,wide,plateau:end.depth[Math.floor(middle/dx)],speed:end.discharge[Math.floor(middle/dx)]/end.depth[Math.floor(middle/dx)],rate:(energy(half,dx)-energy(end,dx))/.3};
  });
  for(const [index,row] of rows.entries()){
    near(row.at,5+.6*bore,row.dx,'position of the bore after 0.6 s');
    near(row.plateau,plateau,.004*plateau,'height behind the bore');
    near(row.speed,speed,.006*speed,'speed behind the bore');
    // The jump is a few cells wide whatever their size: it has no structure of its own, no roller, no spray.
    assert.ok(row.wide>=1&&row.wide<=6,'the bore spans '+row.wide+' cells');
    // Energy is lost, and more than the bore alone takes: the scheme also smears the rarefaction.
    assert.ok(row.rate>loss,'energy is lost at '+row.rate+' per second');
    if(index)assert.ok(row.rate-loss<.6*(rows[index-1].rate-loss),'the excess over the bore\'s own loss shrinks with the grid');
  }
  near(rows[2].plateau,plateau,.001*plateau);
  assert.ok(rows[0].rate<1.5*loss&&rows[2].rate<1.15*loss,'loss rates '+rows.map(row=>row.rate)+' against '+loss);
});

test('a dry bed: the Ritter profile behind a front that the scheme delays, and no water from nothing',()=>{
  // Dam break on a dry bed: h = (2 sqrt(g h0) - x/t)² / (9 g) between x = -sqrt(g h0) t and the front at 2 sqrt(g h0) t.
  const deep=1, time=.5, celerity=Math.sqrt(g*deep);
  const rows=[200,400,800].map(cells=>{
    const dx=10/cells, water=createShallowWater1D({cellWidth:dx,boundary:'reflecting',gravity:g,allowDry:true,depth:Array.from({length:cells},(_,i)=>(i+.5)*dx<5?deep:0)});
    const start=water.state();
    for(let k=0;k<50;k++)water.advance(.01);
    const end=water.state();
    let error=0, count=0, front=0;
    for(let i=0;i<cells;i++){
      const x=(i+.5)*dx-5;
      if(x>-.9*celerity*time&&x<1.2*celerity*time){error+=Math.abs(end.depth[i]-(2*celerity-x/time)**2/(9*g));count++;}
      if(end.depth[i]>1e-3)front=(i+1)*dx;
    }
    assert.ok(end.depth.every(depth=>depth>=0),'no negative depth');
    near(volume(end,dx),volume(start,dx),1e-13,'volume on '+cells+' cells');
    // Far ahead the scheme has spread numbers that are not water: under 1e-30 m, never a film.
    assert.ok(end.depth.slice(Math.floor(9.5/dx)).every(depth=>depth<1e-30),'half a metre from the wall the bed holds '+Math.max(...end.depth.slice(Math.floor(9.5/dx)))+' m');
    return {error:error/count,front};
  });
  assert.ok(rows[1].error<.7*rows[0].error&&rows[2].error<.7*rows[1].error,'the profile converges: '+rows.map(row=>row.error));
  assert.ok(rows[2].error<.008,'mean error of the profile on 800 cells: '+rows[2].error+' m');
  // The limit, stated: the thin tip of the wave is late. A millimetre of water has reached 7.5 m where Ritter's front is at 8.13 m.
  const exact=5+2*celerity*time;
  for(const row of rows)assert.ok(row.front<exact-.4&&row.front>exact-1,'front of a millimetre of water at '+row.front+' m against '+exact+' m');
  assert.ok(rows[2].front>rows[0].front,'and it catches up with the grid');
  // Without the opt-in a dry cell is refused, not wetted in secret.
  assert.throws(()=>createShallowWater1D({cellWidth:.1,depth:[1,1,0,1]}),/wet depth/);
  // Nor is a film of a nanometre taken for water: the strictly wet solver starts at a micrometre.
  assert.throws(()=>createShallowWater1D({cellWidth:.1,depth:[1,1,1e-9,1]}),/wet depth/);
  createShallowWater1D({cellWidth:.1,depth:[1,1,1e-9,1],allowDry:true});
});

test('a basin at rest stays at rest over a step in its bed, and a small wave swings at the linear period, damped by the scheme',()=>{
  const bed=Array.from({length:40},(_,i)=>i>15&&i<25?.3:0), depth=bed.map(z=>1-z);
  const lake=createShallowWater1D({cellWidth:.25,boundary:'reflecting',gravity:g,depth,bedElevation:bed});
  for(let k=0;k<200;k++)lake.advance(.01);
  assert.deepEqual([...lake.state().depth],depth);
  assert.ok(lake.state().discharge.every(q=>q===0),'not a ripple in two seconds');
  // First mode of a closed basin of length L and depth h: period 2 L / sqrt(g h).
  const length=10, period=2*length/Math.sqrt(g), rows=[50,100,200].map(cells=>{
    const dx=length/cells, amplitude=1e-3;
    const water=createShallowWater1D({cellWidth:dx,boundary:'reflecting',gravity:g,depth:Array.from({length:cells},(_,i)=>1+amplitude*Math.cos(Math.PI*(i+.5)*dx/length))});
    const crossings=[];
    let previous=amplitude, time=0, afterOne=null;
    for(let k=0;k<4500;k++){
      water.advance(.002);time+=.002;
      const level=water.state().depth[0]-1;
      if(previous>0&&level<=0)crossings.push(time-.002*level/(level-previous));
      previous=level;
      if(afterOne===null&&time>=period)afterOne=level/amplitude;
    }
    return {period:crossings[1]-crossings[0],left:afterOne};
  });
  near(rows[0].period,period,1e-3*period);near(rows[1].period,period,2.5e-4*period);near(rows[2].period,period,5e-5*period);
  // The limit, stated: the scheme is first order and wears a wave down. After one period 83 % of it is left on 50 cells, 96 % on 200.
  near(rows[0].left,.826,.01);near(rows[1].left,.911,.01);near(rows[2].left,.958,.01);
});

test('stability and geometry: a step the solver cannot afford is refused whole; angles and shapes it does not model are refused at the door',()=>{
  // The solver chooses its own substeps from a CFL number of 0.45 and takes at most 256 of them in a step.
  const fine=createShallowWater1D({cellWidth:.001,gravity:g,depth:Array(4000).fill(1)}), before=fine.checkpoint();
  assert.throws(()=>fine.advance(1),/CFL substep budget/);
  assert.deepEqual(fine.checkpoint(),before);
  assert.equal(fine.advance(.03).substeps,Math.ceil(.03/(.45*.001/Math.sqrt(g))));
  // The same grid, a step it can afford: substeps = time / (0.45 dx / sqrt(g h)).
  const coarse=createShallowWater1D({cellWidth:.1,gravity:g,depth:Array(40).fill(1)});
  assert.equal(coarse.advance(.1).substeps,Math.ceil(.1/(.45*.1/Math.sqrt(g))));
  // Geometry: a uniform row of at least three cells, a depth and a bed within bounds; nothing else.
  for(const bad of [{cellWidth:.1,depth:[1,1]},{cellWidth:0,depth:[1,1,1]},{cellWidth:.1,depth:[1,1,-1]},{cellWidth:.1,depth:[1,1,1],bedElevation:[0,0]},{cellWidth:.1,depth:[1,1,1],boundary:'open'},
    {cellWidth:.1,depth:[1,1,1],gravity:0}])assert.throws(()=>createShallowWater1D(bad),RangeError);
  // Angles: a film may stand on a vertical wall, not hang under an overhang; an opening and an inflow need a slope to run down.
  const film={nx:8,ny:2,length:1,width:.2,viscosity:1e-4,thickness:1e-3};
  createThinFilm2D({...film,slope:Math.PI/2});createThinFilm2D({...film,slope:-Math.PI/2});
  for(const slope of [Math.PI/2+1e-9,-2,NaN])assert.throws(()=>createThinFilm2D({...film,slope}),/slope/);
  assert.throws(()=>createThinFilm2D({...film,slope:0,outlet:{from:0,to:.2}}),/not downhill/);
  assert.throws(()=>createThinFilm2D({...film,slope:-.2,inflow:1e-6}),/not uphill/);
});
