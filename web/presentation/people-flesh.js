// The same sparse corrective shapes as crates/people/src/live.rs. The rig
// drives them in *parent* coordinates. Neither the camera, the character's
// world transform nor a walk cycle clock may activate a corrective shape.
import {BufferAttribute,DataTexture,FloatType,Quaternion,RGBAFormat} from 'three';

import {createDynamics} from './people-dynamics.js';
import {jointSurface} from './people-flexure.js';

const identity=new Quaternion();
const terms=34;
function features(b,q,out){
  const r=b.rotation.copy(b.before).multiply(q).multiply(b.after);
  const h=b.hinge,sign=r.w<0?-1:1;
  let x=r.x*sign,y=r.y*sign,z=r.z*sign;
  if(h[0]||h[1]||h[2]){
    const along=h[0]*x+h[1]*y+h[2]*z;
    const t=along/Math.max(1e-9,Math.hypot(along,r.w));
    x=h[0]*t;y=h[1]*t;z=h[2]*t;
  }
  out[0]=x;out[1]=y;out[2]=z;
  for(let i=0;i<3;i++)out[i]=Math.max(b.low[i],Math.min(b.high[i],out[i]));
  // All nondecreasing products, degrees 1..4, in the writer's order.
  let n=3;
  for(let i=0;i<3;i++)for(let j=i;j<3;j++)out[n++]=out[i]*out[j];
  for(let i=0;i<3;i++)for(let j=i;j<3;j++)for(let k=j;k<3;k++)out[n++]=out[i]*out[j]*out[k];
  for(let i=0;i<3;i++)for(let j=i;j<3;j++)for(let k=j;k<3;k++)for(let l=k;l<3;l++)
    out[n++]=out[i]*out[j]*out[k]*out[l];
}

// Read directly from the GLB view. The optional shape data following
// the joint set describes body editing and isn't applied in animation.
export function readFlesh(buffer,bones){
  const v=new DataView(buffer);
  let at=0;
  const bad=()=>{throw Error('Invalid People tissue field');};
  function take(n){
    const i=at;at+=n;
    if(at>v.byteLength)bad();
    return i;
  }
  const int=()=>v.getUint32(take(4),true);
  function floats(n){
    const i=take(4*n),result=new Float32Array(n);
    for(let k=0;k<n;k++){
      result[k]=v.getFloat32(i+k*4,true);
      if(!Number.isFinite(result[k]))bad();
    }
    return result;
  }
  if(v.byteLength<24||new TextDecoder().decode(new Uint8Array(buffer,take(8),8))!=='THISLIV1')bad();
  const count=int(),faces=int(),joints=int();
  take(4);
  if(!count||count>65535||faces>count*4||joints>bones.length)bad();
  const rest=floats(count*3),indices=new Uint16Array(faces*3);
  for(let i=0;i<indices.length;i++){
    const index=int();
    if(index>=count)bad();
    indices[i]=index;
  }
  const bends=[];
  for(let j=0;j<joints;j++){
    const id=int(),modes=int(),examples=int();
    if(!bones[id]||modes>terms)bad();
    const b={bone:bones[id],hinge:floats(3),before:new Quaternion().fromArray(floats(4)),
      after:new Quaternion().fromArray(floats(4)),low:floats(3),high:floats(3),rotation:new Quaternion(),
      base:new Float32Array(terms),previous:new Quaternion(),shapes:[]};
    features(b,identity,b.base);
    take(16*examples);
    for(let k=0;k<modes;k++){
      const by=floats(terms),bounds=floats(2),n=int();
      if(n>count)bad();
      const start=take(n*8),index=new Uint16Array(n),delta=new Float32Array(n*3);
      let i=0;
      for(let m=0;m<n;m++){
        i+=v.getUint16(start+m*2,true);
        if(i>=count)bad();
        index[m]=i;
        for(let a=0;a<3;a++)delta[3*m+a]=v.getInt16(start+2*(n*(a+1)+m),true)*1e-5;
      }
      b.shapes.push({by,bounds,index,delta});
    }
    bends.push(b);
  }
  return {rest,indices,bends,count};
}

