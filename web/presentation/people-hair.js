import {createHairMotion} from './people-hair-motion.js';
import {
  BufferAttribute,DataTexture,DoubleSide,InstancedBufferAttribute,InstancedBufferGeometry,MathUtils,
  Matrix4,Mesh,MeshDepthMaterial,RGBAIntegerFormat,ShaderMaterial,UniformsLib,UniformsUtils,
  UnsignedShortType,Vector3,
} from 'three';

// Only a directional shadow camera should enable this additional layer.
export const peopleHairShadowLayer=30;
const drapeGLSL=/* glsl */`
uniform vec3 skull,bend,swing;
uniform mat4 shoulders,leftArm,rightArm;
vec3 drapeHair(vec3 p){
  // The root rides the Head bone. Ends resting on the jacket follow the
  // upper spine instead of swinging through a moving shoulder.
  float depth=skull.y-p.y;
  float drape=smoothstep(.044,.157,depth);
  float outer=smoothstep(.084,.15,abs(p.x-skull.x));
  // Leave room for the strap and deltoid. The tips on the outer edge
  // follow the upper arm as it swings past the chest.
  float front=smoothstep(-.018,.016,p.z-skull.z);
  p.z+=smoothstep(.085,.213,depth)*mix(-.004,.012+.013*outer,front);
  // Only free lengths move. Neighbouring fibres follow the same mode,
  // with the outer bundles releasing earlier as they leave the shoulder.
  float loose=smoothstep(.018,.182,depth);
  float tip=smoothstep(.128-.046*outer,.32,depth);
  vec3 flow=mix(bend,swing,tip)*loose;
  // Strands on the chest can lift and fan out, but rearward drag must
  // not pull them through the strap. Conversely the back resists braking.
  float side=sign(p.x-skull.x);
  float forward=2.*front-1.;
  float press=max(0.,-flow.z*forward);
  flow.z+=.93*forward*press;
  flow.x+=side*press*(.32+.34*outer);
  flow.x*=mix(1.,.22,step(flow.x*side,0.)*(1.-outer));
  flow.y=max(flow.y,-.003)+.31*press+.14*abs(flow.z);
  p+=flow;
  vec4 q=vec4(p,1.);
  vec3 arm=((p.x>skull.x?leftArm:rightArm)*q).xyz;
  vec3 rest=mix((shoulders*q).xyz,arm,outer*smoothstep(.115,.21,depth));
  return mix(p,rest,drape);
}`;

