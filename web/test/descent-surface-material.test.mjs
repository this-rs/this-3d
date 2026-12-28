import {test} from 'node:test';
import {equal} from 'node:assert/strict';
import {impactTerrain} from '../examples/descent/surface-material.js';
import {createRunoffMap} from '../examples/descent/runoff-map.js';

function terrain(){
  const origin={basis:[1,0,0,0,1,0,0,0,1]};
  const field=()=>({value:{image:{data:new Uint8Array(4*4*4).fill(128),width:4,height:4}}});
  const pathMask=field(),minerals=field(),freshSnow={value:{x:0,y:0}},frostFilm={value:{x:0,y:0,z:0}};
  const at=impactTerrain(origin,{pathMask,minerals,freshSnow,frostFilm},(x,z,bg)=>x<0?.003:bg);
  return {at,bed:minerals.value.image.data,trail:pathMask.value.image.data,freshSnow,frostFilm};
}

test('terrain contacts sample the trail, not its periodic continuation or the camera',()=>{
  const {at,trail,bed}=terrain();
  equal(at(0,0,4,.99),'soil');
  equal(at(64,0,4,.99),'vegetation');
  trail.fill(0);
  equal(at(0,0,4,.99),'vegetation');
  equal(at(0,0,4,.52),'rock');
  equal(at(0,0,.2,.96),'sand');
  trail.fill(220);
  bed.fill(255);
  equal(at(0,0,.2,.96),'rock');
});

test('exposed ice, frozen stocks and fresh snow change which surface takes a strike',()=>{
  const {at,frostFilm,freshSnow}=terrain();
  equal(at(-1,0,4,1),'ice');
  equal(at(1,0,4,1),'soil');
  frostFilm.value.x=.15;
  equal(at(1,0,4,1),'soil');
  frostFilm.value.x=1.6;
  equal(at(1,0,4,1),'ice');
  freshSnow.value.x=3;
  equal(at(1,0,4,1),'snow');
  equal(at(-1,0,4,1),'snow');
  equal(at(1000,0,1,1),'soil');
  equal(at(1,0,3250,1),'snow');
  equal(at(1,0,3250,.31),'rock');
});

test('catchment samples ice thickness in metres without adding it to free water',()=>{
  const map=createRunoffMap(()=>4,()=>({rain:0,temperature:-4}));
  map.basin.ice[32*64+32]=.002;
  equal(map.iceAt(.5,-17.5),.002);
  equal(map.depthAt(.5,-17.5),0);
  equal(map.iceAt(50,0,.0007),.0007);
  map.dispose();
});
