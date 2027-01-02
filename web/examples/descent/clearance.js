import {places} from './tree-mesh.js';

// A tree has grown by itself, and then it stands among others. Where one
// of its branches would go through the trunk or a limb of a neighbour, or
// into the slope, it cannot have been: it is not there, nor anything that
// it bears. Of two that meet, the thinner one gives way.
//
// `find(x,z,r,visit)` gives the records of the trees around, and
// `height` the ground.
// Allow roundoff in the broad phase only. All candidates still undergo
// the original distance test with its strict comparison.
const apart=.012,padding=1e-7;

export function createClearance(trees,{find,height}){
  const shapes=[];
  // The wood and the leafy twigs of a tree as rods, axis after axis, and
  // a ball around each axis with all that it bears.
  function shape(form){
    if(shapes[form])return shapes[form];
    const tree=trees[form],{point,spray}=places(tree),axes=tree.runs.length/2;
    const from=new Uint32Array(axes+1),balls=new Float32Array(4*axes),thick=[];
    // Index sprays in file order without an array per branch. Form bounds
    // before rounding the spray endpoints and their radii to Float32.
    const head=new Uint32Array(axes),link=new Uint32Array(tree.sprays);
    for(let i=tree.sprays-1;i>=0;i--){
      const axis=spray[8*i+7];
      link[i]=head[axis];
      head[axis]=i+1;
    }
    const rods=new Float64Array(7*(tree.points+tree.sprays));
    let at=0,length=0;
    for(let axis=0;axis<axes;axis++){
      const first=length,many=tree.runs[2*axis+1];
      from[axis]=first/7;
      for(let i=1;i<many;i++){
        const a=4*(at+i-1),b=a+4;
        rods[length++]=point[a];rods[length++]=point[a+1];rods[length++]=point[a+2];
        rods[length++]=point[b];rods[length++]=point[b+1];rods[length++]=point[b+2];
        rods[length++]=Math.max(point[a+3],point[b+3]);
      }
      at+=many;
      for(let j=head[axis];j;j=link[j-1]){
        const o=8*(j-1);
        rods[length++]=spray[o];rods[length++]=spray[o+1];rods[length++]=spray[o+2];
        rods[length++]=spray[o]+spray[o+3];rods[length++]=spray[o+1]+spray[o+4];rods[length++]=spray[o+2]+spray[o+5];
        rods[length++]=.004;
      }
      let x0=1e9,y0=1e9,z0=1e9,x1=-1e9,y1=-1e9,z1=-1e9;
      for(let k=first;k<length;k+=7){
        x0=Math.min(x0,rods[k],rods[k+3]);x1=Math.max(x1,rods[k],rods[k+3]);
        y0=Math.min(y0,rods[k+1],rods[k+4]);y1=Math.max(y1,rods[k+1],rods[k+4]);
        z0=Math.min(z0,rods[k+2],rods[k+5]);z1=Math.max(z1,rods[k+2],rods[k+5]);
      }
      const b=4*axis;
      balls[b]=(x0+x1)/2;balls[b+1]=(y0+y1)/2;balls[b+2]=(z0+z1)/2;
      balls[b+3]=first===length?NaN:Math.hypot(x1-x0,y1-y0,z1-z0)/2+rods[first+6];
    }
    from[axes]=length/7;
    // What others have to keep away from.
    for(let k=0;k<length;k+=7)if(rods[k+6]>=.035)thick.push(k/7);
    const child=new Uint32Array(axes),next=new Uint32Array(axes);
    for(let i=axes-1;i>0;i--){
      const parent=tree.runs[2*i];
      next[i]=child[parent];
      child[parent]=i;
      const a=4*parent,b=4*i;
      const x=balls[b]-balls[a],y=balls[b+1]-balls[a+1],z=balls[b+2]-balls[a+2],d=Math.hypot(x,y,z);
      if(d+balls[b+3]<=balls[a+3])continue;
      if(d+balls[a+3]<=balls[b+3]){balls.copyWithin(a,b,b+4);continue;}
      const r=(d+balls[a+3]+balls[b+3])/2,t=(r-balls[a+3])/d;
      balls[a]+=t*x;balls[a+1]+=t*y;balls[a+2]+=t*z;balls[a+3]=r;
    }
    let wide=0;
    for(let i=0;i<axes;i++)wide=Math.max(wide,Math.hypot(balls[4*i],balls[4*i+2])+balls[4*i+3]);
    let far=0;
    for(const k of thick)for(const o of [0,3])far=Math.max(far,Math.hypot(rods[7*k+o],rods[7*k+o+2])+rods[7*k+6]);
    return shapes[form]={rods:new Float32Array(rods.subarray(0,length)),from,balls,thick,axes,wide,far,child,next};
  }
  // The same place in the world as the vertex shader gives it.
  function stands(data,i,form){
    const k=data[i+3]/trees[form].height,wide=Math.sqrt(data[i+8]);
    return {k,wide,c:data[i+4],s:data[i+5],x:data[i],y:data[i+1],z:data[i+2],dx:data[i+9],dz:data[i+10]};
  }
  const put=(t,x,y,z,out)=>{
    out[0]=t.x+t.k*((t.c*x-t.s*z)*t.wide+t.dx*y);
    out[1]=t.y+t.k*y;
    out[2]=t.z+t.k*((t.s*x+t.c*z)*t.wide+t.dz*y);
  };
  const p=[0,0,0],q=[0,0,0];
  // Reuse world-space rods and enclose short runs of adjacent wood in
  // boxes. Only axes growing straight from the trunk see every box.
  const near=[],boxes=[],ways=[];
  function rodsNear(data,i,me,t){
    const reach=me.wide*t.k*t.wide;
    let count=0,groups=0;
    find(t.x,t.z,reach+9,(other,j,itsForm)=>{
      if(other===data&&j===i)return;
      const it=shape(itsForm),u=stands(other,j,itsForm);
      if(Math.hypot(u.x-t.x,u.z-t.z)>reach+it.far*u.k*u.wide)return;
      for(let k=0;k<it.thick.length;){
        const first=count,end=Math.min(k+12,it.thick.length);
        let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
        for(;k<end;k++){
          const o=7*it.thick[k],r=it.rods[o+6]*u.k*u.wide;
          put(u,it.rods[o],it.rods[o+1],it.rods[o+2],p);
          put(u,it.rods[o+3],it.rods[o+4],it.rods[o+5],q);
          const n=near[count++]??=[];
          n[0]=p[0];n[1]=p[1];n[2]=p[2];n[3]=q[0];n[4]=q[1];n[5]=q[2];n[6]=r;
          x0=Math.min(x0,Math.min(p[0],q[0])-r);
          y0=Math.min(y0,Math.min(p[1],q[1])-r);
          z0=Math.min(z0,Math.min(p[2],q[2])-r);
          x1=Math.max(x1,Math.max(p[0],q[0])+r);
          y1=Math.max(y1,Math.max(p[1],q[1])+r);
          z1=Math.max(z1,Math.max(p[2],q[2])+r);
        }
        const box=boxes[groups++]??=[];
        box[0]=x0;box[1]=y0;box[2]=z0;box[3]=x1;box[4]=y1;box[5]=z1;
        box[6]=first;box[7]=count;
      }
    });
    return groups;
  }
  // Most candidates compare a sphere with a segment. Check its two
  // endpoints directly against the sphere bounds on each axis.
  function meets(x,y,z,r,n){
    const d=r+n[6],pad=d+padding;
    if((n[0]<x-pad&&n[3]<x-pad)||(n[0]>x+pad&&n[3]>x+pad)
      ||(n[2]<z-pad&&n[5]<z-pad)||(n[2]>z+pad&&n[5]>z+pad)
      ||(n[1]<y-pad&&n[4]<y-pad)||(n[1]>y+pad&&n[4]>y+pad))return false;
    return gap(x,y,z,x,y,z,n)<d;
  }
  // One bit for each axis that is not there, or null.
  return function cut(data,i,form){
    const me=shape(form),t=stands(data,i,form),groups=rodsNear(data,i,me,t);
    const gone=new Uint32Array((me.axes>>5)+1);
    let some=false;
    function remove(axis){
      gone[axis>>5]|=1<<(axis&31);
      for(let j=me.child[axis];j;j=me.next[j])remove(j);
    }
    // A child only sees rods that met its parent's enclosing ball.
    // Reuse a list per depth. The valid prefix ends at count, so a clear
    // branch can skip all its descendants without touching their slots.
    function visit(parent,depth,available,ground){
      const before=ways[depth-1],met=ways[depth]??=[];
      for(let axis=me.child[parent];axis;axis=me.next[axis]){
        const b=4*axis,r=me.balls[b+3]*t.k*Math.max(1,t.wide)*1.05;
        put(t,me.balls[b],me.balls[b+1],me.balls[b+2],p);
        const x=p[0],y=p[1],z=p[2];
        let count=0;
        if(!parent){
          const pad=r+padding;
          for(let j=0;j<groups;j++){
            const box=boxes[j];
            if(x+pad<box[0]||x-pad>box[3]||z+pad<box[2]||z-pad>box[5]||y+pad<box[1]||y-pad>box[4])continue;
            for(let k=box[6];k<box[7];k++)if(meets(x,y,z,r,near[k]))met[count++]=near[k];
          }
        }else for(let j=0;j<available;j++)if(meets(x,y,z,r,before[j]))met[count++]=before[j];
        const low=ground&&y-r<height(x,z)+1.2*r;
        if(!count&&!low)continue;
        let out=false;
        for(let k=me.from[axis];k<me.from[axis+1]&&!out;k++){
          const o=7*k,own=me.rods[o+6]*t.k*t.wide;
          put(t,me.rods[o],me.rods[o+1],me.rods[o+2],p);
          put(t,me.rods[o+3],me.rods[o+4],me.rods[o+5],q);
          for(let j=0;j<count;j++){
            const n=met[j];
            if(own>=n[6])continue;
            const d=own+n[6]+apart,pad=d+padding;
            if(Math.min(p[0],q[0])-pad>Math.max(n[0],n[3])||Math.max(p[0],q[0])+pad<Math.min(n[0],n[3])||
               Math.min(p[2],q[2])-pad>Math.max(n[2],n[5])||Math.max(p[2],q[2])+pad<Math.min(n[2],n[5])||
               Math.min(p[1],q[1])-pad>Math.max(n[1],n[4])||Math.max(p[1],q[1])+pad<Math.min(n[1],n[4]))continue;
            if(gap(p[0],p[1],p[2],q[0],q[1],q[2],n)<d){out=true;break;}
          }
          if(!out&&low)out=q[1]<height(q[0],q[2])+own;
        }
        if(out){remove(axis);some=true;}
        else if(me.child[axis])visit(axis,depth+1,count,low);
      }
    }
    visit(0,0,0,true);
    return some?gone:null;
  };
}

