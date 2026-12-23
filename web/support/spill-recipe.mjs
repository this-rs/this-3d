// A spill: a tilted tray that is fed for a while, a porous disc that lies on it, and at its foot a basin with a porous
// floor. The film goes round the disc, which drinks through its rim, and runs off into the basin, which rises, sinks into
// its floor and comes back over the foot of the tray. Four solvers, one network, every drop somewhere.
import {createCouplingNetwork} from '../src/coupling-network.js';
import {FREE_SURFACE_FORMAT} from '../src/free-surface.js';
import {LIQUID,alongEdge,alongWall,filmSide,mediumSide,shore,soaking,tankSide} from '../src/liquid-sides.js';
import {cosine,sine} from '../src/portable-math.js';
import {MEDIUM_FORMAT} from '../src/porous-medium.js';
import {basinSide} from '../src/water-sides.js';

export const SPILL={length:.6,width:.3,slope:10*Math.PI/180,nu:1e-4,density:1200,gravity:9.81,feed:1e-6,disc:{x:.3,y:.15,radius:.05},height:.012,deep:.12};
/** `fine` cells of the tray for each 5 cm, each in `parts` × `parts` cells of the disc; `dt`, the tick of the network. */
export function spillRecipe({fine=2,parts=2,dt=.1,layers=4,tray={},disc={},floor={},checkpoint}={}){
  const {length,width,slope,nu,density,gravity:g,feed,height,deep}=SPILL, nx=12*fine, ny=6*fine, mu=nu*density, tilted=[g*sine(slope),0,-g*cosine(slope)];
  const nz=6*fine, wide=Math.max(3,Math.round(deep/.05*fine)), basin={nx:wide,nz,dx:deep/wide,dz:width/nz};
  const liquid={viscosity:mu,density}, period=dt;
  const sides=[
    filmSide({format:'this.film/1',nx,ny,length,width,slope,viscosity:nu,inflow:feed,islands:[SPILL.disc],...tray},{id:'tray',period,density}),
    mediumSide({format:MEDIUM_FORMAT,nx:parts*nx,ny:parts*ny,dx:length/nx/parts,dy:width/ny/parts,footprint:SPILL.disc,thickness:3e-3,layers,porosity:.5,permeability:4e-11,...liquid,gravity:tilted,closure:{kind:'brooks-corey',entry:1500,lambda:2},...disc},{id:'disc',period}),
    basinSide({...basin,gravity:g,boundary:'reflecting',allowDry:true,depth:Array(wide*nz).fill(0),order:2,friction:{laminar:nu}},{id:'basin',period,density,momentum:false,volume:LIQUID}),
    mediumSide({format:MEDIUM_FORMAT,nx:wide,ny:nz,dx:basin.dx,dy:basin.dz,thickness:.01,layers,porosity:.4,permeability:2e-11,...liquid,gravity:[0,0,-g],closure:{kind:'brooks-corey',entry:1000,lambda:2},...floor},{id:'floor',period}),
  ];
  return createCouplingNetwork({dt,quantities:[{name:LIQUID,unit:'m³'}],sides,links:[
    {between:['tray','disc'],quantity:LIQUID,law:soaking({top:false,rim:true})},
    {between:['tray','basin'],quantity:LIQUID,law:shore({height,pairs:alongEdge({ny,width},basin)})},
    {between:['basin','floor'],quantity:LIQUID,law:soaking({from:'basin'})},
  ]},{checkpoint});
}
/**
 * The tray of docs/tray-recipe.md, with solvers of the second order: fed 1 mL/s, a porous slab flush with it, 10 cm by 10
 * and 2 mm deep, and a third of its lower edge open. `nx` cells down it, half as many across.
 */
