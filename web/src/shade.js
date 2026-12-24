// The shadow of the one lamp that casts any, for the materials of Three: the box in which it does, and its edge, over as many
// metres as is asked for or over one part of its map. crates/optics/src/shade.rs has the same for the Rust tracer, whose edge is
// sharp where none is asked for, and `rays-shader.js` for its rays.
import {ShaderChunk} from 'three';

/** Half of how deep the box is along the light, whose square is `extent` metres each way across it from the origin. */
export const deepOf = extent => 4 * extent + 10;

/** What Three asks how much of the light of a lamp comes, by its map; and the same for an edge that is `shadowRadius` of its parts wide. */
const THREES = 'float getShadow( sampler2DShadow shadowMap,', OURS = `
// How many depths of the map a metre aside is, for a surface as steep as may be and for a place that rises as it goes; and a hair.
uniform vec3 shRise;
// The share of the light of a lamp that comes: the mean of what some places around say, as full everywhere, each in the plane of the
// surface and a little nearer to the lamp. A part of the map knows its middle: that is where each is asked for, or a surface that
// leans would shade itself.
float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
  vec3 p = shadowCoord.xyz / shadowCoord.w, x = dFdx( p ), y = dFdy( p );
  float turned = x.x * y.y - x.y * y.x, sum = 0.;
  if ( turned == 0. ) turned = 1e-30;
  #if SH_PLACES < 64
    if ( p.z < 0. || p.z > 1. ) return 1.;
  #endif
  vec2 slope = vec2( x.z * y.y - y.z * x.y, y.z * x.x - x.z * y.x ) / turned, way = vec2( 1., 0. );
  slope *= shRise.x / max( length( slope ), shRise.x );
  #if SH_PLACES < 64
    // A sharp edge is where the map tells it to half a part: a face is as much nearer to the lamp as half a part aside may be. It
    // would draw the creases of what is a little hollow and seen from both sides, and be in the shade of those beside it where it
    // looks away from the lamp.
    p.z -= .5 * max( length( slope ), 16. * shRise.y ) / shadowMapSize.x;
  #endif
  for ( int k = 0; k < SH_PLACES; k ++ ) {
    float far = shadowRadius / shadowMapSize.x * sqrt( ( float( k ) + .5 ) / float( SH_PLACES ) );
    vec2 at = ( floor( ( p.xy + far * way ) * shadowMapSize ) + .5 ) / shadowMapSize;
    bool within = all( greaterThanEqual( at, vec2( 0. ) ) ) && all( lessThanEqual( at, vec2( 1. ) ) );
    #if SH_PLACES == 64
      // Admission is at the place asked for, before the map's texel-centre correction and bias. The tracer checks each place.
      float askedDepth = p.z + dot( slope, far * way ) - shRise.y * far - shRise.z;
      within = within && askedDepth >= 0. && askedDepth <= 1.;
    #endif
    sum += within ? textureLod( shadowMap, vec3( at, p.z + shadowBias + dot( slope, at - p.xy ) - shRise.y * far - shRise.z ), 0. ) : 1.;
    way = mat2( -.7373688781, .6754902942, -.6754902942, -.7373688781 ) * way;
  }
  return mix( 1., sum / float( SH_PLACES ), shadowIntensity );
}
`;

const given = new WeakMap(), shaded = new WeakSet();
/** How a material has its program changed, but for the shadows that it receives here: they are those of any other. */
export const changesOf = ({onBeforeCompile}) => given.get(onBeforeCompile) ?? onBeforeCompile;

/**
 * Has every material of a scene, or of what was added to it since, that receives shadows look for those of a lamp so, whose square is `extent` metres each way from
 * the origin. How wide their edge is is told by its `shadow.radius`, in parts of its map: what a document asks for, at 64 places
 * (`userData.soft`), or else the part of a map that its sharp edge is worth, at sixteen.
 */
export function castShadows(scene, {userData: {soft}}, extent) {
  const places = soft ? 64 : 16, map = 2 * extent, deep = 2 * deepOf(extent), rise = {value: [20 * map / deep, map / deep / 16, 4e-6]};
  scene.traverse(mesh => {
    if (!mesh.isMesh || !mesh.receiveShadow) return;
    for (const material of [mesh.material].flat()) {
      // Once, whatever else changed its program since.
      if (shaded.has(material) || !material.isMeshStandardMaterial) continue;
      shaded.add(material);
      const {onBeforeCompile, customProgramCacheKey} = material, key = customProgramCacheKey.call(material);
      material.onBeforeCompile = (shader, ...rest) => {
        onBeforeCompile.call(material, shader, ...rest);
        const chunk = ShaderChunk.shadowmap_pars_fragment, include = '#include <shadowmap_pars_fragment>';
        if (!chunk.includes(THREES) || !shader.fragmentShader.includes(include)) throw new TypeError('Scene: this version of Three casts its shadows in another way');
        shader.uniforms.shRise = rise;
        // Its own is still there, by another name.
        shader.fragmentShader = shader.fragmentShader.replace(include, () => chunk.replace(THREES, 'float getShadowOfThree( sampler2DShadow shadowMap,') + `\n#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0\n#define SH_PLACES ${places}` + OURS + '#endif\n');
      };
      given.set(material.onBeforeCompile, onBeforeCompile);
      material.customProgramCacheKey = () => key + '/shade ' + places;
    }
  });
}
