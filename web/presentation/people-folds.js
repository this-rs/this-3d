// Adapted from crates/people/gpu/surface.wgsl, living_folds. The atlas
// is in parts of 1024, distances normal to the skin are millimetres.
const pose=/* glsl */`
uniform vec4 skinBrow,skinMouth;
uniform vec2 skinState;
float bell(float t){return exp(-t*t);}
float spot2(vec2 d,vec2 size){d/=size;return exp(-dot(d,d));}
float smilePath(float y){
  float t=clamp((y-450.)/155.,0.,1.);
  return 432.-t*(103.-39.*t);
}
`;

// Move broad volumes in the same pass for colour and for shadow depth.
// Keep creases away from the border of the face chart.
export const skinShape=pose+/* glsl */`
attribute vec4 skinVessel;
uniform float lipLift;
vec3 skinOffset(vec3 p, vec3 n, vec2 st){
  vec3 delta=softOffset(p,n);
  float relief=0.;
  #ifdef PEOPLE_FACE
    vec2 q=vec2(min(st.x,1.-st.x),st.y)*1024.;
    delta.y+=.001*lipLift*smoothstep(432.,489.,q.x)*smoothstep(466.,523.,q.y)*
                    (1.-smoothstep(558.,576.,q.y));
    float smile=skinMouth.x;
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
    relief+=softAge*(2.15*spot2(q-vec2(332.,585.),vec2(45.,63.))
      -1.45*spot2(q-vec2(316.,464.),vec2(49.,54.))
      -1.37*bell((q.y-610.)/52.)*bell(chinLine/11.)
      +1.25*spot2(q-vec2(370.,236.),vec2(72.,21.)));
    relief+=skinBrow.z*.78*spot2(q-vec2(352.,348.),vec2(57.,17.));
    relief+=skinBrow.y*.89*spot2(q-vec2(480.,215.),vec2(23.,33.));
    relief*=smoothstep(190.,230.,q.x)*smoothstep(110.,165.,q.y)*(1.-smoothstep(616.,696.,q.y));
  #elif defined(PEOPLE_BODY)
    // The vessel is under the epidermis. Its crown lifts the silhouette
    // slightly, including in the shadow projection.
    relief+=.40*skinVessel.x*skinVessel.x*skinState.x*(.72+.35*softAge+.28*skinState.y);
    // Shallow hollows either side of the clavicular ridge. The medial
    // end stops before the body and neck charts overlap.
    vec3 b=vec3(abs(p.x),p.yz)*1000.;
    float clavicle=1421.-.065*b.x+4.*sin(b.x*.06)-b.y;
    float chest=spot2(b.xy-vec2(42.,1416.),vec2(34.,19.))*
                smoothstep(13.,35.,b.z)*(1.-smoothstep(1432.,1445.,b.y));
    relief+=chest*(.37+softAge*.78)*(.52*bell(clavicle/6.)-bell((clavicle+9.)/8.));
  #endif
  return delta+.001*relief*n;
}
`;

