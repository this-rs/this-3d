import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import * as THREE from 'three';
import {WebGLAttributes} from 'three/src/renderers/webgl/WebGLAttributes.js';
import {bakeMeadow,createMeadow,instanceWrites} from '../examples/descent/meadow.js';

test('vegetation submits changed slots and preserves unsent writes across hidden frames',()=>{
  // Exercise Three's real upload and range merging, replacing only the GL calls.
  const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(8192),8);
  const writes=instanceWrites(buffer);
  let gpu,calls=0,sent=0;
  const renderer=()=>WebGLAttributes({
    createBuffer:()=>({}),bindBuffer(){},
    bufferData(_,array){gpu=array.slice();},
    bufferSubData(_,byteOffset,array,start,count){
      gpu.set(array.subarray(start,start+count),byteOffset/4);
      calls++;
      sent+=count;
    },
  });
  let attributes=renderer();
  function edit(i,n,value){
    buffer.array.fill(value,i,i+n);
    writes.mark(i,i+n);
  }
  function submit(){
    calls=sent=0;
    attributes.update(buffer,0);
    deepEqual(gpu,buffer.array);
    equal(buffer.updateRanges.length,0);
  }
  edit(0,8192,1);
  writes.publish();
  submit();
  edit(7,1,.75);
  edit(5120,8,2);
  writes.publish();
  submit();
  equal(sent,9);
  writes.publish();
  submit();
  equal(calls,0);
  // Hide a changed tail, then reuse it without rewriting its records.
  edit(7792,24,3);
  writes.publish();
  edit(0,16,4);
  writes.publish();
  submit();
  equal(sent,40);
  for(let i=0;i<8192;i+=512)edit(i,8,5);
  writes.publish();
  submit();
  ok(calls>0&&calls<=8);
  attributes=renderer();
  edit(40,8,6);
  writes.publish();
  submit();
});

test('packed meadow cells reproduce every streamed blade and clump after transfer',t=>{
  const height=(x,z)=>2.6+.16*z-.025*x;
  const sun=new THREE.Vector3(.748,.36,-.567).normalize();
  const shade={light:()=>.84,stamp(){}},seed=47;
  const packed=bakeMeadow(height,shade,sun,null,seed,height);
  const transfer=packed.flatMap(layer=>Object.values(layer).map(a=>a.buffer));
  equal(new Set(transfer).size,6);
  const restored=structuredClone(packed,{transfer});
  const camera=new THREE.PerspectiveCamera(54,16/9,.12,100000);
  const library={};
  t.after(()=>library.herbs.dispose());
  const samples=[undefined,restored].map(data=>{
    const group=new THREE.Group();
    const meadow=createMeadow(group,height,shade,sun,undefined,null,seed,height,null,data,library);
    t.after(()=>{
      meadow.dispose();
      for(const child of group.children){child.geometry.dispose();child.material.dispose();}
    });
    return ()=>{
      meadow.update(1.7,camera);
      return group.children.map(({geometry:g})=>{
        const {array,stride}=g.attributes.foot.data;
        return array.subarray(0,g.instanceCount*stride);
      });
    };
  });
  for(const [x,z] of [[0,0],[24,0],[43,26],[-140,13],[0,-17],[0,0]]){
    camera.position.set(x,1.7+height(x,z),z);
    camera.rotation.y=x/31;
    deepEqual(samples[0](),samples[1]());
  }
});

