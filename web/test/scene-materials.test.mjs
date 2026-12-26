import test from 'node:test';
import {deepEqual,equal,notDeepEqual,ok,throws} from 'node:assert/strict';
import {LinearSRGBColorSpace,Matrix4,MeshPhysicalMaterial,MeshStandardMaterial,NoColorSpace,Quaternion,RepeatWrapping,
  SRGBColorSpace,ShaderLib,Texture,Vector3} from 'three';
import {buildSceneV2} from '../src/scene-v2.js';
import {lightBitmap} from '../src/scene-assets.js';
import {proceduralPixels,proceduralTexture,TEXTURE_SIZE} from '../src/procedural-texture.js';
import {applyTriplanar,TRIPLANAR_PATCHES} from '../src/scene-material.js';
import {SCENE_TABLE} from '../src/scene-table.js';

const types=Object.keys(SCENE_TABLE.procedural.types);
const make=(extra={})=>({version:'2',textures:[{id:'t',kind:'procedural',procedural:{type:'checker'}},
  {id:'n',kind:'procedural',procedural:{type:'noise',seed:3}}],materials:[{id:'m',...extra}],
  nodes:[{id:'a',primitive:{kind:'box'},material:'m'}]});
const build=(t,source,options)=>{const b=buildSceneV2(source,options);t.after(()=>b.dispose());return b};

test('bitmap PBR keeps the background linear and independent of the output transform',t=>{
  const map=new Texture(),mr=new Texture();
  t.after(()=>{map.dispose();mr.dispose();});
  const compile=(env,outputColorSpace)=>{
    const m=new MeshStandardMaterial({map,metalnessMap:mr,roughnessMap:mr});
    t.after(()=>m.dispose());
    const shader={fragmentShader:ShaderLib.standard.fragmentShader,uniforms:{},outputColorSpace};
    lightBitmap(m,env);
    const installed=m.onBeforeCompile;
    lightBitmap(m,env);
    equal(m.onBeforeCompile,installed);
    m.onBeforeCompile(shader);
    return {...shader,key:m.customProgramCacheKey()};
  };
  const sky={mode:'color',zenith:[.2,.3,.4]};
  const linear=compile({sky},LinearSRGBColorSpace),display=compile(undefined,SRGBColorSpace);
  deepEqual(linear.uniforms.bitmapSky.value.toArray(),sky.zenith);
  equal(display.uniforms.bitmapSky.value.getHex(),0x101827);
  equal(linear.key,display.key);
  ok(linear.fragmentShader.includes('#include <colorspace_fragment>'));
  ok(!display.fragmentShader.includes('#include <colorspace_fragment>'));
  ok(display.fragmentShader.includes('#ifndef USE_ENVMAP'));
  for(const env of [{sky,environmentLighting:{source:'sky'}},{sky:{mode:'gradient'}},{sky:{mode:'procedural'}}]){
    const baked=compile(env,SRGBColorSpace);
    equal(baked.uniforms.bitmapSky,undefined);
    ok(!baked.fragmentShader.includes('bitmapSky'));
    notDeepEqual(baked.key,display.key);
  }
});

test('bitmap PBR leaves base-only, untextured, coated and alpha materials alone',t=>{
  const map=new Texture(),normalMap=new Texture();
  t.after(()=>{map.dispose();normalMap.dispose();});
  for(const m of [new MeshStandardMaterial(),new MeshStandardMaterial({map}),
    new MeshStandardMaterial({map,normalMap,transparent:true}),new MeshStandardMaterial({map,normalMap,alphaTest:.5}),
    new MeshPhysicalMaterial({map,normalMap,clearcoat:1})]){
    t.after(()=>m.dispose());
    const original=m.onBeforeCompile;
    lightBitmap(m);
    equal(m.onBeforeCompile,original);
  }
});

