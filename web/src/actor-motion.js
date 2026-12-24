// How an actor's upright capsule stands, walks, climbs, is carried, is pushed
// and falls. Contract, reasons and measures: docs/actor-locomotion.md.
//
// A standing actor has its sole on its support: the capsule floats
// STANDING_GAP above the height at which it would touch. A walk keeps a
// smaller distance from everything, so it never grazes the ground it walks on,
// and the ground is then found again straight below. Height comes from that one
// measure and from nothing else. A moving body acts on an actor in two ways
// only: it carries what stands on it, and it pushes what is in its way.
//
// Every distance here comes from the closest point of one collider at a time.
// Rapier's sweeps can be millimetres off, on a large face or when they start at
// the very distance they are asked to keep; and of two colliders met at one
// distance they return the first in their tree, whose order depends on
// everything that moves in the world.

/** Metres between a standing capsule and the height at which it would touch its support. */
export const STANDING_GAP=.02;
/** Metres an actor keeps from everything it does not stand on. Less than the gap, or a walk would graze its own ground. */
export const ACTOR_SKIN=.01;
/** Still standing when this many metres above its standing height. */
export const SUPPORTED=.009;
// An actor no higher than this above the ground, and not rising, is brought back to it.
const HELD=.06;
// An actor found this far into a solid at most stands on it, and is raised at once.
const STEP=.275;
// Height errors below this are left alone: a walk on the flat keeps its height to the bit.
const STILL=1e-4;
// Two heights, or two distances, this close are the same, and no closer than
// single precision tells apart where the actor is: see tick().
const TIE=1e-5;
// Something nearer by no more than this at the end of a motion is slid along, not run into.
const GRAZE=1e-6;
// Blocked: less than this share of the way an unobstructed walk would have gone.
const PROGRESS=.7;
// Things are looked for this far around the capsule, beyond its own motion.
const NEIGHBOUR=.5;
const UP=Object.freeze({x:0,y:1,z:0}),ZERO=Object.freeze({x:0,y:0,z:0});

const plus=(a,b)=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const minus=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
const times=(a,s)=>({x:a.x*s,y:a.y*s,z:a.z*s});
const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
const cross=(a,b)=>({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x});
const size=a=>Math.hypot(a.x,a.y,a.z);
const clamp=(v,low,high)=>Math.min(high,Math.max(low,v));
// v turned by the unit quaternion q.
const turned=(q,v)=>{const u=times(cross(q,v),2);return plus(v,plus(times(u,q.w),cross(q,u)));};

// Whether a kinematic body goes somewhere over the coming step.
function moves(physics,body){
  if(body.bodyType()===physics.R.RigidBodyType.KinematicVelocityBased)return size(body.linvel())>0||size(body.angvel())>0;
  const from=body.translation(),to=body.nextTranslation(),a=body.rotation(),b=body.nextRotation();
  return from.x!==to.x||from.y!==to.y||from.z!==to.z||a.x!==b.x||a.y!==b.y||a.z!==b.z||a.w!==b.w;
}

// What one tick of one actor works with: the capsule and the solid colliders
// within `reach` of it.
function tick(physics,actor,at,reach,filter){
  const own=actor.collider.handle,side=actor.radius+reach,found=[],near=[],{TriMesh,HeightField,Polyline,Compound,Voxels}=physics.R.ShapeType;
  physics.world.collidersWithAabbIntersectingAabb(at,{x:side,y:actor.height+reach,z:side},collider=>{found.push(collider);return true;});
  for(const collider of found){
    if(collider.handle===own||collider.isSensor()||filter&&!filter(collider))continue;
    const type=collider.shapeType(),body=collider.parent(),peer=physics.petOf(collider);
    near.push({collider,peer,asked:[],
      // A solid has one feature near a place and an inside; a mesh is a sheet,
      // with several features and no inside.
      mesh:type===TriMesh||type===HeightField||type===Polyline||type===Compound||type===Voxels,
      // The body that moves it over the coming step, if one does. An actor is
      // not a platform: whoever stands on it is not carried along.
      mover:body?.isKinematic()&&!peer&&moves(physics,body)?body:null});
  }
  near.sort((a,b)=>a.collider.handle-b.collider.handle);
  return {physics,actor,near,half:actor.height-actor.radius-STANDING_GAP,tie:Math.max(TIE,3e-7*Math.max(Math.abs(at.x),Math.abs(at.y),Math.abs(at.z)))};
}