// How far two rods are from each other (Ericson, Real-Time Collision
// Detection, 5.1.9).
export function gap(ax,ay,az,bx,by,bz,n){
  const ux=bx-ax,uy=by-ay,uz=bz-az,vx=n[3]-n[0],vy=n[4]-n[1],vz=n[5]-n[2],wx=ax-n[0],wy=ay-n[1],wz=az-n[2];
  const a=ux*ux+uy*uy+uz*uz,e=vx*vx+vy*vy+vz*vz,f=vx*wx+vy*wy+vz*wz;
  const unit=x=>Math.min(1,Math.max(0,x));
  let s=0,t=0;
  if(a<1e-12)t=e<1e-12?0:unit(f/e);
  else{
    const c=ux*wx+uy*wy+uz*wz;
    if(e<1e-12)s=unit(-c/a);
    else{
      const b=ux*vx+uy*vy+uz*vz,d=a*e-b*b;
      s=d>1e-12?unit((b*f-c*e)/d):0;
      t=(b*s+f)/e;
      if(t<0){t=0;s=unit(-c/a);}
      else if(t>1){t=1;s=unit((b-c)/a);}
    }
  }
  return Math.hypot(wx+ux*s-vx*t,wy+uy*s-vy*t,wz+uz*s-vz*t);
}
