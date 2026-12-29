// Adapted from crates/people/gpu/surface.wgsl, living_folds. The atlas
// is in parts of 1024, distances normal to the skin are millimetres.
const facialControls=/* glsl */`
uniform vec4 facialLift,facialPull,facialSmile;
uniform ivec4 facialTargets;
uniform vec2 facialLidPress;
uniform float facialScale;
float spot2(vec2 d,vec2 size){d/=size;return exp(-dot(d,d));}
`;

// Shared by the skin and its attached brows. Re-weight the actor's
// original displacement vectors so a raised eyebrow carries its hairs.
const browFunction=/* glsl */`
vec3 browOffset(vec3 p){
  vec3 d=vec3(0.);
  #ifdef USE_MORPHTARGETS
    float x=p.x/max(.75,facialScale);
    float side=smoothstep(-.012,.012,x);
    float outer=smoothstep(.018,.041,abs(x));
    vec2 up=mix(facialLift.xy,facialLift.zw,outer);
    float frontalis=mix(up.x,up.y,side);
    float corrugator=mix(facialPull.x,facialPull.y,side);
    if(facialLidPress.x!=0.&&facialTargets.w>=0)
      d-=facialLidPress.x*getMorph(gl_VertexID,facialTargets.w,0).xyz;
    if(frontalis!=0.&&facialTargets.x>=0)
      d+=frontalis*getMorph(gl_VertexID,facialTargets.x,0).xyz;
    if(corrugator!=0.&&facialTargets.y>=0)
      d+=corrugator*getMorph(gl_VertexID,facialTargets.y,0).xyz;
  #endif
  return d;
}
// The nasolabial and malar pads travel up and out with the corner
// of the mouth. The infraorbital rim is their superior attachment.
vec3 cheekMotion(vec2 q,float side,float cheek){
  vec3 d=vec3(0.);
  #ifdef USE_MORPHTARGETS
    if(facialTargets.z>=0&&(facialSmile.x!=0.||facialSmile.y!=0.)){
      vec3 smile=getMorph(gl_VertexID,facialTargets.z,0).xyz;
      // Risorius draws horizontally. A stretch must not carry the
      // vertical smile of the zygomaticus into fear or effort.
      d+=smile*(side*facialSmile.x-facialSmile.y*vec3(.08,.94,.67));
    }
  #endif
  float pad=spot2(q-vec2(335.,403.),vec2(74.,66.));
  float canthus=spot2(q-vec2(318.,343.),vec2(62.,26.));
  float corner=spot2(q-vec2(391.,568.),vec2(46.,50.));
  d+=.001*cheek*(pad*vec3(1.48*side,3.8,1.56)
      +canthus*vec3(.25*side,1.14,.28)+corner*vec3(.43*side,.52,-.37));
  d.x+=.006*facialSmile.z*spot2(q-vec2(494.,577.),vec2(102.,71.));
  float levator=spot2(q-vec2(446.,469.),vec2(37.,52.));
  d+=.001*facialSmile.w*levator*vec3(.42*side,2.1+.44*side,.65);
  return d;
}
`;
export const browMotion=facialControls+browFunction;
const pose=facialControls+/* glsl */`
uniform vec4 skinBrow,skinMouth;
uniform vec2 skinState;
uniform float lipOpening;
float bell(float t){return exp(-t*t);}
float smilePath(float y){
  float t=clamp((y-450.)/155.,0.,1.);
  return 432.-t*(103.-39.*t);
}
`;

