// The clear bodies whose shape is known: a block, a ball, a rod and a capsule, told by the geometries that Three makes them
// with. A ray crosses such a body where its sides are, as the tracer has it do, and not where a picture of them shows them.

const NAMES={BoxGeometry:'CB_BOX',SphereGeometry:'CB_BALL',CylinderGeometry:'CB_ROD',CapsuleGeometry:'CB_CAPSULE'};
const said=({width,height,depth,radius,radiusTop,radiusBottom,length,openEnded,thetaStart,thetaLength,phiStart,phiLength},name)=>{
  const turned=(value,whole)=>value===undefined||Math.abs(value-whole)<1e-9;
  if(name==='CB_BOX')return [width/2,height/2,depth/2];
  if(name==='CB_BALL')return !phiStart&&!thetaStart&&turned(phiLength,2*Math.PI)&&turned(thetaLength,Math.PI)?[radius,radius,radius]:null;
  if(name==='CB_ROD')return radiusTop===radiusBottom&&!openEnded&&turned(thetaLength,2*Math.PI)?[radiusTop,height/2,radiusTop]:null;
  return [radius,(height??length)/2,radius];
};
/**
 * The known shape of a geometry: the name of what a shader is told, and half its width, height and depth, those of the middle
 * part of a capsule. `null` for another one, and for one whose points are no longer where they were made.
 */
export function solidOf(geometry){
  const name=NAMES[geometry.type], half=name&&geometry.parameters?said(geometry.parameters,name):null;
  if(!half?.every(value=>value>0))return null;
  geometry.computeBoundingBox();
  const {min,max}=geometry.boundingBox, reach=name==='CB_CAPSULE'?[half[0],half[1]+half[0],half[0]]:half;
  // A round side is drawn by a few flat ones, that stay a little within it.
  return reach.every((far,k)=>{const [low,high]=[-min.getComponent(k),max.getComponent(k)], least=name==='CB_BOX'||name==='CB_ROD'&&k===1?.9999:.9;return low<=1.0001*far&&high<=1.0001*far&&low>=least*far&&high>=least*far;})?{name,half}:null;
}

/** The way out of such a body, and into it. `cbBody` leads from the world to the frame of the body. */
export const SOLIDS=`
uniform mat4 cbBody;
uniform vec3 cbHalf;
float cbRound(vec3 o, vec3 v, float which) {
  float a = max(dot(v, v), 1e-12), b = dot(o, v);
  return (which * sqrt(max(0., b * b - a * (dot(o, o) - cbHalf.x * cbHalf.x))) - b) / a;
}
// How far a ray goes until it crosses the far side of the body, or the near one for a 'which' of −1, and the way that side looks.
float cbCross(vec3 from, vec3 along, float which, out vec3 looks) {
  vec3 o = (cbBody * vec4(from, 1.)).xyz, v = (cbBody * vec4(along, 0.)).xyz, n;
  vec3 s = which * vec3(v.x < 0. ? -1. : 1., v.y < 0. ? -1. : 1., v.z < 0. ? -1. : 1.), whole = s * which * max(abs(v), vec3(1e-9));
  float far;
  #if defined(CB_BOX)
    vec3 t = which * (s * cbHalf - o) / whole;
    far = min(t.x, min(t.y, t.z));
    n = t.x == far ? vec3(s.x, 0., 0.) : t.y == far ? vec3(0., s.y, 0.) : vec3(0., 0., s.z);
    far *= which;
  #elif defined(CB_BALL)
    far = cbRound(o, v, which);
    n = o + v * far;
  #else
    vec3 across = vec3(1., 0., 1.);
    far = cbRound(o * across, v * across, which);
    #ifdef CB_ROD
      float end = (s.y * cbHalf.y - o.y) / whole.y;
      n = (o + v * far) * across;
      if (which * (end - far) < 0.) { far = end; n = vec3(0., s.y, 0.); }
    #else
      float up = clamp(o.y + v.y * far, -cbHalf.y, cbHalf.y);
      vec3 middle = vec3(0., up, 0.);
      if (abs(up) == cbHalf.y) far = cbRound(o - middle, v, which);
      n = o + v * far - middle;
    #endif
  #endif
  looks = normalize((vec4(n, 0.) * cbBody).xyz);
  return far;
}
bool cbLeave(vec3 from, vec3 along, out float far, out vec3 face) {
  vec3 looks;
  far = max(0., cbCross(from, along, 1., looks));
  face = -looks;
  return dot(looks, isOrthographic ? vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z) : cameraPosition - from - along * far) > 0.;
}
`;
