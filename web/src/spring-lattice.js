// A bounded mass-spring lattice with links that break: a rope, a sheet, a
// truss. Fixed step, plain numbers, no renderer and no world. Every joule is
// in one of five places (motion, intact links, height, what damping took,
// what rupture released) or came from one of two (forces, moving pins), and
// each is kept in a ledger so the balance can be checked.
import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';

export const LATTICE_FORMAT='this.spring-lattice/1';
/** Positions (m) and speeds (m/s) stay within ±LATTICE_LIMIT, or the step is refused. */
export const MAX_NODES=4096, MAX_LINKS=16384, MAX_LATTICE_TICK=0x7fffffff, LATTICE_LIMIT=1e6;

const fail=message=>{throw new RangeError('spring lattice: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const vec3=v=>Array.isArray(v)&&v.length===3&&v.every(x=>finite(x,-LATTICE_LIMIT,LATTICE_LIMIT));
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
// An identity for a checkpoint to name its lattice; not a security digest.
const digest=text=>{
  let a=0x811c9dc5, b=0x9747b28c;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x5bd1e995);b^=b>>>13;}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
};

function readSpec(spec){
  only(spec,['format','dt','gravity','integrator','nodes','links'],'lattice');
  if(spec.format!==LATTICE_FORMAT)fail('expected format '+LATTICE_FORMAT);
  const {dt,gravity=[0,0,0],integrator='verlet',nodes,links}=spec;
  if(!finite(dt,1e-6,.1))fail('dt must be 1e-6 to 0.1 s');
  if(!vec3(gravity))fail('invalid gravity');
  if(integrator!=='verlet'&&integrator!=='euler')fail('integrator must be verlet or euler');
  if(!Array.isArray(nodes)||nodes.length<1||nodes.length>MAX_NODES)fail('expected 1 to '+MAX_NODES+' nodes');
  if(!Array.isArray(links)||links.length>MAX_LINKS)fail('expected at most '+MAX_LINKS+' links');
  const readNodes=nodes.map((node,i)=>{
    only(node,['mass','position','velocity','pinned'],'nodes['+i+']');
    if(!finite(node.mass,1e-9,1e9)||!vec3(node.position)||(node.velocity!==undefined&&!vec3(node.velocity))||(node.pinned!==undefined&&typeof node.pinned!=='boolean'))
      fail('invalid nodes['+i+']');
    return {mass:node.mass,position:[...node.position],velocity:[...node.velocity??[0,0,0]],pinned:node.pinned===true};
  });
  const seen=new Set();
  const readLinks=links.map((link,i)=>{
    only(link,['a','b','stiffness','rest','damping','breakStrain'],'links['+i+']');
    const {a,b,stiffness,damping=0,breakStrain}=link;
    if(!int(a,0,nodes.length-1)||!int(b,0,nodes.length-1)||a===b||seen.has(Math.min(a,b)+':'+Math.max(a,b)))fail('links['+i+'] must join two distinct nodes once');
    seen.add(Math.min(a,b)+':'+Math.max(a,b));
    const p=readNodes[a].position, q=readNodes[b].position, length=Math.hypot(q[0]-p[0],q[1]-p[1],q[2]-p[2]);
    const rest=link.rest??length;
    if(!finite(stiffness,0,1e12)||!finite(damping,0,1e9)||!finite(rest,1e-9,LATTICE_LIMIT)||(breakStrain!==undefined&&!finite(breakStrain,1e-9,1e3)))fail('invalid links['+i+']');
    return {a,b,stiffness,rest,damping,breakStrain:breakStrain??null};
  });
  return {dt,gravity:[...gravity],integrator,nodes:readNodes,links:readLinks};
}

/**
 * `step({forces, pins})` advances one tick: velocity Verlet (or symplectic
 * Euler). A link breaks at the end of the tick in which its stretch first
 * exceeds `breakStrain` of its rest length; it never heals. Only stretch
 * breaks a link: a squeezed one holds.
 */
