import {BufferAttribute,Matrix3,Matrix4,Vector3,Vector4} from 'three';
import {faceSunGLSL} from './people-sun.js';

// People exports paired edges with opposite radial normals. The texture
// coordinate is shared by each pair, progressing from .05 to .95 along
// the fibre. Store the centreline step and signed radius once at load.
function fibreSteps(g){
  const {position,uv}=g.attributes;
  if(!uv||!g.index||position.count%2||g.index.count%6)return;
  const steps=new BufferAttribute(new Float32Array(position.count*4),4);
  const a=new Vector3(),b=new Vector3(),step=new Vector3();
  for(let i=0;i<position.count;i+=2){
    const tip=uv.getY(i)>.94,j=i+(tip?-2:2);
    if(j<0||j>=position.count||uv.getY(i)!==uv.getY(i+1)||
       uv.getX(i)!==uv.getX(j)||uv.getY(i)===uv.getY(j))return;
    a.fromBufferAttribute(position,i);
    b.fromBufferAttribute(position,i+1);
    const radius=.5*a.distanceTo(b);
    step.addVectors(a,b).multiplyScalar(-.5)
      .addScaledVector(a.fromBufferAttribute(position,j),.5)
      .addScaledVector(b.fromBufferAttribute(position,j+1),.5);
    steps.setXYZW(i,step.x,step.y,step.z,-radius);
    steps.setXYZW(i+1,step.x,step.y,step.z,radius);
  }
  return steps;
}

const project=/* glsl */`
  // Both edges have the same morph deltas and joint weights. Track
  // bending during blinks using the neighbouring sample's displacement.
  bool tip=uv.y>.94;
  vec3 axisStep=lashStep.xyz;
  #ifdef USE_MORPHTARGETS
    int neighbour=gl_VertexID+(tip?-2:2);
    axisStep-=transformed-position;
    for(int k=0;k<MORPHTARGETS_COUNT;k++){
      if(morphTargetInfluences[k]!=0.)
        axisStep+=getMorph(neighbour,k,0).xyz*morphTargetInfluences[k];
    }
  #endif
  transformed-=normal*abs(lashStep.w);
  #include <skinning_vertex>
  #include <project_vertex>
  vec3 axisView=mat3(modelViewMatrix)*mat3(skinMatrix)*axisStep*(tip?-1.:1.);
  vec3 t=axisView*inversesqrt(max(dot(axisView,axisView),1.e-16));
  vec3 eye=isOrthographic?vec3(0.,0.,1.):normalize(-mvPosition.xyz);
  // A cylindrical fibre has a single visible hemisphere across its
  // width. Never interpolate opposite rim normals through zero.
  vNormal=normalize(1.15*eye-t*dot(t,eye));
  vec4 delta=projectionMatrix*vec4(t,0.);
  vec2 dir=(delta.xy*gl_Position.w-gl_Position.xy*delta.w)*lashViewport.zw;
  vec2 across=vec2(-dir.y,dir.x)*inversesqrt(max(dot(dir,dir),1.e-12));
  float scale=length(modelViewMatrix[0].xyz)*projectionMatrix[1][1]*lashViewport.w;
  float diameter=abs(lashStep.w)*scale/max(.0001,gl_Position.w);
  float offset=sign(lashStep.w)*(.5*diameter+.65);
  gl_Position.xy+=2.*offset*across*gl_Position.w/lashViewport.zw;
  lashSpan=vec2(offset,diameter);
`;

const direct=faceSunGLSL+/* glsl */`
void lashDirect(IncidentLight light,vec3 p,vec3 n,vec3 v,vec3 cc,PhysicalMaterial m,inout ReflectedLight lit){
  light.color*=faceSun(n,light.direction).g;
  RE_Direct_Physical(light,p,n,v,cc,m,lit);
}
#undef RE_Direct
#define RE_Direct lashDirect
`;

