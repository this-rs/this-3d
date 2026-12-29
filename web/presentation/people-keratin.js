// Two optical paths: direct reflection from the dorsal lamina, and
// light returned by either the perfused bed or the distal air interface.
// Effective coefficients in mm^-1, for an RGB approximation. They are
// rendering parameters, not measurements of any specific individual.
import {DoubleSide,MeshPhysicalMaterial} from 'three';
export const nailOptics=Object.freeze({
  ior:1.51,
  extinction:Object.freeze([.42,.57,.72]),
  returnTint:Object.freeze([.64,.55,.46]),
});

const channels=/* glsl */`
  varying vec2 donor;
  varying vec2 plate;
  varying vec4 bed;
  varying vec3 response;
  varying vec3 plateMm;
  varying float wallMm;
  varying vec3 growth;
  varying vec2 perMm;
`;

const relief=/* glsl */`
  float cellNail(vec2 i){
    vec3 a=fract(i.xyx*vec3(.1031,.11369,.13787));
    a+=dot(a,a.yzx+19.19);
    return fract((a.x+a.y)*a.z);
  }
  float grainNail(vec2 p){
    vec2 i=floor(p),u=fract(p);
    u=u*u*(3.-2.*u);
    return mix(mix(cellNail(i),cellNail(i+vec2(1,0)),u.x),
               mix(cellNail(i+vec2(0,1)),cellNail(i+1.),u.x),u.y)-.5;
  }
  vec3 nailNormal(vec3 n,vec3 p,float height){
    vec3 u=dFdx(p),v=dFdy(p),a=cross(v,n),b=cross(n,u);
    float det=dot(a,u);
    vec3 grad=a*dFdx(height)+b*dFdy(height);
    return normalize(n-grad*sign(det)/max(1.e-15,abs(det)));
  }
  float nailLobe(float x){return exp(-x*x);}
  // The axis follows the rigid plate. A derivative of UV across a
  // triangle changes discontinuously at each diagonal on the flanks.
  vec3 nailTangent(vec3 n){
    vec3 t=cross(growth,n);
    if(dot(t,t)<1.e-6)t=cross(abs(n.x)<.8?vec3(1,0,0):vec3(0,1,0),n);
    return normalize(t);
  }
  const float nailEta=1./${nailOptics.ior};
  const vec3 nailExtinction=vec3(${nailOptics.extinction.join(',')});
  const vec3 nailScatter=vec3(${nailOptics.returnTint.join(',')});
  float nailCosine(float c){return sqrt(1.-nailEta*nailEta*(1.-c*c));}
  vec3 nailReturn, nailBase, nailTau;
  float nailTransmission;
  // The return crosses the plate twice. Integrate over a single
  // representative incidence angle for the diffuse sky.
  vec3 nailLayer(float incidence){
    vec3 throughput=exp(-nailTau/nailCosine(incidence));
    return nailBase+nailReturn*throughput;
  }
`;

const incident=/* glsl */`
  void nailDirect(const in IncidentLight light, const in vec3 p, const in vec3 n,
    const in vec3 eye, const in vec3 coat, const in PhysicalMaterial mat,
    inout ReflectedLight reflected){
    float cosine=dot(light.direction,n);
    PhysicalMaterial m=mat;
    m.diffuseContribution=nailLayer(abs(cosine));
    m.diffuseColor=m.diffuseContribution;
    RE_Direct_Physical(light,p,n,eye,coat,m,reflected);
    // A restrained forward-scattered component is visible at the
    // unattached edge when the distal lamina is backlit.
    float back=max(0.,-cosine)*(.24+.76*pow4(max(0.,-dot(eye,light.direction))));
    reflected.directDiffuse+=RECIPROCAL_PI*light.color*back*nailTransmission
      *exp(-nailTau/nailCosine(cosine))*vec3(.71,.49,.33);
  }
  #undef RE_Direct
  #define RE_Direct nailDirect
`;

