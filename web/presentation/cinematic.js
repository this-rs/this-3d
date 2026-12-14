const MAX_TICK=1_000_000;
const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const tick=v=>Number.isSafeInteger(v)&&finite(v,0,MAX_TICK);
const object=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
function need(ok,where){if(!ok)throw new RangeError('Cinematic: '+where);}
function v3(v,where){
  need(Array.isArray(v)&&v.length===3&&[0,1,2].every(i=>finite(v[i],-10000,10000)),where);
  return [...v];
}
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
const norm=v=>Math.sqrt(v.reduce((sum,x)=>sum+x*x,0));
const normal=v=>{const n=norm(v);return v.map(x=>x/n);};
function lookRotation(position,target,up,where){
  const back=position.map((p,i)=>p-target[i]);
  need(norm(back)>1e-8&&norm(up)>1e-8,where);
  const z=normal(back),side=cross(normal(up),z);
  need(norm(side)>1e-8,where);
  const x=normal(side),y=cross(z,x);
  // Rotation matrix columns: camera local +X, +Y, and +Z (back).
  const [a,d,g]=x,[b,e,h]=y,[c,f,i]=z, tr=a+e+i;
  if(tr>0){const s=2*Math.sqrt(1+tr);return normal([(h-f)/s,(c-g)/s,(d-b)/s,s/4]);}
  if(a>=e&&a>=i){const s=2*Math.sqrt(1+a-e-i);return normal([s/4,(b+d)/s,(c+g)/s,(h-f)/s]);}
  if(e>=i){const s=2*Math.sqrt(1+e-a-i);return normal([(b+d)/s,s/4,(f+h)/s,(c-g)/s]);}
  const s=2*Math.sqrt(1+i-a-e);return normal([(c+g)/s,(f+h)/s,s/4,(d-b)/s]);
}
function slerp(a,b,t){
  let dot=a.reduce((n,x,i)=>n+x*b[i],0);
  // At a half-turn both arcs have equal length. Choose the axis sign
  // in the starting camera frame rather than the rounding sign of dot.
  let flip=dot<0;
  if(Math.abs(dot)<=1e-12){
    const c=cross(a,b);
    flip=a.slice(0,3).map((x,i)=>a[3]*b[i]-b[3]*x-c[i]).find(x=>Math.abs(x)>1e-8)<0;
  }
  if(flip){dot=-dot;b=b.map(x=>-x);}
  if(dot>.9995)return normal(a.map((x,i)=>x+(b[i]-x)*t));
  const angle=Math.acos(dot),d=Math.sin(angle);
  const l=Math.sin((1-t)*angle)/d,r=Math.sin(t*angle)/d;
  return normal(a.map((x,i)=>x*l+b[i]*r));
}
function floorIndex(list,t,at){
  let lo=0,hi=list.length;
  while(lo+1<hi){
    const mid=(lo+hi)>>1;
    if(at(list[mid])<=t)lo=mid;else hi=mid;
  }
  return lo;
}

/** Compiles a bounded JSON camera sequence. Sampling never changes world state. */
export function createCinematic(source){
  need(object(source,['version','duration','shots'])&&source.version===1&&tick(source.duration)&&
    source.duration>0&&Array.isArray(source.shots)&&source.shots.length>0&&source.shots.length<=128,'document');
  const duration=source.duration,ids=new Set(),shots=[];
  let start=0,keyCount=0;
  for(const s of source.shots){
    need(object(s,['id','end','fadeIn','fadeOut','keys'])&&typeof s.id==='string'&&
      /^[a-zA-Z0-9_-]{1,48}$/.test(s.id)&&!ids.has(s.id)&&tick(s.end)&&s.end>start&&
      s.end<=duration&&Array.isArray(s.keys)&&s.keys.length>0&&s.keys.length<=128,'shot or cut');
    ids.add(s.id);
    const length=s.end-start,fadeIn=s.fadeIn===undefined?0:s.fadeIn,fadeOut=s.fadeOut===undefined?0:s.fadeOut;
    need(tick(fadeIn)&&tick(fadeOut)&&fadeIn+fadeOut<=length,'fade length');
    keyCount+=s.keys.length;
    need(keyCount<=2048,'key budget');
    const keys=[];
    let prev=-1;
    for(const k of s.keys){
      need(object(k,['at','position','target','up','fov','ease'])&&tick(k.at)&&k.at>prev&&k.at<=length&&
        (prev!==-1||k.at===0)&&finite(k.fov,5,170)&&
        (k.ease===undefined||k.ease==='linear'||k.ease==='smooth'),'key or lens');
      const p=v3(k.position,'position');
      const q=lookRotation(p,v3(k.target,'target'),k.up===undefined?[0,1,0]:v3(k.up,'up'),'degenerate camera');
      keys.push({at:k.at,p,q,fov:k.fov,ease:k.ease});
      prev=k.at;
    }
    shots.push({id:s.id,start,fadeIn,fadeOut,length,keys});
    start=s.end;
  }
  need(start===duration,'shots must cover duration');
  return Object.freeze({duration,sample(t){
    need(finite(t,0,duration),'sample tick outside duration');
    const shot=shots[floorIndex(shots,t,s=>s.start)], local=t-shot.start;
    const i=floorIndex(shot.keys,local,k=>k.at), a=shot.keys[i], b=shot.keys[i+1];
    let u=b?(local-a.at)/(b.at-a.at):0;
    if(a.ease==='smooth')u=u*u*(3-2*u);
    const fade=Math.max(0,shot.fadeIn?1-local/shot.fadeIn:0,
      shot.fadeOut?1-(shot.length-local)/shot.fadeOut:0);
    return {shot:shot.id,position:b?a.p.map((p,j)=>p+(b.p[j]-p)*u):[...a.p],
      rotation:b?slerp(a.q,b.q,u):[...a.q],fov:b?a.fov+(b.fov-a.fov)*u:a.fov,blackout:fade};
  }});
}