// The point of a collider that is closest to a place, in single precision. Nothing moves while an actor looks for its way, and it looks from
// the same places again and again: three times out of five the answer is there, to the last bit, sign of a zero included.
function closest({collider,asked},x,y,z){
  for(let i=asked.length-1;i>=0;i--){const one=asked[i];if(Object.is(one.y,y)&&Object.is(one.x,x)&&Object.is(one.z,z))return one;}
  const {point,isInside}=collider.projectPoint({x,y,z},false),one={x,y,z,point,isInside};
  asked.push(one);
  return one;
}

// The distance between the capsule at `at` and one collider, and the direction
// straight away from it. Along the axis of the capsule the distance to a solid
// is convex, so its least is at an end unless the solid is beside the axis.
function apart({actor,half},thing,at){
  const x=Math.fround(at.x),z=Math.fround(at.z);
  const from=v=>{
    const y=Math.fround(at.y+v),{point,isInside}=closest(thing,x,y,z),side=isInside&&!thing.mesh?-1:1;
    const away={x:(x-point.x)*side,y:(y-point.y)*side,z:(z-point.z)*side},distance=size(away);
    return {v,gap:distance*side-actor.radius,normal:distance>1e-9?times(away,1/distance):UP,level:clamp(point.y-at.y,-half,half)};
  };
  let low=from(-half);
  if(!half||!thing.mesh&&low.normal.y>=-GRAZE)return low;
  let high=from(half),best=high.gap<low.gap?high:low;
  if(thing.mesh){
    // Each closest point leads to the nearest place of the axis, for the feature
    // it is on. One beside the middle can only hide when both ends have something near.
    const hidden=Math.max(low.gap,high.gap)<Math.hypot(actor.radius+ACTOR_SKIN,half)-actor.radius;
    for(let v of hidden?[low.level,high.level,0]:[low.level,high.level])
      for(let i=0;i<4&&Math.abs(v-low.v)>GRAZE&&Math.abs(v-high.v)>GRAZE;i++){
        const next=from(v);
        if(next.gap<best.gap)best=next;
        if(Math.abs(next.level-v)<GRAZE)break;
        v=next.level;
      }
    return best;
  }
  if(high.normal.y<=GRAZE)return high;
  for(let i=0;i<24&&high.v-low.v>GRAZE;i++){
    const next=from(best.level>low.v&&best.level<high.v&&i%3<2?best.level:(low.v+high.v)/2);
    if(next.gap<best.gap)best=next;
    if(Math.abs(next.normal.y)<1e-5)return next;
    if(next.normal.y<0)low=next;else high=next;
  }
  return best;
}

// A mesh may have something in front of what is closest, so the capsule goes no
// further between two looks at it than this: what it would brush past unseen is
// then less than a millimetre deep, and where it stops is always looked at.
const stride=radius=>Math.sqrt(.008*radius);

// What share of `motion` the capsule can do from `at` before one collider is a
// skin away, and the direction away from it there; null when it never is. The
// distance to a solid is convex in time too: going on as far as the present
// approach allows is never too far.
function meet(t,thing,at,motion){
  const longest=thing.mesh?stride(t.actor.radius)/size(motion):Infinity;
  let share=0,back=null;
  for(let i=0;i<48;i++){
    const {gap,normal}=apart(t,thing,plus(at,times(motion,share))),left=gap-ACTOR_SKIN,closing=-dot(motion,normal);
    if(left<-t.tie&&closing>GRAZE&&share){back={thing,share:share=Math.max(0,share+left/closing),normal};continue;}
    if(back)return back;
    if(left<=t.tie&&closing>GRAZE)return {thing,share,normal};
    if(share>=1||closing<=GRAZE&&!thing.mesh)return null;
    share=Math.min(1,share+Math.min(closing>GRAZE?left/closing:Infinity,Math.max(left/size(motion),longest)));
  }
  return back??{thing,share:0,normal:apart(t,thing,at).normal};
}

