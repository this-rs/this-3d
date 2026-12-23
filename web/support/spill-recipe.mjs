// A spill: a tilted tray that is fed for a while, a porous disc that lies on it, and at its foot a basin with a porous
// floor. The film goes round the disc, which drinks through its rim, and runs off into the basin, which rises, sinks into
// its floor and comes back over the foot of the tray. Four solvers, one network, every drop somewhere.
import {createCouplingNetwork} from '../src/coupling-network.js';
import {LIQUID,alongEdge,filmSide,mediumSide,shore,soaking} from '../src/liquid-sides.js';
import {MEDIUM_FORMAT} from '../src/porous-medium.js';
import {basinSide} from '../src/water-sides.js';

export const SPILL={length:.6,width:.3,slope:10*Math.PI/180,nu:1e-4,density:1200,gravity:9.81,feed:1e-6,disc:{x:.3,y:.15,radius:.05},height:.012,deep:.12};
/** `fine` cells of the tray for each 5 cm, each in `parts` × `parts` cells of the disc; `dt`, the tick of the network. */
export function spillRecipe({fine=2,parts=2,dt=.1,layers=4,tray={},disc={},floor={},checkpoint}={}){
  const {length,width,slope,nu,density,gravity:g,feed,height,deep}=SPILL, nx=12*fine, ny=6*fine, mu=nu*density, tilted=[g*Math.sin(slope),0,-g*Math.cos(slope)];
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
  const {length,width,slope,nu,density,gravity:g,feed}=SPILL, ny=nx/2, tilted=[g*Math.sin(slope),0,-g*Math.cos(slope)];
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
