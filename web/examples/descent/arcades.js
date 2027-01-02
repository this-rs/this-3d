import {CanvasTexture,SRGBColorSpace} from 'three';
import {randomStream} from './placement.js';
import {lettering,display} from './waterfront-material.js';

// A single filtered sheet for the signs and the back walls of the shops.
// Each pane sees part of a continuous room. The frames and the counters
// stand proud of it, so they move against the shelves when walking by.
const width=512,height=320;
function paint(c,{type,name,cafe,wine,open},rand){
  const rect=(colour,x,y,w,h)=>{c.fillStyle=colour;c.fillRect(x,y,w,h);};
  const bg=['#171110','#38140d','#101922','#1f2420','#201e23','#15211c','#241b10','#14291d'][type];
  rect(bg,0,0,width,height);
  for(const y of [7,64])rect('#bc965d',0,y,width,1.3);
  c.textAlign='center';c.textBaseline='middle';
  c.font='bold '+(wine?48:36)+'px Georgia, serif';
  c.fillStyle=type===7?'#6bd69a':type===2?'#c9e6ff':'#ffe6b6';
  c.fillText(name,width/2,37,width-32);

  const wall=c.createLinearGradient(0,76,0,300);
  const colours=cafe||wine?['#160c06','#99542b','#ca884a','#603014','#25160f']:
    ['#1d2426','#737365','#c7b794','#685441','#292526'];
  colours.forEach((v,i)=>wall.addColorStop(i/4,v));
  rect(wall,0,76,width,238);
  for(const y of [152,209,266]){
    rect('#351d13',0,y,width,9);rect('#cc9e63',0,y,width,2);
    for(let x=10;x<width-10;){
      const w=wine||cafe?9:8+rand()*19,h=16+rand()*26;
      const tint=['#241915','#33332a','#66402c','#3d2517','#6a3728'][Math.floor(rand()*5)];
      rect(tint,x,y-h,w,h);
      if(wine||cafe)rect(tint,x+3,y-h-8,3,9);
      rect(rand()<.6?'#ead6a49c':'#af79448e',x+1,y-h+5,w-2,7);
      x+=w+2+rand()*4;
    }
  }
  if(open)for(const x of [74,256,438]){
    const lamp=c.createRadialGradient(x,114,1,x,114,96);
    lamp.addColorStop(0,'#fff6bb');lamp.addColorStop(.24,'#ffb56095');lamp.addColorStop(1,'#ed7e0300');
    rect(lamp,x-96,76,192,145);
  }
  for(let x=0;x<width;x+=85)rect('#271b14',x,76,6,238);
}

// Geometry and its UVs are also built in headless terrain/contact tests.
export function shopSheet(lots){
  const variants=new Map();
  for(const {frontage} of lots)if(frontage){
    for(const shop of frontage.openings)if(shop.name)variants.set(shop,frontage.variant);
  }
  const shops=[...variants.keys()];
  const rows=Math.max(1,Math.ceil(shops.length/2));
  let texture=null,context;
  if(typeof document!=='undefined'){
    const canvas=document.createElement('canvas');
    canvas.width=width*2;canvas.height=height*rows;
    context=canvas.getContext('2d');
    texture=new CanvasTexture(canvas);
    texture.colorSpace=SRGBColorSpace;
    texture.anisotropy=4;
  }
  const slots=new Map();
  shops.forEach((shop,i)=>{
    const x=(i%2)*width,y=Math.floor(i/2)*height;
    if(context){
      context.save();
      context.translate(x,y);
      context.beginPath();context.rect(0,0,width,height);context.clip();
      paint(context,shop,randomStream(variants.get(shop)));
      context.restore();
    }
    slots.set(shop,(u,v)=>[(x+u)/(width*2),1-(y+v)/(height*rows)]);
  });
  return {texture,slots};
}

