// Vertex / triangle separation within a single cloth mesh, in actor metres.
// The GPU mesh splits material points at UV islands. Weld those points for
// topology and share the correction, without changing the rendering index.
const gap=.0014,limit=.0018;

// Order material-space triangle centroids by Morton code once. A stackless
// binary hierarchy refits in linear time after skinning, even for long
// triangles whose bounding boxes span many grid cells.
function hierarchy(faces,rest,roots){
  const n=faces.length/3,order=new Uint32Array(n),codes=new Uint32Array(n);
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  for(const id of roots)for(let k=0;k<3;k++){
    const v=rest[3*id+k];
    low[k]=Math.min(low[k],v);high[k]=Math.max(high[k],v);
  }
  const scale=341/Math.max(1e-8,high[0]-low[0],high[1]-low[1],high[2]-low[2]);
  function spread(u){
    u=(u|u<<16)&0x030000ff;
    u=(u|u<<8)&0x0300f00f;
    u=(u|u<<4)&0x030c30c3;
    return (u|u<<2)&0x09249249;
  }
  for(let i=0;i<n;i++){
    order[i]=i;
    const a=3*faces[3*i],b=3*faces[3*i+1],c=3*faces[3*i+2];
    for(let k=0;k<3;k++)codes[i]|=spread((rest[a+k]+rest[b+k]+rest[c+k]-3*low[k])*scale)<<k;
  }
  order.sort((i,j)=>codes[i]-codes[j]);
  const tri=new Uint32Array(faces.length);
  for(let i=0;i<n;i++){
    const f=3*order[i];tri[3*i]=faces[f];tri[3*i+1]=faces[f+1];tri[3*i+2]=faces[f+2];
  }
  let count=0;
  const skip=new Uint32Array(n*2),start=new Uint32Array(n*2),end=new Uint32Array(n*2);
  function node(a,b){
    const i=count++;
    if(b-a<=5){start[i]=a;end[i]=b;}
    else{
      const bit=1<<(31-Math.clz32(codes[order[a]]^codes[order[b-1]]));
      let l=a,r=b;
      while(l+1<r){
        const m=(l+r)>>>1;
        if(codes[order[m]]&bit)r=m;else l=m;
      }
      const m=r<b?r:(a+b)>>>1;
      node(a,m);node(m,b);
    }
    skip[i]=count;
  }
  if(n)node(0,n);
  const bounds=new Float64Array(6*count),boxes=new Float64Array(6*n);
  const updated=new Uint8Array(count);
  function refit(x,changed,force=false){
    for(let i=count-1;i>=0;i--){
      const j=6*i;
      if(changed){
        // Rechecking a modified vertex still needs the old bounds of all
        // untouched branches. Refit only leaves touched by the solve and
        // their ancestors, retaining the others.
        let dirty=0;
        if(!end[i])dirty=updated[i+1]|updated[skip[i+1]];
        else for(let f=3*start[i];f<3*end[i];f++)dirty|=changed[tri[f]];
        updated[i]=dirty;
        if(!dirty&&!force)continue;
      }
      if(!end[i]){
        const a=j+6,b=6*skip[i+1];
        for(let k=0;k<3;k++){
          bounds[j+k]=Math.min(bounds[a+k],bounds[b+k]);
          bounds[j+3+k]=Math.max(bounds[a+3+k],bounds[b+3+k]);
        }
        continue;
      }
      for(let k=0;k<3;k++){
        let lo=Infinity,hi=-Infinity;
        for(let f=start[i];f<end[i];f++){
          const a=x[3*tri[3*f]+k],b=x[3*tri[3*f+1]+k],c=x[3*tri[3*f+2]+k];
          const min=Math.min(a,b,c),max=Math.max(a,b,c);
          boxes[6*f+k]=min;boxes[6*f+3+k]=max;
          lo=Math.min(lo,min);hi=Math.max(hi,max);
        }
        bounds[j+k]=lo;bounds[j+3+k]=hi;
      }
    }
  }
  return {faces:tri,refit,skip,first:start,end,bounds,boxes,count,updated};
}

