import {linkHandLight,handLightGLSL} from './people-hand-light.js';
// Two optical paths: direct reflection from the dorsal lamina, and
// light returned by either the perfused bed or the distal air interface.
// Effective coefficients in mm^-1, for an RGB approximation. They are
// rendering parameters, not measurements of any specific individual.
import {DoubleSide,MeshPhysicalMaterial} from 'three';
export const nailOptics=Object.freeze({
  ior:1.47, // OCT, PMID 17714567
  extinction:Object.freeze([.135,.166,.218]),
  returnTint:Object.freeze([.72,.714,.69]),
});

const channels=/* glsl */`
  varying vec2 donor;
  varying vec4 matrixState;
  varying vec2 plate;
  varying vec4 bed;
  varying vec4 response;
  varying vec3 plateMm;
  varying float wallMm, pathMm;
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
  // Dorsal cell borders in the top lamina. Bound the jitter to each
  // cell and search its eight neighbours. The gap between the two
  // closest sites goes to zero on their shared edge. Flattened scales
  // overlap across the growth direction. Units of the input are mm.
  vec2 nailScales(vec2 mm,float footprint){
    float resolved=1.-smoothstep(.004,.019,footprint);
    if(resolved<=0.)return vec2(0.);
    // Vary spacing over several neighbouring scales. Only a fraction
    // of their borders catch the light on the polished dorsal plate.
    vec2 sheet=mat2(.91,.42,-.42,.91)*mm;
    vec2 drift=vec2(grainNail(sheet*4.8),grainNail(sheet.yx*6.2));
    vec2 grid=(mm+.056*drift)*vec2(17.3,24.7);
    grid.x+=.26*grid.y;
    vec2 cell=floor(grid),q=fract(grid);
    float nearest=8.,second=8.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      vec2 k=vec2(x,y),key=cell+k;
      vec2 centre=.16+.68*vec2(cellNail(key),cellNail(key+vec2(73.,53.)));
      vec2 d=q-k-centre;
      float r=dot(d,d);
      second=min(second,max(nearest,r));
      nearest=min(nearest,r);
    }
    float gap=sqrt(second)-sqrt(nearest);
    float edge=1.-smoothstep(.016,.26+footprint*16.,gap);
    float exposed=smoothstep(-.23,.43,grainNail(sheet*9.3+.66*drift));
    return vec2(edge,.34-nearest)*resolved*(.043+.21*exposed);
  }

  // Localised surface wear. One mark has a finite length, a worn
  // shoulder and a soft base. Orientation and density vary over a nail.
  float nailWear(vec2 p,float footprint){
    vec2 cell=floor(p),q=fract(p)-.5;
    float seed=cellNail(cell);
    vec2 axis=vec2(cos(6.28*seed),sin(6.28*seed));
    float u=dot(axis,q),v=dot(vec2(-axis.y,axis.x),q);
    float halfSpan=.085+.25*cellNail(cell+13.);
    float width=.006+.009*cellNail(cell+27.);
    float size=max(width,footprint);
    float d=(v+.18*u*u)/size;
    return nailLobe(d)*(width/size)*(1.-smoothstep(.12,1.,abs(u)/halfSpan))
      *smoothstep(.48,.91,cellNail(cell-31.));
  }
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
    IncidentLight source=light;
    #ifdef PEOPLE_HAND_LIGHT
      source.color*=handBeam(light.direction);
    #endif
    RE_Direct_Physical(source,p,n,eye,coat,m,reflected);
    // A restrained forward-scattered component is visible at the
    // unattached edge when the distal lamina is backlit.
    float back=max(0.,-cosine)*(.24+.76*pow4(max(0.,-dot(eye,light.direction))));
    reflected.directDiffuse+=RECIPROCAL_PI*source.color*back*nailTransmission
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
  float flow=stream+phase*17.+.051*mottling+.047*sin(mm.x*.83+mm.y*.51);
  float polishing=grainNail(mm*vec2(.58,.42)+vec2(phase,1.3));
  float wear=smoothstep(.15,.98,y)*(.77-.31*moisture+.34*response.y);
  vec2 scales=nailScales(vec2(flow,mm.y+.14*flow+.042*mottling),footprint);
  float scratches=nailWear(mm*.87+.08*mottling,footprint*.87)*wear*fine;
  float sheen=clamp(.24+.54*moisture+.57*polishing-.18*wear,.05,.97);
  float packets=grainNail(vec2(flow*1.93,mm.y*.37));
  float contrast=clamp(.8+.84*packets-.53*polishing,.19,1.46);
  float longWave=grainNail(vec2(flow*1.39,mm.y*.24));
  float gust=flow+.052*longWave+.025*sin(2.6*flow+.78*mm.y)+.018*packets;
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
  float ridges=contrast*(flute+.56*bundles+.37*fibres-.42*channel)+.41*longWave;
  // A change in the growth rate leaves a faint transverse undulation.
  // It bends with the lunula and modulates the highlight, not the pigment.
  float history=plateMm.y+.91*x*x+phase*3.+.15*mottling;
  float wave=grainNail(vec2(.29*stream,history*2.19))*coarse;
  float depth=plateMm.z*(.74+.30*smoothstep(.01,.65,y)-.17*lateral
    +.124*longWave+.064*mottling+.048*fluting*flute-.038*channel);
  depth*=1.-.53*edgeDepth;
  // Dorsal keratin follows the matrix. The middle lamina runs across
  // the plate, below the reflective surface, most visible in the cut.
  float transverse=grainNail(vec2(mm.x*1.5,(history+.018*dry)*16.8))*fine;
  float lamellae=(.65*transverse+.35*layers)*(.28+.72*edgeDepth);
  depth*=1.+.094*packets+.047*lamellae;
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
  float moon=bed.y*sqrt(max(0.,1.-1.39*xb*xb))*(.96+.23*sin(phase)+.18*xb);
  float luna=(1.-smoothstep(moon-.036,moon+.054,yb+.027*irregular+.011*tone))
    *smoothstep(.025,.146,bed.y)*(1.-smoothstep(.46,.93,abs(xb)));
  // A thin pink onychodermal band precedes the line where the free
  // edge detaches. Its two limits wander together at different scales.
  float edge=yb+(.028+.027*sin(phase))*xb*xb+bed.z-1.+.024*irregular+.016*xb*sin(phase)
    +(.015*tone+.008*flute+.005*bundles)*(1.-smoothstep(.79,1.,abs(xb)));
  float blur=(.075+.28*depth/refractedCos)*perMm.y+pixelY;
  freeEdge=smoothstep(-blur,blur,edge);
  float band=nailLobe((edge+.023+.008*tone)/(.016+blur));
  float border=max(lateral*(1.-smoothstep(.73,.97,y)),root);
  float flank=max(1.-smoothstep(.0,.068,y),smoothstep(.89,1.,abs(x))*(1.-freeEdge));
  // A contracting pad drains the distal centre first, leaving a
  // perfused proximal crescent and narrow lateral margins. response.x
  // carries the delayed recovery for this particular digit.
  float pressureSite=yb+.071*tone+.086*xb*sin(phase)-.39*xb*xb;
  float blanch=smoothstep(.07,.61,pressureSite)*response.x*(1.-.58*lateral);
  // Fine longitudinal vessels are seen through the plate. A thicker
  // lamina attenuates their contrast more than the broad perfusion field.
  float tracks=below.x+.087*tone+.043*irregular+.059*sin(below.y*1.67+phase);
  float capillary=grainNail(vec2(tracks*4.8,below.y*1.09))*coarse;
  float loops=grainNail(vec2(tracks*12.6,below.y*2.7))*fine;
  capillary=(capillary+.62*loops)*exp(-1.6*depth/refractedCos);
  float pools=grainNail(below*vec2(.437,.267))+.43*grainNail(below*vec2(1.45,.65));
  // The terminal capillary bed ends before the unattached edge.
  // Position this pattern at refracted coordinates, independently of
  // dorsal grooves. A thicker plate blurs and attenuates fine vessels.
  float bedLane=3.47*(tracks+.044*grainNail(below*2.15));
  float branch=cellNail(vec2(floor(bedLane),phase+3.1));
  float axis=fract(bedLane)-.32-.36*branch;
  float bloodPath=depth/refractedCos;
  float blurMm=.026+.094*bloodPath+footprint;
  float strand=nailLobe(axis/(3.47*blurMm))*.043/blurMm;
  float ends=smoothstep(-.18,-.045,edge)*(1.-smoothstep(-.049,-.015,edge+.014*branch));
  float bloodVessels=(strand-.25)*(.32+.68*branch)*(.39+.61*ends)
    *exp(-1.35*bloodPath)*coarse;
  // The avascular plate has no painted base colour. Use a short
  // fraction of the donor skin's optical density over the bed, where
  // the thick pigmented epidermis of the folds is absent. Resolve the
  // deeper haemoglobin contribution BEFORE the two keratin passes.
  vec3 stroma=vec3(.708,.626,.563);
  vec3 absorption=-log(clamp(skinTint/stroma,.023,1.));
  float pigmentPath=.167+.132*bed.w+.31*border+.043*flank;
  vec3 living=stroma*exp(-absorption*pigmentPath);
  float vascular=(1.-.65*luna)*(1.-.695*blanch)*(.67+.33*smoothstep(.01,.41,yb));
  vascular*=perfusion*max(.24,1.+.55*capillary+.49*tone+.73*pools+1.09*bloodVessels);
  float path=clamp(pathMm/1.22,.42,1.46);
  float bandBlood=band*(.24-.12*blanch);
  living*=exp(-vec3(.143,.93,.715)*path*(vascular+bandBlood));
  living*=1.+vec3(.105,.142,.131)*tone+.107*pools;
  living*=1.-border*vec3(.205,.264,.216)-.14*flank;
  living*=1.-.093*nailLobe((yb-.49-.15*xb)/.34)*lateral;
  // A thicker, less transparent matrix obscures the remaining vessels.
  living=mix(living,stroma*(.925+.08*tone),luna*(.15+.18*bed.y/.2));
  // Air trapped under the unattached edge increases scattering. The bed
  // is still visible through thinner hydrated areas at the side walls.
  float flake=grainNail(vec2(gust*2.9,history*7.7))*coarse;
  // The buried keratin edge looks through the pigmented side wall.
  // Fade by its measured distance to the living fold, in millimetres.
  // The unattached distal margin returns to clear, scattering keratin.
  float seal=min((1.-abs(x))/perMm.x,y/perMm.y);
  float tissueEdge=(1.-smoothstep(.0,.32+min(.19,footprint),seal))
                   *(1.-smoothstep(.69,.94,y))*(1.-freeEdge);
  living=mix(living,skinTint*vec3(1.09,.92,.89),.62*tissueEdge);
  float air=clamp(.62+.31*edgeDepth+.34*tone-.24*moisture+.12*flute
    +.39*flake+.31*lamellae,.12,1.);
  vec3 margin=mix(living,vec3(.745,.665,.552),min(1.,.34+.85*air));
  margin*=.91+.14*mottling+.081*dry+.103*ridges+.14*layers;
  living=mix(living,margin,freeEdge*(.52+.36*air));
  // Light from the bed passes through the thin keratin once here and
  // once in nailLayer. The overlapping film is shaded by its own mesh.
  // Separate local scatter from pigment. Occasional islands between
  // laminae remain stationary as the bed shifts under a grazing view.
  float island=grainNail(mm*vec2(1.7,2.4)+.083*dry)+.43*grainNail(mm*6.4)*coarse;
  float haze=smoothstep(.39,.61,island)*(.17+.37*wear)*(.91-.64*moisture);
  float scattering=max(.25,1.08-.53*moisture+.081*ridges+.17*lamellae
    +.13*mottling+freeEdge*(.86+.44*air)+1.4*haze);
  nailTau=depth*nailExtinction*scattering;
  nailBase=nailScatter*(.725+.076*dry+.107*ridges+.19*freeEdge*air)*(1.-.31*flank-.22*border);
  nailBase=mix(nailBase,vec3(.76,.71,.64),clamp(haze+.072*scratches+.049*scales.x*wear,0.,.52));
  nailBase=mix(nailBase,skinTint,.50*tissueEdge);
  nailReturn=(living-nailBase)*exp(-nailTau/refractedCos);
  nailTransmission=freeEdge*(.19+.37*edgeDepth+.19*moisture);
  float polish=1.04-.37*sheen;
  float relief=(5.4*flute+1.9*bundles+.51*fibres-3.7*channel)*contrast;
  microns=(relief+8.1*longWave*coarse+4.7*wave)*(.49+.74*fluting)*polish
    +dry*(.93+1.6*freeEdge)+3.6*mottling*coarse+2.6*lamellae
    -2.35*scratches+(.58*scales.y-.38*scales.x)*(.75+wear);
  roughnessFactor=clamp(response.z+.075-.177*sheen+.046*ridges+.067*mottling
    +.047*wave+.038*packets+.045*channel+.118*freeEdge+.084*flank+.019*band
    +.035*(1.-fine)+.101*scratches+.042*scales.x+.13*haze,.17,.77);
  coatCoverage=clamp(.37+.96*sheen-.26*wear-.58*scratches-.22*scales.x,.04,1.3);
  grooveSlope=clamp(.7+.45*contrast-.43*wear,.34,1.28);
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
  float freeEdge=0.,microns,coatCoverage=0.,grooveSlope=1.;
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
    // Living skin rolls over a narrow sulcus. Its adherent film
    // thins irregularly, with occasional lifted, light-scattering
    // margins. Work in mm to retain the same scale on the pinky.
    float fringe=grainNail(vec2(arc*6.4,phase))*coarse+.47*grainNail(vec2(arc*28.,phase))*fine;
    float seam=s+.013*dry+.025*lift+.008*flakes;
    float tissue=smoothstep(-min(.14,.66*reach),-min(.009,.17*reach),seam);
    float groove=nailLobe((seam-.004)/(.056+.033*moisture));
    float roll=nailLobe((seam-.365+.049*fringe)/.333);
    float film=1.-tissue;
    float tip=clamp(1.+s/reach,0.,1.);
    float edgeMm=reach*(tip-.16-.16*fringe)-.013*dry;
    float width=.021+.55*min(.13,footprint);
    float loose=nailLobe(edgeMm/width)*smoothstep(-.32,.42,lift+.69*fringe+.33*crack)*film;
    float flow=perfusion*(1.-.49*response.x)*roll;
    vec3 foldTint=skinTint*exp(-vec3(-.052,.276,.179)*flow);
    float ivory=.091*flakes+.019*roll*desiccation+film*(.155+.24*desiccation+.091*crack)+.31*loose;
    // A translucent cuticle mostly shows the donor skin. Avoid a
    // chalk-white contour on highly absorbing skin at grazing angles.
    vec3 scaleTint=mix(sqrt(max(skinTint,vec3(0.))),vec3(.785,.716,.645),.31);
    nailBase=mix(foldTint,scaleTint,ivory);
    nailBase*=1.+.139*dry+.102*mottling+.084*lift-.169*groove+.053*roll;
    nailBase=mix(nailBase,skinTint,.86*smoothstep(.71,.97,f));
    nailReturn=vec3(0.);
    nailTau=vec3(0.);
    nailTransmission=0.;
    // Attenuate the already drawn bed once, with a longer path in
    // oblique views. Do not cut through the living part of the fold.
    float thin=smoothstep(-width,width,edgeMm)*smoothstep(.0,.32,tip);
    float density=thin*(.145+.185*tip+.33*desiccation+.58*flakes)+.87*loose*thin;
    float alpha=1.-exp(-density/nailCosine(dot(n,eye)));
    diffuseColor.a*=mix(alpha,1.,tissue)*mix(x,1.,smoothstep(.0,.105,s));
    // Only fade the outer lip if there really is a pad underneath it.
    float foot=f+(.027*dry+.046*mottling+.019*flakes);
    // Where the skin actually supports the roll it must meet the
    // pad also in profile. A view gate at the rim used to expose a
    // sawtooth along individual shoulder triangles on rotation.
    float contact=smoothstep(.67,.955,foot)*smoothstep(.12,.87,response.w);
    diffuseColor.a*=1.-contact;
    microns=3.7*dry+3.8*mottling*coarse+4.4*lift+1.9*crack+6.1*flakes+4.2*loose-5.8*groove*coarse;
    roughnessFactor=clamp(.545+.097*dry+.115*flakes+.075*desiccation-.109*moisture*film,.31,.79);
  }else{
    ${plateOptics}
  }
  diffuseColor.rgb=nailLayer(.65);
`;

