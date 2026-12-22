// Adapters that put solvers of this package behind a coupling port, and the
// laws that join them. A spring lattice and a shallow-water reach exchange
// streamwise momentum, node by node and cell by cell; a thin film and a porous
// coupon exchange volume, cell by column.
import {createPorousCoupon} from './porous-coupon.js';
import {createShallowWater1D} from './shallow-water.js';
import {createSpringLattice} from './spring-lattice.js';
import {createThinFilm2D} from './thin-film.js';

const fail=message=>{throw new RangeError('coupling side: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
const digest=text=>{
  let a=0x811c9dc5, b=0x9747b28c;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x5bd1e995);b^=b>>>13;}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
};

/**
 * A spring lattice as one side of a momentum port, along one axis. A state is a lattice checkpoint, never
 * written to. `limits.maxStrain` refuses a step that would leave an intact link stretched beyond it.
 */
export function springLatticeSide(spec,options={}){
  only(options,['id','axis'],'lattice side options');
  const {id='lattice',axis=0}=options;
  if(typeof id!=='string'||!int(axis,0,2))fail('invalid lattice side options');
  const working=createSpringLattice(spec), scratch=createSpringLattice(spec);
  const first=working.checkpoint(), n=spec.nodes.length, period=spec.dt;
  const mass=Float64Array.from(spec.nodes,node=>node.mass), pinned=Uint8Array.from(spec.nodes,node=>node.pinned===true?1:0);
  const rest=spec.links.map((link,l)=>{
    if(link.rest!==undefined)return link.rest;
    const p=spec.nodes[link.a].position, q=spec.nodes[link.b].position;
    return Math.hypot(q[0]-p[0],q[1]-p[1],q[2]-p[2]);
  });
  // The lattice the adapter steps holds the state it last returned; any other state is put back first.
  let latest=first;
  const views=new WeakMap();
  return {
    id,unit:'kg·m/s',observes:'m/s',period,channels:n,resolution:{period,nodes:n,links:spec.links.length},identity:working.signature+':'+axis,
    initial:()=>first,
    view(state){
      let view=views.get(state);
      if(!view){
        view={nodes:n,mass,pinned,position:new Float64Array(n),velocity:new Float64Array(n)};
        for(let i=0;i<n;i++){view.position[i]=state.positions[3*i+axis];view.velocity[i]=state.velocities[3*i+axis];}
        views.set(state,view);
      }
      return view;
    },
    amount(state){let sum=0;for(let i=0;i<n;i++)if(!pinned[i])sum+=mass[i]*state.velocities[3*i+axis];return sum;},
    supplied:state=>state.ledger.impulse[axis],
    advance(state,received,limits={}){
      only(limits,['maxStrain'],'lattice limits');
      if(limits.maxStrain!==undefined&&!finite(limits.maxStrain,0,1e3))fail('invalid lattice limit');
      const forces=[];
      for(let i=0;i<n;i++){
        if(received[i]===0)continue;
        if(pinned[i])fail('a pinned node cannot receive momentum');
        const force=[0,0,0];force[axis]=received[i]/period;
        forces.push({node:i,force});
      }
      if(state!==latest){working.restore(state);latest=state;}
      working.step({forces});
      if(limits.maxStrain!==undefined){
        const {positions,intact}=working.state();
        for(let l=0;l<rest.length;l++){
          if(!intact[l])continue;
          const p=positions[spec.links[l].a], q=positions[spec.links[l].b];
          if((Math.hypot(q[0]-p[0],q[1]-p[1],q[2]-p[2])-rest[l])/rest[l]>limits.maxStrain){
            working.restore(state);
            fail('the lattice refuses a strain above '+limits.maxStrain);
          }
        }
      }
      latest=working.checkpoint();
      return latest;
    },
    encode:state=>structuredClone(state),
    decode(saved,checkpointMigration){scratch.restore(saved,{checkpointMigration});return scratch.checkpoint();},
    /** Momentum, energy, ledger and pieces of a state, by a lattice of its own. */
    measure(state){
      scratch.restore(state);
      const pieces=scratch.components();
      return {momentum:scratch.momentum(),energy:scratch.energy(),ledger:scratch.state().ledger,intact:state.intact.filter(Boolean).length,
        pieces:pieces.reduce((most,piece)=>Math.max(most,piece+1),0)};
    },
  };
}

