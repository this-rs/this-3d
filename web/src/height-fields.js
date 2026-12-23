import {placedShape,placedTriangle,shapeDistance} from './convex-distance.js';
import {xyz} from './rigid-admission.js';

// A height field weighs fifty times less than the same ground as triangles, and
// two things are missing from the one of the backend (docs/height-fields.md).
//
// Fields laid side by side make one ground, and it does not know: it takes the
// border of each for an edge that stands out, and throws what rolls towards it,
// up to half a step ahead. So before each step, a solid near a field whose centre
// is not over it is looked at here. The field holds it when its way goes through
// the field, or when what the field has nearest to it is not on its border; of
// any other solid nothing but the border could be met, and the pair is left out.
// A field with an apron knows how the ground goes on: it alone holds what is over
// it, across its border too, and leaves the rest to its neighbours.
//
// And its rays fall between two cells: one in ten of those within a micrometre
// of a line of the grid. A ray at a field is cast here.
const turned=([a,b,c],[x,y,z,w])=>{
  const p=2*(y*c-z*b), q=2*(z*a-x*c), r=2*(x*b-y*a);
  return [a+w*p+(y*r-z*q),b+w*q+(z*p-x*r),c+w*r+(x*q-y*p)];
};
const product=([ax,ay,az,aw],[bx,by,bz,bw])=>[aw*bx+ax*bw+ay*bz-az*by,aw*by-ax*bz+ay*bw+az*bx,aw*bz+ax*by-ay*bx+az*bw,aw*bw-ax*bx-ay*by-az*bz];
const quaternion=({x,y,z,w})=>[x,y,z,w], size=v=>Math.sqrt(v[0]*v[0]+v[1]*v[1]+v[2]*v[2]);
const minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]], dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
// A point this near a border is on it. A solid is looked at from a little further than it reaches.
const EDGE=1e-6, SLACK=.02;

