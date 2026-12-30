import {fitHairContact} from './people-hair-contact.js';
import {hairVolume} from './people-hair-volume.js';
import {hairline} from './people-hairline.js';
import {createHairMotion,guideFreedom} from './people-hair-motion.js';
import {
  BufferAttribute,DataTexture,DoubleSide,InstancedBufferAttribute,InstancedBufferGeometry,MathUtils,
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
varying float exposure,tilt,veil;
#ifdef PEOPLE_STRAND_FILTER
  uniform float focalPixels;
  varying vec2 strandSpan;
#endif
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
    vec4 knot=readKnot(k);
    vec4 p=sampleCurve(k,knot);
    vec4 before=sampleCurve(k-1,readKnot(k-1)),after=sampleCurve(k+1,readKnot(k+1));
    // Sample one cubic B-spline at knots and half-knots. Reflect missing
    // controls for interpolating endpoints. A shifted derivative at the
    // half-knots makes the specular streak zigzag on an otherwise smooth curl.
    if(k==0)before.xyz=2.*p.xyz-after.xyz;
    if(k==nodes-1)after.xyz=2.*p.xyz-before.xyz;
    vec3 d=after.xyz-before.xyz;
    if(gl_VertexID%4>=2){
      vec4 next=sampleCurve(k+2,readKnot(k+2));
      if(k==nodes-2)next.xyz=2.*after.xyz-p.xyz;
      d=next.xyz-before.xyz+5.*(after.xyz-p.xyz);
      p=(before+23.*(p+after)+next)/48.;
    }else p=(before+4.*p+after)/6.;
    exposure=p.w;
  #else
    // The authored guide can span 20 mm per edge. A piecewise linear
    // strip makes an isolated strand read as wire. Sample the *draped*
    // guides as a C1 quadratic B-spline with analytic tangent. Reflect
    // the missing end controls to interpolate both root and tip exactly.
    // Two short, independently tapered fibres reuse the guide. The three
    // strips share their bends, palette, tissue anchors and wind response.
    int vertex=gl_VertexID/2;
    int lane=vertex/80;
    #ifdef PEOPLE_HAIR_DEPTH
      float curve=float(vertex);
    #else
      float curve=float(vertex%80)/float(cuts);
    #endif
    int k=int(floor(curve+.5));
    float t=curve/float(nodes-1);
    vec4 prev=readKnot(k-1),knot=readKnot(k),next=readKnot(k+1);
    vec4 p=sampleCurve(k,knot);
    vec4 before=sampleCurve(k-1,prev),after=sampleCurve(k+1,next);
    if(k==0)before.xyz=2.*p.xyz-after.xyz;
    if(k==nodes-1)after.xyz=2.*p.xyz-before.xyz;
    float u=curve-float(k)+.5;
    vec3 incoming=p.xyz-before.xyz,outgoing=after.xyz-p.xyz;
    vec3 d=mix(incoming,outgoing,u);
    vec2 w=.5*vec2((1.-u)*(1.-u),u*u);
    if(nodes==20)p.xyz+=w.y*outgoing-w.x*incoming;
    exposure=p.w+dot(w,vec2(before.w,after.w)-p.w);
  #endif
  #ifdef PEOPLE_VOLUME
    // Keep rest-space lighting continuous along the subdivided spline.
    vec3 site=knot.xyz;
    #ifdef PEOPLE_WISP
      if(gl_VertexID%4>=2)site=.5*(site+readKnot(k+1).xyz);
    #else
      site+=w.x*(prev.xyz-site)+w.y*(next.xyz-site);
    #endif
    vec4 volume=texture(groom,(2.+60.*site)/64.);
    exposure=.65*exposure+.35*volume.a*volume.a;
  #endif
  vec3 tangent=d*inversesqrt(max(dot(d,d),1.e-14));
  vec2 seed=fract((float(HAIR_ID)+.5)*vec2(.618034,.414214));
  float weight=1.;
  #if !defined(PEOPLE_HAIR_DEPTH) && !defined(PEOPLE_WISP) && !defined(PEOPLE_CORE)
    // The two fibres rejoin at different distances. Redistribute the
    // projected width along the guide so the ends leave no bright band.
    vec2 reach=2.65+1.35*seed;
    vec2 share=.5*split*(1.-smoothstep(.42*reach,reach,vec2(curve)));
    weight=1.-share.x-share.y;
    if(lane!=0){
      float hand=lane==1?-1.:1.;
      seed=fract(seed+hand*vec2(.3703,.2871));
      // Vary the point of widest separation and the turn of each fibre.
      // The quartic envelope and its slope both vanish at the endpoints:
      // no floating roots or broken tangent at the join.
      vec3 n=p.xyz-skull;
      vec3 across=cross(n,tangent);
      across*=inversesqrt(max(1.e-12,dot(across,across)));
      // Elliptical sweep in the transverse plane. A small outwards lift
      // lets one fibre cross another without both following the same arc
      // on the surface of the skull. Use its slope for the fibre light.
      vec3 lift=cross(tangent,across);
      float reachScale=.25*(lane==1?reach.x:reach.y);
      float run=min(4.,curve/reachScale);
      float arc=run*(1.-.25*run),slope=arc*(2.-run);
      float speed=.56+1.17*seed.x,phase=(run-2.)*speed+6.283185*seed.y;
      float co=cos(phase),si=sin(phase);
      vec3 turn=hand*across*(.34+.78*co)+lift*(.29+.26*si);
      vec3 rate=speed*(lift*(.26*co)-hand*across*(.78*si));
      float lengthM=max(.001,length(d));
      float rise=smoothstep(.0008,.012,lengthM)*(.00096+.00168*seed.y);
      p.xyz+=rise*reachScale*arc*arc*turn;
      tangent+=rise*(slope*turn+arc*arc*rate)/lengthM;
      tangent*=inversesqrt(max(1.e-14,dot(tangent,tangent)));
      weight=lane==1?share.x:share.y;
    }
  #endif
  float loose=smoothstep(.04,.52,exposure);
  #ifndef PEOPLE_HAIR_DEPTH
    veil=hairTransmission(p.xyz,loose);
  #endif
  vec3 v=(modelViewMatrix*vec4(p.xyz,1.)).xyz;
  vec3 line=mat3(modelViewMatrix)*tangent;
  vec3 side=cross(line,isOrthographic?vec3(0.,0.,-1.):v);
  side*=inversesqrt(max(dot(side,side),1.e-14));
  float signSide=(gl_VertexID%2==0)?-1.:1.;
  // Instance order is a stable prefix at every distance. Vary cuticle
  // angle and pigment by lock, independently of camera and animation.
  tilt=.032+.052*seed.y;
  float root=smoothstep(0.,nodes==20?.086:.32,t);
  float heel=nodes==20?mix(.86,.43,smoothstep(.03,.34,exposure)):.43;
  float taper=mix(heel+.19*(seed.x-.5),1.,root)*(1.-.81*smoothstep(.71,1.,t));
  // Buried bundles stand for multiple hairs. Individual flyaways do not.
  // Individual hairs emerge from the dense bundle gradually. In the
  // sparse outer layer target a single fibre rather than a full card.
  float isolated=smoothstep(.035,.46,exposure);
  taper*=1.-.76*isolated;
  #ifdef PEOPLE_WISP
    // On the exposed layer the first millimetres are single hairs.
    // Do not lay down a full-width opaque streak across the part.
    taper*=.28+.57*smoothstep(0.,.20,t);
  #elif defined(PEOPLE_FRINGE)
    // New growth at the forehead is finer and less pigmented.
    taper*=(.28+.29*seed.y)*(.24+.76*root);
  #endif
  #if defined(PEOPLE_VOLUME) && !defined(PEOPLE_WISP)
    taper*=1.+.14*(1.-loose);
  #endif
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
  #ifdef PEOPLE_FRINGE
    pigment=mix(pigment,sqrt(pigment),.25);
  #endif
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
varying float exposure,tilt,veil;
varying vec2 strandSpan;
uniform vec3 faceDirectionWorld;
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
  float direct=dot(l,mat3(viewMatrix)*faceDirectionWorld)>.99999?veil:1.;
  float broad=.25+.75*direct;
  return colour*diffuse*RECIPROCAL_PI*broad+
    (vec3(.024,.022,.021)*primary*direct+colour*.20*secondary*broad)*surface+
    sqrt(colour)*vec3(.151,.111,.080)*transmit*broad;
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
  float opacity=min(2.*strandSpan.y,clamp(strandSpan.y+.5-abs(strandSpan.x),0.,1.));
  #ifdef PEOPLE_CORE
    opacity*=.61;
  #elif defined(PEOPLE_WISP)
    opacity=min(.73,opacity);
  #elif defined(PEOPLE_FRINGE)
    opacity*=.54;
  #endif
  gl_FragColor.a=opacity;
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

// Use the original packed follicle (unchanged by the shape passes).
// Reordering or splitting the same groom must not change its waves.
function follicleSeed(texels,root){
  const seed=Math.imul(texels[root],73856093)^Math.imul(texels[root+1],19349663)^
    Math.imul(texels[root+2],83492791);
  return Math.imul(seed^(seed>>>16),0x45d9f3b);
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
    const eccentric=follicleSeed(texels,root)/2147483648;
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
    const seed=follicleSeed(texels,root)/2147483648;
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
    const stray=follicleSeed(texels,root)/2147483648;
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

// Resolve lateral variation in the existing guide texture once. The
// native solver supplies the part, silhouette, clumps and intrinsic curl.
// Adjacent follicles share a slow turn, then slip within the clump with
// independent phase and pitch. Work in metres of *arc length* so the
// pattern follows a lock through animation and different portrait LODs.
function settleFibres(texels,set,skull,count,redirected){
  const step=set.grand/65535,inv=1/step;
  const x=(skull.x-set.de[0])*inv,y=(skull.y-set.de[1])*inv,z=(skull.z-set.de[2])*inv;
  const stride=4*set.noeuds,delta=new Float64Array(stride);
  for(let root=0;root<count*stride;root+=stride){
    const px=texels[root],py=texels[root+1],pz=texels[root+2];
    const dx=(px-x)*step,dy=(py-y)*step,dz=(pz-z)*step;
    if(dy<=.055)continue;
    const local=155*dx+229*dy-193*dz;
    const drift=208*dx-91*dy+244*dz;
    // Derive the individual wave from the packed root, not draw order.
    const seed=follicleSeed(texels,root);
    const phase=(seed&65535)*(2*Math.PI/65536),pitch=64+(seed>>>16)*.00114;
    let distance=0,bound=.055;
    for(let j=4;j<stride;j+=4){
      const i=root+j;
      const vx=texels[i]-texels[i-4],vy=texels[i+1]-texels[i-3],vz=texels[i+2]-texels[i-2];
      const length2=vx*vx+vy*vy+vz*vz,metres=Math.sqrt(length2)*step;
      distance+=metres;
      if(j<stride-4){
        // Displace perpendicular to both the radial and the local
        // chord. Fine or tightly curled hairs have less room to slip.
        const rx=texels[i]-x,ry=texels[i+1]-y,rz=texels[i+2]-z;
        const a=texels[i+4]-texels[i-4],b=texels[i+5]-texels[i-3],c=texels[i+6]-texels[i-2];
        const tx=ry*c-rz*b,ty=rz*a-rx*c,tz=rx*b-ry*a;
        // Feed the same phase into the hanging lengths below the ear.
        // Fade before neck and sleeve contact and leave jaw redirects
        // alone. Do not imprint a common seam at a particular knot.
        const height=ry*step;
        const crown=(1-MathUtils.smoothstep(j,16,32))*MathUtils.smoothstep(height,.026,.067);
        const free=redirected[root/stride]?0:MathUtils.smoothstep(height,-.088,-.042)*
          (1-MathUtils.smoothstep(height,.019,.070))*MathUtils.smoothstep(stride-4-j,0,12);
        let shift=0;
        if((crown||free)&&metres>.002){
          const width=MathUtils.smoothstep(metres,.002,.013);
          const shared=.00135*Math.sin(local+49*distance)+.00085*Math.sin(drift-71*distance);
          // Longer segments cannot resolve a short ripple. Band-limit
          // the residual instead of alternating left and right at each knot.
          const own=.00152*Math.sin(phase+pitch*distance)*(1-MathUtils.smoothstep(pitch*metres,1.8,Math.PI));
          const slip=shared*(crown+.35*free)+own*(crown+.94*free);
          shift=slip*width*inv/Math.sqrt(1+tx*tx+ty*ty+tz*tz+(.04*inv)**2*length2);
        }
        delta[j]=shift*tx;delta[j+1]=shift*ty;delta[j+2]=shift*tz;
      }
      // |v + s*d|² − |v|² = 2s v·d + s² |d|². Limit the whole
      // wave together to <= 5.5% squared strain before quantisation.
      const a=delta[j]-delta[j-4],b=delta[j+1]-delta[j-3],c=delta[j+2]-delta[j-2];
      const change=2*Math.abs(vx*a+vy*b+vz*c)+a*a+b*b+c*c;
      bound=Math.max(bound,change/Math.max(1,length2));
    }
    const gain=.055/bound*MathUtils.smoothstep(dy,.055,.075);
    for(let j=4;j<stride-4;j+=4)for(let k=j;k<j+3;k++){
      texels[root+k]=Math.round(MathUtils.clamp(texels[root+k]+gain*delta[k],0,65535));
    }
  }
}

// Split only exposed fibres into a softer veil. The dense layer keeps
// writing depth and can use adaptive subdivision near the part.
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
    settleFibres(texels,set,pose.skull.value,count,redirected);
  }
  const texture=new DataTexture(texels,1024,rows,RGBAIntegerFormat,UnsignedShortType);
  texture.needsUpdate=true;
  const split=nodes===20&&separateGuides(texels,set,pose.skull.value,count);
  const mobility=guideFreedom(texels,nodes,count,set.grand);
  const g=fibreGeometry(nodes,teintes.array,mobility,split?.[0]);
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
      for(const [key,attr] of Object.entries(g.attributes))portrait.setAttribute(key,attr);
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
      defines:{PEOPLE_SELECTION:1,PEOPLE_STRAND_FILTER:1,PEOPLE_WISP:1,PEOPLE_VOLUME:1},
      side:DoubleSide,lights:true,transparent:true,depthWrite:false,forceSinglePass:true}));
    veil.name='People flyaways';
    veil.frustumCulled=false;
  }
  if(fine){
    material.depthWrite=false;
    material.defines.PEOPLE_FRINGE=1;
  }
  mesh.name=fine?'People hairline':'People strands '+nodes;

  // Resolve the compact hair mass before the nearest subpixel fibres
  // take depth. A small fair sample from the same GLB, integrated by
  // transmittance, prevents the skull outline showing through the crown.
  let core;
  if(nodes===20&&fraction>0){
    const base=new InstancedBufferGeometry();
    base.setIndex(g.index);base.setDrawRange(0,9*6);
    const n=base.instanceCount=Math.min(g.attributes.dye.count,3072);
    for(const [key,attr] of Object.entries(g.attributes))base.setAttribute(key,attr);
    const fill=new ShaderMaterial({vertexShader,fragmentShader,side:DoubleSide,lights:true,
      uniforms:{...uniforms,cuts:{value:1},split:{value:0},widthScale:{value:0}},
      defines:{...material.defines,PEOPLE_CORE:1},transparent:true,forceSinglePass:true,depthWrite:false});
    core=new Mesh(base,fill);
    core.frustumCulled=false;
    core.name='People follicle groups';
    mesh.add(core);
  }
  // At portrait scale a ribbon's rectangular edge projects a false
  // sawtooth onto the forehead. Take a stable prefix of the actual
  // follicles in the face map, preserving their integrated coverage.
  // This shadow pass only writes depth and never reads its own target.
  if(!fine)mesh.faceShadow=receivers=>{
    const shadow=fibreGeometry(nodes,teintes.array,mobility);
    const n=shadow.instanceCount=Math.min(count,3072);
    const depth=new ShaderMaterial({side:DoubleSide,colorWrite:false,
      uniforms:{...uniforms,cuts:{value:1},split:{value:0},widthScale:{value:set.vaut*count/n}},
      vertexShader,defines:{PEOPLE_HAIR_DEPTH:1},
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
  return {mesh,veil,mobility,update(pixels,focalPixels){
    uniforms.focalPixels.value=focalPixels;
    const drawn=Math.min(count,Math.ceil(pixels*(fine?5:nodes===20?22:34)));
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
    if(veil){
      // Prefix selection keeps the same strands when zooming between LODs.
      const ids=veil.geometry.attributes.guide.array;
      let lo=0,hi=ids.length;
      while(lo<hi){
        const mid=(lo+hi)>>1;
        if(ids[mid]<drawn)lo=mid+1;else hi=mid;
      }
      veil.geometry.instanceCount=lo;
      mesh.geometry.instanceCount=drawn-lo;
    }else mesh.geometry.instanceCount=drawn;
    uniforms.widthScale.value=set.vaut*(fine?Math.min(1.6,count/drawn):count/drawn);
  },dispose(){
    if(veil){
      veil.removeFromParent();
      veil.geometry.dispose();
      veil.material.dispose();
    }
    mesh.removeFromParent();
    if(core){core.geometry.dispose();core.material.dispose();}
    portrait?.dispose();
    g.dispose();
    texture.dispose();
    uniforms.groom?.value.dispose();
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
        // WebGLShadowMap copies the source material's alpha map and
        // test onto the depth pass. Curve strips have no ribbon UVs.
        proxy.material=layer.material;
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
    const focalPixels=.5*viewportHeight*camera.projectionMatrix.elements[5];
    const pixels=.22*scale*focalPixels/depth;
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
