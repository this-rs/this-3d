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
// of docs/render-contract.md, as in crates/optics/src/interface.rs, whose
// tests hold the two fits against the integrals they stand for.
const float PI = 3.141592653589793;
// Of light that falls along the view on facets that reflect it all: what one
// bounce does not send back out, and what Schlick's grazing term weighs.
vec2 albedo(float roughness, float cosine) {
  float r = clamp(roughness,0.045,0.96875), c = clamp(cosine,0.03125,1.0);
  float a = r*r, t = c/(c+a), g = 1.0-c;
  vec4 as = vec4(1.0,a,a*a,a*a*a), rs = vec4(1.0,r,r*r,r*r*r), ts = vec4(1.0,t,t*t,t*t*t);
  float lost = dot(as*mat4(
     0.141, -0.522,   0.574,  -0.153,
    -1.115,  3.264,   3.426,  -3.044,
     4.956, -8.05,  -17.423,  15.235,
    -7.35,   7.491,  41.38,  -32.954),ts)
    + dot(as,vec4(3.371,-1.938,-30.488,23.325))*ts.w*t;
  float grazing = dot(rs*mat4(
     1.362,  -4.646,   5.617, -2.303,
    -1.817,  10.848, -14.757,  5.81,
     2.692, -12.748,   2.923,  4.956,
    -1.253,   6.866,   6.942, -2.208),ts);
  float g2 = g*g;
  return vec2(clamp(lost,0.0,0.9),max(grazing*g2*g2*g,0.0));
}
vec3 schlick(vec3 f0, float cosine) {
  float g = 1.0-clamp(cosine,0.0,1.0), g2 = g*g;
  return f0+(1.0-f0)*g2*g2*g;
}
// Seen from inside a clear body, its interface has no lamp to show.
vec3 directLight(int i, vec3 point, vec3 n, vec3 eye, float bias, bool inside) {
  float metal = uBase[i].a, ior = uAbsorption[i].w, f = (ior-1.0)/(ior+1.0);
  vec3 body = uBase[i].rgb*(1.0-metal)*(1.0-uProperties[i].x)/PI, clear = vec3(f*f), tinted = mix(clear,uBase[i].rgb,metal);
  float seen = clamp(dot(n,eye),0.0,1.0), alpha = max(uEmission[i].a,0.045);
  alpha *= alpha;
  float a2 = alpha*alpha;
  vec2 fit = albedo(uEmission[i].a,seen);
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
    if (transmit<1.0 || !inside) local += directLight(i,point,n,-ray.dir,bias,inside);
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
