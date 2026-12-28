import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {bakeForest,barkRelief,createForest,crowns} from '../examples/descent/forest.js';
import {tall} from '../examples/descent/ecology.js';
import {buildTree,each,treeForm} from '../examples/descent/timber.js';
import {createSunMap} from '../examples/descent/sun-map.js';
import {elevation} from '../examples/descent/site.js';
import {grown,impostors,standing,trees} from './support/grown-stand.mjs';

const sun=new Vector3(.748,.36,-.567).normalize();
const at=(tree,k)=>{
  const v=new DataView(tree.spray.buffer,tree.spray.byteOffset+24*k,24);
  return [v.getUint16(0,true)/65535-.5,v.getUint16(2,true)/65535-1/32,v.getUint16(4,true)/65535-.5].map(x=>x*tree.size);
};

test('eighteen trees, six of each family from a sapling to a tall tree, inside their boxes',()=>{
  equal(trees.length,3*each);
  for(const [form,tree] of trees.entries()){
    equal(tree.family,Math.floor(form/each));
    ok(tree.sprays>100&&tree.runs.reduce((a,b)=>a+b,0)===tree.points);
    if(form%each)ok(tree.height>trees[form-1].height-3);
    const {x:size,y:height,w:half}=impostors.boxes[form];
    equal(size,tree.size);
    equal(height,tree.height);
    ok(half>.05&&half<=.75);
    for(let k=0;k<tree.sprays;k++){
      const [x,y,z]=at(tree,k);
      ok(y>=-.01&&y<=tree.height+.1&&Math.hypot(x,z)<=half*tree.height);
    }
  }
  // Those that grew between others have a bare stem, and one can walk
  // under all that are taller than a man on a horse.
  for(let family=0;family<3;family++){
    const lowest=form=>Math.min(...Array.from({length:trees[form].sprays},(_,k)=>at(trees[form],k)[1]))/trees[form].height;
    ok(lowest(6*family+5)>lowest(6*family));
    for(let n=1;n<each;n++)ok(lowest(6*family+n)*trees[6*family+n].height>1.6);
  }
});

test('the shade on the ground is that of the trees that stand there',()=>{
  equal(crowns.length,trees.length);
  for(const [form,tree] of trees.entries()){
    const bins=Array.from({length:24},()=>[]);
    for(let k=0;k<tree.sprays;k++){
      const [x,y,z]=at(tree,k);
      bins[Math.min(23,Math.max(0,Math.floor(24*y/tree.height)))].push(Math.hypot(x,z));
    }
    let seen=0;
    const base=bins.findIndex(b=>(seen+=b.length)>.05*tree.sprays)/24;
    const wide=Math.max(...bins.map(b=>b.length>.02*tree.sprays?b.sort((a,c)=>a-c)[Math.floor(.9*b.length)]:0))/tree.height;
    ok(Math.abs(crowns[form][0]-base)<.02&&Math.abs(crowns[form][2]-wide)<.02,'stale crown '+form);
    ok(crowns[form][1]>=crowns[form][0]);
  }
});

test('each level is a lighter tree with the same stem, sound indices and nothing thrown out of its box',()=>{
  for(const [form,tree] of trees.entries()){
    let last=Infinity;
    for(let level=0;level<4;level++){
      const g=buildTree(tree,level),{position,local,leaf}=g.attributes,n=position.count;
      ok(g.userData.triangles<last&&g.index.array.every(i=>i<n));
      last=g.userData.triangles;
      let foot=Infinity,top=-Infinity;
      for(let i=0;i<n;i++){
        const kind=Math.round(4*local.getW(i));
        ok(kind>=0&&kind<=2);
        if(kind===2){
          // The stem starts in the soil, deep enough for a slope.
          const y=(position.getY(i)-1/32)*tree.size;
          foot=Math.min(foot,y);top=Math.max(top,y);
        }
        ok(Math.hypot(local.getX(i),local.getY(i),local.getZ(i))*1.5<1.6);
        ok(leaf.getX(i)>=0&&leaf.getX(i)<=1);
      }
      ok(foot<-.02*tree.size&&top<=tree.height+.1,'stem of tree '+form);
      g.dispose();
    }
    ok(last<14500,'a far tree costs '+last+' triangles');
  }
});

test('the tree that stands somewhere follows from its height first, and from chance only then',()=>{
  const counts=new Map();
  for(let i=0;i<3000;i++){
    const h=4+18*i/3000,tint=(i*.377)%1-.5,form=treeForm(1,h,tint);
    equal(form,treeForm(1,h,tint));
    const n=form-each;
    ok(h<7.6?n===0:h<13.4?n===1||n===2:n>=3&&n<=5);
    // Never stretched to a giant nor shrunk to a toy.
    ok(h/trees[form].height>.55&&h/trees[form].height<1.6);
    counts.set(n,(counts.get(n)??0)+1);
  }
  equal(counts.size,each);
  ok([3,4,5].every(n=>counts.get(n)>300));
});

test('trees and their pictures share each stem in turn, without a jump and the same way back',t=>{
  const h=14,packed=new Float32Array([0,1,2].flatMap(family=>
    [0,0,0,h,1,0,1,1,1,0,0,2*family+.05,1,1,1,.09]));
  const forest=createForest(null,sun,0,null,{
    packed,runs:[48],boxes:[-6,-1,-6,6,16,6],obstacles:[0,0,.1,0,0,.1,0,0,.1],
    shade:new Uint8Array(1024**2),
  },undefined,grown);
  t.after(()=>forest.dispose());
  const camera=new PerspectiveCamera(),far=forest.mesh.children[0].geometry;
  function sample(d){
    camera.position.set(0,1.65,d);
    forest.update(1.7,camera,false);
    const near=standing(forest).map(s=>s[4]);
    return [near[0]??0,far.instanceCount?far.attributes.shape.getW(0):0];
  }
  deepEqual(sample(3),[1,0]);
  deepEqual(sample(100),[0,1]);
  const outward=Array.from({length:161},(_,i)=>sample(55+i*.25));
  for(let i=160;i>=0;i--){
    const back=sample(55+i*.25);
    deepEqual(back,outward[i]);
    // One of the two always has a solid half, and neither jumps.
    ok(Math.max(...back)>.49);
    if(i)for(let k=0;k<2;k++)ok(Math.abs(back[k]-outward[i-1][k])<.07);
  }
});