function topology(geometry){
  const position=geometry.attributes.position,n=position.count;
  const {skinIndex,skinWeight}=geometry.attributes;
  const byKey=new Map(),root=new Uint32Array(n),alias=new Int32Array(n).fill(-1);
  const rest=new Float64Array(3*n),neighbours=Array.from({length:n},()=>new Set());
  for(let i=0;i<n;i++){
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    let key=Math.round(x*1e6)+','+Math.round(y*1e6)+','+Math.round(z*1e6);
    // Opposed panels may share their exact rest position while following
    // different bones. A contact impulse on the torso must not move the
    // sleeve at the other end of the opening, bypassing its strain limits.
    if(skinWeight&&skinIndex)for(let k=0;k<4;k++){
      const w=skinWeight.getComponent(i,k);
      if(w)key+=','+k+':'+skinIndex.getComponent(i,k)+'/'+w;
    }
    const same=byKey.get(key);
    if(same===undefined){
      root[i]=i;byKey.set(key,i);
      rest[3*i]=x;rest[3*i+1]=y;rest[3*i+2]=z;
    }else{
      root[i]=same;alias[i]=alias[same];alias[same]=i;
    }
  }
  const input=geometry.index?.array;
  const indices=new Uint32Array(input?.length??n);
  let count=0,length=0;
  for(let j=0;j+2<indices.length;j+=3){
    const a=root[input?input[j]:j],b=root[input?input[j+1]:j+1],c=root[input?input[j+2]:j+2];
    if(a===b||a===c||b===c)continue;
    neighbours[a].add(b).add(c);neighbours[b].add(a).add(c);neighbours[c].add(a).add(b);
    const i=3*a,k=3*b;
    length+=Math.hypot(rest[i]-rest[k],rest[i+1]-rest[k+1],rest[i+2]-rest[k+2]);
    indices[count++]=a;indices[count++]=b;indices[count++]=c;
  }
  const offset=new Uint32Array(n+1);
  for(let i=0;i<n;i++)offset[i+1]=offset[i]+neighbours[i].size;
  const ring=new Uint32Array(offset[n]);
  for(let i=0;i<n;i++){
    let j=offset[i];
    for(const k of neighbours[i])ring[j++]=k;
  }
  const roots=Uint32Array.from(byKey.values());
  // Fine meshes need a narrower cache to avoid storing the whole panel.
  const tolerance=3*length/Math.max(1,count)>.013?.0022:.00075;
  return {n,alias,rest,ring,offset,roots,tolerance,...hierarchy(indices.subarray(0,count),rest,roots)};
}

