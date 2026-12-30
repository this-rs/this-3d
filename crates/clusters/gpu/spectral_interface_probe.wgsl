// Opt-in spectral local-interface compute witness. No geometry admission,
// tracing, RGB substitution, phase interference, finite-film or scattering law.
// One record per band, per claimed intersection. n/k, metric chord and CIE
// quadrature are supplied by the measured/hypothesis registry, not guessed here.
// Limited numerical domain for this f32 pilot; unsupported input is refused.
struct Sample {
  indices: vec4<f32>, // from n, to n, to k, attenuation m^-1
  optical: vec4<f32>, // chord m, law (0 absorption, 1 conductor, 2 extinction, 3 rough conductor), alpha, weighted radiance
  cie: vec4<f32>, // observer xyz, wavelength nm
  incident: vec4<f32>,
  normal: vec4<f32>,
  light: vec4<f32>,
}
struct Result {
  power: vec4<f32>, // reflected, direct, absorbed, removed_unknown, normalized incident power
  reflected: vec4<f32>, // direction xyz, status (0 refusal, 1 dielectric, 2 TIR, 3 conductor, 4 rough conductor)
  transmitted: vec4<f32>, // xyz, 1 if present
  optical: vec4<f32>, // rs, rp, BRDF (rough direct only), transmitted interface power
  xyz: vec4<f32>, // reflected power or rough direct BRDF*nl times source/observer
  xyz_direct: vec4<f32>, // ballistic direct power times source/observer
}
struct Group {
  first: u32,
  count: u32,
  reserved: vec2<u32>,
}
struct Integrated {
  xyz: vec4<f32>,
  direct: vec4<f32>,
}
@group(0) @binding(0) var<storage, read> incoming: array<Sample>;
@group(0) @binding(1) var<storage, read_write> outgoing: array<Result>;
@group(0) @binding(2) var<storage, read> cases: array<Group>;
@group(0) @binding(3) var<storage, read_write> integrated: array<Integrated>;