// Move broad volumes in the same pass for colour and for shadow depth.
// Keep creases away from the border of the face chart.
const reliefField=/* glsl */`
vec3 skinHash(vec2 xy){
  vec3 h=fract(xy.xyx*vec3(.1031,.11369,.13787));
  h+=dot(h,h.yzx+19.19);
  return fract((h.xxy+h.yzz)*h.zyx);
}
float livingNoise(vec2 p){
  vec2 i=floor(p),d=fract(p);
  d=d*d*(3.-2.*d);
  return mix(mix(skinHash(i).x,skinHash(i+vec2(1,0)).x,d.x),
             mix(skinHash(i+vec2(0,1)).x,skinHash(i+1.).x,d.x),d.y)-.5;
}
// Narrow compressed furrow with a raised shoulder on each side.
float furrow(float d){
  return .28*bell(d*.43)-1.12*bell(d);
}
float pleat(float t,float width){
  return furrow((fract(t+.5)-.5)/width);
}

#ifdef PEOPLE_FACE
float expressionHeight(vec2 p,float warp,float varied){
  vec2 q=vec2(min(p.x,1024.-p.x),p.y);
  float mid=512.-q.x;
  float y=q.y;
  float age=softAge;
  float h=0.;
  float hemi=smoothstep(458.,566.,p.x);
  float cheekLift=mix(facialPull.z,facialPull.w,hemi);
  float pinch=clamp(skinBrow.y+mix(facialPull.x,facialPull.y,hemi),0.,1.);
  if(y<211.){
    float t=y+.00028*mid*mid-5.*cos(mid*.021)+warp*5.+2.*sin(.048*p.x+.019*y);
    // The medial and lateral bellies raise different spans of the
    // forehead. Compression ends at the temporal fusion line.
    vec2 lift=mix(facialLift.xy,facialLift.zw,smoothstep(72.,172.,mid));
    float contraction=clamp(skinBrow.x+mix(lift.x,lift.y,hemi)+.6*(skinBrow.y-pinch),0.,1.);
    float stretch=contraction+.62*age+.03;
    float amplitude=stretch*smoothstep(232.,330.,q.x)*bell((y-116.)/48.);
    // Different lengths and curvatures keep lines from joining the
    // opposite brow in a unilateral lift.
    h+=amplitude*(.188*furrow((t-118.)/3.5)
      +.15*bell((mid-113.)/102.)*furrow((t-143.+5.*varied-.034*mid)/3.2)
      +.12*bell((mid-58.)/112.)*furrow((t-91.+.055*mid+4.*varied)/3.7));
  }
  if(mid<90.&&y<315.){
    float k=(pinch+.48*age)*bell((y-219.)/36.);
    h+=k*(.32*furrow((q.x-490.+.06*(y-215.)+warp*5.)/4.4)
          +.15*furrow((q.x-468.+.2*(y-215.)+warp*6.)/4.7));
    h+=.17*(pinch+.32*age)*bell(mid/36.)*furrow((y-268.-4.*warp)/4.);
  }
  if(y>187.&&y<411.&&q.x<453.){
    vec2 d=q-vec2(304.,291.);
    float r=length(d),a=atan(d.y,-d.x+.0001);
    float crow=smoothstep(6.,22.,r)*(1.-smoothstep(34.,82.,r))*bell((a-.12)/.77);
    float t=2.2*a+.43*warp+.22*sin(.092*r+a*1.6)+.5;
    float activity=skinBrow.z+.56*cheekLift+1.07*age+.045;
    h+=.137*activity*crow*pleat(t,.173);
    // Distinct curved lower lid and tear trough, with different
    // endpoints. Closely repeating parallel lines alias in direct sun.
    float u=q.x-365.;
    float below=y-328.+.004*u*u+warp*3.;
    h+=(.13+activity)*(.074*bell((u+2.)/55.)*furrow(below/3.6)
       +.066*bell((u+19.)/36.)*furrow((below-12.+.08*u+3.*varied)/3.2));
    h+=.18*age*bell((u-9.)/56.)*furrow((y-357.+.006*u*u+3.*warp)/6.7);
  }
  float nose=spot2(q-vec2(476.,331.),vec2(26.,34.));
  h+=.12*(skinBrow.w+.82*facialSmile.w+.26*age)*nose*pleat(dot(q,vec2(.42,.91))/13.+.8*warp,.14);
  if(y>400.&&y<715.){
    float x=smilePath(y)-q.x+warp*4.;
    float line=smoothstep(435.,476.,y)*(1.-smoothstep(527.,622.,y));
    float smile=clamp(skinMouth.x+facialSmile.x*(2.*hemi-1.)+.26*cheekLift,0.,1.);
    h+=.22*(.14+smile+.94*age+.34*facialSmile.w)*line*furrow(x/4.3);
    h+=.17*smile*bell((y-573.)/25.)*furrow((q.x-379.+.16*(y-571.)+warp*3.)/5.);
    float corner=q.x-383.+(y-583.)*.23;
    h+=.36*(age+skinMouth.w)*bell((y-611.)/56.)*furrow((corner+warp*4.)/5.1);
    float cheek=spot2(q-vec2(332.,572.),vec2(46.,89.));
    h+=.093*age*cheek*pleat((corner+6.*warp+8.*varied+13.*sin(.024*y))/19.,.15);
    vec2 lip=(p-vec2(512.,577.))/vec2(118.,80.);
    float ring=length(lip);
    h+=.074*(skinMouth.y+age*.81)*bell((ring-1.11)/.19)*
      pleat(10.*atan(lip.y,lip.x+.0001)+.52*warp,.14);
    float mentalis=facialLidPress.y+.46*skinMouth.z;
    h+=.094*mentalis*spot2(q-vec2(493.,694.),vec2(57.,25.))*warp;
    h+=.16*(skinMouth.z+mentalis+.36*age)*bell(mid/68.)*furrow((y-672.+.0018*mid*mid+3.*warp)/6.);
  }
  return h*clamp(.84+varied*.97,.33,1.3);
}

// Evaluate in the undeformed atlas so shadows, pores and folds travel
// together through changes of expression. Protect lash roots and the
// inner wet line of the lips which are constrained by separate solvers.
float faceHeightMM(vec2 chart,float warp,float varied){
  float mid=abs(chart.x-512.);
  float y=chart.y;
  float lid=spot2(vec2(mid-147.,y-291.),vec2(71.,24.));
  float seal=bell((y-583.)/38.)*(1.-smoothstep(85.,124.,mid));
  float envelope=smoothstep(42.,86.,y)*(1.-smoothstep(679.,716.,y))
    *(1.-smoothstep(273.,320.,mid))*(1.-smoothstep(.32,.68,lid))*(1.-seal);
  float crease=expressionHeight(chart,warp,varied);
  // The convex cheek transitions into the tear trough. The malar pad
  // rises on the active side. The alar groove turns up around the wing.
  float cheek=mix(facialPull.z,facialPull.w,smoothstep(458.,566.,chart.x));
  float u=mid-146.;
  float t=y-352.-.24*u+.0018*u*u+1.6*warp;
  float trough=bell((mid-124.)/63.)*(.25+.15*cheek+.38*softAge);
  float pad=spot2(vec2(mid-176.,y-389.+9.*cheek),vec2(68.,49.));
  float ala=mid-72.+.006*(y-414.)*(y-414.)+1.1*warp;
  float wing=(.18+.1*facialSmile.w)*bell((y-419.)/26.)*furrow(ala/6.);
  return envelope*((1.03+.44*softAge)*crease+wing+trough*furrow(t/10.)
    +(.34+.36*cheek)*pad+.060*varied);
}
float sculptMM(vec2 chart){
  vec2 coord=chart*.248;
  float varied=livingNoise(coord*.16);
  return faceHeightMM(chart,livingNoise(coord*.33+.5*varied),varied);
}
#endif
`;

