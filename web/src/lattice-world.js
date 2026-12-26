// Ropes and sheets in a World: they lie on what is there, hang from it, wrap
// it and pull it about. A lattice steps several times while the World steps
// once; between the two pass momentum and angular momentum, through a
// coupling network, and what one gives the other gets.
import {createCouplingNetwork} from './coupling-network.js';
import {createSpringLattice,stableStep} from './spring-lattice.js';
import {placedShape,shapeDistance} from './convex-distance.js';
import {indexMesh} from './mesh-index.js';
import {MOTION_STEP} from './motion.js';
import {digest} from './digest.js';
import {cosine,sine} from './portable-math.js';
import {basinSide,waterOnLattice} from './water-sides.js';

const fail=message=>{throw new RangeError('lattice world: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
const vec3=v=>Array.isArray(v)&&v.length===3&&v.every(x=>finite(x,-1e6,1e6));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]], plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]], size=v=>Math.sqrt(dot(v,v));
const apply=(m,v)=>[dot(m[0],v),dot(m[1],v),dot(m[2],v)];
const turned=([x,y,z,w],[a,b,c])=>{const p=2*(y*c-z*b), q=2*(z*a-x*c), r=2*(x*b-y*a);return [a+w*p+y*r-z*q,b+w*q+z*p-x*r,c+w*r+x*q-y*p];};
const back=([x,y,z,w],v)=>turned([-x,-y,-z,w],v);
// A quaternion after `t` seconds at this spin.
const spun=(q,spin,t)=>{
  const rate=size(spin);
  if(rate===0)return q;
  const half=rate*t/2, s=sine(half)/rate, [a,b,c,d]=[spin[0]*s,spin[1]*s,spin[2]*s,cosine(half)], [x,y,z,w]=q;
  return [d*x+a*w+b*z-c*y,d*y-a*z+b*w+c*x,d*z+a*y-b*x+c*w,d*w-a*x-b*y-c*z];
};
const STILL=Object.freeze([0,0,0]), conjugate=([x,y,z,w])=>[-x,-y,-z,w], product=([ax,ay,az,aw],[bx,by,bz,bw])=>[aw*bx+ax*bw+ay*bz-az*by,aw*by-ax*bz+ay*bw+az*bx,aw*bz+ax*by-ay*bx+az*bw,aw*bw-ax*bx-ay*by-az*bz];
export const LATTICE_QUANTITIES=Object.freeze([Object.freeze({name:'momentum',unit:'kg·m/s',components:3}),Object.freeze({name:'angular momentum',unit:'kg·m²/s',components:3})]);

/**
 * A lattice as one side of a network, in three directions: it takes momentum node by node, in the middle of its tick,
 * and shows where its nodes are and how fast they are about to set out. `pace` is how many of its ticks a window has: a
 * pin named in `given.pins` gets there at a steady speed by the end of it. `given` may also hold `wind`, `forces`;
 * `retire`, for the first tick of the window; `attach`, what is tied to what in this window; and `frame`, where the zero
 * of places now stands: the lattice is told from there first. With `turns: false` it exchanges momentum alone.
 */
export function latticeSide(spec,options={}){
  only(options,['id','pace','turns'],'lattice side options');
  const {id='lattice',pace=1,turns=true}=options;
  if(typeof id!=='string'||!int(pace,1,64)||typeof turns!=='boolean')fail('invalid lattice side options');
  const working=createSpringLattice(spec), scratch=createSpringLattice(spec), n=spec.nodes.length, period=spec.dt, first={frame:[0,0,0],...working.checkpoint()};
  const mass=Float64Array.from(spec.nodes,node=>node.mass), pinned=Uint8Array.from(spec.nodes,node=>node.pinned===true?1:0);
  const long=({a,b,rest})=>rest??size(minus(spec.nodes[a].position,spec.nodes[b].position)), inside=spec.links.reduce((sum,link)=>sum+.01*link.stiffness*long(link)*period,0);
  const put=(lattice,{frame,...saved},how)=>{lattice.restore(saved,how);return lattice;};
  let latest=first, shown=null;
  const hold=state=>{if(state!==latest){put(working,state);latest=state;}return working;};
  // The same state told from another zero, made once.
  const told=new WeakMap();
  const from=(state,frame)=>{
    if(!frame||frame.every((v,k)=>v===state.frame[k]))return state;
    const was=told.get(state);
    if(was?.frame.every((v,k)=>v===frame[k]))return was;
    put(scratch,state).rebase(minus(frame,state.frame));
    const next={frame:[...frame],...scratch.checkpoint()};
    told.set(state,next);
    return next;
  };
  // What a tick of the window is given, and the state it starts from.
  const start=(state,given={})=>{
    only(given,['pins','wind','forces','retire','attach','frame'],'what is given to '+id);
    const {pins,retire,attach,frame,...rest}=given, at=from(state,frame), left=pace-at.tick%pace;
    return {at,leaving:retire&&left===pace?retire:[],input:{...rest,...(pins?{pins:pins.map(({node,position})=>({node,position:position.map((v,k)=>at.positions[3*node+k]+(v-at.positions[3*node+k])/left)}))}:{})}};
  };
  return {
    id,observes:'lattice',period,exchanges:{momentum:n,...(turns?{'angular momentum':1}:{})},resolution:{period,nodes:n,links:spec.links.length},identity:working.signature+':'+pace,
    initial:()=>first,
    view(state,given){
      if(shown?.state===state&&shown.given===given)return shown.view;
      const {at,leaving,input}=start(state,given), gone=new Uint8Array(n);
      for(const node of [...at.gone??[],...leaving])gone[node]=1;
      shown={state,given,view:{tick:at.tick,nodes:n,mass,pinned,gone,attach:given?.attach,position:at.positions,velocity:at.velocities,ahead:hold(at).ahead(input)}};
      return shown.view;
    },
    // What it has been given in this tick already changes how it is about to set out.
    foresee(state,{momentum},_,given){
      const view=this.view(state,given), ahead=Float64Array.from(view.ahead);
      for(let i=0;i<n;i++)if(!pinned[i])for(let k=0;k<3;k++)ahead[3*i+k]+=momentum[3*i+k]/mass[i];
      return {...view,ahead};
    },
    // The momentum of its free nodes; what they took from pins, weight, wind and `forces`, less what left with those who left.
    amount(state){const sum=[0,0,0], left=new Set(state.gone??[]);for(let i=0;i<n;i++)if(!pinned[i]&&!left.has(i))for(let k=0;k<3;k++)sum[k]+=mass[i]*state.velocities[3*i+k];return {momentum:sum};},
    supplied:({ledger})=>({momentum:minus(plus(ledger.impulse,ledger.forced),ledger.taken)}),
    // What its nodes have, signs aside, and what its links pass each other in a tick when they are a hundredth too long.
    scale(state){let sum=inside;for(let i=0;i<n;i++)if(!pinned[i])for(let k=0;k<3;k++)sum+=mass[i]*Math.abs(state.velocities[3*i+k]);return {momentum:[sum,sum,sum]};},
    advance(state,received,given){
      const impulses=[], {momentum}=received, {at,leaving,input}=start(state,given);
      for(let i=0;i<n;i++)if(momentum[3*i]!==0||momentum[3*i+1]!==0||momentum[3*i+2]!==0)impulses.push({node:i,impulse:[momentum[3*i],momentum[3*i+1],momentum[3*i+2]]});
      hold(at).step({...input,...(leaving.length?{retire:leaving}:{}),impulses});
      return latest={frame:at.frame,...working.checkpoint()};
    },
    encode:state=>structuredClone(state),
    decode(saved,checkpointMigration){
      if(!plain(saved)||!vec3(saved.frame))fail('invalid checkpoint');
      return {frame:[...saved.frame],...put(scratch,saved,{checkpointMigration}).checkpoint()};
    },
    /** Momentum, energy, account and pieces of a state, by a lattice of its own. */
    measure(state){put(scratch,state);return {momentum:scratch.momentum(),energy:scratch.energy(),account:scratch.account(),ledger:scratch.state().ledger,pieces:scratch.components().reduce((most,piece)=>Math.max(most,piece+1),0)};},
    /** A state told from another zero of places; the same one if it is there already. */
    from,
    /** The lattice at a state, to be read: not to be stepped. */
    at:state=>put(scratch,state),
  };
}

