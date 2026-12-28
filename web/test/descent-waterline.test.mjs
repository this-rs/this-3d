import {test} from 'node:test';
import {deepEqual,ok} from 'node:assert/strict';
import {Vector4} from 'three';
import {waterlineScissors} from '../examples/descent/waterline.js';
import {seesUnderwaterMirror} from '../examples/descent/underwater.js';

test('scissors enclose both displaced bilinear footprints at every contact height',()=>{
  const target=height=>({width:511,height,scissor:new Vector4()});
  for(const height of [9,141,1080]){
    const air=target(height),water=target(height);
    for(const fov of [.81,1.18,1.64])for(const tilt of [-Math.PI/2,-1.2,-.32,0,.68,1.38,Math.PI/2]){
      const d=.025+.205*Math.cos(tilt)**2,span=2*d*Math.tan(fov/2);
      const displacement=.0028*height/span;
      for(const lens of [-.22,-.09,-.015,0,.023,.13,.24]){
        waterlineScissors(air,water,lens,tilt,fov);
        for(let row=0;row<height;row++){
          const flat=lens+d*Math.sin(tilt)+((row+.5)/height-.5)*span*Math.cos(tilt);
          if(flat+.013+.0032+.0013>-.002)
            ok(Math.max(0,Math.floor(row-displacement))>=air.scissor.y);
          if(flat-.013-.0032-.0013<.002)
            ok(Math.min(height-1,Math.ceil(row+displacement))<water.scissor.w);
        }
      }
    }
    waterlineScissors(air,water,0,0,.94,false);
    for(const texture of [air,water])deepEqual(texture.scissor.toArray(),[0,0,511,height]);
  }
});

test('the underwater mirror is omitted only past the optical cutoff over the entire visible region',()=>{
  for(const tilt of [-1.57,-1.2,-.6,-.005,0,.13,.49,1.2,1.57])
    for(const top of [.11,.43,.69,1])for(const depth of [.001,.035,.43,2,7,11.8,12.01]){
      const fov=1.28;
      if(seesUnderwaterMirror(-depth,tilt,fov,top))continue;
      for(let j=0;j<=32;j++)for(const u of [-2,-.3,0,.5,1.4]){
        const v=(2*top*j/32-1)*Math.tan(fov/2);
        const rise=(Math.sin(tilt)+v*Math.cos(tilt))/Math.sqrt(1+u*u+v*v);
        ok(depth/Math.max(.0001,rise)>=12);
      }
    }
});
