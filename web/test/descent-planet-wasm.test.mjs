import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {elevation,radius as R} from '../examples/descent/site.js';
import {globalHeight,worldFrame} from '../examples/descent/world.js';
import {loadPlanet,planetKernel} from '../examples/descent/planet-kernel.js';
import {currentDefine} from '../examples/descent/build-game.mjs';
import {basinWidth,createOceanCurrents} from '../src/ocean-currents.js';
import {channel} from '../examples/descent/basin.js';

// Keep the JS oracle independent. loadPlanet returns a new standalone
// instance, while a bundled player installs the kernel for the whole realm.
const bytes=await readFile(new URL('../build/planet.wasm',import.meta.url));
const kernel=loadPlanet(bytes);
const modes=[false,true,'orbit'];

test('the WASM bake embeds the same three current responses as the live JS coast',()=>{
  throws(()=>currentDefine(''));
  const {__NADIR_CURRENTS__:encoded}=currentDefine(bytes.toString('base64'));
  const live=createOceanCurrents({width:basinWidth,sampleCoasts:true,
    height:(x,y,z)=>globalHeight(x,y,z,'orbit')});
  deepEqual(Buffer.from(JSON.parse(encoded),'base64'),Buffer.from(live.responses.buffer));
});

test('the inhabited valley has a connected bed and identical banks in Rust and JS',()=>{
  for(let z=0;z<=910;z+=2){
    const u=channel(z);
    ok(elevation(u,z)<-.7,'bed near '+z);
    for(const d of [-137,-45,-18,-9,0,9,18,45,137]){
      const h=elevation(u+d,z);
      equal(kernel.planet_elevation(u+d,z),h);
      if(z>=224&&z<=488&&Math.abs(d)===45)ok(h>1);
    }
  }
});

test('Nadir planet ABI and exact regional heights across shore and inlet transitions',()=>{
  equal(planetKernel,undefined);
  equal(kernel.planet_abi(),1);
  ok(Number.isNaN(kernel.planet_height(0,1,0,3)));
  ok(Number.isNaN(kernel.planet_sample(0,0,1,0,0,1,-1)));
  for(const distance of [0,1/32,280,300,1350,4600,16000,22100,41000,63000,76000,533000]){
    for(const delta of [-1e-8,0,1e-8]){
      const r=distance+delta;
      for(const [x,z] of [[r,0],[-r,0],[0,r],[0,-r],[.6*r,-.8*r]]){
        equal(kernel.planet_elevation(x,z),elevation(x,z));
        for(const [mode,coarse] of modes.entries()){
          const d=(x*x+z*z)/(4*R*R),k=1/(R*(1+d));
          const y=R*(1-d);
          equal(kernel.planet_sample(x,z,1,0,0,1,mode),globalHeight(k*x,k*y,k*z,coarse));
        }
      }
    }
  }
});

test('both planetary charts agree exactly at their overlap, the poles and all detail levels',()=>{
  function compare(x,y,z){
    for(const [mode,coarse] of modes.entries())
      equal(kernel.planet_height(x,y,z,mode),globalHeight(x,y,z,coarse));
  }
  for(const y of [-1,-.1600000001,-.16,-.1599999999,0,.1599999999,.16,.1600000001,1]){
    const radius=Math.sqrt(1-y*y);
    for(let i=0;i<32;i++){
      const angle=Math.PI*i/16;
      compare(radius*Math.sin(angle),y,radius*Math.cos(angle));
    }
  }
  // Sample a reproducible equal-area spiral through cliffs, lowlands,
  // channels and ocean. Equality here is binary64, before GPU rounding.
  for(let i=0;i<4096;i++){
    const y=1-(2*i+1)/4096,r=Math.sqrt(1-y*y),a=2.399963229728653*i;
    compare(r*Math.sin(a),y,r*Math.cos(a));
  }
});

test('recentered stereographic charts retain walking-scale grain and coarse relief',()=>{
  const rad=Math.PI/180;
  for(const [lat,lon] of [[0,0],[0,90],[0,-90],[0,180],[0,-180],[90,0],[-90,117],[27,172],[-36,-155]]){
    const frame=worldFrame(lat,lon);
    const c=Math.cos(lat*rad),s=Math.sin(lat*rad),u=Math.sin(lon*rad),v=Math.cos(lon*rad);
    for(let i=0;i<512;i++){
      const span=2**(i%30-5);
      const x=span*Math.sin(i*1.731),z=span*Math.cos(i*.923);
      equal(kernel.planet_sample(x,z,c,s,u,v,0),frame.height(x,z));
      equal(kernel.planet_sample(x,z,c,s,u,v,1),frame.relief(x,z));
    }
  }
});