// Bodies that a lattice can push in one step of the World.
const MAX_PUSHED=256, REST=MAX_PUSHED;
// The World goes from one step to the next in four small ones, and what draws a body for the whole step makes it faster
// at the start of each: it goes 5/8 of the way that its new speed would take it, not a half; and stands, on average, at
// 3/8 of the way of its old speed and 5/32 of that of what it gained.
const FAR=5/8, OLD=3/8, NEW=5/32;
// Of two accelerations in a row, what lasts: the lesser, if both go the same way. A blow is over in one step.
const lasting=(a,b)=>dot(a,b)>0?dot(a,a)<dot(b,b)?a:b:STILL;
/**
 * A World as the last side of a network: it cannot be undone, and steps when all the others have agreed. Whoever meets a
 * dynamic body asks for it by name and pushes it. Between two steps of the World, in `pace` ticks of the others, a body
 * is read where it has got to: pushed as it has been, and drawn by what else has drawn it for two steps, its weight, a
 * ground, another rope; by its weight alone if nobody looked at it before. What cannot be moved takes what it is given on
 * a channel of its own. `given` holds the `commands` of the actors and the `options` of the step.
 *
 * With `turns: false` it exchanges momentum alone, and every push is at a centre of mass. `gives` names other quantities
 * that its bodies give off or take in, and that it keeps no account of. With `foretold`, what the host pushes a body with in a
 * step is known from the start of it, and is not guessed from what became of the body in the step before.
 */
