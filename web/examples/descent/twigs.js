import {createBrush} from './brush.js';
import {modelNeedles,needledTwig,paintNeedles} from './needles.js';
import {shootShape} from './shoot-shape.js';
import * as THREE from 'three';

// What stands on a twig. crates/flora grows the wood, to the last bud;
// this is what comes out of it on the way: the leaves of a beech one on
// each side in turn, the side shoots of a spruce, the paired needles of
// a pine. Everything starts at a node of the stem, and is as large as it
// is for how far that node is from the end of the twig. A stretch of
// wood takes the part of the drawing that is as far from the end.
//
// 1200 texels make a metre, and the twig ends at `end`.
export const scale=1200,width=448,height=768,end=684;
// A twig is seen from above around `centre`. A spruce is as thick as it
// is long to the side: around `beside` there is the same one from there.
export const centre=160,beside=384;
const area=width*height;
// Family by family: how much further along the outer edge of a cut is
// than its middle, as steep as what stands there. A cut goes between
// two leaves and not through one. And how far they hang from level.
export const rise=[.72,.72,1.2],hang=[.30,.22,0];
// How much wider than its tuft of leaves the piece of the drawing is that
// a stretch takes. It shows more of it, and stretches nothing.
export const spread=[1.28,1,1.30];

function draw(shapes){
  const data=new Uint8ClampedArray(3*area*4);
  for(let family=0;family<3;family++){
    let seed=90187+family*7129;
    const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const pixels=data.subarray(4*family*area,4*(family+1)*area);
    if(family!==1){
      const twig=needledTwig(family?'pine':'spruce',{centre,end,reach:centre,hang:hang[family],rand});
      const brush=createBrush({data:pixels,width,height,rand});
      paintNeedles(brush,twig,{centre,middle:centre});
      if(!family)paintNeedles(brush,twig,{centre,middle:beside,side:true});
      shapes?.push(modelNeedles(twig,{centre,end,scale}));
      continue;
    }
    const model=shapes?shootShape(family,scale,{centre,foot:end,calm:.45}):null;
    const brush=createBrush({data:pixels,width,height,rand,model});
    const up=Math.PI/2;
    const nodes=[];
    for(let s=3,i=0;s<end-6;s+=8+30*Math.min(1,s/90)+7*rand(),i++)nodes.push([s,i%2?1:-1]);
    brush.shaft(centre,1,up,end-1,2,.9,0,.07);
    for(const [s,side] of nodes.reverse()){
      // The last leaves point ahead, those behind them to the side.
      const angle=up-side*(.28+.68*Math.min(1,s/75)+.16*(rand()-.5));
      const l=(88+26*rand())*(.78+.22*Math.min(1,s/40));
      model?.at(end-s);
      brush.blade(centre,end-s,angle,l,l*(.27+.04*rand()),false,.36+.22*rand()+.20*(1-Math.min(1,s/90)));
    }
    if(model)shapes.push(model.finish());
  }
  return new Uint8Array(data.buffer);
}
export function bakeTwigs(){
  const shapes=[];
  return {pixels:draw(shapes),shapes};
}

let drawn;
const prepare=baked=>drawn??=baked??bakeTwigs();
export function twigModels(){return prepare().shapes;}
export function twigAtlas(library,baked){
  if(library?.twigs)return library.twigs;
  const texture=new THREE.DataArrayTexture(prepare(baked).pixels,width,height,3);
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.anisotropy=2;
  texture.needsUpdate=true;
  if(library)library.twigs=texture;
  return texture;
}
