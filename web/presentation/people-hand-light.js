import {Vector3,Vector4} from 'three';

// A wrist and five chains of four samples per hand. The first three
// samples are joints. The last lies inside the measured distal pad.
// Store the rig once and transform it into the current camera before
// drawing. There is no depth texture or per-frame mesh traversal.
const fields=new WeakMap();
export function bindHandLight(mesh,prints){
  const {bones,boneInverses}=mesh.skeleton;
  const samples=[],segments=[];
  for(let side=0;side<2;side++){
    const wrist=bones.find(b=>b.name===(side?'RightHand':'LeftHand'));
    if(!wrist)return;
    const start=prints.digitStart.value.getComponent(side);
    const scale=prints.palmScale.value.getComponent(side);
    const first=samples.length;
    function add(bone,mm,offset){
      const sample=new Vector4(0,0,0,0);
      samples.push(sample);
      segments.push({bone,mm,offset,sample});
    }
    add(wrist,12*scale);
    for(let i=0;i<5;i++){
      const end=start+3*i+2;
      const {y:length,z:radius}=prints.digitAxes.value[(5*side+i)*3+2];
      const r=Math.max(2.8,Math.min(radius*.86,length*.47));
      const origin=new Vector3().setFromMatrixPosition(boneInverses[end].clone().invert());
      const axis=origin.clone().sub(new Vector3().setFromMatrixPosition(boneInverses[end-1].clone().invert())).normalize();
      const last=origin.addScaledVector(axis,(length-.91*r)*.001).applyMatrix4(boneInverses[end]);
      add(bones[end-2],1.22*r);
      add(bones[end-1],1.13*r);
      add(bones[end],r);
      add(bones[end],.90*r,last);
    }
    segments[first].wrist=true;
  }
  const p=new Vector3();
  function update(renderer,scene,camera){
    let scale=1,visible=true;
    for(const {bone,mm,offset,sample,wrist} of segments){
      const m=bone.matrixWorld;
      if(wrist){
        scale=p.setFromMatrixScale(m).x;
        p.setFromMatrixPosition(m).applyMatrix4(camera.matrixWorldInverse);
        // Keep telephoto close-ups active, skip crowd distances.
        const span=camera.isPerspectiveCamera?-p.z:1;
        visible=span<1.6*scale*camera.projectionMatrix.elements[5];
        if(!visible){sample.w=0;continue;}
      }
      if(!visible)continue;
      if(offset)p.copy(offset).applyMatrix4(m);
      else p.setFromMatrixPosition(m);
      p.applyMatrix4(camera.matrixWorldInverse).multiplyScalar(1000);
      sample.set(p.x,p.y,p.z,mm*scale);
    }
  }
  const field={uniform:{value:samples},update};
  fields.set(mesh.material,field);
  mesh.material.onBeforeRender=update;
  return field;
}

export function linkHandLight(material,body){
  const field=fields.get(body);
  if(field)material.onBeforeRender=field.update;
  return field;
}

// Approximate projected solid angle. The normal integral of a distant
// sphere facing the receiver is pi*r^2/d^2. Use a soft horizon when it
// straddles the tangent plane. Combine overlapping phalanges by their
// largest contribution so a knuckle doesn't cast two contact shadows.
export const handLightGLSL=/* glsl */`
#ifdef PEOPLE_HAND_LIGHT
uniform vec4 handNodes[42];
vec4 handBlock;
vec4 occluder(vec3 p,vec3 n,vec4 a,vec4 b){
  vec3 axis=b.xyz-a.xyz;
  float t=clamp(dot(p-a.xyz,axis)/max(.001,dot(axis,axis)),0.,1.);
  vec4 cap=mix(a,b,t);
  vec3 d=cap.xyz-p;
  float inv=inversesqrt(max(.01,dot(d,d)));
  float r=min(.99,cap.w*inv);
  vec3 dir=d*inv;
  float cosine=dot(dir,n);
  float area=r*r*max(0.,cosine+.26*r*(1.-abs(cosine)));
  return vec4(dir*area,area);
}
vec4 handCover(vec3 p,vec3 n,float amount){
  vec4 left=handNodes[0],right=handNodes[21];
  float l=left.w>0.?distance(p,left.xyz):1.e6;
  float r=right.w>0.?distance(p,right.xyz):1.e6;
  int base=l<r?0:21;
  vec4 wrist=handNodes[base];
  float fade=amount*(1.-smoothstep(17.,22.,min(l,r)/max(.1,wrist.w)));
  if(fade<.001)return vec4(0.);
  vec4 sum=vec4(0.),palm=vec4(0.);
  for(int i=0;i<5;i++){
    int j=base+1+4*i;
    vec4 a=handNodes[j],b=handNodes[j+1],c=handNodes[j+2];
    vec4 f=occluder(p,n,a,b);
    vec4 g=occluder(p,n,b,c);
    vec4 h=occluder(p,n,c,handNodes[j+3]);
    if(g.w>f.w)f=g;
    if(h.w>f.w)f=h;
    sum+=f;
    vec4 metacarpal=occluder(p,n,wrist,a);
    if(metacarpal.w>palm.w)palm=metacarpal;
  }
  return (sum+palm)*fade;
}
float handSky(){
  return exp(-1.28*handBlock.w);
}
float handBeam(vec3 l){
  float forward=max(0.,dot(handBlock.xyz,l));
  return exp(-.28*handBlock.w-2.6*forward);
}
#endif
`;
