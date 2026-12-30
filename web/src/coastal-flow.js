// Local, linear response to the planetary current in an east/south chart.
// The two unit loads also describe transport integrated over any interval
// during which the bed and reference water level stay fixed. Waves, run-up
// and moving bodies remain the responsibility of the free-surface solvers.
import {createBoxPressure} from './box-pressure.js';

const layer=8;
const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
const wet=d=>Math.max(0,Math.min(layer,d));

function one(worth){
  const ranks=worth.map((_,i)=>i);
  return {worth,oneOf:[ranks],apart:ranks.flatMap(i=>ranks.slice(i+1).map(j=>[i,j]))};
}

// Resolve sills between centres first. A finer question asks which
// volume quadrature still fits the number of available terrain probes.
// The game can pass its native scale solver. Standalone charts with no
// solver use a fixed rule and carry no optimisation receipt.
function refinement(solver,faces,cells,budget){
  if(!cells)return {edges:0,quarters:false,receipt:null};
  const edges=faces?[0,1,2]:[0],probes=[0,4];
  const options=edges.map(n=>probes.filter(p=>n*faces+p*cells<=budget));
  if(!solver){
    const count=Math.min(2,Math.floor(budget/Math.max(1,faces)));
    return {edges:count,quarters:count*faces+4*cells<=budget,receipt:null};
  }
  const receipt=solver.descend({...one(edges.map(i=>i+1)),children:options.map((list,i)=>({
    because:[i],left:cells,question:one(list.map(n=>n+1)),
  }))});
  if(receipt.status!=='ok'||receipt.scales.some(s=>s.cut||s.proved!==s.parts))
    throw new Error('Unresolved coastal sampling: '+receipt.status);
  const i=receipt.parts.find(p=>!p.path.length).taken[0];
  const j=receipt.parts.find(p=>p.path[0]===i).taken[0];
  return {edges:edges[i],quarters:options[i][j]===4,receipt};
}

// Bed drag per unit water mass increases as the column thins. Balance
// linearised bottom friction against exchange with the ambient flow.
// The conductance is H times the resulting dimensionless mobility.
function conductance(h){
  const friction=.45;
  return h*h*(1+friction/layer)/(h+friction);
}

