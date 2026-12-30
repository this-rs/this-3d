import {lidContact} from './people-lid.js';
import {browMotion} from './people-folds.js';
import {BufferAttribute,Matrix3,Matrix4,Vector3,Vector4} from 'three';
import {faceSunGLSL} from './people-sun.js';

// People exports paired edges with opposite radial normals. The texture
// coordinate is shared by each pair, progressing from .05 to .95 along
// the fibre. Store the centreline step and signed radius once at load.
function fibreSteps(g){
  const {position,uv}=g.attributes;
  if(!uv||!g.index||position.count%2||g.index.count%6)return;
  const steps=new BufferAttribute(new Float32Array(position.count*4),4);
  const a=new Vector3(),b=new Vector3(),step=new Vector3();
  for(let i=0;i<position.count;i+=2){
    const tip=uv.getY(i)>.94,j=i+(tip?-2:2);
    if(j<0||j>=position.count||uv.getY(i)!==uv.getY(i+1)||
       uv.getX(i)!==uv.getX(j)||uv.getY(i)===uv.getY(j))return;
    a.fromBufferAttribute(position,i);
    b.fromBufferAttribute(position,i+1);
    const radius=.5*a.distanceTo(b);
    step.addVectors(a,b).multiplyScalar(-.5)
      .addScaledVector(a.fromBufferAttribute(position,j),.5)
      .addScaledVector(b.fromBufferAttribute(position,j+1),.5);
    steps.setXYZW(i,step.x,step.y,step.z,-radius);
    steps.setXYZW(i+1,step.x,step.y,step.z,radius);
  }
  return steps;
}

// Bind to the front of the actual eyelid, using the same triangle and
// barycentric weights in every expression. Index once by millimetre of x.
// The smoothed guide in the GLB can run a fraction of a millimetre into
// the aperture, so search outwards from it, away from the globe.
function eyelidSurface(face,low,high){
  const pos=face.attributes.position,index=face.index,bins=new Map();
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
    const x=pos.getX(a),y=pos.getY(a),z=pos.getZ(a);
    if(y<low-.005||y>high+.005||z<.05)continue;
    const bx=pos.getX(b)-x,by=pos.getY(b)-y,bz=pos.getZ(b)-z;
    const cx=pos.getX(c)-x,cy=pos.getY(c)-y,cz=pos.getZ(c)-z;
    const det=bx*cy-cx*by;
    if(det<=1e-12)continue;
    const triangle={a,b,c,x,y,z,bx,by,bz,cx,cy,cz,det};
    const left=Math.floor((x+Math.min(0,bx,cx))*1000),right=Math.floor((x+Math.max(0,bx,cx))*1000);
    for(let k=left;k<=right;k++){
      if(!bins.has(k))bins.set(k,[]);
      bins.get(k).push(triangle);
    }
  }
  return (x,y,z,sign,offset)=>{
    const bin=bins.get(Math.floor(x*1000));
    if(!bin)return;
    function contact(at){
      let hit;
      for(const tri of bin){
        const dx=x-tri.x,dy=at-tri.y;
        const u=(dx*tri.cy-dy*tri.cx)/tri.det,v=(dy*tri.bx-dx*tri.by)/tri.det;
        if(u<0||v<0||u+v>1)continue;
        const depth=tri.z+tri.bz*u+tri.cz*v;
        if(depth>z-.0012&&(!hit||depth>hit.z))hit={tri,x,y:at,z:depth,u,v};
      }
      return hit;
    }
    for(let i=0;i<=24;i++){
      const at=y+sign*i*.0001;
      const hit=contact(at);
      if(hit)return contact(at+sign*offset)??hit;
    }
  };
}

