import {clothDistance,rigidPanel} from './people-self-contact.js';

// Estimated half thickness in metres for knit, denim, fleece, footwear
// and trouser fabric. This is a geometric contact envelope, not a spring.
const thickness={1:.0005,2:.0008,3:.00115,4:.0007,7:.00075};
const maxMove=.0018,drift=.00012;

function panel(layer){
  const {geometry,self,posedCloth,data,planes,toile,joints}=layer;
  const mesh=self?.surface??rigidPanel(geometry);
  const {x,n,roots,alias}=mesh;
  const start=new Float64Array(3*n),box=new Float64Array(6),marked=new Uint8Array(n);
  const rigid=toile===4,limit=rigid?0:maxMove;
  const anchor=new Float64Array(3*n);
  let indexed=false,moved=false,revision=0;
  function begin(){
    indexed=false;moved=false;marked.fill(0);
    let refresh=!revision;
    box.fill(Infinity,0,3);box.fill(-Infinity,3);
    for(let i=0;i<roots.length;i++){
      const p=3*roots[i];
      for(let j=0;j<3;j++){
        const v=posedCloth[p+j]+data[p+j];
        if(mesh.ready&&x[p+j]!==v)mesh.ready=false;
        start[p+j]=x[p+j]=v;
        box[j]=Math.min(box[j],v);
        box[j+3]=Math.max(box[j+3],v);
      }
      if(!refresh){
        const u=x[p]-anchor[p],v=x[p+1]-anchor[p+1],w=x[p+2]-anchor[p+2];
        refresh=u*u+v*v+w*w>drift*drift;
      }
    }
    if(refresh){anchor.set(x);revision++;}
  }
  function fit(){
    // Exact tree from the final self-contact detection when available.
    if(indexed)return;
    if(!mesh.ready){mesh.refit(x,null);mesh.ready=true;}
    indexed=true;
  }
  function move(p,amount,hit){
    if(rigid||!amount)return false;
    let u=x[p]-start[p]+amount*hit.nx;
    let v=x[p+1]-start[p+1]+amount*hit.ny;
    let w=x[p+2]-start[p+2]+amount*hit.nz;
    // Keep at least the previous skin clearance if already touching.
    // Otherwise an inward motion may use only the remaining slack.
    for(let i=p/3;i>=0;i=alias[i]){
      const k=4*i,a=planes[k],b=planes[k+1],c=planes[k+2];
      const depth=-planes[k+3]-u*a-v*b-w*c;
      if(depth>0){u+=depth*a;v+=depth*b;w+=depth*c;}
    }
    // Conflicting UV copies must never open the seam. The current
    // displacement always remains feasible if the projected one is not.
    if(alias[p/3]>=0)for(let i=p/3;i>=0;i=alias[i]){
      const k=4*i;
      if(planes[k]*u+planes[k+1]*v+planes[k+2]*w < -planes[k+3]-1e-10)return false;
    }
    const d=u*u+v*v+w*w,s=d>limit*limit?limit/Math.sqrt(d):1;
    const px=start[p]+s*u,py=start[p+1]+s*v,pz=start[p+2]+s*w;
    if(px===x[p]&&py===x[p+1]&&pz===x[p+2])return false;
    const dx=px-x[p],dy=py-x[p+1],dz=pz-x[p+2];
    const fraction=joints?joints.slide(p/3,dx,dy,dz):1;
    if(!fraction)return false;
    x[p]+=dx*fraction;x[p+1]+=dy*fraction;x[p+2]+=dz*fraction;
    moved=true;marked[p/3]=1;
    return true;
  }
  function finish(){
    if(!moved)return;
    for(let i=0;i<roots.length;i++){
      const p=3*roots[i];
      const u=x[p]-start[p],v=x[p+1]-start[p+1],w=x[p+2]-start[p+2];
      if(!(u||v||w))continue;
      for(let id=roots[i];id>=0;id=alias[id]){
        const j=3*id;
        data[j]+=u;data[j+1]+=v;data[j+2]+=w;
      }
    }
    self?.recheck(marked);
  }
  return {...mesh,begin,fit,move,finish,rigid,limit,box,
    get revision(){return revision;},radius:thickness[toile]??.0007,material:layer.report.material};
}