// The first thing met on the way. Of several met at once, the one run into most
// squarely, then by the direction it faces: an order that depends on nothing else.
function first(t,at,motion,among=t.near){
  let best=null;
  if(size(motion)<GRAZE)return best;
  for(const thing of among){
    const met=meet(t,thing,at,motion);
    if(!met)continue;
    met.closing=-dot(motion,met.normal);
    if(best){
      const later=met.share-best.share;
      if(later>1e-9)continue;
      if(later>=-1e-9&&(best.closing-met.closing||met.normal.x-best.normal.x||met.normal.y-best.normal.y||met.normal.z-best.normal.z)>=0)continue;
    }
    best=met;
  }
  return best;
}

// How far a sphere at `centre` comes down before it touches one collider, and
// the normal there; or null. As in meet(), on a solid no step goes past the
// touch, and one is enough on a plane. `gap` is negative when it is already in it.
function touch({tie},thing,centre,radius,reach){
  const {mesh}=thing;
  const longest=mesh?stride(radius):Infinity;
  for(let i=0,gap=0;i<48;i++){
    const at={x:centre.x,y:Math.fround(centre.y-gap),z:centre.z},{point,isInside}=closest(thing,at.x,at.y,at.z),side=isInside&&!mesh?-1:1;
    const away=times(minus(at,point),side),distance=size(away),left=distance*side-radius,facing=away.y/distance,here=centre.y-at.y;
    if(facing>1e-4){
      // Near enough, or square on a solid: the last step needs no look.
      if(Math.abs(left)<tie||!mesh&&facing===1&&here+left<=reach)return {gap:here+left/facing,normal:times(away,1/distance)};
    }else if(!mesh||left<0)return null;
    const step=facing>1e-4?left/facing:Infinity;
    if(left>0&&(here>=reach||!mesh&&here+step>reach))return null;
    gap=Math.min(reach,here+(step>0?Math.min(step,Math.max(left,longest)):step));
  }
  return null;
}

// The first thing the foot would come within `skin` of going straight down from
// `at`, within `reach` metres.
function nearest(t,at,reach,skin=0,among=t.near){
  const {actor,half}=t,centre={x:Math.fround(at.x),y:at.y-half,z:Math.fround(at.z)},touched=[];
  for(const thing of among){
    const met=touch(t,thing,centre,actor.radius+skin,reach);
    // Deeper than a step into a solid is in it, not on it.
    if(met&&(thing.mesh||met.gap>=-STEP))touched.push({...met,thing});
  }
  if(touched.length<2)return touched[0]??null;
  const gap=Math.min(...touched.map(met=>met.gap)),level=touched.filter(met=>met.gap<=gap+t.tie);
  // Of supports at one height, the one the foot is square on is stood on, and
  // of those the one that moves: it is about to be the highest, or to carry.
  const square=Math.max(...level.map(met=>met.normal.y)),under=level.filter(met=>met.normal.y===square);
  return {...(under.find(met=>met.thing.mover)??under[0]),gap};
}

// What the capsule would come to rest on if it were lowered from `at`, within
// `reach` metres: the `drop` to the touch (negative when it has to be raised),
// the normal there, and whether an actor stands on it without sliding; or null.
function support(t,at,reach,among){
  const met=nearest(t,at,reach,0,among);
  if(!met)return null;
  const level=Math.hypot(met.normal.x,met.normal.z)<1e-4;
  return {drop:met.gap,normal:level?UP:met.normal,thing:met.thing,
    walkable:met.normal.y>=Math.cos(t.physics.controller.minSlopeSlideAngle())};
}

/** Whether an actor at `at` stands: on ground it could climb, no more than SUPPORTED above its standing height. */
export function isSupported(physics,actor,at,filter){
  const reach=STANDING_GAP+SUPPORTED,below=support(tick(physics,actor,at,reach,filter),at,reach);
  return !!below&&below.normal.y>=Math.cos(physics.controller.maxSlopeClimbAngle());
}

