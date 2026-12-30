import {surfaceDetailGLSL} from '../../presentation/surface-detail.js';
import {plate,reliefMaterialGLSL,screeProjection} from './relief-material.js';
import {surfaceMaterials as surfaces} from '../../src/material-impact.js';
import {rillWidth,rillHeight,rillScale} from './rills.js';
import {biomeGLSL} from './biome.js';
import {canopySpan} from './aerial-forest.js';

export const screeGLSL=screeProjection();

export const regionalGLSL=/* glsl */`
uniform vec3 basinOrigin;
vec3 groundDelta(vec2 p){
  float sag=dot(p,p)/(2.*R);
  return planetBasis*vec3(p.x,-sag,p.y)/(1.+sag/(2.*R));
}
vec2 regionalField(vec2 groundPoint,vec3 geographic,vec2 fold){
  // The regional field used to magnify one projected axis 26 times
  // more than the other at 30 N, 20 E. Blend only well-conditioned
  // projections of a common planet-fixed point. At least one component
  // of a unit normal exceeds 1/sqrt(3), even at a chart junction.
  vec3 delta=groundDelta(groundPoint);
  vec3 basinUV=basinOrigin+delta/basinMetres;
  vec3 w=max(abs(geographic)-basinCutoff,vec3(0.));
  w=normalize(w*w);
  // The rock, scrub and scree samples below differentiate these offsets.
  // Compute all planes for the entire fragment quad, including helper
  // lanes. Branching per pixel can change the next mip at a fixed eye.
  vec3 bx=dFdx(basinUV),by=dFdy(basinUV);
  float basinLod=max(2.4,8.+.5*log2(max(1.e-12,max(dot(bx,bx),dot(by,by)))));
  vec2 shift=.27*(fold-.5);
  vec2 basin=vec2(0.);
  basin+=w.x*(textureLod(field,basinUV.yz+shift,basinLod).ba-.5);
  basin+=w.y*(textureLod(field,basinUV.zx-shift.yx+.31,basinLod).ba-.5);
  basin+=w.z*(textureLod(field,basinUV.xy+shift.yx+.67,basinLod).ba-.5);
  return basin;
}
`;

// Ice at normal incidence. Normalise the narrow half-vector lobe so
// sharpening a glint cannot increase the reflected hemispheric energy.
// A fraction of the facets is exposed, the rest buried in the powder.
const iceF0=((1.31-1)/(1.31+1))**2,exponent=1250;
export const snowReflection=Object.freeze({
  exponent,peak:.64*iceF0*(exponent+2)/8,diffuse:1-iceF0,
});

// Shared by the explorer and game materials. The receiving point is in
// the landing chart and altitude is measured above planetary sea level.
export const surfaceFilmGLSL=/* glsl */`
// The 26 m drainage map supplies moisture and fines, not a replacement
// colour. Retain more in the filtered hollows of the actual mineral map.
// Both components are in [0,1] and vanish on dry ground and plant cover.
// mm of water equivalent on soil, on stone and on a draining slope.
// The landing column represents a local catchment, never a global film.
uniform vec3 rainFilm,frostFilm;
uniform vec2 freshSnow; // recent snow water equivalent and reference height
float weatherPatch(vec3 site,float h){
  return (1.-smoothstep(240.,960.,length(site.xz)))*
      (1.-smoothstep(45.,210.,abs(h-freshSnow.y)))*smoothstep(0.,.04,h);
}
float retained(vec3 stock,float rock,float up,float weight){
  return mix(stock.z,mix(stock.x,stock.y,rock),smoothstep(.65,.995,up))*weight;
}
float dusting(float pitch,float recess,float weight){
  if(freshSnow.x==0.)return 0.;
  return (1.-exp(-freshSnow.x*(.52+.76*recess)))*smoothstep(.44,.94,pitch)*weight;
}
vec2 retainedRain(float drainage,float mineralShare,float hollow,float mm){
  if(mm!=0.)drainage+=(1.-exp(-2.8*mm))*(1.-drainage)*(.48+.52*hollow);
  return mineralShare*vec2(min(1.,drainage/.6)*(.62+.38*hollow),
                           smoothstep(.6,.95,drainage)*hollow);
}
// A connected film refracts the view of the substrate and reflects the
// sky. A capillary-darkened pore alone cannot mirror the sky. Distinguish
// glaze from liquid by its index and the residual roughness of the ice.
float filmArea(float mm,float ice,float hollow,float up,vec2 velocity){
  if(mm==0.&&ice==0.)return 0.;
  // Roughness elements on a slope break up the free surface. A quiet
  // hollow floods sooner than exposed grains in a draining sheet.
  float moving=smoothstep(.002,.032,length(velocity));
  float threshold=mix(2.55,3.8,moving)*(1.45-hollow);
  float free=smoothstep(.4,1.2,mm/threshold);
  float glaze=smoothstep(.04,.67,ice*(.42+.96*hollow));
  return max(free,glaze)*smoothstep(.55,.98,up);
}
vec3 rainAbsorption(vec2 rain){
  return vec3(1.-.18*rain.x)-vec3(.02,.045,.07)*rain.y;
}
`;

