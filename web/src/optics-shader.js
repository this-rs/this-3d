// Single GLSL source for Three.js and Rust WebGL 2. Keep the template literal raw.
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
const int SPHERE = 0, BOX = 1, PLANE = 2, CYLINDER = 3;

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

vec3 directLight(int i, vec3 point, vec3 n, vec3 eye, float bias) {
  float metal = uBase[i].a;
  vec3 base = uBase[i].rgb*(1.0-metal);
  float smoothness = 1.0-uEmission[i].a;
  float gloss = smoothness*smoothness;
  float ior = uAbsorption[i].w;
  float f = (ior-1.0)/(ior+1.0);
  vec3 f0 = mix(vec3(f*f),uBase[i].rgb,metal);
  vec3 sum = vec3(0.0);
  for (int k=0;k<uLights;k++) {
    vec3 power = uPower[k].rgb;
    if (uLight[k].a == 0.0) {
      sum += power*base;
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
    float spec = pow(max(0.0,dot(n,h)/max(EPS,length(h))),4.0+124.0*gloss)*gloss;
    sum += (base+f0*spec*8.0)*cosine*power;
  }
  return sum/3.141592653589793;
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
    if (transmit<1.0) local += directLight(i,point,n,-ray.dir,bias)*(1.0-transmit);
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