export function createSpringLattice(source,options={}){
  only(options,['checkpoint','checkpointMigration'],'options');
  const spec=readSpec(source), key=digest(JSON.stringify(spec));
  const {dt,gravity,integrator,nodes,links}=spec, n=nodes.length;
  const x=new Float64Array(3*n), v=new Float64Array(3*n), f=new Float64Array(3*n), reaction=new Float64Array(3*n);
  const intact=links.map(()=>true);
  const ledger={external:0,pins:0,dissipated:0,released:0,impulse:[0,0,0]};
  const pull=[0,0,0];
  let freeMass=0;
  for(const node of nodes)if(!node.pinned)freeMass+=node.mass;
  let tick=0, disposed=false;
  // A pinned node has no velocity of its own: it has one only during the tick that moves it.
  nodes.forEach((node,i)=>{x.set(node.position,3*i);if(!node.pinned)v.set(node.velocity,3*i);});
  const alive=()=>{if(disposed)throw new Error('spring lattice is disposed');};
  const copyLedger=()=>({...ledger,impulse:[...ledger.impulse]});

  // Forces at the present positions and velocities. Returns the power that damping takes, in watts.
  function accumulate(external){
    let damped=0;
    pull[0]=pull[1]=pull[2]=0;
    for(let i=0;i<n;i++){const m=nodes[i].mass;f[3*i]=m*gravity[0];f[3*i+1]=m*gravity[1];f[3*i+2]=m*gravity[2];}
    for(const {node,force} of external){f[3*node]+=force[0];f[3*node+1]+=force[1];f[3*node+2]+=force[2];}
    for(let l=0;l<links.length;l++){
      if(!intact[l])continue;
      const {a,b,stiffness,rest,damping}=links[l];
      const dx=x[3*b]-x[3*a], dy=x[3*b+1]-x[3*a+1], dz=x[3*b+2]-x[3*a+2], length=Math.hypot(dx,dy,dz);
      if(length===0)continue;
      const ux=dx/length, uy=dy/length, uz=dz/length;
      const closing=(v[3*b]-v[3*a])*ux+(v[3*b+1]-v[3*a+1])*uy+(v[3*b+2]-v[3*a+2])*uz;
      // Tension along the link, positive when stretched: it pulls a toward b and b toward a, equally.
      const tension=stiffness*(length-rest)+damping*closing;
      f[3*a]+=tension*ux;f[3*a+1]+=tension*uy;f[3*a+2]+=tension*uz;
      f[3*b]-=tension*ux;f[3*b+1]-=tension*uy;f[3*b+2]-=tension*uz;
      // What the pinned end of a link gives its free end is momentum from outside the free nodes.
      if(nodes[a].pinned!==nodes[b].pinned){const s=nodes[a].pinned?-tension:tension;pull[0]+=s*ux;pull[1]+=s*uy;pull[2]+=s*uz;}
      damped+=damping*closing*closing;
    }
    // What a pin must supply to hold its node is the opposite of what the lattice asks of it.
    for(let i=0;i<n;i++)if(nodes[i].pinned){reaction[3*i]=0-f[3*i];reaction[3*i+1]=0-f[3*i+1];reaction[3*i+2]=0-f[3*i+2];}
    return damped;
  }
  function kick(h){
    for(let i=0;i<n;i++){
      if(nodes[i].pinned)continue;
      const w=h/nodes[i].mass;
      v[3*i]+=f[3*i]*w;v[3*i+1]+=f[3*i+1]*w;v[3*i+2]+=f[3*i+2]*w;
    }
  }
  function readStep(input){
    only(input,['forces','pins'],'step');
    const forces=input.forces??[], pins=input.pins??[];
    if(!Array.isArray(forces)||forces.length>n||!Array.isArray(pins)||pins.length>n)fail('invalid step lists');
    const pushed=new Set(), moved=new Set();
    for(const row of forces){
      only(row,['node','force'],'force');
      if(!int(row.node,0,n-1)||pushed.has(row.node)||nodes[row.node].pinned||!vec3(row.force))fail('a force acts once on a free node');
      pushed.add(row.node);
    }
    for(const row of pins){
      only(row,['node','position'],'pin');
      if(!int(row.node,0,n-1)||moved.has(row.node)||!nodes[row.node].pinned||!vec3(row.position))fail('a pin move names a pinned node once');
      moved.add(row.node);
    }
    return {forces:forces.map(row=>({node:row.node,force:[...row.force]})),pins:pins.map(row=>({node:row.node,position:[...row.position]}))};
  }
  const energy=()=>{
    let kinetic=0, elastic=0, potential=0;
    for(let i=0;i<n;i++){
      if(!nodes[i].pinned)kinetic+=.5*nodes[i].mass*(v[3*i]**2+v[3*i+1]**2+v[3*i+2]**2);
      potential-=nodes[i].mass*(gravity[0]*x[3*i]+gravity[1]*x[3*i+1]+gravity[2]*x[3*i+2]);
    }
    for(let l=0;l<links.length;l++){
      if(!intact[l])continue;
      const {a,b,stiffness,rest}=links[l], stretch=Math.hypot(x[3*b]-x[3*a],x[3*b+1]-x[3*a+1],x[3*b+2]-x[3*a+2])-rest;
      elastic+=.5*stiffness*stretch*stretch;
    }
    return {kinetic,elastic,potential};
  };

  const api={
    get tick(){return tick;},
    signature:key,
    step(input={}){
      alive();
      if(tick>=MAX_LATTICE_TICK)fail('the clock is exhausted');
      const {forces,pins}=readStep(input);
      const before=Float64Array.from(x), speed=Float64Array.from(v);
      // A pin that moves does so at a steady speed over the tick, and the dampers of its links feel it.
      for(const {node,position} of pins)for(let k=0;k<3;k++)v[3*node+k]=(position[k]-x[3*node+k])/dt;
      const damped=accumulate(forces);
      const held=Float64Array.from(reaction), pulled=[...pull];
      if(integrator==='verlet'){
        kick(dt/2);
      }else kick(dt);
      for(let i=0;i<n;i++){if(nodes[i].pinned)continue;x[3*i]+=v[3*i]*dt;x[3*i+1]+=v[3*i+1]*dt;x[3*i+2]+=v[3*i+2]*dt;}
      for(const {node,position} of pins)x.set(position,3*node);
      // The links that entered the tick carry it to its end: their force at the new positions closes the step.
      const dampedAfter=accumulate(forces);
      if(integrator==='verlet')kick(dt/2);
      // A lattice that leaves its bounds (a step too long for its stiffest link, a force too great) is not
      // published: it goes back to where the tick found it, and the step is refused.
      for(let i=0;i<3*n;i++)if(!(Math.abs(x[i])<=LATTICE_LIMIT)||!(Math.abs(v[i])<=LATTICE_LIMIT)){
        x.set(before);v.set(speed);
        fail('the lattice left its bounds; the step is refused');
      }
      // Work of the forces applied from outside and of the pins that moved, by the trapezoid rule; damping likewise.
      for(const {node,force} of forces)for(let k=0;k<3;k++)ledger.external+=force[k]*(x[3*node+k]-before[3*node+k]);
      for(const {node} of pins)for(let k=0;k<3;k++)ledger.pins+=.5*(held[3*node+k]+reaction[3*node+k])*(x[3*node+k]-before[3*node+k]);
      ledger.dissipated+=.5*(damped+dampedAfter)*dt;
      // Momentum the free nodes took from pins and from gravity: what their kicks applied, counted apart.
      for(let k=0;k<3;k++)ledger.impulse[k]+=(integrator==='verlet'?.5*(pulled[k]+pull[k]):pulled[k])*dt+freeMass*gravity[k]*dt;
      for(const {node} of pins)v[3*node]=v[3*node+1]=v[3*node+2]=0;
      // Rupture, judged where the tick ends, in link order. What the link held there leaves the model, and is counted.
      const broken=[];
      for(let l=0;l<links.length;l++){
        const {a,b,stiffness,rest,breakStrain}=links[l];
        if(!intact[l]||breakStrain===null)continue;
        const stretch=Math.hypot(x[3*b]-x[3*a],x[3*b+1]-x[3*a+1],x[3*b+2]-x[3*a+2])-rest;
        if(stretch/rest>breakStrain){intact[l]=false;broken.push(l);ledger.released+=.5*stiffness*stretch*stretch;}
      }
      tick++;
      return {tick,broken};
    },
    /** Positions and velocities of every node, which links are intact, and the ledgers, detached. */
    state(){
      alive();
      return {tick,positions:Array.from({length:n},(_,i)=>[x[3*i],x[3*i+1],x[3*i+2]]),velocities:Array.from({length:n},(_,i)=>[v[3*i],v[3*i+1],v[3*i+2]]),
        intact:[...intact],ledger:copyLedger()};
    },
    energy(){alive();return energy();},
    /** Linear momentum of the free nodes and their angular momentum about the origin. */
    momentum(){
      alive();
      const linear=[0,0,0], angular=[0,0,0];
      for(let i=0;i<n;i++){
        if(nodes[i].pinned)continue;
        const m=nodes[i].mass, px=m*v[3*i], py=m*v[3*i+1], pz=m*v[3*i+2];
        linear[0]+=px;linear[1]+=py;linear[2]+=pz;
        angular[0]+=x[3*i+1]*pz-x[3*i+2]*py;angular[1]+=x[3*i+2]*px-x[3*i]*pz;angular[2]+=x[3*i]*py-x[3*i+1]*px;
      }
      return {linear,angular};
    },
    /** Force a pin supplies to hold its node at the committed state, in newtons; zero for a free node. */
    reaction(node){
      alive();
      if(!int(node,0,n-1))fail('unknown node');
      accumulate([]);
      return nodes[node].pinned?[reaction[3*node],reaction[3*node+1],reaction[3*node+2]]:[0,0,0];
    },
    /** For each node, the index of the piece it belongs to: pieces are numbered by their lowest node. */
    components(){
      alive();
      const parent=Array.from({length:n},(_,i)=>i);
      const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
      for(let l=0;l<links.length;l++)if(intact[l]){const a=find(links[l].a), b=find(links[l].b);if(a!==b)parent[Math.max(a,b)]=Math.min(a,b);}
      const names=new Map();
      return parent.map((_,i)=>{const root=find(i);if(!names.has(root))names.set(root,names.size);return names.get(root);});
    },
    checkpoint(){
      alive();
      return {format:LATTICE_FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(LATTICE_FORMAT),lattice:key,tick,positions:Array.from(x),velocities:Array.from(v),intact:[...intact],ledger:copyLedger()};
    },
    /** Put a checkpoint of this same lattice back in place, or refuse and change nothing. */
    restore(saved,restoreOptions={}){
      alive();
      only(restoreOptions,['checkpointMigration'],'restore options');
      restore(saved,restoreOptions.checkpointMigration);
    },
    dispose(){disposed=true;},
  };
  function restore(saved,mode){
    only(saved,['format','producer','stateCodec','lattice','tick','positions','velocities','intact','ledger'],'checkpoint');
    // Same build, or a migration the caller asked for by name: a continuation across builds is not promised.
    admitNumericCheckpoint(saved,LATTICE_FORMAT,mode);
    if(saved.lattice!==key)fail('this checkpoint belongs to another lattice');
    const numbers=list=>Array.isArray(list)&&list.length===3*n&&list.every(value=>finite(value,-1e12,1e12));
    if(!int(saved.tick,0,MAX_LATTICE_TICK)||!numbers(saved.positions)||!numbers(saved.velocities)||!Array.isArray(saved.intact)||saved.intact.length!==links.length||
       saved.intact.some(flag=>typeof flag!=='boolean'))fail('invalid checkpoint');
    only(saved.ledger,['external','pins','dissipated','released','impulse'],'checkpoint.ledger');
    if(!['external','pins','dissipated','released'].every(name=>finite(saved.ledger[name],-1e18,1e18))||!Array.isArray(saved.ledger.impulse)||saved.ledger.impulse.length!==3||
       !saved.ledger.impulse.every(value=>finite(value,-1e18,1e18)))fail('invalid checkpoint ledger');
    // A pinned node has no velocity of its own: a checkpoint that gives it one was not written here.
    for(let i=0;i<n;i++)if(nodes[i].pinned&&(saved.velocities[3*i]!==0||saved.velocities[3*i+1]!==0||saved.velocities[3*i+2]!==0))fail('invalid checkpoint');
    x.set(saved.positions);v.set(saved.velocities);
    saved.intact.forEach((flag,l)=>{intact[l]=flag;});
    for(const name of ['external','pins','dissipated','released'])ledger[name]=saved.ledger[name];
    ledger.impulse=[...saved.ledger.impulse];
    tick=saved.tick;
  }
  if(options.checkpoint!==undefined)restore(options.checkpoint,options.checkpointMigration);
  return api;
}