// A lead exports eight paired samples per lash and four per brow. Keep
// its exact strip budget, giving some of the very dense upper fringe to
// the lower lid. Neither the brow nor a lower-detail card is resampled.
function plantLashes(mesh){
  const g=mesh.geometry,face=mesh.parent?.children.find(m=>m.material?.name==='face')?.geometry;
  const {position,normal,uv}=g.attributes,morphs=g.morphAttributes.position;
  const blink=mesh.morphTargetDictionary?.['eye-blink'];
  if(!normal||!face?.index||!face.attributes.uv||!face.morphTargetsRelative||!g.morphTargetsRelative||
      blink===undefined||!morphs?.length||face.morphAttributes.position?.length!==morphs.length)return;
  const eyes=[{upper:[],lower:[]},{upper:[],lower:[]}];
  let low=Infinity,high=-Infinity;
  for(let i=0;i+15<position.count;i+=2){
    if(uv.getY(i)>.06||uv.getY(i+14)<.94||uv.getX(i)!==uv.getX(i+14))continue;
    const point=new Vector3().fromBufferAttribute(position,i)
      .lerp(new Vector3().fromBufferAttribute(position,i+1),.5);
    const eye=eyes[point.x>0?1:0];
    const end=new Vector3().fromBufferAttribute(position,i+14);
    (end.y>point.y?eye.upper:eye.lower).push({i,point,length:point.distanceTo(end)});
    low=Math.min(low,point.y);high=Math.max(high,point.y);
    i+=14;
  }
  if(!Number.isFinite(low))return;
  const surface=eyelidSurface(face,low,high);
  // Do not change the underlying GLB accessors. Three packs these same
  // targets into the existing morph texture, with no extra render pass.
  const planted=position.clone(),moved=morphs.map(m=>m.clone());
  const tint=g.attributes.color?.clone();
  const lever=new BufferAttribute(new Float32Array(position.count*4),4);
  const rootUV=new BufferAttribute(new Uint16Array(position.count*2),2,true);
  let seed=173;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(const {upper,lower} of eyes){
    if(upper.length<40||lower.length<12)continue;
    const side=Math.sign(upper[0].point.x);
    const order=(a,b)=>side*(a.point.x-b.point.x);
    upper.sort(order);lower.sort(order);
    const fibres=upper.concat(lower);
    // Approx. 155 upper and 78 lower lashes on the lead, spread over
    // five and three staggered rows (PMCID PMC6147748).
    const split=Math.round(fibres.length*2/3);
    for(const top of [true,false]){
      const line=top?upper:lower,sign=top?1:-1;
      const count=top?split:fibres.length-split;
      const mean=line.reduce((sum,h)=>sum+h.length,0)/line.length;
      const first=line[0].point.x,last=line.at(-1).point.x;
      let next=0,group,fan,bend,cluster,tone;
      for(let j=0,k=1;j<count;j++){
        const start=fibres[(top?0:split)+j].i;
        // Vary the distance between follicles as well as their curl.
        // On the lower lid small tufts alternate with isolated lashes.
        if(j>=next){
          const size=Math.min(count-j,(top?2:1)+Math.floor(random()*(top?5:4)));
          next=j+size;group=j+.5*(size-1);
          cluster=top?.28+.41*random():.39+.43*random();
          fan=(top?.42:.59)*(random()-.5);
          bend=.45*(random()-.5);
          tone=.81+.45*random();
        }
        const rows=top?5:3;
        const row=((j*2)%rows+random()*.76)/rows;
        const fraction=(j+.5+(group-j)*cluster+(random()-.5)*.88)/count;
        const t=top?fraction+.13*fraction*(1-fraction):fraction;
        // Spare the lacrimal punctum. At the temple taper into the
        // lateral corner just beyond the smoothed guide.
        const x=first+(last-first)*(.046+.95*t)+side*(top?.00191:.00135)*t*t;
        while(k>1&&side*(line[k-1].point.x-x)>0)k--;
        while(k<line.length-1&&side*(line[k].point.x-x)<0)k++;
        const p=line[k-1].point,q=line[k].point,f=Math.min(1,(x-p.x)/(q.x-p.x||1));
        const extra=Math.max(0,side*(x-last));
        // At the temple the front edge recedes sharply below the
        // smoothed guide. Follow it back before stepping up each row.
        const lateral=top?Math.max(0,Math.min(1,(t-.73)*4.5)):0;
        const base=surface(x,p.y+(q.y-p.y)*f-sign*.61*extra-.00054*lateral,
          p.z+(q.z-p.z)*f-2.7*extra-.0025*lateral,
          sign,.00008+(top?.00079:.00054)*row*(1-.26*lateral));
        if(!base)continue;
        const {tri,u,v}=base;
        const atRoot=(attr,axis)=>attr.getComponent(tri.a,axis)*(1-u-v)+
          attr.getComponent(tri.b,axis)*u+attr.getComponent(tri.c,axis)*v;
        const s=atRoot(face.attributes.uv,0),tRoot=atRoot(face.attributes.uv,1);
        // The outer rows turn farther to clear the rising lower lid.
        // Couple that roll to the displacement of this piece of eyelid.
        const roll=top?-.69-.16*t*t+48*atRoot(face.morphAttributes.position[blink],1)-.085*(row-.5)
          :16*atRoot(face.morphAttributes.position[blink],1);
        const motion=face.morphAttributes.position.map((attr,m)=>{
          const x=atRoot(attr,0),y=atRoot(attr,1),z=atRoot(attr,2);
          // Rolling down the lid rotates the shaft around its own root.
          const turn=m===blink?roll:0;
          return {x,y,z,co:Math.cos(turn)-1,si:Math.sin(turn)};
        });
        const growth=.40+.71*Math.sin(2.61*t)-.18*t**12;
        const length=mean*growth*(top?.83+.35*random():.67+.55*random())*(top?1.13:1.35);
        const bearing=side*(-.34+1.12*t+fan+.27*(random()-.5));
        // Stagger emergence directions so a view along the shaft does
        // not collapse every row onto the same projected line.
        const startAngle=sign*((top?.115:.075)+(top?.29:.21)*row+.27*(random()-.5));
        const curl=sign*((top?.91:.94)+bend+.24*(random()-.5));
        const radius=(top?.000040:.000033)*(.69+.44*random())*(.63+.37*growth);
        let dx=0,dy=0,dz=0;
        for(let l=0;l<=7;l++){
          const along=l/7;
          if(l){
            const r=(l-.5)/7,angle=startAngle+curl*r*(.64+r*(1.72-1.36*r));
            const yaw=bearing+side*((group-j)*(top?.068:.14)*r+(top?.11:.36)*r*r);
            const out=length/7*Math.cos(angle);
            dx+=out*Math.sin(yaw);
            dy+=length/7*Math.sin(angle);
            dz+=out*Math.cos(yaw);
          }
          const width=radius*(1-.96*along**1.55);
          for(let i=start+2*l;i<start+2*l+2;i++){
            // The narrow tip absorbs less light, revealing warmer pigment.
            if(tint){
              const gain=tone*(.74+.86*along);
              tint.setXYZ(i,tint.getX(i)*gain*(1+.32*along),tint.getY(i)*gain*(1+.13*along),tint.getZ(i)*gain);
              if(tint.itemSize===4)tint.setW(i,tint.getW(i)*(1-.35*along*along));
            }
            rootUV.setXY(i,s,tRoot);
            lever.setXYZW(i,dx,dy,dz,roll);
            planted.setXYZ(i,base.x+dx+width*normal.getX(i),base.y+dy+width*normal.getY(i),
              base.z-.000085+dz+width*normal.getZ(i));
          }
          for(let m=0;m<motion.length;m++){
            const d=motion[m];
            const y=d.y+d.co*dy+d.si*dz,z=d.z+d.co*dz-d.si*dy;
            const i=start+2*l;
            moved[m].setXYZ(i,d.x,y,z).setXYZ(i+1,d.x,y,z);
          }
        }
      }
    }
  }
  if(tint)g.setAttribute('color',tint);
  g.setAttribute('position',planted);
  g.setAttribute('lashRootUV',rootUV);
  g.setAttribute('lashLever',lever);
  g.morphAttributes.position=moved;
}