export function worldSide(world,options={}){
  only(options,['id','pace','turns','gives','foretold'],'world side options');
  const {id='world',pace=1,turns=true,gives=[],foretold=false}=options, period=MOTION_STEP, fine=period/pace;
  if(typeof id!=='string'||!int(pace,1,64)||typeof turns!=='boolean'||typeof foretold!=='boolean'||!Array.isArray(gives)||!gives.every(name=>typeof name==='string'))fail('invalid world side options');
  // So many times as far as at its new speed does a push take a body in the tick in which it comes, that it may be at the
  // end where the World will have it.
  const reach=pace*(FAR-.5)+.5;
  // What all the ticks of a window read, read once: the bodies that were asked for, in that order, and what is around.
  let seen=null;
  const at=state=>{
    if(state.tick!==world.tick)fail('the world was stepped by someone else: it is at '+world.tick+', the network at '+state.tick);
    if(seen?.state!==state)seen={state,since:0,index:new Map(),bodies:[],shown:[],near:new Map(),areas:new Map(),known:new Map(state.moving.map(row=>[row.id,row]))};
    return seen;
  };
  const NOTHING=[0,0,0], given6=({momentum,'angular momentum':angular=momentum},k)=>[momentum[3*k],momentum[3*k+1],momentum[3*k+2],angular[3*k],angular[3*k+1],angular[3*k+2]];
  // One tick of the others: what a body was given in it, as a push and as a turn about the origin.
  function go(body,push,angular){
    const twist=turns?minus(angular,cross(body.now.center,push)):NOTHING, {center,velocity,spin,rotation}=body.now;
    const gain=push.map((p,c)=>p/body.mass+body.drift[c]*fine), whirl=apply(body.inverse,twist).map((v,c)=>v+body.twist[c]*fine);
    body.now={center:center.map((v,c)=>v+fine*(velocity[c]+reach*gain[c])),velocity:plus(velocity,gain),spin:plus(spin,whirl),rotation:spun(rotation,spin.map((v,c)=>v+reach*whirl[c]),fine)};
  }
  // What the host pushes a body with in this step, as accelerations.
  const pushedBy=(given,body,mass,inverse)=>{
    const row=foretold?given?.options?.wrenches?.find(row=>row?.body===body):undefined;
    return row?[(row.force??STILL).map(v=>v/mass),apply(inverse,row.torque??STILL)]:null;
  };
  function find(now,body,given){
    if(!now.index.has(body)){
      const state=world.rigidBodyKinematics(body);
      if(!state)now.index.set(body,-1);
      else{
        if(now.bodies.length===MAX_PUSHED)fail('at most '+MAX_PUSHED+' bodies can be pushed in one step');
        const pose=world.pose(body), row=now.known.get(body), velocity=state.linearVelocity, spin=state.angularVelocity;
        const pull=row?velocity.map((v,k)=>(v-row.velocity[k])/period):world.gravity, whirl=row?spin.map((v,k)=>(v-row.spin[k])/period):STILL;
        const found={id:body,mass:state.mass,center:state.centerOfMass,velocity,spin,inverse:state.worldInverseInertia,position:pose.position,rotation:pose.rotation,
          pull,whirl,drift:row?lasting(pull,row.pull):world.gravity,twist:row?lasting(whirl,row.whirl):STILL,had:[0,0,0,0,0,0]};
        const by=pushedBy(given,body,found.mass,found.inverse);
        if(by){found.drift=plus(found.drift,by[0]);found.twist=plus(found.twist,by[1]);}
        found.now={center:found.center,velocity,spin,rotation:found.rotation};
        for(let i=0;i<now.since;i++)go(found,NOTHING,NOTHING);
        now.index.set(body,now.bodies.length);
        now.bodies.push(found);
      }
    }
    return now.index.get(body);
  }
  const around=(now,center,halfExtents,targets,excludeBodyIds)=>{
    const key=JSON.stringify([center,halfExtents,targets,excludeBodyIds]);
    if(!now.near.has(key))now.near.set(key,world.around({center,halfExtents,within:period,targets,...(excludeBodyIds?.length?{excludeBodyIds}:{})}).solids);
    return now.near.get(key);
  };
  const view=(now,given,bank)=>({since:now.since*fine,left:period-now.since*fine,find:body=>find(now,body,given),
    // Where anybody was when the World last stepped, and whom the host pushes himself in this step.
    place:who=>world.pose(who),pushed:body=>given?.options?.wrenches?.some(row=>row?.body===body)===true,around:(...place)=>around(now,...place),areas:now.areas,home:k=>now.bodies[k],
    // As it is about to set out, and as light as the way it goes under a push makes it.
    body:k=>now.shown[k]??=(()=>{
      const body=now.bodies[k], {center,rotation}=body.now;
      let {velocity,spin}=body.now;
      // And what it has been given in this very tick.
      const more=bank&&given6(bank,k).map((v,c)=>v-body.had[c]);
      if(more?.some(v=>v!==0)){
        const push=more.slice(0,3), twist=turns?minus(more.slice(3),cross(center,push)):NOTHING, whirl=apply(body.inverse,twist);
        velocity=velocity.map((v,c)=>v+reach*push[c]/body.mass);spin=spin.map((v,c)=>v+reach*whirl[c]);
      }
      return {id:body.id,mass:body.mass/reach,inverse:body.inverse.map(row=>row.map(v=>v*reach)),center,rotation,velocity:velocity.map((v,c)=>v+reach*body.drift[c]*fine),spin:spin.map((v,c)=>v+reach*body.twist[c]*fine),
        // Its origin stands where it did about its centre of mass.
        position:now.since===0?body.position:plus(center,turned(rotation,back(body.rotation,minus(body.position,body.center))))};
    })()});
  return {
    id,observes:'bodies',period,last:true,exchanges:{momentum:MAX_PUSHED+1,...(turns?{'angular momentum':MAX_PUSHED+1}:{}),...Object.fromEntries(gives.map(name=>[name,1]))},resolution:{period},identity:'world:'+pace+(foretold?':foretold':''),
    initial:()=>({tick:world.tick,moving:[]}),
    // A window that is tried again starts again.
    view(state,given){if(seen?.since>0)seen=null;return view(at(state),given);},
    foresee(state,bank,since,given){
      const now=at(state), tick=Math.round(since/fine);
      if(tick!==now.since){
        if(tick!==now.since+1)fail('the ticks of a step are asked for in turn');
        now.bodies.forEach((body,k)=>{const {had}=body, all=given6(bank,k), more=all.map((v,c)=>v-had[c]);go(body,more.slice(0,3),more.slice(3));body.had=all;});
        now.since++;
      }
      now.shown=[];
      return view(now,given,bank);
    },
    advance(state,{momentum,'angular momentum':angular=momentum},given={}){
      only(given,['commands','options'],'what is given to '+id);
      const {commands=[],options={}}=given, wrenches=new Map((options.wrenches??[]).map(row=>[row.body,{...row}])), atTick=world.tick;
      const moving=at(state).bodies.map((body,k)=>{
        const push=[momentum[3*k],momentum[3*k+1],momentum[3*k+2]], turn=[angular[3*k],angular[3*k+1],angular[3*k+2]], {mass,center,velocity,spin,drift}=body;
        // About where it will stand on average while it is pushed: so what it is given about the origin is what it gets.
        const twist=turns?minus(turn,cross(center.map((v,c)=>v+period*(OLD*velocity[c]+NEW*(push[c]/mass+drift[c]*period))),push)):NOTHING;
        if([...push,...twist].some(v=>v!==0)){
          const was=wrenches.get(body.id), add=(a,b=STILL)=>a.map((v,c)=>v/period+b[c]);
          wrenches.set(body.id,{...was,body:body.id,atTick,force:add(push,was?.force),torque:add(twist,was?.torque)});
        }
        const by=pushedBy(given,body.id,mass,body.inverse)??[STILL,STILL];
        return {id:body.id,velocity:velocity.map((v,c)=>v+push[c]/mass+by[0][c]*period),spin:plus(spin,apply(body.inverse,twist)).map((v,c)=>v+by[1][c]*period),pull:body.pull,whirl:body.whirl};
      });
      const receipt=world.step(commands,{...options,...(wrenches.size?{wrenches:[...wrenches.values()]}:{})});
      return {tick:receipt.tick,moving,receipt};
    },
    told:state=>state.receipt,
    encode:({tick,moving})=>structuredClone({tick,moving}),
    decode(saved){
      only(saved,['tick','moving'],'checkpoint of '+id);
      if(saved.tick!==world.tick)fail('the world is at '+world.tick+', the checkpoint at '+saved.tick+': bring it back first');
      if(!Array.isArray(saved.moving)||saved.moving.length>MAX_PUSHED||!saved.moving.every(row=>plain(row)&&Object.keys(row).length===5&&typeof row.id==='string'&&['velocity','spin','pull','whirl'].every(name=>vec3(row[name]))))fail('invalid checkpoint');
      return structuredClone(saved);
    },
  };
}

