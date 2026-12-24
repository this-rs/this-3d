import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Vector3} from 'three';
import {PRIMITIVE_CONTRACT, describeNodeRoles, primitiveCollider, primitiveHalfExtents, resolvePrimitive} from '@this-rs/3d/scene-primitives';
import {createSceneEditor} from '@this-rs/3d/scene-editor';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';
import {SCENE_PRIMITIVE_FIELDS} from '../src/scene-primitive-fields.js';

// Hand-written expectations shared with crates/optics/tests/primitive_contract.rs.
const cases=JSON.parse(readFileSync(new URL('../../crates/optics/tests/fixtures/primitive-contract.json',import.meta.url),'utf8'));
const near=(actual,expected,tolerance=2e-6)=>Math.abs(actual-expected)<=tolerance;
const all=(actual,expected,tolerance)=>actual.length===expected.length&&actual.every((v,i)=>near(v,expected[i],tolerance));
// A rotation with no axis left in place: 120° about (1,1,1) sends X→Y→Z→X.
const cycle=[.5,.5,.5,.5];
const turned=([x,y,z])=>[z,x,y];

test('the contract, the scene table and the shared fixture state the same vocabulary',()=>{
  deepEqual(Object.keys(PRIMITIVE_CONTRACT.kinds).sort(),Object.keys(SCENE_PRIMITIVE_FIELDS).sort());
  for(const [kind,fields] of Object.entries(SCENE_PRIMITIVE_FIELDS))
    deepEqual(Object.keys(PRIMITIVE_CONTRACT.kinds[kind].defaults).sort(),[...fields].sort(),kind);
  equal(cases.length,14);
  for(const {name,primitive,half,collider} of cases){
    ok(all(primitiveHalfExtents(primitive),half,1e-12),name+' half extents');
    deepEqual(primitiveCollider(primitive),collider,name+' collider');
    equal(PRIMITIVE_CONTRACT.kinds[primitive.kind].solid,collider!==null,name+' solidity');
    // Bounds are symmetric: every primitive is centred on its node.
    equal(PRIMITIVE_CONTRACT.pivot,'centre');
  }
  deepEqual(resolvePrimitive({kind:'arrow',length:4}),{kind:'arrow',length:4,radius:.14},'arrow radius follows its length');
  deepEqual(resolvePrimitive({kind:'capsule',radius:.2}),{kind:'capsule',radius:.2,halfHeight:.5});
  ok(Object.isFrozen(PRIMITIVE_CONTRACT.kinds.box.defaults));
});

test('the web validator and the contract accept and refuse the same primitives',()=>{
  const scene=primitive=>({version:'2',nodes:[{id:'n',primitive}]});
  const good=[{kind:'box',width:.01},{kind:'box',depth:100},{kind:'sphere'},{kind:'cylinder',height:.01,radius:100},
    {kind:'capsule',halfHeight:.01},{kind:'plane',width:100},{kind:'quad',height:.01},{kind:'arrow',length:1,radius:.01}];
  const bad=[{kind:'box',width:.009},{kind:'box',depth:100.1},{kind:'box',radius:1},{kind:'sphere',radius:0},{kind:'sphere',radius:NaN},
    {kind:'cylinder',halfHeight:1},{kind:'capsule',height:1},{kind:'capsule',halfHeight:Infinity},{kind:'plane',height:1},
    {kind:'quad',depth:1},{kind:'arrow',length:-1},{kind:'cone'},{kind:'toString'},{kind:'box',width:'1'},{width:1}];
  for(const primitive of good){validateSceneV2(scene(primitive));resolvePrimitive(primitive);}
  for(const primitive of bad){
    throws(()=>validateSceneV2(scene(primitive)),TypeError,JSON.stringify(primitive));
    throws(()=>resolvePrimitive(primitive),/primitive contract/,JSON.stringify(primitive));
  }
  for(const notAPrimitive of [null,[],'box',7])throws(()=>resolvePrimitive(notAPrimitive),/primitive contract/);
  for(const scale of [0,-1,[1,1],[1,NaN,1],'2'])throws(()=>primitiveCollider({kind:'box'},scale),/scale/);
});

