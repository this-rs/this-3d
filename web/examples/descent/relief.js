import {DataTexture,LinearFilter,LinearMipmapLinearFilter} from 'three';
import {elevation} from './site.js';
import {normalSize as size,normalPitch as step,reliefNormals} from './geography.js';
export {refineRelief} from './geography.js';

// Keep the lighting of narrow channels even when there are fewer mesh
// vertices than visible texels. The map is shared by the reflected eye.
export function reliefMap(height=elevation,data=reliefNormals(height)) {
  const map=new DataTexture(data,size,size);
  map.generateMipmaps=true;
  map.minFilter=LinearMipmapLinearFilter;
  map.magFilter=LinearFilter;
  map.needsUpdate=true;
  return {map,scale:1/(size*step)};
}
