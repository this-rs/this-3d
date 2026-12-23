// Plates that go up and down in the bed of a basin, and the water over them, as
// the sides of a network (`coupling-network.js`). The water presses on each
// plate where it is; each plate goes; the bed goes with it, by the volume that
// the plate has swept, to the bit; then the water does. One window is one such
// stage; the stages of a tick are published together, or not at all.
import {createCouplingNetwork} from './coupling-network.js';

const QUANTITIES=[{name:'momentum',unit:'kg·m/s'},{name:'volume',unit:'m³'}];

// A plate: what bears it, its weight, and what the water gives it. It holds the momentum of its mass, and, for the
// account, the volume that it has pushed up into the basin: what the bed has had of it.
function plateSide({id,mass,weight,support,area,initial},{period,stages,need}){
  return {
    id,observes:'bed plate',period,exchanges:{momentum:1,volume:1},resolution:{period},identity:id,
    initial:()=>({displacement:initial.displacement,velocity:initial.velocity,swept:0,borne:0,work:initial.plateFluidWork??0,stepWork:0,count:0}),
    view:state=>state,
    advance({displacement:y,velocity:v,borne,work,stepWork,count},{momentum}){
      const own=period*(support(y,v)-weight), velocity=v+(own+momentum[0])/mass, swept=area*(period*velocity), stroke=swept/area, displacement=y+stroke;
      need(Math.abs(velocity)<=.9&&Math.abs(displacement)<=1,'predicted vertical speed or stroke');
      const done=stroke*momentum[0]/period;
      return {displacement,velocity,swept,borne:borne+own,work:work+done,stepWork:count%stages===0?done:stepWork+done,count:count+1};
    },
    amount:({displacement,velocity})=>({momentum:mass*velocity,volume:-area*displacement}),
    supplied:({borne})=>({momentum:borne,volume:0}),
    encode:state=>({...state}),decode:saved=>({...saved}),
  };
}
// The water: its bed under each plate is where the plate is. `flow(places, strokes, water)` takes it over one stage and
// says what work each stroke did on it. It holds the volume that the plates have pushed up.
function waterSide({flow,initial,places},plates,{period,stages,need}){
  return {
    id:'water',observes:'water over plates',period,exchanges:{momentum:plates.length,volume:plates.length},resolution:{period,cells:initial.depth.length},identity:'water',
    initial:()=>({water:initial,places:[...places],work:plates.map(({initial})=>initial.waterWork??0),stepWork:plates.map(()=>0),substeps:0,count:0}),
    view:state=>state,
    advance({water,places,work,stepWork,substeps,count},{volume}){
      const fresh=count%stages===0, strokes=plates.map(({area},k)=>volume[k]/area), used=fresh?0:substeps;
      need(used<256,'CFL substep budget');
      const done=flow(places,strokes,water);
      need(used+done.substeps<=256,'CFL substep budget');
      need(done.work.every((w,k)=>Number.isFinite(work[k]+w)),'work ledger');
      return {water:done.water,places:places.map((y,k)=>y+strokes[k]),work:work.map((w,k)=>w+done.work[k]),stepWork:stepWork.map((w,k)=>fresh?done.work[k]:w+done.work[k]),substeps:used+done.substeps,count:count+1};
    },
    amount:({places})=>({volume:places.reduce((sum,y,k)=>sum+plates[k].area*y,0)}),
    supplied:()=>({volume:0}),
    scale:({places})=>({volume:places.reduce((sum,y,k)=>sum+plates[k].area*Math.abs(y),0)}),
    encode:state=>structuredClone(state),decode:saved=>structuredClone(saved),
  };
}

/**
 * `plates`: `{id, mass, weight, support(y, v), area, load(depth), initial}` each; `water`: how it goes over one stage. A
 * step is `stages` windows. The bed bears what the water gives it back: that momentum goes no further.
 */
export function createBedPlates({dt,stages,plates,water,need}){
  const period=dt/stages, how={period,stages,need};
  const links=plates.flatMap(({id,load},k)=>[
    {between:['water',id],quantity:'momentum',law:{id:'hydrostatic-load/1',reads:['water over plates','bed plate'],exchange(over,_,h,intoWater,intoPlate){const push=load(over.water.depth)*h;intoPlate[0]-=push;intoWater[k]+=push;}}},
    {between:[id,'water'],quantity:'volume',after:id,law:{id:'swept-volume/1',reads:['bed plate','water over plates'],exchange(plate,_,h,intoPlate,intoWater){intoPlate[0]-=plate.swept;intoWater[k]+=plate.swept;}}},
  ]);
  const network=createCouplingNetwork({dt:period,quantities:QUANTITIES,sides:[...plates.map(plate=>plateSide(plate,how)),waterSide(water,plates,how)],links});
  return {
    /** The states as they are, not to be written to. */
    peek:()=>({plates:plates.map(({id})=>network.peek(id)),water:network.peek('water')}),
    step(){network.advance(network.tick,{windows:stages});return this.peek();},
    /** What passed between them, and what each account missed. */
    exchange:()=>network.report(),
  };
}

/**
 * Over one stage the bed is held where the plates are half-way of their strokes, not at each internal substep, and no
 * depth or discharge is reset. The work of a stroke is that of the mean of the loads before and after.
 */
export const flowAtMidStroke=(waterAt,loads,duration)=>(places,strokes,water)=>{
  const staged=waterAt(places.map((y,k)=>y+strokes[k]*.5),water), {substeps}=staged.advance(duration), next=staged.state();
  return {water:next,work:strokes.map((stroke,k)=>stroke*(loads[k](water.depth)+loads[k](next.depth))*.5),substeps};
};
