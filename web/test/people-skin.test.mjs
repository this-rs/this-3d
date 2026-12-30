import {test} from 'node:test';
import {equal,ok,match,deepEqual} from 'node:assert/strict';
import {AnimationClip,AnimationMixer,Bone,BufferGeometry,Float32BufferAttribute,Group,Matrix4,Mesh,MeshStandardMaterial,ShaderLib,Texture,Vector4} from 'three';
import {createFacialActions,lipContact,createFoldResponse,joinSkinCharts,createSkin,guardCrown} from '../presentation/people-skin.js';
import {digitalFrames,dressSurface} from '../presentation/people-surface.js';

function pose(){
  const morphTargetDictionary={'mouth-smile':0,'brow-up':1,'eye-blink':2,'jaw-open':3,'mouth-close':4};
  return {morphTargetDictionary,morphTargetInfluences:[0,0,0,0,0]};
}

test('facial creases load faster than they relax, while lip admission tracks the actual pose',()=>{
  const face=pose(),w=face.morphTargetInfluences;
  const {update,brow,mouth,opening}=createFoldResponse(face);
  update(1);
  w[0]=w[1]=w[3]=1;
  update(1.05);
  equal(opening.value,1);
  ok(mouth.x>.75&&mouth.x<.85&&brow.z>0);
  equal(brow.x,mouth.x);
  const loaded=mouth.x;
  w.fill(0);
  update(1.05);
  equal(mouth.x,loaded);
  equal(opening.value,0);
  w[3]=.71;
  update(1.05);update(1.05);
  equal(opening.value,.71);
  equal(mouth.x,loaded);
  w[3]=0;
  update(1.10);
  equal(opening.value,0);
  ok(mouth.x>loaded*.5&&mouth.x<loaded);
  w[2]=1;
  update(0);
  equal(mouth.x,0);
  ok(brow.z>.4);
  w[2]=0;
  update(5);
  deepEqual(brow.toArray(),[0,0,0,0]);
});

test('native age is not applied twice, a paused change and perfusion recovery are independent',()=>{
  const root=new Group();
  for(const name of ['Head','Spine2','LeftArm','LeftForeArm','RightArm','RightForeArm']){
    const bone=new Bone();bone.name=name;root.add(bone);
  }
  const face=Object.assign(new Mesh(),pose());
  face.material.name='face';
  face.material.userData.this={age:35};
  root.add(face);
  const {update,setSkin,uniforms:{softAge,softHead,skinState}}=createSkin(root,{age:35,veins:0});
  update(0,false);
  equal(softAge.value,0);
  equal(skinState.value.x,0);
  const before=softHead.value.y;
  setSkin({age:87,veins:3});
  update(0,false);
  equal(softAge.value,1);
  ok(softHead.value.y<before);
  equal(skinState.value.x,2);
  setSkin({age:NaN,veins:Infinity});
  update(4,true);
  ok(Math.abs(skinState.value.y-1+Math.exp(-1))<1e-8);
  update(18,false);
  ok(skinState.value.y<.24&&skinState.value.y>.22);
  equal(softAge.value,1);
  equal(skinState.value.x,2);
});

function compile(m,lib){
  const shader={uniforms:{},vertexShader:lib.vertexShader,fragmentShader:lib.fragmentShader};
  m.onBeforeCompile(shader);
  return shader;
}

