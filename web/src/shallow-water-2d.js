import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {FILM_DEPTH,createWaterScheme,exchangeWater,readRub} from './water-scheme.js';

const FORMAT='this-3d.shallow-water-2d/5';
function need(condition,field){
  if(!condition)throw new RangeError('Invalid shallow-water 2D '+field);
}
const bounded=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;

export function createShallowWater2D(options){
  need(options&&typeof options==='object'&&!Array.isArray(options)&&Object.keys(options).every(k=>
    ['nx','nz','dx','dz','gravity','boundary','depth','dischargeX','dischargeZ','bedElevation','allowDry','outlet','outlets','order','friction','pull','snapshot','checkpointMigration'].includes(k)), 'options');
  const {nx,nz,dx,dz,gravity=9.81,boundary='periodic',allowDry=false,order=1,friction,pull=[0,0],snapshot,checkpointMigration}=options;
  need([nx,nz].every(n=>Number.isInteger(n)&&bounded(n,3,256))&&nx*nz<=16384,'grid');
  need(bounded(dx,.001,10000)&&bounded(dz,.001,10000)&&bounded(gravity,.001,100),'units');
  need(boundary==='periodic'||boundary==='reflecting','boundary');
  need(typeof allowDry==='boolean','allowDry');
  need(order===1||order===2,'order');
  need(friction===undefined||order===2,'friction without the second-order scheme');
  need(Array.isArray(pull)&&pull.length===2&&pull.every(value=>bounded(value,-100,100))&&(order===2||pull.every(value=>value===0)),'pull');
  const n=nx*nz,reflect=boundary==='reflecting';
  const sides=['-x','+x','-z','+z'];
  const {outlet,outlets}=options;
  need(outlet===undefined||outlets===undefined,'ambiguous outlet configuration');
  if(outlet!==undefined)need(outlet&&typeof outlet==='object'&&!Array.isArray(outlet)&&
    Object.keys(outlet).every(k=>['row','crest','coefficient'].includes(k)),'outlet');
  if(outlets!==undefined)need(Array.isArray(outlets)&&outlets.length>=1&&outlets.length<=64,'outlet count');
  const authored=outlet===undefined?(outlets??[]):[{side:'+x',index:outlet.row,crest:outlet.crest,coefficient:outlet.coefficient}];
  const ports=[];
  for(const entry of authored){
    need(reflect&&allowDry&&entry&&typeof entry==='object'&&!Array.isArray(entry)&&
      Object.keys(entry).every(k=>['side','index','crest','coefficient'].includes(k))&&sides.includes(entry.side)&&
      Number.isInteger(entry.index)&&bounded(entry.index,0,(entry.side[1]==='x'?nz:nx)-1)&&
      bounded(entry.crest,-1e4,1e4)&&bounded(entry.coefficient,0,1),'outlet face');
    ports.push({side:entry.side,index:entry.index,crest:entry.crest,coefficient:entry.coefficient});
  }
  ports.sort((a,b)=>sides.indexOf(a.side)-sides.indexOf(b.side)||a.index-b.index);
  const bySide=Object.fromEntries(sides.map(side=>[side,new Map()]));
  for(let i=0;i<ports.length;i++){
    const port=ports[i],table=bySide[port.side];
    need(!table.has(port.index),'duplicate outlet face');
    table.set(port.index,i);
  }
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
  const rub=readRub(friction,n,need);
  const config=JSON.stringify([nx,nz,dx,dz,gravity,boundary,allowDry,authoredBed&&Array.from(authoredBed),ports,
    ...(order===2?[{order,pull:[...pull],rub:rub?[rub.kind,typeof rub.of==='number'?rub.of:Array.from(rub.of)]:null}]:[])]);
  if(snapshot!==undefined){
    admitNumericCheckpoint(snapshot,FORMAT,checkpointMigration);
    need(snapshot.config===config&&bounded(snapshot.time,0,Number.MAX_SAFE_INTEGER),'checkpoint');
  }
  const validate=allowDry
    ? (h,x,z)=>need(bounded(h,0,1e4)&&(h<=FILM_DEPTH ? x===0&&z===0 :
      bounded(Math.hypot(x/h,z/h),0,1000)),'nonnegative depth, dry discharge or speed bounds')
    : (h,x,z)=>need(bounded(h,1e-6,1e4)&&bounded(Math.hypot(x/h,z/h),0,1000),'wet cell or speed bounds');
  let h=copy(options.depth,'depth');
  let qx=options.dischargeX===undefined?new Float64Array(n):copy(options.dischargeX,'dischargeX');
  let qz=options.dischargeZ===undefined?new Float64Array(n):copy(options.dischargeZ,'dischargeZ');
  for(let i=0;i<n;i++)validate(h[i],qx[i],qz[i]);
  let time=0,drained=new Float64Array(ports.length);
  const total=values=>values.reduce((sum,value)=>sum+value,0);
  if(snapshot!==undefined){
    h=copy(snapshot.depth,'checkpoint depth');
    qx=copy(snapshot.dischargeX,'checkpoint dischargeX');
    qz=copy(snapshot.dischargeZ,'checkpoint dischargeZ');
    for(let i=0;i<n;i++)validate(h[i],qx[i],qz[i]);
    const ledger=snapshot.outletVolumes;
    need(Array.isArray(ledger)&&ledger.length===ports.length,'checkpoint outlet ledger');
    for(let i=0;i<ports.length;i++){
      need(Number.isFinite(ledger[i])&&ledger[i]>=0&&
        (ports[i].coefficient!==0||ledger[i]===0),'checkpoint outlet volume');
      drained[i]=ledger[i];
    }
    need(Number.isFinite(snapshot.drainedVolume)&&snapshot.drainedVolume===total(drained),'checkpoint drained volume');
    time=snapshot.time;
  }
  const state=()=>({time,depth:h.slice(),dischargeX:qx.slice(),dischargeZ:qz.slice()});
  const checkpoint=()=>({format:FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(FORMAT),config,drainedVolume:total(drained),outletVolumes:Array.from(drained),...state()});
  let given={walls:[0,0],bed:[0,0],film:[0,0],friction:[0,0],pull:[0,0],exchange:[0,0]};
  // The bed at the face of an outlet is that of its cell.
  const cellOf=({side,index})=>side==='-x'?index*nx:side==='+x'?index*nx+nx-1:side==='-z'?index:(nz-1)*nx+index;
  const scheme=order===2?createWaterScheme({nx,nz,dx,dz,gravity,reflect,bed,ports:ports.map(port=>({...port,bed:authoredBed?.[cellOf(port)]??0})),sides:bySide,rub,pull:[...pull],validate,need}):undefined;
  function advance(seconds,options){
    need(bounded(seconds,1e-9,60)&&time+seconds>time&&time+seconds<=Number.MAX_SAFE_INTEGER,'duration');
    need(options===undefined||(options&&typeof options==='object'&&!Array.isArray(options)&&Object.keys(options).every(k=>k==='exchange')),'advance options');
    let from={h,x:qx,z:qz}, brought=[0,0];
    if(options?.exchange!==undefined){
      from={h:h.slice(),x:qx.slice(),z:qz.slice()};
      brought=exchangeWater(options.exchange,from,dx*dz,1e4,need);
      for(let i=0;i<n;i++)validate(from.h[i],from.x[i],from.z[i]);
    }
    if(scheme){
      const next=scheme.advance(from,seconds), volumes=drained.map((value,i)=>value+next.spilt[i]);
      need(Number.isFinite(total(volumes)),'total outlet volume');
      h=next.h;qx=next.x;qz=next.z;time+=seconds;drained=volumes;
      given={walls:next.walls,bed:next.bed,film:next.film,friction:next.drag,pull:next.pull,exchange:brought};
      return {time,substeps:next.substeps};
    }
    let H=from.h,X=from.x,Z=from.z,elapsed=0,substeps=0;
    // What walls, outlets included, a bed that is not level and films brought to rest give the water in momentum, over density.
    const walls=[0,0],ground=[0,0],film=[0,0];
    const volume=drained.slice();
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
    let wallMass=0,wallNormal=0,wallTangent=0;
    function wallFace(face,i,sign,normal,tangent,velocity,width,dt){
      const port=ports[face];
      const head=port?Math.max(0,H[i]-Math.max(0,port.crest-(authoredBed?.[i]??0))):0;
      // Critical crest flow is bounded by the donor's h*sqrt(g*h).
      // Use the same rounded operations as the second-order and native solvers.
      const critical=2*head/3;
      const q=port?port.coefficient*Math.sqrt(gravity)*critical*Math.sqrt(critical):0;
      if(q===0){
        wallMass=wallTangent=0;
        wallNormal=normal*velocity+p[i]+sign*(Math.abs(velocity)+c[i])*normal;
        return;
      }
      volume[face]+=dt*width*q;
      need(Number.isFinite(volume[face]),'outlet volume');
      const signed=sign*q;
      wallMass=signed;wallNormal=p[i]+signed*velocity;wallTangent=signed*tangent;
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
          wallFace(bySide['+x'].get(z),i,1,X[i],v[i],u[i],dz,dt);
          fxh[i]=wallMass;fxx[i]=wallNormal;fxz[i]=wallTangent;
        }else if(bed){
          hydrostatic(i,j,u,v,fxh,fxx,fxz,fxxRight);
        }else{
          const a=Math.max(Math.abs(u[i])+c[i],Math.abs(u[j])+c[j]);
          fxh[i]=.5*(X[i]+X[j]-a*(H[j]-H[i]));
          fxx[i]=.5*(X[i]*u[i]+p[i]+X[j]*u[j]+p[j]-a*(X[j]-X[i]));
          fxz[i]=.5*(Z[i]*u[i]+Z[j]*u[j]-a*(Z[j]-Z[i]));
        }
        if(reflect&&z===nz-1){
          wallFace(bySide['+z'].get(x),i,1,Z[i],u[i],v[i],dx,dt);
          fzh[i]=wallMass;fzz[i]=wallNormal;fzx[i]=wallTangent;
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
      let wallX=0,wallZ=0,bedX=0,bedZ=0,restX=0,restZ=0;
      if(bed)for(let i=0;i<n;i++){
        if(!(reflect&&i%nx===nx-1))bedX+=fxxRight[i]-fxx[i];
        if(!(reflect&&i>=n-nx))bedZ+=fzzRight[i]-fzz[i];
      }
      if(reflect){
        for(let z=0;z<nz;z++){const i=z*nx+nx-1;wallX-=dz*fxx[i];wallZ-=dz*fxz[i];}
        for(let x=0;x<nx;x++){const i=n-nx+x;wallZ-=dx*fzz[i];wallX-=dx*fzx[i];}
      }
      for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
        const i=z*nx+x,j=z*nx+(x+nx-1)%nx,k=((z+nz-1)%nz)*nx+x;
        let leftH=fxh[j],leftX=fxxRight[j],leftZ=fxz[j];
        let bottomH=fzh[k],bottomZ=fzzRight[k],bottomX=fzx[k];
        if(reflect&&x===0){
          wallFace(bySide['-x'].get(z),i,-1,X[i],v[i],u[i],dz,dt);
          leftH=wallMass;leftX=wallNormal;leftZ=wallTangent;wallX+=dz*leftX;wallZ+=dz*leftZ;
        }
        if(reflect&&z===0){
          wallFace(bySide['-z'].get(x),i,-1,Z[i],u[i],v[i],dx,dt);
          bottomH=wallMass;bottomZ=wallNormal;bottomX=wallTangent;wallZ+=dx*bottomZ;wallX+=dx*bottomX;
        }
        hn[i]=H[i]-rx*(fxh[i]-leftH)-rz*(fzh[i]-bottomH);
        xn[i]=X[i]-rx*(fxx[i]-leftX)-rz*(fzx[i]-bottomX);
        zn[i]=Z[i]-rx*(fxz[i]-leftZ)-rz*(fzz[i]-bottomZ);
        // Keep all water depth (including sub-cutoff film) as updated by shared
        // fluxes. This explicit dissipation is restricted to film momentum.
        if(allowDry&&hn[i]<=FILM_DEPTH){restX-=xn[i];restZ-=zn[i];xn[i]=0;zn[i]=0;}
        validate(hn[i],xn[i],zn[i]);
      }
      walls[0]+=dt*wallX;walls[1]+=dt*wallZ;ground[0]+=dt*dz*bedX;ground[1]+=dt*dx*bedZ;film[0]+=dx*dz*restX;film[1]+=dx*dz*restZ;
      H=hn;X=xn;Z=zn;
      [hn,ho]=[ho,hn];[xn,xo]=[xo,xn];[zn,zo]=[zo,zn];
      const next=dt===remaining?seconds:elapsed+dt;
      need(next>elapsed,'substep clock');
      elapsed=next;substeps++;
    }
    need(Number.isFinite(total(volume)),'total outlet volume');
    h=H;qx=X;qz=Z;time+=seconds;drained=volume;
    given={walls,bed:ground,film,friction:[0,0],pull:[0,0],exchange:brought};
    return {time,substeps};
  }
  // Of the last advance: the momentum along x and z that walls, bed and films gave the water, over its density, in m⁴/s.
  return Object.freeze({state,checkpoint,advance,momentumGiven:()=>structuredClone(given),drainedVolume:()=>total(drained),outletLedger:()=>ports.map(({side,index},i)=>({side,index,volume:drained[i]})),bedElevation:()=>authoredBed?.slice()??new Float64Array(n)});
}
