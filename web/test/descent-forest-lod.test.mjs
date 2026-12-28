import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {createForest} from '../examples/descent/forest.js';

const sun=new Vector3(.748,.36,-.567).normalize();

test('live limbs bend at a shared wood and foliage socket within the original face budget',t=>{
  const forest=createForest(()=>-Infinity,sun,0,null,undefined,{atlas:{},silhouettes:{}});
  t.after(()=>forest.dispose());
  const {attributes,index}=forest.mesh.children[1].geometry;
  ok(index.count<=3606);
  const {position,broadleaf,pine,pattern}=attributes;
  for(const p of [position,broadleaf,pine]){
    const vertex=i=>new Vector3().fromBufferAttribute(p,i);
    const centre=i=>vertex(i).lerp(vertex(i+1),.5);
    const grades=[];
    let joints=0,elbows=0,relaxed=0;
    for(let i=0;i<p.count-8;i++){
      if(pattern.getZ(i)!==4||pattern.getX(i)||pattern.getY(i))continue;
      if(pattern.getZ(i+4)!==4||pattern.getZ(i+8)!==2)continue;
      const joint=centre(i+2);
      ok(joint.distanceTo(centre(i+4))<1e-6);
      ok(joint.distanceTo(centre(i+8))<1e-6);
      // The wooden spar ends on the shoot axis, beneath its free tip.
      ok(centre(i+6).distanceTo(joint.clone().lerp(centre(i+10),.84))<1e-6);
      const inner=joint.clone().sub(centre(i)).normalize();
      const outer=centre(i+6).sub(joint).normalize();
      const base=centre(i),tip=centre(i+10);
      const reach=Math.hypot(tip.x-base.x,tip.z-base.z);
      const f=((joint.x-base.x)*tip.x+(joint.z-base.z)*tip.z)/(reach*reach);
      const dip=base.y+f*(tip.y-base.y)-joint.y;
      ok(Math.abs(dip)<.071*reach,'kink exceeds 7.1% of the span');
      ok(inner.angleTo(outer)<.33);
      if(inner.y<0&&outer.y>0)elbows++;
      if(outer.y<inner.y)relaxed++;
      grades.push((tip.y-base.y)/reach);
      joints++;
    }
    const average=a=>a.reduce((x,y)=>x+y,0)/a.length;
    equal(joints,51);
    ok(elbows<=4&&relaxed>10&&relaxed<40);
    ok(average(grades.slice(-12))>average(grades.slice(0,12))+.20);
    if(p!==broadleaf)ok(grades.some(s=>s<0),'lower limbs can still sag');
  }
});

test('shoots fold across their shared diagonal without inverting either face',t=>{
  const forest=createForest(()=>-Infinity,sun,0,null,undefined,{atlas:{},silhouettes:{}});
  t.after(()=>forest.dispose());
  const {attributes,index}=forest.mesh.children[1].geometry;
  const {position,broadleaf,pine,pattern}=attributes;
  for(const p of [position,broadleaf,pine]){
    const vertex=i=>new Vector3().fromBufferAttribute(p,i);
    let shoots=0;
    for(let k=0;k<index.count;k+=6){
      const i=index.getX(k);
      if(pattern.getZ(i)!==2)continue;
      const a=vertex(i),b=vertex(index.getX(k+1)),c=vertex(index.getX(k+2)),d=vertex(index.getX(k+5));
      equal(index.getX(k+3),i);
      equal(index.getX(k+4),index.getX(k+2));
      const base=a.clone().lerp(b,.5),tip=d.clone().lerp(c,.5);
      const axis=tip.clone().sub(base),diagonal=c.clone().sub(a);
      const lower=b.clone().sub(a).cross(diagonal),upper=diagonal.cross(d.clone().sub(a));
      // Edge-on, a flat fan has parallel normals and its diagonal
      // crosses the straight stalk. Require visible but bounded depth.
      const fold=lower.angleTo(upper);
      ok(fold>.4&&fold<1.46);
      const bend=a.clone().lerp(c,.5).distanceTo(base.lerp(tip,.5))/axis.length();
      ok(bend>.06&&bend<.34);
      shoots++;
    }
    ok(shoots>=300);
  }
});

