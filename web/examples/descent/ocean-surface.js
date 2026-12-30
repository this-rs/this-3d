import * as T from 'three';
import {spindrift} from './spindrift.js';
import {lakeSurface} from './wake-surface.js';
import {oceanGrid} from './ocean-grid.js';
import {breakerMesh} from '../../src/breaker-mesh.js';

export function oceanGeometry(){
  const {points,triangles}=oceanGrid();
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(points,3));
  geometry.setIndex(new T.BufferAttribute(triangles,1));
  return geometry;
}

export const oceanVertex=/* glsl */`
${lakeSurface}
centroid varying vec3 site;
centroid varying vec3 vSlope;
centroid varying float h;
void main(){
  vec2 p=cameraPosition.xz+position.xz;
  vec3 swell=windWave(p,position.y);
  float height=swell.z+lakeContact(p).z;
  // Return to the spherical receiver beneath the distant unresolved sea.
  site=vec3(p.x,height*oceanEnvelope(p)-dot(p,p)/12742000.,p.y);
  vSlope=vec3(swell.x,1.,swell.y);
  h=-144.;
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;

export function createOcean(uniforms,above,below,breakers){
  const defines=uniforms.surfChart?{OCEAN_SURFACE:1,COASTAL_SEA:1}:{OCEAN_SURFACE:1};
  const air=new T.ShaderMaterial({uniforms,vertexShader:oceanVertex,fragmentShader:above,
    defines:{...defines,LAKE:1}});
  const water=new T.ShaderMaterial({uniforms,vertexShader:oceanVertex,fragmentShader:below,
    defines,side:T.BackSide});
  const mesh=new T.Mesh(oceanGeometry(),air);
  mesh.frustumCulled=mesh.visible=false;
  mesh.renderOrder=-3;
  const spray=uniforms.oceanParams.value.w>1.5?spindrift(uniforms):null;
  if(spray)mesh.add(spray.points);
  const rollers=breakerMesh(breakers,uniforms,true);
  if(rollers)mesh.add(rollers.mesh);
  return {mesh,air,water,
    select(under,eye){
      mesh.visible=!uniforms.mirrorEye.value&&uniforms.clearance.value<1800;
      mesh.material=under?water:air;
      if(mesh.visible&&rollers)rollers.update(uniforms.seconds.value,eye.x,eye.y,eye.z);
      if(spray)spray.points.visible=!under&&uniforms.clearance.value<100;
    },
    dispose(){
      rollers?.dispose();
      spray?.dispose();
      mesh.geometry.dispose();
      air.dispose();
      water.dispose();
    }};
}