// Lead stores one curve per lock in a normalized u16 accessor. Keep the
// original precision, and share a single strip of 2 * nodes vertices. The
// order of the curves in the GLB is already a fair sample at every LOD.
const vertexShader=/* glsl */`
uniform highp usampler2D curves;
uniform highp sampler2D faceDepth;
uniform mat4 faceProjection;
uniform float faceBlend,shadowRange;
// Integrate light through the unresolved thickness of a bundle. Use
// the moving shadow proxy only as an entry surface. A lock 0.3 mm
// behind its own card must not abruptly turn black.
float hairTransmission(vec3 p,float open){
  if(faceBlend<=0.)return 1.;
  vec3 q=(faceProjection*modelMatrix*vec4(p,1.)).xyz*.5+.5;
  float edge=max(max(abs(q.x-.5),abs(q.y-.5)),abs(q.z-.5));
  if(edge>=.495)return 1.;
  vec2 texel=q.xy*vec2(textureSize(faceDepth,0))-.5;
  ivec2 ij=ivec2(floor(texel));
  vec2 w=fract(texel);
  vec4 first=vec4(texelFetch(faceDepth,ij,0).r,texelFetch(faceDepth,ij+ivec2(1,0),0).r,
                  texelFetch(faceDepth,ij+ivec2(0,1),0).r,texelFetch(faceDepth,ij+ivec2(1),0).r);
  vec4 path=max(vec4(0.),(q.z-first)*shadowRange-.0013);
  vec4 direct=exp(-path*mix(238.,56.,open));
  vec2 pair=mix(direct.xz,direct.yw,w.x);
  return mix(1.,mix(pair.x,pair.y,w.y),faceBlend*(1.-smoothstep(.41,.495,edge)));
}
${drapeGLSL}
uniform vec3 corner;
uniform float span,widthScale,softAge,split;
uniform int nodes,cuts;
attribute vec4 dye;
#ifdef PEOPLE_STRAND_FILTER
  uniform float focalPixels;
  varying vec2 strandSpan;
#endif
varying vec3 strand,viewRay,outward,colour;
varying float exposure,tilt,veil;
vec4 sampleCurve(int k){
  int i=gl_InstanceID*nodes+clamp(k,0,nodes-1);
  vec4 q=vec4(texelFetch(curves,ivec2(i%1024,i/1024),0))/65535.;
  vec3 p=drapeHair(corner+span*q.xyz);
  return vec4(p,q.w);
}
void main(){
  // The authored guide can span 20 mm per edge. A piecewise linear
  // strip makes an isolated strand read as wire. Sample the *draped*
  // guides as a C1 quadratic B-spline with analytic tangent. Reflect
  // the missing end controls to interpolate both root and tip exactly.
  // Two short, independently tapered fibres reuse the guide. The three
  // strips share their bends, palette, tissue anchors and wind response.
  int vertex=gl_VertexID/2;
  int lane=vertex/80;
  float curve=float(vertex%80)/float(cuts);
  int k=int(floor(curve+.5));
  float t=curve/float(nodes-1);
  vec4 p=sampleCurve(k);
  vec4 before=sampleCurve(k-1),after=sampleCurve(k+1);
  if(k==0)before.xyz=2.*p.xyz-after.xyz;
  if(k==nodes-1)after.xyz=2.*p.xyz-before.xyz;
  float u=curve-float(k)+.5;
  vec3 incoming=p.xyz-before.xyz,outgoing=after.xyz-p.xyz;
  vec3 d=mix(incoming,outgoing,u);
  vec2 w=.5*vec2((1.-u)*(1.-u),u*u);
  if(nodes==20)p.xyz+=w.y*outgoing-w.x*incoming;
  exposure=p.w+dot(w,vec2(before.w,after.w)-p.w);
  vec3 tangent=d*inversesqrt(max(dot(d,d),1.e-14));
  vec2 seed=fract((float(gl_InstanceID)+.5)*vec2(.618034,.414214));
  float share=split*(1.-smoothstep(1.7,4.,curve));
  float weight=1.-share;
  if(lane!=0){
    float hand=lane==1?-1.:1.;
    seed=fract(seed+hand*vec2(.3703,.2871));
    // Let the fibres part along the scalp tangent, fan out over an
    // arc and rejoin C1. Reduce the span on short and vellus guides.
    vec3 n=p.xyz-skull;
    vec3 across=cross(n,tangent);
    across*=inversesqrt(max(1.e-12,dot(across,across)));
    float arc=sin(.78539816*curve),slope=.78539816*sin(1.57079633*curve);
    float lengthM=max(.001,length(d));
    float rise=smoothstep(.002,.016,lengthM)*(.00054+.00101*seed.x);
    float foot=.00007+.00011*seed.y;
    float fade=1.-smoothstep(2.,4.,curve);
    p.xyz+=hand*across*(foot*fade+rise*arc*arc);
    tangent=normalize(tangent+hand*across*(rise*slope/lengthM));
    weight=share*.5;
  }
  float loose=smoothstep(.04,.52,exposure);
  veil=hairTransmission(p.xyz,loose);
  vec3 v=(modelViewMatrix*vec4(p.xyz,1.)).xyz;
  vec3 line=mat3(modelViewMatrix)*tangent;
  vec3 side=cross(line,v);
  side*=inversesqrt(max(dot(side,side),1.e-14));
  float signSide=(gl_VertexID%2==0)?-1.:1.;
  // Instance order is a stable prefix at every distance. Vary cuticle
  // angle and pigment by lock, independently of camera and animation.
  tilt=.045+.036*seed.y;
  float root=smoothstep(0.,nodes==20?.086:.32,t);
  float heel=nodes==20?mix(.86,.43,smoothstep(.03,.34,exposure)):.43;
  float taper=mix(heel+.19*(seed.x-.5),1.,root)*(1.-.81*smoothstep(.71,1.,t));
  // Buried bundles stand for multiple hairs. Individual flyaways do not.
  // Individual hairs emerge from the dense bundle gradually. In the
  // sparse outer layer target a single fibre rather than a full card.
  float isolated=smoothstep(.035,.46,exposure);
  taper*=1.-.76*isolated;
  float radius=.00015*dye.a*widthScale*taper*weight*length(modelViewMatrix[0].xyz);
  #ifdef PEOPLE_CORE
    // Let sparse partings, individual flyaways and free lengths pass.
    // Only shade the compact core where the native sky cone closes.
    radius*=(1.-smoothstep(.012,.19,exposure))*(1.-smoothstep(5.,9.,curve));
  #endif
  #ifdef PEOPLE_STRAND_FILTER
    // Cover some of the neighbouring pixel on long, isolated locks.
    // Keep the true half-width for integrating the optical footprint.
    float magnification=focalPixels/max(.001,(projectionMatrix*vec4(v,1.)).w);
    float halfWidth=radius*magnification;
    // Even a 40 µm flyaway covers a complete pixel footprint. Clipping
    // this skirt to the physical diameter produces dotted silhouettes.
    float skirt=.48*smoothstep(0.,.04,halfWidth);
    strandSpan=vec2(signSide*(halfWidth+skirt),halfWidth);
    radius+=skirt/max(.001,magnification);
  #endif
  gl_Position=projectionMatrix*vec4(v+side*radius*signSide,1.);
  strand=line;
  viewRay=-v;
  outward=normalMatrix*(p.xyz-skull);
  float fade=softAge*softAge;
  float silver=.19*fade+.68*smoothstep(seed.x,seed.x+.54,.92*fade);
  vec3 pigment=mix(dye.rgb*dye.rgb,vec3(.25,.235,.213)*(.75+.4*seed.y),silver);
  colour=pigment*(.79+.16*root+.26*t*t);
}`;

