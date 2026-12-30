import {bindHandLight,handLightGLSL} from './people-hand-light.js';
import {atlasSpans} from './people-epidermis.js';
import {expressionNormals,livingShader} from './people-flesh.js';
import {lidContact} from './people-lid.js';
// WebGL adaptations of crates/people/gpu/{surface,light}.wgsl. Keep the
// loader's standard materials, shadows, fog, indirect light and tone mapping.
// RE_Direct receives incident radiance *after* distance and shadow tests.
import {dressMouth} from './people-mouth.js';
import {vascularWeights} from './people-vessels.js';
import {softTissueGLSL,skinLandmarks} from './people-soft.js';
import {skinShape,skinFunctions,skinDetail,papillaryShape,jointRelief} from './people-folds.js';
import {Box3,BufferAttribute,MeshDepthMaterial,MeshDistanceMaterial,RGBADepthPacking,Ray,ShaderChunk,Triangle,Vector2,Vector3,Vector4} from 'three';
import {bindKnuckles,palmFrames} from './people-knuckles.js';
import {fitBlink,refineFace} from './people-face-relief.js';
import {skinThickness} from './people-thickness.js';
import {faceSunGLSL,separateFaceSun} from './people-sun.js';

function ensureThickness(g){
  if(g.hasAttribute('_skinpath'))return;
  const path=skinThickness(g,{Box3,Ray,Triangle,Vector3});
  g.setAttribute('_skinpath',new BufferAttribute(path,4));
}

// Measure transport on the original shell. The edge refinement carries
// these samples with every expression, before any follicle is attached.
export function prepareFace(g,blink){
  ensureThickness(g);
  fitBlink(g,blink);
  return refineFace(g);
}

const skinLight=faceSunGLSL+handLightGLSL+/* glsl */`
vec3 pigment,dermis;
float openness,curvature,lipFilm,film;
#ifdef PEOPLE_FACE
  varying vec4 skinWall;
  float wallLength;
#elif defined(PEOPLE_BODY)
  float digitDepth;
#endif
#if defined(PEOPLE_FACE) || defined(PEOPLE_BODY)
  // Mean free paths in mm, matching living_through in People. Evaluate
  // in linear light. A sub-mm lid contact mustn't become a pinhole.
  vec3 skinFilter(float lengthMM){
    #ifdef PEOPLE_FACE
    // The thin inner face of a lid looks into the eye socket. It cannot
    // receive direct or hemispheric light through the globe. Suppress
    // that path before the thin-wall term, leaving front scatter intact.
    vec2 socket=(abs(vNormalMapUv*1024.-vec2(512.,290.))-vec2(147.,0.))/vec2(69.,48.);
    float exposed=smoothstep(.57,1.08,dot(socket,socket));
    #else
      float exposed=1.;
    #endif
    float distanceMM=max(1.5,lengthMM);
    vec3 axial=exp(-distanceMM/vec3(2.8,.95,.6));
    // A small, longer-range diffuse tail softens the transition from
    // alar cartilage to its lining without tinting the whole head.
    vec3 tail=exp(-distanceMM/vec3(4.,1.9,1.3));
    return exposed*mix(axial,tail,.18)*(1.-smoothstep(14.,20.,distanceMM));
  }
#endif
#ifdef PEOPLE_FACE
  vec3 opposite(){
    return skinWall.xyz*inversesqrt(max(.0001,dot(skinWall.xyz,skinWall.xyz)));
  }
#endif
void skinDirect(IncidentLight light,vec3 p,vec3 n,vec3 v,vec3 cc,PhysicalMaterial m,inout ReflectedLight lit){
  vec3 l=light.direction;
  float cosine=dot(dermis,l);
  vec3 wrap=mix(vec3(.085,.043,.028),vec3(.36,.19,.12),curvature);
  vec3 into=pow(saturate((cosine+wrap)/(1.+wrap)),1.+wrap);
  vec4 beam=faceSun(dermis,l);
  // A cavity sees sky over a small solid angle. Direct occlusion comes
  // from the moving face itself, not a threshold on the static AO map.
  float comes=smoothstep(.03,.78,openness+.16*max(cosine,0.));
  vec3 entry=vec3(0.);
  #ifdef PEOPLE_FACE
    if(wallLength<20.){
      vec3 other=opposite();
      float incident=saturate((dot(other,l)+.18)/1.18);
      float back=smoothstep(-.22,.42,-cosine);
      // The light must reach the other interface. If the first surface
      // is much nearer the sun than that, the cheek or hair occludes it.
      float path=wallLength/mix(.68,1.,incident);
      float extra=max(0.,beam.a-path-1.);
      entry=.67*incident*back*skinFilter(path+.65*extra);
    }
  #elif defined(PEOPLE_BODY)
    // A transmitted ray must meet the back of a thin finger. Fade
    // grazing incidence and opaque samples at the measurement limit.
    float back=saturate(-cosine);
    if(digitDepth<20.&&back>0.){
      // Snell at the far interface, effective tissue IOR 1.4.
      // Path length along the refracted ray in a local slab. The
      // measured distance already traverses the finger once.
      float internal=sqrt(1.-(1.-back*back)/(1.4*1.4));
      float fresnel=.027778+.972222*pow(1.-back,5.);
      entry=.88*back*(1.-fresnel)*skinFilter(digitDepth/internal);
    }
    #ifdef PEOPLE_HAND_LIGHT
      // First angular moment of the solid angle hidden by the other
      // fingers. Some lost flux returns through nearby tissue.
      float sun=handBeam(l);
      beam.rgb*=mix(vec3(sun),vec3(1.),(1.-sun)*pigment*vec3(.39,.20,.12));
      entry*=sqrt(handSky());
    #endif
  #endif
  // Light returned by nearby skin in concavities. Transfer only part
  // of the energy hidden from this point, weighted by albedo twice.
  float cavity=openness*(1.-openness);
  vec3 bounce=.38*cavity*pigment*(1.-beam.rgb*comes)*saturate(cosine+.48);
  // A wider, low-energy shoulder at the boundary between full sun
  // and shadow. Broadest in red, restricted to the penumbra.
  beam.rgb+=vec3(.27,.12,.06)*beam.rgb*(1.-beam.rgb);
  // Transmission through a thin wall samples the entry pigment once.
  vec3 diffuse=lit.directDiffuse+light.color*RECIPROCAL_PI*
    (pigment*(into*beam.rgb*comes+bounce)+sqrt(pigment)*entry);
  // Keep the dielectric reflection sharp and achromatic. Reduce grazing
  // specular on down, especially where a normal map faces past the eye.
  light.color*=beam.b*comes*openness*smoothstep(0.,.16,dot(n,v))*mix(.69,1.,lipFilm);
  m.roughness=mix(m.roughness,mix(.81,.34,lipFilm),pow(1.-saturate(dot(n,v)),3.));
  #if defined(PEOPLE_FACE) || defined(PEOPLE_BODY)
    // Share the incident energy between the stratum corneum and its
    // surface film. On the body the film thins along the same furrows
    // that deflect the normal. Skip the second BRDF at crowd distances.
    float coat=(1.-lipFilm)*film*.48;
    if(coat>.001){
      IncidentLight glint=light;
      glint.color*=coat;
      light.color*=1.-coat;
      PhysicalMaterial top=m;
      top.roughness=clamp(.405-.122*film+.23*(m.roughness-.45),.285,.5);
      RE_Direct_Physical(glint,p,n,v,cc,top,lit);
    }
  #endif
  RE_Direct_Physical(light,p,n,v,cc,m,lit);
  lit.directDiffuse=diffuse;
}
#undef RE_Direct
#define RE_Direct skinDirect
`;