test('Three draws every primitive at the contract extents, pivot, axes, normals and UV range',()=>{
  const nodes=cases.map(({primitive},i)=>({id:'case-'+i,primitive,position:[i*3,2,-1],quaternion:cycle}));
  for(const quality of ['standard','high']){
    const built=buildSceneV2({version:'2',nodes},{quality});
    try{
      built.scene.updateMatrixWorld(true);
      cases.forEach(({name,primitive,half},i)=>{
        const object=built.objects.get('case-'+i), {geometry}=object;
        geometry.computeBoundingBox();
        const {min,max}=geometry.boundingBox;
        ok(all(max.toArray(),half),`${quality} ${name}: max ${max.toArray()} vs ${half}`);
        ok(all(min.toArray(),half.map(v=>-v)),`${quality} ${name}: symmetric about the pivot`);
        // The node pose is the pivot pose, and local axes follow the node rotation.
        deepEqual(object.getWorldPosition(new Vector3()).toArray(),[i*3,2,-1]);
        const corner=new Vector3(...half).applyMatrix4(object.matrixWorld).toArray();
        ok(all(corner,turned(half).map((v,k)=>v+[i*3,2,-1][k]),1e-5),name+' rotated corner');
        const normals=geometry.attributes.normal.array, uvs=geometry.attributes.uv?.array;
        const {normal}=PRIMITIVE_CONTRACT.kinds[primitive.kind];
        if(normal)for(let k=0;k<normals.length;k+=3)ok(all([normals[k],normals[k+1],normals[k+2]],normal,1e-6),name+' face normal');
        else for(let k=0;k<normals.length;k+=3)ok(near(Math.hypot(normals[k],normals[k+1],normals[k+2]),1,1e-4),name+' unit normals');
        if(primitive.kind!=='arrow'){
          // Three shifts the pole rows of a sphere and of a capsule by half a
          // radial segment: U leaves 0..1 there by exactly that much.
          const segments={sphere:quality==='high'?128:24,capsule:quality==='high'?64:24}[primitive.kind];
          const slack=segments?.5/segments:0;
          ok(uvs&&uvs.every(v=>v>=-slack-1e-6&&v<=1+slack+1e-6),name+' UVs within 0..1');
          if(slack)ok(near(Math.max(...uvs),1+slack,1e-6)&&near(Math.min(...uvs),-slack,1e-6),name+': the pole overshoot is measured, not a tolerance');
          ok(Math.max(...uvs)>.99&&Math.min(...uvs)<.01,name+' UVs span the unit square');
        }else{
          // Its foot and the back of its head look down, its shaft aside, its head aside and up: nothing is round where they meet.
          const [wide,half_]=half,leans=wide/Math.hypot(wide,.66*half_),ups=normals.filter((_,k)=>k%3===1);
          ok(ups.every(y=>[-1,0,leans].some(told=>near(y,told,1e-6))),name+' sides look their own way');
          ok([-1,0,leans].every(told=>ups.some(y=>near(y,told,1e-6))),name+' has each of its sides');
        }
      });
    }finally{built.dispose();}
  }
  // Controlled defects: a half height taken for a height, and a quad taken for a plane.
  const mistake=buildSceneV2({version:'2',nodes:[{id:'c',primitive:{kind:'cylinder',radius:.5,height:.8}},{id:'p',primitive:{kind:'plane',width:1.6,depth:2.2}}]});
  try{
    for(const [id,name] of [['c','cylinder'],['p','quad']]){
      const {geometry}=mistake.objects.get(id);geometry.computeBoundingBox();
      equal(all(geometry.boundingBox.max.toArray(),cases.find(c=>c.name===name).half),false,name+' mutant is detected');
    }
  }finally{mistake.dispose();}
});