test('shadow and surface passes use the same deformation on every exposed chart',()=>{
  const field={softAge:{value:.7}};
  for(const name of ['face','body','head']){
    const g=new BufferGeometry(),m=new MeshStandardMaterial({name,normalMap:new Texture(),aoMap:new Texture()});
    g.setAttribute('position',new Float32BufferAttribute([.24,.857,.022],3));
    g.setAttribute('_skinpath',new Float32BufferAttribute([1,0,0,1.8],4));
    m.userData.this={teint:{}};
    const mesh=new Mesh(g,m);
    dressSurface(mesh,null,field);
    equal(g.attributes.skinVessel.count,1);
    for(const [pass,lib] of [[m,ShaderLib.standard],[mesh.customDepthMaterial,ShaderLib.depth],
      [mesh.customDistanceMaterial,ShaderLib.distance]]){
      const shader=compile(pass,lib);
      equal(shader.uniforms.softAge,field.softAge);
      equal(!!pass.defines.PEOPLE_FACE,name==='face');
      equal(!!pass.defines.PEOPLE_BODY,name==='body');
      if(name==='face')match(shader.vertexShader,/<morphtarget_vertex>[\s\S]*lidLift\(transformed\+moved\)[\s\S]*<skinning_vertex>/);
      if(name==='face'){
        match(shader.vertexShader,/transformed\.z\+=lidLift/);
        match(shader.vertexShader,/transformed\+=normal.*sculptMM\(uv\*1024\.\)/);
        if(pass===m){
          match(shader.fragmentShader,/return exposed\*mix\(axial,tail/);
          const field=shader.vertexShader.match(/float faceHeightMM[^]*?\n}/)[0];
          ok(shader.fragmentShader.includes(field));
          match(shader.fragmentShader,/relief=faceHeightMM\(chart,warp,varied\)/);
          match(shader.fragmentShader,/glint.color\*=coat[^]*?light.color\*=1\.-coat/);
        }
      }
      equal(shader.vertexShader.includes('vDirectionalShadowCoord[0]+=along'),
        pass===m&&name!=='body');
      match(shader.vertexShader,/transformed\+=moved;[\s\S]*#include <skinning_vertex>/);
    }
  }
});

test('only an annotated mouth with its aperture and tissue data overrides standard light',()=>{
  const g=new BufferGeometry(),m=new MeshStandardMaterial();
  m.userData.this={bouche:true};
  const field={lipOpening:{value:0}},mesh=new Mesh(g,m),base=m.onBeforeCompile;
  dressSurface(mesh,null,field);
  equal(m.onBeforeCompile,base);
  g.setAttribute('_kind',new Float32BufferAttribute([3],1));
  g.setAttribute('color',new Float32BufferAttribute([1,1,1,.6],4));
  dressSurface(mesh,null,field);
  const shader=compile(m,ShaderLib.standard);
  equal(shader.uniforms.lipOpening,field.lipOpening);
  match(shader.vertexShader,/oralKind=_kind/);
  match(shader.vertexShader,/oralFrame\*=mat3\(skinMatrix\)/);
  match(shader.fragmentShader,/length\(intercept\)/);
  match(shader.fragmentShader,/faceSun\(n,light.direction\)/);
  match(shader.fragmentShader,/indirectDiffuse\*=aperture/);
  equal(m.defines.PEOPLE_DENTAL,undefined);
  g.setAttribute('_dental',new Float32BufferAttribute([11,.8,.58,.02],4));
  dressSurface(mesh,null,field);
  const tooth=compile(m,ShaderLib.standard);
  equal(m.defines.PEOPLE_DENTAL,1);
  match(tooth.vertexShader,/oralDental=_dental;[\s\S]*#else[\s\S]*transformed.xy/);
  match(tooth.fragmentShader,/scatter=.*oralDental.z/);
  match(tooth.fragmentShader,/roughnessFactor\+=.*oralDental.w/);
});

test('corneal shading tracks eye orientation while the pupils share the same response',()=>{
  const lid={value:.21},hippus={value:.061};
  for(const sign of [-1,1]){
    const g=new BufferGeometry(),m=new MeshStandardMaterial();
    g.setAttribute('_seen',new Float32BufferAttribute([1,1,1,1],4));
    m.userData.this={oeil:{iris:[.04,.02,.012]}};
    const mesh=new Mesh(g,m);
    mesh.position.x=sign*.031;
    dressSurface(mesh,lid,{hippus});
    const shader=compile(m,ShaderLib.standard);
    mesh.rotation.y=.1;
    equal(shader.uniforms.eyePose.value,mesh.quaternion);
    equal(shader.uniforms.eyeSide.value,sign);
    equal(shader.uniforms.hippus,hippus);
    equal(shader.uniforms.lid,lid);
    match(shader.vertexShader,/socket=.*cross\(eyePose/);
    match(shader.fragmentShader,/margin=socket.y/);
  }
});

test('doubt raises one lateral brow, contempt recruits one smile and both follow the actual fade',()=>{
  const face=pose(),mixer=new AnimationMixer(new Group());
  const clips=['doubt','contempt','custom'].map(name=>new AnimationClip(name,2,[]));
  const {uniforms,bindExpressions,update}=createFacialActions(face);
  const {facialPull,facialLift,facialSmile}=uniforms;
  bindExpressions(clips,mixer);
  const doubt=mixer.clipAction(clips[0]).play();
  mixer.setTime(0);
  update();
  const near=(a,b)=>ok(Math.abs(a-b)<1e-5,`${a} vs ${b}`);
  // The corresponding stage tracks average the two halves.
  near(.255+facialLift.value[2],0);
  near(.255+facialLift.value[3],.75);
  near(.25+facialPull.value[0],.5);
  near(.25+facialPull.value[1],0);
  doubt.fadeOut(.32);
  const contempt=mixer.clipAction(clips[1]).fadeIn(.32).play();
  mixer.setTime(.16);
  update();
  near(facialSmile.value[0],.305/2);
  near(facialPull.value[1],-.25/2);
  mixer.setTime(.34);
  update();
  near(.325-facialSmile.value[0],.02);
  near(.325+facialSmile.value[0],.63);
  contempt.stop();
  mixer.clipAction(clips[2]).play();
  mixer.setTime(.5);
  update();
  for(const field of [facialPull,facialLift,facialSmile])deepEqual([...field.value],[0,0,0,0]);
});

test('stretching the mouth is independent of smiling and wider lids still close in a blink',()=>{
  const face=pose(),mixer=new AnimationMixer(new Group());
  const fear=new AnimationClip('fear',2,[]);
  const {uniforms,bindExpressions,update}=createFacialActions(face);
  const folds=createFoldResponse(face);
  bindExpressions([fear],mixer);
  mixer.clipAction(fear).play();
  mixer.setTime(0);
  face.morphTargetInfluences[0]=.402;
  update();
  folds.update(0,0,uniforms.facialSmile.value[1]);
  ok(folds.mouth.x<.001);
  ok(uniforms.facialLidPress.value.x>.15);
  face.morphTargetInfluences[2]=1;
  update();
  equal(uniforms.facialLidPress.value.x,0);
});

test('a lip press respects measured jaw travel on both visible skin and mouth lining',()=>{
  const root=new Group();
  const face=new Mesh(),inside=new Mesh();
  const geometry=face.geometry;
  geometry.setAttribute('uv',new Float32BufferAttribute([.5,547/1024,.5,621/1024],2));
  geometry.morphTargetsRelative=true;
  const delta=(a,b)=>new Float32BufferAttribute([0,a*.001,0,0,b*.001,0],3);
  geometry.morphAttributes.position=[delta(-.8,38),delta(3.5,.4),delta(-2.5,-35)];
  for(const m of [face,inside]){
    m.morphTargetDictionary={'mouth-close':0,'brow-down':1,'jaw-open':2};
    m.morphTargetInfluences=[.36,1,0];
    root.add(m);
  }
  const solve=lipContact(face,root);
  solve([-.1,-.05]);
  const close=face.morphTargetInfluences[0];
  ok(Math.abs(38.8*close-3.1*.925-.28)<1e-5);
  equal(inside.morphTargetInfluences[0],close);
  solve([-.1,-.05]);
  equal(face.morphTargetInfluences[0],close);
  for(const m of [face,inside])m.morphTargetInfluences.splice(0,3,.25,0,.4);
  solve([0,0]);
  equal(face.morphTargetInfluences[0],.25);
  equal(inside.morphTargetInfluences[0],.25);

  // The detailed model already includes the corrective for its own jaw range.
  for(const m of [face,inside]){
    m.morphTargetDictionary.press=3;
    m.morphTargetInfluences=[.36,1,0,.8];
  }
  lipContact(face,root)([-.1,-.05]);
  for(const m of [face,inside])deepEqual(m.morphTargetInfluences,[.36,1,0,.8]);
});

function handFixture(){
  const geometry=new BufferGeometry(),bones=[],boneInverses=[],indices=[],pad=[],tips=[];
  for(const name of ['Left','Right'])for(const digit of ['Thumb','Index','Middle','Ring','Pinky']){
    const x=(name==='Left'?1:-1)*.19;
    for(let i=1;i<=3;i++){
      const bone=new Bone();bone.name=name+'Hand'+digit+i;
      bone.position.set(1,2,3);
      bones.push(bone);
      boneInverses.push(new Matrix4().makeTranslation(-x,i*.02,0));
    }
    const length=11+tips.length;
    tips.push(new Vector4(x,-.06-.001*length,0,1));
    indices.push(bones.length-1,0,0,0);
    pad.push(5+.3*tips.length,length);
  }
  geometry.setAttribute('digitPad',new Float32BufferAttribute(pad,2));
  geometry.setAttribute('skinIndex',new Float32BufferAttribute(indices,4));
  return {mesh:{skeleton:{bones,boneInverses},geometry},geometry,tips,pad,bones};
}

test('finger millimetres are fitted to each terminal bone and measured pad, independently of pose',()=>{
  const {mesh,geometry,tips,pad,bones}=handFixture();
  const frame=digitalFrames(mesh,817),rows=frame.digitAxes.value;
  equal(rows.length,30);
  deepEqual(frame.digitStart.value.toArray(),[0,15]);
  const phases=new Set();
  for(let i=0;i<tips.length;i++){
    const [across,along,meta]=rows.slice(3*i,3*i+3);
    ok(Math.abs(across.dot(tips[i]))<1e-6);
    ok(Math.abs(along.dot(tips[i])-11-i)<1e-6);
    equal(meta.y,i+11);ok(Math.abs(meta.z-5-.3*(i+1))<1e-5);
    phases.add(meta.x);
  }
  equal(phases.size,10);
  bones[1].rotation.z=.73;bones[1].updateMatrixWorld(true);
  deepEqual(digitalFrames(mesh,817),frame);
  ok(digitalFrames(mesh,818).digitAxes.value[2].x!==rows[2].x);
  deepEqual([...geometry.attributes.digitPad.array],[...Float32Array.from(pad)]);
  // An incompatible second joint cannot supply a valid phalanx axis.
  bones[4].name='unrecognised';
  equal(digitalFrames(mesh,817),undefined);
});

test('ridge pitch follows the measured pad and each core-to-delta chart closes in float precision',()=>{
  const {mesh,geometry}=handFixture();
  for(const seed of [0,817,0xffffffff,56,233,56897]){
    const {digitAxes,digitSpan}=digitalFrames(mesh,seed);
    equal(digitSpan.value.length,10);
    for(const [i,span] of digitSpan.value.entries()){
      const {y:length,z:radius,w:pitch}=digitAxes.value[i*3+2];
      ok(pitch>=.365&&pitch<=.526);
      ok(span.y>.12*length&&span.y<.25*length);
      ok(span.x>.32*radius&&span.x<.78*radius);
      // The elliptic angle changes by 2π past the triradius. Both
      // limits must yield the same ridge, independent of axial phase.
      const period=.60*Math.PI*Math.fround(span.x)/Math.fround(pitch);
      for(const axis of [-4.3,.73,8.2]){
        const left=Math.cos(axis+period*Math.PI),right=Math.cos(axis-period*Math.PI);
        ok(Math.abs(left-right)<.00003);
      }
    }
  }
  const get=()=>digitalFrames(mesh,817).digitAxes.value;
  const before=get();
  geometry.attributes.digitPad.setXY(4,8.25,18.1);
  const after=get();
  ok(after[14].w>before[14].w);
  equal(after[14].x,before[14].x);
  deepEqual(after.slice(15),before.slice(15));
});

test('raised skin, colour and both shadows agree on where papillary ridges end',()=>{
  const {mesh:hand,geometry:g,tips}=handFixture();
  g.setAttribute('position',new Float32BufferAttribute(tips.flatMap(p=>[p.x,p.y,p.z]),3));
  const m=new MeshStandardMaterial({name:'body',normalMap:new Texture(),aoMap:new Texture()});
  m.userData.this={teint:{}};
  const mesh=new Mesh(g,m);
  mesh.skeleton=hand.skeleton;
  dressSurface(mesh,null,{});
  let mask;
  for(const [pass,lib] of [[m,ShaderLib.standard],
    [mesh.customDepthMaterial,ShaderLib.depth],[mesh.customDistanceMaterial,ShaderLib.distance]]){
    const shader={...lib,uniforms:{},defines:{...pass.defines,PEOPLE_RAISED:1}};
    pass.onBeforeCompile(shader);
    const {vertexShader:v,fragmentShader:f}=shader;
    const support=v.match(/float ridgeSupport\([^]*?\n}/)?.[0];
    ok(support);
    mask??=support;
    equal(support,mask);
    match(v,/palmar=volarMask\(palmarChart\.z\)\*\(1\.-palmarChart\.w\)/);
    ok(!v.includes('palmDetail('));
    if(pass!==m)continue;
    ok(f.includes(support));
    match(f,/handPalm=supportPalm\*palmarChart\.w/);
    match(f,/palmVisible\*palmDetail\(palmarChart\.xy/);
    // Both sides must lose the ridge wave, the sweat ducts and their
    // unresolved variance together. The dorsal network stays available.
    match(f,/if\(support>\.001\)[^]*?variance=.*\*support;[^]*?ridgeWave\([^]*?sweatDuct\(/);
    match(f,/printMetrics,supportPalm,smoothstep\([^)]*,-digitFold\.z\)/);
    // The base tissue no longer changes with a digit number, UV
    // projection or the availability of the high-detail patch.
    match(f,/float supportPalm=volarMask\(palmarChart\.z\)/);
    match(f,/skinNetwork\(grainPoint,footprintMM,pad,pressure,compressed,softMaturity,skinOrigin\)/);
    match(f,/vec3 grainPoint=skinBind;/);
    match(f,/fingerGloss=vec2\(handArea,pad\)/);
    ok(!/sideSkin\(|perfusion\+=visible|perfusion\+=.*palmVisible/.test(f));
    ok(!v.includes('tissueCells('));
    // A skeleton with no wrist frame retains neutral palm dimensions.
    deepEqual(shader.uniforms.palmScale.value.toArray(),[1,1]);
  }
});

test('the dorsal plate mask preserves skin detail and palmar contact in the colour pass only',()=>{
  const g=new BufferGeometry(),m=new MeshStandardMaterial({name:'body',normalMap:new Texture(),aoMap:new Texture()});
  g.setAttribute('position',new Float32BufferAttribute([.23,.86,.01],3));
  m.userData.this={teint:{}};
  const mesh=new Mesh(g,m);
  dressSurface(mesh,null,{});
  m.defines.PEOPLE_NAILS=1;m.userData.nailLayer={value:1};
  const shader=compile(m,ShaderLib.standard);
  match(shader.fragmentShader,/fwidth\(printFrame.z\)/);
  match(shader.fragmentShader,/footprint\/pitch/);
  match(shader.fragmentShader,/nailWall=distal\*\(1.-volar\)/);
  const mask=shader.fragmentShader.indexOf('.95*nailBlend');
  ok(mask>=0 && mask<shader.fragmentShader.indexOf('normal=normalize(normal-grad)'));
  ok(!compile(mesh.customDepthMaterial,ShaderLib.depth).fragmentShader.includes('vec4 fingerprint('));
});

test('crown padding admits bilinear AO footprints on both charts and preserves UV orientation',()=>{
  for(const [name,seam,side] of [['face',8.7/2048,512],['head',12.8/1024,256]]){
    const g=new BufferGeometry(),m=new MeshStandardMaterial({name,aoMap:new Texture()});
    const v=Array.from({length:513},(_,i)=>[.5,seam+i/1024]).flat();
    const uv=new Float32BufferAttribute(v,2);
    m.userData.this={teint:true};
    g.setAttribute('uv',uv);
    guardCrown(new Mesh(g,m));
    const mapped=g.getAttribute('uv');
    ok((mapped.getY(0)-seam)*side>2);
    for(let i=1;i<uv.count;i++){
      equal(mapped.getX(i),uv.getX(i));
      ok(mapped.getY(i)>mapped.getY(i-1));
      equal(uv.getY(i),Math.fround(v[2*i+1]));
      if(uv.getY(i)>=.121)equal(mapped.getY(i),uv.getY(i));
    }
  }
});

test('crown contraction pins only fragile triangles on a decimated chart',()=>{
  const geometry=new BufferGeometry(),material=new MeshStandardMaterial({name:'face',aoMap:new Texture()});
  material.userData.this={teint:true};
  const uv=new Float32BufferAttribute([.25,.04, .5,.025, .75,.010009, .1,.011, .15,.011, .1,.033],2);
  geometry.setAttribute('uv',uv);
  geometry.setIndex([0,1,2,3,4,5]);
  guardCrown(new Mesh(geometry,material));
  const result=geometry.attributes.uv;
  for(let i=0;i<3;i++)equal(result.getY(i),uv.getY(i));
  for(let i=3;i<6;i++)ok(result.getY(i)>uv.getY(i));
});

test('skin charts meet on matching points only, with live donor images and an independent depth pass',()=>{
  function chart(name,z,offset){
    const g=new BufferGeometry();
    const material=new MeshStandardMaterial({name,map:new Texture(),normalMap:new Texture(),aoMap:new Texture()});
    material.userData.this={teint:true};
    g.setAttribute('position',new Float32BufferAttribute([0,1.7,0, .009,1.7,0, 0,1.7,z],3));
    g.setAttribute('normal',new Float32BufferAttribute([0,1,0, 0,1,0, 0,1,0],3));
    g.setAttribute('uv',new Float32BufferAttribute([offset,.01, offset+.01,.01, offset,.025],2));
    g.setAttribute('_skinpath',new Float32BufferAttribute([0,1,0,4,0,1,0,4,0,1,0,4],4));
    g.setIndex([0,1,2]);
    return new Mesh(g,material);
  }
  const face=chart('face',.01,.22),head=chart('head',-.01,.81);
  const field=joinSkinCharts(face,head);
  for(const [mesh,peer] of [[face,head],[head,face]]){
    const join=mesh.geometry.attributes.skinJoin;
    for(let i=0;i<2;i++){
      equal(join.getZ(i),1);
      ok(Math.abs(join.getX(i)-peer.geometry.attributes.uv.getX(i))<1e-5);
    }
    equal(join.getZ(2),0);
    dressSurface(mesh,null,field);
    const light=compile(mesh.material,ShaderLib.standard);
    equal(light.uniforms.neighbourTint.value,peer.material.map);
    equal(light.uniforms.neighbourSheet.value,peer.material.aoMap);
    match(light.vertexShader,/peerChart=skinJoin/);
    ok(!compile(mesh.customDepthMaterial,ShaderLib.depth).vertexShader.includes('peerChart'));
  }
  head.geometry.attributes.normal.setY(0,-1);
  joinSkinCharts(face,head);
  equal(head.geometry.attributes.skinJoin.getZ(0),0);
  equal(face.geometry.attributes.skinJoin.getZ(0),0);
});

test('the additive controller and the mixer feed the same facial action weights',()=>{
  const {uniforms,bindExpressions,update}=createFacialActions(pose());
  const clip=new AnimationClip('fear',2,[]);
  let w=.5;
  bindExpressions([clip],name=>name==='fear'?w:0);
  update();
  ok(Math.abs(uniforms.facialSmile.value[1]-.201)<1e-6);
  w=0;update();
  equal(uniforms.facialSmile.value[1],0);
});