// Incoming sky on the far side is independent of the receiving side's
// occlusion. Add after the AO pass. No ambient source means zero flux.
const throughSky=/* glsl */`
#ifdef PEOPLE_HAND_LIGHT
  float sky=handSky();
  // A rough, partly occluded stratum corneum sees only a fraction of
  // the sky at a grazing angle. Suppress the bright rim inside a fold.
  float limb=1.-saturate(dot(normal,geometryViewDir));
  float broad=mix(.80,.43,limb*limb);
  reflectedLight.indirectSpecular*=sky*sky*mix(1.,broad,fingerGloss.x);
  reflectedLight.indirectDiffuse*=sky*(1.+.69*(1.-sky)*pigment);
#endif
// One diffuse return from the nearby tissue, strongest in the red.
// AO has already limited the available incoming energy here.
// Include the broad, multiply scattered return in deep recesses.
reflectedLight.indirectDiffuse*=1.+(1.-openness)*(pigment+vec3(.39,.31,.26));
#ifdef PEOPLE_FACE
  // A thin saliva film sees reflected sky through the moving opening.
  // Three already provides this term from an environment map, if present.
  #ifndef USE_ENVMAP
    {
      vec3 reflected=reflect(-geometryViewDir,normal);
      vec3 incoming=vec3(0.);
      #ifdef NADIR_DAYLIGHT
        vec3 skyRay=reflected*mat3(viewMatrix);
        incoming=dayAmbient(skyRay,peopleVis);
      #elif NUM_HEMI_LIGHTS > 0
        for(int j=0;j<NUM_HEMI_LIGHTS;j++){
          incoming+=getHemisphereLightIrradiance(hemisphereLights[j],reflected)*RECIPROCAL_PI;
        }
      #endif
      float nv=saturate(dot(geometryViewDir,normal));
      float grazing=pow(1.-nv,5.);
      float fresnel=mix(.026+.32*grazing,.021+.979*grazing,lipFilm);
      float visible=mix((.25+.61*film)*smoothstep(.0,.24,nv),1.,lipFilm);
      reflectedLight.indirectSpecular+=incoming*(openness*openness*visible*fresnel);
    }
  #endif
  vec3 outer=opposite();
  vec3 skyAtEntry=vec3(0.);
  #ifdef NADIR_DAYLIGHT
    skyAtEntry=dayAmbient(outer*mat3(viewMatrix),peopleVis);
  #elif NUM_HEMI_LIGHTS > 0
    for(int j=0;j<NUM_HEMI_LIGHTS;j++){
      skyAtEntry+=getHemisphereLightIrradiance(hemisphereLights[j],outer)*RECIPROCAL_PI;
    }
  #endif
  if(wallLength<20.)
    reflectedLight.indirectDiffuse+=.58*skyAtEntry*sqrt(pigment)*skinFilter(wallLength);
#endif
`;

const eyeLight=faceSunGLSL+/* glsl */`
uniform vec3 irisColour;
uniform float lid,eyeSide,hippus,softMaturity;
varying vec3 socket;
// Circular noise for the iris stroma. Interpolate through the angular
// seam and decorrelate the two irises without a new texture.
float irisFibre(float turns,float phase){
  float t=turns*phase+eyeSide*3.89;
  vec2 i=mod(floor(t)+vec2(0.,1.),turns);
  vec2 f=fract((i+eyeSide*71.)*vec2(.1031));
  f*=f+33.33;
  f=fract(f*(f+f));
  return mix(f.x,f.y,smoothstep(0.,1.,fract(t)))*2.-1.;
}
varying vec4 opening;
varying vec2 lidGap;
varying vec2 plane;
varying mat3 eyeFrame;
vec3 eyeBase,cup,skyReflection;
float glint,blur,meniscus;
void eyeDirect(IncidentLight light,vec3 p,vec3 n,vec3 v,vec3 cc,PhysicalMaterial m,inout ReflectedLight lit){
  vec4 beam=faceSun(n,light.direction);
  float nl=saturate((dot(cup,light.direction)+.16)/1.16)*smoothstep(-.2,.36,dot(n,light.direction));
  vec3 h=normalize(v+light.direction);
  float cone=max(0.,1.-dot(n,h));
  // Integrate a small highlight over the footprint of a fragment.
  // Mirror the light source in the cornea. A softer lobe survives
  // a grazing view of the tear film without creating a second sun.
  float reflection=(.00265*exp(-cone/blur)+.00013*exp(-cone/(5.*blur)))/blur;
  lit.directDiffuse+=light.color*beam.rgb*eyeBase*RECIPROCAL_PI*nl;
  float line=meniscus*exp(-68.*pow(abs(dot(h,eyeFrame[0])-dot(n,eyeFrame[0])),2.));
  lit.directSpecular+=light.color*beam.b*(reflection*glint+.095*line);
}
#undef RE_Direct
#define RE_Direct eyeDirect
`;