export function trayRecipe({nx=24,layers=nx/3,dt=.1,body={},film={},checkpoint}={}){
  const {length,width,slope,nu,density,gravity:g,feed}=SPILL, ny=nx/2, tilted=[g*sine(slope),0,-g*cosine(slope)];
  return createCouplingNetwork({dt,quantities:[{name:LIQUID,unit:'m³'}],sides:[
    filmSide({format:'this.film/1',nx,ny,length,width,slope,viscosity:nu,inflow:feed,outlet:{from:.1,to:.2},...film},{period:dt,density}),
    mediumSide({format:MEDIUM_FORMAT,nx,ny,dx:length/nx,dy:width/ny,footprint:{points:[[.25,.1],[.35,.1],[.35,.2],[.25,.2]]},thickness:2e-3,layers,porosity:.5,permeability:1e-12,viscosity:nu*density,density,gravity:tilted,closure:{kind:'brooks-corey',entry:3000,lambda:2},...body},{period:dt}),
  ],links:[{between:['film','body'],quantity:LIQUID,law:soaking()}]},{checkpoint});
}
/** m³ on the tray, in the disc, in the basin and in its floor; come in, and what is left over: round-off. */
export function spillBalance(net){
  const [tray,disc,basin,floor]=net.report().sides.map(({measure})=>measure), held=[tray.volume,disc.held,basin.volume,floor.held];
  return {tray:held[0],disc:held[1],basin:held[2],floor:held[3],came:tray.entered,dried:disc.dried+floor.dried,left:tray.entered-disc.dried-floor.dried-held.reduce((a,b)=>a+b,0)};
}

/**
 * A tray half as long and steeper, over a tank that is resolved in every direction: the film goes over the edge `high` above
 * its floor and falls into what stands there, `level` deep at first. The floor is porous; the wall at the far end has a round
 * hole through it, that lets what stands over its foot out into the room.
 */
export const TANK={length:.3,width:.3,slope:.35,nu:1e-4,density:1200,deep:.125,wall:.025,tall:.15,high:.11,level:.05,cell:.025,hole:{high:.05,radius:.025}};
/** `cells` cells of the tank for each 25 mm. */
export function tankRecipe({cells=1,dt=.1,layers=4,tray={},tank={},floor={},checkpoint}={}){
  const {length,width,slope,nu,density,deep,wall,tall,high,level,hole}=TANK, cell=TANK.cell/cells, mu=nu*density, end=Math.round(deep/cell), nx=end+Math.round(wall/cell), ny=Math.round(tall/cell), nz=Math.round(width/cell), period=dt;
  const sides=[
    filmSide({format:'this.film/1',nx:12,ny:12,length,width,slope,viscosity:nu,...tray},{id:'tray',period,density}),
    tankSide({format:FREE_SURFACE_FORMAT,nx,ny,nz,cell,open:['+x','+y'],liquid:{density,viscosity:mu},tension:.05,
      solids:[{from:[end,0,0],to:[nx,ny,nz],through:{axis:'x',openings:[{x:hole.high,y:width/2,radius:hole.radius}]}}],
      fill:Array.from({length:nx*ny*nz},(_,c)=>c%nx<end?Math.max(0,Math.min(1,level/cell-Math.floor(c/nx)%ny)):0),...tank},{id:'tank',period}),
    mediumSide({format:MEDIUM_FORMAT,nx,ny:nz,dx:cell,dy:cell,thickness:.02,layers,porosity:.4,permeability:4e-10,viscosity:mu,density,gravity:[0,0,-SPILL.gravity],closure:{kind:'brooks-corey',entry:400,lambda:2},
      footprint:{points:[[0,0],[deep,0],[deep,width],[0,width]]},...floor},{id:'floor',period}),
  ];
  return createCouplingNetwork({dt,quantities:[{name:LIQUID,unit:'m³'}],sides,links:[
    {between:['tray','tank'],quantity:LIQUID,law:shore({side:'-x',pairs:alongWall({ny:12,width},{nx,ny,nz,cell},{side:'-x',high})})},
    {between:['tank','floor'],quantity:LIQUID,law:soaking({from:'tank'})},
  ]},{checkpoint});
}
/** m³ on the tray, in the tank and in its floor; come in, gone through the hole, and what is left over: round-off. */
export function tankBalance(net){
  const [tray,tank,floor]=net.report().sides.map(({measure})=>measure);
  return {tray:tray.volume,tank:tank.volume,floor:floor.held,came:tray.entered,gone:tank.left,dried:floor.dried,left:tray.entered-tank.left-floor.dried-tray.volume-tank.volume-floor.held};
}