// Accumulate area-weighted normals on the unsplit anatomical surface. A
// split in the clothing UVs should never become a seam in the underlying skin.
function normals(p,indices,norm,area){
  norm.fill(0);
  for(let k=0;k<indices.length;k+=3){
    const a=indices[k]*3,b=indices[k+1]*3,c=indices[k+2]*3;
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2];
    const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
    const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u;
    norm[a]+=nx;norm[a+1]+=ny;norm[a+2]+=nz;
    norm[b]+=nx;norm[b+1]+=ny;norm[b+2]+=nz;
    norm[c]+=nx;norm[c+1]+=ny;norm[c+2]+=nz;
  }
  for(let i=0;i<norm.length;i+=3){
    const x=norm[i],y=norm[i+1],z=norm[i+2];
    const inv=1/Math.max(1e-20,Math.sqrt(x*x+y*y+z*z));
    if(area)area[i/3]=1/inv;
    norm[i]*=inv;norm[i+1]*=inv;norm[i+2]*=inv;
  }
}

// The compact lead carries position-only morphs. Reconstruct the change
// of the *smooth* normal once per expression, relative to the unposed
// mesh, preserving the artist's underlying normal. Differentiating the
// raw displacement in screen space lights each eyelid triangle separately.
export function expressionNormals(g){
  const targets=g.morphAttributes.position;
  if(!targets?.length||g.morphAttributes.normal||!g.morphTargetsRelative||!g.index)return;
  const n=g.attributes.position.count;
  const p=new Float32Array(3*n),base=new Float32Array(3*n);
  function points(attribute,add){
    for(let i=0;i<n;i++){
      p[3*i]=attribute.getX(i)+(add?g.attributes.position.getX(i):0);
      p[3*i+1]=attribute.getY(i)+(add?g.attributes.position.getY(i):0);
      p[3*i+2]=attribute.getZ(i)+(add?g.attributes.position.getZ(i):0);
    }
  }
  points(g.attributes.position,false);
  normals(p,g.index.array,base);
  g.morphAttributes.normal=targets.map(target=>{
    const d=new Float32Array(p.length);
    points(target,true);
    normals(p,g.index.array,d);
    for(let i=0;i<d.length;i++)d[i]-=base[i];
    return new BufferAttribute(d,3);
  });
}

export function createFlesh(buffer,bones,tissue){
  const {rest,indices,bends,count}=readFlesh(buffer,bones);
  const p=new Float32Array(rest.length),base=new Float32Array(rest.length),normal=new Float32Array(rest.length);
  const area=tissue?new Float32Array(count):null;
  normals(rest,indices,base,area);
  const dynamics=tissue?createDynamics(tissue,bones,rest,base,area):null;
  const t=new Float32Array(terms);
  const height=Math.ceil(count/128),data=new Float32Array(height*256*4);
  const texture=new DataTexture(data,256,height,RGBAFormat,FloatType);
  texture.needsUpdate=true;
  let pending=false;
  function sampleMotion(seconds,avatar){
    if(dynamics?.update(seconds,avatar))pending=true;
  }
  function update(seconds,avatar){
    // A held pose, blinking or a camera orbit can reuse the last upload.
    sampleMotion(seconds,avatar);
    let dirty=pending;pending=false;
    for(const b of bends)if(!b.previous.equals(b.bone.quaternion)){dirty=true;break;}
    if(!dirty)return false;
    data.fill(0);
    for(const b of bends){
      const q=b.previous.copy(b.bone.quaternion);
      if(q.x===0&&q.y===0&&q.z===0)continue;
      features(b,q,t);
      for(let i=0;i<terms;i++)t[i]-=b.base[i];
      for(const {by,bounds,index,delta} of b.shapes){
        let w=0;
        for(let i=0;i<terms;i++)w+=by[i]*t[i];
        w=Math.min(bounds[1],Math.max(bounds[0],w));
        if(!w)continue;
        for(let i=0;i<index.length;i++){
          const a=index[i]*8;
          data[a]+=w*delta[i*3];data[a+1]+=w*delta[i*3+1];data[a+2]+=w*delta[i*3+2];
        }
      }
    }
    dynamics?.apply(data);
    for(let i=0;i<count;i++){
      const a=i*3,b=i*8;
      p[a]=rest[a]+data[b];p[a+1]=rest[a+1]+data[b+1];p[a+2]=rest[a+2]+data[b+2];
    }
    normals(p,indices,normal);
    for(let i=0;i<count;i++){
      const a=i*3,b=i*8+4;
      data[b]=normal[a]-base[a];data[b+1]=normal[a+1]-base[a+1];data[b+2]=normal[a+2]-base[a+2];
    }
    texture.needsUpdate=true;
    return true;
  }
  return {update,sampleMotion,texture,count,dispose:()=>texture.dispose()};
}

