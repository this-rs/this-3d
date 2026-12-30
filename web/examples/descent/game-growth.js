// Build-time projection for a standalone game. Like impostor.js, keep
// the light captured by the grown sprays, not a sun baked at one hour.
// The build can run from a source checkout without Three or a canvas.
import {readTrees,places,reach,sprayBytes} from './tree-data.js';

export const width=80,height=128;

function views(tree,out){
  const {point,spray}=places(tree);
  let radius=0;
  for(let i=0;i<spray.length;i+=8)
    radius=Math.max(radius,Math.hypot(spray[i]+spray[i+3],spray[i+2]+spray[i+5]));
  const half=Math.ceil((radius+.23)*256/tree.height);
  out.push(half);
  const scale=width*128/(half*tree.height),rise=height/(1.06*tree.height);
  for(let side=0;side<3;side++){
    const top=side===2,w=width,h=top?w:height;
    const shade=new Uint8Array(w*h),depth=new Float32Array(w*h).fill(-Infinity);
    function segment(x,y,z,dx,dy,dz,radius,light){
      const u=(side===1?z:x)*scale+w/2;
      const v=top?z*scale+w/2:y*rise+h*.04;
      const d=top?y:side===1?x:z;
      const a=(side===1?dz:dx)*scale,b=top?dz*scale:dy*rise;
      const r=Math.max(.56,radius*scale);
      const length=a*a+b*b||1;
      const right=Math.min(w,Math.ceil(u+Math.max(a,0)+r));
      const end=Math.min(h,Math.ceil(v+Math.max(b,0)+r));
      for(let j=Math.max(0,Math.floor(v+Math.min(b,0)-r));j<end;j++)
        for(let i=Math.max(0,Math.floor(u+Math.min(a,0)-r));i<right;i++){
          const X=i+.5-u,Y=j+.5-v,t=Math.max(0,Math.min(1,(X*a+Y*b)/length));
          const k=j*w+i;
          if(d>=depth[k]&&(X-t*a)**2+(Y-t*b)**2<=r*r){
            depth[k]=d;shade[k]=light;
          }
        }
    }
    for(let i=0,k=0;i<tree.axes;i++){
      const count=tree.runs[2*i+1];
      for(let j=0;j<count;j++,k+=4){
        if(!j||point[k+3]<.006)continue;
        const x=point[k-4],y=point[k-3],z=point[k-2];
        segment(x,y,z,point[k]-x,point[k+1]-y,point[k+2]-z,point[k+3],1);
      }
    }
    for(let i=0,k=0;i<tree.sprays;i++,k+=8){
      const at=i*sprayBytes,r=tree.spray[at+15]*reach/255;
      // The final sky channel is that of this spray in the solved crown.
      segment(spray[k],spray[k+1],spray[k+2],spray[k+3],spray[k+4],spray[k+5],
        .86*r,2+(tree.spray[at+23]>>5));
    }
    // One byte per lit run of up to sixteen texels, including holes.
    for(let i=0,n;i<shade.length;i+=n){
      n=1;
      while(n<16&&shade[i+n]===shade[i])n++;
      out.push((n-1)*16+shade[i]);
    }
  }
}

export function packGrowth(bytes){
  const buffer=ArrayBuffer.isView(bytes)?bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength):bytes;
  const out=[];
  for(const tree of readTrees(buffer))views(tree,out);
  let text='';
  for(let i=0;i<out.length;i+=8192)text+=String.fromCharCode(...out.slice(i,i+8192));
  return btoa(text);
}