// Only material-coordinate operations belong here. The macro vertex,
// depth and fragment stages must agree even at the cuts of the loop.
const printFunctions=/* glsl */`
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
#ifdef PEOPLE_BODY
// An elliptic chart with foci at the core and the triradius. For
// w = acosh(1 + 2*z/span) the imaginary part of span*(sinh(w)+w)/2
// follows an open loop. A softened derivative spreads the crowded core
// and keeps the three outgoing branches at the delta. Quantising only
// the horizontal part of the span to a whole number of half waves makes
// cos(phase) continuous on both cuts of acosh.
vec2 printFlow(vec2 z,vec2 span,float pitch){
  float r=length(z),scale=length(span);
  z*=1.-.73*exp(-r/(.36*scale));
  vec2 farEnd=z+span;
  float t=length(farEnd)/scale;
  z+=farEnd*(.38*exp(-3.8*t)*pow(t+.008,-.36));
  vec2 v=vec2(dot(z,span),dot(z,vec2(-span.y,span.x)))*2./dot(span,span);
  v.x+=1.;
  // Recover sinh(u) and sin(v) using their product near the real axis.
  // Subtracting nearly equal focal distances produces visible seams.
  float diff=dot(v,v)-1.;
  float major=sqrt(max(1.e-10,.5*(abs(diff)+length(vec2(diff,2.*v.y)))));
  float sh=diff>=0.?major:abs(v.y)/major;
  float sn=diff>=0.?v.y/major:(v.y<0.?-major:major);
  float ch=sqrt(1.+sh*sh),cs=clamp(v.x/ch,-1.,1.);
  float u=log(ch+sh),angle=atan(sn,cs);
  float taper=.40*exp(-.21*u*u);
  vec2 imaginary=vec2(sn*(ch-taper)+.60*angle,
                      cs*(sh-taper*u)+.60*u);
  return vec2(3.14159265*dot(span,imaginary)/pitch,.5*scale*v.y);
}

// A pair of opposite phase defects starts or forks a ridge and rejoins
// it further along the pad. Work with unit complex numbers so neither
// endpoint leaves an atan seam. Fade out before either chart boundary.
float ridgeWave(vec2 flow,vec2 q,float resolved){
  vec2 wave=vec2(cos(flow.x),sin(flow.x));
  vec3 h=skinHash(floor(q));
  vec2 d=fract(q)-.5-.22*(h.xy-.5);
  float weight=(1.-smoothstep(.24,.38,length(d)))*
               smoothstep(.08,.51,abs(flow.y))*smoothstep(.11,.38,h.z)*resolved;
  float a=6.283185*h.x;
  vec2 split=vec2(cos(a),sin(a))*(.09+.13*h.y);
  vec2 pair=vec2(dot(d,d)-dot(split,split),2.*dot(d,vec2(-split.y,split.x)));
  pair*=inversesqrt(dot(pair,pair)+.000025);
  return mix(wave.x,dot(wave,pair),weight);
}

// A sweat duct punctures the crown. The across-ridge coordinate comes
// from the wave itself, so the ellipse turns with the local fingerprint.
// Sparse jittered candidates are clipped inside their 0.21 mm cells.
float sweatDuct(vec2 p,float wave,float footprint){
  vec2 uv=p/.21;
  vec3 h=skinHash(floor(uv));
  vec2 d=(fract(uv)-.5-.28*(h.xy-.5))/(.25+.108*h.z);
  float r2=dot(d,d)+2.42*max(0.,1.-wave);
  float hole=exp(-2.31*r2)*(1.-smoothstep(.68,1.,r2));
  return hole*(.56+.44*h.z)*(1.-smoothstep(.022,.069,footprint));
}

// Material coordinates on the hand. x = height in mm, y = pigment,
// z = change in roughness, w = unresolved micro-slope variance.
vec4 fingerprint(vec2 p,float footprint,float phase,float extent,vec4 metrics,
                 float palmar,float joint,float pressure,float compression){
  float radius=metrics.x,pitch=metrics.y;
  float fine=1.-smoothstep(.085,.245,footprint);
  float broad=1.-smoothstep(.22,.62,footprint);
  float bend=bell(joint/.22);
  float tight=clamp(.65+.9*compression+.47*softMaturity,.31,1.42);
  vec2 offset=vec2(91.7,51.3)*phase+skinOrigin*.17;
  float shift=livingNoise(.33*p+offset);
  float tint=livingNoise(.82*p+offset.yx+.67*shift);
  float small=livingNoise(2.94*p+offset+.52*tint)*fine;
  float lateral=abs(p.x)/radius;
  float skinHue=(.093*shift+.126*tint+.172*small)*broad;
  float exposed=(1.-palmar)*broad;
  float tissue=0.,fold=0.;
  if(exposed>.001){
    // Broken transverse striae follow the knuckle. Elongated noise
    // modulates their spacing and interrupts them before the nail wall.
    float sweep=p.y+.013*p.x*p.x+.17*shift+.059*tint;
    vec2 stria=vec2(.39*p.x,2.38*sweep)+offset;
    float arc=livingNoise(stria);
    float branches=livingNoise(stria+vec2(.21*p.x,-.34*p.y)+offset.yx);
    float width=.095+.04*softMaturity+.26*min(footprint,.24);
    tissue=(furrow(arc/width)*smoothstep(-.07,.42,branches)+
            .43*furrow(branches/width)*smoothstep(.06,.39,tint))*
           (.18+.07*lateral+.26*bend)*fine;
    float path=p.y+.024*p.x*p.x+.19*shift+.083*tint+.32*sin(p.x*.62+6.28*phase);
    float jointLine=(1.-smoothstep(.08,.38,abs(joint)));
    float folds=pleat(path/(1.04+.48*phase),.069)
               +.48*pleat((path-.36*p.x+.35*tint)/.77,.092);
    fold=jointLine*tight*folds*(.65+.74*shift)*broad;
  }
  // Fine oblique fissures cross the ridges where the pad buckles.
  // Their incidence and depth vary with maturity and area change.
  float fissure=0.,crest=0.,sweat=0.,variance=0.;
  float flakes=0.;
  if(footprint<.068){
    vec2 stratum=mat2(.79,.61,-.61,.79)*p;
    flakes=livingNoise(stratum*vec2(8.9,12.4)+offset+.55*small)*
           (1.-smoothstep(.019,.068,footprint));
  }
  if(palmar>.001){
    float resolved=1.-smoothstep(.15,.43,footprint/pitch);
    variance=(1.-resolved)*palmar;
    if(resolved>.001){
      float tip=smoothstep(-.05,.41,p.y/extent);
      vec2 z=vec2(p.x*(phase<.5?-1.:1.),p.y);
      vec3 code=.5+.5*sin(vec3(31.3,25.9,43.2)*phase);
      z.x-=(code.x-.5)*.49*radius;
      z.y-=(.49+.12*code.z)*extent;
      z.y+=(.014+.025*tip)*z.x*z.x+.071*z.x*(code.y-.5);
      // Warp the material chart, never the number of cycles: spacing
      // changes stay local and the print cannot slide as the hand bends.
      z+=vec2(.24*shift+.051*tint,.143*tint+.027*small+.17*shift);
      // Compression of wavelengths close to the core calls for an
      // earlier cutoff. Broad lateral fields keep their resolution.
      float pixel=(footprint/pitch)*(1.+.67*bell(length(z)/(.33*radius)));
      resolved=1.-smoothstep(.15,.43,pixel);
      variance=(1.-resolved)*palmar;
      vec2 flow=printFlow(z,metrics.zw,pitch);
      float wave=ridgeWave(flow,p*.32+offset,resolved);
      sweat=sweatDuct(4.3*offset+p+.033*tint,wave,footprint)*resolved;
      float across=p.y+.021*p.x*p.x+(.33-.47*code.x)*p.x+.18*shift+.051*tint;
      vec2 lines=vec2(.31*p.x,1.14*across)+offset.yx;
      float track=livingNoise(lines);
      float stop=smoothstep(.02,.38,livingNoise(lines*.74+.48*tint));
      fissure=furrow(track/(.062+.28*footprint))*stop*(.48+.85*bend)*tight*fine;
      // The rounded crown broadens under pressure. Attenuate the
      // second harmonic first, before it reaches its Nyquist limit.
      float harmonic=1.-smoothstep(.085,.213,pixel);
      crest=(wave+(.146+.089*pressure)*(1.-2.*wave*wave)*harmonic)*resolved;
    }
  }
  float fineLine=exposed*(tissue+.95*fold)+.79*palmar*fissure;
  float ridge=palmar*((1.+.37*small+.32*fissure)*crest-.69*sweat)*(1.-.56*pressure);
  float cornified=flakes*(.63+.52*palmar+.31*softMaturity)*(1.-.46*pressure);
  float height=(.016+.011*softMaturity)*fineLine+(.026-.004*softMaturity)*ridge+.015*small+.006*cornified;
  float hue=skinHue+.073*fineLine+.045*ridge-.037*sweat*palmar+.128*cornified;
  float rough=.093*tint+.088*small-.067*fineLine-.054*ridge+.028*sweat*palmar+.104*cornified;
  return vec4(height,hue,rough*broad,variance);
}
#endif

`;

