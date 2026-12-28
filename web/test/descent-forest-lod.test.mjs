import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {PerspectiveCamera,Vector3} from 'three';
import {createForest} from '../examples/descent/forest.js';

const sun=new Vector3(.748,.36,-.567).normalize();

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
