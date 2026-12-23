import {point,xyz} from './rigid-admission.js';

// The backend sweeps fast bodies itself, after the solver, and leaves them for
// the rest of the step where they meet something. That holds what becomes fast
// within the step. But it leaves a cylinder at every inner edge of a sheet of
// triangles that it slides or rolls over: a third of its way and more was lost
// (docs/physics-velocity-limit.md); and it lets one through a field of heights.
// So the sheets and the fields near a cylinder are taken out of its sweep, and
// hold it here.
//
// Where its centre is heading, a sheet is one plane, whatever its edges. How far
// the cylinder reaches past that plane, before and after the step, has a closed
// form, and says whether it is left where it touched it.
const minus=(a,b)=>a.map((v,k)=>v-b[k]), dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], size=v=>Math.sqrt(dot(v,v));
const turned=([a,b,c],[x,y,z,w])=>{
  const p=2*(y*c-z*b), q=2*(z*a-x*c), r=2*(x*b-y*a);
  return [a+w*p+(y*r-z*q),b+w*q+(z*p-x*r),c+w*r+(x*q-y*p)];
};
// The place of a body, and a point given in its frame, carried by it.
const placeOf=body=>{const {x,y,z,w}=body.rotation();return {at:xyz(body.translation()),turn:[x,y,z,w]};};
const carried=(local,{at,turn})=>turned(local,turn).map((v,k)=>at[k]+v);

/** `fields`: the height fields of this world (height-fields.js), which cast their rays themselves. */
export function createCylinderHold(world,R,fields){
  // The sheets by handle, those of them that a kinematic body moves, and the
  // cylinders of the bodies awake in this step.
  const sheets=new Map(), decks=new Set(), rolling=new Map();
  // The backend asks a host twice about a pair in a step, before the contacts
  // and before its sweep: the second answer is no. A sheet that was too far for
  // the first question is swept by the backend, as anything first met is.
  const hooks={filterContactPair:(first,second)=>{
    const cylinder=rolling.get(first)??rolling.get(second), other=cylinder?.collider.handle===first?second:first;
    if(cylinder&&sheets.has(other)){
      if(cylinder.asked.has(other))return null;
      cylinder.asked.add(other);
    }
    return R.SolverFlags.COMPUTE_IMPULSE;
  },filterIntersectionPair:()=>true};
  // Where a way first meets a sheet, in lengths of that way, unless it comes from behind: from there one stops nothing.
  const look=({collider,field},start,way,most)=>{
    if(field){
      const met=fields.ray(collider.handle,start,way,most);
      return met&&dot(way,met.normal)<0?met:null;
    }
    const hit=collider.castRayAndGetNormal(new R.Ray(point(start),point(way)),most,false);
    return hit&&hit.featureId===0?{distance:hit.timeOfImpact,normal:xyz(hit.normal)}:null;
  };
  // The share of its way after which a cylinder is left at a sheet, or null.
  const shareOf=({radius,halfHeight,core},sheet,start,way,axis)=>{
    const cut=core/2, hit=look(sheet,start,way,1+(radius+halfHeight)/cut);
    if(!hit)return null;
    const {normal,distance}=hit, closing=-dot(way,normal), upright=Math.abs(dot(normal,axis)), flat=Math.sqrt(Math.max(0,1-upright*upright));
    const reach=halfHeight*upright+radius*flat, before=reach-distance*closing, after=before+closing, sunk=cut*(upright+flat);
    // One that comes at the sheet may not enter it. One that touched it already goes along it, and may sink in it a
    // little, or its edges would stop it again; one that has turned into it goes on, but its core stays out.
    const most=before<0&&closing>=core?0:before<=sunk&&closing>=cut?sunk:reach-core;
    return after>most?Math.min(1,Math.max(0,-before/closing)):null;
  };
  return {
    // Any collider of the world: noted if it is a sheet, or a field.
    note(collider){
      const field=collider.shapeType()===R.ShapeType.HeightField;
      if(!field&&collider.shapeType()!==R.ShapeType.TriMesh)return;
      const body=collider.parent(), sheet={collider,field,body:body?.isKinematic()?body:null,before:null};
      this.forget(collider.handle);
      sheets.set(collider.handle,sheet);
      if(sheet.body)decks.add(sheet);
    },
    forget(handle){decks.delete(sheets.get(handle));sheets.delete(handle);},
    // The cylinders among the parts of a dynamic body, or null. The backend asks about their pairs from now on.
    take(body){
      const cylinders=[];
      for(let part=0;part<body.numColliders();part++){
        const collider=body.collider(part);
        if(collider.shapeType()!==R.ShapeType.Cylinder)continue;
        collider.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS);
        // Its core: half its thinnest half-dimension about its centre.
        const radius=collider.radius(), halfHeight=collider.halfHeight(), local=xyz(collider.translationWrtParent());
        cylinders.push({body,collider,radius,halfHeight,core:Math.min(radius,halfHeight)/2,local:local.some(Boolean)?local:null,from:null,asked:new Set()});
      }
      return cylinders.length?cylinders:null;
    },
    // Before a step: where the cylinders of an awake body leave from, then where the decks do.
    watch(cylinders){
      if(!sheets.size)return;
      for(const cylinder of cylinders){
        const {body,local,asked,collider}=cylinder;
        cylinder.from=local?carried(local,placeOf(body)):xyz(body.translation());asked.clear();
        rolling.set(collider.handle,cylinder);
      }
    },
    start(){if(rolling.size)for(const deck of decks)deck.before=placeOf(deck.body);},
    get hooks(){return rolling.size?hooks:undefined;},
    // After it. True when a body was left behind: the queries of the backend still have it where it would have gone.
    hold(){
      const held=new Map();
      for(const cylinder of rolling.values()){
        if(!cylinder.asked.size)continue;
        const {body,collider,core,from}=cylinder, to=xyz(collider.translation());
        let axis=null;
        for(const handle of cylinder.asked){
          const sheet=sheets.get(handle), {body:deck,before}=sheet;
          // From where a deck has carried the point that the cylinder left.
          const start=deck?carried(turned(minus(from,before.at),before.turn.map((v,k)=>k<3?-v:v)),placeOf(deck)):from, way=minus(to,start);
          if(!(size(way)>core/2))continue;
          if(!axis){const {x,y,z,w}=collider.rotation();axis=turned([0,1,0],[x,y,z,w]);}
          const share=shareOf(cylinder,sheet,start,way,axis);
          if(share!==null&&!(share>=held.get(body)?.share))held.set(body,{share,back:start.map((v,k)=>v+way[k]*share-to[k])});
        }
      }
      rolling.clear();
      for(const [body,{back}] of held)body.setTranslation(point(xyz(body.translation()).map((v,k)=>v+back[k])),false);
      return held.size>0;
    },
  };
}