fn cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x);
}
fn qpower(a: vec2<f32>, b: vec2<f32>) -> f32 {
  return dot(a,a)/dot(b,b);
}
fn passive_sqrt(z: vec2<f32>) -> vec2<f32> {
  let m = length(z);
  if z.x >= 0.0 {
    let re = sqrt(0.5*(m+z.x));
    return vec2<f32>(re, select(z.y/(2.0*re),0.0,re==0.0));
  }
  let im = sqrt(0.5*(m-z.x));
  return vec2<f32>(z.y/(2.0*im),im);
}
// Same complex Fresnel square-root convention as CPU spectral::conductor_power.
fn conductor(n_from: f32, n_to: f32, k: f32, ci: f32) -> vec2<f32> {
  let relative = vec2<f32>(n_to,k)/n_from;
  let n2 = cmul(relative,relative);
  let q = passive_sqrt(n2-vec2<f32>(1.0-ci*ci,0.0));
  let c = vec2<f32>(ci,0.0);
  let p = n2*ci;
  return vec2<f32>(qpower(c-q,c+q),qpower(p-q,p+q));
}
fn smith_outgoing(cosine: f32, alpha: f32) -> f32 {
  if cosine <= 0.0 {return 0.0;}
  return 2.0*cosine/(cosine+sqrt(alpha*alpha+(1.0-alpha*alpha)*cosine*cosine));
}
fn unit(v: vec3<f32>) -> bool {return abs(dot(v,v)-1.0)<=2e-5;}
fn valid(s: Sample) -> bool {
  let law=s.optical.y;
  let dielectric=law==0.0||law==2.0;
  let metallic=law==1.0||law==3.0;
  return (dielectric||metallic) &&
    all(s.indices.xy>=vec2<f32>(0.1)) && all(s.indices.xy<=vec2<f32>(10.0)) &&
    s.indices.z>=0.0 && s.indices.z<=20.0 &&
    ((dielectric && s.indices.z==0.0) || (metallic && s.indices.z>=1e-4)) &&
    s.indices.w>=0.0 && s.indices.w<=1e6 &&
    s.optical.x>=0.0 && s.optical.x<=1e4 &&
    s.optical.z>=0.0 && s.optical.z<=1.0 &&
    (law!=3.0 || s.optical.z>=0.002025) &&
    s.optical.w>=0.0 && s.optical.w<=1e6 &&
    all(s.cie.xyz>=vec3<f32>(0.0)) && all(s.cie.xyz<=vec3<f32>(2.0)) &&
    s.cie.w>=360.0 && s.cie.w<=830.0 &&
    unit(s.incident.xyz) && unit(s.normal.xyz) && dot(s.incident.xyz,s.normal.xyz)<-1e-6 &&
    (law!=3.0 || unit(s.light.xyz));
}
fn evaluate_sample(s: Sample) -> Result {
  var r: Result;
  if !valid(s) {return r;}
  let i=s.incident.xyz;
  let n=s.normal.xyz;
  let ci=clamp(-dot(i,n),0.0,1.0);
  let n_from=s.indices.x;
  let n_to=s.indices.y;
  let law=s.optical.y;
  r.reflected=vec4<f32>(normalize(i+2.0*ci*n),1.0);
  if law==1.0||law==3.0 {
    let rsrp=conductor(n_from,n_to,s.indices.z,ci);
    if !all(rsrp>=vec2<f32>(0.0)) || !all(rsrp<=vec2<f32>(1.000002)) {return Result();}
    let f=clamp(0.5*(rsrp.x+rsrp.y),0.0,1.0);
    r.power=vec4<f32>(f,0.0,1.0-f,0.0);
    r.optical=vec4<f32>(rsrp,0.0,0.0);
    r.reflected.w=3.0;
    var observable=f;
    if law==3.0 {
      // Identical separable Smith single-scatter GGX direct law as the
      // CPU spectral image reference. BRDF is per steradian, not a power share.
      let l=s.light.xyz;
      let nv=ci;
      let nl=dot(l,n);
      let h_raw=l-i;
      if !(nl>0.0 && dot(h_raw,h_raw)>1e-10) {return Result();}
      let h=normalize(h_raw);
      let nh=clamp(dot(n,h),0.0,1.0);
      let cos_h=clamp(-dot(i,h),0.0,1.0);
      let f_h=conductor(n_from,n_to,s.indices.z,cos_h);
      let a=s.optical.z;
      let a2=a*a;
      let d=1.0+nh*nh*(a2-1.0);
      let distribution=a2/(3.141592653589793*d*d);
      let brdf=0.5*(f_h.x+f_h.y)*distribution*smith_outgoing(nv,a)*smith_outgoing(nl,a)/(4.0*nv*nl);
      if !(brdf>=0.0 && brdf<=1e8) {return Result();}
      r.optical.z=brdf;
      r.reflected.w=4.0;
      observable=brdf*nl;
    }
    r.xyz=vec4<f32>(s.cie.xyz*(s.optical.w*observable),0.0);
    return r;
  }
  let eta=n_from/n_to;
  let ct2=1.0-eta*eta*(1.0-ci*ci);
  var reflectance=0.0;
  if n_from==n_to {
    r.transmitted=vec4<f32>(i,1.0);
  } else if ct2<=0.0 {
    r.reflected.w=2.0;
    r.power=vec4<f32>(1.0,0.0,0.0,0.0);
    r.optical=vec4<f32>(1.0,1.0,0.0,0.0);
    r.xyz=vec4<f32>(s.cie.xyz*s.optical.w,0.0);
    return r;
  } else {
    let ct=sqrt(ct2);
    let rs=(n_from*ci-n_to*ct)/(n_from*ci+n_to*ct);
    let rp=(n_to*ci-n_from*ct)/(n_to*ci+n_from*ct);
    reflectance=0.5*(rs*rs+rp*rp);
    r.optical=vec4<f32>(rs*rs,rp*rp,0.0,0.0);
    r.transmitted=vec4<f32>(normalize(eta*i+(eta*ci-ct)*n),1.0);
  }
  let enter=1.0-reflectance;
  let direct=enter*exp(-s.indices.w*s.optical.x);
  let removed=enter-direct;
  r.power=vec4<f32>(reflectance,direct,select(removed,0.0,law==2.0),select(0.0,removed,law==2.0));
  r.optical.w=enter;
  r.xyz=vec4<f32>(s.cie.xyz*(s.optical.w*reflectance),0.0);
  r.xyz_direct=vec4<f32>(s.cie.xyz*(s.optical.w*direct),0.0);
  return r;
}
@compute @workgroup_size(64)
fn spectral_evaluate(@builtin(global_invocation_id) id: vec3<u32>) {
  if id.x>=arrayLength(&incoming) || id.x>=arrayLength(&outgoing) {return;}
  outgoing[id.x]=evaluate_sample(incoming[id.x]);
}
// Separate pass so every spectral sample is complete before CIE quadrature.
@compute @workgroup_size(1)
fn spectral_integrate(@builtin(global_invocation_id) id: vec3<u32>) {
  if id.x>=arrayLength(&cases)||id.x>=arrayLength(&integrated){return;}
  let c=cases[id.x];
  var out: Integrated;
  if c.count==0u || c.count>471u || c.first>arrayLength(&outgoing) ||
    c.count>arrayLength(&outgoing)-c.first || any(c.reserved!=vec2<u32>(0u)) {
    integrated[id.x]=out;
    return;
  }
  for(var k=c.first; k<c.first+c.count;k++) {
    let r=outgoing[k];
    if r.reflected.w==0.0 {integrated[id.x]=Integrated();return;}
    out.xyz+=r.xyz;
    out.direct+=r.xyz_direct;
  }
  out.xyz.w=1.0;
  out.direct.w=1.0;
  integrated[id.x]=out;
}
