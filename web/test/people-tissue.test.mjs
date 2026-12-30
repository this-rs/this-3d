import {test} from 'node:test';
import {equal,deepEqual,match,ok} from 'node:assert/strict';
import {Bone,BufferGeometry,Float32BufferAttribute,Group,Matrix4,Mesh,MeshStandardMaterial,ShaderLib,Texture,Vector3,Vector4} from 'three';
import {createArmExposure,createFoldResponse,createSkin} from '../presentation/people-skin.js';
import {skinLandmarks} from '../presentation/people-soft.js';
import {createLipWindow} from '../presentation/people-mouth.js';
import {dressSurface} from '../presentation/people-surface.js';

const near=(a,b,tolerance=1e-4)=>ok(Math.abs(a-b)<tolerance,a+' versus '+b);

test('arm exposure follows each segment independently and is invariant to world motion',()=>{
  const root=new Group(),chest=new Bone();
  chest.name='Spine3';root.add(chest);
  for(const [side,x] of [['Left',.17],['Right',-.17]]){
    for(const [i,name] of ['Arm','ForeArm','Hand'].entries()){
      const joint=new Bone();joint.name=side+name;
      joint.position.set(x,-.3*i,0);chest.add(joint);
    }
  }
  const {update,value}=createArmExposure(root);
  const pose=()=>{root.updateMatrixWorld(true);update();};
  root.position.set(1452,100,1480);
  root.rotation.set(.5,.4,.9);pose();
  deepEqual(value.toArray(),[0,0,0,0]);
  const hand=root.getObjectByName('RightHand');
  hand.position.x-=.1;pose();ok(value.w>0&&value.w<1);
  hand.position.x-=.2;pose();deepEqual(value.toArray(),[0,0,0,1]);
  hand.position.x=-.17;
  root.getObjectByName('LeftForeArm').position.set(.17,.48,0);
  pose();near(value.x,1);near(value.w,0);
});

test('exposure clears only the arm contribution on both skin and clothing',()=>{
  for(const name of ['body','t-shirt']){
    const g=new BufferGeometry(),m=new MeshStandardMaterial({name,normalMap:new Texture(),aoMap:new Texture()});
    m.userData.this=name==='body'?{teint:true}:{toile:1};
    g.setAttribute('position',new Float32BufferAttribute([.23,1,.01,0,1,.1],3));
    g.setAttribute('skinIndex',new Float32BufferAttribute([1,0,0,0, 0,0,0,0],4));
    g.setAttribute('skinWeight',new Float32BufferAttribute([.75,.25,0,0, 1,0,0,0],4));
    const mesh=new Mesh(g,m),armExposure={value:new Vector4()};
    mesh.skeleton={bones:[{name:'Hips'},{name:'RightForeArm'}]};
    dressSurface(mesh,null,{armExposure});
    near(g.attributes.armContact.getW(0),.75,.003);
    equal(g.attributes.armContact.getW(1),0);
    const shader={...ShaderLib.standard,uniforms:{}};
    m.onBeforeCompile(shader);
    equal(shader.uniforms.armExposure,armExposure);
    match(shader.vertexShader,/armFree=clamp/);
    match(shader.fragmentShader,/float ambientOcclusion = .*?(openness|armFree)/);
  }
});

test('eye receives live age and limits the environment to the moving lid opening',()=>{
  const g=new BufferGeometry(),m=new MeshStandardMaterial();
  const softMaturity={value:.94},lid={value:.8};
  g.setAttribute('_seen',new Float32BufferAttribute([.5,.5,.5,1],4));
  m.userData.this={oeil:{iris:[.28,.17,.1]}};
  dressSurface(new Mesh(g,m),lid,{softMaturity});
  const shader={...ShaderLib.standard,uniforms:{}};
  m.onBeforeCompile(shader);
  equal(shader.uniforms.softMaturity,softMaturity);
  equal(shader.uniforms.lid,lid);
  match(shader.fragmentShader,/float pupil=.*softMaturity/);
  match(shader.fragmentShader,/float skyOpening=[\s\S]*indirectSpecular\*=skyOpening/);
});

