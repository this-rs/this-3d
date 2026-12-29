import {expressionNormals,livingShader} from './people-flesh.js';
import {lidContact} from './people-lid.js';
// WebGL adaptations of crates/people/gpu/{surface,light}.wgsl. Keep the
// loader's standard materials, shadows, fog, indirect light and tone mapping.
// RE_Direct receives incident radiance *after* distance and shadow tests.
import {dressMouth} from './people-mouth.js';
import {skinVessels} from './people-vessels.js';
import {softTissueGLSL} from './people-soft.js';
import {skinShape,skinFunctions,skinDetail} from './people-folds.js';
import {Box3,BufferAttribute,MeshDepthMaterial,MeshDistanceMaterial,RGBADepthPacking,Ray,Triangle,Vector3} from 'three';
import {fitBlink,refineFace} from './people-face-relief.js';
import {skinThickness} from './people-thickness.js';
import {faceSunGLSL} from './people-sun.js';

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

const skinLight=faceSunGLSL+/* glsl */`
vec3 pigment,dermis;
float openness,curvature,lipFilm,film;
#ifdef PEOPLE_FACE
  varying vec4 skinWall;
  // Mean free paths in mm, matching living_through in People. Evaluate
  // in linear light. A sub-mm lid contact mustn't become a pinhole.
  vec3 skinFilter(float lengthMM){
    // The thin inner face of a lid looks into the eye socket. It cannot
    // receive direct or hemispheric light through the globe. Suppress
    // that path before the thin-wall term, leaving front scatter intact.
    vec2 socket=(abs(vNormalMapUv*1024.-vec2(512.,290.))-vec2(147.,0.))/vec2(69.,48.);
    float exposed=smoothstep(.57,1.08,dot(socket,socket));
    float distanceMM=max(1.5,lengthMM);
    vec3 axial=exp(-distanceMM/vec3(2.8,.95,.6));
    // A small, longer-range diffuse tail softens the transition from
    // alar cartilage to its lining without tinting the whole head.
    vec3 tail=exp(-distanceMM/vec3(4.,1.9,1.3));
    return exposed*mix(axial,tail,.18)*(1.-smoothstep(14.,20.,distanceMM));
  }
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
    vec3 other=opposite();
    float incident=saturate((dot(other,l)+.18)/1.18);
    float back=smoothstep(-.22,.42,-cosine);
    // The light must reach the other interface. If the first surface
    // is much nearer the sun than that, the cheek or hair occludes it.
    float path=skinWall.w/mix(.68,1.,incident);
    float extra=max(0.,beam.a-path-1.);
    entry=.67*incident*back*skinFilter(path+.65*extra);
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
  #ifdef PEOPLE_FACE
    // Split the same dielectric response into a rough stratum corneum
    // and a smoother surface film. Preserve the incident shadow on both.
    float coat=(1.-lipFilm)*film*.48;
    IncidentLight glint=light;
    glint.color*=coat;
    light.color*=1.-coat;
    PhysicalMaterial top=m;
    top.roughness=clamp(.405-.122*film+.23*(m.roughness-.45),.285,.5);
    RE_Direct_Physical(glint,p,n,v,cc,top,lit);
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
// One diffuse return from the nearby tissue, strongest in the red.
// AO has already limited the available incoming energy here.
reflectedLight.indirectDiffuse*=1.+(1.-openness)*pigment;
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
  reflectedLight.indirectDiffuse+=.58*skyAtEntry*sqrt(pigment)*skinFilter(skinWall.w);
#endif
`;

