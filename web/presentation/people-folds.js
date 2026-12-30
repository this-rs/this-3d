import {epidermisGLSL} from './people-epidermis.js';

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

// Only material-coordinate operations belong here. The macro vertex,
// depth and fragment stages must agree even at the cuts of the loop.
const commonNoise=/* glsl */`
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
`;
// Rest millimetres along each segment. The two main PIP furrows
// diverge over the centre and join at the margins. The DIP generally
// has one dominant furrow. Dorsal lines fan around the bony prominence.
// x is the broad geometric displacement, y the unresolved shoulders.
export const jointRelief=/* glsl */`
float fingerLine(float d,float w){
  float t=d/w;
  return .25*exp(-.19*t*t)-1.12*exp(-t*t);
}
vec2 jointReliefMM(vec4 chart,vec4 span,float x,float seed,float radius,float noise,float pixel){
  if(chart.y<.12||chart.x<1.53||chart.x>3.44)return vec2(0.);
  float ip=step(2.5,chart.x);
  float thumb=1.-step(0.,span.x);
  float base=1.-ip;
  float axis=chart.x-(2.+ip);
  float axial=axis*(axis<0.&&ip<.5?abs(span.x):span.y);
  float halfWidth=max(4.,mix(1.19,1.08,ip)*radius);
  float t=clamp(x/halfWidth,-1.,1.);
  float t2=t*t;
  float side=1.-smoothstep(.53,1.,abs(t));
  float support=smoothstep(.15,.83,chart.y)*side*(1.-smoothstep(.26,.43,abs(axis)));
  float palm=smoothstep(.12,.72,chart.z);
  float back=smoothstep(.16,.76,-chart.z);
  if(support*(palm+back)<.001)return vec2(0.);
  float a=sin(41.8*seed+1.93*ip),b=cos(17.2*seed+7.13*ip);
  float v=axial+halfWidth*(.051*a+.106*b*t+.051*t2+.045*a*t*t2);
  float flex=clamp(span.w,0.,1.);
  float w=.28+.034*b+pixel;
  float y=v+.29*noise;
  float fork=halfWidth*(.245+.056*a+.046*thumb)*(1.-.73*t2);
  float single=mix(1.,.26,ip);
  float gap=mix(.13*halfWidth,fork,base);
  float mainLine=y+base*(gap+.26);
  float branch=y-gap*(1.12+.18*b*t);
  float second=single*(.55+.45*smoothstep(-.78,.44,b*.49+t));
  float fine=fingerLine(mainLine,w)+second*.79*fingerLine(branch,.85*w);
  float centre=y+.19*b+.47*a*t;
  fine+=base*.41*fingerLine(centre,w*.65)*smoothstep(.03,.57,t2+.25*b+.27);
  float groove=fingerLine(mainLine,.86)+second*.82*fingerLine(branch,.79);
  // A short central arc with nested, tilted satellites on the back.
  // They open over a flexed joint while the palmar fold deepens.
  float bow=(.13+.14*base)*halfWidth;
  float arc=y+.83*bow*(t2-.35);
  float fan=bow*(1.+.21*a-.38*t2);
  float ridges=fingerLine(arc,w*.80)+.79*fingerLine(arc-fan,w*.86)
              +.69*fingerLine(arc+fan+.34*t,w*.83);
  ridges+=base*.53*(fingerLine(y+1.86*fan,w*.84)+fingerLine(y-1.68*fan,w));
  // Short secondary lines splay around a convex knuckle. Stagger
  // their crossings across the two sides rather than encircling it.
  float crossLine=y+.66*fan+halfWidth*(.38*t+.15*a-.11*t2);
  ridges+=base*.51*fingerLine(crossLine,.59*w)*smoothstep(-.38,.47,b*t+.11);
  ridges+=.42*fingerLine(arc+.51*fan-.41*t,.54*w)*smoothstep(-.24,.64,a-t);
  float closed=palm*(.72+.65*flex);
  float loose=back*(1.-.69*flex);
  return support*vec2(.132*closed*groove+.047*loose*fingerLine(arc,1.03),
                      .128*closed*fine+.143*loose*ridges);
}
`;