// Go along what is met. `turn` says how a motion goes on after a contact: (what
// is left of it, the normal met) → the motion along it. Where that leads into
// something met before, it follows the edge between the two, unless the edge
// climbs by more than the sine `rise`. It never goes against what was asked, or
// an actor held in a corner would shake. `met` may take over, by returning a place.
function slide(t,from,motion,turn,rise,met){
  let at=from,left=motion,faces=[];
  for(let i=0;i<8&&size(left)>GRAZE;i++){
    const hit=first(t,at,left);
    if(!hit){at=plus(at,left);break;}
    at=plus(at,times(left,hit.share));left=times(left,1-hit.share);
    const taken=met?.(at,left,hit);
    if(taken)return taken;
    const {normal}=hit,slack=size(left)*1e-4,free=move=>faces.every(face=>dot(move,face)>=-slack);
    const before=faces.filter(face=>dot(face,normal)<.9999);
    faces=[...before,normal];
    let on=turn(left,normal);
    if(!free(on))on=before.map(face=>{
      const edge=cross(normal,face),square=dot(edge,edge);
      return square>1e-12?times(edge,dot(left,edge)/square):ZERO;
    }).find(way=>way.y<=rise*size(way)&&free(way)&&dot(way,left)>0)??ZERO;
    left=dot(on,motion)>0?on:ZERO;
  }
  return {at};
}

// What is left of a motion that meets a face: along it,
const along=(left,normal)=>minus(left,times(normal,Math.min(0,dot(left,normal))));
// or along it and level, past a wall that is neither climbed nor slid down.
const past=(left,normal)=>{const side={x:-normal.z,y:0,z:normal.x},flat=dot(side,side);return flat>1e-12?times(side,dot(left,side)/flat):ZERO;};

// Straight down by at most `length`: to standing height above what holds an
// actor, to the skin from what is too steep to.
function lower(t,at,length,among=t.near){
  const beside=nearest(t,at,length,ACTOR_SKIN,among),below=support(t,at,STANDING_GAP+length,among);
  return {x:at.x,y:at.y-Math.max(0,Math.min(length,beside?beside.gap:Infinity,below?.walkable?below.drop-STANDING_GAP:Infinity)),z:at.z};
}

// Move the capsule by what another body does to it. Bodies that are moving
// themselves are elsewhere at the end of the step; everything else stops it,
// except, on the way up, another actor: one that stands on this one follows.
function transport(t,from,motion){
  const still=t.near.filter(thing=>!thing.mover),fixed=still.filter(thing=>!thing.peer);
  const {at}=slide({...t,near:still},from,{x:motion.x,y:0,z:motion.z},past,0);
  return motion.y<0?lower(t,at,-motion.y,still):slide({...t,near:fixed},at,{x:0,y:motion.y,z:0},along,1).at;
}

// Raise or lower a capsule to its standing height on a support it was found to
// have. Under something that leans over it, it is raised along that and so away.
function settle(t,at,below){
  const error=STANDING_GAP-below.drop;
  return Math.abs(error)<=STILL?at:error>0?transport(t,at,{x:0,y:error,z:0}):lower(t,at,-error);
}

// The displacement of a body's point over the coming step.
function pendingMotion(physics,body,point){
  if(body.bodyType()===physics.R.RigidBodyType.KinematicVelocityBased)return times(body.velocityAtPoint(point),physics.world.timestep);
  const from=body.translation(),to=body.nextTranslation(),a=body.rotation(),b=body.nextRotation(),move=minus(to,from);
  if(a.x===b.x&&a.y===b.y&&a.z===b.z&&a.w===b.w)return move;
  // q = b·a⁻¹ turns the arm from the body's origin to the point.
  const q={...plus(minus(times(b,a.w),times(a,b.w)),cross(a,b)),w:a.w*b.w+dot(a,b)},arm=minus(point,from);
  return plus(move,minus(turned(q,arm),arm));
}

// Every moving body that would come closer than the skin takes the actor with
// it along the contact normal. It does not drag it sideways.
function push(t,from,carriers){
  let at=from;
  for(const thing of t.near){
    if(!thing.mover||carriers.includes(thing.mover))continue;
    const motion=pendingMotion(t.physics,thing.mover,at),hit=first(t,at,times(motion,-1),[thing]);
    if(hit)at=transport(t,at,times(hit.normal,dot(motion,hit.normal)*(1-hit.share)));
  }
  return at;
}

