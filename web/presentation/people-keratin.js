// Two optical paths: direct reflection from the dorsal lamina, and
// light returned by either the perfused bed or the distal air interface.
// Effective coefficients in mm^-1, for an RGB approximation. They are
// rendering parameters, not measurements of any specific individual.
import {DoubleSide,MeshPhysicalMaterial} from 'three';
export const nailOptics=Object.freeze({
  ior:1.51,
  extinction:Object.freeze([.32,.42,.55]),
  returnTint:Object.freeze([.51,.422,.35]),
});

const channels=/* glsl */`
  varying vec2 donor;
  varying vec4 matrixState;
  varying vec2 plate;
  varying vec4 bed;
  varying vec4 response;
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

const plateOptics=/* glsl */`
  float lateral=smoothstep(.62,1.,abs(x));
  float root=1.-smoothstep(.01,.19,y);
  float edgeDepth=clamp(wallMm/max(.18,plateMm.z),0.,1.);
  // Surface ridges follow growth. The core of the plate has a
  // transverse fabric. It is most apparent on the cut distal wall.
  // Parametrise bent fibre bundles in the divergent frame of the
  // matrix. Cellular packets have individual lengths and widths. The
  // sub-bundles share the same slow bend, too little to cross neighbours.
  float stream=plateMm.x/(1.+fan*clamp(plateMm.y*perMm.y,-.5,.5));
  float flow=stream+phase*17.+.055*mottling+.071*sin(mm.x*.83+mm.y*.51)+.005*dry;
  float longWave=grainNail(vec2(flow*1.39,mm.y*.24));
  float gust=flow+.036*longWave+.019*sin(2.6*flow+.78*mm.y);
  float flute=grainNail(vec2(gust*5.31,mm.y*.43))*coarse;
  float bundles=grainNail(vec2(gust*16.8,mm.y*1.28))*fine;
  float fibres=grainNail(vec2((gust+.008*flute)*54.1,mm.y*2.7))*micro;
  float layers=grainNail(vec2(mm.x*2.7,wallMm*73.+phase))*micro;
  // Sparse deeper channels at the boundaries of some packets, not a
  // fixed comb. Measure their width in millimetres and filter by pixel.
  float lane=gust*3.86,packet=floor(lane);
  float ridgeAt=.23+.54*cellNail(vec2(packet,phase));
  float ridgeWidth=.065+.084*cellNail(vec2(phase,packet));
  float gate=smoothstep(-.25,.25,grainNail(vec2(packet,mm.y*.45)));
  float channel=nailLobe((fract(lane)-ridgeAt)/ridgeWidth)*gate*fine;
  float ridges=flute+.68*bundles+.39*fibres+.55*longWave-.46*channel;
  // A change in the growth rate leaves a faint transverse undulation.
  // It bends with the lunula and modulates the highlight, not the pigment.
  float history=plateMm.y+.91*x*x+phase*3.+.15*mottling;
  float wave=grainNail(vec2(.29*stream,history*2.19))*coarse;
  float depth=plateMm.z*(.74+.30*smoothstep(.01,.65,y)-.17*lateral
    +.124*longWave+.064*mottling+.048*fluting*flute-.038*channel);
  depth*=1.-.53*edgeDepth;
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
  float moon=bed.y*sqrt(max(0.,1.-1.53*xb*xb))*(.84+.27*sin(phase)+.17*xb);
  float luna=(1.-smoothstep(moon-.036,moon+.054,yb+.027*irregular+.011*tone))
    *smoothstep(.025,.146,bed.y)*(1.-smoothstep(.46,.93,abs(xb)));
  // A thin pink onychodermal band precedes the line where the free
  // edge detaches. Its two limits wander together at different scales.
  float edge=yb+(.028+.027*sin(phase))*xb*xb+bed.z-1.+.037*irregular+.021*xb*sin(phase)
    +(.023*tone+.012*flute+.007*bundles)*(1.-smoothstep(.79,1.,abs(xb)));
  float blur=(.075+.28*depth/refractedCos)*perMm.y+pixelY;
  freeEdge=smoothstep(-blur,blur,edge);
  float band=nailLobe((edge+.023+.008*tone)/(.016+blur));
  float border=max(lateral*(1.-smoothstep(.73,.97,y)),root);
  float flank=max(1.-smoothstep(.0,.068,y),smoothstep(.89,1.,abs(x))*(1.-freeEdge));
  float blanch=smoothstep(.04,.74,yb+.11*tone)*response.x*(1.-.66*lateral);
  // Fine longitudinal vessels are seen through the plate. A thicker
  // lamina attenuates their contrast more than the broad perfusion field.
  float tracks=below.x+.087*tone+.043*irregular+.059*sin(below.y*1.67+phase);
  float capillary=grainNail(vec2(tracks*4.8,below.y*1.09))*coarse;
  float loops=grainNail(vec2(tracks*12.6,below.y*2.7))*fine;
  capillary=(capillary+.62*loops)*exp(-1.6*depth/refractedCos);
  float pools=grainNail(below*vec2(.437,.267))+.43*grainNail(below*vec2(1.45,.65));
  float vascular=(1.-.77*luna)*(1.-blanch)*(.68+.32*smoothstep(.01,.41,yb));
  vascular*=perfusion*max(.17,1.+.69*capillary+.32*tone+.62*pools);
  vec3 living=mix(diffuseColor.rgb,skinTint,.06+.31*bed.w+.16*border);
  living*=exp(-vec3(.047,.785,.50)*vascular);
  living*=1.+vec3(.144,.225,.194)*tone+.14*pools;
  living*=1.-border*vec3(.24,.34,.31)-.21*flank;
  living*=1.-.086*nailLobe((yb-.49-.15*xb)/.34)*lateral;
  living*=1.-band*vec3(.11,.34,.34);
  living=mix(living,vec3(.618,.544,.508),luna*(.19+.23*bed.y/.2));
  living=mix(living,vec3(.763,.59,.539),.70*blanch);
  // Air trapped under the unattached edge increases scattering. The bed
  // is still visible through thinner hydrated areas at the side walls.
  float air=clamp(.65+.33*edgeDepth+.31*tone-.21*moisture+.12*flute,.18,1.);
  vec3 margin=mix(skinTint,vec3(.707,.624,.514),air);
  margin*=.91+.14*mottling+.081*dry+.103*ridges+.14*layers;
  living=mix(living,margin,freeEdge*(.52+.36*air));
  // Light from the bed passes through the thin keratin once here and
  // once in nailLayer. The overlapping film is shaded by its own mesh.
  nailTau=depth*nailExtinction*max(.28,1.19-.53*moisture+.17*ridges+.19*layers+.096*mottling+.78*freeEdge);
  nailBase=nailScatter*(.837+.068*dry+.085*ridges+.19*freeEdge*air)*(1.-.31*flank-.22*border);
  nailReturn=(living-nailBase)*exp(-nailTau/refractedCos);
  nailTransmission=freeEdge*(.19+.37*edgeDepth+.19*moisture);
  microns=(6.1*flute+2.3*bundles+8.5*longWave*coarse+.75*fibres+1.6*layers-3.1*channel+5.4*wave)*(.45+.82*fluting)
    +dry*(.65+1.6*freeEdge)+4.8*mottling*coarse;
  roughnessFactor=clamp(response.z+.021-.131*moisture+.093*flute+.069*mottling+.035*wave+.053*bundles+.049*channel+
    .135*freeEdge+.084*flank+.023*band+.035*(1.-fine),.154,.79);