const eyeSurface=/* glsl */`
vec3 viewLocal=normalize(transpose(eyeFrame)*vViewPosition);
float r=length(plane);
float fine=length(fwidth(plane));
vec3 cornea=vec3(plane,sqrt(max(60.84-r*r,1.)))/7.8;
vec3 ball=vec3(plane,sqrt(max(144.-r*r,1.)))/12.;
vec3 wet=normalize(mix(cornea,ball,smoothstep(5.2,6.6,r)));
vec3 ray=refract(-viewLocal,normalize(cornea),.7485);
vec2 q=plane+ray.xy*(cornea.z*7.8-4.7)/max(-ray.z,.25);
float radius=length(q);
float angle=atan(q.y,q.x+1.e-6);
// Interrupt the radial fibres with the uneven collarette and the
// concentric contraction furrows in the outer iris.
float phase=angle*RECIPROCAL_PI2;
float arc=irisFibre(13.,phase);
float ring=radius+.24*arc+.13*irisFibre(27.,phase+radius*.004);
float collarette=1.-smoothstep(.07,.38+fine,abs(ring-2.7));
float folds=phase+.003*arc*radius+.002*collarette*irisFibre(21.,phase);
float footprint=fine/max(radius,1.);
float fibres=irisFibre(61.,folds)*(1.-smoothstep(.050,.17,footprint))
  +.58*irisFibre(110.,folds-.003*radius)*(1.-smoothstep(.027,.095,footprint));
fibres+=.44*irisFibre(177.,folds)*(1.-smoothstep(.017,.059,footprint));
float day=0.;
#ifdef NADIR_DAYLIGHT
  day=saturate(dayFill(sun.y).g);
#elif NUM_HEMI_LIGHTS > 0
  day=saturate(.6*hemisphereLights[0].skyColor.g);
#endif
// Shared autonomic fluctuations, in mm. Keep the two pupils coupled.
float pupil=mix(2.76-.37*softMaturity,1.88-.14*softMaturity,day)+hippus;
float edge=.10+.32*fine;
float detail=1.-smoothstep(.16,.68,fine);
float furrows=.13*smoothstep(3.2,4.4,radius)*sin(11.*ring+sin(angle*5.));
vec3 iris=irisColour*(1.21+detail*(.58*fibres+.33*collarette+furrows));
iris*=mix(vec3(1.13,.77,.48),vec3(.82,1.,1.02),smoothstep(2.,4.,radius+.22*fibres));
iris*=1.-.83*smoothstep(4.24,5.57,radius+.12*fibres);
iris=mix(vec3(.0015),iris,smoothstep(pupil-edge,pupil+edge,radius));
// Blood supply shows through at the canthi. The lid limits the solid
// angle of sky seen by the sclera even when the sun is unobstructed.
vec3 white=mix(vec3(.42,.389,.353),vec3(.38,.235,.20),.77*smoothstep(6.7,11.,r));
// Superficial conjunctival vessels radiate from the corners, fading
// at the limbus. Work in eye space and filter at the pixel footprint.
float vesselPhase=plane.y+.47*sin(1.42*plane.x+plane.y*.64)+.16*sin(plane.x*3.1);
float capillary=1.-smoothstep(.016,.095+.52*fine,abs(sin(vesselPhase*1.74)));
float corner=smoothstep(6.1,10.6,abs(plane.x));
white*=1.-vec3(.035,.32,.28)*capillary*corner*(1.-smoothstep(.16,.71,fine));
white*=1.-softMaturity*vec3(.024,.043,.076);
float mask=1.-smoothstep(5.27-edge,5.98+edge,r);
white*=.72+.28*smoothstep(5.6,6.75,r);
// Distances in mm from the moving lid margins. The pupil and iris
// move under them. Soft contact on the upper edge and a wet film just
// above the lower edge follow the expression, even with oblique eyes.
float above=smoothstep(-.25,3.8+.35*fine,lidGap.x);
float below=smoothstep(-.28,1.67+.35*fine,lidGap.y);
meniscus=(1.-smoothstep(.04,.31+.57*fine,abs(lidGap.y-.27)))
  *.28/(.28+.5*fine)*smoothstep(.15,.83,lidGap.x);
float sees=opening.w*(1.-.68*lid);
eyeBase=mix(white,iris,mask)*(.24+.76*smoothstep(.32,.98,sees));
// Work in the head frame so occlusion follows the lid, never the iris.
// Approximate the lower margin from the People eye aperture in mm.
float along=socket.x*eyeSide;
float margin=socket.y+5.23-.031*(along-1.6)*(along-1.6)-.87*lid;
float tear=1.-smoothstep(.055,.32+fine*.51,abs(margin-.41));
tear*=(1.-smoothstep(7.,10.,abs(along)))*(1.-smoothstep(.16,.53,lid));
meniscus=mix(tear,meniscus,.78)*sees;
eyeBase*=mix(vec3(.33,.25,.23),vec3(1.),above)*(.67+.33*below);
eyeBase*=mix(vec3(.81,.52,.45),vec3(1.),smoothstep(.0,1.47,margin));
diffuseColor.rgb=eyeBase;
normal=normalize(eyeFrame*wet);
// Height of the anterior stroma in mm. Its folded surface lies
// behind the clear cornea, so never perturb the catchlight normal.
float ridge=detail*(.037*fibres+.09*collarette+.19*furrows)
  *smoothstep(pupil,pupil+.46,radius);
vec2 dx=dFdx(q),dy=dFdy(q);
float det=dx.x*dy.y-dy.x*dx.y;
vec2 slope=(vec2(dy.y,-dy.x)*dFdx(ridge)+vec2(-dx.y,dx.x)*dFdy(ridge))
  *det/max(1.e-9,det*det);
slope*=inversesqrt(1.+6.*dot(slope,slope));
cup=normalize(eyeFrame*mix(wet,vec3(-q*.10-slope,1.),mask));
vec3 back=reflect(-viewLocal,wet);
float away=length((back.xy-opening.xy)/vec2(1.05,max(sees,.12)))
          +1.-smoothstep(-.22,.16,back.z);
// Do not re-image the same point source where the steep cornea
// transitions to the flatter globe. Outside the limbus the diffuse
// reflection of the tear film replaces the sharp specular peak.
float cornealDisc=1.-smoothstep(4.44,5.46,r);
glint=cornealDisc*(1.-smoothstep(.73,1.28,away))*smoothstep(.09,.55,sees)*smoothstep(-.23,.56,lidGap.x);
// A wet cornea reflects the actual sky independently of the direct
// glint. Its horizon moves with the gaze and the viewing angle.
vec3 reflected=(eyeFrame*back)*mat3(viewMatrix);
float fresnel=.025+.975*pow(1.-saturate(dot(viewLocal,wet)),5.);
vec3 environment=vec3(0.);
#ifdef NADIR_DAYLIGHT
  environment=mix(dayHorizon(reflected),dayFill(sun.y)*vec3(.17,.34,.58),
      smoothstep(.08,.72,reflected.y));
#elif NUM_HEMI_LIGHTS > 0
  for(int j=0;j<NUM_HEMI_LIGHTS;j++){
    environment+=getHemisphereLightIrradiance(hemisphereLights[j],eyeFrame*back)*RECIPROCAL_PI;
  }
#endif
// The solar disc is occluded sharply by the lid. A much wider
// portion of the sky remains visible through the same opening.
float skyOpening=(1.-smoothstep(.84,1.69,away))*smoothstep(.04,.44,sees);
// The lid clips the angular extent of the reflection. The visible
// sky darkens smoothly across the wet surface as the eye narrows.
float windowLight=1.-smoothstep(.32,1.12,away);
// Resolve the reflected horizon against the darker ground hemisphere.
// Filter its edge at distance and move it with the viewer and the eye.
float horizon=smoothstep(-.21-.22*fine,.19+.22*fine,reflected.y);
skyReflection=environment*skyOpening*fresnel*(.76+1.63*windowLight)*mix(.15,1.,horizon);
skyReflection+=environment*(.066*meniscus);
// Keep the visible sky's integrated energy while concentrating some
// radiance into its bright sunward opening. Use the incident azimuth
// in world space. Unlike a painted spot this moves across the cornea
// with the head, viewpoint and time of day, and vanishes at night.
vec3 horizontal=vec3(faceDirectionWorld.x,0.,faceDirectionWorld.z);
float clear=faceBlend*smoothstep(.03,.34,length(horizontal));
vec3 brightSky=normalize(horizontal+vec3(0.,max(.011,length(horizontal)*.19),0.));
float spread=.0037+min(.3,.0021*fine*fine);
float focus=exp(-max(0.,1.-dot(reflected,brightSky))/spread)/spread;
skyReflection+=environment*skyOpening*fresnel*clear*focus*.16*cornealDisc
  *smoothstep(-.1,.94,lidGap.x);
blur=.00123+.0031*(1.-cornealDisc)+min(.08,.0013*fine*fine);
`;