// --- How far a point is from a solid, and which way is out, in the frame of the solid.
const facing=(from,to,far)=>[(to[0]-from[0])/far,(to[1]-from[1])/far,(to[2]-from[2])/far];
const NEAREST={
  sphere:({radius})=>p=>{const far=size(p);return far===0?{far:-radius,out:[0,1,0]}:{far:far-radius,out:[p[0]/far,p[1]/far,p[2]/far]};},
  capsule:({radius,halfHeight})=>p=>{
    const on=[0,Math.max(-halfHeight,Math.min(halfHeight,p[1])),0], far=size(minus(p,on));
    return far===0?{far:-radius,out:[1,0,0]}:{far:far-radius,out:facing(on,p,far)};
  },
  box:({halfExtents:h})=>p=>{
    const on=p.map((v,k)=>Math.max(-h[k],Math.min(h[k],v))), far=size(minus(p,on));
    if(far>0)return {far,out:facing(on,p,far)};
    let best=0;for(let k=1;k<3;k++)if(h[k]-Math.abs(p[k])<h[best]-Math.abs(p[best]))best=k;
    const out=[0,0,0];out[best]=p[best]<0?-1:1;return {far:Math.abs(p[best])-h[best],out};
  },
  cylinder:({radius,halfHeight})=>p=>{
    const side=Math.sqrt(p[0]*p[0]+p[2]*p[2]), u=side>0?[p[0]/side,0,p[2]/side]:[1,0,0], along=side-radius, up=Math.abs(p[1])-halfHeight, s=p[1]<0?-1:1;
    if(along<=0||up<=0)return along>up?{far:along,out:u}:{far:up,out:[0,s,0]};
    const far=Math.sqrt(along*along+up*up);return {far,out:[u[0]*along/far,s*up/far,u[2]*along/far]};
  },
  convexHull:shape=>{
    const placed=placedShape(shape,[0,0,0]), planes=planesOf(shape.points);
    return p=>{
      let far=-Infinity, out=null;
      for(const {n,d} of planes){const above=dot(n,p)-d;if(above>far){far=above;out=n;}}
      if(far<=0)return {far,out};
      const met=shapeDistance(placedShape({kind:'sphere',radius:0},p),placed);
      return met?{far:met.distance,out:facing(met.points[1],p,met.distance)}:{far,out};
    };
  },
};
// The planes that bound a hull: those through three of its points that have all the others on one side.
const hulls=new WeakMap();
function planesOf(points){
  if(hulls.has(points))return hulls.get(points);
  const planes=[], wide=Math.max(...points.map(size));
  for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++)for(let k=j+1;k<points.length;k++){
    const raw=cross(minus(points[j],points[i]),minus(points[k],points[i])), long=size(raw);
    if(long<1e-12*wide*wide)continue;
    let n=raw.map(v=>v/long), d=dot(n,points[i]), most=0, least=0;
    for(const p of points){const above=dot(n,p)-d;most=Math.max(most,above);least=Math.min(least,above);}
    if(most>1e-7*wide&&least<-1e-7*wide)continue;
    if(most>1e-7*wide){n=n.map(v=>-v);d=-d;}
    if(!planes.some(({n:m,d:e})=>dot(n,m)>1-1e-12&&Math.abs(d-e)<1e-7*wide))planes.push({n,d});
  }
  hulls.set(points,planes);
  return planes;
}
// The nearest point of a triangle to a point (Ericson, Real-Time Collision Detection, 5.1.5).
function onTriangle(p,a,b,c){
  const ab=minus(b,a), ac=minus(c,a), ap=minus(p,a), d1=dot(ab,ap), d2=dot(ac,ap);
  if(d1<=0&&d2<=0)return a;
  const bp=minus(p,b), d3=dot(ab,bp), d4=dot(ac,bp);
  if(d3>=0&&d4<=d3)return b;
  const vc=d1*d4-d3*d2;
  if(vc<=0&&d1>=0&&d3<=0){const v=d1/(d1-d3);return [a[0]+v*ab[0],a[1]+v*ab[1],a[2]+v*ab[2]];}
  const cp=minus(p,c), d5=dot(ab,cp), d6=dot(ac,cp);
  if(d6>=0&&d5<=d6)return c;
  const vb=d5*d2-d1*d6;
  if(vb<=0&&d2>=0&&d6<=0){const w=d2/(d2-d6);return [a[0]+w*ac[0],a[1]+w*ac[1],a[2]+w*ac[2]];}
  const va=d3*d6-d5*d4;
  if(va<=0&&d4-d3>=0&&d5-d6>=0){const w=(d4-d3)/((d4-d3)+(d5-d6));return [b[0]+w*(c[0]-b[0]),b[1]+w*(c[1]-b[1]),b[2]+w*(c[2]-b[2])];}
  const denom=1/(va+vb+vc), v=vb*denom, w=vc*denom;
  return [a[0]+ab[0]*v+ac[0]*w,a[1]+ab[1]*v+ac[1]*w,a[2]+ab[2]*v+ac[2]*w];
}

// Passes over the contacts of a tick, and the share of an overlap taken back in one.
const PASSES=12, PUSH=.2;
// What a solid is to a bead: how far it reaches, and where its nearest point is. Made once for as long as it is read.
const kept=new WeakMap();
function solidOf(told){
  if(!kept.has(told)){
    if(told.triangles){
      const corners=told.triangles, low=[Infinity,Infinity,Infinity], high=[-Infinity,-Infinity,-Infinity];
      for(let i=0;i<corners.length;i++){const k=i%3;if(corners[i]<low[k])low[k]=corners[i];if(corners[i]>high[k])high[k]=corners[i];}
      kept.set(told,{low,high,sheet:indexMesh(corners,Uint32Array.from({length:corners.length/3},(_,i)=>i))});
    }else{
      const {shape}=told, reach=shape.kind==='sphere'?shape.radius:shape.kind==='capsule'?shape.radius+shape.halfHeight:shape.kind==='cylinder'?Math.sqrt(shape.radius*shape.radius+shape.halfHeight*shape.halfHeight):shape.kind==='box'?size(shape.halfExtents):Math.max(...shape.points.map(size));
      kept.set(told,{reach,nearest:NEAREST[shape.kind](shape)});
    }
  }
  return kept.get(told);
}
/**
 * What a lattice and the solids of a World do to each other in one tick of the lattice. Every node is a bead of
 * `radius`: what would meet a solid within the tick is kept from it, without a bounce, and rubs; what is attached to a
 * point of a body stays with it. The pushes are found together, node by node in turn, with the weight and the inertia
 * of the body behind each point; and given to the node and to the body at the same place, so that neither momentum nor
 * angular momentum is made.
 */