test('Nadir keeps the two meadow draws stable across the grass handover and camera culling', t => {
  const height = (x,z) => 6 + .02*x + .01*z;
  const sun = new THREE.Vector3(.748,.36,-.567).normalize();
  const group = new THREE.Group();
  const camera = new THREE.PerspectiveCamera(54,16/9,.12,100000);
  camera.position.set(17,height(17,-8)+1.7,-8);
  camera.rotation.set(0,-Math.PI/2,0,'YXZ');
  const shade = {light:()=>1,stamp(){}};
  const mask = new THREE.DataTexture(new Uint8Array([0,255,0,255]),2,2,THREE.RedFormat);
  const meadow = createMeadow(group,height,shade,sun,undefined,mask);
  t.after(() => {
    meadow.dispose();
    mask.dispose();
    for(const mesh of group.children) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  });
  equal(group.children.length,2);
  const [leaves,herbs] = group.children.map(mesh => mesh.geometry);
  // The shortened cards must still cover the atlas with four rows for
  // texture filtering. The top varies among the sixteen silhouettes.
  const {data,width} = group.children[1].material.uniforms.herbs.value.image;
  const side=width/4, tip=herbs.getAttribute('uv').getY(2)*side;
  for(let y=Math.round(tip)-4;y<side;y++)for(let row=0;row<4;row++)
    for(let i=0;i<width;i++)equal(data[4*(i+(row*side+y)*width)+3],0);
  // Check the blade culling sphere for a full gust at both ends of
  // the continuous height range. Its radius is convex in reach.
  const point=leaves.getAttribute('position');
  for(const reach of [0,.71])for(let i=0;i<point.count;i++) {
    const h=point.getY(i);
    const y=h*(1+reach*(1+2.2*THREE.MathUtils.smoothstep(h,.15,.26)));
    const gust=Math.hypot(.19,.061)*1.35*Math.max(0,y)**2;
    const r=Math.hypot(point.getX(i),point.getZ(i))+gust;
    ok(Math.hypot(r,y)<.46+.79*reach);
  }
  // The tighter handover bound deliberately adds a full gust to
  // a fully pressed leaf, without even reducing its height. At both
  // ends of the reach range the convex norm must fit all three shapes.
  for(const name of ['position','rosette','fallen']){
    const shape=leaves.getAttribute(name);
    for(const reach of [0,.71])for(let i=0;i<shape.count;i++){
      const h=shape.getY(i),y=h*(1+reach*(1+2.2*THREE.MathUtils.smoothstep(h,.15,.26)));
      const r=Math.hypot(shape.getX(i),shape.getZ(i))*(name==='position'?1.1:1);
      const lever=Math.max(0,y);
      ok(Math.hypot(r+.55*lever**2+.88*lever,y)<1.5*(.46+.79*reach));
    }
  }
  // Card bounds before the per-instance shear. The gust is quadratic
  // in the remaining height, the pressure term convex in the bend.
  for(const wide of [false,true])for(const reach of [0,.71]){
    const radius=wide?1.42+.85*reach:.8+.81*reach;
    for(let i=0;i<4;i++){
      const rise=herbs.attributes.position.getY(i)-(wide?.174:.118);
      const base=Math.hypot(wide?.955:.37,.14*rise)+.086*Math.abs(rise);
      const y=rise*(wide?.51:.37)*(1+2.1*reach);
      for(const bend of [0,1]){
        const tipped=y*(1-.89*bend);
        ok(Math.hypot(base+.88*Math.max(0,y)*bend+.55*Math.max(0,tipped)**2,tipped)<radius);
      }
    }
  }
  const buffer = herbs.getAttribute('foot').data;
  const records = () => buffer.array.slice(0,herbs.instanceCount*buffer.stride);
  meadow.update(1.7,camera,true);
  ok(leaves.instanceCount>0);
  const version = buffer.version;
  const visible = records();
  ok(visible.every(Number.isFinite));
  const blades = leaves.getAttribute('tone');
  for(let i=0;i<leaves.instanceCount;i++)ok(blades.getW(i)<16);
  let near = 0, broad = 0, far = 0, tall=0;
  const root = new THREE.Vector3();
  const foot = herbs.getAttribute('foot'), tone = herbs.getAttribute('tone');
  for(let i=0;i<herbs.instanceCount;i++) {
    root.fromBufferAttribute(foot,i);
    ok(Math.abs(root.y-height(root.x,root.z))<1e-5);
    const distance = root.distanceTo(camera.position);
    const patch = tone.getW(i)>=16;
    const reach=tone.getW(i)%1;
    if(reach>.15)tall++;
    ok(reach<=.71);
    if(distance>17 && distance<26) {
      if(patch)broad++;
      else near++;
    }
    if(distance>60 && distance<72 && patch)far++;
  }
  ok(near>0 && broad>0 && far>0);
  ok(tall>0 && tall<herbs.instanceCount);
  meadow.update(1.7,camera,true);
  equal(buffer.version,version);
  meadow.update(1.7,camera,false);
  ok(herbs.instanceCount*buffer.stride>visible.length);
  ok(herbs.instanceCount<=buffer.count);
  // An unculled draw is the oracle. Every potentially visible root must
  // survive in the same order, including cards whose root lies beyond
  // the frustum but whose top can bend into view under a strong gust.
  const frustum=new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const sphere=new THREE.Sphere(root);
  let next=0,overhang=0;
  for(let i=0;i<herbs.instanceCount;i++){
    root.fromBufferAttribute(foot,i);
    const d2=root.distanceToSquared(camera.position);
    const broad=tone.getW(i)>=16,reach=tone.getW(i)%1;
    const smooth=THREE.MathUtils.smoothstep;
    const weight=broad?smooth(d2,121,484)*(1-smooth(d2,3025,7744)):1-smooth(d2,289,784);
    const axis=herbs.attributes.axis;
    const shear=axis.getW(i)*(1+Math.hypot(axis.getZ(i),foot.getW(i)));
    sphere.radius=(broad?1.25+.83*reach:.8+.81*reach)*shear+.025;
    if(root.x===visible[next]&&root.z===visible[next+2]){
      if(weight>=.06&&!frustum.containsPoint(root)&&frustum.intersectsSphere(sphere))overhang++;
      next+=buffer.stride;
    }else ok(weight<.06||!frustum.intersectsSphere(sphere));
  }
  equal(next,visible.length);
  ok(overhang>0);
  meadow.update(1.7,camera,true);
  deepEqual(records(),visible);
  camera.position.y = 200;
  meadow.update(194,camera,false);
  equal(leaves.instanceCount,0);
  equal(herbs.instanceCount,0);
});