test('the leaves within reach grow from the sprays that they take the place of',t=>{
  const packed=new Float32Array([3,40,-5,16,.6,.8,.9,1,1.1,.03,-.02,2+.12,1,1,1,.2]);
  const forest=createForest(null,sun,0,null,{packed,runs:[16],boxes:[-10,30,-20,20,70,20],obstacles:[3,-5,.3],
    shade:new Uint8Array(1024**2)},undefined,grown);
  t.after(()=>forest.dispose());
  const tree=trees[treeForm(1,16,.12)],k=16/tree.height,wide=Math.sqrt(1.1);
  const [x,y,z]=at(tree,0);
  const foot=new Vector3(3+k*(.6*x*wide-.8*z*wide+.03*y),40+k*y,-5+k*(.8*x*wide+.6*z*wide-.02*y));
  const records=[];
  forest.timber.reach('t',packed,0,foot,{score:(eye,a,b,c)=>eye.distanceTo(new Vector3(a,b,c))<1?1:9,
    collect:(source,i,family)=>{equal(family,1);records.push(source.slice(i,i+16));}});
  ok(records.length>0);
  const nearest=records.sort((a,b)=>foot.distanceTo(new Vector3(...a))-foot.distanceTo(new Vector3(...b)))[0];
  ok(foot.distanceTo(new Vector3(...nearest))<.01);
  ok(records.some(r=>r[11]>1.2)&&records.some(r=>r[11]<1.1));
  for(const r of records){
    ok(r.every(Number.isFinite)&&r[3]===1&&r[11]>=1&&r[11]<1.5);
    const along=new Vector3(r[4],r[5],r[6]),across=new Vector3(r[8],r[9],r[10]);
    ok(along.length()<1.5*k&&Math.abs(r[7]-across.length())<1e-5);
    // Their leaves have one size: of a short twig there is only the end.
    ok(across.length()>.55*k&&across.length()<.70*k&&along.length()>.58*k);
    ok(Math.abs(along.normalize().dot(across.normalize()))<.25);
  }
});

test('the wood is as tall as real trees, and rarely a sapling',()=>{
  const {packed}=bakeForest(elevation,sun),heights=[];
  for(let k=3;k<packed.length;k+=16)heights.push(packed[k]);
  heights.sort((a,b)=>a-b);
  ok(heights.length>500&&heights[Math.floor(.5*heights.length)]>8&&heights.at(-1)>16&&heights.at(-1)<27);
  equal(tall(10),17);
});

test('bark keeps dark fissures and raised lips across the repeated atlas seam',t=>{
  const atlas=barkRelief();
  t.after(()=>atlas.dispose());
  const {data,width,height}=atlas.image;
  const relief=(x,y)=>data[4*((y%height)*width+x%width)+3];
  let dark=0,light=0,edge=0,interior=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const a=relief(x,y);
    dark+=a<55;
    light+=a>170;
    const dx=Math.abs(a-relief(x+1,y)),dy=Math.abs(a-relief(x,y+1));
    if(x===width-1)edge+=dx;
    if(y===height-1)edge+=dy;
    interior+=dx+dy;
  }
  const area=width*height;
  ok(dark>.025*area&&light>.08*area);
  ok(edge/(width+height)<1.25*interior/(2*area));
});

test('the view from the sun follows the eye by whole texels, and only when it has walked',t=>{
  let drawn=0;
  const renderer={getRenderTarget:()=>null,setRenderTarget(){},clear(){},render(){drawn++;}};
  const map=createSunMap(sun,renderer),eye=new Vector3(12.3,45.6,-7.8),q=new Vector3();
  t.after(()=>map.dispose());
  let casts=0;
  const cast=(camera,reach)=>{casts++;ok(reach>=50&&camera.isOrthographicCamera);};
  equal(map.uniforms.sunCentre.value.w,0);
  ok(map.update(eye,cast));
  const where=p=>q.copy(p).applyMatrix4(map.uniforms.sunMatrix.value).clone();
  const middle=where(eye);
  ok(Math.abs(middle.x-.5)<1/1024&&Math.abs(middle.y-.5)<1/1024&&Math.abs(middle.z-.5)<1e-3);
  // What stands between here and the sun is nearer to it.
  ok(where(eye.clone().addScaledVector(sun,20)).z<middle.z);
  const fixed=new Vector3(9,44,-3),before=where(fixed);
  eye.x+=3;
  equal(map.update(eye,cast),false);
  deepEqual(where(fixed),before);
  eye.x+=9;
  ok(map.update(eye,cast));
  const moved=where(fixed).sub(before).multiplyScalar(2048);
  for(const v of [moved.x,moved.y])ok(Math.abs(v-Math.round(v))<.02);
  equal(casts,2);
  equal(drawn,2);
  map.clear();
  equal(map.uniforms.sunCentre.value.w,0);
  ok(map.update(eye,cast));
  // No shadow at night.
  const night=createSunMap(new Vector3(.9,-.2,0).normalize(),renderer);
  equal(night.update(eye,cast),false);
  night.dispose();
});