const project=/* glsl */`
  bool tip=uv.y>.94;
  vec3 axisStep=lashStep.xyz;
  transformed-=normal*abs(lashStep.w);
  transformed+=browOffset(position);
  if(lashRootUV.y>0.){
    vec2 q=vec2(min(lashRootUV.x,1.-lashRootUV.x),lashRootUV.y)*1024.;
    float side=2.*smoothstep(-.012,.012,position.x)-1.;
    transformed+=cheekMotion(q,side,mix(facialPull.z,facialPull.w,.5+.5*side));
    // The exported delta interpolates two endpoints along a chord.
    // Recover the follicle, then rotate the shaft and tangent together.
    // The entire shaft must rise with its root over the moving cornea.
    float close=0.;
    #ifdef USE_MORPHTARGETS
      if(facialTargets.w>=0)close=morphTargetInfluences[facialTargets.w]-facialLidPress.x;
    #endif
    vec3 shaft=lashLever.xyz;
    vec2 rolled=lashRoll(lashLever.w)*shaft.yz;
    transformed-=vec3(shaft.x,mix(shaft.yz,rolled,close));
    transformed.z+=lidLift(transformed+vec3(0.,0.,.000085));
    mat2 roll=lashRoll(close*lashLever.w);
    transformed+=vec3(shaft.x,roll*shaft.yz);
    axisStep.yz=roll*axisStep.yz;
  }else{
    // Legacy cards and eyebrows have no follicle record.
    #ifdef USE_MORPHTARGETS
      int neighbour=gl_VertexID+(tip?-2:2);
      for(int k=0;k<MORPHTARGETS_COUNT;k++){
        if(morphTargetInfluences[k]!=0.)
          axisStep+=(getMorph(neighbour,k,0).xyz-getMorph(gl_VertexID,k,0).xyz)*morphTargetInfluences[k];
      }
    #endif
    float lift=lidLift(transformed);
    axisStep.z+=lidLift(transformed+axisStep)-lift;
    transformed.z+=lift;
  }
  #include <skinning_vertex>
  #include <project_vertex>
  vec3 axisView=mat3(modelViewMatrix)*mat3(skinMatrix)*axisStep*(tip?-1.:1.);
  vec3 t=axisView*inversesqrt(max(dot(axisView,axisView),1.e-16));
  vec3 eye=isOrthographic?vec3(0.,0.,1.):normalize(-mvPosition.xyz);
  // A cylindrical fibre has a single visible hemisphere across its
  // width. Never interpolate opposite rim normals through zero.
  vNormal=normalize(1.15*eye-t*dot(t,eye));
  vec4 delta=projectionMatrix*vec4(t,0.);
  vec2 dir=(delta.xy*gl_Position.w-gl_Position.xy*delta.w)*lashViewport.zw;
  vec2 across=vec2(-dir.y,dir.x)*inversesqrt(max(dot(dir,dir),1.e-12));
  float scale=length(modelViewMatrix[0].xyz)*projectionMatrix[1][1]*lashViewport.w;
  float diameter=abs(lashStep.w)*scale/max(.0001,gl_Position.w);
  float offset=sign(lashStep.w)*(.5*diameter+.65);
  gl_Position.xy+=2.*offset*across*gl_Position.w/lashViewport.zw;
  lashSpan=vec2(offset,diameter);
`;

