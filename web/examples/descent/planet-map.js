import {CubeTexture,DataTexture,LinearFilter,LinearMipmapLinearFilter} from 'three';
import {snowlineLift} from './biome.js';
import {globalHeight} from './world.js';
import {smooth} from '../../presentation/planet-rings.js';

// GL cubemap order and row direction for unflipped data textures.
// Directions use the same planetary axes as worldFrame, including at the
// antimeridian and poles. Adjacent faces evaluate the same continuous field.
export function cubeDirection(face,u,v) {
  const scale=1/Math.hypot(u,v,1),a=u*scale,b=v*scale;
  switch(face){
    case 0:return [scale,-b,-a];
    case 1:return [-scale,-b,a];
    case 2:return [a,scale,b];
    case 3:return [a,-scale,-b];
    case 4:return [a,-b,scale];
    case 5:return [-a,-b,-scale];
    default:throw RangeError('Unexpected face');
  }
}

// Integrate land and snow separately from mean elevation in each mip.
// Interpolating a height before thresholding would lose e.g. a peninsula
// on a deep shelf. These six buffers are shared by all landing sites.
const faceSize=192;
export function bakePlanetFaces(size=faceSize) {
  const faces=[];
  for(let f=0;f<6;f++){
    const bytes=new Uint8Array(size*size*4);
    for(let j=0,k=0;j<size;j++)for(let i=0;i<size;i++,k+=4){
      const [x,y,z]=cubeDirection(f,(2*i+1)/size-1,(2*j+1)/size-1);
      const h=globalHeight(x,y,z,'orbit');
      const code=Math.min(65535,Math.max(0,Math.round(h*4)+32768));
      bytes[k]=code>>>8;
      bytes[k+1]=code&255;
      bytes[k+2]=Math.round(255*smooth((h+90)/180));
      bytes[k+3]=Math.round(255*smooth((h-840-snowlineLift(x,y,z))/268));
    }
    faces.push(bytes);
  }
  return faces;
}

export function createPlanetMap(size=faceSize) {
  return restorePlanetMap(bakePlanetFaces(size),size);
}

// Keep the incoming arrays as the backing store for context restoration.
export function restorePlanetMap(faces,size=faceSize) {
  const map=new CubeTexture(faces.map(bytes=>new DataTexture(bytes,size,size)));
  map.generateMipmaps=true;
  map.magFilter=LinearFilter;
  map.minFilter=LinearMipmapLinearFilter;
  map.needsUpdate=true;
  return map;
}
