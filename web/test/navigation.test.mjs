import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {planPath, steerAlong, validatePath} from '@this-rs/3d/navigation';

const agent={radius:.3,halfHeight:.4};
const rules={maxStep:.3,maxDrop:.45,maxSlope:Math.PI/6,skin:.02};
const lift=agent.radius*(1/Math.cos(rules.maxSlope)-1)+rules.skin;
// Every solid is an axis-aligned box {id, min:[x,y,z], max:[x,y,z]}.
const toWorld=(boxes,{paths}={})=>({format:'this.world/1',scene:{version:'2',nodes:boxes.map(({id,min,max})=>({id,
  position:min.map((v,i)=>(v+max[i])/2),primitive:{kind:'box',width:max[0]-min[0],height:max[1]-min[1],depth:max[2]-min[2]}}))},
  simulation:{gravity:[0,0,0],bodies:boxes.map(({id,min,max,mode='fixed'})=>({id,mode,shape:{kind:'box',halfExtents:min.map((v,i)=>(max[i]-v)/2)}})),
    ...(paths?{paths}:{})}});
const fresh=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const column=(id,i,j,top)=>({id,min:[i-.5,-1,j-.5],max:[i+.5,top,j+.5]});

// Independent oracle: exact interval geometry on the authored boxes and a
// Bellman-Ford fixpoint. It never calls the world or the navigation module.
const gap=(a0,a1,b0,b1)=>Math.max(0,b0-a1,a0-b1);
function oracle(boxes,heights,{width,depth,start,goal,radius=agent.radius,links=[],areas=[]}){
  const at=([i,j])=>heights[j*width+i];
  // Distance from the volume swept by the capsule's axis to every box.
  const clear=(x0,x1,z0,z1,feet)=>boxes.every(({min,max})=>Math.hypot(
    gap(Math.min(x0,x1),Math.max(x0,x1),min[0],max[0]),
    gap(feet+lift+radius,feet+lift+radius+2*agent.halfHeight,min[1],max[1]),
    gap(Math.min(z0,z1),Math.max(z0,z1),min[2],max[2]))>radius);
  const stand=cell=>at(cell)!==null&&clear(cell[0],cell[0],cell[1],cell[1],at(cell));
  const edge=(a,b)=>{
    if(!stand(a)||!stand(b))return Infinity;
    const rise=at(b)-at(a);
    if(rise>rules.maxStep||-rise>rules.maxDrop||!clear(a[0],b[0],a[1],b[1],Math.max(at(a),at(b))))return Infinity;
    return Math.hypot(1,rise);
  };
  if(!stand(start))return {status:'unsupported-or-blocked-start',edge};
  const cost=new Array(width*depth).fill(Infinity);
  cost[start[1]*width+start[0]]=0;
  const factor=([i,j])=>Math.max(1,...areas.filter(area=>i>=area.from[0]&&i<=area.to[0]&&j>=area.from[1]&&j<=area.to[1]).map(area=>area.factor));
  for(let changed=true;changed;){
    changed=false;
    for(let j=0;j<depth;j++)for(let i=0;i<width;i++)for(const [di,dj] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const b=[i+di,j+dj];
      if(b[0]<0||b[0]>=width||b[1]<0||b[1]>=depth||cost[j*width+i]===Infinity)continue;
      const next=cost[j*width+i]+factor(b)*edge([i,j],b);
      if(next<cost[b[1]*width+b[0]]-1e-12){cost[b[1]*width+b[0]]=next;changed=true;}
    }
    // A declared link is usable when its arrival is standable at exactly the declared height.
    for(const {from,to,cost:price,toHeight} of links){
      const a=from[1]*width+from[0],b=to[1]*width+to[0];
      if(cost[a]===Infinity||!stand(from)||!stand(to)||at(to)!==toHeight)continue;
      if(cost[a]+price<cost[b]-1e-12){cost[b]=cost[a]+price;changed=true;}
    }
  }
  const best=cost[goal[1]*width+goal[0]];
  return best===Infinity?{status:'unreachable',edge}:{status:'found',cost:best,edge};
}
const checkRoute=(route,reference,heights,width)=>{
  let total=0;
  for(let n=1;n<route.path.length;n++){
    const step=reference.edge(route.path[n-1].cell,route.path[n].cell);
    ok(Number.isFinite(step),`edge ${n} is admitted by the oracle`);
    total+=step;
  }
  ok(Math.abs(total-route.cost)<1e-6&&Math.abs(route.cost-reference.cost)<1e-6,`cost ${route.cost} vs oracle ${reference.cost}`);
  for(const {cell,position} of route.path){
    ok(Math.abs(position[1]-heights[cell[1]*width+cell[0]])<1e-5);
    deepEqual([position[0],position[2]],cell);
  }
};