const optics=/* glsl */`
  float x=plate.x,y=plate.y,phase=bed.x;
  vec3 skinTint=texture2D(pigment,donor).rgb;
  float fold=step(1.5,y),f=clamp(y-2.,0.,1.);
  vec2 mm=plateMm.xy+vec2(17.,31.)*phase;
  float footprint=max(length(dFdx(mm)),length(dFdy(mm)));
  float fine=1.-smoothstep(.012,.053,footprint);
  float micro=1.-smoothstep(.004,.016,footprint);
  float coarse=1.-smoothstep(.06,.27,footprint);
  float mottling=grainNail(mm*.48)+.48*grainNail(mm*1.6);
  float dry=grainNail(mm*5.2)*coarse+.60*grainNail(mm*19.)*fine+.32*grainNail(mm*63.)*micro;
  float lateral=smoothstep(.62,1.,abs(x));
  float root=1.-smoothstep(.01,.19,y);
  float edgeDepth=clamp(wallMm/max(.18,plateMm.z),0.,1.);
  // Surface ridges follow growth. The core of the plate has a
  // transverse fabric. It is most apparent on the cut distal wall.
  float flow=mm.x+.058*mottling+.084*sin(mm.x*.83+mm.y*.51)+.006*dry;
  float longWave=grainNail(vec2(flow*1.69,mm.y*.24));
  float flute=grainNail(vec2(flow*5.31,mm.y*.52))*coarse;
  float bundles=grainNail(vec2(flow*16.8,mm.y*1.83))*fine;
  float fibres=grainNail(vec2(flow*54.1,mm.y*3.51))*micro;
  float layers=grainNail(vec2(mm.x*2.7,wallMm*73.+phase))*micro;
  float ridges=flute+.68*bundles+.39*fibres+.55*longWave;
  float depth=plateMm.z*(.81+.21*smoothstep(.01,.54,y)-.12*lateral+.089*longWave);
  depth*=1.-.53*edgeDepth;
  vec3 eye=normalize(vViewPosition);
  vec3 n=normal;
  vec3 across=nailTangent(n);
  vec3 along=cross(n,across);
  float refractedCos=nailCosine(dot(n,eye));
  // Offset of the sampled vascular bed, in the local tangent plane.
  vec2 shift=-vec2(dot(eye,across),dot(eye,along))*nailEta*depth/refractedCos;
  vec2 below=mm+shift;
  // Project the shift into the local bed units of this digit. The
  // free edge softens with optical path length, even at full resolution.
  float xb=x+shift.x*perMm.x,yb=y+shift.y*perMm.y;
  float tone=grainNail(below*.72)+.53*grainNail(below*2.14);
  float irregular=grainNail(vec2(below.x*.75,phase))+.43*grainNail(vec2(below.x*3.21,phase));
  float moon=bed.y*sqrt(max(0.,1.-1.53*xb*xb));
  float luna=(1.-smoothstep(moon-.044,moon+.036,yb+.018*irregular))
    *smoothstep(.015,.116,bed.y)*(1.-smoothstep(.58,.93,abs(xb)));
  float edge=yb+(.055+.018*sin(phase))*xb*xb+bed.z-1.+.037*irregular+.011*xb*sin(phase);
  float blur=(.075+.28*depth/refractedCos)*perMm.y+.5*fwidth(y);
  float freeEdge=smoothstep(-blur,blur,edge);
  float band=nailLobe((edge+.034+.006*tone)/(.023+blur));
  float border=max(lateral*(1.-smoothstep(.73,.97,y)),root);
  float flank=max(1.-smoothstep(.0,.068,y),smoothstep(.89,1.,abs(x))*(1.-freeEdge));
  float blanch=smoothstep(.04,.74,yb+.11*tone)*response.x*(1.-.66*lateral);
  // Fine longitudinal vessels are seen through the plate. A thicker
  // lamina attenuates their contrast more than the broad perfusion field.
  float tracks=below.x+.037*tone+.016*irregular;
  float capillary=grainNail(vec2(tracks*4.8,below.y*1.09))*coarse;
  float loops=grainNail(vec2(tracks*12.6,below.y*2.7))*fine;
  capillary=(capillary+.62*loops)*exp(-1.6*depth/refractedCos);
  float vascular=(1.-.66*luna)*(1.-blanch)*(.67+.34*smoothstep(.01,.41,yb));
  vec3 living=mix(diffuseColor.rgb,skinTint,.06+.31*bed.w+.16*border);
  living*=exp(-vec3(.018,.58,.34)*vascular*(1.+.63*capillary+.48*tone));
  living*=1.+vec3(.071,.164,.138)*tone;
  living*=1.-border*vec3(.19,.28,.26)-.17*flank;
  living*=1.-band*vec3(.08,.27,.25);
  living=mix(living,vec3(.745,.65,.636),luna*(.19+.23*bed.y/.2));
  living=mix(living,vec3(.763,.59,.539),.70*blanch);
  vec3 margin=mix(skinTint,vec3(.758,.699,.615),.64+.096*dry);
  margin*=.91+.14*mottling+.081*dry+.103*ridges+.14*layers;
  living=mix(living,margin,.81*freeEdge);
  // A thin eponychial film breaks into dry, partially transparent
  // islands. The recessed channel and its crest are separate features.
  float edgeRag=.012*dry+.019*irregular+.006*flute;
  float film=1.-smoothstep(.007,.037,y-edgeRag);
  float seam=f+.061*dry+.056*mottling;
  float groove=.964-.332*nailLobe((seam-.36)/.161)+.09*nailLobe((seam-.62)/.12);
  float flakes=smoothstep(.09,.46,dry+.27*mottling)*fine;
  vec3 cuticle=mix(skinTint,vec3(.68,.415,.315),.16*(1.-f)+.091*dry+.14*flakes);
  float veil=mix(film*(.47+.21*dry),1.,fold);
  nailTau=depth*nailExtinction*(1.+.17*ridges+.19*layers+.064*mottling+.55*freeEdge);
  vec3 scatter=nailScatter*(.87+.081*dry+.075*ridges+.14*freeEdge);
  scatter*=1.-.33*flank-.24*border;
  nailBase=mix(scatter,cuticle*mix(1.18,groove*(1.+.13*dry+.11*mottling),fold),veil);
  nailReturn=(living-scatter)*exp(-nailTau/refractedCos)*(1.-veil);
  nailTransmission=(1.-fold)*freeEdge*(.22+.35*edgeDepth);
  diffuseColor.rgb=nailLayer(.65);
  diffuseColor.a*=mix(1.,x*smoothstep(.01,.26,seam+.12*flakes)*(1.-smoothstep(.59,.98,seam)),fold);
  float crest=(1.-fold)*(.86+.7*response.y);
  float microns=(6.1*flute+2.6*bundles+8.5*longWave*coarse+.71*fibres+1.6*layers)*crest
    +dry*(1.1+1.8*freeEdge+5.*fold)+4.8*mottling*coarse+4.1*film*flakes+3.1*fold*flakes;
`;