test('every procedural type is deterministic, seeded and varies across the tile',()=>{
  for(const type of types){
    const spec={type,colorA:'#000000',colorB:'#ffffff',scale:8};
    const a=proceduralPixels(spec),b=proceduralPixels({...spec});
    deepEqual(a,b,type);
    equal(a.length,TEXTURE_SIZE*TEXTURE_SIZE*4);
    if(type!=='solid')ok(new Set(Array.from({length:a.length/4},(_,i)=>a[i*4])).size>1,type+' is flat');
  }
  for(const type of ['noise','voronoi','dots','wood','marble']){
    notDeepEqual(proceduralPixels({type,seed:1,colorA:'#000',colorB:'#fff'}),
      proceduralPixels({type,seed:2,colorA:'#000',colorB:'#fff'}),type+' ignores its seed');
  }
});

test('legacy checker and gradient pixels are unchanged by the generator refactor',()=>{
  const checker=proceduralPixels({type:'checker',colorA:'#ffffff',colorB:'#262f42',scale:8});
  deepEqual([...checker.slice(0,4)],[255,255,255,255]);
  deepEqual([...checker.slice(16*4,16*4+4)],[38,47,66,255]);
  const gradient=proceduralPixels({type:'gradient',colorA:'#000000',colorB:'#ffffff'});
  equal(gradient[0],0);equal(gradient[(TEXTURE_SIZE-1)*4],255);
});

test('usage selects colour space, channels and normal-map encoding; cutout drives alpha',()=>{
  const spec={type:'bricks',colorA:'#ffffff',colorB:'#000000',scale:8,cutout:true};
  const color=proceduralTexture(spec,false,'color'),data=proceduralTexture(spec,false,'data'),normal=proceduralTexture(spec,false,'normal');
  equal(color.colorSpace,SRGBColorSpace);equal(data.colorSpace,NoColorSpace);equal(normal.colorSpace,NoColorSpace);
  equal(color.wrapS,RepeatWrapping);
  const alphas=new Set(Array.from({length:TEXTURE_SIZE*TEXTURE_SIZE},(_,i)=>color.image.data[i*4+3]));
  deepEqual([...alphas].sort((a,b)=>a-b),[0,255]);
  ok(Array.from({length:TEXTURE_SIZE*TEXTURE_SIZE},(_,i)=>normal.image.data[i*4+2]).every(z=>z>=127));
  equal(proceduralPixels({...spec,cutout:false}).filter((_,i)=>i%4===3).every(a=>a===255),true);
  for(const t of [color,data,normal])t.dispose();
});

test('a material carries clearcoat, sheen, texture slots with the right usage, alpha and normalScale',t=>{
  const {objects}=build(t,make({clearcoat:.8,clearcoatRoughness:.2,sheen:.5,sheenColor:'#ff00ff',sheenRoughness:.3,
    baseColorTexture:'t',emissiveTexture:'t',normalTexture:'n',roughnessTexture:'n',metallicTexture:'n',normalScale:2}));
  const m=objects.get('a').material;
  equal(m.clearcoat,.8);equal(m.clearcoatRoughness,.2);equal(m.sheen,.5);equal(m.sheenRoughness,.3);
  equal(m.sheenColor.getHexString(),'ff00ff');
  equal(m.map.colorSpace,SRGBColorSpace);equal(m.emissiveMap,m.map);
  for(const map of [m.normalMap,m.roughnessMap,m.metalnessMap])equal(map.colorSpace,NoColorSpace);
  equal(m.roughnessMap,m.metalnessMap);notDeepEqual(m.normalMap,m.map);
  equal(m.normalScale.x,2);equal(m.vertexColors,false);equal(m.onBeforeCompile===m.constructor.prototype.onBeforeCompile,true);
});

test('alpha modes map to Three blending, testing or opacity-only',t=>{
  const state=extra=>{const m=build(t,make(extra)).objects.get('a').material;return [m.transparent,m.alphaTest,m.opacity]};
  deepEqual(state({}),[false,0,1]);
  deepEqual(state({opacity:.4}),[true,0,.4]);
  deepEqual(state({alphaCutoff:.5}),[false,.5,1]);
  deepEqual(state({opacity:.4,alphaCutoff:.1}),[true,.1,.4]);
  deepEqual(state({alphaMode:'blend'}),[true,0,1]);
  deepEqual(state({alphaMode:'mask',alphaCutoff:.25}),[false,.25,1]);
});