test('observer controls ribbon distance and growth with stable coverage and bounded storage',t=>{
  const camera=new THREE.PerspectiveCamera(54,16/9,.12,100000);
  camera.position.set(17,7.7,-8);
  camera.rotation.set(0,-Math.PI/2,0,'YXZ');
  const group=new THREE.Group(),sun=new THREE.Vector3(.748,.36,-.567).normalize();
  const meadow=createMeadow(group,()=>6,{light:()=>1,stamp(){}},sun);
  t.after(()=>{
    meadow.dispose();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
  });
  const [blades,fringe]=group.children.map(mesh=>mesh.geometry);
  const {foot,lodWeight}=blades.attributes;
  meadow.update(1.7,camera,false);
  const normal=blades.instanceCount,version=fringe.attributes.foot.data.version;
  meadow.update(1.7,camera,false,{detail:()=>.45});
  ok(blades.instanceCount<normal);
  meadow.update(1.7,camera,false,{detail:()=>2.4});
  ok(blades.instanceCount>normal && blades.instanceCount<=foot.count);
  equal(fringe.attributes.foot.data.version,version);
  const observer={detail(x,y,z,radius) {
    ok(Number.isFinite(x+y+z) && radius>0);
    return z>camera.position.z?2.4:.45;
  }};
  const root=new THREE.Vector3();
  for(const cull of [false,true]) {
    meadow.update(1.7,camera,cull,observer);
    let tall=false;
    for(let i=0;i<blades.instanceCount;i++) {
      root.fromBufferAttribute(foot,i);
      const d2=root.distanceToSquared(camera.position);
      const scale=root.z>camera.position.z?2.4:.45;
      equal(lodWeight.getX(i),Math.fround(1/(scale*scale)));
      ok(d2*lodWeight.getX(i)<35);
      if(d2>35 && blades.attributes.tone.getW(i)%1>.15)tall=true;
    }
    ok(tall);
    const upload=foot.data.version;
    meadow.update(1.7,camera,cull,observer);
    equal(foot.data.version,upload);
  }
});

test('grass follows an explorer beyond both shadow maps with repeatable world-space roots',t=>{
  const group=new THREE.Group(),sun=new THREE.Vector3(.748,.36,-.567).normalize();
  const camera=new THREE.PerspectiveCamera(54,16/9,.12,100000);
  const mask=new THREE.DataTexture(new Uint8Array(64).fill(255),8,8,THREE.RedFormat);
  let probes=0,stamps=0;
  const terrain=(x,z)=>15+.004*x+.002*z;
  const detail=(x,z)=>{probes++;return terrain(x,z)+.024*Math.sin(1.3*x+.72*z);};
  const meadow=createMeadow(group,terrain,{light:()=>1,stamp(){stamps++;}},sun,undefined,mask,451,detail);
  t.after(()=>{
    meadow.dispose();
    mask.dispose();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
  });
  const baked=stamps;
  const [leaves,herbs]=group.children.map(m=>m.geometry);
  const frame=(x,z,cull=false)=>{
    camera.position.set(x,terrain(x,z)+1.7,z);
    meadow.update(1.7,camera,cull);
    equal(group.children.length,2);
    equal(stamps,baked);
    for(const g of [leaves,herbs]){
      ok(g.instanceCount>0&&g.instanceCount<=g.attributes.foot.count);
    }
  };
  const records=g=>{
    const b=g.attributes.foot.data;
    return b.array.slice(0,g.instanceCount*b.stride);
  };
  frame(0,0);
  const landing=records(leaves);
  frame(899.99,-864.01);
  const before=records(herbs),fine=records(leaves);
  ok(before.every(Number.isFinite)&&fine.every(Number.isFinite));
  const {foot,tone}=herbs.attributes;
  const nearby=new Set();
  let distant=0;
  for(let i=0;i<herbs.instanceCount;i++){
    const x=foot.getX(i),y=foot.getY(i),z=foot.getZ(i);
    ok(Math.abs(y-detail(x,z))<1e-5);
    if(tone.getW(i)>=16)distant++;
    else nearby.add(x+','+z);
  }
  ok(distant>100&&nearby.size>1000&&leaves.instanceCount>100);
  const blade=leaves.attributes.foot;
  for(let i=0;i<leaves.instanceCount;i++)ok(nearby.has(blade.getX(i)+','+blade.getZ(i)));
  const version=foot.data.version;
  probes=0;
  frame(899.99,-864.01);
  equal(probes,0);
  equal(foot.data.version,version);
  // Cross two cell boundaries on both grids. Interior tufts cannot
  // move or regenerate from the neighbour's random sequence.
  frame(900.01,-863.99);
  ok(probes<5000);
  for(let i=0;i<herbs.instanceCount;i++){
    const x=foot.getX(i),z=foot.getZ(i);
    if(tone.getW(i)<16&&Math.hypot(x-900,z+864)<23)ok(nearby.has(x+','+z));
  }
  frame(-731,624,true);
  frame(899.99,-864.01);
  deepEqual(records(herbs),before);
  deepEqual(records(leaves),fine);
  frame(0,0);
  deepEqual(records(leaves),landing);
});

