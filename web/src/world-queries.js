// What a world answers about its solids at the committed tick: rays, overlaps,
// sweeps, touching pairs. Nothing here writes to the world.
//
// Every solid is read as the document names it, at the pose the physics holds:
// a sphere, a capsule, a box, a cylinder, a hull, the parts of a compound, the
// capsule of an actor, the triangles of a surface. Distances and first touches
// are computed on those, in double precision (convex-distance.js,
// convex-cast.js); a ray is cast by the backend. Two trees, of what can move
// and of what cannot, tell which solids are worth looking at.
import {STANDING_GAP} from './actor-motion.js';
import {createBoxTree,entry as meetsOnTheWay} from './box-tree.js';
import {TOUCH,carried,castAlong,castTurning,turnOf} from './convex-cast.js';
import {placedShape,placedTriangle,shapeDistance} from './convex-distance.js';
import {indexMesh} from './mesh-index.js';
import {boundsOf,sweepPairs} from './pair-sweep.js';
import {FLAT_GROUND} from './physics.js';
import {isRotation,validateCollisionGroups,validateRigidShape} from './rigid-admission.js';
import {boxOfSurface,indexHeights,trianglesOf} from './surfaces.js';
import {BODY_MODES,finite,int,list,object,vec} from './world-document.js';

const QUERY_LIMIT=10_000, MAX_TOUCHING_MARGIN=.1, MAX_MESH_TRIANGLES=1024, MAX_TURN=2*Math.PI;
// Two targets no further apart than this along a sweep are met together: the first in the order answers.
const TIE=1e-6;
// The backend casts rays in single precision: a solid is looked at when the ray passes this near its bounds.
const RAY_PAD=.05;
// Rays are the backend's, in single precision: this much, for each metre to the
// furthest number of it, is what it may leave between two faces of one plane
// (measured, for a ray up to sixty degrees off their normal).
const RAY_TIE=2.5e-7;
const CARRIED=1e-6;
const FAMILIES=['bodies','actors','limbs','terrain'], NO_TURN=[0,0,0,1], EVERY=[0xffff,0xffff];
const xyz=({x,y,z})=>[x,y,z], pt=([x,y,z])=>({x,y,z});
const plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]], minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]], times=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]], dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const turned=([x,y,z,w],v)=>{const t=times(cross([x,y,z],v),2);return plus(plus(v,times(t,w)),cross([x,y,z],t));};
const product=([ax,ay,az,aw],[bx,by,bz,bw])=>[aw*bx+ax*bw+ay*bz-az*by,aw*by-ax*bz+ay*bw+az*bx,aw*bz+ax*by-ay*bx+az*bw,aw*bw-ax*bx-ay*by-az*bz];
const boxOf=points=>[[0,1,2].map(k=>Math.min(...points.map(p=>p[k]))),[0,1,2].map(k=>Math.max(...points.map(p=>p[k])))];
const joined=boxes=>[[0,1,2].map(k=>Math.min(...boxes.map(box=>box[0][k]))),[0,1,2].map(k=>Math.max(...boxes.map(box=>box[1][k])))];
const apart=(a,b)=>a[0][0]>b[1][0]||a[1][0]<b[0][0]||a[0][1]>b[1][1]||a[1][1]<b[0][1]||a[0][2]>b[1][2]||a[1][2]<b[0][2];
/** The flat ground as what it is for a query: a surface, twelve triangles. */
const slab=()=>{
  const [x,y,z]=FLAT_GROUND.halfExtents, corners=[];
  for(let i=0;i<8;i++)corners.push(i&1?x:-x,i&2?0:-2*y,i&4?z:-z);
  return indexMesh(corners,[0,4,6,0,6,2,1,3,7,1,7,5,0,1,5,0,5,4,2,6,7,2,7,3,0,2,3,0,3,1,4,5,7,4,7,6]);
};