/**
 * A one-metre-wide shallow-water reach as one side of a momentum port. A state is `{time, depth, discharge}`.
 * Its account is checked only where the reach itself conserves momentum: both ends wrapping, over a level bed.
 * `limits.maxImpulse` refuses a step that would hand one cell more than that many N·s.
 */
export function shallowWaterSide(water,options={}){
  only(options,['id','period','density'],'water side options');
  const {id='water',period,density=1000}=options;
  if(typeof id!=='string'||!finite(period,1e-6,60)||!finite(density,1,25000))fail('invalid water side options');
  if(!plain(water)||water.snapshot!==undefined||water.bedMotion!==undefined)fail('the water side takes plain reach options, without snapshot or bed motion');
  let solver=createShallowWater1D(water);
  const template=solver.checkpoint(), first=solver.state(), n=first.depth.length, dx=water.cellWidth;
  const periodic=(water.boundary??'periodic')==='periodic', gravity=water.gravity??9.81;
  const level=!water.bedElevation||Array.from(water.bedElevation).every(z=>z===water.bedElevation[0]);
  // A reach state carries no build of its own: the port that holds it has already admitted the checkpoint.
  const open=state=>createShallowWater1D({...water,snapshot:{...template,time:state.time,depth:state.depth,discharge:state.discharge}});
  let latest=first;
  const views=new WeakMap();
  const momentum=state=>{let sum=0;for(let i=0;i<n;i++)sum+=state.discharge[i];return density*dx*sum;};
  const side={
    id,unit:'kg·m/s',observes:'m/s',period,channels:n,resolution:{period,cells:n,cellWidth:dx},identity:digest(template.config+':'+density+':'+period),
    initial:()=>first,
    view(state){
      let view=views.get(state);
      if(!view){
        view={cells:n,cellWidth:dx,periodic,depth:state.depth,velocity:new Float64Array(n),mass:new Float64Array(n)};
        for(let i=0;i<n;i++){view.velocity[i]=state.depth[i]>0?state.discharge[i]/state.depth[i]:0;view.mass[i]=density*dx*state.depth[i];}
        views.set(state,view);
      }
      return view;
    },
    advance(state,received,limits={}){
      only(limits,['maxImpulse'],'water limits');
      if(limits.maxImpulse!==undefined&&!finite(limits.maxImpulse,0,1e9))fail('invalid water limit');
      const impulses=[];
      for(let cell=0;cell<n;cell++){
        if(received[cell]===0)continue;
        if(limits.maxImpulse!==undefined&&Math.abs(received[cell])>limits.maxImpulse)fail('the water refuses an impulse above '+limits.maxImpulse+' N·s');
        impulses.push({cell,impulse:received[cell]});
      }
      if(state!==latest){solver=open(state);latest=state;}
      if(impulses.length)solver.advance(period,{atTime:state.time,density,impulses});
      else solver.advance(period);
      latest=solver.state();
      return latest;
    },
    encode:state=>({time:state.time,depth:Array.from(state.depth),discharge:Array.from(state.discharge)}),
    decode(saved){
      only(saved,['time','depth','discharge'],'water state');
      return open(saved).state();
    },
    /** Volume in m³, streamwise momentum in kg·m/s and energies in J, for the one-metre width. */
    measure(state){
      let volume=0, kinetic=0, potential=0;
      for(let i=0;i<n;i++){
        const h=state.depth[i], q=state.discharge[i], bed=water.bedElevation?.[i]??0;
        volume+=h;if(h>0)kinetic+=q*q/h;potential+=h*(bed+h/2);
      }
      return {volume:dx*volume,momentum:momentum(state),kinetic:.5*density*dx*kinetic,potential:density*gravity*dx*potential};
    },
  };
  if(periodic&&level){side.amount=momentum;side.supplied=()=>0;}
  return side;
}

/**
 * Linear drag between each free node of a lattice (first side) and the water cell it sits in (second side).
 * `explicit` passes `c (u − v) dt`. `relaxed` passes what the node and its cell would exchange if left alone
 * for `dt`: exact for one node per cell, and never more than brings the two to a common speed.
 */
