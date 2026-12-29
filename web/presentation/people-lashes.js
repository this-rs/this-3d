import {lidContact} from './people-lid.js';
import {BufferAttribute,Vector3,Vector4} from 'three';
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
  // Move both sides of each fibre together and recompute its tangent.
  transformed-=normal*abs(lashStep.w);
  float lift=lidLift(transformed);
  axisStep.z+=lidLift(transformed+axisStep)-lift;
  transformed.z+=lift;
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
    shader.vertexShader=lidContact+`attribute vec4 lashStep;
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
