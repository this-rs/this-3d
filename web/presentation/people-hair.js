import {fitHairContact} from './people-hair-contact.js';
import {hairVolume} from './people-hair-volume.js';
import {hairline} from './people-hairline.js';
import {createHairMotion,guideFreedom} from './people-hair-motion.js';
import {
  DataTexture,DoubleSide,InstancedBufferAttribute,InstancedBufferGeometry,
  Matrix4,Mesh,MeshDepthMaterial,RGBAIntegerFormat,ShaderMaterial,UniformsLib,UniformsUtils,
  UnsignedShortType,Vector3,
} from 'three';

// Only a directional shadow camera should enable this additional layer.
export const peopleHairShadowLayer=30;
const drapeGLSL=/* glsl */`
uniform vec3 skull,bend,swing,twist,ends;
uniform vec4 contacts[8];
uniform mat4 shoulders,leftArm,rightArm;
// A tangent plane at the undeflected sample keeps a front lock on
// the same side even if a single step would carry it past the axis.
// The point of contact is allowed to slide along the tapered capsule.
vec3 slideHair(vec3 source,vec3 point,vec4 a,vec4 b,float release,vec3 hint,bool across){
  vec3 axis=b.xyz-a.xyz;
  float t=clamp(dot(point-a.xyz,axis)/max(1.e-7,dot(axis,axis)),0.,1.);
  vec4 centre=mix(a,b,t);
  vec3 normal=source-centre.xyz;
  // Do not pull towards the centre seam where left and right meet.
  // Very deep authored guides lack a reliable normal: bias them over
  // the top, retaining the front/back parting from the rest groom.
  if(across)normal-=axis*dot(normal,axis)/max(1.e-7,dot(axis,axis));
  normal+=hint*(.025*(1.-smoothstep(.012,.065,length(normal))));
  normal*=inversesqrt(max(1.e-9,dot(normal,normal)));
  float press=max(0.,centre.w-dot(normal,point-centre.xyz));
  return point+normal*(press*release);
}
vec3 drapeHair(vec3 p,float along,float freedom){
  // The scalp and every root are pinned even on a short nape lock.
  float depth=skull.y-p.y;
  if(depth<=0.||along<=0.)return p;
  float release=smoothstep(.0,.37,along);
  float drape=smoothstep(.044,.157,depth)*release;
  float outer=smoothstep(.084,.15,abs(p.x-skull.x));
  float front=smoothstep(-.018,.016,p.z-skull.z);
  p.z+=smoothstep(.085,.213,depth)*mix(-.004,.012+.013*outer,front)*release;
  // Tangential inertia about the skull is opposite on the two sides
  // of the head. Longer lengths couple more to the slower bending mode.
  float tip=freedom*smoothstep(.38,.96,along);
  float mobile=release*smoothstep(.008,.139,depth)*(.40+.60*freedom);
  vec3 lag=mix(swing,ends,smoothstep(.71,1.,along)*freedom);
  vec3 flow=mobile*(mix(bend,lag,tip)+cross(twist,p-skull));
  // As the tips fan out they also rise, conserving projected length.
  flow.y+=min(.026,.5*dot(flow.xz,flow.xz)/max(.06,depth));
  // Drape with the upper torso. Only a fraction of the humeral
  // rotation carries into free hair, the rest slides over the sleeve.
  vec4 q=vec4(p,1.);
  bool left=p.x>skull.x;
  vec3 arm=((left?leftArm:rightArm)*q).xyz;
  vec3 rest=mix((shoulders*q).xyz,arm,.36*outer*smoothstep(.115,.21,depth));
  vec3 source=mix(p,rest,drape);
  vec3 point=source+flow;
  float contact=release*smoothstep(.036,.103,depth);
  int side=left?2:5;
  vec3 hint=vec3(0.,.55,2.*smoothstep(-.040,.015,p.z-skull.z)-1.);
  if(depth<.216)point=slideHair(source,point,contacts[0],contacts[1],contact,vec3(0.),false);
  point=slideHair(source,point,contacts[side],contacts[side+1],contact,hint,true);
  hint.x=left?.5:-.5;
  if(outer>0.)point=slideHair(source,point,contacts[side+1],contacts[side+2],contact*outer,hint,false);
  // A buried sample must not stretch a whole segment through the
  // surrounding hair just to satisfy an approximate collider.
  vec3 correction=point-source-flow;
  return source+flow+correction*min(1.,(.034+length(flow))/max(.0001,length(correction)));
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
attribute float mobility;
#ifdef PEOPLE_SELECTION
  attribute float guide;
  #define HAIR_ID int(guide)
#else
  #define HAIR_ID gl_InstanceID
#endif
#ifdef PEOPLE_HAIR_DEPTH
  varying vec2 vHighPrecisionZW;
#endif
varying vec3 strand,viewRay,outward,colour;
varying float exposure,tilt;
#ifdef PEOPLE_FINE
  varying vec2 coverage;
#endif
uniform float viewportHeight;
#ifdef PEOPLE_VOLUME
  uniform highp sampler3D groom;
#endif
vec4 readKnot(int k){
  k=clamp(k,0,nodes-1);
  int i=HAIR_ID*nodes+k;
  return vec4(texelFetch(curves,ivec2(i%1024,i/1024),0))/65535.;
}
vec4 sampleCurve(int k,vec4 q){
  k=clamp(k,0,nodes-1);
  vec3 p=drapeHair(corner+span*q.xyz,float(k)/float(nodes-1),mobility);
  return vec4(p,q.w);
}
void main(){
  #ifdef PEOPLE_WISP
    int k=gl_VertexID/4;
    float t=.5*float(gl_VertexID/2)/float(nodes-1);
  #else
    int k=gl_VertexID/2;
    float t=float(k)/float(nodes-1);
  #endif
  vec4 knot=readKnot(k);
  vec4 p=sampleCurve(k,knot);
  vec4 before=sampleCurve(k-1,readKnot(k-1)),after=sampleCurve(k+1,readKnot(k+1));
  vec3 d=after.xyz-before.xyz;
  // Reuse the tangent samples to soften polygonal bends on loose lengths.
  // Never move the follicle or the end, or pull tight curls into the scalp.
  exposure=dot(vec3(before.w,p.w,after.w),vec3(.18,.64,.18));
  float loose=smoothstep(.04,.52,exposure);
  #ifdef PEOPLE_WISP
    // Uniform cubic B-spline at knots and half-knots. Only isolated
    // fibres need extra samples. Preserve the follicle and the tip.
    if(gl_VertexID%4>=2){
      vec4 next=sampleCurve(k+2,readKnot(k+2));
      d=next.xyz-before.xyz+5.*d;
      p=(before+23.*(p+after)+next)/48.;
      exposure=p.w;
    }else if(k>0&&k<nodes-1){
      p.xyz+=(before.xyz+after.xyz-2.*p.xyz)/6.;
    }
  #else
  if(nodes==20&&k>0&&k<nodes-1){
    // Long guides can turn sharply at the very first sample above the
    // crown. Round it too, preserving the lift of short, fine roots.
    float freeBend=k==1?smoothstep(.0001,.0009,dot(d,d)):1.;
    p.xyz+=(before.xyz+after.xyz-2.*p.xyz)*(.07+.24*loose)*freeBend;
  }
  #endif
  #ifdef PEOPLE_VOLUME
    // Interpolate at half knots in rest space so light stays attached
    // to the same bundle as the head turns and the tips swing.
    vec3 site=knot.xyz;
    #ifdef PEOPLE_WISP
      if(gl_VertexID%4>=2)site=.5*(site+readKnot(k+1).xyz);
    #endif
    vec4 volume=texture(groom,(2.+60.*site)/64.);
    exposure=.65*exposure+.35*volume.a*volume.a;
  #endif
  vec3 tangent=d*inversesqrt(max(dot(d,d),1.e-14));
  vec3 v=(modelViewMatrix*vec4(p.xyz,1.)).xyz;
  vec3 line=mat3(modelViewMatrix)*tangent;
  vec3 side=cross(line,isOrthographic?vec3(0.,0.,-1.):v);
  side*=inversesqrt(max(dot(side,side),1.e-14));
  float signSide=(gl_VertexID%2==0)?-1.:1.;
  // Instance order is a stable prefix at every distance. Vary cuticle
  // angle and pigment by lock, independently of camera and animation.
  vec2 seed=fract((float(HAIR_ID)+.5)*vec2(.618034,.414214));
  tilt=.032+.052*seed.y;
  float root=smoothstep(0.,nodes==20?.086:.32,t);
  float taper=mix(.31+.24*seed.x,1.,root)*(1.-.81*smoothstep(.71,1.,t));
  // Buried bundles stand for multiple hairs. Individual flyaways do not.
  // Keep the underlying locks continuous behind the translucent tips.
  taper*=1.-.55*loose;
  #if defined(PEOPLE_VOLUME) && !defined(PEOPLE_WISP)
    taper*=1.+.14*(1.-loose);
  #endif
  float radius=.00015*dye.a*widthScale*taper*length(modelViewMatrix[0].xyz);
  #ifdef PEOPLE_FINE
    // Integrate a subpixel hair across neighbouring pixels. A wider strip
    // with conserved opacity keeps dark isolated samples off the skin.
    float pixel=2.*(isOrthographic?1.:-v.z)/(viewportHeight*projectionMatrix[1][1]);
    float footprint=max(radius,pixel);
    #ifdef PEOPLE_WISP
      coverage=vec2(signSide,min(.87,1.38*radius/footprint));
    #else
      coverage=vec2(signSide,radius/footprint);
    #endif
    radius=footprint;
  #endif
  gl_Position=projectionMatrix*vec4(v+side*radius*signSide,1.);
  #ifdef PEOPLE_HAIR_DEPTH
    vHighPrecisionZW=gl_Position.zw;
  #else
  strand=line;
  viewRay=-v;
  // The hanging lengths wrap the neck rather than a sphere centred at
  // the head joint. Keep their outward direction largely horizontal.
  vec3 radial=p.xyz-skull;
  radial.y=max(-.014,radial.y-.047);
  #ifdef PEOPLE_VOLUME
    vec3 gradient=2.*volume.rgb-1.;
    radial=radial*inversesqrt(max(dot(radial,radial),1.e-9))+.80*gradient;
  #endif
  outward=normalMatrix*(radial-.54*tangent*dot(tangent,radial));
  float fade=softAge*softAge;
  float silver=.19*fade+.68*smoothstep(seed.x,seed.x+.54,.92*fade);
  vec3 pigment=mix(dye.rgb*dye.rgb,vec3(.25,.235,.213)*(.75+.4*seed.y),silver);
  // Pigment varies between follicles. Longer paths inside a lock
  // absorb proportionally more light than the isolated outer strands.
  float path=.038+.18*(1.-sqrt(clamp(exposure,0.,1.)))+.038*(1.-root);
  colour=pigment*pow(max(pigment,vec3(.007)),vec3(path*(1.-silver)))
    *(.77+.15*root+.19*t*t)*(.80+.4*seed.y);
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
  // Longitudinal half-angle in the frame of the fibre. Projecting
  // first avoids an unstable half-vector when the sun is behind it.
  float sv=dot(t,v);
  float h=(sl+sv)*inversesqrt(max(.40,4.-(sl-sv)*(sl-sv)));
  float reflection=h+tilt;
  float scatter=h-1.6*tilt;
  float primary=exp(-64.*reflection*reflection);
  float secondary=exp(-21.*scatter*scatter);
  float crossSection=sqrt(max(0.,1.-sl*sl));
  float diffuse=crossSection*max(.06,.46+.54*nl);
  // Dense bundles absorb forward scattering. A grazing view and a
  // short path to open air favour transmission through the outer veil.
  float thin=smoothstep(.04,.62,exposure);
  float edge=1.-abs(dot(n,v));
  float path=.14+.86*thin*(.29+.71*edge);
  float forward=max(0.,-lv);
  float transmit=forward*forward*crossSection*path*(.44+.56*secondary);
  float surface=smoothstep(-.42,.58,nl)*(.28+.72*smoothstep(-1.,-.24,lv));
  return colour*diffuse*RECIPROCAL_PI+
    (vec3(.024,.022,.021)*primary+colour*.20*secondary)*surface+
    sqrt(colour)*vec3(.151,.111,.080)*transmit;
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
  // Broad sky reflection on the cylindrical fibre. In shade the
  // multiple-scattering term retains the pigment of neighbouring locks.
  float sky=dot(t,viewMatrix[1].xyz)+dot(t,v)+2.*tilt;
  float sheen=exp(-6.3*sky*sky)*(.44+.56*max(0.,dot(n,viewMatrix[1].xyz)));
  vec3 indirect=colour*(.43+.51*open)+sqrt(colour)*(.013+.062*open)*sheen;
  gl_FragColor=vec4(indirect*fill*RECIPROCAL_PI+light*(.24+.72*open),1.);
  #ifdef PEOPLE_WISP
    gl_FragColor.a=coverage.y*(1.-smoothstep(.05,1.,abs(coverage.x)));
  #elif defined(PEOPLE_FINE)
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
  const redirected=new Uint8Array(count);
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
        redirected[root/stride]=1;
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
  return redirected;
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
    // Nearby follicles share a curl, with a much smaller residual
    // bend per free strand. Shape the guide once in rest space so its
    // reflection follows the same wave in motion and in a shadow.
    const x=set.de[0]+step*guide[0]-skull.x,z=set.de[2]+step*guide[2]-skull.z;
    const phase=x*164+z*79+Math.sin(z*115);
    const eccentric=Math.sin(root*.371);
    for(let k=1;k<19;k++){
      const t=k*(.55+.45*k/19),i=Math.floor(t),u=t-i,v=1-u;
      const a=v*v*v,b=4-6*u*u+3*u*u*u,c=4-6*v*v+3*v*v*v,d=u*u*u;
      for(let j=0;j<4;j++){
        const s=i*4+j;
        texels[root+4*k+j]=Math.round((a*guide[i?s-4:j]+b*guide[s]+
          c*guide[s+4]+d*guide[s+8])/6);
      }
      const at=root+4*k;
      const exposed=Math.min(1,texels[at+3]/31100);
      const envelope=Math.sin(Math.PI*k/19)*(.24+.76*exposed);
      const wave=phase+.74*k;
      const drift=(.0037*Math.sin(wave)+.0011*eccentric*Math.sin(1.48*k+phase))*envelope;
      const lift=.0027*envelope*(1+Math.cos(wave));
      texels[at]=Math.round(Math.max(0,Math.min(65535,texels[at]+drift/step)));
      texels[at+1]=Math.round(Math.min(65535,texels[at+1]+lift/step));
    }
  }
}

// Side-swept bundles share a smooth curl across guide boundaries.
// Use bind coordinates so even short flyaways follow the local sweep.
// Roll the isolated, highest bends back into the forehead contour.
function sweepTemples(texels,set,skull,count,redirected){
  const step=set.grand/65535;
  const x=(skull.x-set.de[0])/step,y=(skull.y-set.de[1])/step,z=(skull.z-set.de[2])/step;
  const ramp=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
  for(let root=0;root<count*80;root+=80){
    if(redirected[root/80])continue;
    const seed=Math.sin(.371*root);
    for(let i=root+4;i<root+76;i+=4){
      const py=(texels[i+1]-y)*step;
      if(py<-.069)continue;
      const px=(texels[i]-x)*step,pz=(texels[i+2]-z)*step;
      const side=Math.sign(px),width=Math.abs(px);
      const envelope=ramp((i-root)/11)*ramp((root+76-i)/10);
      const weight=envelope*ramp((width-.046)/.039)*ramp((py+.069)/.071)*ramp((.143-py)/.063);
      const turn=py*55+pz*28+width*69+.75*side;
      const wave=Math.sin(turn);
      const roll=envelope*ramp((py-.114)/.034)*Math.max(0,py+pz-.212);
      const dx=side*weight*(.0028*wave+.0012*seed);
      const dy=weight*.0027*Math.cos(turn)-.45*roll;
      const dz=weight*(.0047*wave+.0014*seed*Math.cos(2.*turn))-.29*roll;
      texels[i]=Math.round(Math.max(0,Math.min(65535,texels[i]+dx/step)));
      texels[i+1]=Math.round(Math.max(0,Math.min(65535,texels[i+1]+dy/step)));
      texels[i+2]=Math.round(Math.max(0,Math.min(65535,texels[i+2]+dz/step)));
    }
  }
}

// Follow adjacent long locks from the ear past the jaw, releasing
// the tight inward roll at the nape. The wave phase comes from where
// the bundle passes the temple, not the instance ID or the camera.
function relaxLocks(texels,set,skull,count,redirected){
  const step=set.grand/65535;
  const x=(skull.x-set.de[0])/step,y=(skull.y-set.de[1])/step,z=(skull.z-set.de[2])/step;
  const ramp=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
  for(let root=0;root<count*80;root+=80){
    const depthAtTip=(y-texels[root+77])*step;
    const length=redirected[root/80]?ramp((depthAtTip-.095)/.045):ramp((depthAtTip+.012)/.133);
    if(length===0)continue;
    let ear=root;
    while(ear<root+76&&(texels[ear+1]-y)*step>.052)ear+=4;
    const px=(texels[ear]-x)*step,pz=(texels[ear+2]-z)*step;
    const side=Math.sign(px);
    // The short underlayer and long curtains share the same bend.
    // Avoid the 95 mm length cutoff that used to open a gap at the ear.
    const temple=ramp((Math.abs(px)-.035)/.031)*ramp((pz+.087)/.070);
    const front=ramp((pz+.045)/.085);
    const phase=2.2*side+97*pz+41*Math.abs(px);
    const stray=Math.sin(root*.371);
    for(let i=root+4;i<root+80;i+=4){
      const depth=(y-texels[i+1])*step;
      if(depth<-.092||depth>.175)continue;
      const weight=ramp((depth+.085)/.130)*ramp((.175-depth)/.11)*ramp((i-root)/16)*length;
      const turn=phase+depth*37;
      const cheek=temple*ramp((Math.abs(texels[i]-x)*step-.034)/.022);
      // A shared shallow S curve at the cheek and a smaller transverse
      // bend in individual fibres prevent parallel wire-like streaks.
      const outward=cheek*(.006+.007*front+.0025*Math.cos(turn));
      const forward=cheek*front*(.003+.004*Math.sin(turn));
      const ripple=(.0028*Math.sin(turn)+.0011*stray*Math.sin(turn*1.63+stray));
      const back=1.-ramp((pz+.088)/.094);
      const dx=side*outward+back*ripple;
      const dz=forward-back*(.004+.003*Math.cos(turn))+ripple*cheek;
      texels[i]=Math.round(Math.max(0,Math.min(65535,texels[i]+weight*dx/step)));
      texels[i+2]=Math.round(Math.max(0,Math.min(65535,texels[i+2]+weight*dz/step)));
    }
  }
}

// Keep opaque depth for the mass. Only genuinely exposed guides get
// wider, translucent strips, avoiding the cost of blending a whole head.
function separateGuides(texels,set,skull,count){
  const dense=[],loose=[];
  const bottom=(skull.y-.090-set.de[1])*65535/set.grand;
  for(let i=0;i<count;i++){
    let exposed=false;
    for(let k=i*80;k<(i+1)*80;k+=4){
      if(texels[k+1]>bottom&&texels[k+3]>18200){exposed=true;break;}
    }
    (exposed?loose:dense).push(i);
  }
  if(loose.length&&loose.length<count*.24)return [dense,loose];
}

function fibreGeometry(nodes,dye,mobility,selection,subdivide=false){
  const g=new InstancedBufferGeometry(),indices=[];
  const segments=(nodes-1)*(subdivide?2:1);
  for(let i=0;i<2*segments;i+=2)indices.push(i,i+1,i+2,i+1,i+3,i+2);
  g.setIndex(indices);
  if(selection){
    const colours=new Uint8Array(selection.length*4);
    for(let i=0;i<selection.length;i++){
      const src=selection[i]*4;
      for(let j=0;j<4;j++)colours[i*4+j]=dye[src+j];
    }
    dye=colours;
    mobility=Uint8Array.from(selection,i=>mobility[i]);
    g.setAttribute('guide',new InstancedBufferAttribute(new Uint16Array(selection),1));
  }
  g.setAttribute('dye',new InstancedBufferAttribute(dye,4,true));
  g.setAttribute('mobility',new InstancedBufferAttribute(mobility,1,true));
  return g;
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
    const redirected=clearJaw(texels,set,pose.skull.value,count);
    sweepTemples(texels,set,pose.skull.value,count,redirected);
    relaxLocks(texels,set,pose.skull.value,count,redirected);
  }
  const texture=new DataTexture(texels,1024,rows,RGBAIntegerFormat,UnsignedShortType);
  texture.needsUpdate=true;
  const split=nodes===20&&separateGuides(texels,set,pose.skull.value,count);
  const mobility=guideFreedom(texels,nodes,count,set.grand);
  const g=fibreGeometry(nodes,teintes.array,mobility,split?.[0]);
  const uniforms={...UniformsUtils.clone(UniformsLib.lights),curves:{value:texture},
    corner:{value:new Vector3().fromArray(set.de)},span:{value:set.grand},nodes:{value:nodes},
    widthScale:{value:1},viewportHeight:{value:1},...pose};
  const material=new ShaderMaterial({uniforms,vertexShader,fragmentShader,side:DoubleSide,lights:true});
  if(nodes===20){
    uniforms.groom={value:hairVolume(texels,count,set.grand)};
    material.defines.PEOPLE_VOLUME=1;
  }
  const mesh=new Mesh(g,material);
  let veil;
  if(split){
    material.defines.PEOPLE_SELECTION=1;
    const geometry=fibreGeometry(nodes,teintes.array,mobility,split[1],true);
    veil=new Mesh(geometry,new ShaderMaterial({uniforms,vertexShader,fragmentShader,
      defines:{PEOPLE_SELECTION:1,PEOPLE_FINE:1,PEOPLE_WISP:1,PEOPLE_VOLUME:1},
      side:DoubleSide,lights:true,transparent:true,depthWrite:false,forceSinglePass:true}));
    veil.name='People flyaways';
    veil.frustumCulled=false;
  }
  if(fine){
    material.transparent=true;
    material.depthWrite=false;
    material.forceSinglePass=true;
    material.defines.PEOPLE_FINE=1;
  }
  mesh.name=fine?'People hairline':'People strands '+nodes;
  mesh.frustumCulled=false; // positions live in the lookup texture
  mesh.visible=false;
  return {mesh,veil,mobility,update(pixels,height){
    uniforms.viewportHeight.value=height;
    const drawn=Math.min(count,Math.ceil(pixels*(fine?5:nodes===20?22:34)));
    if(veil){
      // Prefix selection keeps the same strands when zooming between LODs.
      const ids=veil.geometry.attributes.guide.array;
      let lo=0,hi=ids.length;
      while(lo<hi){
        const mid=(lo+hi)>>1;
        if(ids[mid]<drawn)lo=mid+1;else hi=mid;
      }
      veil.geometry.instanceCount=lo;
      g.instanceCount=drawn-lo;
    }else g.instanceCount=drawn;
    uniforms.widthScale.value=set.vaut*(fine?Math.min(1.6,count/drawn):count/drawn);
  },dispose(){
    if(veil){
      veil.removeFromParent();
      veil.geometry.dispose();
      veil.material.dispose();
    }
    mesh.removeFromParent();
    g.dispose();
    texture.dispose();
    uniforms.groom?.value.dispose();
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
  const inverse=new Matrix4(),pose={softAge,skull:{value:skull},bend:{value:motion.bend},swing:{value:motion.swing},twist:{value:motion.twist},ends:{value:motion.ends}};
  ribbons.updateWorldMatrix(true,false);
  const contact=fitHairContact(gltf.scene,ribbons,skull);
  pose.contacts={value:contact.contacts};
  const links=[['nape','Neck'],['shoulders','Spine3'],['leftArm','LeftArm'],['rightArm','RightArm']].map(([key,name])=>{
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
      '#include <begin_vertex>','vec3 transformed=drapeHair(position,max(0.,uv.y-.005),.78);');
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
      if(layer.veil)attach(layer.veil);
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
        geometry.setAttribute('dye',new InstancedBufferAttribute(data[0][1].array,4,true));
        geometry.setAttribute('mobility',new InstancedBufferAttribute(layers[0].mobility,1,true));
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
  function update(camera,viewportHeight,seconds=0,avatar){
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
      motion.update(head,seconds,avatar);
      inverse.copy(ribbons.matrixWorld).invert();
      for(const {bone,bind,matrix} of links){
        bone.updateWorldMatrix(true,false);
        matrix.copy(inverse).multiply(bone.matrixWorld).multiply(bind);
      }
      contact.update(pose);
    }
    for(const layer of layers){
      layer.mesh.visible=near;
      if(layer.veil)layer.veil.visible=near;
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
  function sampleMotion(time,avatar){
    if(!disposed&&visible)motion.update(head,time,avatar);
  }
  return {ready,update,dispose,sampleMotion};
}