function solve(n,dx,dz,probe,depth,solver,budget){
  const stride=n+2,total=stride*stride,first=stride+1;
  const field=()=>new Float64Array(total),cells=[],coast=[],faces=[];
  const h=field(),volume=field(),rough=new Uint8Array(total);
  for(let j=0,k=0;j<n;j++)for(let i=0,c=first+j*stride;i<n;i++,k++,c++){
    h[c]=volume[c]=wet(depth[k]);
    if(h[c])cells.push(c);
  }
  for(const c of cells){
    const x=c%stride,z=(c-x)/stride;
    let low=h[c],high=h[c];
    for(const k of [x>1?c-1:c,x<n?c+1:c,z>1?c-stride:c,z<n?c+stride:c]){
      low=Math.min(low,h[k]);high=Math.max(high,h[k]);
    }
    if(high-low>Math.max(.05,.1*high)){rough[c]=1;coast.push(c);}
  }
  const pressure=createBoxPressure({size:[n,n,1],dims:2,wide:[stride,stride,1],
    stride:[1,stride,0],first,wrapped:[false,false],cells});
  const [wx,wz]=pressure.w;
  // Pressure is zero at the open rim, half a cell away. Both conditions
  // on an interior face use the shallower bed. No diagonal connections.
  for(let j=0;j<=n;j++)for(let i=0,c=first+j*stride;i<=n;i++,c++){
    if(j<n&&(i===0||i===n))wx[c]=2*conductance(h[i?c-1:c])*dz/dx;
    if(i<n&&(j===0||j===n))wz[c]=2*conductance(h[j?c-stride:c])*dx/dz;
    for(const step of [1,stride]){
      const other=c-step;
      if(!(h[c]&&h[other]))continue;
      if(rough[c]||rough[other])faces.push({i,j,c,step});
      else if(step===1)wx[c]=conductance(Math.min(h[c],h[other]))*dz/dx;
      else wz[c]=conductance(Math.min(h[c],h[other]))*dx/dz;
    }
  }
  const {edges,quarters,receipt}=refinement(solver,faces.length,coast.length,budget);
  if(quarters)for(const c of coast){
    const i=c%stride-1,j=Math.floor(c/stride)-1;
    const mean=.25*(wet(probe(i+.25,j+.25))+wet(probe(i+.75,j+.25))+
      wet(probe(i+.25,j+.75))+wet(probe(i+.75,j+.75)));
    // Keep an observed wet centre in the quadrature. Dry centres stay
    // closed even when a small feature is surrounded by water.
    volume[c]=(4*mean+h[c])/5;
  }
  for(const {i,j,c,step} of faces){
    const east=step===1;
    let sill=Math.min(volume[c],volume[c-step]);
    if(edges){
      let sum=0;
      for(let k=0;k<edges;k++){
        const a=(k+.5)/edges;
        sum+=wet(east?probe(i,j+a):probe(i+a,j));
      }
      sill=Math.min(sill,sum/edges);
    }
    if(east)wx[c]=conductance(sill)*dz/dx;
    else wz[c]=conductance(sill)*dx/dz;
  }
  const data=new Float32Array(4*n*n);
  let residual=0;
  function response(axis){
    const qx=field(),qz=field(),p=field(),b=pressure.b;
    // qx and qz are volume per second through the west and north faces.
    for(let j=0;j<=n;j++)for(let i=0,c=first+j*stride;i<=n;i++,c++){
      if(axis===0)qx[c]=wx[c]*dx*(i===0||i===n ? .5 : 1);
      else qz[c]=wz[c]*dz*(j===0||j===n ? .5 : 1);
    }
    b.fill(0);
    for(const c of cells)b[c]=qx[c]-qx[c+1]+qz[c]-qz[c+stride];
    if(pressure.solve(p,1e-8,1e-13)<0)throw new Error('Coastal pressure did not converge');
    for(let j=0;j<=n;j++)for(let i=0,c=first+j*stride;i<=n;i++,c++){
      qx[c]-=wx[c]*(p[c]-p[c-1]);
      qz[c]-=wz[c]*(p[c]-p[c-stride]);
    }
    // A short eddy-viscosity step. At a shared wet corner compute the
    // circulation of the resolved velocities. Diffuse vorticity over
    // a fraction of a cell, adding the curl of one streamfunction to
    // the four transports. These changes sum to zero in every cell.
    // Closed and exterior faces have a zero streamfunction at both ends.
    const psi=field(),mix=.1*Math.min(dx,dz)**2;
    for(let j=1;j<n;j++)for(let i=1,c=first+j*stride+1;i<n;i++,c++){
      if(!wx[c]||!wx[c-stride]||!wz[c]||!wz[c-1])continue;
      const a=volume[c-stride-1],b=volume[c-stride],d=volume[c-1],e=volume[c];
      const dv=(qz[c]/Math.min(b,e)-qz[c-1]/Math.min(a,d))/(dx*dx);
      const du=(qx[c]/Math.min(d,e)-qx[c-stride]/Math.min(a,b))/(dz*dz);
      psi[c]=mix*Math.min(a,b,d,e)*(dv-du);
    }
    for(let j=0;j<=n;j++)for(let i=0,c=first+j*stride;i<=n;i++,c++){
      if(j<n)qx[c]+=psi[c]-psi[c+stride];
      if(i<n)qz[c]+=psi[c+1]-psi[c];
    }
    for(const c of cells){
      residual=Math.max(residual,Math.abs(qx[c]-qx[c+1]+qz[c]-qz[c+stride]));
      const i=c%stride-1,j=Math.floor(c/stride)-1,k=4*(i+n*j)+axis;
      const scale=.5/volume[c];
      data[k]=scale*(qx[c]+qx[c+1])/dz;
      data[k+1]=scale*(qz[c]+qz[c+stride])/dx;
    }
  }
  response(0);response(2);
  return {data,residual,receipt};
}

// Centred, transversely filtered differences. At a chart boundary use
// a one-sided difference so a planar beach keeps its measured slope.
function gradient(n,dx,dz,values,stride,i,j,channel){
  const l=Math.max(0,i-1),r=Math.min(n-1,i+1),t=Math.max(0,j-1),b=Math.min(n-1,j+1);
  const at=(x,z)=>values[(x+n*z)*stride+channel];
  const gx=z=>at(r,z)-at(l,z),gz=x=>at(x,b)-at(x,t);
  return [(gx(t)+2*gx(j)+gx(b))/(4*(r-l)*dx),(gz(l)+2*gz(i)+gz(r))/(4*(b-t)*dz)];
}

function reconstruct(n,dx,dz,depth,data){
  const bed=new Float32Array(data.length);
  for(let j=0,k=0;j<n;j++)for(let i=0;i<n;i++,k++){
    const [gx,gz]=gradient(n,dx,dz,depth,1,i,j,0);
    const d=depth[k],p=4*k;
    bed[p]=d;bed[p+1]=-gx;bed[p+2]=-gz;
    if(d<=0)continue;
    // At a sloping waterline remove the unresolved cross-bank component
    // along the continuous bed gradient, rather than snapping it to X/Z.
    const slope=Math.hypot(gx,gz);
    const turn=slope>0?1-smooth(d/(slope*Math.hypot(dx,dz))):0;
    for(const c of [p,p+2]){
      const normal=turn?(data[c]*gx+data[c+1]*gz)*turn/(slope*slope):0;
      data[c]-=gx*normal;data[c+1]-=gz*normal;
    }
  }
  // Rotation and strain per metre of incident displacement. Use both
  // orthogonal loads, giving a direction-independent exposure to shear.
  for(let j=0,k=0;j<n;j++)for(let i=0;i<n;i++,k++){
    if(depth[k]<=0)continue;
    let sum=0;
    for(const c of [0,2]){
      const [ux,uz]=gradient(n,dx,dz,data,4,i,j,c);
      const [vx,vz]=gradient(n,dx,dz,data,4,i,j,c+1);
      sum+=(vx-uz)**2+(ux-vz)**2+(uz+vx)**2;
    }
    const shear=Math.sqrt(.5*sum)*Math.min(layer,Math.max(depth[k],Math.min(dx,dz)));
    bed[4*k+3]=shear/(1+shear);
  }
  return bed;
}

