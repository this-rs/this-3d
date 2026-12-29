import {ShaderChunk} from 'three';
import {sunMapGLSL} from './sun-map.js';

// Sample the local light field *after* skinning / hair deflection, before
// skin scattering, corneal glints and strand highlights. The hemisphere
// stays lit. No duplicate shadow pass and no CPU depth readback.
const bindings=new WeakMap();
const beam=sunMapGLSL+/* glsl */`
uniform float cloudShade;
float directShare(vec3 toEye){
  vec3 p=cameraPosition-(vec4(toEye,0.)*viewMatrix).xyz;
  vec2 shade=throughTrees(p,.065,.09);
  return mix(1.,shade.x,shade.y)*(1.-cloudShade);
}
`;
const lights=ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  '$&\n directLight.color*=directShare(vViewPosition);'
);

// One lead can pass between asynchronously prepared sites. Rebind the
// live uniform objects only when the new site actually takes the stage.
export function lightPeople(group,map,obscuration){
  const source={...map.uniforms,cloudShade:obscuration};
  let binding=bindings.get(group);
  if(binding){binding.source=source;return;}
  binding={source};
  bindings.set(group,binding);
  const fields={};
  for(const key in source)fields[key]={get value(){return binding.source[key].value;}};
  const seen=new Set();
  group.traverse(object=>{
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
      shader.fragmentShader=beam+(strands?
        shader.fragmentShader.replace('light*(.10+.90*open)','light*directShare(viewRay)*(.10+.90*open)'):
        shader.fragmentShader.replace('#include <lights_fragment_begin>',lights));
    };
    m.needsUpdate=true;
  });
}