test('triplanar patches every Three shader stage they target and refuses a missing chunk',()=>{
  const shader={uniforms:{},vertexShader:ShaderLib.physical.vertexShader,fragmentShader:ShaderLib.physical.fragmentShader};
  applyTriplanar(shader,.5);
  equal(shader.uniforms.tpScale.value,.5);
  ok(shader.vertexShader.includes('vTpPos=position'));
  for(const needle of ['tpSample(map)','tpSample(emissiveMap)','tpSample(roughnessMap)','tpSample(metalnessMap)','tpNormal(normalMap'])
    ok(shader.fragmentShader.includes(needle),needle);
  equal(TRIPLANAR_PATCHES.length,8);
  throws(()=>applyTriplanar({uniforms:{},vertexShader:'',fragmentShader:''},1),/patch target missing/);
  const {onBeforeCompile}=build.call(null,{after(){}},make({baseColorTexture:'t',mapping:'triplanar',mappingScale:2})).objects.get('a').material;
  const compiled={uniforms:{},vertexShader:ShaderLib.physical.vertexShader,fragmentShader:ShaderLib.physical.fragmentShader};
  onBeforeCompile(compiled);equal(compiled.uniforms.tpScale.value,2);
});

test('mesh colors become a colour attribute used with vertexColors materials',t=>{
  const source={version:'2',materials:[{id:'m',vertexColors:true}],nodes:[{id:'a',material:'m',
    mesh:{positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2],colors:[1,0,0,0,1,0,0,0,1]}}]};
  const a=build(t,source).objects.get('a');
  equal(a.material.vertexColors,true);
  deepEqual([...a.geometry.attributes.color.array],[1,0,0,0,1,0,0,0,1]);
  equal(a.geometry.attributes.color.itemSize,3);
});

test('declarative instances build one InstancedMesh under the node transform',t=>{
  const source={version:'2',nodes:[{id:'a',primitive:{kind:'sphere',radius:.1},position:[10,0,0],scale:2,
    instances:[{},{position:[1,2,3]},{position:[0,0,1],rotation:[0,90,0],scale:[1,2,3]}]}]};
  const {objects,scene}=build(t,source),mesh=objects.get('a');
  equal(mesh.isInstancedMesh,true);equal(mesh.count,3);equal(scene.children.includes(mesh),true);
  const row=new Matrix4(),p=new Vector3(),q=new Quaternion(),s=new Vector3();
  mesh.getMatrixAt(1,row);row.decompose(p,q,s);deepEqual(p.toArray(),[1,2,3]);
  mesh.getMatrixAt(2,row);row.decompose(p,q,s);
  deepEqual(s.toArray(),[1,2,3]);ok(Math.abs(q.y-Math.SQRT1_2)<1e-12);
  mesh.updateMatrixWorld();
  equal(mesh.matrixWorld.elements[0],2);equal(mesh.matrixWorld.elements[12],10);
  ok(mesh.boundingSphere);
  const empty=build(t,{version:'2',nodes:[{id:'e',primitive:{kind:'box'},instances:[]}]}).objects.get('e');
  equal(empty.count,0);
});

test('the full texture and instance budgets build, and one more is refused',t=>{
  const textures=Array.from({length:32},(_,i)=>({id:'t'+i,kind:'procedural',procedural:{type:types[i%types.length]}}));
  const built=build(t,{version:'2',textures,nodes:[{id:'a',primitive:{kind:'box'},
    instances:Array.from({length:1024},(_,i)=>({position:[i%100,0,0]}))}]});
  equal(built.objects.get('a').count,1024);
  throws(()=>buildSceneV2({version:'2',textures:[...textures,{id:'x',kind:'procedural',procedural:{type:'solid'}}],
    nodes:[{id:'a',primitive:{kind:'box'}}]}),/textures/);
});