// Actors move one after the other against where the others are now. One that
// already moved this tick is also met where it is going, or two actors walking
// at each other would end inside one another.
function clearPeers(t,from,start){
  const {actor}=t;
  let at=from;
  for(const {peer} of t.near){
    if(!peer)continue;
    const now=peer.body.translation(),next=peer.body.nextTranslation();
    if(now.x===next.x&&now.y===next.y&&now.z===next.z)continue;
    const x=at.x-next.x,z=at.z-next.z,flat=Math.hypot(x,z);
    const rise=Math.max(0,Math.abs(at.y-next.y)-(actor.height-actor.radius+peer.height-peer.radius-2*STANDING_GAP));
    const room=actor.radius+peer.radius+ACTOR_SKIN;
    if(flat<1e-6||flat*flat+rise*rise>=room*room)continue;
    const back=Math.sqrt(Math.max(0,room*room-rise*rise))-flat;
    // Never further back than where this tick started: standing still was free.
    const away={x:x/flat,y:0,z:z/flat},own=Math.max(0,-((at.x-start.x)*away.x+(at.z-start.z)*away.z));
    if(own>0)at=transport(t,at,times(away,Math.min(back,own)));
  }
  return at;
}

// A ledge is something too steep to walk up with a place to stand on top:
// raised by the step height, the capsule can advance by the step width and come
// down on something it can climb. The foot goes over it along its contact and
// at the pace of the walk, up the face and round the edge, so the height never
// jumps. Returns the place reached, or null when it is no ledge.
function climb(t,at,left,{normal}){
  const {physics:{controller},actor}=t,steep=Math.cos(controller.maxSlopeClimbAngle()),length=Math.hypot(left.x,left.z);
  if(!controller.autostepEnabled()||normal.y>=steep||normal.y<-.01||length<1e-5)return null;
  const ahead={x:left.x/length,y:0,z:left.z/length},facing=-dot(ahead,normal),tilt=Math.max(0,normal.y);
  if(facing<.01)return null;
  const height=controller.autostepMaxHeight()+ACTOR_SKIN,inwards=times(ahead,controller.autostepMinWidth()+ACTOR_SKIN);
  const free=height*(first(t,at,times(UP,height))?.share??1);
  // Under a lintel the full height may not fit where the ledge itself does.
  const reach=actor.radius+ACTOR_SKIN,off=facing*reach-size(inwards),enough=Math.sqrt(Math.max(0,reach*reach-off*off))-tilt*reach+STANDING_GAP;
  const stands=lift=>{
    const raised=plus(at,times(UP,lift));
    if(first(t,raised,inwards))return false;
    const top=support(t,plus(raised,inwards),lift+STANDING_GAP);
    return !!top&&top.normal.y>=steep&&lift+STANDING_GAP-top.drop>STILL;
  };
  if(!stands(free)&&!(tilt>.02&&enough<free&&stands(enough)))return null;
  const scale=length/Math.hypot(tilt,facing),way={x:ahead.x*tilt*scale,y:facing*scale,z:ahead.z*tilt*scale};
  const over=plus(at,times(way,first(t,at,way)?.share??1)),rise=over.y-at.y;
  // The ground it came from is a whole rise below: only the ledge is nearer.
  const on=support(t,over,STANDING_GAP+rise/2);
  return {at:on?.walkable?settle(t,over,on):over,ledge:true};
}

/**
 * One tick of an actor: `dx`, `dz` are the walk it asks for, `dy` what gravity
 * or a jump adds. Returns where it ends and what the tick was.
 */