export const skinShape=pose+reliefField+/* glsl */`
attribute vec2 skinVessel;
#ifdef PEOPLE_FACE
#ifdef USE_MORPHTARGETS
vec4 getMorph(const in int vertexIndex,const in int morphTargetIndex,const in int offset);
#endif
${browFunction}
// The inner loops meet around v=547 and v=621 in the People atlas.
// Use one vertical displacement in bind-space millimetres on BOTH
// loops. Their u coordinates differ by up to 15 units at contact.
vec3 lipShape(float x,float y,float u){
  float a=abs(x);
  float seal=smoothstep(495.,538.,y)*(1.-smoothstep(625.,660.,y));
  float tension=1.-.33*skinMouth.x+.17*skinMouth.y-.28*softAge;
  float centre=bell((x-.48)/4.3);
  float side=bell((a-11.8)/4.8);
  float corner=bell((a-22.6)/4.);
  float lift=(-.87*centre+.21*side-.28*bell((a-15.8)/3.6))*tension
      +corner*(.59+.42*skinMouth.x-.51*skinMouth.w+.016*x);
  // One corner leads a smile. Carry that pull through the adjacent
  // upper lobe and the lower lip without shearing their line of contact.
  float pull=bell((x-17.)/8.7)-.64*bell((x+15.)/8.);
  float smile=skinMouth.x*smoothstep(.04,.19,lipOpening);
  lift+=(.24+.92*smile)*pull+.15*bell((x+5.)/4.);
  // Roll the upper lip away from the enamel only once the lips part.
  // The central pad turns up later than the corners. Expose a
  // shallow arc of the two incisors rather than a V-shaped slit.
  lift+=smile*(2.15*bell((x+1.)/11.)+.57*bell((x-9.)/5.))
    *(1.-smoothstep(556.,604.,y));
  lift-=smile*(.84*bell((x-1.)/14.)-.61*centre)*smoothstep(559.,611.,y);
  // The last 2 mm on either side leave a hairline gap at rest.
  // Relax contact immediately when the jaw opens.
  lift+=.205*(1.-skinMouth.w)*bell((a-20.)/2.1)*(2.*smoothstep(568.,590.,y)-1.)
    *(1.-smoothstep(0.,.16,lipOpening));
  // Upper tubercle and two lateral lobes. Recess the shallow groove
  // between the columns of the philtrum as they meet Cupid's bow.
  float upper=bell((y-522.-.064*x*x)/16.)*(1.-smoothstep(13.,20.,a));
  float bow=bell((y-491.)/17.)*(.36*bell((a-5.8)/2.6)-.32*centre);
  float z=bow+upper*(1.01*centre+.55*side-.15*bell((a-5.5)/2.3));
  // The lower pads flatten later in a smile and fade into the chin.
  float lower=bell((y-638.+.042*x*x)/10.8)*(1.-smoothstep(11.,18.,a));
  z+=lower*(.54*bell((a-5.3)/4.1)-.25*bell((x+.25)/1.9));
  z-=.46*bell((y-655.)/12.)*bell(x/11.);
  // At the commissure, the upper lip overlaps the tapering lower pad.
  float fold=y-579.-.27*(u-108.);
  z+=corner*(.36*bell((fold+23.)/15.)-(.43+.32*skinMouth.x)*bell(fold/11.));
  float extent=(1.-smoothstep(132.,152.,u))*smoothstep(443.,464.,y)*(1.-smoothstep(683.,708.,y));
  return .001*extent*vec3(0.,lift*seal+.51*pull*bell((y-506.)/22.),z*tension);
}
#endif
vec3 skinOffset(vec3 p, vec3 n, vec2 st){
  vec3 delta=softOffset(p,n);
  float relief=0.;
  #ifdef PEOPLE_FACE
    vec2 q=vec2(min(st.x,1.-st.x),st.y)*1024.;
    if(q.x>360.&&q.y>443.&&q.y<708.)delta+=lipShape(p.x*1000.,q.y,512.-q.x);
    float hemi=2.*smoothstep(-.012,.012,p.x)-1.;
    float cheek=mix(facialPull.z,facialPull.w,.5+.5*hemi);
    delta+=browOffset(p)+cheekMotion(q,hemi,cheek);
    float smile=clamp(skinMouth.x+hemi*facialSmile.x+.23*cheek,0.,1.);
    float side=smilePath(q.y)-q.x;
    float envelope=bell((q.y-508.)/62.);
    // Shift cheek volume either side of the nasolabial sulcus.
    relief+=envelope*(.1+.9*smile+1.31*softAge)*
      (.96*bell((side-26.)/21.)-.78*bell(side/10.));
    relief+=softAge*(1.29*spot2(q-vec2(365.,333.),vec2(45.,15.))
                     -1.06*spot2(q-vec2(364.,356.),vec2(49.,13.))
                     -1.32*spot2(q-vec2(257.,217.),vec2(40.,48.)));
    // An older face loses support under the cheekbone. The lower
    // cheek settles over the jaw while the corners of the mouth stay put.
    float chinLine=q.x-383.+(q.y-583.)*.23;
    relief+=softAge*(1.9*spot2(q-vec2(332.,585.),vec2(45.,63.))
      -1.45*spot2(q-vec2(316.,464.),vec2(49.,54.))
      -1.37*bell((q.y-610.)/52.)*bell(chinLine/11.)
      +1.25*spot2(q-vec2(370.,236.),vec2(72.,21.)));
    relief+=skinBrow.z*.78*spot2(q-vec2(352.,348.),vec2(57.,17.));
    // Corrugator draws the medial brow in and down. Its medial
    // shoulder bulges while the paired adjacent grooves deepen.
    float pinch=clamp(skinBrow.y+mix(facialPull.x,facialPull.y,.5+.5*hemi),0.,1.);
    relief+=pinch*(.91*spot2(q-vec2(480.,215.),vec2(23.,33.))
                  -.42*spot2(q-vec2(495.,212.),vec2(8.,30.)));
    relief*=smoothstep(190.,230.,q.x)*smoothstep(110.,165.,q.y)*(1.-smoothstep(616.,696.,q.y));
    float press=facialLidPress.y;
    relief+=press*(1.12*spot2(q-vec2(493.,681.),vec2(50.,31.))
                   -.46*spot2(q-vec2(495.,660.),vec2(54.,11.)));
  #elif defined(PEOPLE_BODY)
    // The vessel is under the epidermis. Its crown lifts the silhouette
    // slightly, including in the shadow projection.
    relief+=.40*skinVessel.x*skinVessel.x*skinState.x*(.72+.35*softAge+.28*skinState.y);
  #endif
  return delta+.001*relief*n;
}
`;

