import * as T from 'three';
import {lakeSurface} from './wake-surface.js';

// Radially graded mesh. Rings follow the eye while *phase* remains fixed
// in the tangent chart. Keep triangles in nearest-first order to let the
// depth buffer reject water hidden behind a crest before shading it.
export function oceanGeometry(){
  const sectors=160,points=[0,0,0],triangles=[];
  let base=1;
  for(let r=.08;r<2100;r+=Math.max(.08,.042*r)){
    for(let i=0;i<sectors;i++){
      const a=i*2*Math.PI/sectors,u=base+i,v=base+(i+1)%sectors;
      points.push(r*Math.sin(a),.042*r,r*Math.cos(a));
      if(base===1)triangles.push(0,u,v);
      else triangles.push(u-sectors,u,v,u-sectors,v,v-sectors);
    }
    base+=sectors;
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geometry.setIndex(triangles);
  return geometry;
}

export const oceanVertex=/* glsl */`
${lakeSurface}
centroid varying vec3 site;
centroid varying vec3 vSlope;
centroid varying float h;
void main(){
  vec2 p=cameraPosition.xz+position.xz;
  vec3 swell=oceanWave(p,position.y).xyz;
  float height=swell.z+lakeContact(p).z;
  // Return to the spherical receiver beneath the distant unresolved sea.
  site=vec3(p.x,height*oceanEnvelope(p)-dot(p,p)/12742000.,p.y);
  vSlope=vec3(swell.x,1.,swell.y);
  h=-144.;
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;

export function createOcean(uniforms,above,below){
  const air=new T.ShaderMaterial({uniforms,vertexShader:oceanVertex,fragmentShader:above,
    defines:{LAKE:1,OCEAN_SURFACE:1}});
  const water=new T.ShaderMaterial({uniforms,vertexShader:oceanVertex,fragmentShader:below,
    defines:{OCEAN_SURFACE:1},side:T.BackSide});
  const mesh=new T.Mesh(oceanGeometry(),air);
  mesh.frustumCulled=mesh.visible=false;
  mesh.renderOrder=-3;
  return {mesh,air,water,
    select(under){
      mesh.visible=!uniforms.mirrorEye.value&&uniforms.clearance.value<1800;
      mesh.material=under?water:air;
    },
    dispose(){
      mesh.geometry.dispose();
      air.dispose();
      water.dispose();
    }};
}