/** A closed surface as a volume: every edge has a triangle on either side, facing the same way round. */
function readMesh({vertices,triangles},label){
  const bad=why=>new TypeError('Invalid world '+label+' mesh: '+why);
  if(!Array.isArray(vertices)||!Array.isArray(triangles)||vertices.length<12||vertices.length%3||vertices.length>3*MAX_MESH_TRIANGLES||!vertices.every(v=>finite(v,-QUERY_LIMIT,QUERY_LIMIT))||
     triangles.length<12||triangles.length%3||triangles.length>3*MAX_MESH_TRIANGLES||!triangles.every(i=>int(i,0,vertices.length/3-1)))throw bad('expected 4 to '+MAX_MESH_TRIANGLES+' triangles');
  const sides=new Set();
  for(let t=0;t<triangles.length;t+=3)for(let k=0;k<3;k++){
    const side=triangles[t+k]+' '+triangles[t+(k+1)%3];
    if(triangles[t+k]===triangles[t+(k+1)%3]||sides.has(side))throw bad('two triangles run along one side the same way');
    sides.add(side);
  }
  for(const side of sides)if(!sides.has(side.split(' ').reverse().join(' ')))throw bad('it is not closed');
  const corner=i=>[vertices[3*i],vertices[3*i+1],vertices[3*i+2]];
  return Array.from({length:triangles.length/3},(_,t)=>[0,1,2].map(k=>corner(triangles[3*t+k])));
}
// How many times a closed surface winds around a point, from the solid angle of each triangle: 0 outside.
function windings(faces,p){
  let sum=0;
  for(const face of faces){
    const [a,b,c]=face.map(v=>minus(v,p)), [x,y,z]=[a,b,c].map(v=>Math.hypot(...v));
    sum+=2*Math.atan2(dot(a,cross(b,c)),x*y*z+dot(a,b)*z+dot(b,c)*x+dot(c,a)*y);
  }
  return Math.round(sum/(4*Math.PI));
}

/**
 * `world` is the physics. `bodyIds()` lists the bodies it may hold by ID,
 * `authored(id)` tells what the document says of one, `actorIds` lists the
 * actors by ID, `surfaces` holds what they were read as, `limbsOf(id)` lists
 * the shapes that an actor has for queries.
 */
