import {DataTexture,LinearFilter,LinearMipmapLinearFilter} from 'three';
import {createDaylight} from '../../src/daylight.js';
import {elevation} from './site.js';
import {terrainLight} from './geography.js';

// Include the lake surface in the relief. The grove's finer local contact
// shadows are evaluated separately at the foot of the trees.
export function sunMask(sun,height=elevation,field) {
  field??=terrainLight(height,sun);
  const light=createDaylight({sun:sun.y<0?{x:sun.x,y:-sun.y,z:sun.z}:sun});
  light.uniforms.sun.value.copy(sun);
  const map=new DataTexture(field.data,field.size,field.size);
  map.generateMipmaps=true;
  map.magFilter=LinearFilter;
  map.minFilter=LinearMipmapLinearFilter;
  map.needsUpdate=true;
  light.uniforms.axis.value.fromArray(field.axis);
  light.uniforms.lightMap.value=map;
  return {...light,dispose(){map.dispose();light.dispose();}};
}