const printFunctions=/* glsl */`
#ifdef PEOPLE_BODY
// Distances in material millimetres. A common slowly changing spacing
// is followed by local variations from one crest to the next. Warp
// distance before adding a turn so the cut still spans exactly 2 pi.
vec2 printFlow(vec2 z,vec2 span,float pitch,float family,vec3 code,out float axial){
  float distanceMM,delta=0.,axisDistance=1.;
  // Axial projection of the carrier normal. A tangential pull towards
  // the nail bends opposite walls on opposite sides of a return.
  axial=1.;
  if(family<.1){
    // Arch. A high tent has a shorter radius at the apex.
    float w=.56+2.6*code.y;
    float rise=(.26+.54*code.x)*(length(vec2(z.x,w))-w);
    distanceMM=z.y+rise;
  }else if(family<.39){
    // Two counter-facing recurves share a swept axis. Measure the
    // distance to the finite spine, so the return bends around each
    // of two cores instead of producing rings around a single pole.
    vec2 axis=normalize(vec2(span.x*(.32+.54*code.z),span.y));
    float u=dot(z,axis),v=dot(z,vec2(-axis.y,axis.x));
    float halfSpan=clamp(.53*length(span),4.4*pitch,7.8*pitch);
    float hand=code.y<.5?-1.:1.;
    // The return path twists across the pad. Vary orientation with
    // distance without changing either radius or the winding count.
    float q2=dot(z,z)/(halfSpan*halfSpan);
    float turn=hand*(.30+.24*code.x)*(q2-.84)/(1.46+q2);
    vec2 arc=vec2(u-turn*v,v+turn*u)*inversesqrt(1.+turn*turn);
    u=arc.x;
    v=arc.y;
    float t=u+(.5-code.x)*.5*halfSpan;
    // Relax the S towards the periphery. Avoid repeating its waist
    // along the outer crest of every band.
    v+=hand*((.74+.37*code.z)*t*inversesqrt(1.7+t*t)-.084*u)
       *inversesqrt(1.+.22*v*v);
    float end=abs(u)-halfSpan;
    axisDistance=length(vec2(end,v));
    distanceMM=length(vec2(max(0.,end),v))*.967;
    vec2 gradient=vec2(sign(u)*max(0.,end),v);
    vec2 toward=vec2(axis.y-turn*axis.x,axis.x+turn*axis.y);
    axial=dot(gradient,normalize(toward))/max(.43*pitch,length(gradient));
    // arg((u+iv-h)(u+iv+h)) gives each end a full turn. Apply
    // it after the metric warp so the phase cut is invisible.
    vec2 turns=vec2(u*u-v*v-halfSpan*halfSpan,2.*u*v);
    delta=axisDistance>.00001?hand*atan(turns.y,turns.x):0.;
  }else{
    // Loop. Unroll towards the lower delta along the digit's own
    // oblique axis. Match phase and slope where both limbs join.
    vec2 axis=normalize(span*vec2(.55+.84*code.y,1.));
    vec2 local=vec2(dot(z,axis),dot(z,vec2(-axis.y,axis.x)));
    float tail=min(0.,local.x);
    float sweep=(.017+.025*code.z)*tail*tail;
    // A mobile shoulder near the head and a wider, flatter tail.
    sweep+=(code.x-.5)*.49*tail*inversesqrt(1.+.21*tail*tail);
    vec2 arc=vec2(max(0.,local.x),local.y+sweep);
    distanceMM=length(arc);
    axial=dot(arc,axis.yx)/max(.43*pitch,distanceMM);
    axisDistance=arc.y;
  }
  float k=distanceMM/pitch;
  float slow=livingNoise(vec2(.247*k+31.7*code.y,35.18*code.x));
  float fast=livingNoise(vec2(.926*k+16.8*code.z,21.13*code.y));
  float warp=(1.40*slow+.232*fast)*smoothstep(0.,2.8,abs(k));
  return vec2(6.2831853*(k+warp)+delta,axisDistance);
}

// Self-affine variation in compliance, from four ridge intervals down
// to one. Double frequency and rotate the material chart at each level.
// The amplitude ratio is 2^-0.8. Cap the nominal shear travel to about
// 1/25 of a pitch before compression, then filter the second harmonic.
float padTilt(vec2 p,float pixel,float shear,float pressure){
  if(abs(shear)<.0001||pixel>=.213)return 0.;
  vec2 q=.25*p;
  float gain=.54,variation=0.;
  for(int i=0;i<3;i++){
    variation+=gain*livingNoise(q);
    gain*=.57435;
    q=mat2(1.6,1.2,-1.2,1.6)*q;
  }
  return .25*shear*(1.+.54*variation)*(1.-.42*pressure)*(1.-smoothstep(.085,.213,pixel));
}

// A pair of opposite phase defects starts or forks a ridge and rejoins
// it further along the pad. Work with unit complex numbers so neither
// endpoint leaves an atan seam. Fade out before either chart boundary.
float ridgeWave(vec2 flow,vec2 q,float resolved,float tilt){
  vec2 wave=vec2(cos(flow.x),sin(flow.x));
  vec3 h=skinHash(floor(q));
  vec2 d=fract(q)-.5-.22*(h.xy-.5);
  float weight=(1.-smoothstep(.24,.38,length(d)))*
               smoothstep(.08,.51,abs(flow.y))*smoothstep(.11,.38,h.z)*resolved;
  float a=6.283185*h.x;
  vec2 split=vec2(cos(a),sin(a))*(.09+.13*h.y);
  vec2 pair=vec2(dot(d,d)-dot(split,split),2.*dot(d,vec2(-split.y,split.x)));
  pair*=inversesqrt(dot(pair,pair)+.000025);
  vec2 fork=vec2(dot(wave,pair),dot(wave,vec2(-pair.y,pair.x)));
  wave=mix(wave,fork,weight);
  // Anchor the floor of each valley and lean only the crown. The
  // bounded phase rotation preserves amplitude and the defect cut.
  float roll=tilt*(.5+.5*wave.x);
  return (wave.x+roll*wave.y)*inversesqrt(1.+roll*roll);
}

// A sweat duct punctures the crown. The across-ridge coordinate comes
// from the wave itself, so the ellipse turns with the local fingerprint.
// A smooth drift in millimetres breaks up the rows of the sampling
// lattice. Keep the 0.21 mm mean interval but vary opening, eccentricity
// and occlusion independently. Large openings have less centre jitter,
// so even their rolled rims close before crossing a cell boundary.
float sweatDuct(vec2 p,float wave,float footprint){
  if(footprint>=.069||wave<=.48)return 0.;
  vec2 drift=vec2(livingNoise(p*1.17),livingNoise(p.yx*1.31+19.7));
  vec2 uv=mat2(.8,.6,-.6,.8)*(p+.105*drift)/.21;
  vec3 h=skinHash(floor(uv)),form=skinHash(floor(uv)+vec2(67.,-91.));
  float radius=.215+.178*form.x;
  vec2 d=(fract(uv)-.5-(.98-2.*radius)*(h.xy-.5))/radius;
  float angle=6.283185*form.y;
  vec2 axis=vec2(cos(angle),sin(angle));
  float along=dot(d,axis),across=dot(d,vec2(-axis.y,axis.x));
  float eccentricity=1.+(.16+.48*form.z)*(.78+.22*along);
  float r2=along*along+across*across*eccentricity*eccentricity
          +2.*max(0.,1.-wave);
  float lip=r2-.53;
  float hole=exp(-3.35*r2)-(.12+.14*form.z)*exp(-23.*lip*lip);
  float open=smoothstep(.04,.44,h.z)*(.51+.49*h.z);
  return hole*(1.-smoothstep(.72,1.,r2))*open*(1.-smoothstep(.022,.069,footprint));
}

// Do not introduce a fourth flexion line when the last phalanx
// extends more than half a joint spacing beyond the DIP.
float knuckleDistance(float u){
  return u-clamp(floor(u+.5),1.,3.);
}

// Keep the papillary crown inside the fingertip. Its lateral projection
// contracts towards the pole of the pad. The middle and basal phalanges
// have their own surface mask, independent of the distal radius.
float volarMask(float support){return smoothstep(.575,.765,support);}
float ridgeSupport(vec2 p,float radius,float extent,float volar){
  float tip=smoothstep(-.16,.33,p.y/extent);
  float edge=smoothstep(.57,.87,abs(p.x)/radius);
  return volar*(1.-tip*edge)*(1.-smoothstep(.88,1.08,p.y/extent));
}

// Material coordinates on the hand. x = height in mm, y = pigment,
// z = change in roughness, w = unresolved micro-slope variance.
vec4 fingerprint(vec2 p,float footprint,float phase,float extent,vec4 metrics,
                 float palmar,float dorsal,float joint,float pressure,float compression,float shear){
  float radius=metrics.x,pitch=metrics.y;
  float fine=1.-smoothstep(.085,.245,footprint);
  float broad=1.-smoothstep(.22,.62,footprint);
  float bend=bell(joint/.22);
  float tight=clamp(.65+.9*compression+.47*softMaturity,.31,1.42);
  vec2 offset=vec2(91.7,51.3)*phase+skinOrigin*.17;
  float shift=livingNoise(.33*p+offset);
  float tint=livingNoise(.82*p+offset.yx+.67*shift);
  float small=livingNoise(2.94*p+offset+.52*tint)*fine;
  float support=ridgeSupport(p,radius,extent,palmar);
  // The cellular network runs underneath the creases on the whole
  // body. Only joint-specific transverse lines belong in this chart.
  float fold=0.;
  if(dorsal*bend*fine>.001){
    float sweep=p.y+.013*p.x*p.x+.17*shift+.059*tint;
    float arc=livingNoise(vec2(.39*p.x,2.38*sweep)+offset);
    float width=.095+.04*softMaturity+.26*min(footprint,.24);
    float stria=furrow(arc/width)*smoothstep(-.21,.28,tint);
    fold=dorsal*bend*tight*stria*(.57+.56*shift)*fine;
  }
  // Fine oblique fissures cross the ridges where the pad buckles.
  // Their incidence and depth vary with maturity and area change.
  float fissure=0.,crest=0.,sweat=0.,variance=0.;
  if(support>.001){
    float resolved=1.-smoothstep(.15,.43,footprint/pitch);
    variance=(1.-resolved)*support;
    if(resolved>.001){
      float tip=smoothstep(-.05,.41,p.y/extent);
      vec2 z=vec2(p.x*(phase<.5?-1.:1.),p.y);
      vec3 code=.5+.5*sin(vec3(31.3,25.9,43.2)*phase);
      z.x-=(code.x-.5)*.49*radius;
      z.y-=(.49+.12*code.z)*extent;
      // The more transverse flow between flexion folds has a different
      // obliquity on each phalanx. Let it meet the loop continuously.
      float oblique=(1.-tip)*(.42*(code.x-.5)+.19*shift);
      z.y+=(.014-.007*tip)*z.x*z.x+z.x*(.071*(code.y-.5)+oblique);
      // Warp the material chart, never the number of cycles: spacing
      // changes stay local and the print cannot slide as the hand bends.
      vec2 wander=vec2(shift,livingNoise(.34*p+offset.yx-.53));
      vec2 grain=vec2(livingNoise(.82*p+offset+.15*shift),tint);
      z+=.204*wander+.055*grain+vec2(.015,-.012)*small;
      // Compression of wavelengths close to the core calls for an
      // earlier cutoff. Broad lateral fields keep their resolution.
      float pixel=(footprint/pitch)*(1.+.67*bell(length(z)/(.33*radius)));
      resolved=1.-smoothstep(.15,.43,pixel);
      variance=(1.-resolved)*support;
      float family=fract(phase*17.73);
      float axial;
      vec2 flow=printFlow(z,metrics.zw,pitch,family,code,axial);
      if(family>=.1&&family<.39)resolved*=smoothstep(.05,.46,flow.y/pitch);
      // At the last flexion crease the ridges run across the finger.
      // Let the two fields meet in a staggered band, with short ridge
      // endings where their phases disagree. Continue this flow on
      // the middle and proximal segments, away from the core.
      float slope=.27*(code.x-.5);
      float basal=p.y/extent+.013*(shift+grain.x);
      float distalFlow=smoothstep(.015,.102,basal);
      float tilt=padTilt(p/pitch+offset,pixel,shear,pressure);
      float wave=ridgeWave(flow,p*.259+offset,resolved,tilt*axial);
      if(distalFlow<1.){
        float crossMM=p.y+z.x*(slope+.06*shift)+.016*z.x*z.x+.17*shift+.046*tint;
        float crossPhase=6.2831853*(crossMM/pitch+.29*livingNoise(.51*p+offset));
        float low=ridgeWave(vec2(crossPhase,1.),p*.284+offset.yx,resolved,tilt);
        wave=mix(low,wave,distalFlow);
      }
      sweat=sweatDuct(4.3*offset+p+.033*tint,wave,footprint)*resolved;
      float across=p.y+.021*p.x*p.x+(.33-.47*code.x)*p.x+.18*shift+.051*tint;
      vec2 lines=vec2(.31*p.x,1.14*across)+offset.yx;
      float track=livingNoise(lines);
      float stop=smoothstep(.02,.38,livingNoise(lines*.74+.48*tint));
      fissure=furrow(track/(.062+.28*footprint))*stop*(.48+.85*bend)*tight*fine;
      // The rounded crown broadens under pressure. Attenuate the
      // second harmonic first, before it reaches its Nyquist limit.
      float harmonic=1.-smoothstep(.085,.213,pixel);
      // Asymmetric shoulders and islands of flatter contact follow the
      // crest. Loading widens its top without translating the valleys.
      float plateau=clamp(.09+.26*pressure+.76*tint+.57*small+.25*shift,-.34,.49);
      crest=(wave+plateau*(1.-wave*wave)*harmonic)*resolved;
    }
  }
  float fineLine=fold+.79*palmar*fissure;
  // The flexion creases interrupt the ridges. Keep the highest relief
  // on the central pulp and shallower lines between successive joints.
  support*=mix(.37,1.,smoothstep(-.05,.35,p.y/extent))*(1.-.79*bend);
  float ridge=support*((1.+.52*small+.64*fissure+.27*shift)*crest-.83*sweat)*(1.-.56*pressure);
  float height=(.016+.011*softMaturity)*fineLine+(.031-.006*softMaturity)*ridge;
  float hue=.075*fineLine+.021*ridge-.038*sweat*support;
  // A discontinuous moisture film catches grazing light on the
  // exposed crown. The floor of a pore remains sheltered.
  float wet=smoothstep(-.28,.44,.74*small+.57*tint+.33*shift);
  float rough=-.055*fineLine-(.044+.104*wet)*ridge+.064*sweat*support;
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
varying vec4 printShift;
${printFunctions}
vec3 raisedPad(){
  float weight=digitPad.x;
  float palmar=volarMask(palmarChart.z)*(1.-palmarChart.w);
  float load=position.x>0.?skinEffort.x:skinEffort.y;
  float local=clamp(digitPad.y,0.,1.);
  float squeeze=palmar*(local+(1.-local)*.13*load);
  float height=0.;
  if(weight>0. && palmar>0.){
    vec4 cell=fingerprint(printFrame.xy,.059,printFrame.z,
      max(7.,printFrame.w),printMetrics,palmar,0.,knuckleDistance(digitFold.x),squeeze,.22*local,palmarChart.x);
    height=clamp(cell.x,-.044,.039)*weight;
  }
  return normalize(normal)*(.001*height);
}
#endif
`;