export function plateMaterial(skin,axes=new Float32Array(30),scale=new Float32Array(20)){
  const m=new MeshPhysicalMaterial({name:'Keratin',color:0xffffff,roughness:.36,ior:nailOptics.ior,
    anisotropy:.33,clearcoat:.13,clearcoatRoughness:.29,transparent:true,forceSinglePass:true,
    vertexColors:true,side:DoubleSide});
  m.onBeforeCompile=shader=>{
    shader.uniforms.plateScale={value:scale};
    shader.uniforms.growthAxes={value:axes};
    shader.uniforms.pigment={value:skin};
    shader.vertexShader=`uniform vec2 plateScale[10]; uniform vec3 growthAxes[10]; attribute float plateId;
      attribute vec2 bedUv; attribute vec4 bedShape;
      attribute vec3 bedResponse; attribute vec3 bedMetric; attribute float plateDepth;
      ${channels}${shader.vertexShader}`.replace('#include <begin_vertex>',`$&
      perMm=plateScale[int(plateId)];
      growth=mat3(modelViewMatrix)*growthAxes[int(plateId)];
      plate=uv; donor=bedUv; bed=bedShape; response=bedResponse; plateMm=bedMetric; wallMm=plateDepth;`);
    shader.fragmentShader=`uniform sampler2D pigment;
      ${channels}${shader.fragmentShader}`
      .replace('#include <lights_physical_pars_fragment>',relief+'\n$&\n'+incident)
      .replace('#include <normal_fragment_begin>',`$&
        ${optics}
        roughnessFactor=clamp(mix(response.z+.003+.11*flute+.064*mottling+.044*bundles+
          .135*freeEdge+.084*flank+.023*band+.035*(1.-fine)+.056*film,.59+.119*dry,fold),.19,.79);
      `).replace('#include <normal_fragment_maps>',`$&
        normal=nailNormal(normal,-vViewPosition,microns*1.e-6);
        #ifdef USE_ANISOTROPY
          vec3 tangentNail=normalize(across-normal*dot(across,normal));
          tbn=mat3(tangentNail,cross(normal,tangentNail),normal);
        #endif
      `).replace('#include <clearcoat_normal_fragment_begin>',`$&
        #ifdef USE_CLEARCOAT
          clearcoatNormal=normal;
        #endif
      `).replace('#include <lights_physical_fragment>',`$&
        #ifdef USE_ANISOTROPY
          material.anisotropy*=clamp(.99+.23*response.y-.37*freeEdge-.92*fold,.06,1.35);
          material.alphaT=mix(pow2(material.roughness),1.,pow2(material.anisotropy));
        #endif
        #ifdef USE_CLEARCOAT
          material.clearcoat*=(1.-fold)*(1.-.72*freeEdge)*(1.-.51*response.y);
          material.clearcoatRoughness=clamp(material.roughness*.79,.165,.58);
        #endif
      `);
  };
  return m;
}