const fragmentShader=/* glsl */`
#include <common>
#include <lights_pars_begin>
varying vec3 strand,viewRay,outward,colour;
varying vec2 strandSpan;
varying float exposure,tilt,veil;
uniform vec3 faceDirectionWorld;
vec3 fibreLight(vec3 t,vec3 v,vec3 n,vec3 l){
  float sl=clamp(dot(t,l),-1.,1.);
  float nl=dot(n,l);
  float lv=dot(l,v);
  // Longitudinal lobes about the tangent's normal plane. Normalize
  // the half vector so a backlight cannot turn the whole lock white.
  float h=(sl+dot(t,v))*inversesqrt(max(.001,2.+2.*lv));
  float reflection=h+tilt;
  float scatter=h-1.6*tilt;
  float primary=exp(-59.*reflection*reflection);
  float secondary=exp(-18.*scatter*scatter);
  float diffuse=sqrt(max(0.,1.-sl*sl))*max(.08,.51+.49*nl);
  float rim=max(0.,-lv);
  // Secondary, pigment-filtered scattering survives where the sharp
  // cuticle glint cannot. Other directional lights have their own path.
  float direct=dot(l,mat3(viewMatrix)*faceDirectionWorld)>.99999?veil:1.;
  float broad=.25+.75*direct;
  return colour*diffuse*RECIPROCAL_PI*broad+
    (vec3(.038)*primary*direct+colour*.19*secondary*broad)*smoothstep(-.36,.62,nl)+
    sqrt(colour)*.105*rim*rim*broad;
}
void main(){
  // Integrate the strip across a one-pixel footprint. A subpixel tip
  // cannot occlude more light than its diameter. The narrow skirt
  // keeps this positive at the edge, allowing early depth rejection.
  float opacity=min(2.*strandSpan.y,clamp(strandSpan.y+.5-abs(strandSpan.x),0.,1.));
  #ifdef PEOPLE_CORE
    opacity*=.61;
  #endif
  vec3 t=normalize(strand),v=normalize(viewRay),n=normalize(outward);
  #ifdef NADIR_DAYLIGHT
    vec3 vis=peopleVisibility(viewRay);
    vec3 fill=PI*dayAmbient(n*mat3(viewMatrix),vis);
    vec3 light=PI*dayBeam*vis.r*fibreLight(t,v,n,mat3(viewMatrix)*sun);
  #else
    vec3 fill=ambientLightColor;
    #if NUM_HEMI_LIGHTS > 0
      for(int i=0;i<NUM_HEMI_LIGHTS;i++)fill+=getHemisphereLightIrradiance(hemisphereLights[i],n);
    #endif
    vec3 light=vec3(0.);
    #if NUM_DIR_LIGHTS > 0
      for(int i=0;i<NUM_DIR_LIGHTS;i++)
        light+=directionalLights[i].color*fibreLight(t,v,n,directionalLights[i].direction);
    #endif
  #endif
  float open=sqrt(max(exposure,0.));
  gl_FragColor=vec4(colour*fill*RECIPROCAL_PI*(.32+.68*open)+light*(.13+.87*open),opacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// A few long locks in a lead export grow from the temples then curl
// across the underside of the jaw. Redirect the inward component down
// the side of the neck, conserving each segment's length. Work on the
// upload copy only, leaving the GLB and its exposure samples untouched.
function clearJaw(texels,set,skull,count){
  const step=set.grand/65535;
  const x=(skull.x-set.de[0])/step,y=(skull.y-set.de[1])/step,z=(skull.z-set.de[2])/step;
  const stride=4*set.noeuds;
  for(let root=0;root<count*stride;root+=stride){
    if(texels[root+1]<y)continue;
    let start=0;
    for(let i=root+4;i<root+stride;i+=4){
      const depth=(y-texels[i+1])*step;
      if(depth<0)start=i;
      if(start&&depth>.015&&depth<.10&&Math.abs(texels[i]-x)*step<.05&&(texels[i+2]-z)*step>.042){
        // Keep the side where the lock reached the cheek. Resolve the
        // remaining lengths along a tangent curving back toward the nape.
        const side=Math.sign(texels[start]-x);
        let px=texels[start],py=texels[start+1],pz=texels[start+2];
        for(let j=start+4;j<root+stride;j+=4){
          const length=Math.hypot(texels[j]-px,texels[j+1]-py,texels[j+2]-pz);
          px=texels[j];py=texels[j+1];pz=texels[j+2];
          const dx=(x+side*.073/step-texels[j-4])*step*25;
          const dz=(z+.008/step-texels[j-2])*step*21;
          const down=length/Math.hypot(dx,1,dz);
          texels[j]=Math.round(texels[j-4]+down*dx);
          texels[j+1]=Math.round(Math.max(0,texels[j-3]-down));
          texels[j+2]=Math.round(texels[j-2]+down*dz);
        }
        break;
      }
    }
  }
}

function makeSet(set,points,teintes,pose){
  const count=teintes.count,nodes=set.noeuds;
  if(![5,20].includes(nodes)||!count||count>24000||points.count!==nodes*count||
    points.isInterleavedBufferAttribute||teintes.isInterleavedBufferAttribute||
    !points.normalized||!teintes.normalized||points.itemSize!==4||teintes.itemSize!==4||
    !(points.array instanceof Uint16Array)||!(teintes.array instanceof Uint8Array)||
    !(set.grand>0)||!(set.vaut>0)||!Array.isArray(set.de)||set.de.length!==3||!set.de.every(Number.isFinite))
    throw new Error('Invalid People lead hair accessors');
  const rows=Math.ceil(points.count/1024),texels=new Uint16Array(1024*rows*4);
  texels.set(points.array);
  if(nodes===20)clearJaw(texels,set,pose.skull.value,count);
  const texture=new DataTexture(texels,1024,rows,RGBAIntegerFormat,UnsignedShortType);
  texture.needsUpdate=true;
  const g=new InstancedBufferGeometry(),indices=[];
  for(let i=0;i<2*(nodes-1);i+=2)indices.push(i,i+1,i+2,i+1,i+3,i+2);
  g.setIndex(indices);
  g.setAttribute('dye',new InstancedBufferAttribute(teintes.array,4,true));
  // Reuse a single denser strip across portrait distances. The light
  // pass stays at its original budget and uses the same knot positions.
  let portrait;
  // The longest strip fits in 80 samples (19*4+1). Each optional
  // root strip ends at node 4 and lives in a separate index window.
  // No extra texture, per-frame allocation or draw call.
  const fraction=Math.min(2/3,Math.max(0,1-1/set.vaut));
  const ranges=[];
  function geometry(cuts){
    if(cuts===1)return g;
    if(!portrait){
      const samples=[];
      for(let c=2;c<=4;c++){
        const start=samples.length;
        const strip=(first,n)=>{
          for(let i=2*first;i<2*(first+n*c);i+=2)samples.push(i,i+1,i+2,i+1,i+3,i+2);
        };
        strip(0,nodes-1);
        if(fraction>0){strip(80,4);strip(160,4);}
        ranges[c]=[start,samples.length-start];
      }
      portrait=new InstancedBufferGeometry();
      portrait.setIndex(samples);
      portrait.setAttribute('dye',g.getAttribute('dye'));
    }
    portrait.setDrawRange(...ranges[cuts]);
    return portrait;
  }
  const uniforms={...UniformsUtils.clone(UniformsLib.lights),cuts:{value:1},curves:{value:texture},
    corner:{value:new Vector3().fromArray(set.de)},span:{value:set.grand},nodes:{value:nodes},
    widthScale:{value:1},split:{value:0},focalPixels:{value:1},...pose,faceBlend:{value:0},faceDepth:{value:null},
    faceProjection:{value:new Matrix4()},faceDirectionWorld:{value:new Vector3()},shadowRange:{value:0}};
  const material=new ShaderMaterial({uniforms,vertexShader,fragmentShader,side:DoubleSide,lights:true,
    defines:{PEOPLE_STRAND_FILTER:1},transparent:true,forceSinglePass:true,depthWrite:true});
  const mesh=new Mesh(g,material);
  mesh.name='People strands '+nodes;
  // Resolve the compact hair mass before the nearest subpixel fibres
  // take depth. A small fair sample from the same GLB, integrated by
  // transmittance, prevents the skull outline showing through the crown.
  let core;
  if(nodes===20&&fraction>0){
    const base=new InstancedBufferGeometry();
    base.setIndex(indices.slice(0,9*6));
    const n=base.instanceCount=Math.min(count,3072);
    base.setAttribute('dye',g.getAttribute('dye'));
    const fill=new ShaderMaterial({vertexShader,fragmentShader,side:DoubleSide,lights:true,
      uniforms:{...uniforms,cuts:{value:1},split:{value:0},widthScale:{value:0}},
      defines:{PEOPLE_STRAND_FILTER:1,PEOPLE_CORE:1},transparent:true,forceSinglePass:true,depthWrite:false});
    core=new Mesh(base,fill);
    core.frustumCulled=false;
    core.name='People follicle groups';
    mesh.add(core);
  }
  // At portrait scale a ribbon's rectangular edge projects a false
  // sawtooth onto the forehead. Take a stable prefix of the actual
  // follicles in the face map, preserving their integrated coverage.
  // This shadow pass only writes depth and never reads its own target.
  mesh.faceShadow=receivers=>{
    const shadow=new InstancedBufferGeometry();
    shadow.setIndex(indices);
    const n=shadow.instanceCount=Math.min(count,3072);
    shadow.setAttribute('dye',new InstancedBufferAttribute(teintes.array.subarray(0,n*4),4,true));
    const depth=new ShaderMaterial({side:DoubleSide,colorWrite:false,
      uniforms:{...uniforms,cuts:{value:1},split:{value:0},widthScale:{value:set.vaut*count/n}},
      vertexShader:vertexShader.replace('veil=hairTransmission(p.xyz,loose);','veil=1.;'),
      fragmentShader:'void main(){gl_FragColor=vec4(0.);}'});
    // Both layers receive the same local light. Leave the depth-only
    // copy independent of the map it is about to write.
    if(receivers){
      Object.assign(uniforms,receivers);
      if(core)Object.assign(core.material.uniforms,receivers);
    }
    return new Mesh(shadow,depth);
  };
  mesh.frustumCulled=false; // positions live in the lookup texture
  mesh.visible=false;
  return {mesh,update(pixels,focalPixels){
    uniforms.focalPixels.value=focalPixels;
    const drawn=Math.min(count,Math.ceil(pixels*(nodes===20?22:34)));
    const cuts=nodes===20?(pixels>1400?4:pixels>700?3:pixels>310?2:1):1;
    uniforms.cuts.value=cuts;
    uniforms.split.value=cuts>1?fraction*MathUtils.smoothstep(pixels,310,650):0;
    if(core){
      core.visible=pixels>170;
      core.material.uniforms.widthScale.value=set.vaut*count/core.geometry.instanceCount*
        MathUtils.smoothstep(pixels,170,306);
      core.renderOrder=mesh.renderOrder-1;
    }
    mesh.geometry=geometry(cuts);
    mesh.geometry.instanceCount=drawn;
    uniforms.widthScale.value=set.vaut*count/drawn;
  },dispose(){
    mesh.removeFromParent();
    if(core){core.geometry.dispose();core.material.dispose();}
    portrait?.dispose();
    g.dispose();
    texture.dispose();
    material.dispose();
  }};
}

// GLTFLoader resolves accessors referenced only through extras on demand.
// Ribbons remain visible while the data loads, on stage models without
// curves, and below the size at which the curves can be resolved.
export function createPeopleHair(gltf,softAge={value:0},groups){
  const ribbons=gltf.scene.getObjectByName('hair');
  const embedded=ribbons?.userData.this?.meches;
  const sets=embedded??(ribbons&&groups);
  if(!sets?.length)return {ready:Promise.resolve(),update(){},dispose(){}};
  const visible=ribbons.visible,head=ribbons.parent;
  const skull=ribbons.position.clone().negate(),centre=new Vector3();
  const motion=createHairMotion();
  const inverse=new Matrix4(),pose={softAge,skull:{value:skull},bend:{value:motion.bend},swing:{value:motion.swing}};
  ribbons.updateWorldMatrix(true,false);
  const links=[['shoulders','Spine3'],['leftArm','LeftArm'],['rightArm','RightArm']].map(([key,name])=>{
    const bone=gltf.scene.getObjectByName(name)??gltf.scene.getObjectByName('Spine3')??head;
    bone.updateWorldMatrix(true,false);
    const bind=bone.matrixWorld.clone().invert().multiply(ribbons.matrixWorld);
    const matrix=new Matrix4();
    pose[key]={value:matrix};
    return {bone,bind,matrix};
  });
  const layers=[];
  // The generated ribbons carry the same bundle silhouette. Reuse their
  // buffers in the shadow pass only, including the shoulder deformation.
  const proxy=new Mesh(ribbons.geometry,ribbons.material);
  proxy.name='People hair shadow';
  proxy.layers.set(peopleHairShadowLayer);
  proxy.castShadow=true;
  proxy.frustumCulled=false;
  proxy.customDepthMaterial=new MeshDepthMaterial();
  const original=ribbons.material,depth=ribbons.customDepthMaterial;
  const distant=original.clone();
  function deform(shader){
    Object.assign(shader.uniforms,pose);
    shader.vertexShader=drapeGLSL+'\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','vec3 transformed=drapeHair(position);');
  }
  proxy.customDepthMaterial.onBeforeCompile=deform;
  // Match the mean pigment of the resolved fibres on the distant cards.
  distant.onBeforeCompile=shader=>{
    deform(shader);
    shader.fragmentShader='uniform float softAge;\n'+shader.fragmentShader.replace(
      '#include <color_fragment>',`#include <color_fragment>
      float fade=softAge*softAge;
      float greyFraction=.19*fade+.68*max(0.,.92*fade-.27);
      float shade=clamp(sqrt(diffuseColor.r*12.),.48,1.25);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.237,.223,.202)*shade,greyFraction);`);
  };
  function attach(mesh){
    mesh.matrix.copy(ribbons.matrix);
    mesh.matrixAutoUpdate=false;
    mesh.visible=false;
    mesh.renderOrder=ribbons.renderOrder;
    head.add(mesh);
  }
  let disposed=false,near=false;
  const read=id=>gltf.parser.getDependency('accessor',id);
  function source(set){
    if(embedded)return Promise.all([read(set.points),read(set.teintes)]);
    // Use the very same normalized controls as a Lead accessor. JPEG
    // lengths are arbitrary, so an aligned Uint16 view is not guaranteed.
    const bytes=set.points;
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const points=new Uint16Array(bytes.length/2);
    for(let i=0;i<points.length;i++)points[i]=view.getUint16(2*i,true);
    return [new BufferAttribute(points,4,true),new BufferAttribute(Uint8Array.from(set.teintes),4,true)];
  }
  const ready=Promise.all(sets.map(source)).then(data=>{
    if(disposed)return;
    for(const [i,[points,colours]] of data.entries()){
      // Do not retain the JPEG buffer through a subarray of the companion.
      const {noeuds,de,grand,vaut}=sets[i];
      const layer=makeSet({noeuds,de,grand,vaut},points,colours,pose);
      attach(layer.mesh);
      layers.push(layer);
    }
    attach(proxy);
    ribbons.material=distant;
    ribbons.customDepthMaterial=proxy.customDepthMaterial;
  }).catch(error=>{
    dispose();
    throw error;
  });
  function update(camera,viewportHeight,seconds=0){
    if(disposed||!layers.length)return;
    camera.updateWorldMatrix(true,false);
    ribbons.updateWorldMatrix(true,false);
    centre.setFromMatrixPosition(head.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    const depth=camera.isOrthographicCamera?1:-centre.z;
    const scale=centre.setFromMatrixScale(head.matrixWorld).y;
    const focalPixels=.5*viewportHeight*camera.projectionMatrix.elements[5];
    const pixels=.22*scale*focalPixels/depth;
    near=visible&&pixels>(near?64:80);
    ribbons.visible=visible&&!near;
    proxy.visible=near&&ribbons.castShadow;
    if(visible){
      motion.update(head,seconds);
      inverse.copy(ribbons.matrixWorld).invert();
      for(const {bone,bind,matrix} of links){
        bone.updateWorldMatrix(true,false);
        matrix.copy(inverse).multiply(bone.matrixWorld).multiply(bind);
      }
    }
    for(const layer of layers){
      layer.mesh.visible=near;
      if(near)layer.update(pixels,focalPixels);
    }
  }
  function dispose(){
    if(disposed)return;
    disposed=true;
    ribbons.visible=visible;
    ribbons.material=original;
    ribbons.customDepthMaterial=depth;
    distant.dispose();
    proxy.removeFromParent();
    proxy.customDepthMaterial.dispose();
    for(const layer of layers)layer.dispose();
  }
  return {ready,update,dispose};
}