const eyeLight=faceSunGLSL+/* glsl */`
uniform vec3 irisColour;
uniform float lid,eyeSide,hippus;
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
float fibres=irisFibre(61.,folds)+.58*irisFibre(110.,folds-.003*radius);
fibres+=.44*irisFibre(177.,folds)*(1.-smoothstep(.08,.33,fine));
float day=0.;
#ifdef NADIR_DAYLIGHT
  day=saturate(dayFill(sun.y).g);
#elif NUM_HEMI_LIGHTS > 0
  day=saturate(.6*hemisphereLights[0].skyColor.g);
#endif
// Shared autonomic fluctuations, in mm. Keep the two pupils coupled.
float pupil=mix(2.76,1.88,day)+hippus;
float edge=.10+.32*fine;
float detail=1.-smoothstep(.16,.68,fine);
float furrows=.13*smoothstep(3.2,4.4,radius)*sin(11.*ring+sin(angle*5.));
vec3 iris=irisColour*(1.21+detail*(.58*fibres+.33*collarette+furrows));
iris*=mix(vec3(1.13,.77,.48),vec3(.82,1.,1.02),smoothstep(2.,4.,radius+.22*fibres));
iris*=1.-.83*smoothstep(4.24,5.57,radius+.12*fibres);
iris=mix(vec3(.0015),iris,smoothstep(pupil-edge,pupil+edge,radius));
// Blood supply shows through at the canthi. The lid limits the solid
// angle of sky seen by the sclera even when the sun is unobstructed.
vec3 white=mix(vec3(.38,.337,.301),vec3(.31,.14,.12),.81*smoothstep(6.7,11.,r));
// Superficial conjunctival vessels radiate from the corners, fading
// at the limbus. Work in eye space and filter at the pixel footprint.
float vesselPhase=plane.y+.47*sin(1.42*plane.x+plane.y*.64)+.16*sin(plane.x*3.1);
float capillary=1.-smoothstep(.016,.095+.52*fine,abs(sin(vesselPhase*1.74)));
float corner=smoothstep(6.1,10.6,abs(plane.x));
white*=1.-vec3(.035,.32,.28)*capillary*corner*(1.-smoothstep(.16,.71,fine));
float mask=1.-smoothstep(5.27-edge,5.98+edge,r);
white*=.72+.28*smoothstep(5.6,6.75,r);
float sees=opening.w*(1.-.68*lid);
eyeBase=mix(white,iris,mask)*(.24+.76*smoothstep(.32,.98,sees));
// Work in the head frame so occlusion follows the lid, never the iris.
// Approximate the lower margin from the People eye aperture in mm.
float along=socket.x*eyeSide;
float margin=socket.y+5.23-.031*(along-1.6)*(along-1.6)-.87*lid;
float tear=1.-smoothstep(.055,.32+fine*.51,abs(margin-.41));
tear*=(1.-smoothstep(7.,10.,abs(along)))*(1.-smoothstep(.16,.53,lid));
meniscus=tear*sees;
eyeBase*=1.-.64*smoothstep(-1.5,3.55,socket.y+lid*5.2+.013*along*along);
eyeBase*=mix(vec3(.81,.52,.45),vec3(1.),smoothstep(.0,1.47,margin));
diffuseColor.rgb=eyeBase;
normal=normalize(eyeFrame*wet);
cup=normalize(eyeFrame*mix(wet,vec3(-q*.10,1.),mask));
vec3 back=reflect(-viewLocal,wet);
float away=length((back.xy-opening.xy)/vec2(1.05,max(sees,.12)))
          +1.-smoothstep(-.22,.16,back.z);
// Do not re-image the same point source where the steep cornea
// transitions to the flatter globe. Outside the limbus the diffuse
// reflection of the tear film replaces the sharp specular peak.
float cornealDisc=1.-smoothstep(4.44,5.46,r);
glint=cornealDisc*(1.-smoothstep(.73,1.28,away))*smoothstep(.09,.55,sees);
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
// The brow and nose restrict the reflected sky to a narrow strip.
// Keep the upper rim bright in backlight even when the solar disc
// itself is out of sight. Filter both edges of that strip in eye space.
vec2 patchSize=vec2(.32,.107)+.17*fine;
vec2 patchDistance=vec2(back.x-opening.x,-.27+reflected.y+.16*back.x*back.x)/patchSize;
float brightSky=exp(-dot(patchDistance,patchDistance))*cornealDisc;
skyReflection=environment*skyOpening*fresnel*(.76+1.63*windowLight)
  *mix(.15,1.,horizon)+environment*skyOpening*fresnel*brightSky*4.2;
// The concave meniscus receives sky below the corneal reflection.
skyReflection+=environment*(.066*tear*sees);
blur=.00123+.0031*(1.-cornealDisc)+min(.08,.0013*fine*fine);
`;

