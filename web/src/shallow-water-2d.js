import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';

const FILM_DEPTH=1e-10; // metres; never used as a depth floor
const FORMAT='this-3d.shallow-water-2d/4';
function need(condition,field){
  if(!condition)throw new RangeError('Invalid shallow-water 2D '+field);
}
const bounded=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;

export function createShallowWater2D(options){
  need(options&&typeof options==='object'&&!Array.isArray(options)&&Object.keys(options).every(k=>
    ['nx','nz','dx','dz','gravity','boundary','depth','dischargeX','dischargeZ','bedElevation','allowDry','outlet','snapshot'].includes(k)), 'options');
  const {nx,nz,dx,dz,gravity=9.81,boundary='periodic',allowDry=false,snapshot}=options;
  need([nx,nz].every(n=>Number.isInteger(n)&&bounded(n,3,256))&&nx*nz<=16384,'grid');
  need(bounded(dx,.001,10000)&&bounded(dz,.001,10000)&&bounded(gravity,.001,100),'units');
  need(boundary==='periodic'||boundary==='reflecting','boundary');
  need(typeof allowDry==='boolean','allowDry');
  const n=nx*nz,reflect=boundary==='reflecting';
  const outlet=options.outlet;
  if(outlet!==undefined)need(reflect&&allowDry&&outlet&&typeof outlet==='object'&&!Array.isArray(outlet)&&
    Object.keys(outlet).every(k=>['row','crest','coefficient'].includes(k))&&
    Number.isInteger(outlet.row)&&bounded(outlet.row,0,nz-1)&&
    bounded(outlet.crest,-1e4,1e4)&&bounded(outlet.coefficient,0,1),'outlet');
  const port=outlet===undefined?undefined:{row:outlet.row,crest:outlet.crest,coefficient:outlet.coefficient};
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
  const authoredBed=options.bedElevation===undefined?undefined:copy(options.bedElevation,'bedElevation');
  if(authoredBed)need(authoredBed.every(value=>bounded(value,-1e4,1e4)),'bed elevation bounds');
  const bed=authoredBed?.some(value=>value!==authoredBed[0])?authoredBed:undefined;
  const config=JSON.stringify([nx,nz,dx,dz,gravity,boundary,allowDry,authoredBed&&Array.from(authoredBed),port]);
  if(snapshot!==undefined)need(snapshot?.format===FORMAT&&snapshot.producer===CHECKPOINT_PRODUCER&&
    snapshot.config===config&&bounded(snapshot.time,0,Number.MAX_SAFE_INTEGER),'checkpoint');
  const validate=allowDry
    ? (h,x,z)=>need(bounded(h,0,1e4)&&(h<=FILM_DEPTH ? x===0&&z===0 :
      bounded(Math.hypot(x/h,z/h),0,1000)),'nonnegative depth, dry discharge or speed bounds')
    : (h,x,z)=>need(bounded(h,1e-6,1e4)&&bounded(Math.hypot(x/h,z/h),0,1000),'wet cell or speed bounds');
  let h=copy(options.depth,'depth');
  let qx=options.dischargeX===undefined?new Float64Array(n):copy(options.dischargeX,'dischargeX');
  let qz=options.dischargeZ===undefined?new Float64Array(n):copy(options.dischargeZ,'dischargeZ');
  for(let i=0;i<n;i++)validate(h[i],qx[i],qz[i]);
  let time=0,drained=0;
  if(snapshot!==undefined){
    h=copy(snapshot.depth,'checkpoint depth');
    qx=copy(snapshot.dischargeX,'checkpoint dischargeX');
    qz=copy(snapshot.dischargeZ,'checkpoint dischargeZ');
    for(let i=0;i<n;i++)validate(h[i],qx[i],qz[i]);
    need(Number.isFinite(snapshot.drainedVolume)&&snapshot.drainedVolume>=0&&
      (port!==undefined||snapshot.drainedVolume===0),'checkpoint drained volume');
    time=snapshot.time;drained=snapshot.drainedVolume;
  }
  const state=()=>({time,depth:h.slice(),dischargeX:qx.slice(),dischargeZ:qz.slice()});
  const checkpoint=()=>({format:FORMAT,producer:CHECKPOINT_PRODUCER,config,drainedVolume:drained,...state()});
  function advance(seconds){
    need(bounded(seconds,1e-9,60)&&time+seconds>time&&time+seconds<=Number.MAX_SAFE_INTEGER,'duration');
    let H=h,X=qx,Z=qz,elapsed=0,substeps=0,volume=drained;
    let hn=new Float64Array(n),xn=new Float64Array(n),zn=new Float64Array(n);
    let ho=new Float64Array(n),xo=new Float64Array(n),zo=new Float64Array(n);
    const u=new Float64Array(n),v=new Float64Array(n),p=new Float64Array(n),c=new Float64Array(n);
    const fxh=new Float64Array(n),fxx=new Float64Array(n),fxz=new Float64Array(n);
    const fzh=new Float64Array(n),fzx=new Float64Array(n),fzz=new Float64Array(n);
    // Mass and transverse momentum use shared conservative fluxes. Only normal
    // momentum gets side-specific hydrostatic corrections at an internal face.
    const fxxRight=bed?new Float64Array(n):fxx,fzzRight=bed?new Float64Array(n):fzz;
    function hydrostatic(i,j,normal,tangent,mass,force,transverse,forceRight){
      const rise=bed[j]-bed[i];
      const hl=Math.max(0,H[i]-Math.max(0,rise)),hr=Math.max(0,H[j]-Math.max(0,-rise));
      const ql=hl*normal[i],qr=hr*normal[j],tl=hl*tangent[i],tr=hr*tangent[j];
      const a=Math.max(Math.abs(normal[i])+Math.sqrt(gravity*hl),Math.abs(normal[j])+Math.sqrt(gravity*hr));
      const pl=.5*gravity*hl**2,pr=.5*gravity*hr**2;
      const flux=.5*(ql*normal[i]+pl+qr*normal[j]+pr-a*(qr-ql));
      mass[i]=.5*(ql+qr-a*(hr-hl));
      force[i]=flux-pl+p[i];forceRight[i]=flux-pr+p[j];
      transverse[i]=.5*(tl*normal[i]+tr*normal[j]-a*(tr-tl));
    }
    while(elapsed<seconds){
      need(substeps<256,'CFL substep budget');
      let ax=0,az=0;
      for(let i=0;i<n;i++){
        if(allowDry&&H[i]<=FILM_DEPTH){u[i]=0;v[i]=0;}
        else{u[i]=X[i]/H[i];v[i]=Z[i]/H[i];}
        p[i]=.5*gravity*H[i]**2;c[i]=Math.sqrt(gravity*H[i]);
        ax=Math.max(ax,Math.abs(u[i])+c[i]);az=Math.max(az,Math.abs(v[i])+c[i]);
      }
      // Each outgoing Rusanov face removes at most a * h_donor per unit time
      // and unit transverse area, even after hydrostatic reconstruction.
      // With two faces per axis the summed CFL caps total removal at 0.8*h.
      const remaining=seconds-elapsed, dt=Math.min(remaining,.4/(ax/dx+az/dz));
      for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
        const i=z*nx+x;
        const j=z*nx+(x+1)%nx,k=((z+1)%nz)*nx+x;
        if(reflect&&x===nx-1){
          const head=port?.row===z
            ? Math.max(0,H[i]-Math.max(0,port.crest-(authoredBed?.[i]??0))):0;
          // Free critical crest: h_c = 2/3 of the available, depth-limited head.
          // q <= h*sqrt(g*h), so this outlet fits the existing donor CFL bound.
          const q=port?.row===z?port.coefficient*Math.sqrt(gravity)*(2*head/3)**1.5:0;
          fxh[i]=q;fxz[i]=q===0?0:q*v[i];
          fxx[i]=q===0?X[i]*u[i]+p[i]+(Math.abs(u[i])+c[i])*X[i]:p[i]+q*u[i];
          if(q!==0){
            volume+=dt*dz*q;
            need(Number.isFinite(volume),'outlet volume');
          }
        }else if(bed){
          hydrostatic(i,j,u,v,fxh,fxx,fxz,fxxRight);
        }else{
          const a=Math.max(Math.abs(u[i])+c[i],Math.abs(u[j])+c[j]);
          fxh[i]=.5*(X[i]+X[j]-a*(H[j]-H[i]));
          fxx[i]=.5*(X[i]*u[i]+p[i]+X[j]*u[j]+p[j]-a*(X[j]-X[i]));
          fxz[i]=.5*(Z[i]*u[i]+Z[j]*u[j]-a*(Z[j]-Z[i]));
        }
        if(reflect&&z===nz-1){
          fzh[i]=fzx[i]=0;fzz[i]=Z[i]*v[i]+p[i]+(Math.abs(v[i])+c[i])*Z[i];
        }else if(bed){
          hydrostatic(i,k,v,u,fzh,fzz,fzx,fzzRight);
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
        xn[i]=X[i]-rx*(fxx[i]-(left?X[i]*u[i]+p[i]-(Math.abs(u[i])+c[i])*X[i]:fxxRight[j]))
          -rz*(fzx[i]-(bottom?0:fzx[k]));
        zn[i]=Z[i]-rx*(fxz[i]-(left?0:fxz[j]))
          -rz*(fzz[i]-(bottom?Z[i]*v[i]+p[i]-(Math.abs(v[i])+c[i])*Z[i]:fzzRight[k]));
        // Keep all water depth (including sub-cutoff film) as updated by shared
        // fluxes. This explicit dissipation is restricted to film momentum.
        if(allowDry&&hn[i]<=FILM_DEPTH){xn[i]=0;zn[i]=0;}
        validate(hn[i],xn[i],zn[i]);
      }
      H=hn;X=xn;Z=zn;
      [hn,ho]=[ho,hn];[xn,xo]=[xo,xn];[zn,zo]=[zo,zn];
      const next=dt===remaining?seconds:elapsed+dt;
      need(next>elapsed,'substep clock');
      elapsed=next;substeps++;
    }
    h=H;qx=X;qz=Z;time+=seconds;drained=volume;
    return {time,substeps};
  }
  return Object.freeze({state,checkpoint,advance,drainedVolume:()=>drained,bedElevation:()=>authoredBed?.slice()??new Float64Array(n)});
}