// Shared by the direct terrain and the reflected eye. All orientations
// and blend weights are in world space, including across LOD handoffs.
const terrainGLSL=biomeGLSL+regionalGLSL+/* glsl */`
${surfaceDetailGLSL}
SurfacePixel pixelGround;
uniform vec3 plateOrigin;

// Nadir's daylight alpha carries the result of the catchment solve. Both
// ground materials and the reflected eye read it with the same footprint
// and edge fade as the RGB lighting, without another texture lookup.
vec4 terrainExposure(vec2 p){
  if(dot(axis,axis)==0.)return vec4(1.,1.,0.,0.);
  p-=dayCenter;
  vec2 q=vec2(dot(p,axis),dot(p,vec2(-axis.y,axis.x)));
  vec4 light=texture2D(lightMap,q+.5);
  light.a=1.-light.a;
  return mix(light,vec4(1.,1.,0.,0.),smoothstep(.415,.5,max(abs(q.x),abs(q.y))));
}

${surfaceFilmGLSL}
float weatherPatch(){return weatherPatch(site,h);}
float retained(vec3 stock,float rock,float up){return retained(stock,rock,up,weatherPatch());}
float dusting(float pitch,float recess){return dusting(pitch,recess,weatherPatch());}
uniform sampler2D flowMap;
uniform vec4 flowTime; // origin Z, inverse span, fall clock, tick blend
vec4 filmAt(float rock,float up){
  // The map can keep draining after the rain stocks empty. Only skip
  // both when the solver has also retired its last interpolation tick.
  if(flowTime.w<0.&&all(equal(rainFilm,vec3(0.)))&&all(equal(frostFilm,vec3(0.))))return vec4(0.);
  vec4 stock=vec4(retained(rainFilm,rock,up),0.,0.,retained(frostFilm,rock,up));
  vec2 p=site.xz-vec2(0.,flowTime.x),q=p*flowTime.y;
  float edge=max(abs(q.x),abs(q.y));
  if(flowTime.w<0.||edge>=.48||h<=0.)return stock;
  vec2 extent=vec2(textureSize(flowMap,0));
  bool detailed=extent.x==${rillWidth}.;
  vec2 uv=64.*(q+.5)/extent;
  vec2 tick=(detailed?vec2(64.,0.):vec2(0.,64.))/extent;
  vec4 a=textureLod(flowMap,uv,0.),b=textureLod(flowMap,uv+tick,0.);
  vec4 local=mix(a,b,flowTime.w)*255.;
  local.ra=exp2(local.ra/28.)-1.;
  local.gb=(local.gb-128.)*.004;
  // Leave the capillary layer in place. Distribute only the mobile
  // stock between the drainage paths and the finest surveyed hollows.
  const vec2 halfGrid=vec2(${rillWidth}.,${rillHeight}.)*.5;
  vec2 xy=p*${rillScale}.;
  vec2 margin=halfGrid-.5-abs(xy);
  float support=smoothstep(0.,${rillScale}.,min(margin.x,margin.y));
  if(detailed&&support>0.&&local.r>.16){
    vec2 sampleAt=(xy+halfGrid+vec2(0.,64.))/extent;
    vec2 gain=exp2(textureLod(flowMap,sampleAt,0.).rg*(255./42.))-1.;
    float moving=smoothstep(.002,.030,length(local.gb));
    local.r+=support*max(0.,local.r-.16)*(mix(gain.y,gain.x,moving)-1.);
  }
  return mix(stock,local,weatherPatch()*(1.-smoothstep(.42,.48,edge)));
}
vec3 rainAlbedo(vec3 pigment,vec2 rain){
  // Apply absorption once, in linear light. Even at saturation with
  // fine deposits, at least 75% of each diffuse channel remains.
  return dayLinear(pigment)*rainAbsorption(rain);
}

vec3 filmLight(vec3 ground,vec3 n,vec3 face,vec3 eye,float mm,float ice,float area,float shade,vec2 velocity){
  if(area<=0.)return ground;
  float frozen=ice/max(mm+ice,.001);
  float index=mix(1.333,1.31,frozen);
  float skinRoughness=mix(${surfaces.water.roughness},${surfaces.ice.roughness},frozen);
  float speed=length(velocity);
  float current=smoothstep(.002,.032,speed);
  // A quiet pool tends to horizontal, a rivulet follows its bed.
  vec3 level=mix(face,vec3(0.,1.,0.),(1.-current)*(1.-frozen)*smoothstep(.985,.999,face.y));
  vec3 skin=normalize(mix(n,level,area*(.89-1.94*skinRoughness)));
  float flowing=area*(1.-frozen)*current*(1.-smoothstep(3.,11.,length(site-cameraPosition)));
  if(flowing>0.){
    vec2 axis=velocity/max(speed,.001);
    // Steer along the tread where it agrees with the hydraulic head.
    // The local normal points downhill. Do not propel water up a lip.
    float slopeLength=max(.001,length(face.xz));
    vec2 grade=face.xz/slopeLength;
    float agreement=dot(grade,axis);
    axis=normalize(axis+.62*max(0.,agreement)*grade);
    velocity=speed*axis;
    flowing*=smoothstep(-.2,.3,agreement);
    // Transport irregular slopes in the solved downhill direction.
    // Stagger the short backtraces so their resets have zero weight.
    float age=fract(flowTime.z*.5);
    vec2 p=site.xz;
    vec2 a=textureLod(field,(p-2.*velocity*age)/2.7,0.).rg;
    vec2 b=textureLod(field,(p-2.*velocity*fract(age+.5))/2.7,0.).rg;
    vec2 slope=mix(a,b,smoothstep(.0,.5,abs(age-.5)))-128./255.;
    skin.xz+=flowing*(.095*slope.x*axis+.05*slope.y*vec2(-axis.y,axis.x));
    skin=normalize(skin);
  }
  float nv=dot(eye,skin);
  if(nv<=0.)return ground;
  vec3 into=refract(-eye,skin,1./index);
  float path=.001*(mm+ice)/max(.3,-dot(skin,into));
  float f0=(index-1.)/(index+1.);
  float f=dayFresnel(nv,f0*f0);
  vec3 ray=reflect(-eye,skin);
  vec3 sky=mix(daySky(ray),.42*dayFill(sun.y),dayObscuration)*max(0.,shade);
  vec3 transmitted=ground*exp(-vec3(.35,.055,.012)*path);
  return mix(ground,mix(transmitted,sky,f),area*smoothstep(0.,.12,nv));
}

`;