export function checkSupport(geometry,count){
  const a=geometry.getAttribute('_live');
  if(a.itemSize!==4||a.normalized||a.count!==geometry.getAttribute('position').count||
     !(a.array instanceof Uint16Array))throw Error('Invalid People tissue links');
  for(let i=0;i<a.count;i++){
    if(a.getX(i)===65535)continue;
    if((a.getW(i)&255)+(a.getW(i)>>8)>255)throw Error('Invalid People tissue shares');
    if(Math.max(a.getX(i),a.getY(i),a.getZ(i))>=count)throw Error('Unknown People tissue point');
  }
}

// _LIVE stores triangle indices and two unorm8 barycentric coordinates.
// Texels in each pair carry a rest-frame position and a normal delta.
const support=/* glsl */`
attribute vec4 _live;
#ifdef PEOPLE_MIDPOINT
  attribute vec4 _live2;
#endif
#ifdef PEOPLE_EXTRA_BONES
  attribute vec4 extraBones;
#endif
uniform highp sampler2D livingBody;
vec3 supportPoint(int point,int kind){
  return texelFetch(livingBody,ivec2(2*(point&127)+kind,point>>7),0).xyz;
}
vec3 linkedDelta(ivec4 link,int kind){
  if(link.x==65535)return vec3(0.);
  vec2 ab=vec2(link.w&255,link.w>>8)/255.;
  return ab.x*supportPoint(link.x,kind)+ab.y*supportPoint(link.y,kind)
        +(1.-ab.x-ab.y)*supportPoint(link.z,kind);
}
vec3 livingDelta(int kind){
  vec3 delta=linkedDelta(ivec4(_live),kind);
  #ifdef PEOPLE_MIDPOINT
    if(any(notEqual(_live,_live2)))delta=.5*(delta+linkedDelta(ivec4(_live2),kind));
  #endif
  return delta;
}
`;
export function livingShader(shader,field){
  shader.uniforms.livingBody=field.livingBody;
  shader.uniforms.jointLoad=field.jointLoad;
  shader.vertexShader=jointSurface+support+shader.vertexShader
    .replace('#include <skinbase_vertex>',`$&
      #if defined(PEOPLE_EXTRA_BONES) && defined(USE_SKINNING)
        if(extraBones.x>0.){
          // The four primary shares sum to one. Add the same residual
          // to each matrix for identical skin, normal and shadow blends.
          vec4 shares=fract(extraBones);
          float mainShare=1.-dot(shares,vec4(1.));
          mat4 residual=mat4(0.);
          for(int i=0;i<4;i++)if(shares[i]>0.)residual+=shares[i]*getBoneMatrix(floor(extraBones[i]));
          boneMatX=mainShare*boneMatX+residual;
          boneMatY=mainShare*boneMatY+residual;
          boneMatZ=mainShare*boneMatZ+residual;
          boneMatW=mainShare*boneMatW+residual;
        }
      #endif`)
    .replace('#include <beginnormal_vertex>','$&\nobjectNormal=normalize(objectNormal+livingDelta(1));')
    .replace('#include <begin_vertex>','$&\ntransformed+=livingDelta(0)+normal*flexion();');
}