test('the exact collider of each solid has the contract extents in the world, along rotated axes',async t=>{
  const solids=cases.filter(c=>c.collider);
  equal(solids.length,8);
  const source=shapes=>({format:'this.world/1',scene:{version:'2',nodes:solids.map(({primitive},i)=>({id:'solid-'+i,primitive,position:[i*20,3,0],quaternion:cycle}))},
    simulation:{gravity:[0,0,0],bodies:solids.map((c,i)=>({id:'solid-'+i,mode:'fixed',shape:shapes(c)}))}});
  const extents=async shapes=>{
    const world=await createWorld(source(shapes));
    t.after(()=>world.dispose());
    return solids.map(({half},i)=>[0,1,2].map(axis=>{
      // Local axis `axis` points along world axis (axis + 1) % 3 after the cycle.
      const direction=[0,0,0];direction[(axis+1)%3]=1;
      return [1,-1].map(sign=>{
        const origin=[i*20,3,0].map((v,k)=>v+sign*5*direction[k]);
        const hit=world.raycast({origin,direction:direction.map(v=>-sign*v),maxDistance:10});
        return hit&&hit.id==='solid-'+i?5-hit.distance:NaN;
      });
    }));
  };
  const measured=await extents(c=>primitiveCollider(c.primitive));
  solids.forEach(({name,half},i)=>measured[i].forEach((pair,axis)=>pair.forEach(value=>
    ok(near(value,half[axis],1e-4),`${name}: collider reaches ${value} m along local axis ${axis}, contract ${half[axis]}`))));
  // Controlled defect: a cylinder or capsule whose half height was doubled.
  const doubled=await extents(c=>{
    const shape=primitiveCollider(c.primitive);
    return shape.halfHeight===undefined?shape:{...shape,halfHeight:shape.halfHeight*2};
  });
  solids.forEach(({primitive,half},i)=>{
    const tall=['cylinder','capsule'].includes(primitive.kind);
    equal(doubled[i][1].every(value=>near(value,half[1],1e-4)),!tall,primitive.kind+' half-height mutant');
  });
  const roles=describeNodeRoles(source(c=>{
    const shape=primitiveCollider(c.primitive);
    return shape.halfHeight===undefined?shape:{...shape,halfHeight:shape.halfHeight*2};
  }));
  deepEqual(roles.map(row=>row.role),solids.map(({primitive})=>['cylinder','capsule'].includes(primitive.kind)?'proxy':'physical'));
  deepEqual(roles[2].differences,[{field:'halfHeight',visual:.8,collider:1.6}]);
});

test('each node of a real world document is stated as visual, physical, proxy, sensor or actor',async t=>{
  const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
  const mesh={positions:[0,0,0,.3,0,0,0,.3,0],indices:[0,1,2]};
  const document={format:'this.world/1',scene:{version:'2',nodes:[
    {id:'sign',position:[0,2,0],primitive:{kind:'quad',width:2}},
    {id:'crate',position:[3,2,0],primitive:{kind:'box',width:1,height:.6,depth:.8}},
    {id:'big-crate',position:[6,2,0],scale:2,primitive:{kind:'box',width:1,height:.6,depth:.8}},
    {id:'stretched',position:[9,2,0],scale:[2,1,1],primitive:{kind:'box'}},
    {id:'forgotten-scale',position:[12,2,0],scale:2,primitive:{kind:'box',width:1,height:.6,depth:.8}},
    {id:'egg',position:[15,2,0],scale:[1,1.5,1],primitive:{kind:'sphere',radius:.4}},
    {id:'drum',position:[18,2,0],scale:[2,.5,2],primitive:{kind:'cylinder',radius:.5,height:1}},
    {id:'pill',position:[21,2,0],primitive:{kind:'capsule',radius:.3,halfHeight:.5}},
    {id:'pointer',position:[24,2,0],primitive:{kind:'arrow'}},
    {id:'zone',position:[27,2,0],primitive:{kind:'sphere',radius:1}},
    {id:'rock',position:[30,2,0],mesh},
    {id:'leaf',position:[33,2,0],mesh},
    {id:'walker',position:[36,0,0],primitive:{kind:'capsule',radius:.35,halfHeight:.5}},
  ]},simulation:{gravity:[0,0,0],actors:[{id:'walker'}],bodies:[
    {id:'crate',mode:'dynamic',shape:box(.5,.3,.4)},
    {id:'big-crate',mode:'fixed',shape:box(1,.6,.8)},
    {id:'stretched',mode:'fixed',shape:box(1,.5,.5)},
    {id:'forgotten-scale',mode:'fixed',shape:box(.5,.3,.4)},
    {id:'egg',mode:'fixed',shape:{kind:'sphere',radius:.4}},
    {id:'drum',mode:'fixed',shape:{kind:'cylinder',radius:1,halfHeight:.25}},
    {id:'pill',mode:'fixed',shape:box(.3,.8,.3)},
    {id:'pointer',mode:'fixed',shape:{kind:'cylinder',radius:.05,halfHeight:.5}},
    {id:'zone',mode:'fixed',sensor:true,shape:{kind:'sphere',radius:1}},
    {id:'rock',mode:'fixed',shape:{kind:'sphere',radius:.3}},
  ]}};
  const before=structuredClone(document), roles=describeNodeRoles(document);
  deepEqual(document,before,'read-only');
  deepEqual(roles.map(({id,source,role})=>[id,source,role]),[
    ['sign','primitive','visual'],['crate','primitive','physical'],['big-crate','primitive','physical'],
    ['stretched','primitive','physical'],['forgotten-scale','primitive','proxy'],['egg','primitive','proxy'],
    ['drum','primitive','physical'],['pill','primitive','proxy'],['pointer','primitive','proxy'],
    ['zone','primitive','sensor'],['rock','mesh','proxy'],['leaf','mesh','visual'],['walker','primitive','actor'],
  ]);
  const by=Object.fromEntries(roles.map(row=>[row.id,row]));
  deepEqual(by['forgotten-scale'].differences,[{field:'halfExtents[0]',visual:1,collider:.5},
    {field:'halfExtents[1]',visual:.6,collider:.3},{field:'halfExtents[2]',visual:.8,collider:.4}]);
  // No sphere is an ellipsoid, no arrow or mesh has an exact collider: never inferred.
  for(const id of ['egg','pointer','rock']){equal(by[id].exact,null);deepEqual(by[id].differences[0].visual,null);}
  deepEqual(by.pill.differences,[{field:'kind',visual:'capsule',collider:'box'}]);
  deepEqual(by.drum.exact,{kind:'cylinder',radius:1,halfHeight:.25});
  equal(by.zone.differences,undefined,'the sensor volume is the drawn sphere');
  equal(by.sign.collider,undefined);
  // The description is of a document the engine really admits.
  const world=await createWorld(document);
  t.after(()=>world.dispose());
  equal(world.raycast({origin:[0,2,5],direction:[0,0,-1],maxDistance:10}),undefined,'the visual-only sign is not solid');
  ok(near(world.raycast({origin:[12,2,5],direction:[0,0,-1],maxDistance:10}).distance,5-.4,1e-5),'the proxy is what collides, not the scaled visual');
  throws(()=>describeNodeRoles({}),/primitive contract/);
});

