// When a convex shape on its way first touches one that stays where it is, in
// double precision. Between two convex shapes the gap along the direction that
// parts them best can only close as fast as the motion goes that way: going on
// by that much is never too far, and each look starts nearer than the last. The
// steps shorten twice as fast every time, and end on the touch.
import {shapeDistance} from './convex-distance.js';

/** Two solids this near touch, in metres. */
export const TOUCH=1e-9;
const LOOKS=512;
const plus=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]], minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]], times=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2], cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
/** The unit quaternion of a rotation vector: its direction is the axis, its length the angle. */
export function turnOf(vector){
  const angle=Math.hypot(...vector), s=angle>1e-9?Math.sin(angle/2)/angle:.5;
  return [vector[0]*s,vector[1]*s,vector[2]*s,Math.cos(angle/2)];
}
const turned=([x,y,z,w],v)=>{const t=times(cross([x,y,z],v),2);return plus(plus(v,times(t,w)),cross([x,y,z],t));};

/** A placed shape somewhere else: turned about `pivot` by the quaternion `turn`, then carried by `by`. */
export function carried(shape,by,turn,pivot){
  if(!turn)return {...shape,centre:plus(shape.centre,by),support:d=>plus(shape.support(d),by)};
  const back=[-turn[0],-turn[1],-turn[2],turn[3]], place=p=>plus(plus(turned(turn,minus(p,pivot)),pivot),by);
  return {...shape,centre:place(shape.centre),support:d=>place(shape.support(turned(back,d)))};
}

// What a look tells when it is the last: a shape without a radius that has
// arrived has no direction left to part it, so the one before is kept.
const arrived=(share,met,last,round)=>{
  const told=met&&(round||!last)?met:last??met;
  return {share,normal:told?.normal??null,point:told?.points[1]??null};
};

/**
 * The share of `motion`, up to `most`, at which `moving` first touches `still`:
 * `{share, normal, point}`, the normal from the one that moves to the other and
 * the point on the other; `{share: 0, initial: true}` when they touch at the
 * start; null when they do not meet.
 */
export function castAlong(moving,still,motion,most=1){
  const round=moving.radius+still.radius>1e-6;
  let share=0, last=null;
  for(let i=0;i<LOOKS;i++){
    const met=shapeDistance(i?carried(moving,times(motion,share)):moving,still);
    if(!met||met.distance<=TOUCH)return i?arrived(share,met,last,round):{share:0,initial:true};
    const closing=dot(motion,met.normal);
    if(!(closing>0))return null;
    share+=met.distance/closing;
    if(!(share<=most))return null;
    last=met;
  }
  return arrived(share,null,last,round);
}

/**
 * The same for a shape that also turns about `pivot`, by the rotation vector
 * `turn` over the whole motion, at a steady pace. A point of it leaves the
 * straight line of its present velocity by half the square of the angle times
 * its distance to the pivot at most, and the step allows for that.
 */
export function castTurning(moving,still,motion,turn,pivot,reach,most=1){
  const round=moving.radius+still.radius>1e-6, bend=dot(turn,turn)*reach/2;
  let share=0, last=null;
  for(let i=0;i<LOOKS;i++){
    const at=i?carried(moving,times(motion,share),turnOf(times(turn,share)),pivot):moving, met=shapeDistance(at,still);
    if(!met||met.distance<=TOUCH)return i?arrived(share,met,last,round):{share:0,initial:true};
    const {distance:gap,normal}=met, hinge=plus(pivot,times(motion,share)), lever=cross(normal,turn), closing=dot(normal,motion);
    // How much of the gap may be gone after going on by h: never less than what is gone, and curved upwards.
    const reaches=direction=>dot(direction,minus(at.support(direction),hinge)), here=reaches(normal);
    const gone=h=>h*closing+reaches(plus(normal,times(lever,h)))-here+bend*h*h;
    let low=0, high=most-share, before=0, after=gone(high);
    if(after<=gap)return null;
    for(let k=0;k<24&&high-low>1e-15;k++){
      // The chord of a curve that bends upwards lies above it: its answer is on the safe side. The middle closes in from the other.
      const chord=low+(gap-before)*(high-low)/(after-before), told=gone(chord);
      if(told<=gap&&chord>low){low=chord;before=told;}
      if(gap-before<=1e-3*gap)break;
      const middle=(low+high)/2, value=gone(middle);
      if(value<=gap){low=middle;before=value;}else{high=middle;after=value;}
    }
    last=met;
    // No way on: they are as near as can be told, or slide on one another without end.
    if(!(low>0))return arrived(share,null,last,round);
    share+=low;
  }
  return arrived(share,null,last,round);
}