// Capture the original arm weights before adding shoulder helper joints.
// The same diffuse and specular occlusion must reach the cloth and skin.
function armContact(mesh,field){
  const {geometry:g,material:m,skeleton}=mesh;
  const {skinIndex:joints,skinWeight:weights}=g.attributes;
  if(!skeleton||!joints||!weights||!field.armExposure||!m.aoMap)return;
  const segments=skeleton.bones.map(b=>{
    const match=/^(Left|Right)(Shoulder|Arm|ForeArm|Hand.*)$/.exec(b.name);
    if(!match)return null;
    const limb=match[2];
    return {component:(match[1]==='Left'?0:2)+Number(limb==='ForeArm'||limb.startsWith('Hand')),
      strength:limb==='Shoulder'?.38:limb==='Hand'?.84:limb.startsWith('Hand')?.38:1};
  });
  const data=new Uint8Array(4*joints.count);
  let affected=false;
  for(let i=0;i<joints.count;i++)for(let j=0;j<4;j++){
    const s=segments[joints.getComponent(i,j)],w=weights.getComponent(i,j);
    if(!s||!w)continue;
    affected=true;
    const k=4*i+s.component;
    data[k]=Math.min(255,data[k]+Math.round(255*w*s.strength));
  }
  if(!affected)return;
  g.setAttribute('armContact',new BufferAttribute(data,4,true));
  m.defines.PEOPLE_ARM_AO=1;
  return shader=>{
    shader.uniforms.armExposure=field.armExposure;
    shader.vertexShader='attribute vec4 armContact; uniform vec4 armExposure; varying float armFree;\n'+
      shader.vertexShader.replace('#include <begin_vertex>','$&\narmFree=clamp(dot(armContact,armExposure),0.,1.);');
    shader.fragmentShader='varying float armFree;\n'+shader.fragmentShader;
  };
}
const contactAO=sample=>ShaderChunk.aomap_fragment.replace('texture2D( aoMap, vAoMapUv ).r',sample);

