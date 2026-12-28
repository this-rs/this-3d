import {createBrush} from './brush.js';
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
export const scale=1200,width=320,height=768,end=684;
const centre=width/2,area=width*height;
// Family by family: how much further along the outer edge of a cut is
// than its middle, as steep as what stands there. A cut goes between
// two leaves and not through one. And how far they hang from level.
export const rise=[.72,.72,1.2],hang=[.30,.22,0];
// Lateral growth around the shoot axis. The mesh, shadow and distant
// picture use the same breadth without stretching the stem or its UVs.
export const spread=[1.16,1,1.32];

function draw(shapes){
  const data=new Uint8ClampedArray(3*area*4);
  for(let family=0;family<3;family++){
    let seed=90187+family*7129;
    const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const model=shapes?shootShape(family,scale,{centre,foot:end,pine:family===2,calm:.45,fine:.95}):null;
    const brush=createBrush({data:data.subarray(4*family*area,4*(family+1)*area),width,height,rand,model});
    const up=Math.PI/2;
    // The wood of the year is lighter, and so are its needles.
    function years(long,pine){
      for(let y=end-Math.ceil((end-2)/long)*long;y<end;y+=long)
        brush.shoot(centre,y,up,long,y+long>=end,pine);
    }
    const nodes=[];
    if(family===1){
      for(let s=3,i=0;s<end-6;s+=8+30*Math.min(1,s/90)+7*rand(),i++)nodes.push([s,i%2?1:-1]);
      brush.shaft(centre,1,up,end-1,2,.9,0,.07);
      for(const [s,side] of nodes.reverse()){
        // The last leaves point ahead, those behind them to the side.
        const angle=up-side*(.28+.68*Math.min(1,s/75)+.16*(rand()-.5));
        const l=(88+26*rand())*(.78+.22*Math.min(1,s/40));
        model?.at(end-s);
        brush.blade(centre,end-s,angle,l,l*(.27+.04*rand()),false,.36+.22*rand()+.20*(1-Math.min(1,s/90)));
      }
    }else if(family===0){
      for(let s=26,i=0;s<end-10;s+=21+6*rand(),i++)nodes.push([s,i%2?1:-1]);
      for(const [s,side] of nodes.reverse()){
        const angle=up-side*(.94+.2*(rand()-.5)),l=Math.min(8+.62*s,122)*(.76+.34*rand());
        model?.at(end-s);
        // The bud builds its own stalk along the actual tilted axis.
        brush.shoot(centre,end-s,angle,l,rand()<.35,false);
      }
      years(104,false);
      brush.shaft(centre,1,up,end-1,2,.9,0,.07);
    }else{
      years(150,true);
      brush.shaft(centre,1,up,end-1,2.4,1.2,0,.07);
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
