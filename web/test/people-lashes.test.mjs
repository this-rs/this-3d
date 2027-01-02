import {test} from 'node:test';
import {deepEqual,equal,match,ok} from 'node:assert/strict';
import {BufferGeometry,Float32BufferAttribute,Group,MeshStandardMaterial,ShaderLib,SkinnedMesh} from 'three';
import {lightPeople} from '../examples/descent/people-light.js';
import {createLidEdges,dressLashes} from '../presentation/people-lashes.js';

function ribbon(){
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([-1,0,0,1,0,0,-.5,2,1,.5,2,1],3));
  g.setAttribute('uv',new Float32BufferAttribute([.96,.05,.96,.05,.96,.95,.96,.95],2));
  g.setIndex([0,1,2,1,3,2]);
  return new SkinnedMesh(g,new MeshStandardMaterial({alphaTest:.04}));
}

test('paired rims carry a common centreline step and opposite signed radii through Nadir',()=>{
  const mesh=ribbon(),{material,geometry}=mesh,faceBlend={value:1};
  dressLashes(mesh,material,{faceBlend});
  deepEqual([...geometry.attributes.lashStep.array],
    [0,2,1,-1,0,2,1,1,0,-2,-1,-.5,0,-2,-1,.5]);
  equal(material.alphaTest,0);
  lightPeople(mesh,{uniforms:{}},{});
  const shader={...ShaderLib.standard,uniforms:{}};
  material.onBeforeCompile(shader);
  equal(shader.uniforms.faceBlend,faceBlend);
  for(const height of [720,360]){
    material.onBeforeRender({getCurrentViewport:v=>v.set(0,0,640,height)});
    equal(shader.uniforms.lashViewport.value.w,height);
  }
  match(shader.vertexShader,/axisStep.z\+=lidLift\(transformed\+axisStep\)-lift/);
  match(shader.vertexShader,/getMorph\(neighbour/);
  match(shader.vertexShader,/<morphtarget_vertex>[\s\S]*<skinning_vertex>[\s\S]*<project_vertex>[\s\S]*gl_Position.xy\+=/);
  match(shader.fragmentShader,/faceSun\(n,light.direction\)/);
  match(shader.fragmentShader,/peopleVisibility\(vViewPosition\)/);
});

test('other hair cards retain their original material and geometry',()=>{
  const mesh=ribbon();
  mesh.geometry.attributes.uv.setX(2,.5);
  dressLashes(mesh,mesh.material,{});
  equal(mesh.geometry.hasAttribute('lashStep'),false);
  equal(mesh.material.alphaTest,.04);
});

function eyelids(){
  const group=new Group(),g=new BufferGeometry(),face=new BufferGeometry();
  const mesh=new SkinnedMesh(g,new MeshStandardMaterial()),skin=new SkinnedMesh(face,new MeshStandardMaterial());
  skin.material.name='face';
  group.add(mesh,skin);
  mesh.morphTargetDictionary={'eye-blink':0,'mouth-smile':1};
  const p=[],uv=[],normals=[],indices=[],f=[],blink=[],smile=[];
  for(const sign of [1,-1]){
    for(const y of sign===1?[.004,.008]:[-.008,-.004]){
      for(const x of [.018,.046]){
        f.push(x,1.6+y,.096);
        blink.push(0,sign===1?-.008:0,0);
        smile.push(0,x*.02,0);
      }
    }
    const count=sign===1?190:43;
    for(let i=0;i<count;i++){
      const n=p.length/3;
      for(let k=0;k<8;k++){
        if(k){
          const a=n+2*k-2;
          indices.push(a,a+1,a+2,a+1,a+3,a+2);
        }
        for(const edge of [-1,1]){
          p.push(.021+i/(count-1)*.021+edge*.00005,1.6+sign*(.004+k*.0004),.096+k*.0007);
          normals.push(edge,0,0);
          uv.push(i/count,.05+.9*k/7);
        }
      }
    }
  }
  g.setIndex(indices);
  g.setAttribute('position',new Float32BufferAttribute(p,3));
  g.setAttribute('uv',new Float32BufferAttribute(uv,2));
  g.setAttribute('normal',new Float32BufferAttribute(normals,3));
  g.morphAttributes.position=[blink,smile].map(()=>new Float32BufferAttribute(new Float32Array(p.length),3));
  face.setIndex([0,1,2,1,3,2,4,5,6,5,7,6]);
  face.setAttribute('position',new Float32BufferAttribute(f,3));
  face.setAttribute('uv',new Float32BufferAttribute(new Float32Array(16).fill(.35),2));
  face.morphAttributes.position=[blink,smile].map(values=>new Float32BufferAttribute(values,3));
  face.morphTargetsRelative=g.morphTargetsRelative=true;
  return mesh;
}

test('lashes attach to the face in every pose, rolling with the upper lid without adding strips',()=>{
  const mesh=eyelids(),g=mesh.geometry;
  const {position:source}=g.attributes,original=source.array.slice(),index=g.index;
  dressLashes(mesh,mesh.material,{});
  const {position:p,lashStep:step,lashRootUV:roots}=g.attributes;
  const [blink,smile]=g.morphAttributes.position;
  const rows=[new Set(),new Set()];
  let upper=0,down=0;
  equal(g.index,index);
  equal(p.count,233*16);
  deepEqual(source.array,original);
  for(let i=0;i<p.count;i+=16){
    const x=(p.getX(i)+p.getX(i+1))/2,top=p.getY(i)>1.6;
    if(top)upper++;
    // Only the flat part has equally spaced rows. The last few
    // follicles follow the guide around the outer corner.
    const inset=Math.abs(p.getY(i)-1.6)-.00408;
    if(x<.042)rows[top?0:1].add(Math.floor(.01+inset/(top?.00079:.00054)*(top?5:3)));
    ok(x>.0218&&x<.045);
    ok(Math.abs(p.getZ(i)-(.096-.000085))<1e-6);
    ok(Math.abs(roots.getY(i)-.35)<.00001);
    ok(Math.abs(smile.getY(i)-.02*x)<1e-7);
    ok(Math.abs(blink.getY(i)-(top?-.008:0))<1e-7);
    ok(Math.abs(step.getW(i+14))<.08*Math.abs(step.getW(i)));
    const dy=p.getY(i+14)-p.getY(i);
    ok((dy>0)===top);
    if(top&&dy+blink.getY(i+14)-blink.getY(i)<0)down++;
  }
  equal(upper,155);
  ok(down>upper*.95);
  deepEqual(rows.map(row=>row.size),[5,3]);
  const duplicate=eyelids();
  dressLashes(duplicate,duplicate.material,{});
  deepEqual(duplicate.geometry.attributes.position.array,p.array);
});

test('lower lashes leave small gaps between clusters and warm towards their tapered ends',()=>{
  const mesh=eyelids(),g=mesh.geometry;
  const source=new Float32BufferAttribute(new Float32Array(g.attributes.position.count*4).fill(.04),4);
  g.setAttribute('color',source);
  dressLashes(mesh,mesh.material,{});
  const {color,position}=g.attributes,roots=[];
  for(let i=0;i<position.count;i+=16){
    ok(color.getX(i+14)>color.getX(i));
    ok(color.getX(i+14)>color.getZ(i+14));
    ok(color.getW(i+14)<color.getW(i));
    if(position.getY(i)<1.6)roots.push((position.getX(i)+position.getX(i+1))/2);
  }
  roots.sort((a,b)=>a-b);
  const gaps=roots.slice(1).map((x,i)=>x-roots[i]);
  ok(gaps.filter(d=>d<.00014).length>=10);
  ok(gaps.filter(d=>d>.0005).length>=5);
  equal(source.getX(14),source.getX(0));
});

test('A partial blink rotates the whole lash around one moving follicle, preserving its arc',()=>{
  const mesh=eyelids();
  dressLashes(mesh,mesh.material,{});
  const g=mesh.geometry,{lashLever:lever,position}=g.attributes;
  const [blink]=g.morphAttributes.position;
  const shader={...ShaderLib.standard,uniforms:{}};
  mesh.material.onBeforeCompile(shader);
  match(shader.vertexShader,/transformed-=vec3\(shaft.x,mix[\s\S]*lidLift\(transformed[\s\S]*roll\*shaft.yz/);
  match(shader.vertexShader,/axisStep.yz=roll\*axisStep.yz/);
  const mid=(attr,i,k)=>(attr.getComponent(i,k)+attr.getComponent(i+1,k))/2;
  for(let root=0;root<position.count;root+=16){
    let arc=0,previous=[0,0,0];
    const turn=lever.getW(root);
    for(let i=root;i<root+16;i+=2){
      equal(lever.getW(i),turn);
      const x=lever.getX(i),y=lever.getY(i),z=lever.getZ(i);
      for(const weight of [-.21,0,.25,.5,.75,1]){
        const rotated=t=>[x,y*Math.cos(t)+z*Math.sin(t),z*Math.cos(t)-y*Math.sin(t)];
        const open=rotated(0),shut=rotated(turn),current=rotated(turn*weight);
        for(let k=0;k<3;k++){
          const base=mid(position,i,k)+weight*mid(blink,i,k)
            -(1-weight)*open[k]-weight*shut[k];
          ok(Math.abs(base-mid(position,root,k)-weight*mid(blink,root,k))<2e-7);
        }
        ok(Math.abs(Math.hypot(...current)-Math.hypot(x,y,z))<1e-8);
      }
      arc+=Math.hypot(x-previous[0],y-previous[1],z-previous[2]);
      previous=[x,y,z];
    }
    const chord=Math.hypot(...previous);
    ok(arc>chord*1.01,'both lower and upper shafts visibly curve');
  }
});

test('socket opening follows fitted lash roots and blink deltas independently of gaze',()=>{
  const head=new Group(),lash=ribbon(),eyes=[];
  head.name='Head';
  const position=[],offset=[],uv=[];
  for(const sign of [1,-1]){
    const eye=new Group();
    eye.name=sign===1?'eye_left':'eye_right';eye.position.x=.03*sign;
    eyes.push(eye);head.add(eye);
    for(const x of [-.9,-.6,-.3,0,.3,.6,.9])for(const side of [-1,1]){
      position.push(.03*sign+.01*x+side*.000055,(.00365-.003*x*x),.012);
      uv.push(.95,.05);
      offset.push(0,-.006,0);
    }
  }
  lash.material.name='hair';
  lash.geometry.setAttribute('position',new Float32BufferAttribute(position,3));
  lash.geometry.setAttribute('uv',new Float32BufferAttribute(uv,2));
  lash.geometry.morphAttributes.position=[new Float32BufferAttribute(offset,3)];
  lash.morphTargetInfluences=[0];
  head.add(lash);
  const {uniforms,update}=createLidEdges(head);
  const [upper,,right]=uniforms.lidEdges.value;
  update();
  equal(upper.x.toFixed(2),'3.50');equal(right.z.toFixed(2),'-3.00');
  eyes[0].rotation.x=.32;
  lash.morphTargetInfluences[0]=.5;
  update();update();
  equal(upper.x.toFixed(2),'0.50');equal(right.x.toFixed(2),'0.50');
});