function probes(source,target,gap,report,touched,other){
  const {x,roots}=source;
  const {count,faces,skip,first,end,bounds,boxes}=target;
  const hit={};
  let list=new Uint32Array(1024),size=0;
  // With the displacement bounds on both panels, no pair outside this
  // band can enter the contact envelope during any of the sweeps.
  // Each endpoint can move twice the allowed drift around its own
  // saved anchor between the initial scan and subsequent evaluations.
  const reach=gap+source.limit+target.limit+4*drift+1e-7;
  const relax=source.rigid||target.rigid?1:1.45;
  function before(d){
    if(d>=gap)return;
    report.before++;
    report.sumBeforeM+=gap-d;
    report.maxBeforeM=Math.max(report.maxBeforeM,gap-d);
  }
  function collect(){
    size=0;
    target.fit();
    for(let i=0;i<roots.length;i++){
      const p=3*roots[i],u=x[p],v=x[p+1],w=x[p+2];
      const minX=u-reach,maxX=u+reach,minY=v-reach,maxY=v+reach,minZ=w-reach,maxZ=w+reach;
      for(let j=0;j<count;){
        const h=6*j;
        if(maxX<bounds[h]||minX>bounds[h+3]||maxY<bounds[h+1]||minY>bounds[h+4]||maxZ<bounds[h+2]||minZ>bounds[h+5]){
          j=skip[j];continue;
        }
        for(let t=first[j];t<end[j];t++){
          const k=6*t;
          if(maxX<boxes[k]||minX>boxes[k+3]||maxY<boxes[k+1]||minY>boxes[k+4]||maxZ<boxes[k+2]||minZ>boxes[k+5])continue;
          const f=3*t;
          report.tests++;
          const d=clothDistance(source,target,p,3*faces[f],3*faces[f+1],3*faces[f+2],gap,hit);
          if(d>=reach&&d!==Infinity)continue;
          if(size===list.length){
            const more=new Uint32Array(2*size);more.set(list);list=more;
          }
          list[size++]=p;list[size++]=f;
          before(d);
        }
        j++;
      }
    }
  }
  function sweep(measure){
    if(measure==='before')report.tests+=size/2;
    for(let i=0;i<size;i+=2){
      const p=list[i],f=list[i+1],a=3*faces[f],b=3*faces[f+1],c=3*faces[f+2];
      const d=clothDistance(source,target,p,a,b,c,gap,hit);
      if(!(d<gap))continue;
      if(measure==='before'){before(d);continue;}
      if(measure){
        report.after++;
        report.sumAfterM+=gap-d;
        report.maxAfterM=Math.max(report.maxAfterM,gap-d);
        continue;
      }
      const {wa,wb,wc}=hit;
      const inverse=(source.rigid?0:1)+(target.rigid?0:wa*wa+wb*wb+wc*wc);
      if(!inverse)continue;
      // A 25 µm buffer reduces chatter when another face of the same
      // cuff presses against the point in the opposite direction.
      // Over-relax contact between two flexible layers. Their strain,
      // maximum travel and clearance constraints are still applied below.
      const deficit=gap+.000025-d;
      const step=(deficit+Math.min(.00012,(relax-1)*deficit))/inverse;
      if(source.move(p,step,hit))touched[p/3]=1;
      if(target.move(a,-wa*step,hit))other[a/3]=1;
      if(target.move(b,-wb*step,hit))other[b/3]=1;
      if(target.move(c,-wc*step,hit))other[c/3]=1;
    }
  }
  return {collect,sweep};
}

function pair(left,right,a,b){
  const gapM=left.radius+right.radius;
  const report={a,b,materialA:left.material,materialB:right.material,gapM,before:0,after:0,
    maxBeforeM:0,maxAfterM:0,sumBeforeM:0,sumAfterM:0,tests:0,vertices:0};
  const movedA=new Uint8Array(left.n),movedB=new Uint8Array(right.n);
  const forward=probes(left,right,gapM,report,movedA,movedB);
  const backward=probes(right,left,gapM,report,movedB,movedA);
  let overlap=false,leftRevision=0,rightRevision=0;
  function begin(){
    report.before=report.after=report.maxBeforeM=report.maxAfterM=0;
    report.sumBeforeM=report.sumAfterM=report.tests=report.vertices=0;
    overlap=false;
    const range=gapM+left.limit+right.limit;
    for(let k=0;k<3;k++){
      if(left.box[k]>right.box[k+3]+range||right.box[k]>left.box[k+3]+range)return;
    }
    overlap=true;
    movedA.fill(0);movedB.fill(0);
    if(left.revision===leftRevision&&right.revision===rightRevision){
      forward.sweep('before');backward.sweep('before');
    }else{
      forward.collect();backward.collect();
      leftRevision=left.revision;rightRevision=right.revision;
    }
  }
  function sweep(measure){
    if(!overlap)return;
    forward.sweep(measure);backward.sweep(measure);
    if(measure){
      for(let i=0;i<movedA.length;i++)report.vertices+=movedA[i];
      for(let i=0;i<movedB.length;i++)report.vertices+=movedB[i];
    }
  }
  return {report,begin,sweep};
}

// Detect every piece pair before the first correction, then recompute all
// residuals after the last one. A belt or cuff can interact with both sides.
export function layerContacts(layers){
  const panels=layers.length>1?layers.map(panel):[],pairs=[];
  for(let i=0;i<panels.length;i++)for(let j=i+1;j<panels.length;j++)
    pairs.push(pair(panels[i],panels[j],i,j));
  return {reports:pairs.map(p=>p.report),update(){
    for(const p of panels)p.begin();
    let any=false;
    for(const p of pairs){p.begin();any ||= !!p.report.before;}
    if(!any)return;
    for(let k=0;k<6;k++)for(const p of pairs)p.sweep(false);
    for(const p of pairs)p.sweep(true);
    for(const p of panels)p.finish();
  }};
}