`;

const optics=/* glsl */`
  float x=plate.x,y=plate.y,phase=bed.x;
  float moisture=matrixState.x,perfusion=matrixState.y;
  float fluting=matrixState.z,fan=matrixState.w;
  vec3 skinTint=texture2D(pigment,donor).rgb;
  float fold=step(1.5,y),f=clamp(y-2.,0.,1.);
  vec2 mm=plateMm.xy+vec2(17.,31.)*phase;
  float footprint=max(length(dFdx(mm)),length(dFdy(mm)));
  float fine=1.-smoothstep(.012,.053,footprint);
  float micro=1.-smoothstep(.004,.016,footprint);
  float coarse=1.-smoothstep(.06,.27,footprint);
  float mottling=grainNail(mm*.48)+.48*grainNail(mm*1.6);
  float dry=grainNail(mm*5.2)*coarse+.60*grainNail(mm*19.)*fine+.32*grainNail(mm*63.)*micro;
  vec3 eye=normalize(vViewPosition);
  vec3 n=normal;
  vec3 across=nailTangent(n);
  float freeEdge=0.,microns;
  float pixelY=.5*fwidth(y);
  if(fold>.5){
    // The thin film and raised fold have their own material coordinates.
    // Rotate the scales along the measured arc even on the lateral walls.
    // Keep all derivatives outside this branch, including pixelY above.
    float s=bed.y,arc=bed.z+phase,reach=max(.01,bed.w);
    float crack=grainNail(vec2((arc+.046*mottling+.012*dry)*9.7,
      (s+.034*mottling+.018*dry)*23.))*fine;
    float lift=grainNail(vec2(arc*2.7+phase,s*4.1))*coarse;
    float desiccation=clamp(.97-.81*moisture+.22*response.y+.43*lift,.1,1.);
    float flakes=smoothstep(.15,.55,crack+.32*dry+.22*lift)*desiccation*fine;
    float tip=clamp(1.+s/reach,0.,1.);
    float tissue=smoothstep(-min(.14,.66*reach),.0,s);
    float seam=s+.021*dry+.046*lift+.014*flakes;
    float groove=nailLobe((seam-.033)/(.065+.042*moisture));
    float roll=nailLobe((seam-.26)/.26);
    float film=1.-tissue;
    // A perfused roll blends into the same local epidermis as the pad.
    // Only thin, lifted keratin scatters towards a neutral ivory.
    float flow=perfusion*(1.-.69*response.x)*roll;
    vec3 foldTint=skinTint*(1.-vec3(.014,.141,.096)*flow);
    float ivory=.18*flakes+.04*roll*desiccation+film*(.21+.28*desiccation+.081*crack);
    nailBase=mix(foldTint,vec3(.77,.675,.566),ivory);
    nailBase*=1.+.105*dry+.093*mottling+.072*lift-.123*groove+.026*roll;
    nailBase=mix(nailBase,skinTint,.86*smoothstep(.54,.91,f));
    nailReturn=vec3(0.);
    nailTau=vec3(0.);
    nailTransmission=0.;
    // Attenuate the already drawn bed once, with a longer path in
    // oblique views. Do not cut through the living part of the fold.
    float thin=smoothstep(.0,.91,tip+(.081*dry+.15*crack+.083*lift)*tip);
    float alpha=1.-exp(-thin*(.31+.51*desiccation+.79*flakes)/nailCosine(dot(n,eye)));
    diffuseColor.a*=mix(alpha,1.,tissue)*mix(x,1.,smoothstep(.0,.105,s));
    // Only fade the outer lip if there really is a pad underneath it.
    float foot=f+(.027*dry+.046*mottling+.019*flakes);
    float contact=smoothstep(.53,.925,foot)*smoothstep(.0,.71,response.w);
    float exposed=gl_FrontFacing?smoothstep(.18,.58,dot(n,eye)):0.;
    diffuseColor.a*=1.-contact*exposed;
    microns=3.7*dry+3.8*mottling*coarse+4.4*lift+1.9*crack+6.1*flakes-5.8*groove*coarse;
    roughnessFactor=clamp(.545+.097*dry+.115*flakes+.075*desiccation-.109*moisture*film,.31,.79);
  }else{
    ${plateOptics}
  }
  diffuseColor.rgb=nailLayer(.65);