// A material frame in bind millimetres, independent of UV packing, pose
// and world origin. Reuse the native digit order and existing attributes.
// The terminal extent is measured on the exported pad, including thumbs.
export function digitalFrames(mesh,seed=0,hands){
  const {skeleton:s,geometry:{attributes:{skinIndex:j,digitPad:pad,position}}}=mesh;
  if(!s?.boneInverses||!j||!pad)return;
  hands??=palmFrames(mesh);
  const first=new Vector2(),rows=[],spans=[],hinges=[],tips=[],sample=new Vector3();
  const point=i=>new Vector3().setFromMatrixPosition(s.boneInverses[i].clone().invert());
  for(const [side,name] of ['Left','Right'].entries()){
    const start=s.bones.findIndex(b=>b.name===name+'HandThumb1');
    if(start<0)return;
    first.setComponent(side,start);
    for(const [digit,finger] of ['Thumb','Index','Middle','Ring','Pinky'].entries()){
      const end=start+3*digit+2;
      if([0,1,2].some(k=>s.bones[end-k]?.name!==name+'Hand'+finger+(3-k)))return;
      const origin=point(end),along=origin.clone().sub(point(end-1)).normalize();
      const across=(digit?new Vector3(side?-1:1,0,0):new Vector3(0,0,1)).cross(along).normalize();
      const base=point(end-2),middle=point(end-1);
      // Negative first length distinguishes thumb MCP/IP from PIP/DIP.
      hinges.push(new Vector4((digit?1:-1)*1000*base.distanceTo(middle),
        1000*middle.distanceTo(origin),1000*across.dot(base.sub(middle)),0));
      const row=v=>new Vector4(1000*v.x,1000*v.y,1000*v.z,-1000*v.dot(origin));
      const key=Math.imul(seed^(1+5*side+digit),0x9e3779b1);
      const phase=((key^(key>>>16))>>>0)/4294967296;
      rows.push(row(across),row(along),new Vector4(phase,0,0,0));
      tips.push({dorsal:along.clone().cross(across),z:0,points:[]});
    }
  }
  for(let i=0;i<j.count;i++){
    const bone=j.getX(i);
    for(let side=0;side<2;side++){
      const index=bone-first.getComponent(side);
      if(index<0||index>=15||index%3!==2)continue;
      const meta=rows[side*15+index];
      if(position&&pad.getY(i)>2){
        const tip=tips[5*side+(index-2)/3];
        const z=1000*sample.fromBufferAttribute(position,i).dot(tip.dorsal);
        if(pad.getY(i)>meta.y)tip.z=z;
        tip.points.push({x:pad.getX(i),y:pad.getY(i),z});
      }
      meta.y=Math.max(meta.y,pad.getY(i));
      if(pad.getY(i)>2)meta.z=Math.max(meta.z,Math.abs(pad.getX(i)));
    }
  }
  for(let i=2;i<rows.length;i+=3){
    const meta=rows[i];
    meta.y=Math.min(36,Math.max(7,meta.y));
    meta.z=Math.min(13,Math.max(4,meta.z));
    // Reference ridge spacing in mm, fixed for the lifetime of the mesh.
    const spacing=.472+.011*(meta.z-7)+.0031*(meta.y-17)+.084*(meta.x-.5);
    meta.w=Math.max(.365,Math.min(.526,spacing));
    const reach=meta.z*(.546+.172*Math.sin(meta.x*53.47));
    // Fit a sagittal arc tangent to the most distal point on this
    // phalanx. Restrict the fit to the central, volar part of the pad.
    // In a section with setback d and depth z, 2 R d = z² + d².
    const tip=tips[(i-2)/3];
    let num=0,den=0;
    for(const point of tip.points){
      const d=meta.y-point.y,z=tip.z-point.z;
      if(d<.05||d>meta.z||z<=0||Math.abs(point.x)>.48*meta.z)continue;
      num+=d*(z*z+d*d);den+=2*d*d;
    }
    const radius=den?Math.max(.38*meta.z,Math.min(1.16*meta.z,num/den)):0;
    spans.push(new Vector4(reach,
      meta.y*(.183+.061*Math.cos(meta.x*32.45)),tip.z,radius));
  }
  const axes=[],scale=new Vector2(1,1),wrists=[new Vector4(0,0,0,0),new Vector4(0,0,0,0)];
  for(const [side,h] of hands.entries()){
    if(!h){axes.push(new Vector4(),new Vector4());continue;}
    wrists[side].set(h.origin.x*1000,h.origin.y*1000,h.origin.z*1000,1/(1000*h.length));
    for(const v of [h.radial,h.forward])
      axes.push(new Vector4(1000*v.x,1000*v.y,1000*v.z,-1000*v.dot(h.origin)));
    // Scale only the placement of the eminences and creases from the
    // reference MCP span. Preserve physical millimetres for ridge pitch.
    scale.setComponent(side,h.length/.07851);
  }
  return {digitAxes:{value:rows},digitStart:{value:first},digitSpan:{value:spans},digitHinge:{value:hinges},
    palmAxes:{value:axes},palmScale:{value:scale},wristFrame:{value:wrists},
    atlasMM:{value:new Vector2(...atlasSpans(mesh.geometry,hands))}};
}