test('an editor batch with an unknown field or a non-finite size is refused whole, for every kind',()=>{
  const source={version:'2',nodes:[{id:'reference',primitive:{kind:'box'}}]};
  const editor=createSceneEditor(source);
  const good={kind:'addPrimitive',id:'good',primitive:{kind:'sphere'}};
  editor.applyTopology(0,[good]);editor.undo(1);
  for(const kind of Object.keys(PRIMITIVE_CONTRACT.kinds)){
    const first=Object.keys(PRIMITIVE_CONTRACT.kinds[kind].defaults)[0];
    for(const primitive of [{kind,thickness:1},{kind,[first]:Infinity},{kind,[first]:NaN},{kind,[first]:0}]){
      throws(()=>editor.applyTopology(2,[good,{kind:'addPrimitive',id:'bad',primitive}]),/primitive/i,JSON.stringify(primitive));
      equal(editor.revision,2);equal(editor.canRedo,true);
      deepEqual(editor.snapshot(),source);
    }
  }
  equal(editor.redo(2),3);
  deepEqual(editor.snapshot().nodes.map(node=>node.id),['reference','good']);
});

test('each shape goes through the whole authoring chain: document, validation, editor batch, serialization, display, undo and redo',()=>{
  // One parametrized case per kind: dimensions that are not the defaults.
  const shaped=Object.keys(PRIMITIVE_CONTRACT.kinds).map(kind=>cases.find(c=>c.primitive.kind===kind&&Object.keys(c.primitive).length>1));
  equal(shaped.length,7);ok(shaped.every(Boolean));
  const source={version:'2',nodes:[{id:'origin',primitive:{kind:'box'}}]};
  validateSceneV2(source);
  const editor=createSceneEditor(source);
  // What a renderer is given for one node: bounds, pivot, a corner, normals and UVs.
  const shown=(document,id,primitive)=>{
    const built=buildSceneV2(document);
    try{
      built.scene.updateMatrixWorld(true);
      const object=built.objects.get(id),{geometry}=object;
      geometry.computeBoundingBox();
      const normals=geometry.attributes.normal.array,uvs=geometry.attributes.uv?.array,{normal}=PRIMITIVE_CONTRACT.kinds[primitive.kind];
      for(let k=0;k<normals.length;k+=3){
        const n=[normals[k],normals[k+1],normals[k+2]];
        ok(normal?all(n,normal,1e-6):near(Math.hypot(...n),1,1e-4),id+' normals');
      }
      if(primitive.kind!=='arrow')ok(uvs&&Math.max(...uvs)>.99&&Math.min(...uvs)<.01&&uvs.every(v=>v>-.03&&v<1.03),id+' UVs');
      return {max:geometry.boundingBox.max.toArray(),min:geometry.boundingBox.min.toArray(),
        pivot:object.getWorldPosition(new Vector3()).toArray(),
        corner:(half=>new Vector3(...half).applyMatrix4(object.matrixWorld).toArray())(primitiveHalfExtents(primitive))};
    }finally{built.dispose();}
  };
  let revision=0;
  shaped.forEach(({name,primitive,half},i)=>{
    const id='shape-'+i,position=[3*i-9,1.5,-2];
    // Editor batches: the shape is added, then turned so that no axis stays in place.
    revision=editor.applyTopology(revision,[{kind:'addPrimitive',id,primitive,position}]);
    const added=JSON.stringify(editor.snapshot());
    revision=editor.apply(revision,[{id,quaternion:cycle}]);
    // Serialization: the text is the document, and an editor opened on it holds the same document.
    const text=JSON.stringify(editor.snapshot()),reread=JSON.parse(text);
    deepEqual(reread,editor.snapshot());
    validateSceneV2(reread);
    deepEqual(createSceneEditor(reread).snapshot(),reread);
    deepEqual(reread.nodes.find(node=>node.id===id),{id,primitive,position,quaternion:cycle});
    // Display: contract bounds about the pivot, at the authored place, along the turned axes.
    const drawn=shown(reread,id,primitive);
    ok(all(drawn.max,half)&&all(drawn.min,half.map(v=>-v)),name+' bounds '+drawn.max);
    deepEqual(drawn.pivot,position);
    ok(all(drawn.corner,turned(half).map((v,k)=>v+position[k]),1e-5),name+' turned corner '+drawn.corner);
    // Undo the turn: same bounds and pivot, axes back in place.
    revision=editor.undo(revision);
    equal(JSON.stringify(editor.snapshot()),added);
    const straight=shown(editor.snapshot(),id,primitive);
    ok(all(straight.max,half)&&all(straight.corner,half.map((v,k)=>v+position[k]),1e-5),name+' after undo');
    // Undo the addition: the shape is gone, the earlier ones are untouched.
    revision=editor.undo(revision);
    deepEqual(editor.snapshot().nodes.map(node=>node.id),['origin',...shaped.slice(0,i).map((_,k)=>'shape-'+k)]);
    // Redo both: the very same text.
    revision=editor.redo(editor.redo(revision));
    equal(JSON.stringify(editor.snapshot()),text);
    equal(editor.canRedo,false);
  });
  equal(editor.snapshot().nodes.length,8);
  // A refused mixed batch in the middle of that history loses none of it.
  const before=JSON.stringify(editor.snapshot());
  throws(()=>editor.applyTopology(revision,[{kind:'addPrimitive',id:'late',primitive:{kind:'sphere'}},
    {kind:'addPrimitive',id:'broken',primitive:{kind:'capsule',halfHeight:Infinity}}]),/primitive/i);
  throws(()=>editor.apply(revision,[{id:'shape-0',position:[0,0,0]},{id:'shape-1',scale:NaN}]),TypeError);
  equal(JSON.stringify(editor.snapshot()),before);
  for(let k=0;k<14;k++)revision=editor.undo(revision);
  deepEqual(editor.snapshot(),source);
  equal(editor.canUndo,false);
});

test('the published coverage names the versions this tree actually uses',()=>{
  const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
  const doc=read('../../docs/scene-primitives.md'),lock=JSON.parse(read('../package-lock.json')).packages;
  const three=lock['node_modules/three'].version,rapier=lock['node_modules/@dimforge/rapier3d-compat'].version;
  const optics=/^version = "([^"]+)"/m.exec(read('../../crates/optics/Cargo.toml'))[1];
  ok(doc.includes('Three '+three),'Three '+three);
  ok(doc.includes('Rapier collider '+rapier),'Rapier '+rapier);
  ok(doc.includes('`this-3d-optics` '+optics),'this-3d-optics '+optics);
  // Every kind has a row, and no renderer leaves a gap.
  for(const kind of Object.keys(PRIMITIVE_CONTRACT.kinds))ok(new RegExp('^\\| `?'+kind+'`? ','m').test(doc),kind+' row');
  ok(!/\bgap\b/i.test(doc)&&cases.every(row=>!('optics' in row)));
});
