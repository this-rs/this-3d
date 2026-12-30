// Each branch addresses four consecutive children. Wet leaves share
// corner values; dry leaves need no payload. Serialize signed responses
// with one binary scale so that a worker and a bundled game reconstruct
// exactly the same field as a fresh bake, regardless of the weather.
const magic=0x4f43,header=7;
export const maxOceanDepth=5;
export function packOcean(width,nodes,corners,vertices){
  const wet=corners.length/4,n=nodes.length,count=vertices.length;
  if(n+wet>=65536||count>=65536)throw RangeError('Ocean tree exceeds the transfer budget');
  let peak=0;
  for(const v of vertices)for(const x of v.values)peak=Math.max(peak,Math.abs(x));
  // An isolated inlet can have a roundoff-sized residual circulation.
  const exponent=peak?Math.min(63,Math.floor(Math.log2(32767/peak))):0;
  const bytes=new Uint16Array(header+n+corners.length+count*9);
  bytes.set([magic,width,n,wet,count,exponent+64,maxOceanDepth]);
  for(let i=0;i<n;i++){
    const c=nodes[i];
    bytes[header+i]=c.child||(c.slot===undefined?0:n+c.slot);
  }
  bytes.set(corners,header+n);
  let k=header+n+corners.length;
  for(const v of vertices)for(const x of v.values)bytes[k++]=Math.round(x*2**exponent);
  return bytes;
}

export function readPlanetCurrents(bytes){
  if(!(bytes instanceof Uint16Array))throw TypeError('Expected a packed ocean tree');
  const [tag,width,n,wet,count,power,limit]=bytes,first=width*width/2;
  const fail=()=>{throw RangeError('Invalid ocean tree');};
  if(tag!==magic||limit!==maxOceanDepth||![16,32,64,128].includes(width)||n<first||
      n+wet>=65536||power>127||bytes.length!==header+n+4*wet+9*count)fail();
  // Keep the validated pointers independent of the transferable bytes.
  const links=bytes.slice(header,header+n),corners=bytes.slice(header+n,header+n+4*wet);
  const vectors=new Float32Array(count*9),scale=2**(64-power);
  const depths=new Uint8Array(n);
  let child=first,slot=0;
  for(let i=0;i<n;i++){
    if(i>=child)fail();
    const link=links[i];
    if(!link)continue;
    if(link>=n){
      if(link!==n+slot++)fail();
    }else{
      if(link!==child||child+4>n||depths[i]>=limit)fail();
      depths.fill(depths[i]+1,child,child+4);
      child+=4;
    }
  }
  if(slot!==wet)fail();
  for(const k of corners)if(k>=count)fail();
  for(let i=0,k=header+n+4*wet;i<vectors.length;i++)vectors[i]=(bytes[k+i]<<16>>16)*scale;

  // A single, immutable texture array. Prefix rows of layer zero are
  // integer addresses, read by texelFetch. The leaf quads immediately
  // below have a one-texel interior span for hardware bilinear filtering.
  function atlas(){
    const rows=Math.ceil(n/width),height=rows+2*Math.ceil(2*wet/width);
    const stride=4*width*height,data=new Float32Array(stride*3);
    for(let i=0;i<n;i++){
      const link=links[i],k=i*4;
      if(!link)continue;
      if(link<n){
        data[k]=link%width;data[k+1]=Math.floor(link/width);data[k+2]=1;
      }else{
        const q=link-n,x=(q*2)%width,y=rows+2*Math.floor(q*2/width);
        data[k]=x;data[k+1]=y;data[k+2]=-1;
        for(let corner=0;corner<4;corner++){
          let l=4*(x+corner%2+width*(y+(corner>>1)));
          let a=corners[q*4+corner]*9;
          for(let d=0;d<3;d++,l+=stride,a+=3){
            data[l]=vectors[a];data[l+1]=vectors[a+1];data[l+2]=vectors[a+2];
          }
        }
      }
    }
    return {width,height,data};
  }

  // Local and software paths use the same tree walk and the same
  // conforming corner interpolation as orbital-water.js.
  function sample(field,stride,offset,x,y,z,out){
    const norm=Math.hypot(x,y,z);
    if(!(norm>0&&Number.isFinite(norm)))throw RangeError('Expected a planet direction');
    x/=norm;y/=norm;z/=norm;
    const u=width*(.5+Math.atan2(x,y)/(2*Math.PI)),v=width/2*(.5+Math.asin(z)/Math.PI);
    const i=Math.floor(u),j=Math.min(width/2-1,Math.floor(v));
    let s=u-i,t=v-j,link=links[i%width+width*j];
    while(link&&link<n){
      const a=s>=.5?1:0,b=t>=.5?1:0;
      link=links[link+a+2*b];s=s*2-a;t=t*2-b;
    }
    if(!link){out[0]=out[1]=out[2]=0;return false;}
    const k=4*(link-n);
    const a=offset+corners[k]*stride,b=offset+corners[k+1]*stride;
    const c=offset+corners[k+2]*stride,d=offset+corners[k+3]*stride;
    for(let l=0;l<3;l++)out[l]=(field[a+l]*(1-s)+field[b+l]*s)*(1-t)+(field[c+l]*(1-s)+field[d+l]*s)*t;
    const r=out[0]*x+out[1]*y+out[2]*z;
    out[0]-=x*r;out[1]-=y*r;out[2]-=z*r;
    return true;
  }
  function localResponse(basis){
    const b=basis.elements??basis,v=[],u=[],w=[];
    for(let i=0;i<3;i++){
      if(!sample(vectors,9,i*3,b[3],b[4],b[5],v))return null;
      u.push(v[0]*b[0]+v[1]*b[1]+v[2]*b[2]);
      w.push(v[0]*b[6]+v[1]*b[7]+v[2]*b[8]);
    }
    return ([x,y,z])=>({east:u[0]*x+u[1]*y+u[2]*z,south:w[0]*x+w[1]*y+w[2]*z});
  }
  function displacementField(){
    const out=new Float64Array(count*3);
    return {set([x,y,z]){
      for(let j=0,k=0;j<out.length;j+=3,k+=9)for(let l=0;l<3;l++)
        out[j+l]=x*vectors[k+l]+y*vectors[k+l+3]+z*vectors[k+l+6];
    },at(x,y,z,v=[0,0,0]){
      sample(out,3,0,x,y,z,v);
      return v;
    }};
  }
  return {bytes,width,wet,count,atlas,localResponse,displacementField};
}