test('native 26 and 54 year old skins preserve bind volume but respond differently to the same motion',()=>{
  function observe(native,age=native){
    const root=new Group(),face=new Mesh();
    for(const name of ['Head','Spine2','LeftArm','LeftForeArm','RightArm','RightForeArm']){
      const bone=new Bone();bone.name=name;root.add(bone);
    }
    face.material.name='face';
    face.material.userData.this={age:native};
    face.morphTargetDictionary={'mouth-smile':0};
    face.morphTargetInfluences=[1];
    root.add(face);
    const {update,uniforms:u}=createSkin(root,{age});
    root.updateMatrixWorld(true);
    update(0,false);
    const sag=u.softHead.value.y;
    face.morphTargetInfluences[0]=0;
    root.position.x=.02;
    root.updateMatrixWorld(true);
    for(let i=1;i<=5;i++)update(i/60,false);
    const lag=u.softHead.value.x,crease=u.skinMouth.value.x;
    root.rotation.z=Math.PI/2;
    root.updateMatrixWorld(true);
    update(2,false);
    return {sag,lag,crease,gravity:u.softHead.value.x,extra:u.softAge.value,age:u.softMaturity.value};
  }
  const a=observe(26),b=observe(54),c=observe(26,54);
  equal(a.extra,0);equal(b.extra,0);ok(c.extra>0);
  near(a.sag,b.sag,1e-10);
  ok(c.sag<b.sag);
  ok(b.age>a.age&&b.gravity<a.gravity&&b.crease>a.crease);
  ok(Math.abs(b.lag-a.lag)>1e-6);
  for(const key of ['age','lag','crease','gravity'])near(b[key],c[key],1e-10);
});

test('individual muscles load creases and age extends their recovery at any sampling rate',()=>{
  function recover(age,hz){
    const weights=[.7,.5,.5,.4,.6];
    const folds=createFoldResponse({morphTargetDictionary:{knit:0,squint:1,cheek:2,sneer:3,press:4},
      morphTargetInfluences:weights});
    folds.update(0,age);
    near(folds.brow.y,.7+.15*.5);
    ok(folds.brow.z>0&&folds.brow.w>0&&folds.mouth.x>0&&folds.mouth.y>0&&folds.mouth.z>0);
    equal(folds.opening.value,0);
    weights.fill(0);
    for(let i=1;i<=hz/6;i++)folds.update(i/hz,age);
    const crease=folds.brow.y;
    folds.update(4,age);
    equal(folds.brow.y,0);
    return crease;
  }
  const mature=recover(1,24);
  ok(mature>recover(0,24));
  near(mature,recover(1,120),1e-10);
});

test('lamp aperture follows the actual lips and corners, even when a jaw is held',()=>{
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([
    0,1.58,.11, 0,1.578,.11, -.02,1.579,.1, .02,1.579,.1],3));
  g.setAttribute('uv',new Float32BufferAttribute([512,546,512,618,434,580,590,580].map(v=>v/1024),2));
  g.morphTargetsRelative=true;
  g.morphAttributes.position=[new Float32BufferAttribute([
    0,0,0, 0,-.028,-.012, 0,0,0, .008,.004,0],3)];
  const face=new Mesh(g);
  const {update,uniforms:{lipCentre:{value:c},lipShape:{value:s},lipLift}}=createLipWindow(face);
  update();
  near(c.w,20);near(s.x,1);near(s.z,0);
  face.morphTargetInfluences[0]=1;
  face.position.y=5;
  update();update();
  near(c.w,24);near(s.x,15);near(s.z,2);near(c.y,1565);near(c.z,104);
  face.morphTargetDictionary['jaw-open']=0;
  update();
  near(lipLift.value,2.95);near(s.x,15+2.95/2);near(c.y,1565+2.95/2);
  face.morphTargetInfluences[0]=.05;
  update();
  equal(lipLift.value,0);
  face.morphTargetInfluences[0]=0;
  update();
  near(c.w,20);near(s.x,1);
  equal(createLipWindow(new Mesh()).uniforms.lipCentre.value.w,0);
});

test('bind landmarks retarget across stature and shoulder width without moving the mesh or UV splits',()=>{
  const names=['LeftFoot','Hips','Spine2','Spine3','LeftShoulder','Neck','Head','LeftHand','LeftForeArm','LeftArm'];
  const samples=[[108,94,-40],[0,962,-2],[0,1195,-53],[0,1376,-52],[25,1435,41],
    [0,1527,-32],[0,1587,-13],[233,845,19],[173,1098,-72],[149,1394,-48]];
  const mesh=new Mesh(new BufferGeometry());
  function build(positions){
    mesh.skeleton={bones:names.map(name=>({name})),
      boneInverses:positions.map(([x,y,z])=>new Matrix4().makeTranslation(-x*.001,-y*.001,-z*.001))};
    const p=new Float32BufferAttribute([...positions,positions[6]].flat().map(x=>x*.001),3);
    mesh.geometry.setAttribute('position',p);
    return p;
  }
  const reference=build(samples);
  equal(skinLandmarks(mesh),reference);
  const tall=build(samples.map(([x,y,z],i)=>[x*(i>=7?1.32:1.13),1.13*y,z*1.13]));
  const before=tall.array.slice(),points=skinLandmarks(mesh);
  for(let i=0;i<points.count;i++){
    const p=new Vector3().fromBufferAttribute(points,i);
    const target=new Vector3().fromBufferAttribute(reference,i);
    ok(p.distanceTo(target)<.00001);
  }
  deepEqual(tall.array,before);
  mesh.skeleton.boneInverses.pop();
  equal(skinLandmarks(mesh),tall);
});