export function resolveActorMotion(physics,actor,dx,dy,dz,filter){
  const {controller}=physics,p=actor.body.translation(),walk={x:dx,y:0,z:dz},wanted=dx*dx+dz*dz,snap=controller.snapToGroundDistance()??0;
  const t=tick(physics,actor,p,NEIGHBOUR+Math.hypot(dx,dy,dz),filter),steep=Math.cos(controller.maxSlopeClimbAngle()),rise=Math.sin(controller.maxSlopeClimbAngle());
  // Uphill a walk loses cos² of the slope, so that much less is not an obstacle.
  const uphill=normal=>{const into=dot(walk,normal);return into<0&&normal.y>.5?into*into:0;};
  const obstructed=(at,...normals)=>wanted>1e-10&&(at.x-p.x)*dx+(at.z-p.z)*dz<PROGRESS*(wanted-Math.max(0,...normals.map(uphill)));
  // What a support does to who stands on it: a moving body carries it, an actor
  // that already moved this tick only takes it up or down with it.
  const carry=({drop,thing:{mover,peer}},at)=>{
    if(mover)return {body:mover,motion:pendingMotion(physics,mover,{x:at.x,y:at.y-actor.height-drop+STANDING_GAP,z:at.z})};
    return peer?{motion:{x:0,y:peer.body.nextTranslation().y-peer.body.translation().y,z:0}}:null;
  };
  const finish=(at,carriers,rest)=>{
    // A host may let actors push dynamic bodies: that is one call of Rapier's
    // controller for the walk that was asked, whose movement is not used.
    if(controller.applyImpulsesToDynamicBodies())
      controller.computeColliderMovement(actor.collider,{x:dx,y:dy,z:dz},physics.R.QueryFilterFlags.EXCLUDE_SENSORS,undefined,filter);
    const position=clearPeers(t,push(t,at,carriers),p);
    return {...rest,dy:position.y-p.y,position};
  };
  const onLedge=at=>finish(at,[],{grounded:true,ceilingHit:false,blocked:obstructed(at)});
  const ledge=(at,left,hit)=>climb(t,at,left,hit);

  const here=dy<=0?support(t,p,STANDING_GAP+SUPPORTED):null;
  if(here?.walkable){
    // Up a slope in its plane, down it level: the ground is found again below.
    const walked=slide(t,p,along(walk,here.normal),(left,normal)=>normal.y>=steep?along(left,normal):past(left,normal),rise,ledge),over=walked.at;
    if(walked.ledge)return onLedge(over);
    const there=over===p?here:support(t,over,STANDING_GAP+snap);
    if(there?.walkable){
      const from=carry(here,p),onto=over===p?from:carry(there,over);
      const at=transport(t,settle(t,over,there),{x:from?.motion.x??0,y:onto?.motion.y??0,z:from?.motion.z??0});
      return finish(at,[from?.body,onto?.body],{grounded:true,ceilingHit:false,blocked:obstructed(over,here.normal,there.normal)});
    }
  }

  // In the air, or on something too steep to stand on: the walk and the fall are one motion.
  const level=Math.cos(controller.minSlopeSlideAngle());
  let ceilingHit=false;
  const flown=slide(t,p,{x:dx,y:dy,z:dz},(left,normal)=>{
    if(dy>0&&normal.y<-.15)ceilingHit=true;
    // Landing ends the fall, and the walk goes on.
    if(dy<=0&&normal.y>=level)return along({x:left.x,y:0,z:left.z},normal);
    const on=along(left,normal);
    return dy<=0&&on.y>0&&normal.y<steep?past(left,normal):on;
  },dy<=0?rise:1,dy<=0?ledge:undefined);
  if(flown.ledge)return onLedge(flown.at);
  let {at}=flown;
  if(dy>0)return finish(at,[],{grounded:false,ceilingHit,blocked:obstructed(at)});
  // Ground that falls away by less than the snap distance is followed.
  const held=here||support(t,p,STANDING_GAP+HELD),reach=held&&at.y<=p.y?snap:SUPPORTED,below=support(t,at,STANDING_GAP+reach);
  if(below?.walkable){
    const stood=settle(t,at,below),onto=carry(below,stood);
    return finish(onto?transport(t,stood,onto.motion):stood,[onto?.body],{grounded:true,ceilingHit,blocked:obstructed(at,below.normal)});
  }
  const rest=nearest(t,at,reach,ACTOR_SKIN);
  if(rest&&rest.gap>0)at={x:at.x,y:at.y-rest.gap,z:at.z};
  return finish(at,[],{grounded:!!rest,ceilingHit,blocked:obstructed(at)});
}