export function createHeightFields(world,R){
  // The fields by handle, the pairs left out of this step, and the parts of the bodies met so far.
  const fields=new Map(), refused=new Map(), known=new WeakMap();
  const {Ball,Capsule,Cuboid,Cylinder,HeightField}=R.ShapeType;
  const shapeOf=collider=>{
    const type=collider.shapeType(), radius=collider.radius(), halfHeight=collider.halfHeight();
    if(type===Ball)return {shape:{kind:'sphere',radius},reach:radius};
    if(type===Capsule)return {shape:{kind:'capsule',radius,halfHeight},reach:radius+halfHeight};
    if(type===Cylinder)return {shape:{kind:'cylinder',radius,halfHeight},reach:Math.sqrt(radius*radius+halfHeight*halfHeight)};
    if(type!==Cuboid)return null;
    const halfExtents=xyz(collider.halfExtents());
    return {shape:{kind:'box',halfExtents},reach:size(halfExtents)};
  };
  const partsOf=body=>{
    let parts=known.get(body);
    if(parts)return parts;
    parts=[];
    for(let part=0;part<body.numColliders();part++){
      const collider=body.collider(part), told=shapeOf(collider);
      if(told)parts.push({handle:collider.handle,...told,at:xyz(collider.translationWrtParent()),turn:quaternion(collider.rotationWrtParent())});
    }
    parts.reach=Math.max(0,...parts.map(({at,reach})=>size(at)+reach));
    known.set(body,parts);
    return parts;
  };
  // The two triangles of each cell of a field between two places, cut as the backend cuts them.
  const triangles=({half,cells:[nx,nz],step,heights,scale,apron},low,high,visit)=>{
    const row=nz+1+2*apron, corner=(i,j)=>[i*step[0]-half[0],heights[(i+apron)*row+j+apron]*scale,j*step[1]-half[1]];
    const from=[0,1].map(k=>Math.max(0,Math.floor((low[k]+half[k])/step[k]))), to=[nx,nz].map((n,k)=>Math.min(n-1,Math.floor((high[k]+half[k])/step[k])));
    for(let i=from[0];i<=to[0];i++)for(let j=from[1];j<=to[1];j++){
      const b=corner(i,j+1), c=corner(i+1,j);
      if(visit(corner(i,j),b,c)||visit(b,corner(i+1,j+1),c))return;
    }
  };
  // Where a ray first meets a field, as a share of its way, and the normal there; all in the frame of the field. The
  // way is taken cell by cell. On which side of an edge the ray goes is told once for the two triangles that share it,
  // by products that are the same to the bit but for their sign: it goes through one of them.
  const first=(field,origin,way)=>{
    const {half,step}=field;
    let from=0, to=1;
    for(const [k,axis] of [[0,0],[2,1]]){
      const [a,b]=[-half[axis]-SLACK,half[axis]+SLACK].map(side=>(side-origin[k])/way[k]);
      if(way[k]===0){if(Math.abs(origin[k])>half[axis])return null;}
      else{from=Math.max(from,Math.min(a,b));to=Math.min(to,Math.max(a,b));}
    }
    if(!(from<=to))return null;
    const along=1/Math.max(Math.abs(way[0])/step[0],Math.abs(way[2])/step[1],1/(to-from+1));
    let best=null;
    const visit=(a,b,c)=>{
      const [p,q,r]=[minus(a,origin),minus(b,origin),minus(c,origin)], u=dot(way,cross(q,r)), v=dot(way,cross(r,p)), w=dot(way,cross(p,q));
      if((u<0||v<0||w<0)&&(u>0||v>0||w>0))return;
      const normal=cross(minus(b,a),minus(c,a)), facing=dot(normal,way);
      if(facing===0)return;
      const share=dot(normal,p)/facing;
      if(share>=0&&share<=1&&!(share>=best?.share))best={share,normal};
    };
    for(let at=from;at<=to&&!best;at+=along){
      const [a,b]=[at,Math.min(to,at+along)].map(share=>[origin[0]+way[0]*share,origin[2]+way[2]*share]);
      triangles(field,[0,1].map(k=>Math.min(a[k],b[k])-EDGE),[0,1].map(k=>Math.max(a[k],b[k])+EDGE),visit);
    }
    return best;
  };
  // Whether anything but the border of the field could hold this solid within the step. All in the frame of the field.
  const holds=(field,{shape,reach},centre,turn,way)=>{
    if(first(field,centre,way))return true;
    if(reach<=field.within)return false;
    const near=2*reach+SLACK, placed=placedShape(shape,centre,turn), {half}=field;
    let best=null, within=false;
    triangles(field,[centre[0]-near,centre[2]-near],[centre[0]+near,centre[2]+near],(a,b,c)=>{
      const met=shapeDistance(placed,placedTriangle(a,b,c));
      within||=!met;
      if(met&&!(met.distance>=best?.distance))best=met;
      return within;
    });
    return within||best!==null&&Math.abs(best.points[1][0])<half[0]-EDGE&&Math.abs(best.points[1][2])<half[1]-EDGE;
  };
  return {
    // Any collider of the world: noted if it is a height field, which may go on for `apron` cells on every side.
    note(collider,apron=0){
      if(collider.shapeType()!==HeightField)return;
      collider.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS);
      const rows=collider.heightfieldNRows(), columns=collider.heightfieldNCols(), scale=collider.heightfieldScale(), {y}=scale, turn=quaternion(collider.rotation());
      const [nx,nz]=[columns,rows].map(n=>n-2*apron), step=[scale.x/columns,scale.z/rows], [x,z]=[nx*step[0],nz*step[1]];
      let heights;
      // Taken from the backend when something first comes near: most of the ground of a world is never asked about.
      const field={collider,apron,at:xyz(collider.translation()),turn,back:[-turn[0],-turn[1],-turn[2],turn[3]],half:[x/2,z/2],scale:y,cells:[nx,nz],step,get heights(){return heights??=collider.heightfieldHeights();}};
      // How far the apron goes, at least and at most.
      field.within=apron*Math.min(...step);field.beyond=apron*Math.max(...step);
      // How far the field goes from its centre along x and z of the world.
      field.straight=turn[3]===1;
      field.spread=field.straight?[x/2,z/2]:Array(2).fill(size([x/2,field.heights.reduce((most,v)=>Math.max(most,Math.abs(v)),0)*y,z/2]));
      fields.set(collider.handle,field);
    },
    forget(handle){fields.delete(handle);},
    // The frame of the world is somewhere else: so are they.
    moved(){for(const field of fields.values())field.at=xyz(field.collider.translation());},
    start(){refused.clear();},
    // An awake body before a step: which fields may not hold which of its parts.
    watch(body){
      if(!fields.size)return;
      const {x,y,z}=body.translation();
      let parts, velocity, far, turn;
      for(const field of fields.values()){
        const out=[Math.abs(x-field.at[0])-field.spread[0],Math.abs(z-field.at[2])-field.spread[1]];
        parts??=partsOf(body);
        if(field.straight&&Math.max(...out)<-parts.reach)continue;
        if(!velocity){velocity=xyz(body.linvel());far=parts.reach+size(velocity)*world.timestep+SLACK;}
        if(Math.max(...out)>far+field.beyond)continue;
        turn??=quaternion(body.rotation());
        const from=turned([x-field.at[0],y-field.at[1],z-field.at[2]],field.back), way=turned(velocity.map(v=>v*world.timestep),field.back);
        for(const part of parts){
          const local=turned(turned(part.at,turn),field.back), centre=from.map((v,k)=>v+local[k]);
          if(Math.abs(centre[0])<=field.half[0]&&Math.abs(centre[2])<=field.half[1])continue;
          if(holds(field,part,centre,product(field.back,product(turn,part.turn)),way))continue;
          const {handle}=field.collider;
          if(!refused.has(handle))refused.set(handle,new Set());
          refused.get(handle).add(part.handle);
        }
      }
    },
    get refuses(){return refused.size>0;},
    leaves:(one,other)=>refused.get(one)?.has(other)===true||refused.get(other)?.has(one)===true,
    has:handle=>fields.has(handle),
    get size(){return fields.size;},
    // Where a ray meets one field, or the first of them all: how far, and the way the ground faces there.
    ray(handle,origin,direction,most){
      const field=fields.get(handle), met=first(field,turned(minus(origin,field.at),field.back),turned(direction.map(v=>v*most),field.back));
      if(!met)return null;
      const length=size(met.normal);
      return {collider:field.collider,distance:met.share*most,normal:turned(met.normal.map(v=>v/length),field.turn)};
    },
    firstOnRay(origin,direction,most,skips){
      let best=null;
      for(const [handle,{collider,at,spread}] of fields){
        if(skips?.(collider))continue;
        const out=[0,2].some((k,axis)=>Math.max(origin[k],origin[k]+direction[k]*most)<at[k]-spread[axis]||Math.min(origin[k],origin[k]+direction[k]*most)>at[k]+spread[axis]);
        const met=out?null:this.ray(handle,origin,direction,best?.distance??most);
        if(met&&!(met.distance>=best?.distance))best=met;
      }
      return best;
    },
  };
}