export function dressLashes(mesh,material,field){
  const steps=fibreSteps(mesh.geometry);
  if(!steps)return;
  mesh.geometry.setAttribute('lashStep',steps);
  const viewport=new Vector4();
  material.onBeforeRender=renderer=>renderer.getCurrentViewport(viewport);
  material.alphaTest=0;
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,field,{lashViewport:{value:viewport}});
    shader.vertexShader=`attribute vec4 lashStep;
      uniform vec4 lashViewport;
      varying vec2 lashSpan;
    `+shader.vertexShader
      .replace('#include <project_vertex>','')
      .replace('#include <skinning_vertex>',project);
    // Integrate the projected diameter over a 1.3 pixel box. Widening
    // the raster footprint must not darken the brow at a distance.
    shader.fragmentShader='varying vec2 lashSpan;\n'+shader.fragmentShader
      .replace('#include <alphatest_fragment>',`
        float overlap=min(lashSpan.y,.5*lashSpan.y+.65-abs(lashSpan.x));
        diffuseColor.a*=saturate(overlap/1.3);`)
      .replace('#include <normal_fragment_maps>','normal=normalize(vNormal);')
      .replace('#include <lights_physical_pars_fragment>','$&\n'+direct);
  };
}

// The eye rotates inside a stationary socket. Fit the opening in head
// space from the roots attached to each lid, in mm. The quadratic least
// squares fit is linear in height: pre-fit the morph deltas once, then
// only blend three coefficients per lid while playing an expression.
export function createLidEdges(root){
  const head=root.getObjectByName('Head');
  const eyes=['eye_left','eye_right'].map(name=>root.getObjectByName(name));
  const edges=[new Vector3(3.55,0,-3.3),new Vector3(-5.1,0,3.8)];
  edges.push(...edges.map(e=>e.clone()));
  const inverse=new Matrix4();
  const uniforms={lidEdges:{value:edges},socketFromWorld:{value:inverse}};
  let lashes;
  root.traverse(o=>{if(o.isSkinnedMesh&&o.material.name==='hair'&&o.geometry.attributes.uv)lashes=o;});
  const fits=[];
  if(head&&lashes&&eyes.every(Boolean)){
    const {position,uv}=lashes.geometry.attributes;
    const deltas=lashes.geometry.morphAttributes.position??[];
    root.updateWorldMatrix(true,true);
    const v=new Vector3(),p=new Vector3(),q=new Vector3();
    const centres=eyes.map(e=>e.getWorldPosition(new Vector3()));
    for(let k=0;k<4;k++){
      const centre=centres[k>>1],A=new Matrix3().multiplyScalar(0);
      const offsets=deltas.map(()=>new Vector3()),rest=new Vector3();
      for(let i=0;i+1<position.count;i+=2){
        if(uv.getY(i)>.051)continue;
        p.fromBufferAttribute(position,i);q.fromBufferAttribute(position,i+1);
        // The two rows have different shaft diameters (110 and 50 µm).
        if(Math.abs(p.distanceTo(q)-(k%2?.00005:.00011))>.000013)continue;
        p.lerp(q,.5).sub(centre).multiplyScalar(1000);
        if(Math.abs(p.x)>10.8||Math.abs(p.y)>7||p.z<4||p.z>16)continue;
        const x=p.x*.1;
        v.set(1,x,x*x);
        for(let j=0;j<9;j++)A.elements[j]+=v.getComponent(j%3)*v.getComponent(Math.floor(j/3));
        rest.addScaledVector(v,p.y+(k%2?.15:-.15));
        offsets.forEach((offset,j)=>offset.addScaledVector(v,1000*deltas[j].getY(i)));
      }
      if(A.determinant()<.01)continue;
      A.invert();
      rest.applyMatrix3(A);
      offsets.forEach(offset=>offset.applyMatrix3(A));
      fits.push({edge:edges[k],rest,offsets});
    }
  }
  function update(){
    if(head)inverse.copy(head.matrixWorld).invert();
    for(const {edge,rest,offsets} of fits){
      edge.copy(rest);
      for(let i=0;i<offsets.length;i++){
        const w=lashes.morphTargetInfluences[i];
        if(w)edge.addScaledVector(offsets[i],w);
      }
    }
  }
  return {uniforms,update};
}
