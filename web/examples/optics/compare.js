import {encodeSrgbByte} from '../../src/optics.js';

export function experiment(original,{shape,x,ior,transmission}) {
  const scene=structuredClone(original);
  const lens=scene.nodes.find(n=>n.id==='lens');
  const glass=scene.materials.find(m=>m.id===lens.material);
  lens.position[0]=x;
  glass.ior=ior;
  // Keep the flat base clear of coincident floor intersections.
  if(shape!=='sphere')lens.position[1]+=.001;
  if(shape==='cylinder'){
    lens.primitive={kind:'cylinder',radius:.83,height:2.06};
    glass.thickness=1.66;
  } else if(shape==='slab'){
    lens.primitive={kind:'box',width:1.9,height:2.06,depth:.62};
    lens.rotation=[0,-32,0];
    glass.thickness=.62;
  } else if(shape==='capsule'){
    lens.primitive={kind:'capsule',radius:.6,halfHeight:.43};
    glass.thickness=1.2;
  } else if(shape!=='sphere')throw new Error('Forme inconnue.');
  if(!transmission){
    glass.transmission=0;
    delete glass.thickness;
    delete glass.attenuationColor;
    delete glass.attenuationDistance;
  }
  return scene;
}

// Inputs are top-down, display-referred RGBA8 read back before visualization.
// Count a pixel once, even when several channels differ. No tolerance.
export function comparePixels(left,right){
  if(left.length!==right.length||!left.length||left.length%4)
    throw new RangeError('Expected two matching RGBA frames');
  let changed=0, maximum=0, sum=0;
  const delta=new Uint8Array(left.length/4);
  for(let i=0;i<left.length;i+=4){
    let d=0;
    for(let k=i;k<i+4;k++){
      const gap=Math.abs(left[k]-right[k]);
      sum+=gap;
      d=Math.max(d,gap);
    }
    delta[i/4]=d;
    maximum=Math.max(maximum,d);
    if(d!==0)changed++;
  }
  return {changed,maximum,mae:sum/left.length,delta};
}

// IDs are one-based lexical slots among visible nodes. The Rust centre ray
// determines the first surface, even for a four-sample colour or a glass lens.
// The background (ID 0) belongs outside the lens. Count every nonzero byte gap.
export function locateDifferences(delta,ids,scene){
  if(!(delta instanceof Uint8Array) || !(ids instanceof Uint32Array) || ids.length!==delta.length)
    throw new RangeError('Expected one surface ID per pixel');
  const visible=scene.nodes.filter(n=>n.visible!==false).map(n=>n.id).sort();
  const lensId=visible.indexOf('lens')+1;
  let small=0,moderate=0,large=0,onLens=0,outsideLens=0,lensTotal=0;
  for(let i=0;i<delta.length;i++){
    if(ids[i]>visible.length)throw new RangeError('Unknown surface ID');
    const lens=lensId!==0 && ids[i]===lensId;
    if(lens)lensTotal++;
    const d=delta[i];
    if(d===0)continue;
    if(d<=3)small++;
    else if(d<=15)moderate++;
    else large++;
    if(lens)onLens++;
    else outsideLens++;
  }
  return {small,moderate,large,onLens,outsideLens,lensTotal};
}

export function inspectFrame(mode,frame,comparison) {
  const {rgba,depth,motion,color}=frame;
  if(mode==='color')return {pixels:rgba};
  const pixels=new Uint8ClampedArray(rgba.length);
  let changed=0;
  for(let i=0,j=0;i<depth.length;i++,j+=4){
    const base=(rgba[j]+rgba[j+1]+rgba[j+2])/14;
    if(mode==='depth'){
      const d=depth[i]>0?Math.max(0,Math.min(1,(9-depth[i])/6)):0;
      pixels[j]=225*d; pixels[j+1]=245*d; pixels[j+2]=255*d;
    } else if(mode==='motion'){
      const dx=motion[2*i],dy=motion[2*i+1];
      const weight=Math.min(1,Math.hypot(dx,dy)/3);
      pixels[j]=base*(1-weight)+(dx<0?72:255)*weight;
      pixels[j+1]=base*(1-weight)+(dx<0?240:139)*weight;
      pixels[j+2]=base*(1-weight)+(dx<0?220:64)*weight;
    } else {
      const d=mode==='delta'?comparison.delta[i]:Math.max(
        Math.abs(encodeSrgbByte(color[3*i])-rgba[j]),
        Math.abs(encodeSrgbByte(color[3*i+1])-rgba[j+1]),
        Math.abs(encodeSrgbByte(color[3*i+2])-rgba[j+2]));
      if(d!==0)changed++;
      const w=Math.min(1,(mode==='delta'?16:96)*d/255);
      pixels[j]=base*(1-w)+255*w;
      pixels[j+1]=base*(1-w)+145*w;
      pixels[j+2]=base*(1-w)+60*w;
    }
    pixels[j+3]=255;
  }
  return {pixels,changed};
}