export function createWorldQueries({world,terrain,surfaces=new Map(),actorIds,bodyIds,authored,limbsOf=()=>[],tickNow,live}){
  const {R}=world, known=new Map();
  const none=()=>Object.assign([],{tree:createBoxTree([])});
  let tick=-1, targets=[], solids=[], still=none(), moving=none(), ground, frame=world.origin;

  // --- The solids of the tick, in the one order: bodies by ID, actors by ID, the ground.
  const poseOf=collider=>{const {x,y,z,w}=collider.rotation();return {position:xyz(collider.translation()),rotation:[x,y,z,w]};};
  const place=solid=>{
    Object.assign(solid,poseOf(solid.collider));
    if(solid.shape.kind==='surface')return lay(solid);
    if(solid.resizes)solid.shape={kind:'box',halfExtents:xyz(solid.collider.halfExtents())};
    // Written in place: the trees hold these very boxes.
    const [low,high]=boundsOf(solid.shape,solid.position,solid.rotation);
    for(let k=0;k<3;k++){solid.box[0][k]=low[k];solid.box[1][k]=high[k];}
    solid.placed=null;
  };
  // Triangles that stand somewhere: whoever asks what lies near is answered from there. The box asked for is widened by
  // more than carrying it there may round.
  const standing=(index,where)=>({near(from,to,visit){
    const at=where();
    index().near(from.map((v,k)=>v-at[k]-CARRIED),to.map((v,k)=>v-at[k]+CARRIED),(a,b,c)=>visit(plus(at,a),plus(at,b),plus(at,c)));
  }});
  // The triangles of a surface are turned once, sorted when first asked for, and stay as they are wherever it stands. A
  // grid of heights that is not turned needs neither.
  const lay=solid=>{
    if(!solid.mesh){
      const surface=surfaces.get(solid.shape.surface), straight=NO_TURN.every((v,k)=>solid.rotation[k]===v);
      let index, sort;
      if(straight)solid.reaches=boxOfSurface(surface);
      if(straight&&surface.kind==='heights')index=indexHeights(surface);
      else{
        const {vertices,triangles}=trianglesOf(surface), at=straight?vertices:new Float64Array(vertices.length), low=[Infinity,Infinity,Infinity], high=low.map(v=>-v);
        if(!straight){
          for(let i=0;i<vertices.length;i+=3){
            const corner=turned(solid.rotation,[vertices[i],vertices[i+1],vertices[i+2]]);
            for(let k=0;k<3;k++){at[i+k]=corner[k];low[k]=Math.min(low[k],corner[k]);high[k]=Math.max(high[k],corner[k]);}
          }
          solid.reaches=[low,high];
        }
        sort=()=>indexMesh(at,triangles);
      }
      solid.mesh=standing(()=>index??=sort(),()=>solid.position);
    }
    solid.box.forEach((corner,i)=>{for(let k=0;k<3;k++)corner[k]=solid.reaches[i][k]+solid.position[k];});
  };
  const describe=(kind,id,body)=>{
    if(kind==='actor')return {kind,id,body,moves:true,parts:[{kind,id,part:0,groups:EVERY,collider:body.collider,shape:{kind:'capsule',radius:body.collider.radius(),halfHeight:body.collider.halfHeight()}}]};
    const {mode,shape,resizeBox,collisionGroups=EVERY}=authored(id);
    return {kind,id,mode,body,moves:mode!=='fixed'||resizeBox===true,parts:Array.from({length:body.numColliders()},(_,part)=>
      ({kind,id,mode,part,groups:collisionGroups,collider:body.collider(part),resizes:resizeBox===true,shape:shape.kind==='compound'?shape.parts[part].shape:shape}))};
  };
  const collect=()=>{
    live();
    if(tick===tickNow())return;
    const present=[];
    // Once the frame is somewhere else, so is everything in it.
    let changed=frame!==world.origin;
    const everywhere=changed;
    frame=world.origin;
    const seen=(kind,id,body)=>{
      const key=kind+id, was=known.get(key);
      if(was?.body===body){if(was.moves||everywhere)was.parts.forEach(place);present.push(was);return;}
      const target=describe(kind,id,body);
      for(const solid of target.parts){solid.box=[[0,0,0],[0,0,0]];solid.target=target;place(solid);}
      known.set(key,target);present.push(target);changed=true;
    };
    for(const id of bodyIds()){
      const body=world.props.get(id)?.body;
      if(body&&authored(id).sensor!==true)seen('body',id,body);
    }
    for(const id of actorIds){const pet=world.pets.get(id);if(pet)seen('actor',id,pet);}
    if(changed||present.length!==targets.length){
      targets=present;
      for(const [key,target] of known)if(!present.includes(target))known.delete(key);
      targets.forEach((target,rank)=>{target.rank=rank;});
      solids=targets.flatMap(target=>target.parts);
      still=solids.filter(solid=>!solid.target.moves);moving=solids.filter(solid=>solid.target.moves);
      still.tree=createBoxTree(still.map(solid=>solid.box));moving.tree=createBoxTree(moving.map(solid=>solid.box));
    }else moving.tree.refit();
    tick=tickNow();
  };
  const placedOf=solid=>solid.placed??=placedShape(solid.shape,solid.position,solid.rotation);
  const groundOf=()=>{
    if(!ground){
      const index=terrain?indexMesh(terrain.vertices,terrain.triangles):slab();
      ground={kind:'terrain',id:'ground',target:{rank:Infinity},part:0,groups:EVERY,collider:world.floorCollider,mesh:standing(()=>index,()=>world.origin.map(v=>-v||0))};
    }
    return ground;
  };

  // --- Which solids a query reads.
  function readFilters(query){
    const {mode,excludeBodyIds=[],targets:chosen,excludeActorIds,collisionGroups,limbPoses}=query;
    if(mode!==undefined&&!BODY_MODES.includes(mode))throw new TypeError('Invalid world collider query mode');
    const out=new Set(), actorsOut=new Set();
    for(const id of list(excludeBodyIds,256,'world collider query exclusions')){
      if(!authored(id)||out.has(id))throw new TypeError('Invalid or duplicate collider query exclusion');
      out.add(id);
    }
    let families=null;
    if(chosen===undefined){
      if(excludeActorIds!==undefined)throw new TypeError('Collider query actor exclusions need explicit targets');
    }else{
      const names=list(chosen,FAMILIES.length,'world collider query targets');
      if(!names.length||names.some(family=>!FAMILIES.includes(family))||new Set(names).size!==names.length)
        throw new TypeError('Invalid or duplicate collider query target family');
      for(const id of list(excludeActorIds??[],128,'world collider query actor exclusions')){
        if(!actorIds.includes(id)||actorsOut.has(id))throw new TypeError('Invalid or duplicate collider query actor exclusion');
        actorsOut.add(id);
      }
      families=Object.fromEntries(FAMILIES.map(family=>[family,names.includes(family)]));
    }
    if(limbPoses!==undefined&&!families?.limbs)throw new TypeError('Limb poses need limbs among the targets');
    // Both ways, as the solver judges two colliders. A query without groups sees everything, even what meets nothing.
    const layers=validateCollisionGroups(collisionGroups)===undefined?null:collisionGroups;
    const meets=groups=>!layers||(layers[0]&groups[1])!==0&&(groups[0]&layers[1])!==0;
    const reads=({kind,id,mode:own,groups})=>meets(groups)&&
      (kind==='body'?(!families||families.bodies)&&!out.has(id)&&(mode===undefined||mode===own):kind==='actor'?families?.actors===true&&!actorsOut.has(id):families?.terrain===true);
    return {families,reads,limbs:families?.limbs&&meets(EVERY)?readLimbs(limbPoses??{},actorsOut):[]};
  }
  // The limbs of the actors, where the query says that they are or where the document put them: the pose of an
  // animation is the host's to tell. Each is a target of its own.
  function readLimbs(poses,actorsOut){
    if(poses===null||typeof poses!=='object'||Array.isArray(poses)||Object.keys(poses).some(id=>!actorIds.includes(id)))throw new TypeError('Limb poses are told by actor');
    collect();
    const found=[];
    for(const id of actorIds){
      const limbs=limbsOf(id), own=poses[id]??{};
      object(own,limbs.map(limb=>limb.id),'limb poses of '+id);
      const pet=world.pets.get(id);
      if(!pet||actorsOut.has(id))continue;
      const at=xyz(pet.body.translation());
      limbs.forEach((limb,index)=>{
        const {position=[0,0,0],rotation=NO_TURN}=own[limb.id]??limb;
        if(own[limb.id])object(own[limb.id],['position','rotation'],'limb pose');
        if(!vec(position,3,-100,100)||!isRotation(rotation))throw new TypeError('Invalid pose of limb '+limb.id+' of '+id);
        const norm=Math.hypot(...rotation), place=plus(at,position), turn=rotation.map(v=>v/norm);
        found.push({kind:'limb',id,limb:limb.id,part:0,groups:EVERY,target:{rank:targets.length+found.length},shape:limb.shape,position:place,rotation:turn,placed:null,box:boundsOf(limb.shape,place,turn)});
      });
    }
    return found;
  }
  const FILTERS=['mode','excludeBodyIds','targets','excludeActorIds','collisionGroups','limbPoses'];
  // Who was hit. Without families the result keeps its earlier shape.
  const named=(families,{kind,id,limb},body)=>!families?{id,...body}:kind==='body'?{kind,id,...body}:kind==='limb'?{kind,id,limb}:{kind,id};
  const inOrder=(a,b)=>a.target.rank-b.target.rank||a.part-b.part;
  /** The solids whose bounds meet a box, or meet it on its way, in the order of the world. */
  const candidates=({reads,limbs},[low,high],motion)=>{
    collect();
    const found=[];
    for(const solid of limbs){
      const share=motion?meetsOnTheWay(low,high,motion,solid.box[0],solid.box[1]):0;
      if(motion?share>=0:!apart([low,high],solid.box))found.push(motion?{solid,share}:solid);
    }
    for(const group of [still,moving]){
      const visit=(index,share=0)=>{if(reads(group[index]))found.push(motion?{solid:group[index],share}:group[index]);};
      if(motion)group.tree.along(low,high,motion,visit);else group.tree.near(low,high,visit);
    }
    if(reads(groundOf()))found.push(motion?{solid:ground,share:0}:ground);
    return found;
  };

  // --- Rays.
  // A limb has no collider: the ray is a point on its way. One that starts inside is told where it leaves, as any ray is.
  const rayAtLimb=(solid,origin,unit,maxDistance)=>{
    const point=at=>placedShape({kind:'sphere',radius:0},at), to=placedOf(solid), way=times(unit,maxDistance);
    const met=castAlong(point(origin),to,way), hit=(share,normal)=>({distance:share*maxDistance,normal});
    if(!met?.initial)return met&&hit(met.share,met.normal);
    const back=castAlong(point(plus(origin,way)),to,times(way,-1));
    return back&&!back.initial?hit(1-back.share,back.normal):null;
  };
  const raycast=query=>{
    live();
    object(query,['origin','direction','maxDistance',...FILTERS],'world ray');
    const {origin,direction,maxDistance}=query, filters=readFilters(query);
    if(!vec(origin,3,-QUERY_LIMIT,QUERY_LIMIT)||!vec(direction,3,-QUERY_LIMIT,QUERY_LIMIT)||
       !finite(maxDistance,1e-6,QUERY_LIMIT))throw new TypeError('Invalid world ray bounds');
    const length=Math.hypot(...direction);
    if(length<1e-9)throw new TypeError('Degenerate world ray direction');
    const unit=direction.map(value=>value/length);
    const met=[];
    let least=Infinity;
    for(const {solid} of candidates(filters,[origin.map(v=>v-RAY_PAD),origin.map(v=>v+RAY_PAD)],times(unit,maxDistance))){
      const hit=solid.kind==='limb'?rayAtLimb(solid,origin,unit,maxDistance):world.rayAt(solid.collider,origin,unit,maxDistance);
      if(!hit||!finite(hit.distance,0,maxDistance))continue;
      const {distance,normal}=hit, norm=Math.hypot(...normal);
      if(!Number.isFinite(norm)||norm===0)continue;
      least=Math.min(least,distance);
      met.push({solid,distance,normal:normal.map(value=>value/norm)});
    }
    if(!met.length)return undefined;
    // Of those met together, the first in the order of the world: by ID, then by part.
    const tie=RAY_TIE*(1+Math.max(...origin.map(Math.abs))+least);
    const {solid,distance,normal}=met.filter(({distance})=>distance<=least+tie).sort((a,b)=>inOrder(a.solid,b.solid))[0], facing=dot(normal,unit)>0?-1:1;
    return {...named(filters.families,solid),tick:tickNow(),distance,position:origin.map((value,i)=>value+unit[i]*distance),normal:normal.map(value=>facing*value||0)};
  };

  // --- The volume of a query: convex pieces around a centre.
  const piece=(shape,position,rotation)=>({placed:placedShape(shape,position,rotation),box:boundsOf(shape,position,rotation)});
  const reachOf=(pieces,centre)=>Math.max(...pieces.map(({box:[low,high]})=>Math.hypot(...[0,1,2].map(k=>Math.max(Math.abs(low[k]-centre[k]),Math.abs(high[k]-centre[k]))))));
  function readVolume(shape,query,label){
    const {center,rotation=NO_TURN}=query, bad=()=>new TypeError('Invalid world '+label+' bounds');
    if(!vec(center,3,-QUERY_LIMIT,QUERY_LIMIT)||!vec(rotation,4,-2,2)||Math.abs(Math.hypot(...rotation)-1)>1e-6)throw bad();
    const norm=Math.hypot(...rotation), turn=rotation.map(value=>value/norm);
    let pieces, faces;
    if(shape.kind==='mesh'){
      faces=readMesh(shape,label).map(corners=>corners.map(corner=>plus(center,turned(turn,corner))));
      pieces=faces.map(corners=>({placed:placedTriangle(...corners),box:boxOf(corners)}));
    }else if(shape.kind==='sphere'||shape.kind==='capsule'||shape.kind==='box'||shape.kind==='cylinder'){
      const sizes=shape.kind==='box'?shape.halfExtents:shape.kind==='sphere'?[shape.radius]:[shape.radius,shape.halfHeight];
      if(!vec(sizes,{box:3,sphere:1}[shape.kind]??2,.001,QUERY_LIMIT))throw bad();
      pieces=[piece(shape,center,turn)];
    }else{
      const {parts}=validateRigidShape(shape,{fixedConvex:true});
      pieces=parts.map(part=>piece(part.shape,plus(center,turned(turn,part.position??[0,0,0])),product(turn,part.rotation??NO_TURN)));
    }
    return {pieces,center:[...center],rotation:turn,box:joined(pieces.map(({box})=>box)),reach:reachOf(pieces,center),holds:faces&&(p=>windings(faces,p)!==0)};
  }

  // --- Overlaps.
  const touch=(a,b)=>{const met=shapeDistance(a,b);return !met||met.distance<=TOUCH;};
  function overlaps({pieces,box,holds},solid){
    if(solid.mesh){
      let met=false;
      for(const {placed,box:[low,high]} of pieces)if(!met)solid.mesh.near(low,high,(a,b,c)=>{met||=touch(placed,placedTriangle(a,b,c));});
      // A sheet that lies wholly inside a closed volume touches none of its faces.
      if(!met&&holds)solid.mesh.near(box[0],box[1],a=>{met||=holds(a);});
      return met;
    }
    return pieces.some(piece=>!apart(piece.box,solid.box)&&touch(piece.placed,placedOf(solid)))||holds?.(placedOf(solid).centre)===true;
  }
  function overlap(shape,query,label){
    const {maxHits=32}=query, volume=readVolume(shape,query,label);
    if(!int(maxHits,1,256))throw new TypeError('Invalid world '+label+' bounds');
    const filters=readFilters(query), hits=[];
    let truncated=false, last=null;
    for(const solid of candidates(filters,volume.box).sort(inOrder)){
      const again=last?.target===solid.target;
      if(!again&&hits.length===maxHits&&truncated)break;
      if(!overlaps(volume,solid))continue;
      if(again){last.parts.push(solid.part);continue;}
      if(hits.length===maxHits){truncated=true;break;}
      last={target:solid.target,parts:[solid.part]};
      hits.push(named(filters.families,solid,{mode:solid.mode,parts:last.parts}));
    }
    return {tick:tickNow(),hits,truncated};
  }

  // --- Sweeps.
  function readPath({direction,maxDistance,turn},volume,label){
    const bad=()=>new TypeError('Invalid world '+label+' bounds');
    if(turn!==undefined&&(!vec(turn,3,-MAX_TURN,MAX_TURN)||!(Math.hypot(...turn)<=MAX_TURN)||!(Math.hypot(...turn)>=1e-9)))throw bad();
    // A shape that only turns goes nowhere: it has neither a direction nor a distance.
    if(turn!==undefined&&direction===undefined&&maxDistance===undefined)return {motion:[0,0,0],length:0,turn,tie:TIE/(Math.hypot(...turn)*volume.reach)};
    if(!vec(direction,3,-QUERY_LIMIT,QUERY_LIMIT)||!finite(maxDistance,1e-6,QUERY_LIMIT))throw bad();
    const length=Math.hypot(...direction);
    if(length<1e-9)throw new TypeError('Degenerate world '+label+' direction');
    return {motion:direction.map(value=>value/length*maxDistance),length:maxDistance,turn,tie:TIE/(maxDistance+(turn?Math.hypot(...turn)*volume.reach:0))};
  }
  // The first touch of one piece of the volume and one convex shape, at a share of the path no greater than `most`.
  const cast=(piece,target,{motion,turn},volume,most)=>turn?castTurning(piece,target,motion,turn,volume.center,volume.reach,most):castAlong(piece,target,motion,most);
  function firstTouch(volume,path,solid,most){
    let best=null;
    const keep=met=>{if(met&&(!best||met.share<best.share||met.initial))best=met;};
    if(!solid.mesh){
      for(const {placed,box} of volume.pieces){
        if(best?.initial||!path.turn&&meetsOnTheWay(box[0],box[1],path.motion,solid.box[0],solid.box[1])<0)continue;
        keep(cast(placed,placedOf(solid),path,volume,Math.min(most,best?.share??1)));
      }
      if(!best?.initial&&volume.holds?.(placedOf(solid).centre))best={share:0,initial:true};
      return best;
    }
    // Along a surface the way is taken in lengths of about the size of the volume, or a long sweep would look at all of it.
    const [low,high]=path.turn?[volume.center.map(v=>v-volume.reach),volume.center.map(v=>v+volume.reach)]:volume.box;
    const size=Math.max(.5,...high.map((v,k)=>v-low[k])), steps=Math.min(4096,Math.max(1,Math.ceil(path.length/size)));
    for(let step=0;step<steps&&!best;step++){
      const from=step/steps, to=Math.min(most,(step+1)/steps);
      if(from>to)break;
      const [a,b]=[times(path.motion,from),times(path.motion,to)];
      solid.mesh.near(low.map((v,k)=>v+Math.min(a[k],b[k])),high.map((v,k)=>v+Math.max(a[k],b[k])),(p,q,r)=>{
        if(best?.initial)return;
        const target=placedTriangle(p,q,r), box=boxOf([p,q,r]);
        for(const {placed,box:own} of volume.pieces)
          if(!best?.initial&&(path.turn||meetsOnTheWay(own[0],own[1],path.motion,box[0],box[1])>=0))keep(cast(placed,target,path,volume,Math.min(to,best?.share??1)));
        if(step===0&&!best?.initial&&volume.holds?.(p))best={share:0,initial:true};
      });
    }
    return best;
  }
  function sweep(shape,query,label,{all=false,whole=false}={}){
    const {maxHits=32}=query, volume=readVolume(shape,query,label), path=readPath(query,volume,label), filters=readFilters(query);
    if(!int(maxHits,1,256))throw new TypeError('Invalid world '+label+' bounds');
    const bounds=path.turn?[volume.center.map(v=>v-volume.reach),volume.center.map(v=>v+volume.reach)]:volume.box;
    const met=new Map();
    let nearest=1;
    for(const {solid,share} of candidates(filters,bounds,path.motion).sort((a,b)=>a.share-b.share||inOrder(a.solid,b.solid))){
      if(!all&&share>nearest+path.tie)break;
      const hit=firstTouch(volume,path,solid,all?1:Math.min(1,nearest+path.tie));
      if(!hit)continue;
      nearest=Math.min(nearest,hit.share);
      // One line for a target: its nearest part, the first of those met together.
      const was=met.get(solid.target), nearer=was?hit.share-was.hit.share:-1;
      if(!was||nearer<-path.tie||Math.abs(nearer)<=path.tie&&(hit.initial&&!was.hit.initial||hit.initial===was.hit.initial&&solid.part<was.solid.part))met.set(solid.target,{solid,hit});
    }
    const told=({solid,hit:{share,initial=false,normal,point}})=>({...named(filters.families,solid,{mode:solid.mode,part:solid.part}),tick:tickNow(),
      ...(whole?{share}:{}),distance:share*path.length,center:volume.center.map((v,k)=>v+path.motion[k]*share),
      ...(whole?{rotation:path.turn?product(turnOf(times(path.turn,share)),volume.rotation):volume.rotation}:{}),
      // What starts in a solid has no way in: no normal, and no travel even when it leaves.
      initialOverlap:initial,normal:initial?null:normal.map(v=>-v||0),...(whole?{point:initial?null:point}:{})});
    const rows=[...met.values()];
    if(!all){
      const starting=rows.filter(({hit})=>hit.initial), among=starting.length?starting:rows.filter(({hit})=>hit.share<=nearest+path.tie);
      return among.length?told(among.sort((a,b)=>inOrder(a.solid,b.solid))[0]):undefined;
    }
    // Those met together stand in the order of the world.
    const at=({hit})=>hit.initial?-1:Math.round(hit.share/path.tie);
    rows.sort((a,b)=>at(a)-at(b)||inOrder(a.solid,b.solid));
    return {tick:tickNow(),hits:rows.slice(0,maxHits).map(told),truncated:rows.length>maxHits};
  }

  // --- The calls. The first six name their volume; the last three take any.
  const sizes={sphere:['radius'],box:['halfExtents'],capsule:['radius','halfHeight']};
  const named6=(kind,run,extra)=>query=>{
    live();
    const label=kind+' '+(run===overlap?'overlap':'sweep');
    object(query,['center',...(kind==='sphere'?[]:['rotation']),...sizes[kind],...extra,...FILTERS],'world '+label);
    return run({kind,...Object.fromEntries(sizes[kind].map(size=>[size,query[size]]))},query,label);
  };
  const general=(label,run,extra)=>query=>{
    live();
    object(query,['shape','center','rotation',...extra,...FILTERS],'world '+label);
    if(query.shape===null||typeof query.shape!=='object')throw new TypeError('Invalid world '+label+' shape');
    // Read once: a caller that writes to it later has no say in what was asked.
    return run(structuredClone(query.shape),query,label);
  };
  const PATH=['direction','maxDistance'];

  // --- Touching pairs. An actor's capsule stands STANDING_GAP off its support
  // and never rests against anything: for a pair it is in, the margin counts from there.
  const surface=terrain?undefined:{kind:'box',halfExtents:FLAT_GROUND.halfExtents};
  const touching=(query={})=>{
    live();
    object(query,['margin'],'world touching pairs');
    const {margin=.002}=query;
    if(!finite(margin,0,MAX_TOUCHING_MARGIN))throw new RangeError('Touching pairs need a margin of 0 to '+MAX_TOUCHING_MARGIN+' m');
    collect();
    const all=solids.filter(solid=>!solid.mesh).map(({target,shape,position,rotation,collider,kind})=>({rank:target.rank,moves:kind==='actor'||target.mode!=='fixed',reach:margin+(kind==='actor'?STANDING_GAP:0),shape,position,rotation,collider}));
    const under=targets.length, floor=groundOf(), sheets=solids.filter(solid=>solid.mesh).map(({target,mesh})=>({rank:target.rank,near:mesh.near}));
    if(surface)all.push({rank:under,moves:false,reach:margin,shape:surface,...poseOf(floor.collider),collider:floor.collider});
    // What a cylinder or a hull is in, the backend measures; against a sheet of triangles there is no way out to tell.
    const depth=(a,b)=>{
      if(!b)return 0;
      const shapeOf=({shape,collider})=>shape.kind==='box'?new R.Cuboid(...shape.halfExtents):collider.shape;
      const hit=shapeOf(a).contactShape(a.collider.translation(),a.collider.rotation(),shapeOf(b),b.collider.translation(),b.collider.rotation(),0);
      return Math.max(0,-(hit?.distance??0));
    };
    const who=rank=>rank===under?{kind:'terrain',id:'ground'}:{kind:targets[rank].kind,id:targets[rank].id};
    return {tick:tickNow(),margin,pairs:sweepPairs(all,surface?sheets:[...sheets,{rank:under,near:floor.mesh.near}],depth).map(([a,b,distance])=>({a:who(a),b:who(b),distance}))};
  };

  // --- What there is around a place, as numbers: for whoever measures it all himself, many times in a tick.
  // How a solid moves: at so much a second, turning about its centre. What never moves has none.
  const motionOf=({target:{moves,mode,body},kind})=>{
    const own=kind==='actor'?body.body:body;
    if(!moves||mode==='fixed')return {};
    return {velocity:xyz(own.linvel()),spin:xyz(own.angvel()),center:xyz(mode==='dynamic'?own.worldCom():own.translation())};
  };
  const around=query=>{
    live();
    object(query,['center','halfExtents','within','maxTriangles',...FILTERS],'world surroundings');
    const {center,halfExtents,within=0,maxTriangles=65_536}=query, filters=readFilters(query);
    if(!vec(center,3,-QUERY_LIMIT,QUERY_LIMIT)||!vec(halfExtents,3,0,QUERY_LIMIT)||!finite(within,0,1)||!int(maxTriangles,1,1_048_576))throw new TypeError('Invalid world surroundings');
    const low=center.map((v,k)=>v-halfExtents[k]), high=center.map((v,k)=>v+halfExtents[k]), solids=[];
    const found=candidates(filters,[low,high]), had=new Set(found);
    // And those that their present speed would bring there in that time.
    if(within>0)for(const solid of moving){
      const {velocity}=motionOf(solid);
      if(velocity&&!had.has(solid)&&filters.reads(solid)&&!apart([low,high],solid.box.map((corner,far)=>corner.map((at,k)=>at+(far?Math.max(0,velocity[k]*within):Math.min(0,velocity[k]*within))))))found.push(solid);
    }
    let left=maxTriangles;
    for(const solid of found.sort(inOrder)){
      const told={kind:solid.kind,id:solid.id,...(solid.limb?{limb:solid.limb}:{}),part:solid.part};
      if(!solid.mesh){solids.push({...told,shape:structuredClone(solid.shape),position:[...solid.position],rotation:[...solid.rotation],...motionOf(solid)});continue;}
      const corners=[];
      solid.mesh.near(low,high,(a,b,c)=>{if(!apart([low,high],boxOf([a,b,c])))corners.push(...a,...b,...c);});
      if(!corners.length)continue;
      left-=corners.length/9;
      if(left<0)throw new RangeError('More than '+maxTriangles+' triangles around there');
      solids.push({...told,triangles:Float64Array.from(corners)});
    }
    return {tick:tickNow(),solids};
  };

  return {raycast,touching,around,
    overlapSphere:named6('sphere',overlap,['maxHits']),overlapBox:named6('box',overlap,['maxHits']),overlapCapsule:named6('capsule',overlap,['maxHits']),
    sweepSphere:named6('sphere',sweep,PATH),sweepBox:named6('box',sweep,PATH),sweepCapsule:named6('capsule',sweep,PATH),
    overlap:general('overlap',overlap,['maxHits']),
    sweep:general('sweep',(shape,query,label)=>sweep(shape,query,label,{whole:true}),[...PATH,'turn']),
    sweepAll:general('sweep of all',(shape,query,label)=>sweep(shape,query,label,{whole:true,all:true}),[...PATH,'turn','maxHits']),
    /** How many boxes and nodes of the trees were looked at so far. */
    get visits(){return still.tree.visits+moving.tree.visits;}};
}
