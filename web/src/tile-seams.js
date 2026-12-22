import {placedShape,placedTriangle,shapeDistance} from './convex-distance.js';
import {point,xyz} from './rigid-admission.js';

// Height fields laid side by side make one ground, and the backend does not
// know it: it takes the border of each for an edge that stands out, and throws
// what rolls towards it, up to half a step ahead (docs/world-origin.md). A sheet
// of triangles has no such edges, at fifty times the memory.
//
// So before each step, a solid near a height field whose centre is not over it
// is looked at here. The field holds it when its way goes through the field, or
// when what the field has nearest to it is not on its border; of any other
// solid nothing but the border could be met, and the pair is left out.
const minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const turned=([a,b,c],[x,y,z,w])=>{
  const p=2*(y*c-z*b), q=2*(z*a-x*c), r=2*(x*b-y*a);
  return [a+w*p+(y*r-z*q),b+w*q+(z*p-x*r),c+w*r+(x*q-y*p)];
};
const conjugate=([x,y,z,w])=>[-x,-y,-z,w];
const product=([ax,ay,az,aw],[bx,by,bz,bw])=>[aw*bx+ax*bw+ay*bz-az*by,aw*by-ax*bz+ay*bw+az*bx,aw*bz+ax*by-ay*bx+az*bw,aw*bw-ax*bx-ay*by-az*bz];
const quaternion=({x,y,z,w})=>[x,y,z,w];
// A point within this of a border is on it.
const EDGE=1e-6;

export function createTileSeams(world,R){
  const fields=new Map(), refused=new Map(), known=new WeakMap();
  const shapeOf=collider=>{
    const type=collider.shapeType(), {Ball,Capsule,Cuboid,Cylinder}=R.ShapeType;
    if(type===Ball)return [{kind:'sphere',radius:collider.radius()},collider.radius()];
    if(type===Capsule)return [{kind:'capsule',radius:collider.radius(),halfHeight:collider.halfHeight()},collider.radius()+collider.halfHeight()];
    if(type===Cuboid){const halfExtents=xyz(collider.halfExtents());return [{kind:'box',halfExtents},Math.hypot(...halfExtents)];}
    if(type===Cylinder)return [{kind:'cylinder',radius:collider.radius(),halfHeight:collider.halfHeight()},Math.hypot(collider.radius(),collider.halfHeight())];
    return null;
  };
  const partsOf=body=>{
    let parts=known.get(body);
    if(!parts){
      parts=[];
      for(let part=0;part<body.numColliders();part++){
        const collider=body.collider(part), told=shapeOf(collider);
        if(told)parts.push({collider,shape:told[0],reach:told[1],at:xyz(collider.translationWrtParent()),turn:quaternion(collider.rotationWrtParent())});
      }
      known.set(body,parts);
    }
    return parts;
  };
  // Whether anything but the border of the field could hold this solid within the step.
  const holds=(field,{shape,reach},centre,turn,way)=>{
    if(way.some(Boolean)){
      const from=turned(centre,field.turn).map((v,k)=>v+field.at[k]);
      if(field.collider.castRay(new R.Ray(point(from),point(turned(way,field.turn))),1,false)>=0)return true;
    }
    const {half,cells:[nx,nz],step,heights,scale}=field, near=2*reach+.02;
    const from=[0,2].map((k,axis)=>Math.max(0,Math.floor((centre[k]-near+half[axis])/step[axis])));
    const to=[[0,nx],[2,nz]].map(([k,n],axis)=>Math.min(n-1,Math.floor((centre[k]+near+half[axis])/step[axis])));
    const placed=placedShape(shape,centre,turn), corner=(i,j)=>[i*step[0]-half[0],heights[i*(nz+1)+j]*scale,j*step[1]-half[1]];
    let best=null;
    for(let i=from[0];i<=to[0];i++)for(let j=from[1];j<=to[1];j++){
      const b=corner(i,j+1), c=corner(i+1,j);
      for(const triangle of [placedTriangle(corner(i,j),b,c),placedTriangle(b,corner(i+1,j+1),c)]){
        const met=shapeDistance(placed,triangle);
        if(!met)return true;
        if(!best||met.distance<best.distance)best=met;
      }
    }
    return best!==null&&Math.abs(best.points[1][0])<half[0]-EDGE&&Math.abs(best.points[1][2])<half[1]-EDGE;
  };
  const hooks={filterContactPair:(first,second)=>refused.get(first)?.has(second)||refused.get(second)?.has(first)?null:R.SolverFlags.COMPUTE_IMPULSE,filterIntersectionPair:()=>true};
  return {
    // Any collider of the world: noted if it is a height field.
    note(collider){
      if(collider.shapeType()!==R.ShapeType.HeightField)return;
      collider.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS);
      const nz=collider.heightfieldNRows(), nx=collider.heightfieldNCols(), {x,y,z}=collider.heightfieldScale(), turn=quaternion(collider.rotation());
      fields.set(collider.handle,{collider,at:xyz(collider.translation()),turn,back:conjugate(turn),half:[x/2,z/2],reach:Math.hypot(x,z)/2,scale:y,cells:[nx,nz],step:[x/nx,z/nz],heights:collider.heightfieldHeights()});
    },
    forget(handle){fields.delete(handle);},
    get size(){return fields.size;},
    // Before a step: an awake body, where it is and how fast it goes.
    watch(body){
      if(!fields.size)return;
      const at=xyz(body.translation()), parts=partsOf(body);
      let turn, velocity;
      for(const field of fields.values()){
        const from=turned(minus(at,field.at),field.back);
        for(const part of parts){
          // Told from the body: a part of one that is not turned stands in it as in the world.
          const local=part.at.some(Boolean)?turned(turned(part.at,turn??=quaternion(body.rotation())),field.back):part.at;
          const centre=[from[0]+local[0],from[1]+local[1],from[2]+local[2]], out=[Math.abs(centre[0])-field.half[0],Math.abs(centre[2])-field.half[1]];
          if(out[0]<=0&&out[1]<=0)continue;
          velocity??=xyz(body.linvel());
          const way=turned(velocity.map(v=>v*world.timestep),field.back);
          if(Math.max(...out)>part.reach+Math.hypot(...way)+.02)continue;
          if(holds(field,part,centre,product(field.back,product(turn??=quaternion(body.rotation()),part.turn)),way))continue;
          if(!refused.has(field.collider.handle))refused.set(field.collider.handle,new Set());
          refused.get(field.collider.handle).add(part.collider.handle);
        }
      }
    },
    start(){refused.clear();},
    get refusals(){let n=0;for(const set of refused.values())n+=set.size;return n;},
    get hooks(){return refused.size?hooks:undefined;},
  };
}
