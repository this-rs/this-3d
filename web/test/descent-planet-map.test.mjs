import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {bakePlanetFaces,createPlanetMap,cubeDirection,restorePlanetMap} from '../examples/descent/planet-map.js';
import {snowlineLift} from '../examples/descent/biome.js';
import {globalHeight} from '../examples/descent/world.js';
import {smooth} from '../presentation/planet-rings.js';

test('cube charts meet in one geographic direction along each edge',()=>{
  const keys=new Map();
  for(let f=0;f<6;f++)for(const sign of [-1,1])for(let i=-7;i<=7;i++){
    for(const [u,v] of [[sign,i/8],[i/8,sign]]){
      const d=cubeDirection(f,u,v);
      ok(Math.abs(Math.hypot(...d)-1)<1e-12);
      const key=d.map(x=>Math.round(x*1e9)).join(',');
      keys.set(key,(keys.get(key)??0)+1);
    }
  }
  equal(keys.size,12*15);
  for(const matches of keys.values())equal(matches,2);
  const poles=Array.from({length:6},(_,f)=>cubeDirection(f,0,0).map(x=>x||0));
  deepEqual(poles,[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]);
});

test('orbital height, land and snow use the same generator on all six faces',t=>{
  const n=19,map=createPlanetMap(n);
  t.after(()=>map.dispose());
  equal(map.generateMipmaps,true);
  equal(map.flipY,false);
  for(let f=0;f<6;f++){
    const buffer=map.image[f].image.data;
    for(let j=0,k=0;j<n;j++)for(let i=0;i<n;i++,k+=4){
      const up=cubeDirection(f,(2*i+1)/n-1,(2*j+1)/n-1);
      const h=globalHeight(...up,'orbit');
      ok(Math.abs((buffer[k]*256+buffer[k+1]-32768)*.25-h)<=.125);
      equal(buffer[k+2],Math.round(255*smooth((h+90)/180)));
      equal(buffer[k+3],Math.round(255*smooth((h-840-snowlineLift(...up))/268)));
    }
  }
});

test('transferred orbital faces back the same mipmapped cube without copying pixels',t=>{
  const size=29,worker=bakePlanetFaces(size);
  const faces=structuredClone(worker,{transfer:worker.map(face=>face.buffer)});
  const restored=restorePlanetMap(faces,size),direct=createPlanetMap(size);
  t.after(()=>{restored.dispose();direct.dispose();});
  equal(restored.image.length,6);
  equal(restored.generateMipmaps,direct.generateMipmaps);
  equal(restored.minFilter,direct.minFilter);
  equal(restored.magFilter,direct.magFilter);
  equal(restored.flipY,direct.flipY);
  for(let f=0;f<6;f++){
    equal(worker[f].byteLength,0);
    equal(restored.image[f].image.data,faces[f]);
    deepEqual(restored.image[f].image,direct.image[f].image);
  }
});