// Unresolved drifts use the same anchored field without a crystal atlas.
export const snowPackGLSL=/* glsl */`
uniform vec4 snowOrigin,snowEast,snowSouth,snowUp;
#ifdef NADIR_CRYSTALS
// A random, continuous tangent chart at each corner of the planetary
// simplex. Filter the crystal grain in that chart before rotating its
// slopes back. The normal and the packing always see the same point.
vec4 powderTap(ivec3 cell,vec3 delta,mat2 dp,inout float variance){
  vec3 d=delta-dot(delta,vec3(1./6.));
  float w=.5-dot(d,d);
  if(w<=0.)return vec4(0.);
  w*=w;
  variance+=w*w;
  uvec3 hash=depositHash(cell);
  vec3 shift=vec3(hash>>9u)*(1./8388608.);
  vec2 u=((vec3(hash&511u)-255.5)*depositFrame).xz;
  u=dot(u,u)>.00001?normalize(u):vec2(1.,0.);
  mat2 axis=mat2(u,u.y,-u.x);
  // Mix individual crystals and small clumps of bonded grains. A clump
  // spans a few millimetres and survives filtering farther from the eye.
  float scale=.245+.295*shift.z;
  vec2 uv=scale*depositSpacing*(axis*(d*depositFrame).xz)+shift.xy;
  mat2 footprint=scale*axis*dp;
  vec4 sampleIce=crystalTap(uv,footprint[0],footprint[1])-128./255.;
  return w*vec4(axis*sampleIce.rg,sampleIce.ba);
}

vec4 powderScan(vec2 p,mat2 dp){
  ivec3 cell;
  vec3 f,i,j;
  depositLattice(p,cell,f,i,j);
  float variance=0.;
  vec4 grain=powderTap(cell,f,dp,variance);
  grain+=powderTap(cell+ivec3(i),f-i,dp,variance);
  grain+=powderTap(cell+ivec3(j),f-j,dp,variance);
  grain+=powderTap(cell+1,f-1.,dp,variance);
  return grain*inversesqrt(max(variance,1e-10));
}

#endif
// Sample once per receiver. Soil and scree have different face normals,
// but share the same planetary lattice, wind field and pixel footprint.
struct SnowField {
  vec2 slope;
  vec2 grains;
  vec2 pack;
  float roughness;
  float visible;
  float sparkle;
};
SnowField bareSnowField(){
  return SnowField(vec2(0.),vec2(0.),vec2(0.),.79,0.,0.);
}
vec4 windChart(vec2 p){
  float sag=dot(p,p)/(2.*R);
  return snowOrigin+(p.x*snowEast+p.y*snowSouth-sag*snowUp)/(1.+sag/(2.*R));
}
SnowField snowField(vec2 p,float h,SurfacePixel pixelGround,vec3 site,vec3 vSlope){
  vec3 dx=pixelGround.dx,dy=pixelGround.dy;
  float span=pixelGround.span;
  float visible=1.-smoothstep(.45,3.,span);
  if(visible<=0.)return bareSnowField();
  // Follow the wind in metres using split planetary coordinates.
  p*=R/(R+h);
  vec4 uv=windChart(p);
  // Bend the banks on a much longer period. This offset and its first
  // derivative meet across every wrap. Save the third lookup for a
  // second, independent cut through the metre-scale field.
  vec2 cycle=abs(2.*fract(mat2(1.,-3.,5.,4.)*(uv.zw/snowBasin))-1.);
  vec2 basin=cycle*cycle*(3.-2.*cycle)-.5;
  vec2 bank=textureGrad(field,uv.xy+mat2(.107,.081,-.062,.093)*basin,
                        dFdx(uv.xy),dFdy(uv.xy)).ba-.5;
  // Integer multiples of the split periods keep the crossing drifts
  // phase-locked to the planet after a chart change. Carry unwarped
  // gradients so the local folds do not force abrupt changes of mip.
  vec2 across=mat2(43.,31.,-185.,257.)*(uv.zw/snowBasin)
              +mat2(2.,-3.,5.,3.)*uv.xy;
  vec2 flutes=textureGrad(field,uv.zw+.14*bank+.4*basin.yx,dFdx(uv.zw),dFdy(uv.zw)).ba-.5;
  vec2 crust=textureGrad(field,across-.21*bank.yx+.54*basin,dFdx(across),dFdy(across)).ab-.5;
  // Integrate the narrow banks away before a pixel can cover a whole
  // flute. Differentiating a residual at that scale produces stippling.
  float resolved=1.-smoothstep(.085,.51,span);
  vec2 drift=.69*(flutes+crust)*resolved;
  // A low-angle ramp and a short, steeper lip on the lee side. The
  // smaller scours thin out where wind has packed the surface smooth.
  float scour=smoothstep(-.28,.31,.76*bank.y-.51*basin.x+.38*bank.x);
  float ledge=drift.x+.38*drift.y+.29*bank.y;
  // Narrow lips and broader drifts share the lee side. Increase the
  // width of the crest as the pixel starts to straddle both slopes.
  float broad=smoothstep(.008,.066,span);
  float lip=.56*drift.x+.24*resolved*(smoothstep(-.11-.1*broad,.19+.1*broad,ledge)-.5);
  float crest=smoothstep(-.21,.12,bank.x-.32*bank.y)-.5;
  // Use two oblique components of the filtered, planet-fixed field.
  // Differentiating quantised height in screen quads instead makes a
  // single code step over a tiny footprint read as a dark ridge.
  vec2 slope=.44*bank+(.29+.27*scour)*drift;
  vec4 grain=vec4(0.);
  float packing=0.;
#ifdef NADIR_CRYSTALS
  float micro=detailWeight(span,width_powder);
  // Wind bonds grains into a porous crust. At this scale a single
  // crystal texel represents a cluster about 13 mm across. Use the
  // actual slope of the wall, so a drift cannot stretch into a stripe.
  float crustWeight=detailWeight(span,width_crust);
  if(crustWeight>0.){
    vec3 w=max(abs(planetBasis*normalize(vSlope))-.3,vec3(0.));
    w=normalize(w*w);
    const float rate=1./${plate};
    vec3 coord=plateOrigin+rate*(planetBasis*site)+.014*bank.xyx;
    vec3 du=rate*(planetBasis*dx),dv=rate*(planetBasis*dy);
    vec4 x=vec4(0.),y=x,z=x;
    if(w.x>0.)x=w.x*(crystalTap(coord.yz,du.yz,dv.yz)-128./255.);
    if(w.y>0.)y=w.y*(crystalTap(coord.zx+.37,du.zx,dv.zx)-128./255.);
    if(w.z>0.)z=w.z*(crystalTap(coord.xy+.71,du.xy,dv.xy)-128./255.);
    vec3 clumps=vec3(y.g+z.r,z.g+x.r,x.g+y.r)*planetBasis;
    float gain=crustWeight*(1.41-.56*scour);
    slope+=gain*clumps.xz;
    packing=gain*(4.1*(x.b+y.b+z.b)-1.15*(x.a+y.a+z.a));
  }
  if(micro>0.)grain=micro*powderScan(p,mat2(dx.xz,dy.xz));
#endif
  vec2 pack=vec2(.62*bank.x+.39*bank.y+.22*crest,
                 (.43+.46*scour)*lip+.27*drift.y+1.1*grain.z+packing)*visible;
  float roughness=clamp(${surfaces.snow.roughness}-.15+2.*grain.w-.18*pack.y,.48,.92);
  // Only the closest pixels resolve isolated reflecting grain faces.
  float sparkle=detailWeight(span,width_glint);
  return SnowField(slope,grain.xy,pack,roughness,visible,sparkle);
}

struct Powder {
  vec3 normal;
  vec2 pack;
  float roughness;
  float crystals;
};
Powder snowSurface(SnowField snow,vec3 face,vec3 sun,vec3 site){
  Powder coat=Powder(face,snow.pack,snow.roughness,0.);
  if(snow.visible<=0.)return coat;
  vec3 wind=vec3(snow.slope.x,0.,snow.slope.y);
  vec3 drift=normalize(face+snow.visible*(wind-face*dot(face,wind)));
  vec3 grains=vec3(snow.grains.x,0.,snow.grains.y);
  vec3 fine=grains-drift*dot(drift,grains);
  // Shallow hollows between grains retain less direct light, even at
  // high noon. This vanishes with the grain mip, leaving coverage intact.
  float relief=dot(fine,fine);
  coat.pack.y-=.53*relief/(relief+.009);
  // Limit isolated steep normals without removing relief from the bulk
  // of the powder. Use a much narrower reflection lobe on resolved facets.
  coat.normal=normalize(drift+3.1*fine*inversesqrt(1.+10.*dot(fine,fine)));
  if(snow.sparkle>0.){
    vec3 halfRay=sun+normalize(cameraPosition-site);
    halfRay*=inversesqrt(max(.00001,dot(halfRay,halfRay)));
    float alignment=clamp(dot(normalize(drift+4.2*fine),halfRay),0.,1.);
    coat.crystals=snow.sparkle*pow(alignment,${snowReflection.exponent}.)*smoothstep(.012,.065,length(fine));
  }
  return coat;
}

float snowPocket(vec2 pack){
  return (.55*smoothstep(-.11,.34,-pack.x)
               +.45*smoothstep(-.13,.37,-pack.y));
}
vec3 snowTint(vec2 pack,float hollow){
  // Porous snow is mostly a diffuse volume. Packing changes the
  // scattering path slightly; the sky supplies the colour of shadows.
  return snowAlbedo+vec3(-.041,-.031,-.032)
    +vec3(.059*pack.x+.094*pack.y)-vec3(.104,.095,.082)*hollow;
}
`;