export function plateMaterial(skin,axes=new Float32Array(30),scale=new Float32Array(20),matrixTraits=new Float32Array(40),body){
  const m=new MeshPhysicalMaterial({name:'Keratin',color:0xffffff,roughness:.36,ior:nailOptics.ior,
    anisotropy:.32,clearcoat:.19,clearcoatRoughness:.235,transparent:true,forceSinglePass:true,
    side:DoubleSide});
  const hands=linkHandLight(m,body);
  if(hands)m.defines.PEOPLE_HAND_LIGHT=1;
  m.onBeforeCompile=shader=>{
    if(hands)shader.uniforms.handNodes=hands.uniform;
    shader.uniforms.matrixTraits={value:matrixTraits};
    shader.uniforms.plateScale={value:scale};
    shader.uniforms.growthAxes={value:axes};
    shader.uniforms.pigment={value:skin};
    shader.vertexShader=`uniform vec4 matrixTraits[10]; uniform vec2 plateScale[10]; uniform vec3 growthAxes[10]; attribute float plateId;
      attribute vec2 bedUv; attribute vec4 bedShape;
      attribute vec4 bedResponse; attribute vec3 bedMetric; attribute float plateDepth,tissueMm;
      ${channels}${shader.vertexShader}`.replace('#include <begin_vertex>',`$&
      matrixState=matrixTraits[int(plateId)];
      perMm=plateScale[int(plateId)];
      growth=mat3(modelViewMatrix)*growthAxes[int(plateId)];
      plate=uv; donor=bedUv; bed=bedShape; response=bedResponse; plateMm=bedMetric; wallMm=plateDepth; pathMm=tissueMm;`);
    shader.fragmentShader=`uniform sampler2D pigment;
      ${channels}${shader.fragmentShader}`
      .replace('#include <lights_physical_pars_fragment>',relief+'\n$&\n'+handLightGLSL+incident)
      .replace('#include <normal_fragment_begin>',`$&
        ${optics}
      `).replace('#include <normal_fragment_maps>',`$&
        #ifdef PEOPLE_HAND_LIGHT
          handBlock=handCover(-vViewPosition*1000.,normal,1.);
        #endif
        normal=nailNormal(normal,-vViewPosition,microns*1.e-6);
        #ifdef USE_ANISOTROPY
          vec3 tangentNail=normalize(across-normal*dot(across,normal));
          tbn=mat3(tangentNail,cross(normal,tangentNail),normal);
        #endif
      `).replace('#include <aomap_fragment>',`$&
        #ifdef PEOPLE_HAND_LIGHT
          reflectedLight.indirectDiffuse*=handSky();
          reflectedLight.indirectSpecular*=handSky();
          #ifdef USE_CLEARCOAT
            clearcoatSpecularIndirect*=handSky();
          #endif
        #endif
      `).replace('#include <clearcoat_normal_fragment_begin>',`$&
        #ifdef USE_CLEARCOAT
          clearcoatNormal=normal;
        #endif
      `).replace('#include <lights_physical_fragment>',`$&
        #ifdef USE_ANISOTROPY
          material.anisotropy*=grooveSlope*clamp(.99+.23*response.y-.37*freeEdge-.92*fold,.06,1.35);
          material.alphaT=mix(pow2(material.roughness),1.,pow2(material.anisotropy));
        #endif
        #ifdef USE_CLEARCOAT
          material.clearcoat*=coatCoverage*(1.-.72*freeEdge)*(1.-.51*response.y);
          material.clearcoatRoughness=clamp(material.roughness*.79,.165,.58);
        #endif
      `);
  };
  return m;
}
