// Adapters that put two solvers of this package behind a coupling port, and
// the drag law that joins them: a spring lattice and a shallow-water reach
// exchange streamwise momentum, node by node and cell by cell.
import {createShallowWater1D} from './shallow-water.js';
import {createSpringLattice} from './spring-lattice.js';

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
