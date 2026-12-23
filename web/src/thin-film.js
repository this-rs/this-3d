// A viscous film of varying thickness on a tilted rectangle, in the
// lubrication limit. Thickness h(x, y) is measured normal to the plane; x runs
// along the plane and is downhill for a positive slope. Volume flux per unit
// width, with M(h) = g h^3 / (3 nu):
//
//   q_x = M(h) (sin(slope) - cos(slope) dh/dx)      q_y = -M(h) cos(slope) dh/dy
//
// Conservative finite volumes, explicit in time, first order in space. The
// mobility of a face is taken from the cell the liquid leaves, judged on the
// whole driving term, so a pool whose surface is level is exactly at rest.
// This is a reference for a slow, thin, wetting film; it has no inertia,
// surface tension, contact angle or contact-line model.
import {cosine as cosineOf,sine as sineOf} from './portable-math.js';

export const THIN_FILM_FORMAT='this-3d.thin-film/1';
function need(condition,field){
  if(!condition)throw new RangeError('Invalid thin film '+field);
}
const bounded=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
const MAX_SUBSTEPS=20000;

export function createThinFilm2D(options){
  need(options&&typeof options==='object'&&!Array.isArray(options)&&Object.keys(options).every(k=>
    ['nx','ny','length','width','slope','gravity','viscosity','thickness','inflow','outlet','snapshot'].includes(k)),'options');
  const {nx,ny,length,width,slope,gravity=9.81,viscosity,inflow=0,outlet,snapshot}=options;
  need([nx,ny].every(n=>Number.isInteger(n)&&bounded(n,1,512))&&nx>=4&&nx*ny<=65536,'grid');
  need(bounded(length,1e-3,1e4)&&bounded(width,1e-3,1e4),'size');
  need(bounded(slope,-Math.PI/2,Math.PI/2),'slope');
  need(bounded(gravity,0,100)&&bounded(viscosity,1e-7,10),'units');
  need(bounded(inflow,0,1e3),'inflow');
  const n=nx*ny,dx=length/nx,dy=width/ny,sine=sineOf(slope),cosine=cosineOf(slope);
  // The open part of the downhill edge is a run of whole cells. An opening
  // the grid cannot represent is refused, never rounded to something else.
  let first=0,last=-1;
  if(outlet!==undefined){
    need(outlet&&typeof outlet==='object'&&!Array.isArray(outlet)&&Object.keys(outlet).every(k=>k==='from'||k==='to')&&
      bounded(outlet.from,0,width)&&bounded(outlet.to,0,width)&&outlet.to>outlet.from,'outlet');
    need(sine>0,'outlet on an edge that is not downhill');
    const a=outlet.from/dy,b=outlet.to/dy;
    need(b-a>=1-1e-9,'outlet narrower than one cell');
    need(Math.abs(a-Math.round(a))<=1e-9&&Math.abs(b-Math.round(b))<=1e-9,'outlet edges off the cell boundaries');
    first=Math.round(a);last=Math.round(b)-1;
  }
  need(inflow===0||sine>0,'inflow on an edge that is not uphill');
  const config=JSON.stringify([nx,ny,length,width,slope,gravity,viscosity,inflow,first,last]);
  function copy(input,name){
    need((Array.isArray(input)||input instanceof Float64Array)&&input.length===n,name);
    const out=new Float64Array(n);
    for(let i=0;i<n;i++){
      need(bounded(input[i],0,10),name+'['+i+']');
      out[i]=input[i];
    }
    return out;
  }
  const sum=values=>{
    let total=0;
    for(let i=0;i<values.length;i++)total+=values[i];
    return total;
  };
  let h,tick=0,time=0,entered=0,left=0,exchanged=0,initial;
  if(snapshot!==undefined){
    need(snapshot&&typeof snapshot==='object'&&snapshot.format===THIN_FILM_FORMAT&&snapshot.config===config,'checkpoint');
    need(Number.isInteger(snapshot.tick)&&snapshot.tick>=0&&bounded(snapshot.time,0,Number.MAX_SAFE_INTEGER)&&
      bounded(snapshot.entered,0,1e12)&&bounded(snapshot.left,0,1e12)&&bounded(snapshot.initial,0,1e12),'checkpoint ledger');
    // A checkpoint written before films could exchange with anything has exchanged nothing.
    need(snapshot.exchanged===undefined||bounded(snapshot.exchanged,-1e12,1e12),'checkpoint ledger');
    h=copy(snapshot.thickness,'checkpoint thickness');
    ({tick,time,entered,left,initial}=snapshot);
    exchanged=snapshot.exchanged??0;
  }else{
    const authored=options.thickness;
    h=typeof authored==='number'?copy(new Float64Array(n).fill(authored),'thickness'):copy(authored,'thickness');
    initial=sum(h)*dx*dy;
  }
  const mobility=gravity/(3*viscosity),cube=x=>x*x*x;
  // Volume per second through each face, positive towards +x or +y.
  const fx=new Float64Array((nx+1)*ny),fy=new Float64Array(nx*(ny+1));

  // `exchange` hands the film what another participant gives it, or takes what it takes (a negative volume),
  // cell by cell, before the film moves. A cell cannot give what it does not hold: such a step is refused.
  function advance(seconds,stepOptions){
    need(bounded(seconds,1e-9,3600),'step');
    let H=h.slice(),elapsed=0,substeps=0,inVolume=0,outVolume=0,received=0;
    if(stepOptions!==undefined){
      need(stepOptions&&typeof stepOptions==='object'&&!Array.isArray(stepOptions)&&Object.keys(stepOptions).every(k=>k==='exchange'),'step options');
      const exchange=stepOptions.exchange??[];
      need(Array.isArray(exchange)&&exchange.length<=n,'exchange');
      const seen=new Set();
      for(let k=0;k<exchange.length;k++){
        const row=exchange[k];
        need(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(key=>key==='cell'||key==='volume')&&
          Number.isInteger(row.cell)&&row.cell>=0&&row.cell<n&&!seen.has(row.cell)&&bounded(row.volume,-1e3,1e3),'exchange['+k+']');
        seen.add(row.cell);
        const value=H[row.cell]+row.volume/(dx*dy);
        // Taking all a cell holds may land a rounding below zero; anything more is a cell asked for what it lacks.
        need(value>=-4*Number.EPSILON*H[row.cell]-1e-290&&value<=10,'exchange['+k+']: cell '+row.cell+' cannot give or hold that volume');
        H[row.cell]=value>0?value:0;
        received+=row.volume;
      }
    }
    const next=new Float64Array(n);
    while(elapsed<seconds){
      let top=0;
      for(let i=0;i<n;i++)if(H[i]>top)top=H[i];
      // Explicit bound from the kinematic wave speed g|sin| h^2 / nu and the
      // diffusivity M cos. Under it no cell can give more than 40% of what it holds.
      const wave=3*mobility*Math.abs(sine)*top*top,spread=mobility*cosine*cube(top);
      const rate=wave/dx+2*spread*(1/(dx*dx)+(ny>1?1/(dy*dy):0));
      let dt=seconds-elapsed;
      if(rate>0)dt=Math.min(dt,.4/rate);
      need(++substeps<=MAX_SUBSTEPS,'step: more than '+MAX_SUBSTEPS+' substeps');
      for(let j=0;j<ny;j++){
        const row=j*nx,faces=j*(nx+1);
        fx[faces]=inflow/ny;
        for(let i=1;i<nx;i++){
          const a=H[row+i-1],b=H[row+i],drive=sine-cosine*(b-a)/dx;
          fx[faces+i]=mobility*dy*drive*cube(drive>=0?a:b);
        }
        fx[faces+nx]=j>=first&&j<=last?mobility*dy*sine*cube(H[row+nx-1]):0;
      }
      for(let i=0;i<nx;i++){
        fy[i]=0;fy[ny*nx+i]=0;
        for(let j=1;j<ny;j++){
          const a=H[(j-1)*nx+i],b=H[j*nx+i],drive=-cosine*(b-a)/dy;
          fy[j*nx+i]=mobility*dx*drive*cube(drive>=0?a:b);
        }
      }
      const factor=dt/(dx*dy);
      for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
        const c=j*nx+i,faces=j*(nx+1)+i;
        const value=H[c]+factor*(fx[faces]-fx[faces+1]+fy[c]-fy[c+nx]);
        need(Number.isFinite(value)&&value>-1e-18,'thickness in cell '+c);
        next[c]=value>0?value:0;
        inVolume+=i===0?fx[faces]*dt:0;
        outVolume+=i===nx-1?fx[faces+1]*dt:0;
      }
      H.set(next);
      const reached=dt===seconds-elapsed?seconds:elapsed+dt;
      need(reached>elapsed,'substep clock');
      elapsed=reached;
    }
    // Nothing above touched the published state: a refused step leaves it whole.
    h=H;tick++;time+=seconds;entered+=inVolume;left+=outVolume;exchanged+=received;
    return {tick,time,substeps,inflow:inVolume,outflow:outVolume,exchange:received,...ledger()};
  }
  function ledger(){
    const volume=sum(h)*dx*dy;
    return {volume,entered,left,exchanged,residual:volume-(initial+entered-left+exchanged)};
  }
  // The simulated field itself, sampled at cell centres in the plane's frame:
  // x along the plane, y the thickness, z across. Reading it changes nothing.
  function surface(){
    const positions=new Float64Array(3*n),indices=[];
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const c=j*nx+i;
      positions[3*c]=(i+.5)*dx;positions[3*c+1]=h[c];positions[3*c+2]=(j+.5)*dy;
    }
    for(let j=0;j+1<ny;j++)for(let i=0;i+1<nx;i++){
      const a=j*nx+i,b=a+1,c=a+nx,d=c+1;
      indices.push(a,c,b,b,c,d);
    }
    return {tick,positions,indices};
  }
  return Object.freeze({
    nx,ny,dx,dy,
    get tick(){return tick;},get time(){return time;},
    advance,ledger,surface,
    thickness:()=>h.slice(),
    checkpoint:()=>({format:THIN_FILM_FORMAT,config,tick,time,entered,left,exchanged,initial,thickness:h.slice()}),
  });
}
