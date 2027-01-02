import {ShaderChunk} from 'three';
import {daylightGLSL} from '../../src/daylight.js';
import {sunMapGLSL} from './sun-map.js';

// Keep Three's material lightMap (including its automatic uniform refresh)
// separate from the terrain field. Sample once after skinning or draping.
const bindings=new WeakMap();
const field='#define NADIR_DAYLIGHT\n'+daylightGLSL.replace(/\blightMap\b/g,'terrainLightMap')+sunMapGLSL+/* glsl */`
vec3 peopleVisibility(vec3 toEye){
  vec3 p=cameraPosition-(vec4(toEye,0.)*viewMatrix).xyz;
  vec3 vis=dayVisibility(p.xz);
  vec2 shade=throughTrees(p,.065,.09);
  vis.r*=mix(1.,shade.x,shade.y);
  return vis;
}
`;
// dayBeam and dayAmbient already include Lambert's 1/pi. Three and
// fibreLight expect incident irradiance and apply that factor themselves.
const lights='vec3 peopleVis=peopleVisibility(vViewPosition);\n'+ShaderChunk.lights_fragment_begin
  .replace('getDirectionalLightInfo( directionalLight, directLight );',
    '$&\n directLight.color=PI*dayBeam*peopleVis.r;')
  .replace('getAmbientLightIrradiance( ambientLightColor )',
    'PI*dayAmbient(geometryNormal*mat3(viewMatrix),peopleVis)');

// The reflected camera stores linear light. Only the main view gets
// the landscape exposure, highlight shoulder and sRGB transfer.
const display='if(cameraPosition.y>=0.)gl_FragColor.rgb=dayDisplay(gl_FragColor.rgb);';

// One lead can pass between asynchronously prepared sites. Rebind the
// live uniform objects only when the new site actually takes the stage.
export function lightPeople(group,map,day){
  const {sun,axis,dayCenter,lightMap,dayExposure,dayObscuration}=day;
  const source={...map.uniforms,sun,axis,dayCenter,terrainLightMap:lightMap,dayExposure,dayObscuration};
  let binding=bindings.get(group);
  if(binding){binding.source=source;return;}
  binding={source};
  bindings.set(group,binding);
  const fields={};
  for(const key in source)fields[key]={get value(){return binding.source[key].value;}};
  const seen=new WeakSet();
  function dress(object){
    const m=object.material;
    if(!m||seen.has(m))return;
    seen.add(m);
    const strands=m.isShaderMaterial&&m.fragmentShader.includes('fibreLight(');
    if(!m.isMeshStandardMaterial&&!strands)return;
    const compile=m.onBeforeCompile,key=m.customProgramCacheKey();
    m.customProgramCacheKey=()=>key+'-nadir-sun';
    m.onBeforeCompile=function(shader,renderer){
      compile.call(this,shader,renderer);
      Object.assign(shader.uniforms,fields);
      const fragment=strands?shader.fragmentShader:
        shader.fragmentShader.replace('#include <lights_fragment_begin>',lights);
      shader.fragmentShader=field+fragment
        .replace('#include <tonemapping_fragment>',display)
        .replace('#include <colorspace_fragment>','');
    };
    m.needsUpdate=true;
  }
  group.traverse(dress);
  // A prop may be equipped after the walker has landed. Its materials
  // follow the same live irradiance fields across subsequent site changes.
  group.getObjectByName('People grip')?.addEventListener('childadded',e=>e.child.traverse(dress));
}
