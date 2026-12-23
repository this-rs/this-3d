// Sides so simple that what a network makes of them is known in closed form:
// masses that nothing but the network pushes, with or without a spring of
// their own. Shared by the tests of the network. Not part of the published API.

/**
 * One mass, in one dimension or more. What it is given over a step pushes it evenly all along: with an exchange taken
 * half before and half after the step, that is the average acceleration of Newmark. `own` ties it to its start by a
 * spring of its own, which it follows as Verlet does; `heat` gives it a warmth, and it then exchanges energy as well.
 */
export function pointSide({id,mass,position=[0],velocity,period,own=0,heat=false,last=false,calls}){
  const n=position.length, first={position:[...position],velocity:[...velocity??position.map(()=>0)],given:Array(n).fill(0),...(heat?{warmth:0}:{})};
  const kinetic=state=>state.velocity.reduce((sum,v)=>sum+.5*mass*v*v,0), home=[...position];
  const go=(state,received,seconds)=>{
    const position=state.position.map((x,k)=>x+seconds*(state.velocity[k]+(received[k]-own*(x-home[k])*seconds)/(2*mass)));
    const pull=position.map((x,k)=>-own*(x+state.position[k]-2*home[k])/2*seconds);
    return {position,velocity:state.velocity.map((v,k)=>v+(received[k]+pull[k])/mass),given:state.given.map((v,k)=>v+pull[k])};
  };
  const view=state=>({mass,position:state.position,velocity:state.velocity});
  return {
    id,observes:'point',period,exchanges:{momentum:1,...(heat?{energy:1}:{})},resolution:{period},identity:'point/'+mass+'/'+own,...(last?{last}:{}),
    initial:()=>first,view,
    amount:state=>({momentum:state.velocity.map(v=>mass*v),...(heat?{energy:kinetic(state)+state.warmth}:{})}),
    supplied:state=>({momentum:state.given,...(heat?{energy:0}:{})}),
    advance(state,received,given){
      calls?.push(id);
      if(given?.refuse)throw new Error(id+' refuses');
      const next=go(state,received.momentum,period);
      if(heat)next.warmth=state.warmth+received.energy[0]-(kinetic(next)-kinetic(state));
      return next;
    },
    foresee:(state,received,since)=>view(go(state,received.momentum,since)),
    encode:state=>structuredClone(state),
    decode(saved){if(!Array.isArray(saved?.position)||saved.position.length!==n)throw new RangeError('no point');return structuredClone(saved);},
  };
}
/** A spring and a damper between two points. */
export const strut=({stiffness=0,damping=0})=>({id:'strut/'+stiffness+'/'+damping,reads:'point',exchange(a,b,dt,intoA,intoB){
  a.position.forEach((x,k)=>{const push=(stiffness*(b.position[k]-x)+damping*(b.velocity[k]-a.velocity[k]))*dt;intoA[k]+=push;intoB[k]-=push;});
}});
/** The same between a node of a lattice (`latticeSide`), first, and a point. */
export const tether=({node,stiffness=0,damping=0})=>({id:'tether/'+node+'/'+stiffness+'/'+damping,reads:['lattice','point'],exchange(net,point,dt,intoNet,intoPoint){
  point.position.forEach((x,k)=>{const push=(stiffness*(x-net.position[3*node+k])+damping*(point.velocity[k]-net.ahead[3*node+k]))*dt;intoNet[3*node+k]+=push;intoPoint[k]-=push;});
}});