// Adapt the profiles in this-game's facade.rs::boutique to the lower
// eaves of these two river terraces. +z points into the street.
export function buildShopfront({p,block,panel,frontage,sheet,step}){
  const brass=0xb38a5b,stone=0x998e77;
  function box(tint,x,w,base,top,near,far){
    block(p,tint,x-w/2,x+w/2,base,top,near,far);
  }
  function print(shop,kind,l,r,b,t,z,u0,u1,v0,v1){
    const uv=sheet.slots.get(shop);
    const points=[p(l,b,z),p(r,b,z),p(r,t,z),p(l,t,z)];
    const coords=[uv(u0,v1),uv(u1,v1),uv(u1,v0),uv(u0,v0)];
    points.forEach((point,i)=>{point.finish=kind;point.uv=coords[i];});
    panel(0xffffff,...points);
  }
  const w=frontage.width;
  for(const s of [-1,1]){
    const x=s*(w/2-.224);
    box(stone,x,.425,0,2.7,0,.19);
    box(stone,x,.444,0,.38,.19,.28);
    box(stone,x,.444,2.56,2.72,.19,.28);
  }
  for(const shop of frontage.openings){
    const {x,span,frame,pitch,bays}=shop;
    if(shop.type===8){
      box(0x463126,x,span,0,2.65,0,.09);
      box(0x291e19,x,span,2.62,2.71,0,.29);
      box(0x705543,x,span,2.04,2.16,.09,.19);
      box(0x705543,x,.069,.035,2.65,.09,.17);
      for(const s of [-1,1]){
        const mid=x+s*.225*span;
        box(0x243b46,mid,.39*span,.44,2.04,.09,.11);
        box(0x705543,x+s*(span/2-.066),.127,.03,2.63,.085,.219);
        box(0x705543,mid,.39*span,1.57,1.63,.105,.15);
        box(0x705543,mid,.053,.44,2.04,.108,.146);
        box(0x62402d,mid,.35*span,.085,.36,.09,.116);
        box(brass,x+s*.072,.035,.85,1.33,.11,.17);
      }
      box(0x283941,x,span-.18,2.19,2.56,.09,.12);
      // Brass bell plate on the stone jamb next to the lobby.
      const jamb=Math.sign(x)*(w/2-.224);
      box(0x39271f,jamb,.21,1.08,1.43,.19,.23);
      box(brass,jamb,.186,1.1,1.41,.23,.245);
      for(let i=0;i<3;i++){
        const y=1.135+.087*i;
        box(0x51362b,jamb+.021,.107,y,y+.04,.245,.253);
        box(0xede0c5,jamb-.057,.022,y+.006,y+.031,.245,.262);
      }
      step(x,span);
      continue;
    }
    box(frame,x,span,0,.39,0,.16);
    box(frame,x,span,2.12,2.68,0,.21);
    box(0x312922,x,span,2.68,2.76,0,.32);
    box(brass,x,span,2.665,2.69,.215,.28);
    const sign=Math.min(span-.15,shop.wine?3.35:5.3);
    print(shop,lettering,x-sign/2,x+sign/2,2.16,2.64,.218,4,508,3,69);
    const left=x-span/2+.21;
    for(let i=0;i<=bays.length;i++){
      const edge=left+i*pitch;
      box(frame,edge,(i===0||i===bays.length)?.34:.084,0,2.14,.015,.19);
      box(brass,edge,.014,.1,2.1,.19,.202);
      if(i===bays.length)continue;
      const {x:mid,door}=bays[i];
      const b=door?.1:.38;
      print(shop,display,edge,edge+pitch,b,2.13,.027,
        6+500*i/bays.length,6+500*(i+1)/bays.length,85,306);
      if(door){
        box(frame,mid,pitch,.02,.22,.03,.18);
        box(frame,mid,.052,.21,2.12,.03,.144);
        box(brass,mid+.32*pitch,.044,.79,1.25,.04,.18);
        step(mid,pitch);
      }else{
        box(0x48342a,mid,pitch,.39,.45,.03,.235);
        box(brass,mid,pitch,.45,.466,.03,.23);
        box(frame,mid,pitch,.78,.85,.03,.12);
      }
      box(frame,mid,pitch,1.78,1.835,.028,.13);
    }
    if(shop.awning){
      const a=x-span/2,b=x+span/2;
      panel(frame,p(a,2.15,.18),p(b,2.15,.18),p(b,1.97,.91),p(a,1.97,.91));
      box(frame,x,span,1.86,1.985,.88,.92);
      box(brass,x,span,1.865,1.886,.92,.93);
    }
  }
}
