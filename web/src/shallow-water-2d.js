import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';

const FORMAT='this-3d.shallow-water-2d/1';
function need(condition,field){
  if(!condition)throw new RangeError('Invalid shallow-water 2D '+field);
}
const bounded=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;

export function createShallowWater2D(options){
  need(options&&typeof options==='object'&&!Array.isArray(options)&&Object.keys(options).every(k=>
    ['nx','nz','dx','dz','gravity','boundary','depth','dischargeX','dischargeZ','snapshot'].includes(k)), 'options');
  const {nx,nz,dx,dz,gravity=9.81,boundary='periodic',snapshot}=options;
  need([nx,nz].every(n=>Number.isInteger(n)&&bounded(n,3,256))&&nx*nz<=16384,'grid');
  need(bounded(dx,.001,10000)&&bounded(dz,.001,10000)&&bounded(gravity,.001,100),'units');
  need(boundary==='periodic'||boundary==='reflecting','boundary');
  const n=nx*nz,reflect=boundary==='reflecting';
  const config=JSON.stringify([nx,nz,dx,dz,gravity,boundary]);
  if(snapshot!==undefined)need(snapshot?.format===FORMAT&&snapshot.producer===CHECKPOINT_PRODUCER&&
    snapshot.config===config&&bounded(snapshot.time,0,Number.MAX_SAFE_INTEGER),'checkpoint');
  function copy(input,name){
    need((Array.isArray(input)||input instanceof Float64Array)&&input.length===n,name);
    const out=new Float64Array(n);
    for(let i=0;i<n;i++){
      const value=input[i];
      need(Number.isFinite(value),name+'['+i+']');
      out[i]=value;
    }
    return out;
  }
  function validate(h,x,z){
    need(bounded(h,1e-6,1e4)&&bounded(Math.hypot(x/h,z/h),0,1000),'wet cell or speed bounds');
  }
  let h=copy(options.depth,'depth');
  let qx=options.dischargeX===undefined?new Float64Array(n):copy(options.dischargeX,'dischargeX');
  let qz=options.dischargeZ===undefined?new Float64Array(n):copy(options.dischargeZ,'dischargeZ');
  for(let i=0;i<n;i++)validate(h[i],qx[i],qz[i]);
  let time=0;
  if(snapshot!==undefined){
    h=copy(snapshot.depth,'checkpoint depth');
    qx=copy(snapshot.dischargeX,'checkpoint dischargeX');
    qz=copy(snapshot.dischargeZ,'checkpoint dischargeZ');
    for(let i=0;i<n;i++)validate(h[i],qx[i],qz[i]);
    time=snapshot.time;
  }
  const state=()=>({time,depth:h.slice(),dischargeX:qx.slice(),dischargeZ:qz.slice()});
  const checkpoint=()=>({format:FORMAT,producer:CHECKPOINT_PRODUCER,config,...state()});
  function advance(seconds){
    need(bounded(seconds,1e-9,60)&&time+seconds>time&&time+seconds<=Number.MAX_SAFE_INTEGER,'duration');
    let H=h,X=qx,Z=qz,elapsed=0,substeps=0;
    let hn=new Float64Array(n),xn=new Float64Array(n),zn=new Float64Array(n);
    let ho=new Float64Array(n),xo=new Float64Array(n),zo=new Float64Array(n);
    const u=new Float64Array(n),v=new Float64Array(n),p=new Float64Array(n),c=new Float64Array(n);
    const fxh=new Float64Array(n),fxx=new Float64Array(n),fxz=new Float64Array(n);
    const fzh=new Float64Array(n),fzx=new Float64Array(n),fzz=new Float64Array(n);
    while(elapsed<seconds){
      need(substeps<256,'CFL substep budget');
      let ax=0,az=0;
      for(let i=0;i<n;i++){
        u[i]=X[i]/H[i];v[i]=Z[i]/H[i];p[i]=.5*gravity*H[i]**2;c[i]=Math.sqrt(gravity*H[i]);
        ax=Math.max(ax,Math.abs(u[i])+c[i]);az=Math.max(az,Math.abs(v[i])+c[i]);
      }
      const remaining=seconds-elapsed, dt=Math.min(remaining,.4/(ax/dx+az/dz));
      for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
        const i=z*nx+x;
        const j=z*nx+(x+1)%nx,k=((z+1)%nz)*nx+x;
        if(reflect&&x===nx-1){
          fxh[i]=fxz[i]=0;fxx[i]=X[i]*u[i]+p[i]+(Math.abs(u[i])+c[i])*X[i];
        }else{
          const a=Math.max(Math.abs(u[i])+c[i],Math.abs(u[j])+c[j]);
          fxh[i]=.5*(X[i]+X[j]-a*(H[j]-H[i]));
          fxx[i]=.5*(X[i]*u[i]+p[i]+X[j]*u[j]+p[j]-a*(X[j]-X[i]));
          fxz[i]=.5*(Z[i]*u[i]+Z[j]*u[j]-a*(Z[j]-Z[i]));
        }
        if(reflect&&z===nz-1){
          fzh[i]=fzx[i]=0;fzz[i]=Z[i]*v[i]+p[i]+(Math.abs(v[i])+c[i])*Z[i];
        }else{
          const a=Math.max(Math.abs(v[i])+c[i],Math.abs(v[k])+c[k]);
          fzh[i]=.5*(Z[i]+Z[k]-a*(H[k]-H[i]));
          fzx[i]=.5*(X[i]*v[i]+X[k]*v[k]-a*(X[k]-X[i]));
          fzz[i]=.5*(Z[i]*v[i]+p[i]+Z[k]*v[k]+p[k]-a*(Z[k]-Z[i]));
        }
      }
      const rx=dt/dx,rz=dt/dz;
      for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
        const i=z*nx+x,j=z*nx+(x+nx-1)%nx,k=((z+nz-1)%nz)*nx+x;
        const left=reflect&&x===0,bottom=reflect&&z===0;
        hn[i]=H[i]-rx*(fxh[i]-(left?0:fxh[j]))-rz*(fzh[i]-(bottom?0:fzh[k]));
        xn[i]=X[i]-rx*(fxx[i]-(left?X[i]*u[i]+p[i]-(Math.abs(u[i])+c[i])*X[i]:fxx[j]))
          -rz*(fzx[i]-(bottom?0:fzx[k]));
        zn[i]=Z[i]-rx*(fxz[i]-(left?0:fxz[j]))
          -rz*(fzz[i]-(bottom?Z[i]*v[i]+p[i]-(Math.abs(v[i])+c[i])*Z[i]:fzz[k]));
        validate(hn[i],xn[i],zn[i]);
      }
      H=hn;X=xn;Z=zn;
      [hn,ho]=[ho,hn];[xn,xo]=[xo,xn];[zn,zo]=[zo,zn];
      const next=dt===remaining?seconds:elapsed+dt;
      need(next>elapsed,'substep clock');
      elapsed=next;substeps++;
    }
    h=H;qx=X;qz=Z;time+=seconds;
    return {time,substeps};
  }
  return Object.freeze({state,checkpoint,advance});
}
