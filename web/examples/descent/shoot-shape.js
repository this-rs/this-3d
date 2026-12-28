// The same growth pass visits every stalk, blade and terminal bud twice:
// once in the atlas rasteriser and once here in branch-local coordinates.
// A unit in this builder is one texel of the corresponding detailed layer.
// Every vertex knows its node: where on the main stem its organ stands.
import {Vector3} from 'three';
const v=(x,y,z=0)=>new Vector3(x,y,z);
const tau=2*Math.PI;
const up=v(0,0,1);
export function shootShape(layer,size,{centre=size/2,foot=0,pine=false,calm=1,fine=1}={}){
  const pos=[],param=[],faces=[],nodes=[];
  let seed=547813+layer*1517,node=null;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const slender=layer===3;
  let left=v(0,0),start=left,tilt=0;
  // A separate orthogonal frame on each side branch: no common plane
  // through all the lateral shoots, even at grazing incidence.
  const out=()=>v(Math.cos(tilt),0,Math.sin(tilt));
  const normal=()=>v(-Math.sin(tilt),0,Math.cos(tilt));
  const onBranch=(x,y)=>start.clone().addScaledVector(out(),x-left.x).add(v(0,y-left.y));
  function vertex(p,type,x,y,tone){
    pos.push((p.x-centre)/size,(p.y-foot)/size,p.z/size);
    param.push(type,x,y,tone);
    nodes.push(((node??start.y)-foot)/size);
    return pos.length/3-1;
  }
  function frame(axis){
    const u=v().crossVectors(axis,Math.abs(axis.z)<.87?up:v(1,0)).normalize();
    return [u,v().crossVectors(axis,u).normalize()];
  }
  function stalk(a,b,w,r){
    const axis=b.clone().sub(a).normalize(),[u,t]=frame(axis);
    const k=pos.length/3;
    for(let i=0;i<3;i++){
      const side=u.clone().multiplyScalar(Math.cos(tau*i/3)).addScaledVector(t,Math.sin(tau*i/3));
      vertex(a.clone().addScaledVector(side,w),-1,0,0,.8+.2*side.y);
      vertex(b.clone().addScaledVector(side,r),-1,0,1,.9+.2*side.y);
      const m=k+i*2,n=k+((i+1)%3)*2;
      faces.push(m,n,m+1,n,n+1,m+1);
    }
  }
  // What follows stands on the main stem, there.
  function at(y){
    left=v(centre,y);start=left;tilt=0;node=y;
  }
  function stem(x,y,a,l,w,r){
    left=v(x,y);start=left;
    tilt=x===centre&&y===1?0:(random()-.5)*1.76;
    stalk(start,onBranch(x+Math.cos(a)*l,y+Math.sin(a)*l),w,r);
  }
  function blade(x,y,a,l,r,age,veins,fold,flex,roll){
    if(y>=598&&x===centre)tilt=0;
    const foot=onBranch(x,y);
    const tangent=out().multiplyScalar(Math.cos(a)).add(v(0,Math.sin(a)));
    const side=out().multiplyScalar(-Math.sin(a)).add(v(0,Math.cos(a)));
    tangent.applyAxisAngle(side,(random()-.5)*1.38*calm);
    side.applyAxisAngle(tangent,(roll*1.16+(random()-.5)*1.41)*calm);
    const n=v().crossVectors(tangent,side);
    const base=foot.clone().addScaledVector(tangent,.16*l);
    stalk(foot,base,1.08,.72);
    const curl=(random()-.57)*.37;
    const mid=t=>base.clone().addScaledVector(tangent,.84*l*t)
      .addScaledVector(n,curl*l*t*t).addScaledVector(side,r*flex*4*t*(1-t));
    const k=vertex(base,veins,0,0,age);
    // Two independently tilted halves of the blade meet at a raised
    // midrib. Twist and droop affect the silhouette, not only lighting.
    for(const t of [.18,.47,.77]){
      const radius=r*(slender?4*t*(1-t):2.78*Math.sqrt(t)*(1-t)*(.93+.24*t));
      for(const f of [-1,0,1]){
        const p=mid(t).addScaledVector(side,radius*f)
          .addScaledVector(n,radius*(fold*Math.abs(f)+roll*(t-.5)*f));
        vertex(p,veins,f,t,age+.13*t+.042*f);
      }
    }
    const tip=vertex(mid(1),veins,0,1,age+.13);
    faces.push(k,k+2,k+1,k,k+3,k+2,tip,tip-2,tip-1,tip,tip-3,tip-2);
    for(const i of [1,2,4,5]){
      const m=k+i;faces.push(m,m+1,m+3,m+1,m+4,m+3);
    }
  }
  function bud(x,y,a,l,young,pigment){
    const main=x===centre&&Math.abs(a-Math.PI/2)<1e-6;
    if(main)at(y);
    else tilt=(random()-.5)*1.76;
    const foot=onBranch(x,y);
    const axis=main?v(0,1):out().multiplyScalar(Math.cos(a)).add(v(0,Math.sin(a)))
      .addScaledVector(normal(),(random()-.5)*1.28).normalize();
    const [u,t]=frame(axis);
    if(!main)stalk(foot,foot.clone().addScaledVector(axis,l),1.6,.8);
    // Alternating older needles open out. New growth closes around
    // the tip. Pine pairs share a sheath then diverge in two axes.
    // Pack the flushing bud more tightly. Draw the additional whorl
    // from a private continuation so the next branch keeps its pose.
    const count=Math.round(l*(pine?.24:.36)),phase=tau*random();
    const extra=young?Math.round(l*(pine?.16:.12)):0;
    let next;
    for(let j=0;j<count+extra;j++){
      if(j===count)next=seed;
      const s=j<count?(j+.67*random())/count:.12+.88*(j-count+.7*random())/extra;
      const theta=phase+j*2.39996+.54*random();
      const p=foot.clone().addScaledVector(axis,l*s);
      if(main)node=p.y;
      // A compact brush at the growing end. The inner whorl follows the
      // stem, the older outer needles still spread away from it.
      const spread=(pine?.93:1.32)*(1-(young?.51:.63)*s)*(.71+.44*random())*
        (young?(j<count?(pine?.90:.72):.54):1);
      // The short inner blades close around a flushing spruce bud. Keep
      // the tips together instead of projecting a few long spikes.
      const length=(pine?53+42*random():young?24+8*random():23+17*random())*(1-.18*s);
      for(let pair=0;pair<(pine?2:1);pair++){
        const angle=theta+pair*(.12+.31*random());
        const radial=u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(t,Math.sin(angle));
        const lean=spread+pair*(.075+.16*random());
        const dir=axis.clone().multiplyScalar(Math.cos(lean)).addScaledVector(radial,Math.sin(lean));
        const hue=pigment+.1*s+.09*(random()-.5)+(young?.16:0);
        const b=v().crossVectors(axis,radial);
        const c=v().crossVectors(dir,b);
        // Keep the radial section of each needle when seen in profile.
        // On flushing spruce the blades are broad almost to the end.
        const width=fine*(pine?(young?1.56:1.27):(young?1.87:1.40));
        const tip=p.clone().addScaledVector(dir,length*(.87+.22*random()));
        // A triangular section stays visible end-on. The light edge
        // follows one ridge, even when the shoot rotates past the eye.
        // The short needles carry a narrow flat edge to the end of
        // the blade. Keep the pointed apex for paired pine needles.
        const end=pine?0:width*((young?.69:.52)+.11*s);
        const k=vertex(tip.clone().addScaledVector(b,-end),0,0,1,hue+.09);
        vertex(p.clone().addScaledVector(b,-width),0,-1,0,hue*.82);
        vertex(p.clone().addScaledVector(b,width),0,1,0,hue*.86);
        vertex(p.clone().addScaledVector(c,width*1.19),0,0,0,hue);
        if(pine)faces.push(k,k+1,k+2,k,k+2,k+3,k,k+3,k+1);
        else{
          vertex(tip.addScaledVector(b,end),0,0,1,hue+.11);
          faces.push(k,k+1,k+2,k,k+2,k+4,k+4,k+2,k+3,k+4,k+3,k,k,k+3,k+1);
        }
      }
    }
    if(extra)seed=next;
  }
  return {at,stem,blade,bud,finish(){
    return {position:new Float32Array(pos),node:new Float32Array(nodes),organ:new Float32Array(param),index:new Uint16Array(faces)};
  }};
}