const digitVertex=/* glsl */`
attribute vec4 digitChart;
attribute vec4 digitPad;
varying vec4 palmOrTissue;
vec4 palmarChart;
varying vec4 digitFold,hingeFrame;
varying vec4 printFrame;
varying vec4 printMetrics;
#ifdef PEOPLE_DIGIT_FRAME
  uniform vec4 digitAxes[30],palmAxes[4];
  uniform vec2 digitStart;
  uniform vec4 digitSpan[10],digitHinge[10];
#endif
${jointRelief}
void fingerChart(){
  hingeFrame=vec4(34.,22.,0.,0.);
  digitFold=digitChart;
  palmarChart=vec4(0.);
  printFrame=vec4(digitPad.xy,.5,17.);
  printMetrics=vec4(7.,.428,3.860038,3.);
  #if defined(PEOPLE_DIGIT_FRAME) && defined(USE_SKINNING)
    int side=abs(skinIndex.x-digitStart.x-7.)<abs(skinIndex.x-digitStart.y-7.)?0:1;
    int hand=side*2;
    vec4 pointMM=vec4(position,1.);
    // Interpolate signed support before applying the angular taper.
    // The palm stores its rest chart so smoothing a triangle does not
    // also slide the crease lines across it.
    vec2 palm=vec2(dot(palmAxes[hand],pointMM),dot(palmAxes[hand+1],pointMM));
    palmarChart=vec4(digitPad.w!=0.?digitPad.xy:palm,digitPad.zw);
    // The metacarpal chart ends before the terminal phalanx. Reuse
    // its XY interpolators here, keeping the same WebGL slot budget.
    #ifdef PEOPLE_RAISED
      palmarChart=vec4(digitPad.w,digitPad.y,digitPad.z,0.);
    #endif
    float index=skinIndex.x-digitStart[side];
    // Extend the finger frame one ring into the hand. Interpolating
    // against a zero origin instead would drop 30–80 mm across one
    // edge and over-filter the crests on the proximal phalanx.
    if((index<0.||index>=15.)&&(digitChart.y>0.||digitPad.w>0.))index=skinIndex.y-digitStart[side];
    if(index>=0.&&index<15.){
      int row=3*int(floor(index/3.))+side*15;
      printFrame=vec4(dot(digitAxes[row],pointMM),dot(digitAxes[row+1],pointMM),digitAxes[row+2].xy);
      hingeFrame=digitHinge[row/3];
      hingeFrame.z=printFrame.x-hingeFrame.z*clamp(2.-digitChart.x,0.,1.);
      vec4 span=digitSpan[row/3];
      printMetrics=vec4(digitAxes[row+2].zw,span.xy);
      if(span.w>0. && printFrame.y>printFrame.w-span.w){
        // A flat projection collapses pitch at the apex. Unroll the
        // cap by the arc minus its chord projection. The cubic matches
        // acos(v)-sqrt(1-v²) and its slopes at v=0 and v=1. Continue
        // smoothly a short distance across the dorsal transition.
        vec3 dorsal=cross(digitAxes[row+1].xyz,digitAxes[row].xyz)*1.e-6;
        float v=(span.z-dot(dorsal,position*1000.))/span.w;
        v=v<0.?v/(1.-2.*v):min(1.,v);
        float arc=(1.-v)*(1.-v)*(.57079633+.14159265*v);
        float fromBase=1.+(printFrame.y-printFrame.w)/span.w;
        printFrame.y+=span.w*arc*smoothstep(0.,.61,fromBase);
      }
    }
  #endif
  palmOrTissue=palmarChart;
  palmarChart.w=max(0.,palmarChart.w);
}
`;

