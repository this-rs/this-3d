// node web/test/people-finger-volume.metrics.mjs /path/to/exports > fingers.csv
import {Vector3,Matrix4} from 'three';
import {fingerActors} from './people-fingers.metrics.mjs';
const v=()=>new Vector3();
const sub=(a,b)=>a.clone().sub(b);
const cuts=[-2.37,-1.59,-.76,.013,.82,1.61,2.4];
function setup(mesh,name,actor){
  const {skeleton:s,geometry:{index,attributes:{skinIndex:j,digitChart:chart,position:p}}}=mesh;
  const ids=[1,2,3].map(d=>s.bones.findIndex(b=>b.name===name+d));
  const bp=ids.map(i=>v().setFromMatrixPosition(s.boneInverses[i].clone().invert()).multiplyScalar(1e3));
  const sign=name.startsWith('Left')?1:-1;
  const joints=bp.map((o,k)=>{
    const y=k===2?sub(bp[2],bp[1]):sub(bp[k+1],o);
    const x=new Vector3(sign,0,0).cross(y).normalize(),z=y.clone().cross(x).normalize();
    return {o,x,z};
  });
  const points=new Map(),edges=new Map();
  for(let i=0;i<j.count;i++){
    const k=ids.indexOf(j.getX(i));if(k<0)continue;
    const {o,x,z}=joints[k],pos=v().fromBufferAttribute(p,i).multiplyScalar(1000);
    const q=pos.clone().sub(o);
    points.set(i,{i,phase:chart.getX(i),x:q.dot(x),z:q.dot(z),key:pos.toArray().join(','),p:v()});
  }
  const interpolated=[];
  function mix(a,b,t){
    const u={a,b,t,p:v()};
    for(const k of ['x','z','phase'])u[k]=a[k]+t*(b[k]-a[k]);
    interpolated.push(u);return u;
  }
  function clip(poly,k,val,pos=1){
    const out=[];
    poly.forEach((a,i)=>{
      const b=poly[(i+1)%poly.length],da=pos*(a[k]-val),db=pos*(b[k]-val);
      if(da>=0)out.push(a);
      if((da<0)!=(db<0))out.push(mix(a,b,da/(da-db)));
    });
    return out;
  }
  // Close the shell 62% along the proximal phalanx. This is clear
  // of the webs on the six street exports. Only use volume estimates
  // for which open_edges stays zero. Positions are in millimetres.
  const cap=1.62,volume=[],rim=[],regions=[];
  for(const h of [2,3])for(const side of [-1,1]){
    regions.push({h,side,faces:[],lines:cuts.map(()=>[])});
  }
  for(let k=0;k<index.count;k+=3){
    const t=[0,1,2].map(d=>points.get(index.getX(k+d)));
    if(t.some(x=>!x))continue;
    for(let i=0;i<3;i++){
      const a=t[i],b=t[(i+1)%3];if(Math.max(a.phase,b.phase)<=cap)continue;
      const key=[a.key,b.key].sort().join('/');
      edges.set(key,(edges.get(key)??0)+1);
    }
    const poly=clip(t,'phase',cap);
    for(let i=2;i<poly.length;i++)volume.push([poly[0],poly[i-1],poly[i]]);
    rim.push(...poly.filter(a=>Math.abs(a.phase-cap)<1e-6));
    for(const {h,side,faces,lines} of regions){
      // Material chart on both sides of the joint, covering 38% of each adjacent segment.
      const band=clip(clip(clip(t,'phase',h-.38),'phase',h+.38,-1),'z',0,side);
      for(let i=2;i<band.length;i++)faces.push([band[0],band[i-1],band[i]]);
      cuts.forEach((x,id)=>{
        const hits=[];
        band.forEach((a,i)=>{
          const b=band[(i+1)%band.length];
          if((a.x<x)!=(b.x<x))hits.push(mix(a,b,(x-a.x)/(b.x-a.x)));
        });
        if(hits.length===2)lines[id].push(hits);
      });
    }
  }
  const open=[...edges.values()].filter(n=>n!==2).length;
  let v0;
  const tip=actor.nails.plates.find(p=>p.name===name);
  const vectors=[sub(bp[1],bp[0]),sub(bp[2],bp[1]),tip.axis];
  const frames=ids.map(()=>new Matrix4());
  return ()=>{
    const axes=ids.map((i,k)=>vectors[k].clone().transformDirection(frames[k].multiplyMatrices(mesh.bindMatrixInverse,s.bones[i].matrixWorld).multiply(s.boneInverses[i]).multiply(mesh.bindMatrix)));
    for(const o of points.values())mesh.getVertexPosition(o.i,o.p).multiplyScalar(1e3);
    for(const o of interpolated)o.p.lerpVectors(o.a.p,o.b.p,o.t);
    const center=v();for(const o of rim)center.add(o.p);
    if(!rim.length)throw Error("Empty section for "+name);
    center.divideScalar(rim.length);
    let vol=0;
    for(const [a,b,c] of volume)vol+=sub(a.p,center).dot(sub(b.p,center).cross(sub(c.p,center)))/6;
    vol=Math.abs(vol)/1000;v0??=vol;
    return regions.map(r=>{
      const {faces,h,side}=r;
      const bend=axes[h-2].angleTo(axes[h-1])*180/Math.PI;
      r.bend??=bend;
      // Fixed material lines. Integrate their arc lengths and the
      // area of the same triangles across all six poses.
      const lengths=r.lines.map(l=>l.reduce((s,[a,b])=>s+a.p.distanceTo(b.p),0));
      r.rest??=lengths;
      const sum=l=>l.reduce((s,n)=>s+n,0);
      const arc=sum(lengths)/sum(r.rest);
      let area=0,base=0,dist=0;
      const rows=[];
      for(const f of faces){
        const [a,b,c]=f;
        const w=.5*sub(b.p,a.p).cross(sub(c.p,a.p)).length();
        f.ref??=w;if(f.ref<1e-7)continue;
        area+=w;base+=f.ref;dist+=Math.abs(w-f.ref);
        rows.push([w/f.ref,f.ref]);
      }
      rows.sort((a,b)=>a[0]-b[0]);
      function quant(q){let s=0;for(const [x,w] of rows){s+=w;if(s>=q*base)return x}}
      return [name,h===2?'IPP':'IPD',side===1?'dos':'palme',arc,sum(r.rest)/cuts.length,area/base,dist/base,quant(.05),quant(.95),vol,v0,vol/v0,open,rim.length,bend,r.bend,bend-r.bend];
    });
  };
}
if(!process.argv[2])throw Error("Pass an anatomy export directory");
console.log('file;t;finger;joint;side;arc;rest_mm;area;area_abs_dist;area_q05;area_q95;volume_ml;rest_ml;volume_ratio;open_edges;rim;bend_deg;rest_deg;delta_deg');
for await(const {file,actor,body,camera} of fingerActors(process.argv[2])){
 const probes=['Left','Right'].flatMap(s=>['Index','Middle','Ring','Pinky'].map(d=>setup(body,s+'Hand'+d,actor)));
 for(let step=0;step<6;step++){
   const t=step/5;
   actor.update(camera,800,step/30,undefined,false,{squeeze:t,deferPadCamera:true});
   for(const p of probes)for(const row of p())console.log([file,t,...row].join(';'));
 }
}
