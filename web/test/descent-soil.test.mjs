import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from 'three';
import {mineralLayers} from '../examples/descent/material-array.js';
import {trailMask} from '../examples/descent/soil.js';
import {depositChart} from '../examples/descent/sediment.js';
import {worldFrame} from '../examples/descent/world.js';
import {radius} from '../examples/descent/site.js';

test('the soil and lake-bed lattice retains centimetres across landings, poles and date line',()=>{
  // Reconstruct the centre from precisely the floats delivered to WebGL.
  // Inverse of the tetrahedral skew, then conversion back to metres.
  function centre(frame) {
    const {depositCell,depositOffset,depositFrame}=depositChart(frame);
    deepEqual(depositFrame.value,new Float32Array(frame.basis));
    const q=Array.from(depositCell.value,(integer,i)=>{
      ok(Number.isInteger(integer));
      const offset=depositOffset.value[i];
      ok(offset>=0&&offset<=1);
      return integer+offset;
    });
    const skew=(q[0]+q[1]+q[2])/6;
    return q.map(x=>(x-skew)*1.5);
  }
  for(const [lat,lon] of [[0,0],[0,180],[90,0],[-90,0],[37,-27],[-52,129]]){
    const start=worldFrame(lat,lon),origin=centre(start);
    deepEqual(depositChart(start),depositChart(worldFrame(lat,lon)));
    for(const [x,z] of [[.01,-.02],[2,0],[0,19.2],[-173,421]]){
      const drop=(x*x+z*z)/(2*radius);
      const next=start.location(x,radius-drop/2,z);
      const destination=centre(worldFrame(next.lat,next.lon));
      for(let i=0;i<3;i++){
        const [e,u,s]=[start.basis[i],start.basis[i+3],start.basis[i+6]];
        const expected=(x*e-drop*u+z*s)/(1+drop/(2*radius));
        ok(Math.abs(destination[i]-origin[i]-expected)<1e-6);
      }
    }
  }
});

test('trail displacement varies over two metres and stays smooth across the chart seam',t=>{
  const mask=trailMask();
  t.after(()=>mask.dispose());
  equal(mask.wrapS,RepeatWrapping);
  equal(mask.wrapT,RepeatWrapping);
  const {width:n,height,data}=mask.image;
  equal(n,height);
  const metres=64/n,period=Math.round(2/metres);
  const drift=(x,z)=>data[4*((x%n)+n*(z%n))+3]/255;
  let dx=0,dz=0,maxSlope=0;
  for(let z=0;z<n;z++)for(let x=0;x<n;x++) {
    const d=drift(x,z);
    dx+=Math.abs(d-drift(x+period,z));
    dz+=Math.abs(d-drift(x,z+period));
    maxSlope=Math.max(maxSlope,Math.abs(d-drift(x+1,z)),Math.abs(d-drift(x,z+1)));
  }
  // Avoid both a stationary pattern every two metres and high-frequency
  // shifts that stretch a single pebble beyond its original footprint.
  ok(Math.min(dx,dz)/(n*n)>.05);
  ok(maxSlope/metres<.35);
});

test('one soil binding preserves all grain, colour and normal texels and their shared filtering',t=>{
  const data=Uint8Array.of(1,2,3,4,5,6,7,8);
  const colour=Uint8ClampedArray.of(12,40,118,255,255,0,97,255);
  const normal=Uint8ClampedArray.of(128,127,254,255,124,121,251,255);
  const grains={image:{width:2,height:1,data}};
  const texture=mineralLayers(grains,{colour,normal,anisotropy:4});
  t.after(()=>texture.dispose());
  deepEqual(texture.image,{width:2,height:1,depth:3,data:Uint8Array.of(...data,...colour,...normal)});
  equal(texture.anisotropy,4);
  equal(texture.flipY,false);
  equal(texture.magFilter,LinearFilter);
  equal(texture.minFilter,LinearMipmapLinearFilter);
  ok(texture.generateMipmaps);
  equal(texture.wrapS,RepeatWrapping);
  equal(texture.wrapT,RepeatWrapping);
  throws(()=>mineralLayers(grains,{colour,normal:normal.subarray(0,4)}),/Incompatible/);
});
