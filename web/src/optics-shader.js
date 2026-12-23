// Single GLSL source for Three.js and Rust WebGL 2. Keep the template literal raw.
// A host defines CAPSULE_ARROW when its scene holds one of them: a software
// rasteriser pays for every branch, taken or not.
export const fragmentShader = String.raw`
precision highp float;
precision highp int;
uniform vec3 uEye, uFront, uRight, uUp;
uniform vec4 uView;
uniform vec2 uClip;
uniform int uCount, uLights, uGlass, uSamples;
uniform vec4 uCenter[24], uSize[24], uRotation[24];
uniform vec4 uBase[24], uEmission[24], uAbsorption[24], uProperties[24];
uniform vec4 uLight[8], uPower[8], uFalloff[8];
out vec4 outColor;
const float FAR = 1.e20;
// Match the CPU's small displacement at glass interfaces. Explicit chord
// selection below tolerates even the case where this rounds back to zero.
// Shadow and opaque reflection rays retain a larger float-safe separation.
const float SURFACE_EPS = 1.e-8;
const float EPS = 0.000002;
const vec3 SKY = vec3(0.005182,0.009134,0.020289);
const int SPHERE = 0, BOX = 1, PLANE = 2, CYLINDER = 3, CAPSULE = 4, ARROW = 5;
// Proportions of an arrow: head over shaft radius, and height of the base of
// the head in half lengths. A capsule gives the height of its caps in
// uProperties.w. Same constants as crates/optics/src/trace.rs.
const float HEAD = 2.6, NECK = 0.34;

float peak(vec3 v) { return max(max(v.x,v.y),v.z); }
vec3 rotateBy(vec4 q, vec3 v) {
  return v + 2.0 * cross(q.xyz,cross(q.xyz,v) + q.w*v);
}
vec3 localVector(int i, vec3 v) {
  vec4 q = uRotation[i];
  return rotateBy(vec4(-q.xyz,q.w),v) / uSize[i].xyz;
}
bool insideGlass(vec3 p) {
  if (uGlass < 0) return false;
  vec3 v = localVector(uGlass,p-uCenter[uGlass].xyz);
  int shape = int(uCenter[uGlass].w);
  if (shape == SPHERE) return dot(v,v) < 1.0;
  if (shape == BOX) return peak(abs(v)) < 1.0;
#ifdef CAPSULE_ARROW
  if (shape == CAPSULE) {
    float cap = uProperties[uGlass].w;
    v.y = max(0.0,(abs(v.y)-(1.0-cap))/cap);
    return dot(v,v) < 1.0;
  }
#endif
  return dot(v.xz,v.xz) < 1.0 && abs(v.y)<1.0;
}

// Intersection parameters stay in world metres. Local directions are
// intentionally unnormalised. This also handles ellipsoids and rotated boxes.
bool roots(vec3 o, vec3 d, out vec2 ts) {
  float a = dot(d,d);
  if (a == 0.0) return false;
  float mid = -dot(o,d)/a;
  vec3 v = o + mid*d;
  float chord = 1.0-dot(v,v);
  if (chord <= 0.0) return false;
  float dt = sqrt(chord/a);
  ts = vec2(mid-dt,mid+dt);
  return true;
}
#ifdef CAPSULE_ARROW
// Where a line enters and leaves a convex solid: outward normal in xyz, ray
// parameter in w.
struct Chord { vec4 enter, leave; };

bool tube(vec3 o, vec3 d, out Chord c) {
  o.y = d.y = 0.0;
  c = Chord(vec4(0.0,0.0,0.0,-FAR),vec4(0.0,0.0,0.0,FAR));
  if (dot(d,d) == 0.0) return dot(o,o) <= 1.0;
  vec2 ts;
  if (!roots(o,d,ts)) return false;
  c = Chord(vec4(o+ts.x*d,ts.x),vec4(o+ts.y*d,ts.y));
  return true;
}
// An end above or below the straight part is the one of the cap there.
bool capEnd(vec3 o, vec3 d, float cap, bool leave, inout vec4 end) {
  float y = o.y+end.w*d.y, core = 1.0-cap;
  if (abs(y) <= core) return true;
  o.y = (o.y-(y>0.0 ? core : -core))/cap;
  d.y /= cap;
  vec2 ts;
  if (!roots(o,d,ts)) return false;
  float t = leave ? ts.y : ts.x;
  vec3 p = o+t*d;
  end = vec4(p.x,p.y/cap,p.z,t);
  return true;
}
bool capsule(vec3 o, vec3 d, float cap, out Chord c) {
  return tube(o,d,c) && capEnd(o,d,cap,false,c.enter) && capEnd(o,d,cap,true,c.leave);
}
// Shorten a chord to what lies between two heights.
bool between(float base, float top, vec3 o, vec3 d, inout Chord c) {
  if (d.y == 0.0) return base <= o.y && o.y < top;
  vec4 a = vec4(0.0,-1.0,0.0,(base-o.y)/d.y), b = vec4(0.0,1.0,0.0,(top-o.y)/d.y);
  vec4 first = d.y>0.0 ? a : b, last = d.y>0.0 ? b : a;
  if (first.w >= c.enter.w) c.enter = first;
  if (last.w <= c.leave.w) c.leave = last;
  return c.enter.w < c.leave.w;
}
// Cone below its apex at y = 1, of radius 1 at NECK.
bool cone(vec3 o, vec3 d, out Chord c) {
  float slope = 1.0/(1.0-NECK);
  float shift = -dot(o,d)/dot(d,d);
  o += shift*d;
  float radius = slope*(1.0-o.y), change = -slope*d.y;
  float qa = dot(d.xz,d.xz)-change*change;
  float qb = dot(o.xz,d.xz)-radius*change;
  float qc = dot(o.xz,o.xz)-radius*radius;
  c = Chord(vec4(0.0,0.0,0.0,-FAR),vec4(0.0,0.0,0.0,FAR));
  float square = qb*qb-qa*qc;
  if ((square<0.0 && qa>0.0) || (qa==0.0 && qb==0.0)) return false;
  float q = -(qb+(qb<0.0 ? -1.0 : 1.0)*sqrt(max(0.0,square)));
  float v = q==0.0 ? 0.0 : qc/q, u = qa==0.0 ? v : q/qa;
  float first = min(u,v), last = max(u,v);
  vec3 p = o+first*d, r = o+last*d;
  vec4 near = vec4(p.x,slope*slope*(1.0-p.y),p.z,first+shift);
  vec4 far = vec4(r.x,slope*slope*(1.0-r.y),r.z,last+shift);
  if (qa>0.0) c = Chord(near,far);
  else if (d.y>0.0) c.leave = near;
  else c.enter = far;
  return true;
}
// An arrow is not convex: keep the closest end in range on either part.
// The disc between shaft and head is not a surface, and single-sided only
// the entries are seen.
void closest(vec4 end, float low, inout float t, inout vec3 n) {
  if (end.w>=low && end.w<t) {
    t = end.w;
    n = end.xyz;
  }
}
bool arrow(vec3 o, vec3 d, bool both, float low, float high, out float t, out vec3 n) {
  Chord shaft, head;
  vec3 wide = vec3(HEAD,1.0,HEAD);
  bool inShaft = tube(o*wide,d*wide,shaft) && between(-1.0,NECK,o,d,shaft);
  bool inHead = cone(o,d,head) && between(NECK,1.0,o,d,head);
  bool up = inShaft && inHead && shaft.leave.y>0.0 && head.enter.y<0.0;
  bool down = inShaft && inHead && shaft.enter.y>0.0 && head.leave.y<0.0;
  t = high;
  n = vec3(0.0);
  if (inShaft) {
    if (!down) closest(shaft.enter,low,t,n);
    if (both && !up) closest(shaft.leave,low,t,n);
  }
  if (inHead) {
    if (!up) closest(head.enter,low,t,n);
    if (both && !down) closest(head.leave,low,t,n);
  }
  return t<high;
}
#endif
bool intersectObject(int i, vec3 origin, vec3 dir, float low, float high, out float t, out vec3 outward) {
  vec3 o = localVector(i,origin-uCenter[i].xyz);
  vec3 d = localVector(i,dir);
  int shape = int(uCenter[i].w);
  vec3 n = vec3(0.0);
  if (shape == PLANE) {
    if (d.y == 0.0) return false;
    t = -o.y/d.y;
    if (t < low || t >= high || any(greaterThan(abs(o.xz+t*d.xz),vec2(1.0)))) return false;
    n.y = 1.0;
  } else if (shape == SPHERE) {
    vec2 ts;
    if (!roots(o,d,ts)) return false;
    t = ts.x >= low ? ts.x : ts.y;
    if (t < low || t >= high) return false;
    n = o+t*d;
  } else if (shape == BOX) {
    bvec3 parallel = equal(d,vec3(0.0));
    if (any(greaterThan(abs(mix(vec3(0.0),o,parallel)),vec3(1.0)))) return false;
    vec3 divisor = mix(d,vec3(1.0),parallel);
    vec3 a = (-1.0-o)/divisor, b = (1.0-o)/divisor;
    vec3 nearT = mix(min(a,b),vec3(-FAR),parallel);
    vec3 farT = mix(max(a,b),vec3(FAR),parallel);
    float enter = peak(nearT), leave = -peak(-farT);
    if (enter>leave || leave<low || enter>=high) return false;
    bool entering = enter>=low;
    t = entering ? enter : leave;
    if (t>=high) return false;
    vec3 axes = entering ? nearT : farT;
    int k = t==axes.x ? 0 : (t==axes.y ? 1 : 2);
    n[k] = (entering ? -1.0 : 1.0)*sign(d[k]);
#ifdef CAPSULE_ARROW
  } else if (shape == CAPSULE) {
    Chord c;
    if (!capsule(o,d,uProperties[i].w,c)) return false;
    vec4 end = c.enter.w >= low ? c.enter : c.leave;
    t = end.w;
    if (t < low || t >= high) return false;
    n = end.xyz;
  } else if (shape == ARROW) {
    if (!arrow(o,d,uSize[i].w>0.0,low,high,t,n)) return false;
#endif
  } else {
    t = high;
    if (d.y != 0.0) {
      for (int k=0;k<2;k++) {
        float s = k==0 ? -1.0 : 1.0;
        float candidate = (s-o.y)/d.y;
        vec2 v = o.xz+candidate*d.xz;
        if (candidate>=low && candidate<t && dot(v,v)<=1.0) {
          t = candidate;
          n = vec3(0.0,s,0.0);
        }
      }
    }
    vec2 ts;
    if (roots(vec3(o.x,0.0,o.z),vec3(d.x,0.0,d.z),ts)) {
      for (int k=0;k<2;k++) {
        vec3 p = o + ts[k]*d;
        if (ts[k]>=low && ts[k]<t && abs(p.y)<=1.0) {
          t = ts[k];
          n = vec3(p.x,0.0,p.z);
        }
      }
    }
    if (t>=high) return false;
  }
  outward = rotateBy(uRotation[i],normalize(n/uSize[i].xyz));
  return i == uGlass || uSize[i].w > 0.0 || dot(dir,outward) < 0.0;
}

vec3 visibility(vec3 origin, vec3 dir) {
  vec3 amount = vec3(1.0);
  for (int i=0;i<uCount;i++) {
    if (uProperties[i].y == 0.0) continue;
    float t;
    vec3 outward;
    if (!intersectObject(i,origin,dir,EPS,FAR,t,outward)) continue;
    if (i!=uGlass) return vec3(0.0);
    float len = t;
    if (dot(dir,outward)<0.0) {
      float back;
      if (!intersectObject(i,origin,-dir,-FAR,-t,back,outward)) continue;
      len = -back-t;
    }
    amount *= uBase[i].rgb*uProperties[i].x*exp(-len*uAbsorption[i].rgb);
  }
  return amount;
}

// A rough interface over a body that scatters what it lets through: the law
// of docs/render-contract.md, as in crates/optics/src/interface.rs.
const float PI = 3.141592653589793;
// Of light that falls along the view on facets that reflect it all: what one
// bounce does not send back out, and what Schlick's grazing term weighs. A row
// for each step of roughness; written by scripts/gen-energy-table.mjs.
const vec2 BOUNCED[256] = vec2[256](
vec2(.0035571,.8485633),vec2(.0002327,.6108203),vec2(.0000821,.4274871),vec2(.0000408,.2909905),vec2(.0000239,.1918068),vec2(.0000153,.1217187),vec2(.0000104,.0738009),vec2(.0000073,.0423226),vec2(.0000052,.0226372),vec2(.0000038,.0110695),vec2(.0000027,.0048021),vec2(.0000019,.0017610),vec2(.0000013,.0005014),vec2(.0000008,.0000933),vec2(.0000004,.0000073),vec2(.0000001,.0000000),
vec2(.0484509,.7879678),vec2(.0067859,.6007236),vec2(.0026008,.4240966),vec2(.0015463,.2896661),vec2(.0004616,.1915877),vec2(.0002915,.1217619),vec2(.0001968,.0739276),vec2(.0001379,.0424545),vec2(.0000987,.0227435),vec2(.0000712,.0111428),vec2(.0000512,.0048460),vec2(.0000363,.0017834),vec2(.0000247,.0005106),vec2(.0000157,.0000959),vec2(.0000085,.0000077),vec2(.0000026,.0000000),
vec2(.1208722,.6397099),vec2(.0431213,.5461890),vec2(.0176483,.4037078),vec2(.0093803,.2813569),vec2(.0059074,.1881122),vec2(.0040981,.1206915),vec2(.0028016,.0739793),vec2(.0022855,.0428359),vec2(.0018414,.0231851),vec2(.0012011,.0115504),vec2(.0004299,.0051651),vec2(.0002925,.0019583),vec2(.0001980,.0005894),vec2(.0001256,.0001227),vec2(.0000683,.0000131),vec2(.0000221,.0000003),
vec2(.1160782,.5201005),vec2(.0979112,.4484452),vec2(.0553435,.3547238),vec2(.0324985,.2585993),vec2(.0207874,.1781603),vec2(.0143125,.1169542),vec2(.0103891,.0730964),vec2(.0078930,.0432274),vec2(.0061918,.0239344),vec2(.0049396,.0122206),vec2(.0040393,.0056228),vec2(.0031504,.0022636),vec2(.0028135,.0007421),vec2(.0024712,.0001860),vec2(.0016257,.0000415),vec2(.0001641,.0000102),
vec2(.0961883,.4157699),vec2(.1242151,.3525861),vec2(.0984465,.2881986),vec2(.0701669,.2205131),vec2(.0498169,.1586346),vec2(.0362020,.1080757),vec2(.0271861,.0698387),vec2(.0211266,.0426661),vec2(.0167698,.0244844),vec2(.0136365,.0130351),vec2(.0113125,.0063271),vec2(.0095172,.0027348),vec2(.0083104,.0010103),vec2(.0073156,.0003080),vec2(.0064031,.0000800),vec2(.0068983,.0000121),
vec2(.0812951,.3263846),vec2(.1245800,.2738021),vec2(.1240548,.2247262),vec2(.1063254,.1767864),vec2(.0863314,.1321414),vec2(.0689343,.0937760),vec2(.0553576,.0631312),vec2(.0449465,.0402378),vec2(.0371639,.0241425),vec2(.0313132,.0135165),vec2(.0269109,.0069751),vec2(.0236830,.0032558),vec2(.0214885,.0013402),vec2(.0205801,.0004729),vec2(.0200556,.0001370),vec2(.0171420,.0000292),
vec2(.0719269,.2539843),vec2(.1163358,.2113026),vec2(.1326742,.1725450),vec2(.1301641,.1370659),vec2(.1189654,.1048793),vec2(.1050999,.0768860),vec2(.0914879,.0537920),vec2(.0796059,.0357758),vec2(.0697569,.0225056),vec2(.0620257,.0132946),vec2(.0564321,.0072925),vec2(.0524097,.0036645),vec2(.0469097,.0016507),vec2(.0419370,.0006461),vec2(.0381445,.0002085),vec2(.0361044,.0000473),
vec2(.0666958,.1974307),vec2(.1092991,.1625814),vec2(.1342295,.1318905),vec2(.1444698,.1048136),vec2(.1447596,.0810783),vec2(.1394703,.0606669),vec2(.1316860,.0436761),vec2(.1231888,.0301094),vec2(.1152420,.0197613),vec2(.1073346,.0122559),vec2(.0971650,.0071172),vec2(.0885034,.0038190),vec2(.0815383,.0018550),vec2(.0761630,.0007926),vec2(.0704927,.0002798),vec2(.0660268,.0000686),
vec2(.0645185,.1542510),vec2(.1067321,.1253843),vec2(.1372534,.1008354),vec2(.1570459,.0798686),vec2(.1682954,.0619798),vec2(.1734386,.0468816),vec2(.1742224,.0343878),vec2(.1713789,.0243271),vec2(.1629582,.0164991),vec2(.1541626,.0106544),vec2(.1460132,.0064896),vec2(.1387357,.0036801),vec2(.1307604,.0019083),vec2(.1237916,.0008760),vec2(.1170647,.0003348),vec2(.1111670,.0000888),
vec2(.0648523,.1216394),vec2(.1096822,.0973110),vec2(.1457246,.0774552),vec2(.1736898,.0609799),vec2(.1943679,.0472635),vec2(.2084612,.0359045),vec2(.2142864,.0266102),vec2(.2136427,.0191416),vec2(.2114303,.0132935),vec2(.2082422,.0088483),vec2(.2031603,.0055956),vec2(.1971597,.0033207),vec2(.1909480,.0018153),vec2(.1845510,.0008864),vec2(.1779957,.0003629),vec2(.1716648,.0001042),
vec2(.0673725,.0970618),vec2(.1179334,.0762064),vec2(.1607601,.0599318),vec2(.1962536,.0468124),vec2(.2242488,.0361273),vec2(.2415982,.0274405),vec2(.2513292,.0204290),vec2(.2586418,.0148415),vec2(.2633115,.0104656),vec2(.2643578,.0071158),vec2(.2642013,.0046266),vec2(.2621056,.0028430),vec2(.2590426,.0016211),vec2(.2551993,.0008325),vec2(.2507639,.0003620),vec2(.2459374,.0001122),
vec2(.0716961,.0785461),vec2(.1307465,.0603833),vec2(.1816272,.0468318),vec2(.2243280,.0362079),vec2(.2554790,.0277563),vec2(.2755243,.0210137),vec2(.2927876,.0156523),vec2(.3061495,.0114225),vec2(.3155921,.0081279),vec2(.3226259,.0056048),vec2(.3274630,.0037166),vec2(.3303565,.0023427),vec2(.3317798,.0013802),vec2(.3319699,.0007382),vec2(.3312021,.0003381),vec2(.3295907,.0001125),
vec2(.0775902,.0645075),vec2(.1473351,.0484315),vec2(.2074051,.0369786),vec2(.2560047,.0282538),vec2(.2876401,.0214704),vec2(.3147067,.0161629),vec2(.3371410,.0120091),vec2(.3551225,.0087715),vec2(.3698861,.0062694),vec2(.3820301,.0043601),vec2(.3918169,.0029293),vec2(.3997250,.0018805),vec2(.4059813,.0011352),vec2(.4108115,.0006271),vec2(.4144494,.0002998),vec2(.4170743,.0001062),
vec2(.0847870,.0537978),vec2(.1671330,.0393377),vec2(.2367563,.0295162),vec2(.2871302,.0222491),vec2(.3247080,.0167329),vec2(.3572684,.0125038),vec2(.3836048,.0092460),vec2(.4061510,.0067395),vec2(.4253935,.0048225),vec2(.4419172,.0033693),vec2(.4561823,.0022820),vec2(.4684205,.0014838),vec2(.4790334,.0009120),vec2(.4882116,.0005164),vec2(.4961477,.0002556),vec2(.5029732,.0000958),
vec2(.0930054,.0455952),vec2(.1894359,.0323727),vec2(.2681228,.0238228),vec2(.3206554,.0176849),vec2(.3649556,.0131462),vec2(.4009430,.0097335),vec2(.4317462,.0071515),vec2(.4581707,.0051926),vec2(.4811048,.0037108),vec2(.5012191,.0025962),vec2(.5189700,.0017670),vec2(.5347575,.0011584),vec2(.5488206,.0007214),vec2(.5614570,.0004164),vec2(.5728246,.0002120),vec2(.5830801,.0000833),
vec2(.1022593,.0391934),vec2(.2137074,.0269593),vec2(.2989636,.0194177),vec2(.3568948,.0141786),vec2(.4057493,.0104047),vec2(.4461391,.0076269),vec2(.4803504,.0055613),vec2(.5099184,.0040159),vec2(.5358096,.0028610),vec2(.5586514,.0020008),vec2(.5789659,.0013648),vec2(.5972099,.0008995),vec2(.6136757,.0005654),vec2(.6286310,.0003309),vec2(.6422622,.0001723),vec2(.6547378,.0000705));
vec2 albedo(float roughness, float cosine) {
  vec2 at = clamp(vec2(cosine,roughness)*16.0-0.5,0.0,15.0), low = min(floor(at),14.0);
  at -= low;
  int k = int(low.y)*16+int(low.x);
  return mix(mix(BOUNCED[k],BOUNCED[k+1],at.x),mix(BOUNCED[k+16],BOUNCED[k+17],at.x),at.y);
}
vec3 schlick(vec3 f0, float cosine) {
  float g = 1.0-clamp(cosine,0.0,1.0), g2 = g*g;
  return f0+(1.0-f0)*g2*g2*g;
}
// Seen from inside a clear body, its interface has no lamp to show. The bend is what the surface turns by within a pixel.
vec3 directLight(int i, vec3 point, vec3 n, vec3 eye, float bias, bool inside, float bend) {
  float metal = uBase[i].a, ior = uAbsorption[i].w, f = (ior-1.0)/(ior+1.0);
  vec3 body = uBase[i].rgb*(1.0-metal)*(1.0-uProperties[i].x)/PI, clear = vec3(f*f), tinted = mix(clear,uBase[i].rgb,metal);
  float seen = clamp(dot(n,eye),0.0,1.0), roughness = min(1.0,max(uEmission[i].a,0.045)+bend), alpha = roughness*roughness;
  float a2 = alpha*alpha;
  vec2 fit = albedo(roughness,seen);
  float kept = 1.0-fit.x;
  vec3 once = clear*(kept-fit.y)+fit.y, mean = clear+(1.0-clear)/21.0;
  vec3 around = body*(1.0-once-once*mean/(1.0-fit.x*mean)*fit.x);
  vec3 again = inside ? vec3(0.0) : 1.0+tinted*(fit.x/kept);
  vec3 sum = vec3(0.0);
  for (int k=0;k<uLights;k++) {
    vec3 power = uPower[k].rgb;
    if (uLight[k].a == 0.0) {
      sum += power*around;
      continue;
    }
    vec3 l = uLight[k].xyz;
    if (uLight[k].a == 2.0) {
      vec3 delta = l-point;
      float len = length(delta);
      float radius = uFalloff[k].x;
      if (len<EPS || (radius>0.0 && len>=radius)) continue;
      l = delta/len;
      float fade = radius>0.0 ? 1.0-pow(len/radius,4.0) : 1.0;
      power *= fade*fade/max(0.01,pow(len,uFalloff[k].y));
    }
    float cosine = dot(n,l);
    if (cosine<=0.0) continue;
    if (uPower[k].a>0.0 && uProperties[i].z>0.0) power *= visibility(point+n*bias,l);
    vec3 h = l+eye;
    h /= max(EPS,length(h));
    float nh = clamp(dot(n,h),0.0,1.0), vh = dot(eye,h), spread = nh*nh*(a2-1.0)+1.0;
    float open = 0.5/max(1.e-6,cosine*sqrt(a2+(1.0-a2)*seen*seen)+seen*sqrt(a2+(1.0-a2)*cosine*cosine));
    vec3 facets = schlick(tinted,vh)*again*(open*a2/(PI*spread*spread));
    sum += (facets+body*(1.0-schlick(clear,vh)))*cosine*power;
  }
  return sum;
}

float fresnel(vec3 dir, vec3 n, float fromIor, float toIor, out vec3 through) {
  through = dir;
  if (fromIor == toIor) return 0.0;
  float cosine = clamp(-dot(dir,n),0.0,1.0);
  float eta = fromIor/toIor;
  float squared = 1.0-eta*eta*(1.0-cosine*cosine);
  if (squared<=0.0) return 1.0;
  float ct = sqrt(squared);
  through = normalize(eta*dir+(eta*cosine-ct)*n);
  float rs = (fromIor*cosine-toIor*ct)/(fromIor*cosine+toIor*ct);
  float rp = (toIor*cosine-fromIor*ct)/(toIor*cosine+fromIor*ct);
  return 0.5*(rs*rs+rp*rp);
}

// What a curved surface turns by from this pixel to those that a graphics processor shades with it, two by two from the
// bottom left, on the plane of the face: the most of it, along the axes of the view. Three makes a surface rougher by that,
// so that a highlight narrower than a pixel does not come and go.
float turned(int i, vec3 point, vec3 outward, vec2 pixel) {
  int shape = int(uCenter[i].w);
  if (shape==PLANE || shape==BOX) return 0.0;
  vec3 facing = rotateBy(vec4(-uRotation[i].xyz,uRotation[i].w),outward);
  if ((shape==CYLINDER || shape==ARROW) && abs(facing.y)>0.999) return 0.0;
  vec2 side = 1.0-2.0*mod(floor(gl_FragCoord.xy),2.0);
  float most = 0.0;
  for (int k=0;k<2;k++) {
    vec2 p = pixel+(k==0 ? vec2(side.x,0.0) : vec2(0.0,side.y));
    bool parallel = uView.w>0.0;
    vec3 dir = parallel ? uFront : uFront*uView.z+p.x*uRight+p.y*uUp;
    vec3 from = parallel ? uEye+(p.x*uRight+p.y*uUp)*uView.w : uEye;
    vec3 v = localVector(i,from+dir*(dot(point-from,outward)/dot(dir,outward))-uCenter[i].xyz);
    if (shape==CYLINDER) v.y = 0.0;
#ifdef CAPSULE_ARROW
    if (shape==CAPSULE) {
      float cap = uProperties[i].w;
      v.y = abs(facing.y)<1.e-6 ? 0.0 : sign(v.y)*max(0.0,(abs(v.y)-(1.0-cap))/cap)/cap;
    }
    if (shape==ARROW) {
      float slope = 1.0/(1.0-NECK);
      v.y = abs(facing.y)<1.e-6 ? 0.0 : slope*slope*(1.0-v.y);
    }
#endif
    vec3 n = rotateBy(uRotation[i],normalize(v/uSize[i].xyz));
    n = (dot(n,outward)<0.0 ? -n : n)-outward;
    most = max(most,peak(abs(vec3(dot(n,uRight),dot(n,uUp),dot(n,uFront)))));
  }
  return most;
}

// Depth-first traversal. At most one deferred sibling per bounce, seven
// live paths including the primary, and at most 2^7-1 visits in all.
struct Path {
  vec3 origin;
  vec3 dir;
  vec3 energy;
  float weight;
  int level;
  // Only for rays launched from the glass surface: +1 inward, -1 outward.
  // Zero for all other origins, even an object or camera inside the glass.
  int glassSide;
};
vec3 radiance(vec2 pixel) {
  // uView.w > 0: orthographic, world units per pixel, parallel rays from the camera plane.
  bool parallel = uView.w>0.0;
  vec3 direction = parallel ? uFront : normalize(uFront*uView.z+pixel.x*uRight+pixel.y*uUp);
  vec3 origin = parallel ? uEye+(pixel.x*uRight+pixel.y*uUp)*uView.w : uEye;
  vec2 clipRange = uClip/dot(direction,uFront);
  Path paths[7];
  paths[0] = Path(origin,direction,vec3(1.0),1.0,0,0);
  int count = 1;
  vec3 accumulated = vec3(0.0);
  for (int visit=0;visit<127;visit++) {
    if (count==0) break;
    count--;
    Path ray = paths[count];
    float low = ray.level==0 ? clipRange.x : (ray.glassSide==0 ? EPS : SURFACE_EPS);
    float nearest = ray.level==0 ? clipRange.y : FAR;
    int i = -1;
    vec3 outward = vec3(0.0);
    for (int j=0;j<uCount;j++) {
      // A convex volume cannot intercept its own outgoing ray. Inward
      // rays meet the far end of the chord. Traversing the reversed line
      // selects that end without a float-sensitive test at the near end.
      // Other primitives still compete for the closest hit along the ray.
      if (j==uGlass && ray.glassSide<0) continue;
      bool reverse = j==uGlass && ray.glassSide>0;
      float t;
      vec3 candidate;
      if (intersectObject(j,ray.origin,reverse ? -ray.dir : ray.dir,
                          reverse ? -nearest : low,reverse ? -low : nearest,t,candidate)) {
        if (reverse) {
          t = -t;
          if (t>=nearest || dot(ray.dir,candidate)<=0.0) continue;
        }
        nearest = t;
        outward = candidate;
        i = j;
      }
    }
    if (i<0) {
      accumulated += ray.energy*SKY;
      continue;
    }
    vec3 point = ray.origin+nearest*ray.dir;
    float bias = EPS*max(1.0,peak(abs(point)));
    bool entering = dot(ray.dir,outward)<0.0;
    vec3 n = entering ? outward : -outward;
    float len = ray.level==0 ? nearest-clipRange.x : nearest;
    if (insideGlass(point-ray.dir*(0.5*len))) {
      ray.energy *= exp(-len*uAbsorption[uGlass].rgb);
    }
    float transmit = uProperties[i].x;
    vec3 local = uEmission[i].rgb;
    bool inside = transmit>0.0 && !entering;
    if (transmit<1.0 || !inside) local += directLight(i,point,n,-ray.dir,bias,inside,ray.level==0 ? turned(i,point,outward,pixel) : 0.0);
    accumulated += ray.energy*local;
    if (ray.level==6) continue;
    vec3 mirror = vec3(0.0);
    if (transmit>0.0) {
      float ior = uAbsorption[i].a;
      vec3 through;
      float r = fresnel(ray.dir,n,entering ? 1.0 : ior,entering ? ior : 1.0,through);
      mirror = vec3(r*transmit);
      float amount = (1.0-r)*transmit;
      if (ray.weight*amount>=1.e-5) {
        vec3 tint = entering ? uBase[i].rgb : vec3(1.0);
        paths[count] = Path(point-n*SURFACE_EPS,through,ray.energy*amount*tint,
                            ray.weight*amount,ray.level+1,entering ? 1 : -1);
        count++;
      }
    } else if (uBase[i].a>0.0) {
      float smoothness = 1.0-uEmission[i].a;
      mirror = uBase[i].rgb*uBase[i].a*smoothness*smoothness;
    }
    float weight = ray.weight*peak(mirror);
    if (weight>=1.e-5) {
      int side = i==uGlass ? (entering ? -1 : 1) : 0;
      vec3 origin = point+n*(i==uGlass ? SURFACE_EPS : bias);
      paths[count] = Path(origin,reflect(ray.dir,n),ray.energy*mirror,weight,ray.level+1,side);
      count++;
    }
  }
  return accumulated;
}
void main() {
  vec2 pixel = gl_FragCoord.xy-uView.xy;
  vec3 color = vec3(0.0);
  for (int i=0;i<uSamples;i++) {
    vec2 offset = uSamples==1 ? vec2(0.0) : vec2(i%2==0 ? -0.25 : 0.25, i<2 ? 0.25 : -0.25);
    color += radiance(pixel+offset);
  }
  color = clamp(color/float(uSamples),0.0,1.0);
  vec3 srgb = mix(1.055*pow(color,vec3(1.0/2.4))-0.055,12.92*color,lessThanEqual(color,vec3(0.0031308)));
  outColor = vec4(floor(255.0*srgb+0.5)/255.0,1.0);
}
`;