export function nodeCellDrag(options){
  only(options,['coefficient','scheme','origin'],'drag options');
  const {coefficient,scheme='explicit',origin=0}=options;
  const list=Array.isArray(coefficient)?coefficient:null;
  if(list?!list.every(value=>finite(value,0,1e9)):!finite(coefficient,0,1e9))fail('a drag coefficient is 0 to 1e9 kg/s');
  if(scheme!=='explicit'&&scheme!=='relaxed')fail('scheme must be explicit or relaxed');
  if(!finite(origin,-1e6,1e6))fail('invalid origin');
  const relaxed=scheme==='relaxed';
  return {
    id:'node-cell-drag/'+scheme+'/'+digest(JSON.stringify([coefficient,origin])),
    reads:'m/s',
    exchange(net,water,dt,intoNet,intoWater){
      if(list&&list.length!==net.nodes)fail('one drag coefficient per node');
      for(let i=0;i<net.nodes;i++){
        const c=list?list[i]:coefficient;
        if(net.pinned[i]||c===0)continue;
        let cell=Math.floor((net.position[i]-origin)/water.cellWidth);
        if(water.periodic)cell=((cell%water.cells)+water.cells)%water.cells;
        else if(cell<0||cell>=water.cells)continue;
        const cellMass=water.mass[cell];
        if(!(cellMass>0))continue;
        // The water has already given `-intoWater[cell]` in this evaluation; `relaxed` lets the next node see it.
        const u=water.velocity[cell]+(relaxed?intoWater[cell]/cellMass:0);
        let impulse;
        if(relaxed){
          const reduced=net.mass[i]*cellMass/(net.mass[i]+cellMass);
          impulse=reduced*(u-net.velocity[i])*-Math.expm1(-c*dt/reduced);
        }else impulse=c*(u-net.velocity[i])*dt;
        intoNet[i]+=impulse;
        intoWater[cell]-=impulse;
      }
    },
  };
}

/**
 * A thin film as one side of a volume port. A state is a film checkpoint. What came in and went out through
 * the film's own edges is what it took from outside the port.
 */
export function thinFilmSide(film,options={}){
  only(options,['id','period'],'film side options');
  const {id='film',period}=options;
  if(typeof id!=='string'||!finite(period,1e-6,60))fail('invalid film side options');
  if(!plain(film)||film.snapshot!==undefined)fail('the film side takes plain film options, without snapshot');
  let solver=createThinFilm2D(film);
  const first=solver.checkpoint(), {nx,ny,dx,dy}=solver, n=nx*ny, cellArea=dx*dy;
  let latest=first;
  const views=new WeakMap();
  const volume=state=>{let sum=0;for(let i=0;i<n;i++)sum+=state.thickness[i];return sum*cellArea;};
  return {
    id,unit:'m³',observes:'m',period,channels:n,resolution:{period,nx,ny,dx,dy},identity:digest(first.config+':'+period),
    initial:()=>first,
    view(state){
      let view=views.get(state);
      if(!view){view={nx,ny,dx,dy,cellArea,period,thickness:state.thickness};views.set(state,view);}
      return view;
    },
    amount:volume,
    supplied:state=>state.entered-state.left,
    advance(state,received,limits={}){
      only(limits,[],'film limits');
      const exchange=[];
      for(let cell=0;cell<n;cell++)if(received[cell]!==0)exchange.push({cell,volume:received[cell]});
      if(state!==latest){solver=createThinFilm2D({...film,snapshot:state});latest=state;}
      solver.advance(period,{exchange});
      latest=solver.checkpoint();
      return latest;
    },
    encode:state=>({...state,thickness:Array.from(state.thickness)}),
    decode(saved){
      if(!plain(saved)||!Array.isArray(saved.thickness))fail('invalid film state');
      return createThinFilm2D({...film,snapshot:{...saved,thickness:Float64Array.from(saved.thickness)}}).checkpoint();
    },
    /** m³ on the plane, through the edges and exchanged so far, and the film's own round-off. */
    measure(state){
      const held=volume(state);
      return {volume:held,initial:state.initial,entered:state.entered,left:state.left,exchanged:state.exchanged,residual:held-(state.initial+state.entered-state.left+state.exchanged)};
    },
  };
}

/**
 * A porous coupon as one side of a volume port: column `i` lies on film cell `cells[i]`. A state is a coupon
 * checkpoint. The coupon takes nothing from outside the port.
 */