test('step, ledge, void, moving bridge, narrow posts and low beam on one grid',async t=>{
  const width=9, depth=5, heights=new Array(width*depth).fill(0), boxes=[];
  const set=(i,j,h)=>{heights[j*width+i]=h;};
  // Lane 1: a 0.2 m dais (allowed). Lane 2: a 0.6 m ledge (refused).
  for(const i of [3,4,5])set(i,1,.2);
  set(4,2,.6);
  // Lane 3: no ground at x=4. Lane 4: no ground at x=4, bridged at tick 0.
  set(4,3,null);set(4,4,null);
  for(let j=0;j<depth;j++)for(let i=0;i<width;i++)if(heights[j*width+i]!==null)boxes.push(column(`c${i}${j}`,i,j,heights[j*width+i]));
  // Lane 0: two posts leave a 0.5 m opening for a 0.6 m wide agent.
  boxes.push({id:'post-a',min:[3.9,0,-.55],max:[4.1,3,-.25]},{id:'post-b',min:[3.9,0,.25],max:[4.1,3,.55]});
  // Lane 1: a beam 1.2 m above the dais; the agent needs about 1.47 m.
  boxes.push({id:'beam',min:[3.6,1.4,.6],max:[4.4,1.6,1.4]});
  const bridge={id:'bridge',mode:'kinematic',min:[3.5,-.2,3.5],max:[4.5,0,4.5]};
  const source=toWorld([...boxes,bridge],{paths:[{id:'bridge',keys:[{tick:0,position:[4,-.1,4]},{tick:4,position:[4,-.1,8]}]}]});
  const world=await fresh(t,source), twin=await fresh(t,source);
  const grid={origin:[0,0],cell:1,width,depth};
  const query=(start,goal,extra={})=>({grid,agent,...rules,start,startHeight:0,goal,...extra});
  const bridged=heights.slice();bridged[4*width+4]=0;
  const solids=[...boxes,bridge];

  const snapshot=world.checkpoint(), journal=world.journal();
  // Every lane is closed except the bridge, so a route from the west of lane 0
  // to its east must cross on lane 4.
  const across=planPath(world,query([0,0],[8,0]));
  const reference=oracle(solids,bridged,{width,depth,start:[0,0],goal:[8,0]});
  equal(across.status,'found');equal(reference.status,'found');
  checkRoute(across,reference,bridged,width);
  ok(across.path.some(step=>step.cell[0]===4&&step.cell[1]===4),'crosses the bridge');
  equal(across.tick,0);
  ok(across.expanded<=width*depth&&across.rays>0&&across.sweeps>0&&across.overlaps>0);
  // Named single obstacles, each compared with the oracle's verdict.
  const lane=(j,extra)=>planPath(world,query([2,j],[6,j],{...extra,grid:{origin:[0,j],cell:1,width,depth:1},start:[2,0],goal:[6,0]}));
  // The oracle sees the same lane with its boxes shifted to z=0.
  const shifted=j=>solids.map(({min,max})=>({min:[min[0],min[1],min[2]-j],max:[max[0],max[1],max[2]-j]}));
  const laneOracle=(j,extra)=>oracle(shifted(j),bridged.slice(j*width,(j+1)*width),{width,depth:1,start:[2,0],goal:[6,0],...extra}).status;
  for(const j of [0,1,2,3,4]){
    const expected=laneOracle(j), actual=lane(j).status;
    equal(actual,expected,'lane '+j);
    equal(actual,j===4?'found':'unreachable','lane '+j+' intent');
  }
  // Controls that isolate the cause: the dais alone is walkable once the
  // beam is ignored, and the posts stop only an agent wider than the gap.
  equal(lane(1,{excludeBodyIds:['beam']}).status,'found');
  equal(lane(0,{agent:{radius:.2,halfHeight:.4}}).status,'found','a 0.4 m wide agent fits the 0.5 m opening');
  equal(laneOracle(0,{radius:.2}),'found');
  equal(lane(2,{maxStep:.65,maxDrop:.65}).status,'found','the ledge is a step for a taller stride');
  equal(lane(2,{maxStep:.65}).status,'unreachable','it may climb the ledge but not drop 0.6 m beyond it');
  deepEqual(world.checkpoint(),snapshot);deepEqual(world.journal(),journal);

  // The bridge leaves: the planned route must be refused before use.
  equal(validatePath(world,query([0,0],[8,0]),across.path).valid,true);
  const index=across.path.findIndex(step=>step.cell[0]===4&&step.cell[1]===4);
  for(let tick=0;tick<4;tick++)deepEqual(world.step(),twin.step());
  const stale=validatePath(world,query([0,0],[8,0]),across.path);
  deepEqual({valid:stale.valid,tick:stale.tick,failedAt:stale.failedAt,reason:stale.reason},{valid:false,tick:4,failedAt:index,reason:'ground'});
  const after=planPath(world,query([0,0],[8,0]));
  equal(after.status,'unreachable');
  equal(oracle(boxes,heights,{width,depth,start:[0,0],goal:[8,0]}).status,'unreachable');
  equal(after.tick,4);
  // Planning and validating never changed the world: the twin agrees.
  deepEqual(world.checkpoint(),twin.checkpoint());
  deepEqual(planPath(twin,query([0,0],[8,0])),after,'a replayed world reproduces the plan');
});