export const stoneGLSL=terrainGLSL+/* glsl */`
vec4 crystalTap(vec2 uv,vec2 dx,vec2 dy){return textureGrad(pathMask,vec3(uv,1.),dx,dy);}
#define NADIR_CRYSTALS
${snowPackGLSL}
#undef NADIR_CRYSTALS
SnowField snowField(vec2 p){return snowField(p,h,pixelGround,site,vSlope);}
Powder snowSurface(SnowField snow,vec3 face){return snowSurface(snow,face,sun,site);}

// x: directional visibility, y: occlusion of the upper hemisphere,
// z: compression. Ice Fresnel at normal incidence is about 0.018.
vec3 snowLight(Powder coat,vec3 eye,vec3 face,vec3 vis,vec3 contact){
  vec3 n=coat.normal;
  float nl=dot(n,sun);
  // A compacted trough exposes older, more translucent ice. Reduce the
  // sky solid angle inside it separately from directional self-shadow.
  // The footprint rims already have their own measured horizon.
  // Integrate the two horizons independently. Standing on a bright
  // bank must not wash out all centimetre-scale hollows within it.
  float hollow=snowPocket(coat.pack)*(1.-contact.z);
  vec3 tint=snowTint(coat.pack,hollow);
  // Deeper compaction closes the air spaces between grains. Lose more
  // diffuse return in the red than the blue, leaving shallow scuffs pale.
  float dense=contact.z*contact.z;
  vec3 rho=dayLinear(min(vec3(.99),tint))*(1.-vec3(.23,.15,.09)*contact.z-vec3(.21,.19,.15)*dense);
  float returnLight=.16*contact.z*(1.-contact.x)*contact.y*vis.r*max(sun.y,0.);
  float lee=smoothstep(.04,.31,dot(face-n,sun));
  vis.r*=contact.x*(1.-hollow*mix(.33,.51,lee))*(1.-.17*lee);
  vis.g*=contact.y*(1.-.31*hollow-.29*dense);
  vis.b*=1.-.21*hollow;
  // Multiple scattering spreads illumination across neighbouring facets.
  // Preserve the diffuse return when the surface becomes unresolved.
  float scatter=clamp(.45*coat.roughness,.2,.43);
  float diffuse=mix(max(0.,nl),max(0.,dot(face,sun)),scatter);
  vec3 beam=dayBeam*vis.r;
  vec3 lit=rho*(dayAmbient(n,vis)+beam*(${snowReflection.diffuse}*diffuse));
  lit+=rho*rho*dayBeam*returnLight;
  // A weak broad forward lobe and sparse, solar-only ice reflections.
  float forward=pow(max(0.,dot(-eye,sun)),5.);
  lit+=beam*max(0.,nl)*(.13*forward+${snowReflection.peak}*coat.crystals*(1.-dense));
  return max(lit,vec3(0.));
}

#ifndef FOOT
${screeGLSL}
${reliefMaterialGLSL}
vec3 stone(vec3 n,vec2 p,vec3 eye,vec3 contact,float shade,vec4 light,SnowField snowData) {
  // Invert the quadratic chart of reliefDistance. Divide the chart
  // slopes by its local stretch to recover derivatives per metre.
  vec2 metre=p*facetScale;
  vec2 edge=max(abs(metre)-.25,vec2(0.));
  vec2 stretch=sqrt(1.+64.*edge);
  vec2 uv=sign(metre)*(min(abs(metre),vec2(.25))+2.*edge/(1.+stretch));
  vec4 surface=texture2D(facet,uv+.5);
  // A radial cutoff discards the corners of the relief atlas, exposing
  // a sawtooth of interpolated 256 m triangles on diagonal snowlines.
  vec2 dist=abs(uv);
  float support=(1.-smoothstep(.425,.497,max(dist.x,dist.y)))*
    max(smoothstep(70.,215.,length(p)),smoothstep(104.,276.,distance(site,cameraPosition)));
  vec3 local=(surface.rgb-128./255.)*2.;
  local.xz/=stretch;
  local*=inversesqrt(max(.01,dot(local,local)));
  float mapWeight=(.74+.21*smoothstep(1400.,3700.,length(p)))*support;
  n=normalize(mix(n,local,mapWeight));
  float ravine=(surface.a-.5)*support;

  // Deform three projections in metres, before projecting onto each
  // face. Cliff and scree retain their scale even on vertical walls.
  vec3 up=normalize(site+vec3(0.,R,0.));
  vec3 geographic=planetBasis*up;
  vec2 groundPoint=p*(R/(R+h));
  vec2 mass=localFold(groundDelta(groundPoint),h,pixelGround.span);
  float highland=smoothstep(28.,144.,h);
  vec2 basin=regionalField(groundPoint,geographic,mass.xy);
  vec3 q=vec3(p.x,h,p.y)+vec3(28.,15.,-21.)*(mass.xyx-.5);
  q.xz+=mat2(18.,-7.,11.,23.)*basin;
  // Use two independent fold channels for the scree. A single shared
  // displacement would preserve an entire diagonal of repeating marks.
  q.z+=highland*16.*(mass.y-.5);
  vec3 weights=n*n;
  weights*=weights;
  weights/=dot(weights,vec3(1.));
  // The headwalls contain much larger intact faces than the scree.
  // Widen the top projection enough to resolve gullies at a grazing angle.
  vec4 x=texture2D(rockFace,vec2(q.z+.24*q.y,q.y-.19*q.z)/vec2(858.,1103.));
  vec4 y=scree(vec2(q.x-.4*q.z,q.z+.4*q.x)/257.);
  vec4 z=texture2D(rockFace,vec2(q.x-.33*q.y,q.y+.12*q.x)/vec2(923.,1259.));
  vec2 grain=weights.x*x.ba+weights.y*y.ba+weights.z*z.ba;
  // Convert the filtered slopes back into terrain tangent perturbations.
  // Removing the normal component avoids tilting the mean cliff face.
  const vec2 neutral=vec2(128./255.);
  vec2 dx=x.rg-neutral,dy=y.rg-neutral,dz=z.rg-neutral;
  vec3 bump=vec3(0.,dx.g+.31*dx.r,dx.r-.15*dx.g)*weights.x
           +vec3(dy.r+.4*dy.g,0.,dy.g-.4*dy.r)*weights.y
           +vec3(dz.r+.088*dz.g,dz.g-.45*dz.r,0.)*weights.z;
  // Clearings follow the large fold, and scrub follows the clearings.
  // Perturb these unrelated periods independently of the rock chart.
  // Follow the folds all the way to the waterline. Fading the offsets
  // with elevation would reinstate exact tile periods on the flats.
  vec2 drainage=mat2(-24.,17.,31.,16.)*basin;
  // The regional and shrub textures are square, periodic charts.
  // Offset each by a different cut through the coarser folds. Keep
  // those offsets out of the filter footprint: a warped coordinate
  // can fold back on itself without reducing the actual pixel size.
  vec2 px=pixelGround.dx.xz,py=pixelGround.dy.xz;
  vec2 grove=mat2(92.,37.,-44.,81.)*(mass.xy-.5);
  vec4 cover=textureGrad(field,(p+1.35*drainage+grove)/211.,px/211.,py/211.);
  // Cross the main watershed with a second, non-commensurate
  // catchment. Preserve variance without the square 211 m repeat.
  vec2 tributary=textureGrad(field,crossGrain*(p-.71*drainage+.43*grove.yx)/293.,
                             crossGrain*px/293.,crossGrain*py/293.).ab;
  cover.ba=clamp(.5+.79*(cover.ba-.5)+.61*(tributary-.5),0.,1.);
  vec2 brush=p-.57*drainage+.17*grove.yx+mat2(8.,4.,-4.,9.)*(cover.ba-.5);
  vec4 scrub=textureGrad(field,brush/43.,px/43.,py/43.);
  // Keep the understory anchored even on a flat floodplain. The
  // second projection follows different cuts through the drainage.
  vec2 other=textureGrad(field,crossGrain*(p+.36*drainage)/43.+mass.yx,
                         crossGrain*px/43.,crossGrain*py/43.).ba;
  scrub.ba=clamp(.5+.76*(scrub.ba-.5)+.65*(other-.5),0.,1.);
  // Two oblique cuts through the tilted strata. The second projection
  // breaks up long streaks along the first one's projection axis. Keep
  // the scale in world metres and let the mip chain filter the scree.
  vec3 seam=q+vec3(3.1,-1.7,2.4)*(cover.bab-.5);
  vec4 bed=texture2D(rockFace,vec2(seam.x+.46*seam.z,seam.y+.13*seam.x-.31*seam.z)/vec2(193.,123.));
  vec4 chip=texture2D(rockFace,vec2(seam.z-.33*seam.x,seam.y+.38*seam.x+.27*seam.z)/vec2(111.,87.));
  float across=smoothstep(.04,.78,abs(n.x-.33*n.z));
  vec2 cleft=mix(bed.ba,chip.ba,across);
  vec2 a=bed.rg-neutral,b=chip.rg-neutral;
  vec3 fracture=mix(vec3(a.x+.13*a.y,a.y,.46*a.x-.31*a.y),
                    vec3(.38*b.y-.33*b.x,b.y,b.x+.27*b.y),across);
  float exposure=smoothstep(3.,27.,h);
  grain+=exposure*(cleft-vec2(.52,.61))*vec2(.61,.53);
  float cliff=1.-smoothstep(.51,.87,n.y+.29*(grain.x-.5)+.19*(mass.x-.5));
  float broken=sat(1.75*(.59-grain.y)-.42*ravine);
  // RG holds the lake's directional wave slopes. They give a hillside
  // the same comb as the water and change when the landing moves. Use
  // the filtered, static terrain pair on two independent scales.
  bump.xz+=mat2(.19,.13,-.13,.19)*(scrub.ba-.5)+.095*(cover.ab-.5);
  bump+=fracture*(.53+.67*cliff)*exposure;
  vec3 face=n;
  // Integrate small facets along a grazing footprint, instead of
  // lighting stretched ridges as if the observer were standing on them.
  float footprint2=max(dot(px,px),dot(py,py));
  float resolved=inversesqrt(1.+.065*footprint2);
  // A subpixel crack still changes the mean albedo, but it should
  // not throw the same sharp shadows as a resolved ridge.
  float outcrop=highland*(1.-resolved);
  float strength=.97-.43*outcrop+(.85*cliff+.63*highland)*resolved;
  n=normalize(n+(bump-n*dot(n,bump))*strength);

  // Broken and shaded pockets hold soil below the timberline. Short
  // grass gives way to the ground colour of unresolved conifer stands.
  vec3 vis=light.rgb;
  float wet=.46*cover.b+.31*mass.y+.23*scrub.b-.36*ravine;
  float footprint=max(length(px),length(py));
  vec3 climate=climateBands(geographic);
  vec2 groundUV=p+vec2(.31,-.42)*h;
  vec2 gx=dFdx(groundUV),gy=dFdy(groundUV);
  float crownWidth=length(fwidth(p));
  // The rock normal map describes exposed stone, not snow depth. Let
  // ridges protrude only on steep faces and carry powder over the flats.
  float span=fwidth(h);
  vec2 pack=snowData.pack;
  // The compressed boot rim changes the light, not the snowline.
  vec3 catchment=normalize(mix(normalize(vSlope),local,mapWeight));
  float pitch=dot(catchment,up);
  // Keep the side of each gully tied to its bedrock and the same
  // planetary wind used by the orbital snowline. In sheltered folds the
  // powder spans small joints. On exposed shoulders they break through.
  float lee=dot(planetBasis*catchment,cross(snowAxis,geographic));
  float rib=.67*basin.x-.43*basin.y+.49*(cover.b-.5)-.35*(scrub.a-.5);
  // Alpha is signed curvature from the same relief survey as the
  // slopes. Let gullies collect snow and convex spurs shed it before
  // the finer mineral fractures can separate the two sides of a run.
  float channel=clamp(-3.2*ravine,-.42,.42);
  float shelter=.38*(mass.y-.5)+.16*(cover.b-.5)+channel+.21*pack.x-.33*rib;
  float scour=1.-smoothstep(.57,.98,pitch+.14*lee+.17*shelter);
  float exposed=scour*smoothstep(.32,.68,grain.x+.16*cleft.x+.54*rib);
  float snow=snowCover(geographic,planetBasis*catchment,planetBasis*sun,h,span,
                       pitch,shelter,.5+pack.x+.34*pack.y);
  snow*=1.-exposed*(.87-.39*broken);
  // A soil tuft must not emboss a rock. Restore its bedding and
  // mineral facets as they resolve, before the rain and ice layers.
  Mineral joint=Mineral(vec3(0.),vec2(0.));
  float reveal=1.-smoothstep(.93,1.,snow);
  if(reveal>0.)joint=exposedMineral(face,pixelGround,basin+.23*(mass-.5));
  // A resolved ledge has a narrow rock/snow boundary. Restore the
  // mean coverage at distance and on oblique, minified slopes.
  float ledge=(1.-smoothstep(2.,21.,max(span,footprint)))*smoothstep(470.,830.,h);
  // Only the interface is broken by projecting plates. Full deposits
  // bury them, while the finer fissures collect loose snow at the edge.
  float snowEdge=snow+snow*(1.-snow)*reveal*(1.46*joint.tone.y-2.7*joint.tone.x);
  float collar=.058+.24*smoothstep(.006,.17,pixelGround.span);
  snow=mix(snow,smoothstep(.5-collar,.5+collar,snowEdge),ledge);
  // A raised lip casts a short soft shadow on the bare side.
  float lipShade=ledge*(1.-smoothstep(.025,.19,pixelGround.span))
                 *smoothstep(.19,.48,snowEdge)*(1.-snow);
  vis.r*=1.-.33*lipShade;
  vis.g*=1.-.28*lipShade;
  snow=max(snow,dusting(pitch,broken));

  // The snow light still needs the buried ribs, hollows and contact.
  // Only a mixed pixel needs the exposed rock and its dielectric lobe.
  // Keep the climate taps and all screen derivatives above this branch.
  vec3 ground=vec3(0.);
  if(snow!=1.){
    vec3 bands=mix(climate,vec3(mass.x,basin+.5),grazingCuts(geographic,footprint).xyy);
    Habitat stand=forestHabitat(geographic,planetBasis*face,h,wet,bands);
    float woodland=treeCover(geographic,h,wet,stand);
    // Retained runoff darkens sheltered stands. On drained ground dried
    // grass and iron-rich fines take over, without moving the treeline.
    float moisture=sat(stand.damp+.18*light.a-.12*ravine);
    vec3 heath=mix(vec3(.098,.141,.073),vec3(.383,.397,.203),sat(.56*cover.a+.54*scrub.b+.19*mass.x-.14));
    heath*=mix(vec3(1.38,1.05,.82),vec3(.70,.94,.94),smoothstep(.24,.63,moisture));
    vec3 canopyPigment=standColour(stand)*(.52+.92*sat(1.66*scrub.a-.31));
    // A mobile sandy mantle softens the fractured bed between outcrops.
    float fines=stand.aridity*(1.-cliff)*(1.-highland);
    float mottling=mix(.45+.63*scrub.b+.55*grain.x,1.,.51*fines);
    vec3 base=mix(soilPigment(heath,stand),canopyPigment,woodland)*mottling;
    float mineral=sat(.49+1.46*(grain.x-.5)+.38*(mass.x-.5)+highland*(.46*(mass.y-.5)-.38*broken));
    // Carry the understorey through the gap between individual blades
    // and the regional cover map. A tilt towards height keeps the grain
    // from stretching along the fall line of an exposed hillside.
    float supportDetail=(1.-smoothstep(.72,4.,pixelGround.span))*(1.-cliff);
    supportDetail*=1.-bareCover(h,wet);
    if(supportDetail>0.){
      // At nadir the 33 m tuft field and its oblique 12.1 m detail
      // otherwise form two visible grids. Displace them independently
      // in metres, using the same continuous channels on either LOD.
      vec2 clump=groundUV+.52*drainage+7.5*(cover.ab-.5);
      vec2 stems=textureGrad(pathMask,vec3((clump+4.3*(scrub.ba-.5))/33.,0.),gx/33.,gy/33.).rg-.5;
      mat2 bearing=mat2(.8,.6,-.6,.8);
      vec2 tuft=groundUV-.22*drainage.yx+4.7*(cover.ba-.5)+1.2*(scrub.ab-.5);
      vec2 facets=textureGrad(pathMask,vec3(bearing*(tuft+.83*stems)/12.1,0.),
                               bearing*gx/12.1,bearing*gy/12.1).rg-.5;
      float sunward=dot(face,sun);
      float dry=smoothstep(.22,.74,.72*stems.y+.54*scrub.a+.32*cover.b+.36*facets.y
                          +.18*sunward-.29*moisture);
      float grasses=stand.pasture*supportDetail*smoothstep(1.,11.,h)*(1.-cliff);
      vec3 straw=mix(vec3(.225,.247,.129),vec3(.477,.402,.227),dry);
      float density=clamp(.53+1.65*stems.x+.94*facets.x+.61*(cover.a-.5),0.,1.);
      base=mix(base,soilPigment(straw,stand),grasses*(.14+.59*dry)*(1.-.6*woodland));
      base*=1.+grasses*(.61*(density-.5)+.57*facets.y+.26*stems.y);
      vec3 relief=vec3(stems.x+.68*facets.y,0.,stems.y-.61*facets.x);
      n=normalize(n+.26*supportDetail*(relief-face*dot(relief,face)));
    }
    // Follow layers of different resistance up the wall. Tilt the beds
    // with the long fold and interrupt them at gullies. No extra sample:
    // the two triplanar cliff cuts already carry their mineral channels.
    float bedrock=sat(.49+.51*(mass.x-.5)+.37*(mass.y-.5)+.30*ravine
                      +.42*(mix(x.b,z.b,across)-.5)-.16*broken);
    mineral=mix(mineral,bedrock,.74*outcrop);
    vec3 rock=mix(vec3(.131,.143,.162),vec3(.598,.55,.488),mineral);
    // Warm iron-rich seams are revealed by a fractured face, while damp
    // weathering under the overhangs retains a colder, darker tone.
    rock+=vec3(.075,.014,-.036)*highland*(1.-.49*outcrop)*(mass.y-grain.y+.26);
    float talus=smoothstep(.54,.77,grain.x+.5*(cover.a-.5)-.28*ravine)*smoothstep(4.,59.,h);
    float deposits=smoothstep(.72,.99,face.y)*sat(.55+basin.y+.8*(cover.b-.5));
    float bank=1.-smoothstep(.38,1.5+4.1*deposits,h+2.6*(grain.x-.5));
    float bare=max(cliff,bareCover(h,wet));
    // Fine, water-darkened sediment accumulates beneath the loose scree.
    // A continuous mineral band here would read as a bright single line
    // when the entire beach fits into one pixel of the reflected view.
    vec3 sediment=mix(vec3(.141,.15,.147),vec3(.257,.219,.155),deposits)*(.71+.55*grain.x);
    float stoneShare=max(bare,.82*talus*(1.-.84*woodland));
    base=mix(base,rock,stoneShare);
    // Loose boulders and wet gravel collect beneath the lower spurs.
    float shingle=(1.-smoothstep(8.,39.,h))*smoothstep(.12,.42,broken+1.6*(.96-face.y));
    base=mix(base,rock*vec3(.64,.67,.67),.77*shingle);
    // Moss in the spray zone stays damp beyond the water's edge. Match
    // the reflectance of shaded roots before transitioning to dry heath.
    float damp=1.-smoothstep(.45,17.,h+4.*(scrub.b-.5));
    base*=mix(vec3(1.),vec3(.57,.63,.61),damp);
    base=mix(base,sediment,bank*(.77-.26*cliff));
    // Leave shoreline wetting to the bank and spray model. Only exposed
    // rock receives the rain film, and steep faces shed the fines.
    float exposedStone=mix(stoneShare,1.,.77*shingle)*(1.-bank)*(1.-damp);
    vec4 runoff=filmAt(1.,face.y);
    float mm=runoff.r,glaze=runoff.a;
    vec2 rain=retainedRain(light.a,exposedStone,broken,mm);
    float waterArea=filmArea(mm,glaze,broken,face.y,runoff.gb)*exposedStone;
    rain.y*=waterArea*(1.-cliff);

    float cracks=clamp(-joint.tone.y*3.,0.,1.);
    float mineralWeight=reveal*max(max(stoneShare,shingle),highland*.46);
    vec3 ledges=joint.slope-face*dot(joint.slope,face);
    n=normalize(n+mineralWeight*(1.24+.55*cliff)*ledges);
    float weathering=.88*joint.tone.x+.39*joint.tone.y;
    base*=max(.34,1.+mineralWeight*weathering);
    base=max(vec3(.002),base+mineralWeight*vec3(.063,.012,-.039)*joint.tone.x);
    base*=.74+.26*smoothstep(0.,1.15,h);
    float mineralRoughness=mix(${surfaces.soil.roughness},${surfaces.rock.roughness},exposedStone);
    float roughness=mix(mineralRoughness-.12*rain.x,.46,rain.y),film=.072+.04*cliff+.24*rain.x+.38*rain.y;
    float fissure=broken*(1.+.5*highland-.64*outcrop)*(1.-snow)*(1.-.62*fines);
    float joints=exposedStone*cracks*(1.-snow);
    roughness=clamp(roughness+.09*joints-.14*joint.tone.y*exposedStone,
                    mix(.32,.68,exposedStone*(1.-rain.x)*(1.-rain.y)),.98);
    vis.r*=1.-.32*joints;
    vis.g*=1.-.37*joints;
    vis.r*=1.-.54*fissure;
    vis.g*=1.-.42*fissure;
    ground=dayDielectric(rainAlbedo(base,rain),n,eye,roughness,
        groundVisibility(vis,shade,contact.y),film,mix(.035,.0204,rain.y));
    ground=filmLight(ground,n,face,eye,mm*exposedStone,glaze*exposedStone,waterArea,vis.g*shade,runoff.gb);
    // Continue the individually projected crowns into the regional biome.
    // B is projected coverage, A is sun-facing coverage, premultiplied
    // before mip generation. Both belong to the same chart as the roots.
    // A near-vertical view sees gaps through upright impostors. Retain
    // the top of the same crowns while those silhouettes take over.
    float zenith=smoothstep(.72,.96,eye.y)*smoothstep(45.,137.,cameraPosition.y-site.y);
    float crownBlend=(1.-forestWeight(site)*(1.-.78*zenith))*(1.-smoothstep(570.,870.,length(p)));
    // Beyond the averaging footprint, the projected crowns would be
    // coarser than their reference illumination, reversing the contrast.
    crownBlend*=1.-smoothstep(24.,57.6,crownWidth);
    if(crownBlend>0.&&h>0.&&h<800.){
      vec3 chart=vec3(p/${canopySpan.toFixed(1)}+.5,2.);
      vec2 crown=textureGrad(pathMask,chart,px/${canopySpan.toFixed(1)},py/${canopySpan.toFixed(1)}).ba;
      // Redistribute the existing beam around its 58 m mean. Replacing
      // the biome radiance with a second albedo creates a luminous disk
      // at the outer chart edge, especially on shaded slopes.
      vec2 average=textureLod(pathMask,chart,5.).ba;
      float mean=average.y/max(.001,average.x);
      vec3 beam=dayBeam*vis.r;
      vec3 norm=max(vec3(.001),dayAmbient(face,vis)+beam*mean);
      vec3 canopyLight=beam*(crown.y-mean*crown.x)/norm;
      // Cover redistributes light between foliage and gaps without
      // changing the mean colour of an entire stand at the chart rim.
      vec3 chroma=mix(vec3(-.23,-.09,.035),vec3(-.08,.12,-.19),stand.leaf);
      ground*=max(vec3(.08),1.+crownBlend*(1.22*canopyLight+chroma*(crown.x-average.x)));
    }
  }
  if(snow>0.){
    // The metre-scale scan hands off to drifts and scoured hollows
    // on the windward face. Keep the snowline and all contacts intact.
    vec3 drift=vec3(basin.x,0.,basin.y);
    // At metre footprints the filtered stone slopes still describe
    // buried ribs. At boot scale they give way to the ice scan.
    float ribs=(.12+.46*scour)*(.25+.75*smoothstep(.016,.44,footprint));
    vec3 relief=.32*drift+ribs*bump;
    vec3 broad=normalize(face+relief-face*dot(face,relief));
    Powder coat=snowSurface(snowData,broad);
    coat.pack.x+=.62*rib+.46*(mass.x-.5)+.35*channel;
    coat.pack.y+=(.22+.44*scour)*(grain.y-.5)+.32*(scrub.b-.5);
    ground=mix(ground,snowLight(coat,eye,broad,vis,contact),snow);
  }
  return ground;
}
#endif
`;