/**
 * height(x,z) is the elevation of the static bed in metres. Call only
 * near water, or pass deep=true for a previously certified open sea.
 * Texture UV = .5 + (worldXZ - vec2(x,z))/vec2(width,length), clamp
 * both axes, no Y flip. data is a column-major mat2. bathymetry holds
 * signed depth, bed slopes X/Z and normalised shear exposure.
 */
export function createCoastalFlow({height,level=0,x=0,z=0,width,length=width,size=64,
    solver,deep=false,budget=size*size}={}){
  if(deep)return null;
  if(typeof height!=='function'||![level,x,z,width,length].every(Number.isFinite)||
     width<=0||length<=0||!Number.isInteger(size)||size<4||size>256||
     !Number.isSafeInteger(budget)||budget<0)throw new RangeError('Invalid coastal chart');
  const dx=width/size,dz=length/size,depth=new Float64Array(size*size);
  let probes=0,shallow=false,uniform=true;
  function probe(i,j){
    const h=height(x+(i-size*.5)*dx,z+(j-size*.5)*dz);
    if(!Number.isFinite(h))throw new RangeError('Expected finite bed elevation');
    probes++;
    return level-h;
  }
  for(let j=0,k=0;j<size;j++)for(let i=0;i<size;i++,k++){
    const d=probe(i+.5,j+.5);
    depth[k]=d;
    if(d<layer)shallow=true;
    if(d!==depth[0])uniform=false;
  }
  if(!shallow)return null;
  let data,bathymetry,receipt=null,residual=0;
  if(uniform){
    // Constant depth gives a uniform solution at the open boundary
    // mobility. No pressure gradients, shear, or scale decisions.
    const h=depth[0],gain=h>0?conductance(h)/h:0;
    data=new Float32Array(4*size*size);
    bathymetry=new Float32Array(data.length);
    for(let i=0;i<data.length;i+=4){
      data[i]=data[i+3]=gain;
      bathymetry[i]=h;
    }
  }else{
    ({data,residual,receipt}=solve(size,dx,dz,probe,depth,solver,budget));
    bathymetry=reconstruct(size,dx,dz,depth,data);
  }
  return chart(x,z,width,length,size,data,bathymetry,receipt,probes,residual);
}

// Keep the height source, terrain raster and pressure workspaces out of
// the lifetime of the two immutable maps.
function chart(x,z,width,length,size,data,bathymetry,receipt,probes,residual){
  const scratch=new Float64Array(4);
  function lookup(field,px,pz){
    const u=(px-x)/width+.5,v=(pz-z)/length+.5;
    if(!(u>=0&&u<=1&&v>=0&&v<=1))return false;
    const s=Math.max(0,u*size-.5),t=Math.max(0,v*size-.5);
    const i=Math.floor(s),j=Math.floor(t),a=s-i,b=t-j;
    const left=4*i,right=4*Math.min(i+1,size-1);
    const top=4*size*j,bottom=4*size*Math.min(j+1,size-1);
    for(let c=0;c<4;c++){
      const lo=field[top+left+c]*(1-a)+field[top+right+c]*a;
      const hi=field[bottom+left+c]*(1-a)+field[bottom+right+c]*a;
      scratch[c]=lo*(1-b)+hi*b;
    }
    return true;
  }
  function sample(px,pz,flow,out={}){
    const {currentX:u=0,currentZ:v=0,offsetX:a=0,offsetZ:b=0}=flow;
    if(lookup(data,px,pz)){
      out.currentX=scratch[0]*u+scratch[2]*v;out.currentZ=scratch[1]*u+scratch[3]*v;
      out.offsetX=scratch[0]*a+scratch[2]*b;out.offsetZ=scratch[1]*a+scratch[3]*b;
    }else{
      out.currentX=u;out.currentZ=v;out.offsetX=a;out.offsetZ=b;
    }
    return out;
  }
  function sampleBed(px,pz,out={}){
    if(lookup(bathymetry,px,pz)){
      out.depth=scratch[0];out.slopeX=scratch[1];out.slopeZ=scratch[2];out.shear=scratch[3];
    }else{
      out.depth=30;out.slopeX=out.slopeZ=out.shear=0;
    }
    return out;
  }
  return {x,z,width,length,size,data,bathymetry,sample,sampleBed,receipt,probes,residual};
}