const direct=faceSunGLSL+/* glsl */`
void lashDirect(IncidentLight light,vec3 p,vec3 n,vec3 v,vec3 cc,PhysicalMaterial m,inout ReflectedLight lit){
  light.color*=faceSun(n,light.direction).g;
  RE_Direct_Physical(light,p,n,v,cc,m,lit);
}
#undef RE_Direct
#define RE_Direct lashDirect
`;

export function dressLashes(mesh,material,field){
  if(mesh.geometry.attributes.uv)plantLashes(mesh);
  const steps=fibreSteps(mesh.geometry);
  if(!steps)return;
  mesh.geometry.setAttribute('lashStep',steps);
  const viewport=new Vector4();
  material.onBeforeRender=renderer=>renderer.getCurrentViewport(viewport);
  material.alphaTest=0;
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,field,{lashViewport:{value:viewport}});
    shader.vertexShader=lidContact+`attribute vec4 lashStep;
      attribute vec2 lashRootUV;
      attribute vec4 lashLever;
      mat2 lashRoll(float angle){
        float c=cos(angle),s=sin(angle);
        return mat2(c,-s,s,c);
      }
      uniform vec4 lashViewport;
      varying vec2 lashSpan;
    `+shader.vertexShader
      .replace('#include <morphtarget_pars_vertex>','$&\n'+browMotion)
      .replace('#include <project_vertex>','')
      .replace('#include <skinning_vertex>',project);
    // Integrate the projected diameter over a 1.3 pixel box. Widening
    // the raster footprint must not darken the brow at a distance.
    shader.fragmentShader='varying vec2 lashSpan;\n'+shader.fragmentShader
      .replace('#include <alphatest_fragment>',`
        float overlap=min(lashSpan.y,.5*lashSpan.y+.65-abs(lashSpan.x));
        diffuseColor.a*=saturate(overlap/1.3);`)
      .replace('#include <normal_fragment_maps>','normal=normalize(vNormal);')
      .replace('#include <lights_physical_pars_fragment>','$&\n'+direct);
  };
}