export function dressSurface(mesh,lid,field,personal){
  const m=mesh.material,profile=m.userData.this;
  const arm=(m.name==='body'||profile?.toile)&&armContact(mesh,field);
  if(arm&&profile?.toile){
    m.onBeforeCompile=shader=>{
      arm(shader);
      shader.fragmentShader=shader.fragmentShader.replace('#include <aomap_fragment>',
        contactAO('mix(texture2D(aoMap,vAoMapUv).r,1.,.89*armFree)'));
    };
  }
  if(profile?.bouche&&mesh.geometry.hasAttribute('_kind')&&mesh.geometry.attributes.color?.itemSize===4){
    dressMouth(m,field,mesh.geometry.attributes._dental?.itemSize===4);
    return;
  }
  const live=!!field.livingBody&&mesh.geometry.hasAttribute('_live');
  function shadowPasses(deform){
    mesh.customDepthMaterial=new MeshDepthMaterial({depthPacking:RGBADepthPacking});
    mesh.customDistanceMaterial=new MeshDistanceMaterial();
    for(const pass of [mesh.customDepthMaterial,mesh.customDistanceMaterial]){
      pass.defines={PEOPLE_FACE:m.defines.PEOPLE_FACE??false,PEOPLE_BODY:m.defines.PEOPLE_BODY??false,
        PEOPLE_DIGIT_FRAME:m.defines.PEOPLE_DIGIT_FRAME??false,
        PEOPLE_ADAPTED:m.defines.PEOPLE_ADAPTED??false,PEOPLE_LIVE:live,PEOPLE_MIDPOINT:m.defines.PEOPLE_MIDPOINT??false,
        PEOPLE_EXTRA_BONES:m.defines.PEOPLE_EXTRA_BONES??false,PEOPLE_DYNAMIC:m.defines.PEOPLE_DYNAMIC??false};
      pass.onBeforeCompile=deform;
    }
  }
  if(live){
    m.defines.PEOPLE_LIVE=1;
    if(mesh.geometry.hasAttribute('_live2'))m.defines.PEOPLE_MIDPOINT=1;
    if(mesh.geometry.hasAttribute('extraBones'))m.defines.PEOPLE_EXTRA_BONES=1;
    if(field.dynamicBody)m.defines.PEOPLE_DYNAMIC=1;
    if(profile?.toile!=null){
      m.onBeforeCompile=shader=>livingShader(shader,field);
      shadowPasses(m.onBeforeCompile);
      return;
    }
  }
  if(profile?.teint&&m.normalMap&&m.aoMap){
    const g=mesh.geometry;
    if(g.hasAttribute('skinJoin')&&field.faceTint&&field.headTint)m.defines.PEOPLE_SKIN_JOIN=1;
    let prints;
    if(m.name==='face'){
      m.defines.PEOPLE_FACE=1;
      expressionNormals(g);
      ensureThickness(g);
    }else if(m.name==='body'){
      m.defines.PEOPLE_BODY=1;
      if(personal?.atlas)m.defines.PEOPLE_VASCULAR=1;
      const hands=bindKnuckles(mesh);
      prints=digitalFrames(mesh,personal?.seed,hands);
      if(prints){
        m.defines.PEOPLE_DIGIT_FRAME=1;
        const light=bindHandLight(mesh,prints);
        if(light){
          m.defines.PEOPLE_HAND_LIGHT=1;
          prints.handNodes=light.uniform;
        }
      }
    }
    const position=skinLandmarks(mesh);
    const adapted=position!==g.attributes.position;
    if(adapted)g.setAttribute('skinReference',position);
    m.defines.PEOPLE_ADAPTED=adapted;
    // A material can be replaced independently. Require its own marker
    // before consuming the blue channel, including on a mixed-version GLB.
    const skinField=personal?.surface&&profile.vascularField==='surface-1'&&
      profile.skinProfile?.version===1&&profile.skinProfile.vessels==='sheet.b';
    if(skinField)m.defines.PEOPLE_SURFACE_VESSELS=1;
    const source=personal?.surface&&!skinField?{...personal,surface:false,atlas:false}:personal;
    if(!source?.atlas)delete m.defines.PEOPLE_VASCULAR;
    g.setAttribute('skinVessel',new BufferAttribute(vascularWeights(mesh,position,source),4));
    // The solar, lamp and colour passes all see the same displaced skin.
    function deform(shader){
      if(live)livingShader(shader,field);
      Object.assign(shader.uniforms,field);
      const raised=!!shader.defines?.PEOPLE_RAISED;
      shader.vertexShader='#ifdef PEOPLE_ADAPTED\nattribute vec3 skinReference;\n#else\n#define skinReference position\n#endif\n'+
        lidContact+softTissueGLSL+skinShape+shader.vertexShader
        .replace('#include <morphtarget_vertex>',`$&
          vec3 moved=skinOffset(skinReference,normal,uv);
          #ifdef PEOPLE_FACE
            // Project the moving margin, keeping its smooth expression
            // normals. Differentiating the correction would stamp a
            // facet at each contact edge into the shaded lid.
            transformed.z+=lidLift(transformed+moved);
            transformed+=normal*(.001*sculptMM(uv*1024.));
          #endif
          transformed+=moved;`);
      if(prints){
        Object.assign(shader.uniforms,prints);
        const shape=raised?papillaryShape:'';
        shader.vertexShader=digitVertex+shader.vertexShader
          .replace('void main() {',shape+'\nvoid main() {')
          .replace('#include <begin_vertex>',`$&
            fingerChart();
            #if defined(PEOPLE_DIGIT_FRAME) && defined(USE_SKINNING)
              if(digitFold.y>.12&&digitFold.x>1.53&&digitFold.x<3.44){
                float start=abs(skinIndex.x-digitStart.x-7.)<abs(skinIndex.x-digitStart.y-7.)?digitStart.x:digitStart.y;
                float idx=skinIndex.x-start;
                if(idx>=0.&&idx<15.){
                  float root=3.*floor(idx/3.);
                  float bone=start+root+step(2.5,digitFold.x);
                  vec3 along=digitAxes[int(root)+1+(start==digitStart.x?0:15)].xyz*.001;
                  vec3 proximal=normalize(mat3(getBoneMatrix(bone))*along);
                  vec3 distal=normalize(mat3(getBoneMatrix(bone+1.))*along);
                  hingeFrame.w=smoothstep(.10,1.45,length(proximal-distal));
                  float mm=jointReliefMM(digitFold,hingeFrame,hingeFrame.z,
                    printFrame.z,printMetrics.x,0.,0.).x;
                  transformed+=normal*(.001*mm*(1.-palmarChart.w));
                }
              }
            #endif`);
        if(raised)shader.vertexShader=shader.vertexShader.replace('transformed+=moved;',`
          $&
          vec3 reliefShift=raisedPad();
          #ifdef PEOPLE_DIGIT_TURN
            // The close patch is rigidly assigned to the terminal bone.
            // Pull its cage-normal correction back through that bone so
            // the actual crest moves with the skin even in shadow passes.
            mat3 boneBasis=mat3(bindMatrixInverse*boneMatX*bindMatrix);
            vec3 turnAxis=transpose(boneBasis)*fingerTurn;
            vec3 swing=cross(turnAxis,reliefShift);
            reliefShift+=2.*(swing+cross(turnAxis,swing))/(1.+dot(turnAxis,turnAxis));
          #endif
          transformed+=reliefShift;
          #ifdef STANDARD
            printShift=vec4(mat3(modelViewMatrix)*mat3(skinMatrix)*reliefShift*1000.,digitPad.y);
          #endif`);
      }
    }
    shadowPasses(deform);
    m.onBeforeCompile=shader=>{
      deform(shader);
      if(m.defines.PEOPLE_SKIN_JOIN){
        const face=m.name==='face';
        shader.uniforms.neighbourTint=face?field.headTint:field.faceTint;
        shader.uniforms.neighbourSheet=face?field.headSheet:field.faceSheet;
        shader.vertexShader='attribute vec3 skinJoin; varying vec3 peerChart;\n'+
          shader.vertexShader.replace('#include <begin_vertex>','$&\npeerChart=skinJoin;');
      }
      if(m.name==='face'||m.name==='head')shader.vertexShader=separateFaceSun(shader.vertexShader);
      if(arm)arm(shader);
      shader.vertexShader='varying vec3 skinRest,skinMoved; varying vec4 blood;\n'+
        '#ifdef PEOPLE_ADAPTED\nvarying vec3 skinBind;\n#endif\n'+
        shader.vertexShader.replace('#include <skinning_vertex>',`$&
          skinRest=skinReference*1000.;
          #ifdef PEOPLE_ADAPTED
            skinBind=position*1000.;
          #endif
          blood=skinVessel;
          #ifdef USE_SKINNING
            moved=mat3(skinMatrix)*moved;
          #endif
          skinMoved=mat3(modelViewMatrix)*moved*1000.;`);
      if(m.defines.PEOPLE_BODY&&!prints){
        shader.vertexShader=digitVertex+shader.vertexShader.replace('#include <begin_vertex>','$&\nfingerChart();');
      }
      if(m.defines.PEOPLE_NAILS){
        shader.vertexShader='attribute vec3 nailSource; varying vec3 distalBed;\n'+
          shader.vertexShader.replace('#include <begin_vertex>','$&\ndistalBed=nailSource;');
        shader.uniforms.nailLayer=m.userData.nailLayer;
        shader.fragmentShader='varying vec3 distalBed; uniform float nailLayer;\n'+
          shader.fragmentShader.replace('#include <map_fragment>',`$&
          float nailBlend=smoothstep(.04,.77,distalBed.z)*nailLayer;
          #ifdef USE_MAP
            vec3 nailSkin=texture2D(map,distalBed.xy).rgb;
            diffuseColor.rgb=mix(diffuseColor.rgb,nailSkin,nailBlend);
          #endif`);
      }
      if(m.defines.PEOPLE_FACE){
        shader.vertexShader='attribute vec4 _skinpath; varying vec4 skinWall;\n'+
          shader.vertexShader.replace('#include <skinnormal_vertex>',`$&
            vec3 outerNormal=_skinpath.xyz;
            #ifdef USE_SKINNING
              outerNormal=mat3(skinMatrix)*outerNormal;
            #endif
            skinWall=vec4(normalize(normalMatrix*outerNormal),_skinpath.w);`);
      }
      shader.fragmentShader=shader.fragmentShader
        .replace('#include <lights_physical_pars_fragment>','$&\n'+skinLight+skinFunctions)
        .replace('#include <normal_fragment_maps>',`$&
          #ifdef PEOPLE_NAILS
            // Retire the painted plate normal before applying the new
            // skin relief so the nail mask cannot flatten the cuticle.
            normal=normalize(mix(normal,nonPerturbedNormal,.95*nailBlend));
            roughnessFactor=mix(roughnessFactor,.57,nailBlend);
          #endif
          `+skinDetail)
        .replace('#include <lights_physical_fragment>',`$&
          #ifdef PEOPLE_HAND_LIGHT
            // Dielectric F0 from the same IOR as the transmitted ray.
            material.specularColor=mix(material.specularColor,vec3(.027778),fingerGloss.x);
            material.specularColorBlended=mix(material.specularColorBlended,vec3(.027778),fingerGloss.x);
          #endif`)
        .replace('#include <opaque_fragment>',`
          #ifdef PEOPLE_SURFACE_VESSELS
            if(skinMapView>.5){
              // A material-space inspection of the original field. Keep
              // a little of the surface orientation for depth perception.
              float facing=abs(dot(normalize(vViewPosition),nonPerturbedNormal));
              float strength=smoothstep(.036,.31,sheet.b);
              outgoingLight=mix(vec3(.019,.050,.055),vec3(.29,1.30,.78),strength)*(.48+.52*facing);
            }
          #endif
          $&`)
        .replace('#include <aomap_fragment>',contactAO('openness')+'\n'+throughSky);
    };
  }
  const eye=profile?.oeil;
  if(eye?.iris?.length===3&&mesh.geometry.hasAttribute('_seen')){
    const irisColour={value:new Vector3().fromArray(eye.iris)};
    m.onBeforeCompile=shader=>{
      shader.vertexShader=separateFaceSun(shader.vertexShader);
      Object.assign(shader.uniforms,field,{lid,irisColour,eyePose:{value:mesh.quaternion},eyeSide:{value:Math.sign(mesh.position.x)}});
      shader.vertexShader=`attribute vec4 _seen;
        uniform vec4 eyePose;
        varying vec3 socket;
        uniform vec3 lidEdges[4];
        uniform mat4 socketFromWorld;
        varying vec2 lidGap;
        varying vec4 opening;
        varying vec2 plane;
        varying mat3 eyeFrame;
      `+shader.vertexShader.replace('#include <begin_vertex>',`$&
        opening=vec4(_seen.xyz*2.-1.,_seen.w);
        plane=position.xy*1000.;
        socket=(position+2.*cross(eyePose.xyz,cross(eyePose.xyz,position)+eyePose.w*position))*1000.;
        mat4 irisToSocket=socketFromWorld*modelMatrix;
        vec2 pointMM=(mat3(irisToSocket)*position).xy*1000.;
        int row=irisToSocket[3].x>0.?0:2;
        float x=pointMM.x*.1;
        vec3 basis=vec3(1.,x,x*x);
        lidGap=vec2(dot(lidEdges[row],basis)-pointMM.y,pointMM.y-dot(lidEdges[row+1],basis));
        eyeFrame=mat3(normalize(normalMatrix[0]),normalize(normalMatrix[1]),normalize(normalMatrix[2]));`);
      shader.fragmentShader=shader.fragmentShader
        .replace('#include <lights_physical_pars_fragment>','$&\n'+eyeLight)
        .replace('#include <normal_fragment_maps>','$&\n'+eyeSurface)
        .replace('#include <aomap_fragment>',`$&
          #ifdef NADIR_DAYLIGHT
            skyReflection*=peopleVis.g;
          #endif
          // Limit the studio environment behind the lids too. The
          // separate sky term already includes its own angular mask.
          reflectedLight.indirectSpecular*=skyOpening*(.54+.46*above);
          reflectedLight.indirectSpecular+=skyReflection;`);
    };
  }
}
