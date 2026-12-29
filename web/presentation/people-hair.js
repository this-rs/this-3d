import {hairline} from './people-hairline.js';
import {createHairMotion} from './people-hair-motion.js';
import {
  DataTexture,DoubleSide,InstancedBufferAttribute,InstancedBufferGeometry,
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
${drapeGLSL}
uniform vec3 corner;
uniform float span,widthScale,softAge;
uniform int nodes;
attribute vec4 dye;
#ifdef PEOPLE_HAIR_DEPTH
  varying vec2 vHighPrecisionZW;
#endif
varying vec3 strand,viewRay,outward,colour;
varying float exposure,tilt;
#ifdef PEOPLE_FINE
  varying vec2 coverage;
#endif
uniform float viewportHeight;
vec4 sampleCurve(int k){
  int i=gl_InstanceID*nodes+clamp(k,0,nodes-1);
  vec4 q=vec4(texelFetch(curves,ivec2(i%1024,i/1024),0))/65535.;
  vec3 p=drapeHair(corner+span*q.xyz);
  return vec4(p,q.w);
}
void main(){
  int k=gl_VertexID/2;
  float t=float(k)/float(nodes-1);
  vec4 p=sampleCurve(k);
  vec4 before=sampleCurve(k-1),after=sampleCurve(k+1);
  vec3 d=after.xyz-before.xyz;
  // Reuse the tangent samples to soften polygonal bends on loose lengths.
  // Never move the follicle or the end, or pull tight curls into the scalp.
  exposure=dot(vec3(before.w,p.w,after.w),vec3(.18,.64,.18));
  float loose=smoothstep(.04,.52,exposure);
  if(nodes==20&&k>0&&k<nodes-1){
    // Long guides can turn sharply at the very first sample above the
    // crown. Round it too, preserving the lift of short, fine roots.
    float freeBend=k==1?smoothstep(.0001,.0009,dot(d,d)):1.;
    p.xyz+=(before.xyz+after.xyz-2.*p.xyz)*(.07+.24*loose)*freeBend;
  }
  vec3 tangent=d*inversesqrt(max(dot(d,d),1.e-14));
  vec3 v=(modelViewMatrix*vec4(p.xyz,1.)).xyz;
  vec3 line=mat3(modelViewMatrix)*tangent;
  vec3 side=cross(line,isOrthographic?vec3(0.,0.,-1.):v);
  side*=inversesqrt(max(dot(side,side),1.e-14));
  float signSide=(gl_VertexID%2==0)?-1.:1.;
  // Instance order is a stable prefix at every distance. Vary cuticle
  // angle and pigment by lock, independently of camera and animation.
  vec2 seed=fract((float(gl_InstanceID)+.5)*vec2(.618034,.414214));
  tilt=.045+.036*seed.y;
  float root=smoothstep(0.,nodes==20?.086:.32,t);
  float taper=mix(.31+.24*seed.x,1.,root)*(1.-.81*smoothstep(.71,1.,t));
  // Buried bundles stand for multiple hairs. Individual flyaways do not.
  taper*=1.-.55*loose;
  float radius=.00015*dye.a*widthScale*taper*length(modelViewMatrix[0].xyz);
  #ifdef PEOPLE_FINE
    // Integrate a subpixel hair across neighbouring pixels. A wider strip
    // with conserved opacity keeps dark isolated samples off the skin.
    float pixel=2.*(isOrthographic?1.:-v.z)/(viewportHeight*projectionMatrix[1][1]);
    float footprint=max(radius,pixel);
    coverage=vec2(signSide,radius/footprint);
    radius=footprint;
  #endif
  gl_Position=projectionMatrix*vec4(v+side*radius*signSide,1.);
  #ifdef PEOPLE_HAIR_DEPTH
    vHighPrecisionZW=gl_Position.zw;
  #else
  strand=line;
  viewRay=-v;
  outward=normalMatrix*(p.xyz-skull);
  float fade=softAge*softAge;
  float silver=.19*fade+.68*smoothstep(seed.x,seed.x+.54,.92*fade);
  vec3 pigment=mix(dye.rgb*dye.rgb,vec3(.25,.235,.213)*(.75+.4*seed.y),silver);
  colour=pigment*(.79+.16*root+.26*t*t);
  #endif
}`;

const fragmentShader=/* glsl */`
#include <common>
#include <lights_pars_begin>
varying vec3 strand,viewRay,outward,colour;
varying float exposure,tilt;
#ifdef PEOPLE_FINE
  varying vec2 coverage;
#endif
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
  return colour*diffuse*RECIPROCAL_PI+
    (vec3(.038)*primary+colour*.19*secondary)*smoothstep(-.36,.62,nl)+
    sqrt(colour)*.105*rim*rim;
}
void main(){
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
  gl_FragColor=vec4(colour*fill*RECIPROCAL_PI*(.32+.68*open)+light*(.13+.87*open),1.);
  #ifdef PEOPLE_FINE
    gl_FragColor.a=coverage.y*(1.-abs(coverage.x));
  #endif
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

// Spend more of each exposed guide's twenty samples where it turns
// over the crown. A cubic B-spline rounds the wire-like corners without
// increasing the draw count or changing the endpoints of the fibre.
function roundCrown(texels,set,skull,count){
  const step=set.grand/65535,top=(skull.y+.157-set.de[1])/step;
  const guide=new Uint16Array(80);
  for(let root=0;root<count*80;root+=80){
    let high=false;
    for(let i=root+4;i<root+48;i+=4){
      if(texels[i+1]>top||texels[i+3]>34000){high=true;break;}
    }
    if(!high||texels[root+1]<(skull.y+.055-set.de[1])/step)continue;
    guide.set(texels.subarray(root,root+80));
    // Suppress isolated peaks gradually, keeping variation in height.
    for(let i=5;i<77;i+=4){
      const excess=Math.max(0,guide[i]-top);
      guide[i]-=Math.round(.48*excess*excess/(excess+.004/step));
    }
    for(let k=1;k<19;k++){
      const t=k*(.55+.45*k/19),i=Math.floor(t),u=t-i,v=1-u;
      const a=v*v*v,b=4-6*u*u+3*u*u*u,c=4-6*v*v+3*v*v*v,d=u*u*u;
      for(let j=0;j<4;j++){
        const s=i*4+j;
        texels[root+4*k+j]=Math.round((a*guide[i?s-4:j]+b*guide[s]+
          c*guide[s+4]+d*guide[s+8])/6);
      }
    }
  }
}

function makeSet(set,points,teintes,pose,fine=false){
  const count=teintes.count,nodes=set.noeuds;
  if(![5,20].includes(nodes)||!count||count>24000||points.count!==nodes*count||
    points.isInterleavedBufferAttribute||teintes.isInterleavedBufferAttribute||
    !points.normalized||!teintes.normalized||points.itemSize!==4||teintes.itemSize!==4||
    !(points.array instanceof Uint16Array)||!(teintes.array instanceof Uint8Array)||
    !(set.grand>0)||!(set.vaut>0)||!Array.isArray(set.de)||set.de.length!==3||!set.de.every(Number.isFinite))
    throw new Error('Invalid People lead hair accessors');
  const rows=Math.ceil(points.count/1024),texels=new Uint16Array(1024*rows*4);
  texels.set(points.array);
  if(nodes===20){
    roundCrown(texels,set,pose.skull.value,count);
    clearJaw(texels,set,pose.skull.value,count);
  }
  const texture=new DataTexture(texels,1024,rows,RGBAIntegerFormat,UnsignedShortType);
  texture.needsUpdate=true;
  const g=new InstancedBufferGeometry(),indices=[];
  for(let i=0;i<2*(nodes-1);i+=2)indices.push(i,i+1,i+2,i+1,i+3,i+2);
  g.setIndex(indices);
  g.setAttribute('dye',new InstancedBufferAttribute(teintes.array,4,true));
  const uniforms={...UniformsUtils.clone(UniformsLib.lights),curves:{value:texture},
    corner:{value:new Vector3().fromArray(set.de)},span:{value:set.grand},nodes:{value:nodes},
    widthScale:{value:1},viewportHeight:{value:1},...pose};
  const material=new ShaderMaterial({uniforms,vertexShader,fragmentShader,side:DoubleSide,lights:true});
  const mesh=new Mesh(g,material);
  if(fine){
    material.transparent=true;
    material.depthWrite=false;
    material.forceSinglePass=true;
    material.defines.PEOPLE_FINE=1;
  }
  mesh.name=fine?'People hairline':'People strands '+nodes;
  mesh.frustumCulled=false; // positions live in the lookup texture
  mesh.visible=false;
  return {mesh,update(pixels,height){
    uniforms.viewportHeight.value=height;
    const drawn=Math.min(count,Math.ceil(pixels*(fine?5:nodes===20?22:34)));
    g.instanceCount=drawn;
    uniforms.widthScale.value=set.vaut*(fine?Math.min(1.6,count/drawn):count/drawn);
  },dispose(){
    mesh.removeFromParent();
    g.dispose();
    texture.dispose();
    material.dispose();
  }};
}

// GLTFLoader resolves accessors referenced only through extras on demand.
// Ribbons remain visible while the data loads, on stage models without
// curves, and below the size at which the curves can be resolved.
export function createPeopleHair(gltf,softAge={value:0}){
  const ribbons=gltf.scene.getObjectByName('hair');
  const sets=ribbons?.userData.this?.meches;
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
  // Fall back to the authored ribbons for mixed grooms and distant LODs.
  const proxy=new Mesh(ribbons.geometry,ribbons.material);
  proxy.name='People hair shadow';
  proxy.layers.set(peopleHairShadowLayer);
  proxy.castShadow=true;
  proxy.frustumCulled=false;
  proxy.customDepthMaterial=new MeshDepthMaterial();
  const ribbonDepth=proxy.customDepthMaterial;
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
  const ready=Promise.all(sets.map(set=>Promise.all([read(set.points),read(set.teintes)]))).then(data=>{
    if(disposed)return;
    for(const [i,[points,colours]] of data.entries()){
      const layer=makeSet(sets[i],points,colours,pose);
      attach(layer.mesh);
      layers.push(layer);
    }
    if(sets.length===1&&sets[0].noeuds===20){
      const layer=layers[0].mesh;
      // Use the same curves in the local sun pass, within the original
      // triangle budget. Broad ribbon ends cast sawteeth on the forehead.
      const count=Math.floor((ribbons.geometry.index?.count??0)/layer.geometry.index.count);
      if(count){
        const geometry=new InstancedBufferGeometry();
        geometry.setIndex(layer.geometry.index);
        geometry.setAttribute('dye',layer.geometry.attributes.dye);
        geometry.instanceCount=Math.min(count,data[0][1].count);
        proxy.geometry=geometry;
        proxy.customDepthMaterial=new MeshDepthMaterial({side:DoubleSide});
        // Preserve the bulk of each bundle while leaving gaps for light
        // between the exposed guides. Keep shadow width independent of LOD.
        const scale=sets[0].vaut*data[0][1].count/geometry.instanceCount;
        proxy.customDepthMaterial.onBeforeCompile=shader=>{
          const {curves,corner,span,nodes}=layer.material.uniforms;
          Object.assign(shader.uniforms,pose,{curves,corner,span,nodes,widthScale:{value:.64*scale}});
          shader.vertexShader='#define PEOPLE_HAIR_DEPTH\n'+vertexShader;
        };
      }
      const fringe=hairline(gltf.scene,skull,sets[0],...data[0]);
      if(fringe){
        const layer=makeSet(...fringe,pose,true);
        attach(layer.mesh);
        layers.push(layer);
      }
    }
    attach(proxy);
    ribbons.material=distant;
    ribbons.customDepthMaterial=ribbonDepth;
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
    const pixels=.11*scale*viewportHeight*camera.projectionMatrix.elements[5]/depth;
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
      if(near)layer.update(pixels,viewportHeight);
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
    if(proxy.geometry!==ribbons.geometry){
      proxy.geometry.dispose();
      proxy.customDepthMaterial.dispose();
    }
    ribbonDepth.dispose();
    for(const layer of layers)layer.dispose();
  }
  return {ready,update,dispose};
}