export function porousCouponSide(spec,options={}){
  only(options,['id','period','cells'],'coupon side options');
  const {id='coupon',period,cells}=options;
  if(typeof id!=='string'||!finite(period,1e-6,60))fail('invalid coupon side options');
  const working=createPorousCoupon(spec), scratch=createPorousCoupon(spec), columns=working.columns;
  if(!Array.isArray(cells)||cells.length!==columns||!cells.every(cell=>int(cell,0,1e9))||new Set(cells).size!==columns)fail('one distinct film cell per column');
  const first=working.checkpoint(), where=Int32Array.from(cells);
  let latest=first;
  const views=new WeakMap();
  const read=state=>{scratch.restore(state);return scratch;};
  return {
    id,unit:'m³',observes:'m³',period,channels:columns,resolution:{period,columns,layers:spec.closure?.layers??1},identity:working.signature+':'+digest(JSON.stringify(cells))+':'+period,
    initial:()=>first,
    view(state){
      let view=views.get(state);
      // What each column would take over one of its own periods from a face kept wet.
      if(!view){view={columns,cells:where,period,demand:read(state).demand(period)};views.set(state,view);}
      return view;
    },
    amount:state=>read(state).ledger().stored,
    supplied:()=>0,
    advance(state,received,limits={}){
      only(limits,[],'coupon limits');
      if(state!==latest){working.restore(state);latest=state;}
      working.advance(period,received);
      latest=working.checkpoint();
      return latest;
    },
    encode:state=>structuredClone(state),
    decode(saved,checkpointMigration){scratch.restore(saved,{checkpointMigration});return scratch.checkpoint();},
    measure(state){const coupon=read(state);return {...coupon.ledger(),...coupon.state()};},
  };
}

/**
 * Capillary uptake between a film (first side) and a coupon lying on it (second side): each column takes what
 * it asks for, or what the film holds over its cell if that is less. Nothing goes back to the film.
 */
export function capillaryUptake(options={}){
  only(options,['wetting'],'uptake options');
  // A film thinner than this wets nothing: the scheme spreads a front into numbers that are not a film.
  const {wetting=1e-9}=options;
  if(!finite(wetting,1e-12,1e-3))fail('the wetting thickness is 1e-12 to 1e-3 m');
  return {
    id:'capillary-uptake/1/'+wetting,
    reads:['m','m³'],
    exchange(film,coupon,dt,intoFilm,intoCoupon){
      for(let column=0;column<coupon.columns;column++){
        const cell=coupon.cells[column];
        if(cell>=intoFilm.length)fail('column '+column+' lies on a cell the film does not have');
        // Each side is read as it last was: over one of its own periods the column asks for its whole demand,
        // and the film can give all its cell holds, so each fine tick moves that share of both.
        if(!(film.thickness[cell]>=wetting))continue;
        const wanted=coupon.demand[column]*dt/coupon.period, held=film.thickness[cell]*film.cellArea*dt/film.period;
        const taken=Math.min(wanted,held);
        if(!(taken>0))continue;
        intoCoupon[column]+=taken;
        intoFilm[cell]-=taken;
      }
    },
  };
}

/**
 * The film cells a rectangle of the plane covers, and the area of each that it covers: a coupon need not sit
 * on cell boundaries. `x` and `y` are `[from, to]` in metres along and across the plane.
 */
export function couponFootprint(grid,rectangle){
  only(grid,['nx','ny','dx','dy'],'grid');
  only(rectangle,['x','y'],'rectangle');
  const {nx,ny,dx,dy}=grid;
  if(!int(nx,1,65536)||!int(ny,1,65536)||!finite(dx,1e-9,1e6)||!finite(dy,1e-9,1e6))fail('invalid grid');
  const span=(range,size)=>Array.isArray(range)&&range.length===2&&finite(range[0],0,size)&&finite(range[1],0,size)&&range[1]>range[0];
  if(!span(rectangle.x,nx*dx)||!span(rectangle.y,ny*dy))fail('the rectangle must lie on the plane and have an area');
  const cells=[], areas=[];
  for(let j=0;j<ny;j++){
    const across=Math.min(rectangle.y[1],(j+1)*dy)-Math.max(rectangle.y[0],j*dy);
    // An edge that falls on a cell boundary may overlap the next cell by a rounding: that is not coverage.
    if(!(across>1e-9*dy))continue;
    for(let i=0;i<nx;i++){
      const along=Math.min(rectangle.x[1],(i+1)*dx)-Math.max(rectangle.x[0],i*dx);
      if(!(along>1e-9*dx))continue;
      cells.push(i+nx*j);areas.push(along*across);
    }
  }
  return {cells,areas};
}