export const skinFunctions=pose+/* glsl */`
uniform float softAge;
varying vec3 skinRest,skinMoved;
#ifdef PEOPLE_LIVE
  varying vec3 foldCoord;
#endif
varying vec2 blood;
`+reliefField+/* glsl */`
#ifdef PEOPLE_FACE
// Approximate the rounded vermilion border in zones.rs. Positive inside.
// The bottom turns back toward the opening sooner than the top.
float lipBorder(float u,float y){
  float t=u*.01,t2=t*t;
  float top=502.+t2*(21.+13.*t2)+5.2*bell(u/19.)-2.6*bell((u-33.)/18.)
    +17.*smoothstep(102.,121.,u);
  float bottom=656.-t2*(10.+20.*t2)-32.*smoothstep(96.,121.,u);
  return min(118.-u,min(y-top,bottom-y)*mix(1.,.51,smoothstep(70.,118.,u)));
}
// Each sulcus tapers at a different depth. Secondary fissures diverge
// from the parent fold, breaking up reflection over the lower pads.
float lipGrooves(float x,float depth,float detail){
  float cell=floor(x),u=fract(x);
  vec3 seed=skinHash(vec2(cell,32.));
  float d=u-.28-.44*seed.x;
  float envelope=bell((depth-.29-.47*seed.y)/(.28+.26*seed.z));
  float cut=furrow(d/(.112+.06*seed.z));
  float fork=furrow((d+(depth-.4)*(.73-seed.y*1.46))/.09);
  return envelope*(cut+.48*detail*fork)*(.54+.66*seed.y)*smoothstep(0.,.16,min(u,1.-u));
}
#endif
`;