export function bodiesOnLattice(options={}){
  only(options,['radius','friction','attach','targets','excludeBodyIds'],'contact options');
  const {radius=null,friction=0,attach=[],targets=['bodies','actors','terrain'],excludeBodyIds=[]}=options;
  if((radius!==null&&!finite(radius,1e-6,10))||!finite(friction,0,100)||!Array.isArray(attach)||!Array.isArray(targets)||!Array.isArray(excludeBodyIds))fail('invalid contact options');
  const heldBy=rows=>{
    const held=new Map();
    if(!Array.isArray(rows)||rows.length>4096)fail('invalid attachments');
    for(const row of rows){
      only(row,['node','body','point'],'attachment');
      if(!int(row.node,0,4095)||held.has(row.node)||typeof row.body!=='string'||!vec3(row.point))fail('an attachment names a node once, a body and a point of it');
      held.set(row.node,row.body);
    }
    return held;
  };
  const always=heldBy(attach);
  let asked=null, now=null;
  // The beads that could meet something within the tick: which, what, where and which way is out.
  function contacts(net,world,dt,held,visit){
    const {nodes:n,pinned,gone,position:x,ahead:v}=net, low=[Infinity,Infinity,Infinity], high=[-Infinity,-Infinity,-Infinity];
    let fastest=0;
    for(let i=0;i<n;i++){
      if(pinned[i]||gone[i])continue;
      for(let k=0;k<3;k++){const at=x[3*i+k];if(at<low[k])low[k]=at;if(at>high[k])high[k]=at;}
      fastest=Math.max(fastest,v[3*i]*v[3*i]+v[3*i+1]*v[3*i+1]+v[3*i+2]*v[3*i+2]);
    }
    if(!(low[0]<=high[0]))return;
    // Asked for once for the whole step of the World, wide enough for what is coming; again if it was not.
    const wide=world.areas;
    const spare=radius+(Math.sqrt(fastest)+2)*world.left*1.5+.05, key=targets.join()+':'+excludeBodyIds.join();
    let area=wide.get(key);
    const inside=area&&area.since<=world.since&&low.every((at,k)=>at-radius-Math.sqrt(fastest)*dt>=area.low[k])&&high.every((at,k)=>at+radius+Math.sqrt(fastest)*dt<=area.high[k]);
    if(!inside){
      area={since:world.since,low:low.map(at=>at-spare),high:high.map(at=>at+spare)};
      area.solids=world.around(area.low.map((at,k)=>(at+area.high[k])/2),area.low.map((at,k)=>(area.high[k]-at)/2),targets,excludeBodyIds);
      wide.set(key,area);
    }
    for(const told of area.solids){
      const solid=solidOf(told);
      if(solid.sheet){sheetContacts(solid,net,dt,visit);continue;}
      const index=told.kind==='body'&&told.velocity?world.find(told.id):-1, since=world.since;
      let place=told.position, turn=told.rotation, velocity=told.velocity??STILL, spin=told.spin??STILL, center=told.center??told.position;
      if(index>=0){
        const now=world.body(index);
        velocity=now.velocity;spin=now.spin;
        if(since>0){
          // A part of a body goes where the body takes it.
          const was=world.home(index), local=back(was.rotation,minus(told.position,was.position)), own=product(conjugate(was.rotation),told.rotation);
          place=plus(now.position,turned(now.rotation,local));turn=product(now.rotation,own);
        }
        center=now.center;
      }else if(told.velocity&&since>0){center=plus(center,velocity.map(s=>s*since));const by=spun([0,0,0,1],spin,since);place=plus(center,turned(by,minus(told.position,told.center)));turn=product(by,told.rotation);}
      const bound=solid.reach+radius;
      for(let i=0;i<n;i++){
        if(pinned[i]||gone[i])continue;
        const dx=x[3*i]-place[0], dy=x[3*i+1]-place[1], dz=x[3*i+2]-place[2], far2=dx*dx+dy*dy+dz*dz;
        const rx=x[3*i]-center[0], ry=x[3*i+1]-center[1], rz=x[3*i+2]-center[2];
        const wx=v[3*i]-velocity[0]-(spin[1]*rz-spin[2]*ry), wy=v[3*i+1]-velocity[1]-(spin[2]*rx-spin[0]*rz), wz=v[3*i+2]-velocity[2]-(spin[0]*ry-spin[1]*rx), travel=Math.sqrt(wx*wx+wy*wy+wz*wz)*dt;
        if(far2>(bound+travel)*(bound+travel)||held.get(i)===told.id&&told.kind==='body')continue;
        const {far,out}=solid.nearest(back(turn,[dx,dy,dz])), gap=far-radius;
        if(gap>travel)continue;
        visit(i,index,gap,turned(turn,out),index>=0?null:[velocity[0]+spin[1]*rz-spin[2]*ry,velocity[1]+spin[2]*rx-spin[0]*rz,velocity[2]+spin[0]*ry-spin[1]*rx]);
      }
    }
  }
  // A surface holds from the side it faces. Of its triangles near a bead, each that faces it another way holds it; from
  // behind, only the nearest gives it back.
  function sheetContacts({sheet,low,high},{nodes:n,pinned,gone,position:x,ahead:v},dt,visit){
    for(let i=0;i<n;i++){
      if(pinned[i]||gone[i])continue;
      const px=x[3*i], py=x[3*i+1], pz=x[3*i+2], travel=Math.sqrt(v[3*i]*v[3*i]+v[3*i+1]*v[3*i+1]+v[3*i+2]*v[3*i+2])*dt, most=radius+travel, wide=most+radius;
      if(py-wide>high[1]||py+wide<low[1]||px-wide>high[0]||px+wide<low[0]||pz-wide>high[2]||pz+wide<low[2])continue;
      const p=[px,py,pz], met=[];
      sheet.near([px-most-radius,py-most-radius,pz-most-radius],[px+most+radius,py+most+radius,pz+most+radius],(a,b,c)=>{
        const on=onTriangle(p,a,b,c), away=minus(p,on), far=size(away), n=cross(minus(b,a),minus(c,a)), long=size(n);
        if(long===0)return;
        const above=dot(n,minus(p,a))/long;
        if(above<0)met.push({far:-far,out:n.map(s=>s/long),size:far,flat:Math.abs(-above-far)<1e-9*(1+far)});
        else met.push({far,out:far>1e-9?away.map(s=>s/far):n.map(s=>s/long),size:far,flat:true});
      });
      if(!met.length)continue;
      met.sort((a,b)=>a.size-b.size);
      // Behind the nearest: in the ground, if it lies straight over it.
      if(met[0].far<0){if(met[0].flat&&met[0].size<=most+radius)visit(i,-1,met[0].far-radius,met[0].out,STILL);continue;}
      const kept=[];
      for(const each of met)if(each.far>=0&&each.far-radius<=travel&&!kept.some(({out})=>dot(out,each.out)>.985)){kept.push(each);visit(i,-1,each.far-radius,each.out,STILL);}
    }
  }
  return {
    id:'bodies-on-lattice/1/'+digest(JSON.stringify([radius,friction,attach,targets,excludeBodyIds])),reads:['lattice','bodies'],
    exchange(net,world,dt,intoNet,intoWorld){
      const {mass,pinned,gone,position:x}=net, v=Float64Array.from(net.ahead), rows=[], bodies=[];
      const bodyOf=k=>{if(k<0)return null;const body=world.body(k);return bodies[k]??={m:1/body.mass,I:body.inverse.flat(),c:body.center,v:[...body.velocity],w:[...body.spin]};};
      // How light a body is, at a place and along a direction.
      const light=({m,I},[a,b,c],[x,y,z])=>{const p=b*z-c*y, q=c*x-a*z, r=a*y-b*x;return m+p*(I[0]*p+I[1]*q+I[2]*r)+q*(I[3]*p+I[4]*q+I[5]*r)+r*(I[6]*p+I[7]*q+I[8]*r);};
      // What is tied in this window, if that was said; what always is, if not.
      const ties=net.attach??attach;
      if(net.attach&&net.attach!==asked){now=heldBy(net.attach);asked=net.attach;}
      const held=net.attach?now:always;
      for(const {node,body,point} of ties){
        if(node>=net.nodes)fail('there is no node '+node);
        if(pinned[node]||gone[node])continue;
        const k=world.find(body);
        if(k<0)fail('nobody that can be pushed is called '+body);
        const now=world.body(k), own=bodyOf(k), place=plus(now.position,turned(now.rotation,point)), here=[x[3*node],x[3*node+1],x[3*node+2]], r=minus(here,now.center), w=1/mass[node];
        rows.push({tied:true,i:3*node,w,k,own,r,want:minus(place,here).map(d=>d/dt),weight:[[1,0,0],[0,1,0],[0,0,1]].map(n=>1/(w+light(own,r,n))),got:[0,0,0]});
      }
      if(radius!==null)contacts(net,world,dt,held,(node,k,gap,out,base)=>{
        const own=bodyOf(k), w=1/mass[node], r=own?[x[3*node]-own.c[0],x[3*node+1]-own.c[1],x[3*node+2]-own.c[2]]:STILL;
        rows.push({tied:false,i:3*node,w,k,own,r,out,base,least:gap>0?-gap/dt:-PUSH*gap/dt,weight:1/(w+(own?light(own,r,out):0)),pushed:0,got:[0,0,0]});
      });
      if(!rows.length)return;
      const slip=[0,0,0];
      const speed=({i,own,r,base})=>{
        if(own){const {v:u,w}=own;slip[0]=v[i]-u[0]-(w[1]*r[2]-w[2]*r[1]);slip[1]=v[i+1]-u[1]-(w[2]*r[0]-w[0]*r[2]);slip[2]=v[i+2]-u[2]-(w[0]*r[1]-w[1]*r[0]);}
        else{slip[0]=v[i]-base[0];slip[1]=v[i+1]-base[1];slip[2]=v[i+2]-base[2];}
      };
      // A push on the node, and its opposite on the body at the same place.
      const give=(row,jx,jy,jz)=>{
        const {i,w,own,r,got}=row;
        v[i]+=w*jx;v[i+1]+=w*jy;v[i+2]+=w*jz;got[0]+=jx;got[1]+=jy;got[2]+=jz;
        if(!own)return;
        const {m,I,v:u,w:s}=own, p=r[1]*jz-r[2]*jy, q=r[2]*jx-r[0]*jz, t=r[0]*jy-r[1]*jx;
        u[0]-=m*jx;u[1]-=m*jy;u[2]-=m*jz;s[0]-=I[0]*p+I[1]*q+I[2]*t;s[1]-=I[3]*p+I[4]*q+I[5]*t;s[2]-=I[6]*p+I[7]*q+I[8]*t;
      };
      for(let pass=0;pass<PASSES;pass++)for(const row of rows){
        speed(row);
        if(row.tied){
          const {want,weight}=row;
          give(row,weight[0]*(want[0]-slip[0]),0,0);speed(row);give(row,0,weight[1]*(want[1]-slip[1]),0);speed(row);give(row,0,0,weight[2]*(want[2]-slip[2]));
          continue;
        }
        const {out}=row, pushed=Math.max(0,row.pushed+row.weight*(row.least-slip[0]*out[0]-slip[1]*out[1]-slip[2]*out[2])), more=pushed-row.pushed;
        row.pushed=pushed;
        if(more!==0)give(row,out[0]*more,out[1]*more,out[2]*more);
        if(!(friction>0))continue;
        if(pushed===0){
          // Release the tangential impulse if another row took the load.
          if(more<0)give(row,-row.got[0],-row.got[1],-row.got[2]);
          continue;
        }
        speed(row);
        const along=slip[0]*out[0]+slip[1]*out[1]+slip[2]*out[2], sx=slip[0]-out[0]*along, sy=slip[1]-out[1]*along, sz=slip[2]-out[2]*along, fast=Math.sqrt(sx*sx+sy*sy+sz*sz);
        // Static friction also has to fit a smaller normal force.
        if(fast<1e-12&&more>=0)continue;
        // What it rubs with so far, and what would stop it, no more than friction holds.
        const {got}=row, weight=fast<1e-12?0:1/(row.w+(row.own?light(row.own,row.r,[sx/fast,sy/fast,sz/fast]):0)), hx=got[0]-out[0]*pushed, hy=got[1]-out[1]*pushed, hz=got[2]-out[2]*pushed;
        let nx=hx-weight*sx, ny=hy-weight*sy, nz=hz-weight*sz;
        const long=Math.sqrt(nx*nx+ny*ny+nz*nz), most=friction*pushed;
        if(long>most){const s=most/long;nx*=s;ny*=s;nz*=s;}
        give(row,nx-hx,ny-hy,nz-hz);
      }
      const {momentum}=intoNet, turnNet=intoNet['angular momentum'], push=intoWorld.momentum, turnWorld=intoWorld['angular momentum'], moved=[0,0,0], twisted=[0,0,0];
      for(const {i,k,got} of rows){
        // What cannot be moved takes it all the same, on the last channel.
        const o=3*(k<0?REST:k), [jx,jy,jz]=got, tx=x[i+1]*jz-x[i+2]*jy, ty=x[i+2]*jx-x[i]*jz, tz=x[i]*jy-x[i+1]*jx;
        momentum[i]+=jx;momentum[i+1]+=jy;momentum[i+2]+=jz;push[o]-=jx;push[o+1]-=jy;push[o+2]-=jz;
        turnNet[0]+=tx;turnNet[1]+=ty;turnNet[2]+=tz;turnWorld[o]-=tx;turnWorld[o+1]-=ty;turnWorld[o+2]-=tz;
        moved[0]+=Math.abs(jx);moved[1]+=Math.abs(jy);moved[2]+=Math.abs(jz);twisted[0]+=Math.abs(tx);twisted[1]+=Math.abs(ty);twisted[2]+=Math.abs(tz);
      }
      // What turns the sheet as a whole can be next to nothing, made of all that turns it here and there.
      return {momentum:moved,'angular momentum':twisted};
    },
  };
}

