import {places} from './tree-mesh.js';

// A tree has grown by itself, and then it stands among others. Where one
// of its branches would go through the trunk or a limb of a neighbour, or
// into the slope, it cannot have been: it is not there, nor anything that
// it bears. Of two that meet, the thinner one gives way.
//
// `find(x,z,r,visit)` gives the records of the trees around, and
// `height` the ground.
const apart=.012;

export function createClearance(trees,{find,height}){
  const shapes=[];
  // The wood and the leafy twigs of a tree as rods, axis after axis, and
  // a ball around each axis with all that it bears.
  function shape(form){
    if(shapes[form])return shapes[form];
    const tree=trees[form],{point,spray}=places(tree),axes=tree.runs.length/2;
    const rods=[],from=new Uint32Array(axes+1),balls=new Float32Array(4*axes),thick=[];
    const twigs=Array.from({length:axes},()=>[]);
    for(let i=0;i<tree.sprays;i++)twigs[spray[8*i+7]].push(i);
    let at=0;
    for(let axis=0;axis<axes;axis++){
      from[axis]=rods.length/7;
      const many=tree.runs[2*axis+1];
      for(let i=1;i<many;i++){
        const a=4*(at+i-1),b=4*(at+i);
        rods.push(point[a],point[a+1],point[a+2],point[b],point[b+1],point[b+2],Math.max(point[a+3],point[b+3]));
      }
      at+=many;
      for(const i of twigs[axis]){
        const o=8*i;
        rods.push(spray[o],spray[o+1],spray[o+2],spray[o]+spray[o+3],spray[o+1]+spray[o+4],spray[o+2]+spray[o+5],.004);
      }
      const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
      for(let k=7*from[axis];k<rods.length;k++){
        const c=k%7;
        if(c<6){lo[c%3]=Math.min(lo[c%3],rods[k]);hi[c%3]=Math.max(hi[c%3],rods[k]);}
      }
      balls.set([(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,(lo[2]+hi[2])/2,Math.hypot(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2])/2+rods[7*from[axis]+6]],4*axis);
    }
    from[axes]=rods.length/7;
    // What others have to keep away from.
    for(let k=0;k<rods.length;k+=7)if(rods[k+6]>=.035)thick.push(k/7);
    for(let i=axes-1;i>0;i--){
      const a=4*tree.runs[2*i],b=4*i;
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
    return shapes[form]={rods:Float32Array.from(rods),from,balls,thick,axes,wide,far,height:tree.height,runs:tree.runs};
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
  function rodsNear(data,i,form){
    const me=shape(form),t=stands(data,i,form),reach=me.wide*t.k*t.wide,near=[];
    find(t.x,t.z,reach+9,(other,j,itsForm)=>{
      if(other===data&&j===i)return;
      const it=shape(itsForm),u=stands(other,j,itsForm);
      if(Math.hypot(u.x-t.x,u.z-t.z)>reach+it.far*u.k*u.wide)return;
      for(const n of it.thick){
        const o=7*n,r=it.rods[o+6]*u.k*u.wide;
        put(u,it.rods[o],it.rods[o+1],it.rods[o+2],p);
        put(u,it.rods[o+3],it.rods[o+4],it.rods[o+5],q);
        near.push([p[0],p[1],p[2],q[0],q[1],q[2],r]);
      }
    });
    return near;
  }
  // One bit for each axis that is not there, or null.
  return function cut(data,i,form){
    const me=shape(form),t=stands(data,i,form),near=rodsNear(data,i,form);
    const gone=new Uint32Array((me.axes>>5)+1);
    const is=axis=>gone[axis>>5]>>>(axis&31)&1;
    let some=false;
    // What may be in the way of each axis: of what is not in the way of
    // the one that bears it there is nothing to look at.
    const ways=new Array(me.axes),lows=new Uint8Array(me.axes);
    ways[0]=near;lows[0]=1;
    for(let axis=1;axis<me.axes;axis++){
      const bearer=me.runs[2*axis],before=ways[bearer];
      let out=is(bearer);
      if(!out&&(before||lows[bearer])){
        const b=4*axis,r=me.balls[b+3]*t.k*Math.max(1,t.wide)*1.05;
        put(t,me.balls[b],me.balls[b+1],me.balls[b+2],p);
        const [x,y,z]=p,met=before?.filter(n=>gap(x,y,z,x,y,z,n)<r+n[6])??[];
        const low=lows[bearer]&&y-r<height(x,z)+1.2*r;
        if(met.length)ways[axis]=met;
        lows[axis]=low;
        if(met.length||low)for(let k=me.from[axis];k<me.from[axis+1]&&!out;k++){
          const o=7*k,own=me.rods[o+6]*t.k*t.wide;
          put(t,me.rods[o],me.rods[o+1],me.rods[o+2],p);
          put(t,me.rods[o+3],me.rods[o+4],me.rods[o+5],q);
          out=met.some(n=>own<n[6]&&gap(p[0],p[1],p[2],q[0],q[1],q[2],n)<own+n[6]+apart)
            ||low&&(q[1]<height(q[0],q[2])+own);
        }
      }
      if(out){gone[axis>>5]|=1<<(axis&31);some=true;}
    }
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