`;

export function plateMaterial(skin,axes=new Float32Array(30),scale=new Float32Array(20),matrixTraits=new Float32Array(40)){
  const m=new MeshPhysicalMaterial({name:'Keratin',color:0xffffff,roughness:.36,ior:nailOptics.ior,
    anisotropy:.27,clearcoat:.24,clearcoatRoughness:.21,transparent:true,forceSinglePass:true,
    vertexColors:true,side:DoubleSide});
  m.onBeforeCompile=shader=>{
    shader.uniforms.matrixTraits={value:matrixTraits};
    shader.uniforms.plateScale={value:scale};
    shader.uniforms.growthAxes={value:axes};
    shader.uniforms.pigment={value:skin};
    shader.vertexShader=`uniform vec4 matrixTraits[10]; uniform vec2 plateScale[10]; uniform vec3 growthAxes[10]; attribute float plateId;
      attribute vec2 bedUv; attribute vec4 bedShape;
      attribute vec4 bedResponse; attribute vec3 bedMetric; attribute float plateDepth;
      ${channels}${shader.vertexShader}`.replace('#include <begin_vertex>',`$&
      matrixState=matrixTraits[int(plateId)];
      perMm=plateScale[int(plateId)];
      growth=mat3(modelViewMatrix)*growthAxes[int(plateId)];
      plate=uv; donor=bedUv; bed=bedShape; response=bedResponse; plateMm=bedMetric; wallMm=plateDepth;`);
    shader.fragmentShader=`uniform sampler2D pigment;
      ${channels}${shader.fragmentShader}`
      .replace('#include <lights_physical_pars_fragment>',relief+'\n$&\n'+incident)
      .replace('#include <normal_fragment_begin>',`$&
        ${optics}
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
          material.clearcoat*=(.73+.61*moisture)*(1.-fold)*(1.-.72*freeEdge)*(1.-.51*response.y);
          material.clearcoatRoughness=clamp(material.roughness*.79,.165,.58);
        #endif
      `);
  };
  return m;
}