// The axes of a symmetric 3 × 3 matrix (Jacobi), as columns, the longest first.
function axesOf(A){
  const a=A.map(row=>[...row]), V=[[1,0,0],[0,1,0],[0,0,1]];
  for(let turn=0;turn<30;turn++)for(const [p,q] of [[0,1],[0,2],[1,2]]){
    if(a[p][q]===0)continue;
    const theta=(a[q][q]-a[p][p])/(2*a[p][q]), t=(theta<0?-1:1)/(Math.abs(theta)+Math.sqrt(theta*theta+1)), c=1/Math.sqrt(t*t+1), s=t*c;
    if(!Number.isFinite(theta))continue;
    for(let k=0;k<3;k++){const x=a[k][p], y=a[k][q];a[k][p]=c*x-s*y;a[k][q]=s*x+c*y;}
    for(let k=0;k<3;k++){const x=a[p][k], y=a[q][k];a[p][k]=c*x-s*y;a[q][k]=s*x+c*y;}
    for(let k=0;k<3;k++){const x=V[k][p], y=V[k][q];V[k][p]=c*x-s*y;V[k][q]=s*x+c*y;}
  }
  const axes=[0,1,2].sort((i,j)=>a[j][j]-a[i][i]).map(k=>[V[0][k],V[1][k],V[2][k]]);
  axes[2]=cross(axes[0],axes[1]);
  return axes;
}
// The quaternion that takes x, y and z to these three axes.
function frameOf([a,b,c]){
  const m=[[a[0],b[0],c[0]],[a[1],b[1],c[1]],[a[2],b[2],c[2]]], trace=m[0][0]+m[1][1]+m[2][2];
  if(trace>0){const s=2*Math.sqrt(trace+1);return [(m[2][1]-m[1][2])/s,(m[0][2]-m[2][0])/s,(m[1][0]-m[0][1])/s,s/4];}
  const i=m[0][0]>m[1][1]&&m[0][0]>m[2][2]?0:m[1][1]>m[2][2]?1:2, j=(i+1)%3, k=(i+2)%3, s=2*Math.sqrt(1+m[i][i]-m[j][j]-m[k][k]), q=[0,0,0,(m[k][j]-m[j][k])/s];
  q[i]=s/4;q[j]=(m[j][i]+m[i][j])/s;q[k]=(m[k][i]+m[i][k])/s;
  return q;
}
/**
 * Beads that go on together as one solid: a box as long, as wide and as thick as they are, along their own axes, `radius`
 * more on each side; a ball for one alone. It weighs what they weigh and has their momentum and their angular momentum;
 * what they did among themselves is over, and `energy` tells the motion they had and the motion it has. The solid is
 * where it will be `after` seconds later, flying free under `gravity`: what a World is told is born at the end of its step.
 */
