// Two couples of a spring lattice and a shallow-water reach, joined by a coupling port. Shared by the tests,
// the equal-error study, the cost bench and the installed-consumer fixture.
import {createCouplingPort} from '../src/coupling-port.js';
import {nodeCellDrag,shallowWaterSide,springLatticeSide} from '../src/coupling-sides.js';
import {ropeLattice} from '../src/spring-lattice.js';

export const MOMENTUM={name:'streamwise momentum',unit:'kg·m/s'};

/**
 * A net that spans a wrapping reach, one node per cell, at rest in a uniform stream. Every node and every cell
 * see the same thing, so the reach stays uniform and the couple is one node against one cell: the relative
 * speed decays as exp(-c (1/m + 1/M) t), and the pair ends at the speed that shares its momentum.
 */
export function rigidNet({dt,scheme='explicit',netStride=1,waterStride=1,coefficient=200,law:given,options}={}){
  const cells=16, cellWidth=.25, depth=.5, stream=1, nodeMass=20, density=1000;
  const lattice=ropeLattice({dt:dt*netStride,segments:cells-1,from:[cellWidth/2,0,0],spacing:cellWidth,mass:nodeMass,stiffness:4000});
  const net=springLatticeSide(lattice,{id:'net'});
  const water=shallowWaterSide({cellWidth,depth:Array(cells).fill(depth),discharge:Array(cells).fill(depth*stream)},{period:dt*waterStride,density});
  const law=given??nodeCellDrag({coefficient,scheme});
  const port=createCouplingPort({dt,quantity:MOMENTUM,sides:[net,water],law},options);
  const cellMass=density*cellWidth*depth, reduced=nodeMass*cellMass/(nodeMass+cellMass), rate=coefficient/reduced;
  return {port,net,water,law,lattice,cells,cellWidth,depth,stream,nodeMass,cellMass,reduced,rate,
    /** Relative speed, node speed and the energy the drag has taken from the pair, per node, at time t. */
    oracle(t){
      const relative=stream*Math.exp(-rate*t), common=cellMass*stream/(nodeMass+cellMass);
      return {relative,node:common-relative*cellMass/(nodeMass+cellMass),cell:common+relative*nodeMass/(nodeMass+cellMass),
        dissipated:.5*reduced*stream*stream*-Math.expm1(-2*rate*t)};
    }};
}

/**
 * A rope of eight nodes anchored upstream in a wide stream. At rest, link j from the anchor carries the drag of
 * the nodes beyond it, so the anchor link is the most loaded and breaks first, at the stream speed
 * `threshold = k rest strain / (n c)`. The rope starts in the shape a stream of `shape × threshold` holds.
 */
export function anchoredRope({dt=1/240,factor,shape=.9,scheme='relaxed',waterStride=1,options}={}){
  const cells=64, cellWidth=.5, depth=2, nodes=8, rest=.5, nodeMass=2, stiffness=2000, coefficient=20, breakStrain=.05, anchor=4.25;
  const threshold=stiffness*rest*breakStrain/(nodes*coefficient), stream=factor*threshold;
  const lattice=ropeLattice({dt,segments:nodes,from:[anchor,0,0],spacing:rest,mass:nodeMass,stiffness,damping:20,breakStrain,pinned:[0]});
  let x=anchor;
  lattice.nodes.forEach((node,j)=>{if(j>0){x+=rest+(nodes-j+1)*coefficient*shape*threshold/stiffness;node.position=[x,0,0];}});
  lattice.links.forEach(link=>{link.rest=rest;});
  const net=springLatticeSide(lattice,{id:'rope'});
  const water=shallowWaterSide({cellWidth,depth:Array(cells).fill(depth),discharge:Array(cells).fill(depth*stream)},{period:dt*waterStride});
  const law=nodeCellDrag({coefficient,scheme});
  const port=createCouplingPort({dt,quantity:MOMENTUM,sides:[net,water],law},options);
  return {port,net,water,law,lattice,cells,cellWidth,depth,nodes,rest,nodeMass,stiffness,coefficient,breakStrain,threshold,stream};
}

/** Momentum of the couple, water volume and the lattice's pieces, from a port's report. */
export function coupleFigures(port){
  const [net,water]=port.report().sides;
  return {momentum:net.measure.momentum.linear[0]+water.measure.momentum,netMomentum:net.measure.momentum.linear[0],waterMomentum:water.measure.momentum,
    volume:water.measure.volume,pinImpulse:net.measure.ledger.impulse[0],pieces:net.measure.pieces,intact:net.measure.intact,
    netEnergy:net.measure.energy.kinetic+net.measure.energy.elastic,waterEnergy:water.measure.kinetic+water.measure.potential,
    external:net.measure.ledger.external,residual:[net.worstResidual,water.worstResidual]};
}