// The eye rotates inside a stationary socket. Fit the opening in head
// space from the roots attached to each lid, in mm. The quadratic least
// squares fit is linear in height: pre-fit the morph deltas once, then
// only blend three coefficients per lid while playing an expression.
export function createLidEdges(root){
  const head=root.getObjectByName('Head');
  const eyes=['eye_left','eye_right'].map(name=>root.getObjectByName(name));
  const edges=[new Vector3(3.55,0,-3.3),new Vector3(-5.1,0,3.8)];
  edges.push(...edges.map(e=>e.clone()));
  const inverse=new Matrix4();
  const uniforms={lidEdges:{value:edges},socketFromWorld:{value:inverse}};
  let lashes;
  root.traverse(o=>{if(o.isSkinnedMesh&&o.material.name==='hair'&&o.geometry.attributes.uv)lashes=o;});
  const fits=[];
  if(head&&lashes&&eyes.every(Boolean)){
    const {position,uv}=lashes.geometry.attributes;
    const deltas=lashes.geometry.morphAttributes.position??[];
    root.updateWorldMatrix(true,true);
    const v=new Vector3(),p=new Vector3(),q=new Vector3();
    const centres=eyes.map(e=>e.getWorldPosition(new Vector3()));
    for(let k=0;k<4;k++){
      const centre=centres[k>>1],A=new Matrix3().multiplyScalar(0);
      const offsets=deltas.map(()=>new Vector3()),rest=new Vector3();
      for(let i=0;i+1<position.count;i+=2){
        if(uv.getY(i)>.051)continue;
        p.fromBufferAttribute(position,i);q.fromBufferAttribute(position,i+1);
        // The two rows have different shaft diameters (110 and 50 µm).
        if(Math.abs(p.distanceTo(q)-(k%2?.00005:.00011))>.000013)continue;
        p.lerp(q,.5).sub(centre).multiplyScalar(1000);
        if(Math.abs(p.x)>10.8||Math.abs(p.y)>7||p.z<4||p.z>16)continue;
        const x=p.x*.1;
        v.set(1,x,x*x);
        for(let j=0;j<9;j++)A.elements[j]+=v.getComponent(j%3)*v.getComponent(Math.floor(j/3));
        rest.addScaledVector(v,p.y+(k%2?.15:-.15));
        offsets.forEach((offset,j)=>offset.addScaledVector(v,1000*deltas[j].getY(i)));
      }
      if(A.determinant()<.01)continue;
      A.invert();
      rest.applyMatrix3(A);
      offsets.forEach(offset=>offset.applyMatrix3(A));
      fits.push({edge:edges[k],rest,offsets});
    }
  }
  function update(){
    if(head)inverse.copy(head.matrixWorld).invert();
    for(const {edge,rest,offsets} of fits){
      edge.copy(rest);
      for(let i=0;i<offsets.length;i++){
        const w=lashes.morphTargetInfluences[i];
        if(w)edge.addScaledVector(offsets[i],w);
      }
    }
  }
  return {uniforms,update};
}