test('the two passes keep a solid core across the transfer without extending the draw ranges',t=>{
  const h=10,camera=new PerspectiveCamera();
  const packed=new Float32Array([0,0,0,h,1,0,1,1,1.25,0,0,2,1,1,1,0]);
  const forest=createForest(null,sun,0,null,{
    packed,runs:[16],boxes:[-5,-2,-5,5,11,5],obstacles:[0,0,.19],shade:new Uint8Array(1024**2),
  },{atlas:{},silhouettes:{}});
  t.after(()=>forest.dispose());
  const [far,near]=forest.mesh.children.map(mesh=>mesh.geometry);
  function coverage(g){return g.instanceCount?g.attributes.shape.getW(0):0;}
  for(const scale of [.45,1,2.4]){
    let a=1,b=0;
    for(let i=0;i<=200;i++){
      const s=i/200,weight=s*s*(3-2*s);
      camera.position.set(0,.41*h,scale*Math.sqrt((1-s)*(19+1.9*h)**2+s*(9+1.13*h)**2));
      forest.update(1.7,camera,false,{detail:()=>scale});
      const x=coverage(far),y=coverage(near);
      equal(Math.max(x,y),1);
      equal(near.instanceCount,+(weight*1.47>=.0599));
      equal(far.instanceCount,+((1-weight)*1.47>=.0599));
      ok(a>=x&&a-x<.08&&b<=y&&y-b<.08);
      a=x;b=y;
    }
  }
});

test('far broadleaf crowns preserve the gaps between projected leaf fans',t=>{
  const forest=createForest(()=>-Infinity,sun);
  t.after(()=>forest.dispose());
  const {broadleaf,pattern}=forest.mesh.children[1].geometry.attributes;
  const {data,width,height}=forest.silhouettes.image;
  const bases=[192,211,239,159,241,197];
  // Sample the surface of each near fan in UV space. Counting just its
  // centre would let an oversized disc close the neighbouring openings.
  const w=width/2,masks=Array.from({length:12},()=>new Uint8Array(w*height/2));
  for(let i=0;i<broadleaf.count;i++){
    if(pattern.getZ(i)!==2||pattern.getX(i)||pattern.getY(i))continue;
    for(let j=0;j<32;j++)for(let k=0;k<32;k++){
      const u=(k+.5)/32,v=(j+.5)/32;
      if((u-.5)**2+(v-.5)**2>.25)continue;
      // The diagonal of every fan runs from vertex 0 to vertex 3.
      const m=u>v?1:2;
      const at=axis=>(1-Math.max(u,v))*broadleaf.array[3*i+axis]+
        Math.abs(u-v)*broadleaf.array[3*(i+m)+axis]+Math.min(u,v)*broadleaf.array[3*(i+3)+axis];
      const x=Math.floor(w*(.5+at(0)/.56)),z=Math.floor(w*(.5+at(2)/.56));
      const y=(at(1)-.245)/.755;
      for(let f=0;f<bases.length;f++){
        const row=Math.floor((bases[f]+(height-bases[f])*y)/2)*w;
        masks[2*f][row+x]=1;
        masks[2*f+1][row+z]=1;
      }
    }
  }
  for(const [view,mask] of masks.entries()){
    let valid=0,miss=0,extra=0;
    for(let i=0;i<mask.length;i++){
      const k=(12+view)*height*width+2*(i%w)+2*width*Math.floor(i/w);
      const covered=data[k]+data[k+1]+data[k+width]+data[k+width+1]>4*64;
      if(covered&&mask[i])valid++;
      if(covered&&!mask[i])extra++;
      if(!covered&&mask[i])miss++;
    }
    // Leave room for woody twigs and filtering at the rim.
    ok(extra<.022*valid,`projection ${view} filled ${extra} unsupported cells`);
    ok(valid/(valid+miss+extra)>.75,`projection ${view} lost its envelope`);
  }
});
