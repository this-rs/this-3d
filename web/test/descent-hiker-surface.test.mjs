import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {bakeHiker,createHiker,tailor,trailPose} from '../examples/descent/hiker.js';
import {createAvatar} from '../examples/descent/avatar.js';
import {dyed,finish} from '../examples/descent/hiker-surface.js';

const settings={sun:new Vector3(.748,.36,-.567).normalize(),light:{uniforms:{}},height:()=>0};

function materials(geometry){
  const {materialTag:tag,position}=geometry.attributes;
  equal(tag.count,position.count);
  ok(tag.array instanceof Int8Array);
  equal(tag.itemSize,3);
  equal(tag.normalized,false);
  const ids=geometry.index.array,seen=new Set();
  for(let i=0;i<ids.length;i+=3){
    const kind=tag.getX(ids[i]);
    equal(tag.getX(ids[i+1]),kind);
    equal(tag.getX(ids[i+2]),kind);
    seen.add(kind);
  }
  equal(geometry.groups.length,0);
  return seen;
}

test('the same dye can cover different materials without changing topology or colour',()=>{
  const paint=0x594231;
  function swatch(colour){
    const suit=tailor();
    suit.pad([.17,1.28,-.25],.09,.11,.015,colour);
    return suit.finish();
  }
  const plain=swatch(paint),cloth=swatch(dyed(finish.canvas,paint)),hide=swatch(dyed(finish.leather,paint));
  for(const [sample,kind] of [[plain,finish.smooth],[cloth,finish.canvas],[hide,finish.leather]]){
    deepEqual(materials(sample),new Set([kind]));
    deepEqual(sample.index.array,plain.index.array);
    for(const key of ['position','normal','tint'])deepEqual(sample.attributes[key].array,plain.attributes[key].array);
  }
  const tag=cloth.attributes.materialTag;
  for(let i=0;i<tag.count;i++){
    const p=cloth.attributes.position;
    ok(Math.abs(tag.getZ(i)/127-(p.getY(i)-1.28)/.11)<.005);
    const width=.09*(Math.abs(tag.getZ(i))===127?.84:1);
    ok(Math.abs(tag.getY(i)/127-(p.getX(i)-.17)/width)<.005);
  }
  for(const g of [plain,cloth,hide])g.dispose();
});

test('the hiker keeps its material chart through the terrain worker transfer',t=>{
  const options={...settings,...trailPose};
  const source=bakeHiker(options),tag=source.attributes.materialTag.array;
  const baked=structuredClone(source,{transfer:[tag.buffer]});
  equal(tag.byteLength,0);
  const hiker=createHiker({...options,baked});
  t.after(()=>hiker.dispose());
  const g=hiker.mesh.geometry;
  equal(g.attributes.materialTag.array,baked.attributes.materialTag.array);
  deepEqual(materials(g),new Set([finish.smooth,finish.shell,finish.canvas,finish.webbing,
    finish.leather,finish.skin,finish.hair,finish.rubber]));
});

test('both explorer levels preserve material boundaries through motion and outfit changes',t=>{
  const actor=createAvatar(settings);
  t.after(()=>actor.dispose());
  const {mesh}=actor;
  const pose=(wetsuit,close,elapsed=0)=>actor.update({x:0,z:0,base:0,yaw:.7,swim:0,
    speed:1.2,distance:elapsed*1.2,elapsed,wetsuit,close});
  for(const close of [false,true]){
    pose(false,close);
    const g=mesh.geometry,{materialTag,position}=g.attributes;
    const before=materialTag.array.slice();
    deepEqual(materials(g),new Set([finish.smooth,finish.shell,finish.canvas,finish.webbing,
      finish.leather,finish.skin,finish.rubber]));
    // People encodes fractional hair coverage on the skin. This keeps
    // scalp and beard edges on the face even at the coarsest level.
    ok(materialTag.array.some((v,i)=>i%3===1&&v>0&&materialTag.array[i-1]===finish.skin));
    let patch=0;
    for(let i=0;i<position.count;i++){
      if(position.getZ(i)<-.18&&position.getY(i)>1.2&&materialTag.getX(i)===finish.canvas&&
        Math.abs(materialTag.getZ(i))===127)patch++;
    }
    ok(patch>0,'stitched hydration pocket');
    pose(false,close,.6);
    deepEqual(mesh.geometry.attributes.materialTag.array,before);
    pose(true,close);
    const kit=mesh.geometry;
    deepEqual(materials(kit),new Set([finish.smooth,finish.rubber]));
    const {panel,tint,materialTag:tags}=kit.attributes;
    let lenses=0;
    for(let i=0;i<tags.count;i++)if(panel.getX(i)===0&&tint.getW(i)<.2){
      equal(tags.getX(i),finish.smooth);
      lenses++;
    }
    ok(lenses>0);
    pose(false,close);
    equal(mesh.geometry,g);
  }
});