// Shared by self contact and two distinct panels. Point and face may
// live in separate buffers, but must be in the same actor-space frame.
export function clothDistance(source,target,p,a,b,c,gap,out){
  const x=target.x,rest=target.rest;
  let nx,ny,nz,wa,wb,wc;
  // Voronoi regions of vertices, edges and interior. A collapsed
  // triangle has no reliable separation normal.
  const ux=x[b]-x[a],uy=x[b+1]-x[a+1],uz=x[b+2]-x[a+2];
  const vx=x[c]-x[a],vy=x[c+1]-x[a+1],vz=x[c+2]-x[a+2];
  const rx=source.x[p]-x[a],ry=source.x[p+1]-x[a+1],rz=source.x[p+2]-x[a+2];
  const ax=uy*vz-uz*vy,ay=uz*vx-ux*vz,az=ux*vy-uy*vx;
  const norm=ax*ax+ay*ay+az*az;
  if(norm<1e-22)return Infinity;
  const d1=ux*rx+uy*ry+uz*rz,d2=vx*rx+vy*ry+vz*rz;
  const q=ux*vx+uy*vy+uz*vz;
  const d3=d1-ux*ux-uy*uy-uz*uz,d4=d2-q,d5=d1-q,d6=d2-vx*vx-vy*vy-vz*vz;
  if(d1<=0&&d2<=0){wb=0;wc=0;}
  else if(d3>=0&&d4<=d3){wb=1;wc=0;}
  else if(d6>=0&&d5<=d6){wb=0;wc=1;}
  else{
    const k=d1*d4-d3*d2,j=d5*d2-d1*d6,i=d3*d6-d5*d4;
    if(k<=0&&d1>=0&&d3<=0){wb=d1/(d1-d3);wc=0;}
    else if(j<=0&&d2>=0&&d6<=0){wb=0;wc=d2/(d2-d6);}
    else if(i<=0&&d4>=d3&&d5>=d6){wc=(d4-d3)/(d4-d3+d5-d6);wb=1-wc;}
    else{wb=j/norm;wc=k/norm;}
  }
  wa=1-wb-wc;
  nx=rx-wb*ux-wc*vx;ny=ry-wb*uy-wc*vy;nz=rz-wb*uz-wc*vz;
  const distance=Math.sqrt(nx*nx+ny*ny+nz*nz);
  if(distance>=gap)return distance;
  if(distance>1e-7){nx/=distance;ny/=distance;nz/=distance;}
  else{
    // At exact coincidence retain the side of the panel at bind time.
    const u=rest[b]-rest[a],v=rest[b+1]-rest[a+1],w=rest[b+2]-rest[a+2];
    const i=rest[c]-rest[a],j=rest[c+1]-rest[a+1],k=rest[c+2]-rest[a+2];
    const side=(source.rest[p]-rest[a])*(v*k-w*j)+(source.rest[p+1]-rest[a+1])*(w*i-u*k)+(source.rest[p+2]-rest[a+2])*(u*j-v*i);
    const scale=(side<0?-1:1)/Math.sqrt(norm);
    nx=ax*scale;ny=ay*scale;nz=az*scale;
  }
  out.nx=nx;out.ny=ny;out.nz=nz;
  out.wa=wa;out.wb=wb;out.wc=wc;
  return distance;
}

export function rigidPanel(geometry){
  const mesh=topology(geometry);
  return {...mesh,x:new Float64Array(3*mesh.n)};
}

