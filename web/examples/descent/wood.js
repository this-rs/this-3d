import * as THREE from 'three';

// What crates/flora has solved beside the trees (materials/wood.bin,
// written by its `pack` example): the bark of the three families, the
// veins of a leaf, the twigs with all that stands on them, and the foot
// of each tree with its roots.
let read;
async function inflate(bytes){
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(stream).arrayBuffer();
}

export function readWood(buffer){
  const head=new DataView(buffer),bytes=new Uint8Array(buffer);
  if(head.getUint32(0,false)!==0x4e414457)throw Error('Not the wood of a stand');
  const [trees,wide,tall,barks,broad,long,leaves,width,height,twigs]=Array.from({length:10},(_,k)=>head.getUint32(4*k+4,true));
  let at=44;
  const take=n=>bytes.subarray(at,at+=n);
  // Which way it looks (around the stem, up it), how much sky it sees and
  // how old it is.
  const bark={wide,tall,layers:barks,data:new Uint8Array(4*wide*tall*barks)};
  for(let layer=0;layer<barks;layer++){
    const most=head.getFloat32(at,true)/255;at+=4;
    const rise=take(wide*tall),age=take(wide*tall),open=take(wide*tall/4),out=bark.data.subarray(4*wide*tall*layer);
    // Between the four that are nearest of what is half as fine.
    const w=wide/2,h=tall/2,half=(of,i,j)=>{
      const a=i>>1,b=(a+(i&1?1:w-1))%w,c=j>>1,d=(c+(j&1?1:h-1))%h;
      return (9*of[c*w+a]+3*(of[c*w+b]+of[d*w+a])+of[d*w+b])/16;
    };
    for(let j=0;j<tall;j++)for(let i=0;i<wide;i++){
      const k=4*(j*wide+i);
      const x=.5*most*(rise[j*wide+(i+1)%wide]-rise[j*wide+(i+wide-1)%wide]);
      const y=.5*most*(rise[(j+1)%tall*wide+i]-rise[(j+tall-1)%tall*wide+i]);
      const l=127.5/Math.sqrt(1+x*x+y*y);
      out[k]=127.5-x*l;out[k+1]=127.5-y*l;out[k+2]=half(open,i,j);out[k+3]=age[j*wide+i];
    }
  }
  // Which way it looks (to its side, to its tip), its veins and its edge.
  const planes=(wide,tall,layers)=>{
    const area=wide*tall,data=new Uint8Array(4*area*layers);
    for(let layer=0;layer<layers;layer++)for(let c=0;c<4;c++){
      const from=take(area);
      for(let k=0;k<area;k++)data[4*(layer*area+k)+c]=from[k];
    }
    return {wide,tall,layers,data};
  };
  const leaf=planes(broad,long,leaves),twig=planes(width,height,twigs);
  const run=(n,two)=>{
    const low=take(n),high=two?take(n):null,out=two?new Int16Array(n):new Int8Array(n);
    for(let k=0,sum=0;k<n;k++)out[k]=sum=(sum+(two?low[k]|high[k]<<8:low[k]))<<(two?16:24)>>(two?16:24);
    return out;
  };
  // The twigs leaf by leaf, for shoots.js.
  const shapes=Array.from({length:twigs},()=>{
    const points=head.getUint32(at,true),corners=head.getUint32(at+4,true);
    at+=8;
    const some=(n,two)=>Array.from({length:n},()=>run(points,two));
    const place=some(3,true),[node]=some(1,true),organ=some(4,false),face=some(3,false);
    const woven=(from,Type,by=1)=>Type.from({length:points*from.length},(_,k)=>from[k%from.length][Math.floor(k/from.length)]*by);
    const position=woven(place,Float32Array,1/40000),normal=woven(face,Int8Array);
    const what=new Float32Array(4*points);
    for(let k=0;k<points;k++)what.set([organ[0][k],organ[1][k]/127,(organ[2][k]&255)/255,(organ[3][k]&255)/255],4*k);
    return {position,node:Float32Array.from(node,n=>n/40000),organ:what,normal,index:Uint16Array.from(run(corners,true))};
  });
  const feet=Array.from({length:trees},()=>{
    const thick=head.getFloat32(at,true),top=head.getFloat32(at+4,true);
    at+=8;
    const skins=[0,1].map(()=>{
      const size=head.getFloat32(at,true),points=head.getUint32(at+4,true),corners=head.getUint32(at+8,true);
      at+=12;
      const place=[0,1,2].map(()=>run(points,true)),bark=[0,1].map(()=>run(points,true)),normal=[0,1,2].map(()=>run(points,false));
      const open=Uint8Array.from(run(points,false)),index=Uint16Array.from(run(corners,true));
      return {size,points,place,bark,normal,open,index};
    });
    return {thick,top,skins};
  });
  return {bark,leaf,twig,shapes,feet};
}
export async function loadWood(){
  if(read)return read;
  const embedded=typeof __NADIR_WOOD__==='undefined'?null:__NADIR_WOOD__;
  const bytes=embedded
    ? Uint8Array.from(atob(embedded),c=>c.charCodeAt(0))
    : await (await fetch('./materials/wood.bin')).arrayBuffer();
  return read=readWood(await inflate(bytes));
}

function layers({wide,tall,layers,data},around,fine=8){
  const t=new THREE.DataArrayTexture(data,wide,tall,layers);
  t.wrapS=t.wrapT=around?THREE.RepeatWrapping:THREE.ClampToEdgeWrapping;
  t.generateMipmaps=true;
  t.minFilter=THREE.LinearMipmapLinearFilter;
  t.magFilter=THREE.LinearFilter;
  t.anisotropy=fine;
  t.needsUpdate=true;
  return t;
}
export const barkTexture=wood=>layers(wood.bark,true);
export const leafTexture=wood=>layers(wood.leaf,false);
export const twigTexture=wood=>layers(wood.twig,false,2);