// The fitted pad supplies a feather weight (zero at its perimeter).
// Evaluate the same phase in the colour, solar and lamp passes. Only
// the resolvable part of the wave moves the surface. The fragment
// pass keeps pore openings, flakes and fissures at full resolution.
export const papillaryShape=/* glsl */`
#ifdef PEOPLE_RAISED
uniform float softMaturity;
uniform vec4 skinEffort;
uniform vec2 skinOrigin;
varying vec3 printShift;
${printFunctions}
vec3 raisedPad(){
  float weight=digitPad.x;
  float palmar=smoothstep(-.4,.62,digitFold.z);
  float load=position.x>0.?skinEffort.x:skinEffort.y;
  float squeeze=.54*load*palmar;
  float height=0.;
  if(weight>0. && palmar>0.){
    vec4 cell=fingerprint(printFrame.xy,.059,printFrame.z,
      max(7.,printFrame.w),printMetrics,palmar,fract(digitFold.x+.5)-.5,squeeze,0.);
    height=clamp(cell.x,-.039,.028)*weight;
  }
  return normalize(normal)*(.001*height);
}
#endif
`;

export const skinFunctions=pose+/* glsl */`
uniform float softAge,softMaturity,skinMapView;
uniform vec4 skinTraits,skinEffort;
uniform vec2 skinOrigin;
varying vec3 skinRest,skinMoved;
#ifdef PEOPLE_RAISED
  varying vec3 printShift;
#endif
#ifdef PEOPLE_ADAPTED
  varying vec3 skinBind;
#else
  #define skinBind skinRest
#endif
varying vec4 blood;
#ifdef PEOPLE_BODY
  varying vec4 digitFold;
  varying vec4 printFrame;
  varying vec4 printMetrics;
#endif
${printFunctions}
// A continuous chart in bind-space millimetres. In the exported People
// geometry, most of the front of the neck belongs to the face chart,
// the lateral part to the head and the base to the torso.
float cervicalHeight(vec3 p,float warp,float varied,float load){
  float x=p.x,y=p.y;
  float front=smoothstep(-6.,28.,p.z);
  float support=front*bell(x/52.)*smoothstep(1425.,1450.,y)*(1.-smoothstep(1525.,1535.,y));
  float arch=y-.0042*x*x+.48*warp+.34*sin(x*.21+varied)+.38*varied;
  // Interrupted lines at separate heights, each arcing up towards
  // the lateral margins. They deepen under compression and with age.
  float folds=.68*furrow((arch-1455.+.026*x)/1.08)
            +furrow((arch-1478.+1.04*sin(.113*x))/1.32)
            +.78*furrow((arch-1501.-.032*x)/1.06);
  float vertical=abs(x)-12.-.17*(y-1460.)+warp;
  float bands=bell((y-1498.)/39.)*(.46*bell(vertical/4.)-.34*bell((vertical-6.)/4.5));
  return support*((.052+.245*softAge+(.23+.09*softMaturity)*load)*folds*(.87+.56*varied)+
                  .36*softAge*bands+.12*softAge*pleat((vertical+.78*varied)/9.,.16));
}

#ifdef PEOPLE_FACE
float expressionHeight(vec2 p,float warp,float varied){
  vec2 q=vec2(min(p.x,1024.-p.x),p.y);
  float mid=512.-q.x;
  float y=q.y;
  float age=softAge;
  float h=0.;
  if(y<211.){
    float t=y+.00028*mid*mid-5.*cos(mid*.021)+warp*5.+2.*sin(.048*p.x+.019*y);
    float stretch=skinBrow.x+.62*age+.03;
    float amplitude=stretch*smoothstep(232.,330.,q.x)*bell((y-116.)/48.);
    h+=amplitude*(.155*pleat(t/27.,.092)+.065*pleat((t+4.*varied)/13.5,.105));
  }
  if(mid<90.&&y<315.){
    float k=(skinBrow.y+.48*age)*bell((y-219.)/36.);
    h+=k*(.32*furrow((q.x-490.+.06*(y-215.)+warp*5.)/4.4)
          +.15*furrow((q.x-468.+.2*(y-215.)+warp*6.)/4.7));
    h+=.11*(skinBrow.y+.32*age)*bell(mid/33.)*furrow((y-268.+.004*mid*mid-4.*warp)/4.5);
  }
  if(y>187.&&y<411.&&q.x<453.){
    vec2 d=q-vec2(304.,291.);
    float r=length(d),a=atan(d.y,-d.x+.0001);
    float crow=smoothstep(6.,22.,r)*(1.-smoothstep(34.,82.,r))*bell((a-.12)/.77);
    float t=2.2*a+.43*warp+.22*sin(.092*r+a*1.6)+.5;
    float activity=skinBrow.z+1.07*age+.045;
    h+=.159*activity*crow*pleat(t,.173);
    // Distinct curved lower lid and tear trough, with different
    // endpoints. Closely repeating parallel lines alias in direct sun.
    float u=q.x-365.;
    float below=y-328.+.004*u*u+warp*3.;
    h+=(.13+activity)*(.074*bell((u+2.)/55.)*furrow(below/3.6)
       +.066*bell((u+19.)/36.)*furrow((below-12.+.08*u+3.*varied)/3.2));
    h+=.18*age*bell((u-9.)/56.)*furrow((y-357.+.006*u*u+3.*warp)/6.7);
  }
  float nose=spot2(q-vec2(476.,331.),vec2(26.,34.));
  h+=.12*(skinBrow.w+.26*age)*nose*pleat(dot(q,vec2(.42,.91))/13.+.8*warp,.14);
  if(y>400.&&y<715.){
    float x=smilePath(y)-q.x+warp*4.;
    float line=smoothstep(435.,476.,y)*(1.-smoothstep(527.,622.,y));
    h+=.22*(.14+skinMouth.x+.94*age)*line*furrow(x/4.3);
    float corner=q.x-383.+(y-583.)*.23;
    h+=.36*(age+skinMouth.w)*bell((y-611.)/56.)*furrow((corner+warp*4.)/5.1);
    float cheek=spot2(q-vec2(332.,572.),vec2(46.,89.));
    h+=.093*age*cheek*pleat((corner+6.*warp+8.*varied+13.*sin(.024*y))/19.,.15);
    vec2 lip=(p-vec2(512.,577.))/vec2(118.,80.);
    float ring=length(lip);
    // Fine lip striations fan out from the opening. They stretch in a
    // smile and are compressed by rounding the mouth.
    float vermilion=spot2(q-vec2(512.,515.),vec2(81.,23.))+
                    spot2(q-vec2(512.,639.),vec2(81.,22.));
    float rays=(p.x+.28*(y-571.)*lip.x+varied*8.+warp*3.)/8.9;
    h+=.057*vermilion*(1.+skinMouth.y-.52*skinMouth.x)*pleat(rays,.18);
    h+=.074*(skinMouth.y+age*.81)*bell((ring-1.11)/.19)*
      pleat(10.*atan(lip.y,lip.x+.0001)+.52*warp,.14);
    h+=.16*(skinMouth.z+.36*age)*bell(mid/68.)*furrow((y-672.+.0018*mid*mid+3.*warp)/6.);
    // Radiating fine cheek lines, separate from the lip contour.
    float fan=q.x-318.+.23*(y-525.)+3.*sin(y*.036)+6.*warp;
    h+=.092*age*spot2(q-vec2(305.,506.),vec2(49.,88.))*
      pleat(fan/14.+varied*.32,.16);
  }
  return h*clamp(.84+varied*.97,.33,1.3);
}
#endif
`;