export function selfContact(geometry){
  const mesh=topology(geometry);
  const {n,alias,rest,faces,ring,offset,roots,refit,skip,first,end,bounds,boxes,count,updated,tolerance}=mesh;
  const seen=new Int32Array(n),changed=new Uint8Array(n);
  const x=new Float64Array(3*n),start=new Float64Array(3*n);
  const gradient=new Float64Array(12);
  const report={before:0,after:0,maxBeforeM:0,maxAfterM:0,vertices:0,tests:0,gapM:gap};
  // Keep the candidate buffer between frames.
  let pairs=new Uint32Array(Math.max(128,4*n)),size=0;
  // A bounded neighbour list for slowly changing poses. Vertex-to-triangle
  // distance cannot decrease by more than twice the largest displacement
  // from the saved coordinates. The list covers this whole envelope.
  const anchor=new Float64Array(3*n);
  let nearby=new Uint32Array(Math.max(128,4*n)),entries=0,valid=false,previous=false;
  const surface={...mesh,x,ready:false};
  const hit={};
  function closest(p,a,b,c){
    return clothDistance(surface,surface,p,a,b,c,gap,hit);
  }

  let worst=0;
  function accept(id,p,f,a,b,c,distance,measure){
    if(!measure){
      if(size===pairs.length){
        const more=new Uint32Array(size*2);more.set(pairs);pairs=more;
      }
      pairs[size]=p;pairs[size+1]=f;
      changed[id]=changed[a]=changed[b]=changed[c]=1;
    }
    size+=2;
    worst=Math.max(worst,gap-distance);
  }

  function gather(measure,save,reuse){
    const band=save?gap+2*tolerance:gap;
    refit(x,measure?changed:null,reuse);
    surface.ready=true;
    seen.fill(-1);
    if(save)entries=0;
    for(let i=0;i<roots.length;i++){
      const id=roots[i],p=3*id,u=x[p],v=x[p+1],w=x[p+2];
      // Every initial pair marks all four vertices. For the residual,
      // an unchanged point only needs to query changed panels. This also
      // counts contacts created by a correction on a neighbouring face.
      const partial=measure&&!changed[id];
      const minX=u-band,maxX=u+band,minY=v-band,maxY=v+band,minZ=w-band,maxZ=w+band;
      seen[id]=id;
      for(let s=offset[id];s<offset[id+1];s++)seen[ring[s]]=id;
      for(let j=0;j<count;){
        const h=6*j;
        if((partial&&!updated[j])||maxX<bounds[h]||minX>bounds[h+3]||maxY<bounds[h+1]||minY>bounds[h+4]||maxZ<bounds[h+2]||minZ>bounds[h+5]){
          j=skip[j];continue;
        }
        for(let t=first[j];t<end[j];t++){
          const k=6*t;
          if(maxX<boxes[k]||minX>boxes[k+3]||maxY<boxes[k+1]||minY>boxes[k+4]||maxZ<boxes[k+2]||minZ>boxes[k+5])continue;
          const f=3*t,a=faces[f],b=faces[f+1],c=faces[f+2];
          if(seen[a]===id||seen[b]===id||seen[c]===id)continue;
          report.tests++;
          const distance=closest(p,3*a,3*b,3*c);
          // A collapsed triangle can reopen before the cache expires.
          if(save&&(distance<band||distance===Infinity)){
            if(entries===nearby.length){
              const more=new Uint32Array(entries*2);more.set(nearby);nearby=more;
            }
            nearby[entries++]=p;nearby[entries++]=f;
          }
          if(distance<gap)accept(id,p,f,a,b,c,distance,measure);
        }
        j++;
      }
    }
  }

  function withinEnvelope(){
    for(let i=0;i<roots.length;i++){
      const p=3*roots[i],u=x[p]-anchor[p],v=x[p+1]-anchor[p+1],w=x[p+2]-anchor[p+2];
      if(u*u+v*v+w*w>tolerance*tolerance)return false;
    }
    return true;
  }
  function detect(measure,reused){
    size=0;worst=0;
    const slow=previous&&withinEnvelope();
    if(slow&&valid){
      surface.ready=false;
      for(let i=0;i<entries;i+=2){
        const p=nearby[i],f=nearby[i+1],a=faces[f],b=faces[f+1],c=faces[f+2];
        report.tests++;
        const distance=closest(p,3*a,3*b,3*c);
        if(distance<gap)accept(p/3,p,f,a,b,c,distance,measure);
      }
    }else{
      gather(measure,!measure&&slow,reused);
      if(!measure){valid=slow;previous=true;anchor.set(x);}
    }
    if(measure){report.after=size/2;report.maxAfterM=worst;}
    else{report.before=size/2;report.maxBeforeM=worst;}
    return slow&&valid;
  }

  // Restrict each displacement to the outward half space of the skin
  // correction. At a UV seam the same motion must satisfy every copy.
  function direction(p,j,weight,raw){
    const {nx,ny,nz}=hit;
    let u=nx*weight,v=ny*weight,w=nz*weight;
    for(let i=p/3;i>=0;i=alias[i]){
      const k=3*i,a=raw[k],b=raw[k+1],c=raw[k+2],dot=u*a+v*b+w*c;
      if(dot>=0)continue;
      const s=dot/(a*a+b*b+c*c);
      u-=a*s;v-=b*s;w-=c*s;
    }
    if(alias[p/3]>=0)for(let i=p/3;i>=0;i=alias[i]){
      const k=3*i;
      if(u*raw[k]+v*raw[k+1]+w*raw[k+2]<-1e-14){u=0;v=0;w=0;break;}
    }
    gradient[j]=u;gradient[j+1]=v;gradient[j+2]=w;
    return weight*(u*nx+v*ny+w*nz);
  }
  function move(p,j,scale){
    const u=x[p]-start[p]+scale*gradient[j],v=x[p+1]-start[p+1]+scale*gradient[j+1],w=x[p+2]-start[p+2]+scale*gradient[j+2];
    const d=u*u+v*v+w*w,s=d>limit*limit?limit/Math.sqrt(d):1;
    x[p]=start[p]+s*u;x[p+1]=start[p+1]+s*v;x[p+2]=start[p+2]+s*w;
  }
  function sweep(raw){
    for(let i=0;i<size;i+=2){
      const p=pairs[i],f=pairs[i+1],a=3*faces[f],b=3*faces[f+1],c=3*faces[f+2];
      const d=closest(p,a,b,c);
      if(!(d<gap))continue;
      // Position-based contact with unit inverse masses. The other three
      // gradients carry barycentric weights at the actual closest point.
      const {wa,wb,wc}=hit;
      const invMass=direction(p,0,1,raw)+direction(a,3,-wa,raw)+direction(b,6,-wb,raw)+direction(c,9,-wc,raw);
      if(invMass<1e-6)continue;
      const scale=Math.min(.002,(gap+.000005-d)/invMass);
      move(p,0,scale);move(a,3,scale);move(b,6,scale);move(c,9,scale);
    }
  }
  let pending=false;
  function solve(pos,data,raw,deferMeasurement=false){
    pending=false;
    report.before=report.after=report.vertices=report.tests=report.maxBeforeM=report.maxAfterM=0;
    for(let i=0;i<roots.length;i++){
      const p=3*roots[i];
      x[p]=pos[p]+data[p];x[p+1]=pos[p+1]+data[p+1];x[p+2]=pos[p+2]+data[p+2];
    }
    start.set(x);
    changed.fill(0);
    const reused=detect(false,false);
    if(!report.before)return report;
    for(let i=0;i<5;i++)sweep(raw);
    // Only the final pose needs a residual scan. When other pieces follow
    // this pass, defer that traversal until inter-layer projection is done.
    pending=deferMeasurement;
    if(pending)surface.ready=false;
    else detect(true,reused);
    for(let i=0;i<roots.length;i++){
      const p=3*roots[i];
      const dx=x[p]-start[p],dy=x[p+1]-start[p+1],dz=x[p+2]-start[p+2];
      if(!(dx||dy||dz))continue;
      for(let id=roots[i];id>=0;id=alias[id]){
        const j=3*id;
        data[j]+=dx;data[j+1]+=dy;data[j+2]+=dz;report.vertices++;
      }
    }
    return report;
  }
  // A contact between layers can induce or resolve a fold on either
  // side. Recount against the final pose, including untouched neighbours.
  function recheck(marked){
    // When the layer pass refitted the full tree before moving its points,
    // the unchanged nodes still enclose all original triangles. Only leaves
    // incident to the two contact passes need another query.
    if(marked)for(let i=0;i<changed.length;i++)changed[i]|=marked[i];
    detect(true,!surface.ready);
    pending=false;
  }
  function adjust(pos,data){
    for(let k=0;k<roots.length;k++){
      const i=roots[k],j=i*3;
      const a=pos[j]+data[j],b=pos[j+1]+data[j+1],c=pos[j+2]+data[j+2];
      if(Math.abs(x[j]-a)+Math.abs(x[j+1]-b)+Math.abs(x[j+2]-c)<1e-10)continue;
      changed[i]=1;pending=true;surface.ready=false;
      x[j]=a;x[j+1]=b;x[j+2]=c;
    }
  }
  return {solve,report,surface,recheck,adjust,finish(){if(pending)recheck();}};
}