test('random 6×6 maps agree with the exhaustive oracle on status and cost',async t=>{
  let state=0x51f15e;
  const random=()=>(state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32;
  const pick=list=>list[Math.floor(random()*list.length)];
  const width=6, depth=6, grid={origin:[0,0],cell:1,width,depth};
  const tally={found:0,unreachable:0,start:0}, volume={differs:0};
  for(let map=0;map<60;map++){
    const heights=[], boxes=[];
    for(let j=0;j<depth;j++)for(let i=0;i<width;i++){
      const h=random()<.06?null:pick([0,0,0,0,0,.2,.2,.2,.4,.9]);
      heights.push(h);
      if(h===null)continue;
      boxes.push(column(`c${i}${j}`,i,j,h));
      const feature=random();
      // Low beam (blocks), high beam (clear), or a pair of posts on the east edge.
      if(feature<.05)boxes.push({id:`b${i}${j}`,min:[i-.4,h+1.2,j-.4],max:[i+.4,h+1.4,j+.4]});
      else if(feature<.11)boxes.push({id:`b${i}${j}`,min:[i-.4,h+1.9,j-.4],max:[i+.4,h+2.1,j+.4]});
      else if(feature<.19&&i<width-1)boxes.push({id:`p${i}${j}a`,min:[i+.45,h,j-.48],max:[i+.55,h+3,j-.28]},
        {id:`p${i}${j}b`,min:[i+.45,h,j+.28],max:[i+.55,h+3,j+.48]});
    }
    const world=await createWorld(toWorld(boxes));
    try{
      const start=[0,0], goal=[5,5], h0=heights[0]??0;
      const query={grid,agent,...rules,start,startHeight:h0,goal};
      const actual=planPath(world,query), reference=oracle(boxes,heights,{width,depth,start,goal});
      if(reference.status==='unsupported-or-blocked-start'){
        ok(['unsupported-start','blocked-start'].includes(actual.status),`map ${map}: ${actual.status}`);tally.start++;
      }else{
        equal(actual.status,reference.status,'map '+map);
        tally[actual.status]++;
        if(actual.status==='found'){
          checkRoute(actual,reference,heights,width);
          equal(validatePath(world,query,actual.path).valid,true);
        }
      }
      // Controlled defect: a path planned for a thin agent is not a path
      // for this one wherever posts decide the answer.
      const thin=planPath(world,{...query,agent:{radius:.05,halfHeight:agent.halfHeight}});
      if(thin.status!==actual.status||(thin.cost!==null&&Math.abs(thin.cost-actual.cost)>1e-6)){
        volume.differs++;
        if(thin.status==='found')equal(validatePath(world,query,thin.path).valid,false,'the full-size agent refuses the thin route');
      }
    }finally{world.dispose();}
  }
  ok(tally.found>=15&&tally.unreachable>=10,JSON.stringify(tally));
  t.diagnostic(JSON.stringify({...tally,volumeDiffers:volume.differs}));
  ok(volume.differs>=3,'ignoring the agent volume changes the answer on '+volume.differs+' maps');
});

test('slopes: a 20° ramp is climbed at analytic heights and a 40° ramp is refused',async t=>{
  const ramp=(id,angle)=>{
    // Top surface passes through (2,0) and rises with x.
    const half=[2.5,.25,.6], c=Math.cos(angle), s=Math.sin(angle);
    return {id,position:[2+half[0]*c+half[1]*s,half[0]*s-half[1]*c,0],quaternion:[0,0,Math.sin(angle/2),Math.cos(angle/2)],half};
  };
  for(const [degrees,expected] of [[20,'found'],[40,'unreachable']]){
    const angle=degrees*Math.PI/180, r=ramp('ramp',angle);
    const source={format:'this.world/1',scene:{version:'2',nodes:[
      {id:'flat',position:[0,-.25,0],primitive:{kind:'box',width:4,height:.5,depth:1.2}},
      {id:'ramp',position:r.position,quaternion:r.quaternion,primitive:{kind:'box',width:5,height:.5,depth:1.2}}]},
      simulation:{gravity:[0,0,0],bodies:[{id:'flat',mode:'fixed',shape:{kind:'box',halfExtents:[2,.25,.6]}},
        {id:'ramp',mode:'fixed',shape:{kind:'box',halfExtents:r.half}}]}};
    const world=await fresh(t,source);
    const query={grid:{origin:[0,0],cell:.5,width:11,depth:1},agent,maxStep:.3,maxSlope:Math.PI/6,start:[0,0],startHeight:0,goal:[10,0]};
    const route=planPath(world,query);
    equal(route.status,expected,degrees+'°');
    if(expected!=='found')continue;
    let cost=0;
    route.path.forEach(({position:[x,y]},n)=>{
      const height=Math.max(0,(x-2)*Math.tan(angle));
      ok(Math.abs(y-height)<1e-4,`height at x=${x}: ${y} vs ${height}`);
      if(n)cost+=Math.hypot(.5,height-Math.max(0,(x-2.5)*Math.tan(angle)));
    });
    ok(Math.abs(route.cost-cost)<1e-4);
    // The same ramp is too steep under a 15° limit.
    equal(planPath(world,{...query,maxSlope:Math.PI/12}).status,'unreachable');
  }
});

test('rise and fall limits hold inside the probe margin',async t=>{
  // The ground probe reaches 2 cm past each limit; the limit itself must not.
  for(const [height,expected] of [[.29,'found'],[.31,'unreachable'],[-.44,'found'],[-.46,'unreachable']]){
    const world=await fresh(t,toWorld([column('a',0,0,0),column('b',1,0,height)]));
    const route=planPath(world,{grid:{origin:[0,0],cell:1,width:2,depth:1},agent,...rules,start:[0,0],startHeight:0,goal:[1,0]});
    equal(route.status,expected,'height difference '+height);
    if(expected==='found')ok(Math.abs(route.cost-Math.hypot(1,height))<1e-6);
  }
});

test('budgets, endpoints and malformed queries are reported or refused, never guessed',async t=>{
  const boxes=[];
  for(let i=0;i<8;i++)boxes.push(column('c'+i,i,0,0));
  boxes.push({id:'crate',min:[6.7,0,-.3],max:[7.3,.6,.3]});
  const world=await fresh(t,toWorld(boxes));
  const query={grid:{origin:[0,0],cell:1,width:8,depth:1},agent,...rules,start:[0,0],startHeight:0,goal:[5,0]};
  equal(planPath(world,query).status,'found');
  const limited=planPath(world,{...query,maxExpanded:3});
  deepEqual({status:limited.status,expanded:limited.expanded,path:limited.path,cost:limited.cost},{status:'budget',expanded:3,path:null,cost:null});
  equal(planPath(world,{...query,start:[7,0]}).status,'blocked-start');
  equal(planPath(world,{...query,startHeight:3}).status,'unsupported-start');
  equal(planPath(world,{...query,goal:[7,0]}).status,'unreachable');
  equal(planPath(world,{...query,goal:[0,0]}).cost,0);
  for(const invalid of [{...query,grid:{...query.grid,width:65}},{...query,grid:{...query.grid,cell:0}},{...query,grid:{...query.grid,origin:[0,NaN]}},
    {...query,agent:{radius:0,halfHeight:.4}},{...query,agent:{radius:.3,halfHeight:.4,height:2}},{...query,start:[8,0]},{...query,goal:[0,1]},
    {...query,start:[.5,0]},{...query,maxStep:-1},{...query,maxSlope:1.5},{...query,skin:0},{...query,maxExpanded:0},{...query,maxExpanded:4097},
    {...query,startHeight:undefined},{...query,diagonal:true},{...query,excludeBodyIds:'crate'}])
    throws(()=>planPath(world,invalid),/Path query|Invalid path/,JSON.stringify(invalid));
  throws(()=>planPath(world,{...query,excludeBodyIds:['missing']}),TypeError,'unknown exclusions are refused by the world');
  const route=planPath(world,query).path;
  for(const broken of [[],[{cell:[0,0]}],[route[0],route[2]],[{...route[0],extra:1}],[{cell:[9,0],position:[9,0,0]}],'path'])
    throws(()=>validatePath(world,query,broken),/Invalid path|Path query/);
  // A forged height is caught by the ground probe.
  const forged=structuredClone(route);forged[2].position[1]=.1;
  deepEqual((({valid,failedAt,reason})=>({valid,failedAt,reason}))(validatePath(world,query,forged)),{valid:false,failedAt:2,reason:'ground'});
  world.dispose();
  throws(()=>planPath(world,query),/disposed/);
});

test('declared links and weighted areas: random maps agree with the exhaustive oracle, and the route names the links it took',async t=>{
  let state=0x2bad5eed;
  const random=()=>(state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32;
  const pick=list=>list[Math.floor(random()*list.length)];
  const width=6, depth=6, grid={origin:[0,0],cell:1,width,depth};
  const tally={found:0,unreachable:0,start:0,linked:0,rerouted:0,linkDecides:0};
  for(let map=0;map<80;map++){
    const heights=[], boxes=[];
    for(let j=0;j<depth;j++)for(let i=0;i<width;i++){
      // More cliffs than in the plain maps: links matter when walking fails.
      const h=random()<.05?null:pick([0,0,0,0,.2,.2,.2,.9,1.6]);
      heights.push(h);
      if(h!==null)boxes.push(column(`c${i}${j}`,i,j,h));
    }
    const cell=()=>[Math.floor(random()*width),Math.floor(random()*depth)];
    const links=[];
    while(links.length<4){
      const from=cell(), to=cell(), top=heights[to[1]*width+to[0]];
      if(from[0]===to[0]&&from[1]===to[1])continue;
      // One link in four claims a height a hand's breadth off the ground there: it must stay unused.
      links.push({from,to,cost:.5+3*random(),toHeight:top===null?7:random()<.25?top+.1:top});
    }
    const corner=cell(), areas=[{from:corner,to:[Math.min(width-1,corner[0]+2),Math.min(depth-1,corner[1]+1)],factor:1+4*random()}];
    const world=await createWorld(toWorld(boxes));
    try{
      const start=[0,0], goal=[5,5], query={grid,agent,...rules,start,startHeight:heights[0]??0,goal,links,areas};
      const actual=planPath(world,query), reference=oracle(boxes,heights,{width,depth,start,goal,links,areas});
      if(reference.status==='unsupported-or-blocked-start'){ok(['unsupported-start','blocked-start'].includes(actual.status));tally.start++;continue;}
      equal(actual.status,reference.status,'map '+map);
      tally[actual.status]++;
      const plain=planPath(world,{...query,links:[],areas:[]});
      if(plain.status!==actual.status)tally.linkDecides++;
      if(actual.status!=='found')continue;
      ok(Math.abs(actual.cost-reference.cost)<1e-6,`map ${map}: cost ${actual.cost} vs oracle ${reference.cost}`);
      equal(validatePath(world,query,actual.path).valid,true);
      // Every stride is one cell on foot, or a declared link named on its arrival.
      for(let n=1;n<actual.path.length;n++){
        const a=actual.path[n-1].cell, b=actual.path[n], link=links[b.link];
        if(b.link===undefined)equal(Math.abs(a[0]-b.cell[0])+Math.abs(a[1]-b.cell[1]),1);
        else{deepEqual([link.from,link.to],[a,b.cell]);ok(Math.abs(b.position[1]-link.toHeight)<1e-5);}
      }
      if(actual.path.some(step=>step.link!==undefined)){
        tally.linked++;
        // The same route is refused once the link it used is withdrawn or renumbered away.
        throws(()=>validatePath(world,{...query,links:[]},actual.path),/Invalid path waypoint/);
      }
      if(plain.status==='found'&&Math.abs(plain.cost-actual.cost)>1e-6)tally.rerouted++;
    }finally{world.dispose();}
  }
  t.diagnostic(JSON.stringify(tally));
  ok(tally.found>=15&&tally.linked>=8&&tally.linkDecides>=3&&tally.rerouted>=8,JSON.stringify(tally));
  const flat=await fresh(t,toWorld([{id:'floor',min:[-1,-1,-1],max:[6,0,6]}]));
  const base={grid,agent,...rules,start:[0,0],startHeight:0,goal:[5,0]};
  // A heavy area across the straight line is walked around when the detour is cheaper, and through when it is not.
  const wall=factor=>planPath(flat,{...base,areas:[{from:[2,0],to:[3,1],factor}]});
  const about=(value,expected)=>ok(Math.abs(value-expected)<1e-9,value+' vs '+expected);
  about(wall(1).cost,5);
  about(wall(1.5).cost,6); // through: two cells at 1.5
  about(wall(50).cost,9);  // around: four more strides
  ok(wall(50).path.some(step=>step.cell[1]===2)&&!wall(1.5).path.some(step=>step.cell[1]===2));
  for(const bad of [{links:[{from:[0,0],to:[0,0],cost:1,toHeight:0}]},{links:[{from:[0,0],to:[9,0],cost:1,toHeight:0}]},
    {links:[{from:[0,0],to:[1,1],cost:0,toHeight:0}]},{links:[{from:[0,0],to:[1,1],cost:1,toHeight:0,jump:true}]},
    {links:Array(33).fill({from:[0,0],to:[1,1],cost:1,toHeight:0})},{areas:[{from:[2,2],to:[1,2],factor:2}]},
    {areas:[{from:[0,0],to:[1,1],factor:.5}]},{areas:[{from:[0,0],to:[1,1],factor:2,name:'mud'}]}])
    throws(()=>planPath(flat,{...base,...bad}),/Path|Invalid/,JSON.stringify(bad));
});

test('steering is a pure direction: towards the next waypoint, slowing at the goal, standing still before a link',()=>{
  const path=[[0,0],[1,0],[1,1],[4,1]].map(([x,z])=>({cell:[x,z],position:[x,0,z]}));
  deepEqual(steerAlong(path,[0,0,0]),{move:[1,0],target:1,done:false,offPath:0});
  // Within reach of a waypoint the next one is the target; the distance to the stretch is reported.
  const turn=steerAlong(path,[.9,0,.05],{target:1});
  equal(turn.target,2);
  ok(Math.abs(turn.offPath-.1)<1e-12&&turn.move[1]>.99,JSON.stringify(turn));
  const drift=steerAlong(path,[2.5,0,1.4],{target:3});
  ok(Math.abs(drift.offPath-.4)<1e-12&&drift.move[0]>.9&&drift.move[1]<0,JSON.stringify(drift));
  // The last stretch is walked ever more slowly, and the goal ends it.
  ok(Math.abs(Math.hypot(...steerAlong(path,[3.775,0,1],{target:3}).move)-.75)<1e-9);
  equal(Math.hypot(...steerAlong(path,[3.5,0,1],{target:3}).move),1);
  const arrived=steerAlong(path,[3.9,0,1],{target:3});
  deepEqual([arrived.move,arrived.target,arrived.done],[[0,0],3,true]);
  ok(arrived.offPath<1e-12);
  // The target only moves forward: it is the caller's memory of the route, passed back on each call.
  equal(steerAlong(path,[1,0,.5],{target:2}).target,2);
  equal(steerAlong(path,[1,0,.5],{target:3}).target,3);
  const linked=[...path.slice(0,2),{cell:[5,5],position:[5,2,5],link:0}];
  deepEqual(steerAlong(linked,[1,0,0],{target:1}),{move:[0,0],target:2,done:false,offPath:0,link:0});
  for(const bad of [[[],[0,0,0]],[path,[0,0]],[path,[0,NaN,0]],[path,[0,0,0],{reach:0}],[path,[0,0,0],{target:9}]])
    throws(()=>steerAlong(...bad),TypeError);
});