const count=(value,max,label)=>{if(!int(value,1,max))fail('invalid '+label);return value;};

/** A straight rope of `segments` links from `from` along `direction` (unit length is not required): `segments+1` nodes. */
export function ropeLattice({dt,gravity,integrator,segments,from=[0,0,0],direction=[1,0,0],spacing,mass,stiffness,damping,breakStrain,pinned=[]}){
  count(segments,MAX_NODES-1,'segments');
  if(!vec3(from)||!vec3(direction)||!finite(spacing,1e-9,LATTICE_LIMIT)||!Array.isArray(pinned))fail('invalid rope');
  const length=Math.hypot(...direction);
  if(!(length>0))fail('invalid rope direction');
  const unit=direction.map(value=>value/length);
  return {format:LATTICE_FORMAT,dt,...(gravity?{gravity}:{}),...(integrator?{integrator}:{}),
    nodes:Array.from({length:segments+1},(_,i)=>({mass,position:from.map((value,k)=>value+unit[k]*spacing*i),...(pinned.includes(i)?{pinned:true}:{})})),
    links:Array.from({length:segments},(_,i)=>({a:i,b:i+1,stiffness,rest:spacing,...(damping?{damping}:{}),...(breakStrain?{breakStrain}:{})}))};
}

/**
 * A rectangular sheet in the plane of `across` and `along`: node `column+row*columns`. Structural links join
 * neighbours; `shear` (a stiffness) adds both diagonals of every square so the sheet resists skewing.
 */