const reliefField=/* glsl */`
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

export const skinShape=pose+commonNoise+reliefField+/* glsl */`
attribute vec4 skinVessel;
uniform float lipLift;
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
    delta.y+=.001*lipLift*smoothstep(432.,489.,q.x)*smoothstep(466.,523.,q.y)*
                    (1.-smoothstep(558.,576.,q.y));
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

export const skinFunctions=pose+/* glsl */`
uniform float softAge,softMaturity,skinMapView;
uniform vec4 skinTraits,skinEffort;
uniform vec2 skinOrigin;
varying vec3 skinRest,skinMoved;
#ifdef PEOPLE_SKIN_JOIN
  varying vec3 peerChart;
  uniform sampler2D neighbourTint,neighbourSheet;
#endif
#ifdef PEOPLE_RAISED
  varying vec4 printShift;
#endif
#ifdef PEOPLE_ADAPTED
  varying vec3 skinBind;
#else
  #define skinBind skinRest
#endif
#ifdef PEOPLE_LIVE
  varying vec3 foldCoord;
#endif
varying vec4 blood;
#ifdef PEOPLE_BODY
  varying vec4 digitFold,hingeFrame;
  varying vec4 printFrame;
  varying vec4 printMetrics;
  varying vec4 palmOrTissue;
  uniform vec2 palmScale;
  #ifdef PEOPLE_DIGIT_FRAME
    uniform vec4 palmAxes[4],wristFrame[2];
    uniform vec2 atlasMM;
  #endif
#endif
${commonNoise}
${printFunctions}
#ifdef PEOPLE_BODY
${jointRelief}
${epidermisGLSL}
// The long folds follow the size of the hand. Fine fissures, duct
// diameters and the ridge pitch stay in physical millimetres. Positive
// x points towards the thumb on either hand, y runs from wrist to MCP.
vec4 palmDetail(vec2 p,float pixel,float scale,float side,float grip,float compression){
  vec2 seed=skinOrigin*.11+side*vec2(8.7,21.5);
  vec3 shape=skinHash(seed)-.5;
  vec2 b=p/scale-3.7*shape.xy;
  float thenar=spot2(b-vec2(16.,32.),vec2(17.,24.));
  float hypothenar=spot2(b-vec2(-24.,30.),vec2(14.,25.));
  float cushion=max(thenar,hypothenar);
  float bend=livingNoise(.084*p+seed);
  float textureWarp=livingNoise(.43*p+seed.yx+.42*bend);
  // Radial longitudinal crease around the thenar muscle. The two
  // transverse folds start from opposite margins at different heights.
  float u=b.y-30.;
  float radial=(b.x+1.7-(.026+.009*shape.x)*u*u+.13*u)*scale+2.4*bend;
  float head=(b.y-49.-(.43+.15*shape.y)*b.x-.003*b.x*b.x)*scale+2.1*bend;
  float tail=(b.y-65.-(.32+.19*shape.z)*b.x+.003*b.x*b.x)*scale-1.6*bend;
  vec3 d=vec3(radial,head,tail)+.24*textureWarp;
  vec3 spans=vec3(bell((b.y-36.)/23.),bell((b.x-4.)/21.),bell((b.x+19.)/23.));
  float tension=clamp(.65+.32*softMaturity+1.1*compression+.27*grip,.28,1.45);
  vec3 cut=d/(vec3(.44,.35,.30)+.49*pixel);
  float crease=dot(spans,vec3(furrow(cut.x),furrow(cut.y),furrow(cut.z)))*tension;
  vec3 tributary=(d-vec3(1.41,-1.16,1.3)-.47*textureWarp)/(vec3(.23,.18,.21)+pixel);
  float minor=dot(spans,vec3(furrow(tributary.x),furrow(tributary.y),furrow(tributary.z)));
  crease+=.32*minor*tension*smoothstep(-.26,.34,bend+textureWarp*.44);
  float fine=1.-smoothstep(.064,.21,pixel);
  float ridge=0.,duct=0.,lines=0.;
  float pitch=.479+.047*shape.x+.087*(scale-1.);
  float resolved=1.-smoothstep(.14,.43,pixel/pitch);
  if(resolved>.001){
    // The two eminences have different flows. Interrupt the phase
    // at the radial crease rather than stretching one wave across it.
    vec2 arc=radial>0.?vec2(p.x-38.*scale,.82*(p.y-30.*scale)):
                       vec2(.93*(p.x+50.*scale),p.y-8.*scale);
    // Separate the lines around the major creases. The same bend
    // that perturbs the main fold also deflects its tributaries.
    // The projected parabola extends past the finger webs. Some GLSL
    // drivers implement tanh via exponentials and overflow there.
    // Beyond ±9 the remaining change is below one float ULP at 1.
    float split=tanh(clamp(radial*.76,-9.,9.));
    float drift=livingNoise(.16*p+seed.yx+.38*textureWarp);
    float track=length(arc)+.96*bend+.16*textureWarp+.26*drift+.31*split;
    float wave=ridgeWave(vec2(6.283185*track/pitch,1.),.29*p+seed,resolved,0.);
    float contact=grip*(.32+.54*cushion)*smoothstep(-.08,.32,compression);
    float intact=smoothstep(.28,1.74,abs(radial))*(1.-.81*min(1.,abs(crease)));
    duct=sweatDuct(p+seed,wave,pixel)*resolved*intact;
    float clear=clamp(.65+.43*drift+.24*textureWarp,.29,.98);
    ridge=(wave*resolved*intact-.63*duct)*(.57+.43*cushion)*(1.-.56*contact)*clear;
    vec2 mesh=vec2(.72*p.x+.58*p.y,.72*p.y-.58*p.x);
    float fineCut=livingNoise(mesh*vec2(.44,1.92)+seed+.51*textureWarp);
    lines=furrow(fineCut/(.073+.25*pixel))*smoothstep(-.09,.39,bend)*fine*tension;
  }
  return vec4(.074*crease+.014*ridge+.021*lines,
              .063*crease+.025*ridge+.044*lines-.028*duct,
              .039*textureWarp-.037*ridge-.049*lines+.029*duct,
              (1.-resolved)*(.39+.28*cushion));
}
#endif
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

${reliefField}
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
vec3 sheet=texture2D(aoMap,vAoMapUv).rgb;
#ifdef PEOPLE_SKIN_JOIN
  // Only vertices along the weld carry a nonzero weight. Divide out
  // that weight to reconstruct the corresponding point on the edge.
  // Explicit gradients let interior pixels skip both neighbour reads.
  vec2 peerUV=peerChart.xy/max(.01,peerChart.z);
  vec2 stepX=dFdx(peerUV),stepY=dFdy(peerUV);
  float joint=smoothstep(.04,1.,peerChart.z);
  if(joint>0.){
    vec3 other=diffuse*textureGrad(neighbourTint,peerUV,stepX,stepY).rgb;
    vec3 packedPeer=textureGrad(neighbourSheet,peerUV,stepX,stepY).rgb;
    // At heavily occluded roots the clear margin of an island must
    // not brighten the opposing side of the scalp. At exposed skin
    // keep the arithmetic mean in linear light.
    float sheltered=1.-smoothstep(.035,.31,min(sheet.r,packedPeer.r));
    vec3 sharedPigment=mix(.5*(pigment+other),min(pigment,other),sheltered);
    vec3 sharedSheet=.5*(sheet+packedPeer);
    sharedSheet.r=mix(sharedSheet.r,min(sheet.r,packedPeer.r),sheltered);
    pigment=mix(pigment,sharedPigment,joint);
    sheet=mix(sheet,sharedSheet,joint);
    #ifdef USE_ROUGHNESSMAP
      roughnessFactor=roughness*sheet.g;
    #endif
    // Chart-space normal vectors use different tangent bases. Meet on
    // the common transported normal before adding physical relief.
    normal=normalize(mix(normal,nonPerturbedNormal,joint));
  }
#endif
openness=sheet.r;
#ifdef PEOPLE_ARM_AO
  openness=mix(openness,1.,.95*armFree);
#endif
vec3 tangentPlane=-vViewPosition*1000.;
#ifdef PEOPLE_RAISED
  // Subtract the interpolated displacement before measuring material
  // strain. The analytic slope below then shades the full ridge once.
  tangentPlane-=printShift.xyz;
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
  vec4 palmarChart=palmOrTissue;
  palmarChart.w=max(0.,palmarChart.w);
  float supportPalm=volarMask(palmarChart.z);
  float handPalm=supportPalm*palmarChart.w;
  // Glabrous skin is broader than an actual print. Keep its transition
  // soft even where no ridges should be visible. Never base pigmentation
  // or average gloss on pixel coverage of the miniature chart.
  float handArea=mix(distal,1.,palmarChart.w);
  pad=handArea*smoothstep(.03,.81,palmarChart.z);
  float fingerArea=distal*(1.-palmarChart.w);
  #ifdef PEOPLE_DIGIT_FRAME
    // Across the wrist the palm chart fades before the base texture.
    // Extend its colour into the cuff in the same skeletal frame.
    int palmSide=leftHand>.5?0:1;
    vec4 wristPoint=wristFrame[palmSide];
    vec3 handLocal=(skinBind-wristPoint.xyz)*wristPoint.w;
    vec3 forward=palmAxes[2*palmSide+1].xyz*.001;
    vec3 across=palmAxes[2*palmSide].xyz*.001;
    float along=dot(handLocal,forward);
    float cuff=step(.0001,wristPoint.w)*(1.-smoothstep(.88,1.26,length(handLocal)))
      *smoothstep(-.44,.14,along);
    float reach=max(handArea,cuff);
    // Retain the sleeve shadow at the wrist but let it fall off over
    // the heel of the hand, independently of the palm UV border.
    openness=mix(openness,.82+.15*openness,.90*cuff);
    if(reach>0.){
      vec3 state=tissueCloud((skinBind+vec3(skinOrigin,0.))*.115,617u);
      float depth=dot(handLocal,cross(forward,across))*(leftHand>.5?1.:-1.);
      float wrist=smoothstep(-.12,.14,depth);
      float facing=mix(digitFold.z,palmarChart.z,palmarChart.w);
      float region=smoothstep(-.45,.64,facing+.052*state.z);
      float volarSide=mix(wrist,region,smoothstep(.02,.58,handArea));
      float exposure=mix(.56,1.,smoothstep(.20,.57,skinTraits.x));
      vec3 adjusted=palmarPigment(pigment,skinTraits.x,skinTraits.y,volarSide,state);
      pigment=mix(pigment,adjusted,exposure*reach);
      // The connective tissue stretches over the dorsal joint. Model
      // blanching over its apex and a more perfused rim on both sides.
      // Keep these changes on the bind surface, even on a UV border.
      float fromHinge=abs(knuckleDistance(digitFold.x));
      float knuckle=bell(fromHinge/.24);
      float rim=bell((fromHinge-.24)/.16);
      float draw=hingeFrame.w*distal*(1.-volar);
      float influx=(.54*rim-.83*knuckle)*draw;
      vec3 plexus=tissueCloud((skinBind+vec3(skinOrigin,0.))*.39,911u);
      float mottling=.44*state.y+.22*plexus.z;
      float beds=(.13+.16*region)*state.x+.09*plexus.y;
      // Apply spectral changes relative to the diffuse atlas, so
      // veins and regional melanin survive changes of illumination.
      pigment*=exp(reach*visibility*(beds*vec3(.09,.26,.38)
                            -mottling*vec3(.035,.19,.16)));
      perfusion+=influx+.12*draw*plexus.y;
    }
  #endif
  pressure=max(distal*mix(.19,1.,volar),.69*handPalm)*grip*smoothstep(-.04,.34,compressed);
  float padShear=0.;
  #ifdef PEOPLE_RAISED
    // Same cage closure and charge as the colour and both shadow
    // vertex passes. Outside the patch keep the area-based estimate.
    pressure=mix(pressure,supportPalm*(printShift.w+(1.-printShift.w)*.13*grip),
                 smoothstep(.08,.51,pad));
    padShear=palmarChart.x;
  #elif defined(PEOPLE_DIGIT_FRAME)
    // At hand distance the same tissue load survives in the resolved
    // slope and perfusion even when the mesh cannot carry a crest.
    // UVs in millimetres and unit loads are incompatible on a mixed
    // edge. Only decode the latter on a pure tissue triangle.
    float terminal=smoothstep(2.84,3.16,digitFold.x)*step(.99999,-palmOrTissue.w);
    pressure=max(pressure,supportPalm*terminal*clamp(palmarChart.y,0.,1.));
    padShear=terminal*clamp(palmarChart.x,-1.,1.);
  #endif
  // The atlas encodes contact between fingers in the export pose.
  // In particular a tucked fingertip can have near-zero visibility on
  // an otherwise exposed pad. Rebuild broad palmar occlusion from the
  // live fold and contact fields. Keep the webbing and dorsal cavities.
  float pulpSide=mix(volar,smoothstep(-.35,.58,palmarChart.z),palmarChart.w);
  float exposedPad=fingerArea*smoothstep(.35,1.42,digitFold.x);
  float exposedHand=max(exposedPad,palmarChart.w);
  float palmarAO=exposedHand*pulpSide;
  float clearance=.87+.10*exposedPad-.29*pressure-.08*grip*palmarChart.w;
  openness=mix(openness,clearance+.045*(openness-.80),palmarAO);
  perfusion+=distal*grip*(.22-.15*volar)-.50*pressure;
  perfusion+=.12*pad+.068*fingerArea*(1.-volar)*bell((digitFold.x-3.)/.38);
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
  float palmPixel=max(mm,max(length(dFdx(palmarChart.xy)),length(dFdy(palmarChart.xy))));
  float chartMix=1.-smoothstep(.004,.045,fwidth(printFrame.z));
  float finger=fingerArea*chartMix*smoothstep(.52,.97,digitFold.x);
  // AO baked into a narrow nail pocket belongs to the old nail plate.
  // Expose the new dorsal skin while retaining contact in flexion.
  float nailWall=distal*(1.-volar)*smoothstep(2.62,3.04,digitFold.x);
  openness=mix(openness,.89+.11*openness,nailWall*(1.-.65*pressure));
  float visible=finger*(1.-smoothstep(.27,.64,printPixel));
  if(visible>.001){
    vec4 skinCell=fingerprint(printFrame.xy,printPixel,printFrame.z,
      max(7.,printFrame.w),printMetrics,supportPalm,smoothstep(.16,.76,-digitFold.z),
      knuckleDistance(digitFold.x),pressure,compressed,padShear);
    fingerDetail=skinCell*visible;
  }
  float palmVisible=handPalm*(1.-smoothstep(.38,1.04,palmPixel));
  if(palmVisible>.001){
    float scale=clamp(mix(palmScale.y,palmScale.x,leftHand),.67,1.45);
    fingerDetail+=palmVisible*palmDetail(palmarChart.xy,palmPixel,scale,leftHand,grip,compressed);
  }
  fingerGloss=vec2(handArea,pad);
  #ifdef PEOPLE_HAND_LIGHT
    handBlock=handCover(tangentPlane,nonPerturbedNormal,handArea*nearSkin);
  #endif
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
// The dominant alignment of the smaller lines extends across the
// knuckles and the wrist. The anisotropy follows the radial axis in
// the bind pose, never the projected silhouette of a triangle.
vec4 surfaceNet=vec4(0.);
film=0.;
#ifdef PEOPLE_BODY
  float footprintMM=max(mm,max(length(rx),length(ry)));
  if(footprintMM<.48){
    vec3 grainPoint=skinBind;
    float band=1.;
    #ifdef PEOPLE_DIGIT_FRAME
      int side=leftHand>.5?0:1;
      vec4 wrist=wristFrame[side];
      vec3 rel=skinBind-wrist.xyz;
      vec3 radial=palmAxes[side*2].xyz*.001;
      vec3 axis=palmAxes[side*2+1].xyz*.001;
      float u=dot(rel,radial);
      float v=dot(rel,axis);
      float reach=length(rel-.5*axis*v)*wrist.w;
      float hand=step(.0001,wrist.w)*(1.-smoothstep(1.05,2.18,reach));
      // Elongate across the hand. Saturate the offset on the edge
      // before releasing it over the forearm, so the warp stays smooth.
      grainPoint-=hand*radial*(.37*u*inversesqrt(1.+.00058*u*u));
      float pitch=mix(atlasMM.x,atlasMM.y,hand)/float(textureSize(normalMap,0).x);
      if(pitch>0.)band=.43+.57*smoothstep(.094,.47,pitch);
    #endif
    surfaceNet=skinNetwork(grainPoint,footprintMM,pad,pressure,compressed,softMaturity,skinOrigin);
    surfaceNet.xyz*=band;
    film=surfaceNet.w;
    // The thin film is discontinuous in the dry flexion grooves.
    film*=1.-.33*handArea+.17*pressure;
    surfaceNet.x*=1.+.29*handArea;
    surfaceNet.y*=1.+.22*handArea;
  }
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
  oil+=.71*spot2(q-vec2(512.,346.),vec2(65.,114.))
      +.41*spot2(q-vec2(512.,147.),vec2(115.,87.));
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
  #ifdef PEOPLE_BODY
    // A continuous bind-volume drives pigment and gentle deviations
    // of the larger crease paths even where the UV chart is edge-on.
    vec3 phase=vec3(skinOrigin,.57*skinOrigin.x-.82*skinOrigin.y);
    vec3 tissue=tissueCloud((skinBind+phase)*.16,813u);
    float varied=.5*tissue.x;
    warp=.5*tissue.y;
    grain=.18*tissue.z*fineSkin;
    fleck=spots*nearSkin*smoothstep(.63,.91,tissue.z)*(.39+.38*ageSkin);
  #else
  float varied=livingNoise(coord*.16);
  warp=livingNoise(coord*.33+.5*varied);
  grain=livingNoise(coord*.84+warp*.44)*fineSkin;
  if(crossFade>0.){
    warp=mix(warp,livingNoise(alternate*.33+.5*varied),crossFade);
    grain=mix(grain,livingNoise(alternate*.84+warp*.44)*fineSkin,crossFade);
  }
  #endif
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
               +.85*spot2(loc.xy-vec2(167.,1071.),vec2(41.,22.));
    relief=.135*crease*pleat((loc.y+.16*loc.x+warp*1.6)/8.1,.12)*
      (.28+ageSkin+1.5*max(0.,compressed));
    #endif
    #ifdef PEOPLE_BODY
      float support=(1.-palmarChart.w)*fineSkin;
      if(support*digitFold.y>.001){
        // Resolve the complete material slope once, including the
        // broad depression displaced in all three vertex passes.
        vec2 lines=jointReliefMM(digitFold,hingeFrame,hingeFrame.z,printFrame.z,
          printMetrics.x,.86*varied+.51*warp,.34*min(.51,mm));
        float depth=clamp(.83+.31*softMaturity+1.01*compressed,.34,1.43);
        relief+=support*(lines.x+depth*lines.y);
        float back=smoothstep(.07,.67,-digitFold.z);
        oil+=.09*support*digitFold.y*back;
        // Reduce the underlying rest-pose striations in the joint band.
        float band=1.-smoothstep(.19,.38,abs(knuckleDistance(digitFold.x)));
        float weight=support*digitFold.y*band*smoothstep(1.48,1.80,digitFold.x);
        normal=normalize(mix(normal,nonPerturbedNormal,.62*weight));
      }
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
  #ifndef PEOPLE_BODY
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
    pore*=(1.-pad)*(1.-crossFade);
  }
  #endif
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
float micro=foldDepth+(.019+.016*softMaturity)*grain-(.030+.014*softMaturity)*pore
  +surfaceNet.x+fingerDetail.x+vascularRise;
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
  +.09*pore+.08*recess-.044*skinState.y-.047*pressure,.27,.87);
#ifdef PEOPLE_FACE
  // Oil follows the T-zone and the high plane of the cheek. Break up
  // the lobe at follicle mouths and attenuate it in recessed skin.
  float cheekbone=spot2(q-vec2(338.,371.),vec2(75.,46.));
  film=saturate(.07+.67*oil+.34*cheekbone+.14*warp+.22*grain-.47*pore
    -.34*recess-.12*ageSkin+.08*skinState.y);
  roughnessFactor=clamp(mix(roughnessFactor,.54-.20*film,.55)+.05*grain,.32,.78);
#endif
roughnessFactor=mix(roughnessFactor,.265,.77*lipFilm);
roughnessFactor=clamp(mix(roughnessFactor,.48+.065*fingerGloss.y+.055*softMaturity,
  .45*fingerGloss.x)+surfaceNet.z+fingerDetail.z+.024*fingerDetail.w,.27,.87);
// More blood reduces green and blue reflectance. Deeper vessels read
// cooler because the longer red path is preferentially absorbed.
vec3 absorption=vein*vec3(.38,.132,.066)+perfusion*vec3(.012,.205,.157)
    +fleck*(.31+.46*ageSkin)*vec3(.7,1.,1.24);
pigment*=exp(-absorption)*(1.+(.068+.085*softMaturity)*grain+.062*warp*nearSkin-min(.30,.42*recess)-.07*pore+.04*pressure);
pigment*=1.+surfaceNet.y+fingerDetail.y+fingerGloss.y*vec3(.071,.061,.052);
diffuseColor.rgb=pigment;
`;