export function rigidPiece(beads,{radius=.01,after=0,gravity=STILL}={}){
  if(!Array.isArray(beads)||!beads.length||!finite(radius,.001,10)||!finite(after,0,1)||!vec3(gravity))fail('invalid piece');
  const mass=beads.reduce((sum,bead)=>sum+bead.mass,0), sum=pick=>beads.reduce((all,bead)=>plus(all,pick(bead)),STILL);
  const push=sum(({mass:m,velocity})=>velocity.map(v=>m*v)), turn=sum(({mass:m,position,velocity})=>cross(position,velocity).map(v=>m*v)), middle=sum(({mass:m,position})=>position.map(x=>m*x/mass));
  const spread=[0,1,2].map(i=>[0,1,2].map(j=>beads.reduce((all,{mass:m,position:x})=>all+m*(x[i]-middle[i])*(x[j]-middle[j]),0)));
  const alone=beads.length===1, axes=alone?[[1,0,0],[0,1,0],[0,0,1]]:axesOf(spread);
  const reach=axes.map(axis=>beads.reduce(([low,high],{position})=>{const along=dot(axis,minus(position,middle));return [Math.min(low,along),Math.max(high,along)];},[Infinity,-Infinity]));
  const half=reach.map(([low,high])=>(high-low)/2+radius), center=axes.reduce((at,axis,k)=>plus(at,axis.map(v=>v*(reach[k][0]+reach[k][1])/2)),middle);
  const velocity=push.map(p=>p/mass), about=minus(turn,cross(center,push)), own=alone?[1,1,1].map(()=>.4*mass*radius*radius):[0,1,2].map(k=>mass/3*(dot(half,half)-half[k]*half[k]));
  // How fast it turns with that angular momentum about its centre, as it now stands.
  const spinIn=rotation=>turned(rotation,back(rotation,about).map((v,k)=>v/own[k]));
  const now=frameOf(axes), later=spun(now,spinIn(now),after), long=Math.sqrt(later.reduce((all,v)=>all+v*v,0)), rotation=later.map(v=>v/long), spin=spinIn(rotation);
  const was=beads.reduce((all,{mass:m,velocity:v})=>all+.5*m*dot(v,v),0), is=.5*mass*dot(velocity,velocity)+.5*dot(about,spinIn(now));
  return {
    solid:{shape:alone?{kind:'sphere',radius}:{kind:'box',halfExtents:half},density:alone?mass/(4/3*Math.PI*radius*radius*radius):mass/(8*half[0]*half[1]*half[2])},
    position:center.map((v,k)=>v+velocity[k]*after+gravity[k]*after*after/2),rotation,velocity:velocity.map((v,k)=>v+gravity[k]*after),spin,energy:{was,is},
    places:beads.map(({position})=>back(now,minus(position,center))),
  };
}

/**
 * Lattices in a World, stepped with it: `steps` of theirs to one of its own. Each has an `id`, a `spec` whose `dt` is that
 * share of a sixtieth of a second, and what `bodiesOnLattice` takes: the `radius` of its beads, their `friction`, and
 * what is attached where. `basins` hold water, each an `id`, a `basin`, a `density`, an `origin` in the place of the
 * document, and how many ticks of the lattices it takes in one of its own (`every`); a lattice that is to feel one says
 * how in `water[id]`, with what `waterOnLattice` takes. Nothing else must step the World meanwhile.
 */