test('a diagonal between terrain faces no longer cuts the meadow or changes root contact',t=>{
  const group=new THREE.Group(),sun=new THREE.Vector3(.748,.36,-.567).normalize();
  const camera=new THREE.PerspectiveCamera(54,16/9,.12,100000);
  // Two facets of one slope, on opposite sides of the old grade cutoff.
  // The shared terrain normal is intentionally not unit length.
  function height(x,z,n){
    const region=300*Math.round(x/300);
    if(n){n[0]=-.45;n[1]=.75;n[2]=.45;}
    const d=(x-region-z)*Math.SQRT1_2;
    if(region===600)return 200+2*d; // A smoothed normal cannot hide a cliff.
    if(region===900)return -Infinity;
    return 200+d*(d<0?.84:1.19);
  }
  const meadow=createMeadow(group,height,{light:()=>1,stamp(){}},sun,undefined,null,47,height);
  t.after(()=>{
    meadow.dispose();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
  });
  const [leaves,clumps]=group.children.map(m=>m.geometry);
  for(const x of [0,300,600,900]){
    camera.position.set(x,201.7,0);
    meadow.update(1.7,camera,false);
    for(const g of [leaves,clumps]){
      if(x>=600){equal(g.instanceCount,0);continue;}
      const {foot,axis,tone}=g.attributes;
      const sides=[0,0],tiles=new Set();
      for(let i=0;i<g.instanceCount;i++){
        const u=foot.getX(i),v=foot.getZ(i),d=(u-x-v)*Math.SQRT1_2;
        ok(Math.abs(foot.getY(i)-height(u,v))<.00005);
        if(Math.abs(d)<1)continue;
        const slope=(d<0?.84:1.19)*Math.SQRT1_2;
        ok(Math.abs(axis.getZ(i)-slope)<1e-6);
        ok(Math.abs(foot.getW(i)+slope)<1e-6);
        sides[Number(d>0)]++;
        tiles.add(Math.floor(tone.getW(i)));
      }
      ok(sides.every(n=>n>20));
      ok(tiles.size>3);
    }
  }
});

test('streamed roots fill the old meadow edge, leave deep water bare and reject cliffs',t=>{
  const group=new THREE.Group(),sun=new THREE.Vector3(.748,.36,-.567).normalize();
  const camera=new THREE.PerspectiveCamera(54,16/9,.12,100000);
  const ground=(x,z)=>x>500?-4:x< -500?Math.max(.5,100+2*(x+600)):3;
  const meadow=createMeadow(group,ground,{light:()=>1,stamp(){}},sun);
  t.after(()=>{
    meadow.dispose();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
  });
  const [blades,clumps]=group.children.map(m=>m.geometry);
  camera.position.set(42,4.7,0);
  meadow.update(1.7,camera,false);
  const {foot}=blades.attributes;
  const count=[0,0];
  for(let i=0;i<blades.instanceCount;i++)count[Number(foot.getX(i)>=42)]++;
  ok(count[0]>100&&count[1]>100);
  for(const x of [600,-600]){
    camera.position.set(x,ground(x,0)+1.7,0);
    meadow.update(1.7,camera,false);
    equal(blades.instanceCount,0);
    equal(clumps.instanceCount,0);
  }
});