export function dressSurface(mesh,lid,field){
  const m=mesh.material,profile=m.userData.this;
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
        PEOPLE_LIVE:live,PEOPLE_MIDPOINT:m.defines.PEOPLE_MIDPOINT??false,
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
    if(m.name==='face'){
      m.defines.PEOPLE_FACE=1;
      expressionNormals(g);
      ensureThickness(g);
    }else if(m.name==='body')m.defines.PEOPLE_BODY=1;
    g.setAttribute('skinVessel',new BufferAttribute(skinVessels(g,m.name),2));
    // The solar, lamp and colour passes all see the same displaced skin.
    function deform(shader){
      if(live)livingShader(shader,field);
      Object.assign(shader.uniforms,field);
      shader.vertexShader=lidContact+softTissueGLSL+skinShape+shader.vertexShader
        .replace('#include <morphtarget_vertex>',`$&
          vec3 moved=skinOffset(position,normal,uv);
          #ifdef PEOPLE_FACE
            // Project the moving margin, keeping its smooth expression
            // normals. Differentiating the correction would stamp a
            // facet at each contact edge into the shaded lid.
            transformed.z+=lidLift(transformed+moved);
            transformed+=normal*(.001*sculptMM(uv*1024.));
          #endif
          transformed+=moved;`);
    }
    shadowPasses(deform);
    m.onBeforeCompile=shader=>{
      deform(shader);
      shader.vertexShader='varying vec3 skinRest,skinMoved; varying vec2 blood;\n'+
        shader.vertexShader.replace('#include <skinning_vertex>',`$&
          skinRest=position*1000.;
          blood=skinVessel;
          #ifdef USE_SKINNING
            moved=mat3(skinMatrix)*moved;
          #endif
          skinMoved=mat3(modelViewMatrix)*moved*1000.;`);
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
        .replace('#include <normal_fragment_maps>','$&\n'+skinDetail)
        .replace('#include <aomap_fragment>','$&\n'+throughSky);
    };
  }
  const eye=profile?.oeil;
  if(eye?.iris?.length===3&&mesh.geometry.hasAttribute('_seen')){
    const irisColour={value:new Vector3().fromArray(eye.iris)};
    m.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,field,{lid,irisColour,eyePose:{value:mesh.quaternion},eyeSide:{value:Math.sign(mesh.position.x)}});
      shader.vertexShader=`attribute vec4 _seen;
        uniform vec4 eyePose;
        varying vec3 socket;
        varying vec4 opening;
        varying vec2 plane;
        varying mat3 eyeFrame;
      `+shader.vertexShader.replace('#include <begin_vertex>',`$&
        opening=vec4(_seen.xyz*2.-1.,_seen.w);
        plane=position.xy*1000.;
        socket=(position+2.*cross(eyePose.xyz,cross(eyePose.xyz,position)+eyePose.w*position))*1000.;
        eyeFrame=mat3(normalize(normalMatrix[0]),normalize(normalMatrix[1]),normalize(normalMatrix[2]));`);
      shader.fragmentShader=shader.fragmentShader
        .replace('#include <lights_physical_pars_fragment>','$&\n'+eyeLight)
        .replace('#include <normal_fragment_maps>','$&\n'+eyeSurface)
        .replace('#include <aomap_fragment>',`$&
          #ifdef NADIR_DAYLIGHT
            skyReflection*=peopleVis.g;
          #endif
          reflectedLight.indirectSpecular+=skyReflection;`);
    };
  }
}