// The change of area of the same piece of skin controls the small
// creases. Taking the ratio cancels perspective and rigid-body motion.
export const skinDetail=/* glsl */`
lipFilm=0.;
pigment=diffuseColor.rgb;
openness=texture2D(aoMap,vAoMapUv).r;
vec3 dx=dFdx(-vViewPosition)*1000.,dy=dFdy(-vViewPosition)*1000.;
float mm=max(length(dx),length(dy));
vec3 rx=dFdx(skinRest),ry=dFdy(skinRest);
float restArea=max(1.e-6,length(cross(rx,ry)));
float compressed=clamp(1.-length(cross(dx,dy))/restArea,-.45,.42);
float nearSkin=1.-smoothstep(.85,3.2,mm);
float fineSkin=1.-smoothstep(.20,.93,mm);
float ageSkin=softAge;
float perfusion=blood.y*(1.+.38*skinState.y);
// Separate the narrow blue core from its faint diffuse shoulders.
float vein=blood.x*(.18+1.85*blood.x*blood.x)*skinState.x*(1.+.35*ageSkin+.26*skinState.y);
vec2 coord=skinRest.xy+vec2(.61,-.47)*skinRest.z;
float oil=.18;
float spots=.32;
#ifdef PEOPLE_FACE
  vec2 chart=vNormalMapUv*1024.;
  vec2 q=vec2(min(chart.x,1024.-chart.x),chart.y);
  oil+=.71*spot2(q-vec2(512.,346.),vec2(65.,114.))
      +.41*spot2(q-vec2(512.,147.),vec2(115.,87.));
  spots=spot2(q-vec2(363.,367.),vec2(118.,76.))+.4*spot2(q-vec2(432.,100.),vec2(146.,105.));
  coord=chart*.248;
#endif
// Filter all submillimetre relief before it reaches a pixel.
float warp=0.,grain=0.,relief=0.,fleck=0.,pore=0.;
if(nearSkin>0.){
  float varied=livingNoise(coord*.16);
  warp=livingNoise(coord*.33+.5*varied);
  grain=livingNoise(coord*.84+warp*.44)*fineSkin;
  #ifdef PEOPLE_FACE
    // Full gradient of the displaced field. skinMoved excludes this
    // component, so the vertex contribution is never counted twice.
    relief=faceHeightMM(chart,warp,varied)*(1.+compressed*.65);
  #else
    vec3 loc=vec3(abs(skinRest.x),skinRest.yz);
    #ifdef PEOPLE_LIVE
    // The load and local area loss act together. The broad relief is
    // in the actual mesh, the small epidermal lines live in this gradient.
    float foldLoad=foldCoord.y;
    float along=foldCoord.x/max(.001,foldLoad);
    float span=foldCoord.z/max(.001,foldLoad);
    float buckle=foldLoad*bell(along/max(1.,span))*(.45+ageSkin+1.6*max(0.,compressed));
    relief=.31*buckle*furrow((along+warp*1.6)/2.5)
          +.118*buckle*pleat((along+warp*.9)/8.1,.14);
    #else
    // Legacy leads do not have a live skeleton field.
    float crease=spot2(loc.xy-vec2(220.,843.),vec2(32.,13.))
               +.85*spot2(loc.xy-vec2(167.,1071.),vec2(41.,22.))
               +.45*spot2(loc.xy-vec2(0.,1483.),vec2(58.,44.));
    relief=.135*crease*pleat((loc.y+.16*loc.x+warp*1.6)/8.1,.12)*
      (.28+ageSkin+1.5*max(0.,compressed));
    #endif
  #endif
  relief*=nearSkin;
  // Irregular melanin clusters are independent of the vascular bed.
  vec2 uv=coord*.31+vec2(warp,varied)*.28;
  vec3 seed=skinHash(floor(uv));
  vec2 d=(fract(uv)-(.23+.54*seed.xy))*vec2(1.,.84);
  fleck=(1.-smoothstep(.035,.22,length(d)+.056*grain))*
    smoothstep(.93-.14*ageSkin,1.,seed.z)*spots*nearSkin;
  // Irregular, larger, less frequent solar lentigines.
  vec2 patchUV=coord*.115+vec2(warp,varied)*.21;
  vec3 patchSeed=skinHash(floor(patchUV)+17.);
  float patchR=length(fract(patchUV)-.26-.48*patchSeed.xy);
  fleck+=.62*ageSkin*spots*nearSkin*smoothstep(.78,.97,patchSeed.z)
    *(1.-smoothstep(.05,.24,patchR+.061*grain));
  if(fineSkin>0.){
    // The exported face already has pores. Vary spacing along the
    // creases and keep the extra microrelief sparse on thin lids.
    vec2 tissue=coord;
    #ifdef PEOPLE_FACE
      // Millimetres on the bind surface, not a constant area per texel.
      // Use a continuous oblique projection of the two cheeks. Openings
      // near the nose and the taut lower lid have different grain sizes.
      float noseWing=spot2(q-vec2(485.,396.),vec2(58.,62.));
      float malar=spot2(q-vec2(389.,399.),vec2(82.,61.));
      float lidZone=spot2(q-vec2(355.,300.),vec2(88.,45.));
      tissue=vec2(skinRest.x-.54*(skinRest.z-96.)*smoothstep(-42.,42.,skinRest.x)+.27*(skinRest.z-96.),
                  skinRest.y-.19*skinRest.x+.14*skinRest.z);
    #endif
    vec2 cell=mat2(.91,.42,-.42,.91)*tissue*1.57+vec2(grain+varied,warp)*.54;
    vec3 h=skinHash(floor(cell));
    vec2 axis=fract(cell)-.25-.5*h.xy;
    #ifdef PEOPLE_FACE
      axis*=vec2(1.+.21*malar,1.+.25*lidZone)/( .78+.32*noseWing+.24*malar);
    #endif
    float r=length(axis);
    pore=(1.-smoothstep(.02,.24,r))*h.z*fineSkin*smoothstep(.19,.62,h.z);
    #ifdef PEOPLE_FACE
      pore*=(.73+.32*noseWing+.22*malar)*(1.-.91*lidZone);
    #endif
  }
}
#ifdef PEOPLE_FACE
  float lipU=512.-q.x;
  #ifdef USE_MAP
    vec2 colourDx=dFdx(vMapUv),colourDy=dFdy(vMapUv);
  #endif
  if(lipU<138.&&chart.y>477.&&chart.y<679.){
    float lower=smoothstep(572.,593.,chart.y);
    float border=lipBorder(lipU,chart.y);
    float uneven=warp*4.7+grain*1.8;
    float inside=border+uneven;
    float tissue=smoothstep(-6.,10.,inside);
    float rim=bell((border+1.5)/8.)*(1.-smoothstep(100.,120.,lipU));
    #ifdef USE_MAP
      // Feather the baked transition with the actual neighbouring skin
      // and lip colours. Keep their inherited tone and UV gradients.
      if(rim>.006&&nearSkin>0.){
        vec2 shift=vec2(0.,mix(1.,-1.,lower))/1024.;
        vec2 uv=vMapUv+shift*uneven;
        vec3 a=textureGrad(map,uv+shift*4.,colourDx,colourDy).rgb;
        vec3 b=textureGrad(map,uv-shift*4.,colourDx,colourDy).rgb;
        pigment=mix(pigment,(a+b)*.5*diffuse,.63*rim*nearSkin);
      }
    #endif
    // Distance from the contact loops in chart units, positive outwards.
    float x=skinRest.x;
    float fromSeal=mix(547.+.035*x*x-chart.y,chart.y-621.+.046*x*x,lower);
    float depth=fromSeal/mix(42.,35.,lower);
    float rays=(x*(1.+.23*depth)+.66*warp+.16*grain+.3*sin(.68*x+3.*depth))/2.13;
    float folds=lipGrooves(rays+lower*41.,depth,fineSkin)*tissue*nearSkin;
    float load=clamp(1.+compressed+.46*skinMouth.y-.38*skinMouth.x,.42,1.65);
    relief+=.081*folds*load+.066*rim*nearSkin*(1.+warp);
    pore*=1.-tissue;
    float wet=bell((fromSeal-11.-4.*warp)/14.);
    float film=clamp(.24+.67*wet+.47*warp+.23*grain+.19*folds,0.,1.);
    lipFilm=tissue*film*mix(.72,1.,lower)*(1.-.33*ageSkin);
    // Fewer capillaries show through the stretched pads. The return
    // toward the lining stays redder and darkens on contact.
    float flush=tissue*(.68+.54*wet+.73*warp+.58*compressed-.24*ageSkin);
    float contact=bell((fromSeal+1.)/8.)*(1.-smoothstep(.02,.4,lipOpening));
    float corner=spot2(q-vec2(404.,579.),vec2(14.,9.));
    pigment*=exp(vec3(.047,-.136,-.064)*flush
      +.073*folds+.064*rim-.31*contact*tissue-.27*corner);
  }
#endif
// Average micro-slopes across the epidermal scattering footprint.
#ifdef PEOPLE_FACE
  float foldDepth=relief;
#else
  float foldDepth=.75*relief;
#endif
float micro=foldDepth+(.022+.021*ageSkin)*grain-(.044+.023*ageSkin)*pore;
// Derive a surface gradient in view space, including the broad displacement
// already applied to the vertices. Clamp slopes at silhouettes and UV cuts.
vec3 base=nonPerturbedNormal;
vec3 sx=cross(dy,base),sy=cross(base,dx);
vec2 dh=vec2(dot(dFdx(skinMoved),base)+dFdx(micro),
             dot(dFdy(skinMoved),base)+dFdy(micro));
float det=dot(dx,sx);
vec3 grad=(dh.x*sx+dh.y*sy)*sign(det)/max(abs(det),1.e-6);
grad*=inversesqrt(1.+3.*dot(grad,grad));
normal=normalize(normal-grad);
dermis=normalize(mix(base,normal,.68));
curvature=saturate(.009*length(fwidth(base))/max(.00008,length(fwidth(vViewPosition))));
float recess=max(-relief,0.);
roughnessFactor=clamp(roughnessFactor*(.96-.19*oil)+.081*ageSkin+.057*grain
  +.09*pore+.08*recess-.044*skinState.y,.27,.87);
#ifdef PEOPLE_FACE
  // Oil follows the T-zone and the high plane of the cheek. Break up
  // the lobe at follicle mouths and attenuate it in recessed skin.
  float cheekbone=spot2(q-vec2(338.,371.),vec2(75.,46.));
  film=saturate(.07+.67*oil+.34*cheekbone+.14*warp+.22*grain-.47*pore
    -.34*recess-.12*ageSkin+.08*skinState.y);
  roughnessFactor=clamp(mix(roughnessFactor,.54-.20*film,.55)+.05*grain,.32,.78);
#endif
roughnessFactor=mix(roughnessFactor,.265,.77*lipFilm);
// More blood reduces green and blue reflectance. Deeper vessels read
// cooler because the longer red path is preferentially absorbed.
vec3 absorption=vein*vec3(.38,.132,.066)+perfusion*vec3(.012,.205,.157)
    +fleck*(.31+.46*ageSkin)*vec3(.7,1.,1.24);
pigment*=exp(-absorption)*(1.+(.061+.114*ageSkin)*grain+.047*warp*nearSkin-min(.21,.29*recess)-.084*pore);
diffuseColor.rgb=pigment;
`;