export function createLatticeWorld(world,config,options={}){
  only(config,['steps','lattices','basins'],'lattice world');
  only(options,['checkpoint','checkpointMigration'],'options');
  const {steps=8,lattices,basins=[]}=config;
  if(!int(steps,1,64)||!Array.isArray(lattices)||!Array.isArray(basins)||!int(lattices.length,1,15-basins.length))fail('expected 1 to 64 steps, and 1 to 15 lattices and basins');
  const dt=MOTION_STEP/steps, sides=new Map(), authored=new Map(lattices.map(row=>[row?.id,row]));
  const waters=new Map(basins.map(row=>{
    only(row,['id','basin','density','origin','every'],'basin');
    const {id,basin,density,origin,every=1}=row;
    if(typeof id!=='string'||id==='world'||!int(every,1,64)||steps%every!==0)fail('a basin takes a whole share of the steps, and has a name of its own');
    return [id,basinSide(basin,{id,period:dt*every,...(density===undefined?{}:{density}),...(origin===undefined?{}:{origin})})];
  }));
  const links=lattices.flatMap(row=>{
    only(row,['id','spec','radius','friction','attach','targets','excludeBodyIds','water'],'lattice');
    const {id,spec,water={},...contact}=row;
    if(!plain(spec)||Math.abs(spec.dt-dt)>1e-12*dt)fail('the lattice '+id+' steps every '+spec?.dt+' s, not '+dt);
    if(sides.has(id)||waters.has(id)||id==='world')fail('two of them are called '+id);
    const longest=stableStep(spec);
    if(longest<dt)fail('the lattice '+id+' is too stiff or too light for '+steps+' steps: it needs '+Math.ceil(MOTION_STEP/longest));
    sides.set(id,latticeSide({...spec,dt},{id,pace:steps}));
    const quantities=LATTICE_QUANTITIES.map(({name})=>name);
    only(water,[...waters.keys()],'water of '+id);
    // The water first: what it does decides how hard the lattice meets the rest.
    return [...Object.entries(water).map(([basin,how])=>({between:[id,basin],quantities,law:waterOnLattice(how)})),{between:[id,'world'],quantities,law:bodiesOnLattice(contact)}];
  });
  if([...waters.keys()].some(id=>!links.some(({between})=>between[1]===id)))fail('no lattice is in the water of a basin');
  const network=createCouplingNetwork({dt,quantities:LATTICE_QUANTITIES,sides:[...sides.values(),...waters.values(),worldSide(world,{pace:steps})],links,scheme:'foreseen'},options);
  const sideOf=id=>sides.get(id)??fail('no lattice is called '+id), stands=id=>sideOf(id).from(network.peek(id),world.origin);
  return {
    manifest:network.manifest,
    get tick(){return network.tick;},
    /**
     * One step of the World with its lattices: `commands` and `options` are those of `World.step`; `given[id]` moves the
     * pins of a lattice, blows on it, pushes it. If the World refuses, no lattice has moved.
     */
    step(commands=[],options={},given={}){
      for(const id of Object.keys(given))sideOf(id);
      // All that is said in a step that moves the zero of the World is told from the new one; the lattices get there after it.
      const frame=world.origin, by=options.origin?minus(options.origin,frame):[0,0,0], hands={world:{commands,options}};
      for(const id of waters.keys())hands[id]={frame};
      for(const id of sides.keys())hands[id]={...given[id],frame,...(given[id]?.pins?{pins:given[id].pins.map(({node,position})=>({node,position:plus(position,by)}))}:{})};
      const before=[...sides.keys()].map(id=>network.peek(id).intact), {told,passed}=network.advance(network.tick,{given:hands});
      const share=(id,to)=>passed[links.findIndex(({between})=>between[0]===id&&between[1]===to)].momentum;
      return {tick:network.tick,receipt:told.world,lattices:Object.fromEntries([...sides.keys()].map((id,i)=>{
        const {intact}=network.peek(id), {links:ends}=authored.get(id).spec, left=new Set(given[id]?.retire);
        // What left is not broken. What it gave the World, all together; and each water.
        return [id,{broken:intact.flatMap((flag,l)=>!flag&&before[i][l]&&!left.has(ends[l].a)?[l]:[]),given:share(id,'world'),
          ...(waters.size?{water:Object.fromEntries(Object.keys(authored.get(id).water??{}).map(basin=>[basin,share(id,basin)]))}:{})}];
      }))};
    },
    /** A lattice as it stands, told from the zero of the World, to be read: `state()`, `energy()`, `components()`… */
    lattice:id=>sideOf(id).at(stands(id)),
    /** Where the nodes of a lattice are, three numbers each, and which of its links are whole: not to be written to. */
    peek(id){const {positions,velocities,intact,gone}=stands(id);return {positions,velocities,intact,gone:gone??[]};},
    /** The water of a basin as it stands: `depth`, `dischargeX` and `dischargeZ`, cell by cell: not to be written to. */
    basin(id){if(!waters.has(id))fail('no basin is called '+id);const {time,depth,dischargeX,dischargeZ}=network.peek(id);return {time,depth,dischargeX,dischargeZ};},
    /**
     * A piece that hangs by nothing any more, ready to be a rigid body of the World: give `nodes` to `retire` and `spawn`,
     * with a name, to `spawns`, both in the next step. Pieces are numbered as `components()` numbers them.
     */
    piece(id,number){
      const lattice=sideOf(id).at(stands(id)), names=lattice.components(), nodes=names.flatMap((piece,i)=>piece===number?[i]:[]), {spec,radius}=authored.get(id), {positions,velocities,intact}=lattice.state();
      if(!nodes.length||nodes.some(i=>spec.nodes[i].pinned))fail('no piece '+number+' of '+id+' is free');
      const {energy,solid,places,...spawn}=rigidPiece(nodes.map(i=>({mass:spec.nodes[i].mass,position:positions[i],velocity:velocities[i]})),{...(radius?{radius}:{}),after:MOTION_STEP,gravity:world.gravity});
      return {nodes,links:spec.links.flatMap(({a},l)=>intact[l]&&names[a]===number?[l]:[]),places,energy,spawn:{atTick:world.tick,...spawn,solid}};
    },
    report:()=>network.report(),
    /** With a checkpoint of the World at the same tick, all there is. */
    checkpoint:()=>network.checkpoint(),
    dispose(){network.dispose();},
  };
}
