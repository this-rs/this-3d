import * as T from 'three';
import {mergeGeometries,mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js';

// Component drawings use millimetres. Positive z points out of the dial.
export const tau=Math.PI*2;
export function lathe(profile,n=160){
  return new T.LatheGeometry(profile.map(([r,z])=>new T.Vector2(r,z)),n).rotateX(Math.PI/2);
}
export function washer(x,y,inner,r,bottom,top,chamfer=.05,n=64){
  const c=Math.min(chamfer,(top-bottom)*.45,(r-inner)*.45);
  return lathe([[r-c,bottom],[r,bottom+c],[r,top-c],[r-c,top],[inner+c,top],
    [inner,top-c],[inner,bottom+c],[inner+c,bottom],[r-c,bottom]],n).translate(x,y,0);
}
export const torus=(r,t,z,n=144,profile=10)=>new T.TorusGeometry(r,t,profile,n).translate(0,0,z);
export function cap(x,y,r,z,height){
  return new T.SphereGeometry(r,28,12).scale(1,1,height/r).translate(x,y,z);
}
export function plate(path,bottom,top,bevel=.075){
  return new T.ExtrudeGeometry(path,{depth:top-bottom-2*bevel,steps:1,
    bevelThickness:bevel,bevelSize:bevel,bevelSegments:2,curveSegments:18}).translate(0,0,bottom+bevel);
}
export function polygon(points){
  return new T.Shape(points.map(([x,y])=>new T.Vector2(x,y)));
}
// Object-space finishes need no UVs. Share the vertices on extruded caps,
// keeping separate normals at the bevels. One millionth of a mm is far
// below the smallest machined clearance.
export function metalGeometry(geometry){
  geometry.deleteAttribute('uv');
  return geometry.index ? geometry : mergeVertices(geometry,1e-6);
}

// Batch static components per material. Rotating groups remain independent.
export function assembly(){
  const parts=new Map();
  function add(material,geometry){
    if(!parts.has(material))parts.set(material,[]);
    parts.get(material).push(material.map?geometry:metalGeometry(geometry));
  }
  function finish(){
    const group=new T.Group();
    for(const [material,batch] of parts){
      group.add(new T.Mesh(batch.length===1 ? batch[0] : mergeGeometries(batch),material));
    }
    parts.clear();
    return group;
  }
  return {add,finish};
}

export function bearing(add,m,x,y,z,r=1.1){
  add(m.dark,washer(x,y,0,r+.18,z-.05,z+.045,.03,48));
  add(m.gold,washer(x,y,.58*r,r,z+.01,z+.20,.074,48));
  add(m.ruby,washer(x,y,.185*r,.61*r,z+.068,z+.19,.04,36));
  add(m.ruby,cap(x,y,.54*r,z+.18,.105));
  add(m.steel,cap(x,y,.17*r,z+.26,.076));
}
export function screw(add,m,x,y,z,r=.68,angle=x*2.7+y*4.9){
  add(m.steel,washer(x,y,.84*r,1.26*r,z-.05,z+.06,.04,36));
  add(m.dark,washer(x,y,0,1.03*r,z,z+.09,.02,36));
  for(const a of [angle,angle+Math.PI]){
    const s=new T.Shape();
    s.absarc(0,0,.92*r,.16,Math.PI-.16,false);
    s.closePath();
    add(m.blue,plate(s,z+.065,z+.178,.032).rotateZ(a).translate(x,y,0));
  }
}