export function sheetLattice({dt,gravity,integrator,columns,rows,origin=[0,0,0],across=[1,0,0],along=[0,0,1],spacing,mass,stiffness,shear=0,damping,breakStrain,pinned=[]}){
  count(columns,MAX_NODES,'columns');count(rows,MAX_NODES,'rows');
  if(columns*rows>MAX_NODES||!vec3(origin)||!vec3(across)||!vec3(along)||!finite(spacing,1e-9,LATTICE_LIMIT)||!finite(shear,0,1e12)||!Array.isArray(pinned))fail('invalid sheet');
  const nodes=[], links=[], extra={...(damping?{damping}:{}),...(breakStrain?{breakStrain}:{})};
  for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
    const i=column+row*columns;
    nodes.push({mass,position:origin.map((value,k)=>value+spacing*(across[k]*column+along[k]*row)),...(pinned.includes(i)?{pinned:true}:{})});
  }
  for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
    const i=column+row*columns;
    if(column+1<columns)links.push({a:i,b:i+1,stiffness,...extra});
    if(row+1<rows)links.push({a:i,b:i+columns,stiffness,...extra});
    if(shear>0&&column+1<columns&&row+1<rows){
      links.push({a:i,b:i+columns+1,stiffness:shear,...extra});
      links.push({a:i+1,b:i+columns,stiffness:shear,...extra});
    }
  }
  return {format:LATTICE_FORMAT,dt,...(gravity?{gravity}:{}),...(integrator?{integrator}:{}),nodes,links};
}
