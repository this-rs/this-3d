// node test/people-fist-cycle.metrics.mjs /path/to/exports [steps] > cycle.csv
// Full CPU skin before GPU microdisplacement. For independent patch-to-patch
// intersections and gaps, run people-fingers.pressure.mjs with the same steps.
import {Matrix3,Matrix4,Vector3} from 'three';
import {fingerActors} from './people-fingers.metrics.mjs';

const vec=()=>new Vector3();
const e=vec(),f=vec(),cross=vec(),normal=vec(),tmp=vec();
function area([a,b,c]){
  return cross.crossVectors(e.subVectors(b.p,a.p),f.subVectors(c.p,a.p)).length();
}

// Cancel walking and breathing by expressing the skin and each bone in
// the moving wrist frame. Track actual open triangles, including mixed
// finger/palm faces. No camera-driven retessellation during this test.
function track(mesh,side){
  const {skeleton:{bones},geometry:{index,attributes:{skinIndex,skinWeight}}}=mesh;
  const wrist=bones.find(b=>b.name===side+'Hand');
  const toWrist=new Matrix4().copy(wrist.matrixWorld).invert();
  const skinToWrist=new Matrix4().copy(mesh.bindMatrixInverse).invert().premultiply(toWrist);
  const part=new RegExp('^'+side+'Hand(?:(Thumb|Index|Middle|Ring|Pinky)[123])?$');
  const links=bones.map(b=>({
    digit:b===wrist?'Palm':part.exec(b.name)?.[1],
    b,restInverse:new Matrix4().multiplyMatrices(toWrist,b.matrixWorld).invert(),rotation:new Matrix3(),
  }));
  const byIndex=[],points=[],zones=new Map();
  for(let i=0;i<skinIndex.count;i++){
    const blend=[];
    let digit,peak=0;
    for(let k=0;k<4;k++){
      const weight=skinWeight.getComponent(i,k),link=links[skinIndex.getComponent(i,k)];
      if(weight>peak){peak=weight;digit=link.digit;}
      if(weight)blend.push({weight,rotation:link.rotation});
    }
    if(digit==null)continue;
    const p=mesh.getVertexPosition(i,vec()).applyMatrix4(skinToWrist);
    const point={i,p,previous:p.clone(),rest:p.clone(),blend,digit};
    byIndex[i]=point;
    points.push(point);
  }
  for(let i=0;i<index.count;i+=3){
    const tri=[0,1,2].map(j=>byIndex[index.getX(i+j)]);
    if(tri.some(a=>!a))continue;
    const base=area(tri);
    if(base<2e-11)continue;
    const names=[...new Set(tri.map(p=>p.digit))].sort(),region=names.join('+');
    if(!zones.has(region))zones.set(region,[]);
    zones.get(region).push({tri,base,n:cross.clone().normalize(),ee:e.lengthSq(),ff:f.lengthSq(),ef:e.dot(f)});
  }
  if(!zones.size)throw Error('Missing hand '+side);
  const matrix=new Matrix4();
  return ()=>{
    toWrist.copy(wrist.matrixWorld).invert();
    skinToWrist.copy(mesh.bindMatrixInverse).invert().premultiply(toWrist);
    for(const {rotation,b,restInverse} of links)
      rotation.setFromMatrix4(matrix.multiplyMatrices(toWrist,b.matrixWorld).multiply(restInverse));
    for(const u of points){
      u.previous.copy(u.p);
      mesh.getVertexPosition(u.i,u.p).applyMatrix4(skinToWrist);
    }
    const tissue=mesh.geometry.userData.handTissue;
    // The last four values describe the entire hand. A released wrist
    // can still own a cached patch whose last active sample is stale.
    const report=tissue?.reports?.find(r=>r.active&&r.side===wrist.name);
    const hand=report?[report.levels.length,report.peakFasciaMm,report.peakSlipMm,Math.max(...report.loads)]:[0,0,0,0];
    return Array.from(zones,([region,faces])=>{
      let narrow=0,large=0,reversed=0,distorted=0,affected=0;
      let rest=0,delta=0,min=Infinity,max=0,short=Infinity,long=0;
      let motion=0,residual=0,compression=0,shear=0;
      for(const {tri,base,n,ee,ff,ef} of faces){
        const ratio=area(tri)/base;
        rest+=base;
        delta+=base*Math.abs(ratio-1);
        min=Math.min(min,ratio);max=Math.max(max,ratio);
        if(ratio<.35)narrow++;
        if(ratio>2.5)large++;
        normal.set(0,0,0);
        for(const u of tri){
          for(const {weight,rotation} of u.blend)
            normal.addScaledVector(tmp.copy(n).applyMatrix3(rotation),weight);
          motion=Math.max(motion,u.p.distanceToSquared(u.previous));
          residual=Math.max(residual,u.p.distanceToSquared(u.rest));
          if(tissue){
            compression=Math.max(compression,tissue.compression[u.i]);
            shear=Math.max(shear,Math.abs(tissue.shear[u.i]));
          }
        }
        // Opposed to the transported open normal. This orientation alert
        // alone cannot establish self-intersection or a negative volume.
        if(cross.dot(normal)<0)reversed++;
        // Principal stretches from posed vs open first fundamental forms.
        const trace=(e.lengthSq()*ff+f.lengthSq()*ee-2*e.dot(f)*ef)/(base*base);
        const hi=Math.sqrt(.5*(trace+Math.sqrt(Math.max(0,trace*trace-4*ratio*ratio))));
        const lo=hi?ratio/hi:0;
        short=Math.min(short,lo);long=Math.max(long,hi);
        if(hi>2||lo<.5){distorted++;affected+=base;}
      }
      // Include rest area in mm². Tiny thin faces can dominate counts.
      const values=[min,max,delta/rest,short,long,1000*Math.sqrt(motion),1000*Math.sqrt(residual),compression,shear,
        rest*5e5,affected*5e5,...hand];
      if(!values.every(Number.isFinite))throw Error('Non-finite hand metrics '+side+' '+region);
      return [side,region,faces.length,narrow,large,reversed,distorted,...values.map(x=>x.toFixed(6))];
    });
  };
}

const [dir,count]=process.argv.slice(2),steps=Number(count??24);
if(!dir||!Number.isInteger(steps)||steps<2||steps>240)
  throw Error('usage: node test/people-fist-cycle.metrics.mjs /path/to/exports [steps 2–240]');
console.log('fiche;image;phase;cote;region;triangles;aire_inf_35;aire_sup_250;orientation_opposee;hors_demi_double;'+
  'aire_min;aire_max;ecart_aire_pondere;allongement_min;allongement_max;pas_max_mm;ecart_repos_max_mm;'+
  'compression_max;cisaillement_abs_max;aire_repos_mm2;aire_hors_demi_double_mm2;'+
  'main_niveaux;main_fascia_max_mm;main_glissement_max_mm;main_contact_max');
for await(const {file,actor,body,camera} of fingerActors(dir)){
  let hands;
  // 0.8 s to close, 0.8 s to reopen. Preserve solver history across the peak.
  for(let frame=0;frame<=2*steps;frame++){
    const squeeze=Math.min(frame,2*steps-frame)/steps;
    actor.update(camera,800,.8*frame/steps,undefined,false,{squeeze,deferPadCamera:true});
    hands??=['Left','Right'].map(side=>track(body,side));
    for(const hand of hands)for(const row of hand())
      console.log([file,frame,squeeze.toFixed(6),...row].join(';'));
  }
}