// The change of area of the same piece of skin controls the small
// creases. Taking the ratio cancels perspective and rigid-body motion.
export const skinDetail=/* glsl */`
pigment=diffuseColor.rgb;
vec3 sheet=texture2D(aoMap,vAoMapUv).rgb;
openness=sheet.r;
#ifdef PEOPLE_ARM_AO
  openness=mix(openness,1.,.95*armFree);
#endif
vec3 tangentPlane=-vViewPosition*1000.;
#ifdef PEOPLE_RAISED
  // Subtract the interpolated displacement before measuring material
  // strain. The analytic slope below then shades the full ridge once.
  tangentPlane-=printShift;
#endif
vec3 dx=dFdx(tangentPlane),dy=dFdy(tangentPlane);
float mm=max(length(dx),length(dy));
vec3 rx=dFdx(skinBind),ry=dFdy(skinBind);
float restArea=max(1.e-6,length(cross(rx,ry)));
float compressed=clamp(1.-length(cross(dx,dy))/restArea,-.45,.42);
float nearSkin=1.-smoothstep(.85,3.2,mm);
float fineSkin=1.-smoothstep(.20,.93,mm);
float ageSkin=softAge;
float perfusion=blood.y*(1.+.38*skinState.y);
// Separate the narrow blue core from its faint diffuse shoulders.
float vein=blood.x*(.18+1.85*blood.x*blood.x)*skinState.x*(1.+.35*ageSkin+.26*skinState.y);
// Millimetres on this person's original surface. A second projection
// supplies the detail where the first is nearly parallel to a finger.
vec2 coord=skinBind.xy+vec2(.61,-.47)*skinBind.z;
vec2 alternate=skinBind.zy+vec2(-.64,.21)*skinBind.x;
float projection=abs(dot(cross(rx,ry),vec3(-.61,.47,1.)))/restArea;
float crossFade=1.-smoothstep(.15,.55,projection);
float vascularRise=0.,pad=0.,pressure=0.;
vec4 fingerDetail=vec4(0.);
vec2 fingerGloss=vec2(0.);
float visibility=1.-.56*skinTraits.x;
#ifdef PEOPLE_BODY
  digitDepth=min(20.,digitFold.w/(1.-clamp(compressed,-.2,.2)*(1.-smoothstep(14.,20.,digitFold.w))));
  float leftHand=step(0.,skinBind.x);
  float grip=mix(skinEffort.y,skinEffort.x,leftHand);
  float flex=mix(skinEffort.w,skinEffort.z,leftHand);
  float distal=smoothstep(.15,.88,digitFold.y);
  float volar=smoothstep(-.4,.62,digitFold.z);
  pad=distal*volar;
  pressure=distal*grip*mix(.19,1.,volar)*smoothstep(-.04,.34,compressed);
  perfusion+=distal*grip*(.32-.23*volar)-.46*pressure;
  #if defined(PEOPLE_VASCULAR) && !defined(PEOPLE_SURFACE_VESSELS)
    // The rest pigment and normal already contain this vascular bed.
    // Reuse its exact paths, adding only the live response.
    float vessel=smoothstep(.035,.65,sheet.b)*nearSkin;
    float effort=min(1.,.84*grip+.35*flex+.24*skinState.y);
    float change=skinState.x*(1.+.82*effort)-1.;
    vein+=.26*vessel*change*visibility;
    vascularRise=.091*vessel*change;
  #endif
  // Derivatives are evaluated outside any non-uniform flow control.
  // The maximum footprint also fades grazing and mixed-chart triangles.
  float printPixel=max(mm,max(length(dFdx(printFrame.xy)),length(dFdy(printFrame.xy))));
  float chartMix=1.-smoothstep(.004,.045,fwidth(printFrame.z));
  float finger=distal*chartMix*smoothstep(.52,.97,digitFold.x);
  // AO baked into a narrow nail pocket belongs to the old nail plate.
  // Expose the new dorsal skin while retaining contact in flexion.
  float nailWall=distal*(1.-volar)*smoothstep(2.62,3.04,digitFold.x);
  openness=mix(openness,.89+.11*openness,nailWall*(1.-.65*pressure));
  float visible=finger*(1.-smoothstep(.27,.64,printPixel));
  if(visible>.001){
    vec4 skinCell=fingerprint(printFrame.xy,printPixel,printFrame.z,
      max(7.,printFrame.w),printMetrics,volar,fract(digitFold.x+.5)-.5,pressure,compressed);
    fingerDetail=skinCell*visible;
    // The thicker cornified surface is lighter on the palmar side.
    perfusion+=visible*(.13*volar+.068*(1.-volar)*bell((digitFold.x-3.)/.38));
  }
  fingerGloss=vec2(visible,volar);
#endif
#ifdef PEOPLE_SURFACE_VESSELS
  // The atlas already holds the rest absorption and displacement. The
  // dynamic layer is a ratio to that reference. Keep effort ipsilateral
  // and confined to the actual skin weights of the arm and hand.
  float localEffort=0.;
  #ifdef PEOPLE_BODY
    localEffort=dot(blood.zw,vec2(grip,flex));
  #endif
  float vessel=sheet.b*smoothstep(.018,.087,sheet.b);
  float recruited=min(1.,localEffort+.28*skinState.y);
  float headroom=1.-.44*smoothstep(0.,.39,compressed);
  float deltaVein=skinState.x*(1.+.83*recruited*headroom+.24*ageSkin)-1.;
  float fairSkin=1.-smoothstep(.10,.55,skinTraits.x);
  float density=.62*vessel*(.35+.65*fairSkin);
  vein+=.53*density*deltaVein;
  vascularRise=.19*vessel*deltaVein*nearSkin;
  perfusion+=.13*localEffort*(1.-pad)+.11*vessel*recruited;
#endif
float oil=.18;
float spots=.32;
#ifdef PEOPLE_FACE
  // Locally conserve volume across the moving ala, lips and eyelids.
  // Constrain the estimate around seams, and retain opaque samples
  // where the export had no reliable opposing interface.
  float strain=clamp(compressed,-.21,.19)*(1.-smoothstep(11.,19.,skinWall.w));
  wallLength=min(20.,skinWall.w/(1.-strain));
  vec2 chart=vNormalMapUv*1024.;
  vec2 q=vec2(min(chart.x,1024.-chart.x),chart.y);
  // The lips wrap around the aperture into the mouth. The surface at
  // y=578 is inside, the outward-facing vermilion is near 510 and 640.
  float film=spot2(q-vec2(512.,521.),vec2(87.,26.))+
             spot2(q-vec2(512.,635.),vec2(88.,25.));
  oil+=.71*spot2(q-vec2(512.,346.),vec2(65.,114.))
      +.41*spot2(q-vec2(512.,147.),vec2(115.,87.))
      +1.29*film;
  spots=spot2(q-vec2(363.,367.),vec2(118.,76.))+.4*spot2(q-vec2(432.,100.),vec2(146.,105.));
  // Fade out of the facial atlas beneath the jaw so the pores on
  // both sides of the neck seam use identical physical coordinates.
  float portrait=smoothstep(1531.,1548.,skinRest.y);
  spots=mix(.32,spots,portrait);
  // Switch charts only after their high-frequency detail has faded.
  coord=portrait<.5?coord:chart*.248;
  crossFade*=1.-portrait;
  nearSkin*=smoothstep(.0,.45,abs(portrait-.5));
  fineSkin*=smoothstep(.0,.45,abs(portrait-.5));
#endif
coord+=skinOrigin;
alternate+=skinOrigin.yx;
spots*=clamp(.24+1.65*sqrt(skinTraits.z),.24,1.25)*(1.-pad);
perfusion*=mix(.78,1.08,clamp(skinTraits.y,0.,1.4))*visibility;
// Filter all submillimetre relief before it reaches a pixel.
float warp=0.,grain=0.,relief=0.,fleck=0.,pore=0.;
if(nearSkin>0.){
  float varied=livingNoise(coord*.16);
  warp=livingNoise(coord*.33+.5*varied);
  grain=livingNoise(coord*.84+warp*.44)*fineSkin;
  if(crossFade>0.){
    warp=mix(warp,livingNoise(alternate*.33+.5*varied),crossFade);
    grain=mix(grain,livingNoise(alternate*.84+warp*.44)*fineSkin,crossFade);
  }
  #ifdef PEOPLE_FACE
    relief=expressionHeight(chart,warp+.18*grain,varied)*(1.37+compressed*(1.1+.38*softMaturity)+.58*ageSkin);
  #else
    vec3 loc=vec3(abs(skinRest.x),skinRest.yz);
    // Transverse lines in the flexure of the wrist and elbow.
    float crease=spot2(loc.xy-vec2(220.,843.),vec2(32.,13.))
               +.85*spot2(loc.xy-vec2(167.,1071.),vec2(41.,22.));
    relief=.135*crease*pleat((loc.y+.16*loc.x+warp*1.6)/8.1,.12)*
      (.28+ageSkin+1.5*max(0.,compressed));
    #ifdef PEOPLE_BODY
      // Flexural lines deepen under load. Stretch fades the palmar creases
      // and broadens the low ridges over a knuckle. Filter by physical size.
      float support=smoothstep(.18,.88,digitFold.y)*fineSkin*(1.-smoothstep(3.31,3.56,digitFold.x));
      float palm=smoothstep(-.58,.51,digitFold.z);
      float joint=fract(digitFold.x+.5)-.5;
      float path=joint+.019*varied+.011*warp;
      float pinch=furrow((path+.019)/.056)+.49*furrow((path-.103)/.038);
      float dorsal=furrow((path+.079)/.043)+.73*furrow((path-.06)/.042);
      float depth=clamp(.65+.38*softMaturity+1.6*compressed,.16,1.58);
      relief+=support*depth*mix(.073*dorsal,.126*pinch,palm);
      oil+=.09*support*(1.-palm);
    #endif
    // The crease follows the deltopectoral groove as the arm lifts.
    float fold=loc.y-1370.-1.19*(loc.x-130.)+.88*warp+.53*varied;
    float load=max(0.,compressed);
    float axilla=spot2(loc.xy-vec2(137.,1374.),vec2(33.,49.))*smoothstep(-52.,9.,loc.z);
    relief+=axilla*(.055+.17*ageSkin+(.54+.18*softMaturity)*load)*
      (furrow(fold/2.1)+.52*furrow((fold+13.+varied*4.)/1.6));
  #endif
  if(skinRest.y>1425.&&skinRest.y<1535.&&abs(skinRest.x)<80.)
    relief+=cervicalHeight(skinRest,warp,varied,max(0.,compressed));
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
    vec2 cell=mat2(.91,.42,-.42,.91)*coord*1.38+vec2(grain,warp)*.18;
    vec3 h=skinHash(floor(cell));
    float r=length(fract(cell)-.25-.5*h.xy);
    pore=(1.-smoothstep(.02,.25,r))*h.z*fineSkin*(1.-pad)*(1.-crossFade);
  }
}
// Average micro-slopes across the epidermal scattering footprint.
float micro=.75*relief+(.018+.014*softMaturity)*grain-(.024+.012*softMaturity)*pore
  +fingerDetail.x+vascularRise;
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
dermis=normalize(mix(base,normal,.68-.23*fingerGloss.x));
curvature=saturate(.009*length(fwidth(base))/max(.00008,length(fwidth(vViewPosition))));
float recess=max(-relief,0.);
roughnessFactor=clamp(roughnessFactor*(.96-.19*oil)+.081*ageSkin+.057*grain
  +.061*pore+.08*recess-.044*skinState.y-.047*pressure,.27,.87);
roughnessFactor=clamp(mix(roughnessFactor,.48+.065*fingerGloss.y+.055*softMaturity,
  .55*fingerGloss.x)+fingerDetail.z+.024*fingerDetail.w,.27,.87);
// More blood reduces green and blue reflectance. Deeper vessels read
// cooler because the longer red path is preferentially absorbed.
vec3 absorption=vein*vec3(.38,.132,.066)+perfusion*vec3(.012,.205,.157)
    +fleck*(.31+.46*ageSkin)*vec3(.7,1.,1.24);
pigment*=exp(-absorption)*(1.+(.068+.085*softMaturity)*grain+.062*warp*nearSkin-min(.30,.42*recess)-.07*pore+.04*pressure);
pigment*=1.+fingerDetail.y+fingerGloss.x*fingerGloss.y*vec3(.09,.07,.061);
diffuseColor.rgb=pigment;
`;
