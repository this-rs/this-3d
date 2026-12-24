// The shadow of the one lamp that casts any: the box in which it does, and its edge where that is asked to be soft, for the
// materials of Three. crates/optics/src/shade.rs has the same for the Rust tracer, and `rays-shader.js` for its rays.
import {ShaderChunk} from 'three';

/** Half of how deep the box is along the light, whose square is `extent` metres each way across it from the origin. */
export const deepOf = extent => 4 * extent + 10;

/** What Three asks how much of the light of a lamp comes, by its map; and the same for an edge that is `shadowRadius` of its parts wide. */
const THREES = 'float getShadow( sampler2DShadow shadowMap,', SOFT = `
// How many depths of the map a metre aside is, for a surface as steep as may be and for a place that rises as it goes; and a hair.
uniform vec3 shRise;
// The share of the light of a lamp that comes: the mean of what 64 places around say, as full everywhere, each in the plane of the
// surface and a little nearer to the lamp. A part of the map knows its middle: that is where each is asked for, or a surface that
// leans would shade itself.
float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
  vec3 p = shadowCoord.xyz / shadowCoord.w, x = dFdx( p ), y = dFdy( p );
  float turned = x.x * y.y - x.y * y.x, sum = 0.;
  if ( p.z < 0. || p.z > 1. ) return 1.;
  // It looks away from the lamp.
  if ( turned <= 0. ) return 1. - shadowIntensity;
  vec2 slope = vec2( x.z * y.y - y.z * x.y, y.z * x.x - x.z * y.x ) / turned, way = vec2( 1., 0. );
  slope *= shRise.x / max( length( slope ), shRise.x );
  for ( int k = 0; k < 64; k ++ ) {
    float far = shadowRadius / shadowMapSize.x * sqrt( ( float( k ) + .5 ) / 64. );
    vec2 at = ( floor( ( p.xy + far * way ) * shadowMapSize ) + .5 ) / shadowMapSize;
    bool within = all( greaterThanEqual( at, vec2( 0. ) ) ) && all( lessThanEqual( at, vec2( 1. ) ) );
    sum += within ? textureLod( shadowMap, vec3( at, p.z + shadowBias + dot( slope, at - p.xy ) - shRise.y * far - shRise.z ), 0. ) : 1.;
    way = mat2( -.7373688781, .6754902942, -.6754902942, -.7373688781 ) * way;
  }
  return mix( 1., sum / 64., shadowIntensity );
}
`;

/**
 * Has every material of a scene that receives shadows mix the edge of that of `light`, whose square is `extent` metres each way
 * from the origin. What it is worth is told by `light.shadow.radius`, in parts of the map.
 */
export function softenShadow(scene, extent) {
  const map = 2 * extent, deep = 2 * deepOf(extent), rise = {value: [20 * map / deep, map / deep / 16, 4e-6]}, dressed = new Set();
  scene.traverse(mesh => {
    if (!mesh.isMesh || !mesh.receiveShadow) return;
    for (const material of [mesh.material].flat()) {
      if (dressed.has(material) || !material.isMeshStandardMaterial) continue;
      dressed.add(material);
      const {onBeforeCompile, customProgramCacheKey} = material, key = customProgramCacheKey.call(material);
      material.onBeforeCompile = (shader, ...rest) => {
        onBeforeCompile.call(material, shader, ...rest);
        const chunk = ShaderChunk.shadowmap_pars_fragment, include = '#include <shadowmap_pars_fragment>';
        if (!chunk.includes(THREES) || !shader.fragmentShader.includes(include)) throw new TypeError('Scene: this version of Three casts its shadows in another way');
        shader.uniforms.shRise = rise;
        // Its own is still there, by another name.
        shader.fragmentShader = shader.fragmentShader.replace(include, () => chunk.replace(THREES, 'float getShadowOfThree( sampler2DShadow shadowMap,') + '\n#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0' + SOFT + '#endif\n');
      };
      material.customProgramCacheKey = () => key + '/soft';
    }
  });
}
