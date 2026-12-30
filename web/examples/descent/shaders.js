import {districtSite} from './district-site.js';
import {sunMapGLSL} from './sun-map.js';
import {surfaceMaterials as surfaces} from '../../src/material-impact.js';
import {orbitalWaterGLSL} from './orbital-water.js';
import {moonGlitterGLSL} from './water-moon.js';
import {transmissionGLSL} from './transmission.js';
import {lakeSurface,lakeOptics,windHeightBound} from './wake-surface.js';
import {causticLight} from './caustics.js';
import {bodyShadow} from './body-shadow.js';
import {weatherGLSL,weatherShadowGLSL} from './weather.js';
import {printGLSL,farPrintGLSL} from './tracks.js';
import {stoneGLSL} from './stone.js';
import {forestWeightGLSL} from './forest.js';
import {fallenGLSL} from './leaf-look.js';
import {groveNear,groveFar} from './aerial-forest.js';
import {sedimentGLSL} from './sediment.js';
import {daylightGLSL} from '../../src/daylight.js';
import {nightGLSL} from '../../src/night-sky.js';
import {landscapeAirGLSL,landscapeLightGLSL,landscapeTransportGLSL} from './landscape-light.js';

// The direct eye and the reflected eye share a single radiance model.
const air = daylightGLSL+landscapeAirGLSL+landscapeLightGLSL+landscapeTransportGLSL+/* glsl */`
uniform sampler2D cloudPass;
uniform float cloudScale;
uniform bool projectedClouds;
uniform sampler2D field;
const float R=6371000.;
float sat(float v){return clamp(v,0.,1.);}
#if defined(LITTORAL) || defined(LAKE) || defined(FOOT) || defined(RIDGE) || defined(MIRROR)
// Local passes never integrate the cloud shell. Keep the geographic
// frame for the terrain without sending the ray marcher to the compiler.
uniform mat3 planetBasis;
#else
${weatherGLSL}
${orbitalWaterGLSL}
vec4 projectedLayer(vec2 screen){
  vec2 uv=.5+(screen-.5)/cloudScale;
  if(any(greaterThan(abs(uv-.5),vec2(.5))))return vec4(0.,0.,0.,1.);
  return textureLod(cloudPass,uv,0.);
}
#endif
`;

export const skyVertex = /* glsl */`
varying vec3 sight;
#ifdef CLOUD_PASS
uniform float cloudScale;
#endif
void main(){
  vec2 xy=position.xy;
  #ifdef CLOUD_PASS
    xy*=cloudScale;
  #endif
  sight=vec3(xy.x/projectionMatrix[0][0],xy.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix);
  gl_Position=vec4(position.xy,1.,1.);
}`;

// The same premultiplied integral serves both ground and sky. Keeping
// it separate avoids tracing it again on overlapping terrain triangles.
export const cloudFragment=air+/* glsl */`
varying vec3 sight;
void main(){
  gl_FragColor=cloudLayer(normalize(sight),60000000.);
}`;

export const skyFragment=air+nightGLSL+/* glsl */`
uniform vec2 size;
uniform bool mirrorEye;
varying vec3 sight;
void main() {
  vec3 ray=normalize(sight);
  // The virtual eye sees through the clipped bank. Write the invalid
  // strip even on a reused mirror, without tracing an invisible column.
  float coverage=mirrorEye?smoothstep(.017,.027,ray.y):1.;
  if(!projectedClouds && coverage==0.){
    gl_FragColor=vec4(0.);
    return;
  }
  #ifdef PROJECTED_SKY
    // A downward frustum below the cloud shell has unit transmittance.
    vec4 clouds=projectedClouds?projectedLayer(gl_FragCoord.xy/size):vec4(0.,0.,0.,1.);
  #else
    vec4 clouds=cloudLayer(ray,60000000.);
  #endif
  vec3 c=vec3(0.);
  if(clearance<130000.){
    vec3 points=nightRadiance(ray,sun,moonDirection,sunRadius,moonRadius,moonlight,solarEclipse,0.);
    c=clouds.rgb+clouds.a*(daySky(ray)+points);
    c=mix(c,showerLight(ray,dayHorizon(ray)),showerPath(ray,16000.));
    if(!mirrorEye)c=dayDisplay(c);
  }
  if(clearance>7000.) {
    // The camera is off the chart axis during an aerial grab. Measure
    // the closest point of this ray to the actual centre of the planet.
    vec3 eye=cameraPosition+vec3(0.,R,0.);
    float along=dot(eye,ray);
    vec3 outward=eye-along*ray;
    float altitude=length(outward)-R;
    float rim=exp(-max(0.,altitude)/20500.)*step(along,0.);
    float light=smoothstep(-.19,.25,dot(sun,outward*inversesqrt(max(1.e-16,dot(outward,outward)))));
    vec3 space=vec3(.004,.008,.021);
    if(moonRadius>0.){
      // The planet hides stars and discs through the same depth test.
      // Outside the atmosphere there is no local horizon cutoff.
      vec3 relative=moonPositionKm-eye*.001;
      float range=length(relative);
      vec3 lunar=relative/range;
      float radius=1737.4/range;
      float cover=length(ray-lunar)-radius;
      space*=smoothstep(-.0005,.0005,cover);
      space+=dayDisplay(nightRadiance(ray,sun,lunar,sunRadius,radius,0.,0.,1.)+
        lunarDiscs(ray,sun,lunar,radius,sunRadius,lunarEclipse,vec3(32.),1.75,moonPositionKm));
    }
    space+=rim*mix(vec3(.024,.09,.19),vec3(.25,.65,1.),light);
    // The day sky has zero weight in orbit. Empty space also has no
    // cloud radiance to tone-map; the stars are already display values.
    vec3 scatter=all(equal(clouds.rgb,vec3(0.)))?vec3(0.):dayDisplay(clouds.rgb);
    c=mix(c,scatter+space*clouds.a,smoothstep(7000.,130000.,clearance));
  }
  gl_FragColor=vec4(c*coverage,coverage);
}`;

export const groundVertex = /* glsl */`
${printGLSL}
#ifdef TREAD
attribute float groveLight;
attribute vec4 treadOffset;
varying float localLight;
#endif
attribute float elevation;
attribute vec4 slopeLevel;
attribute vec4 parent;
attribute vec3 parentSlope;
uniform float fineLevel, blend, clearance;
varying float localGrid;
// A steep coastal triangle may cover only one MSAA sample. At the
// pixel centre its extrapolated height can already be underwater.
// Evaluate the receiver and its lighting on the same covered sample.
centroid varying vec3 vSlope;
centroid varying vec3 site;
centroid varying float h;
#if !defined(MIRROR) && !defined(FOOT) && !defined(RIDGE) && !defined(LAKE) && !defined(LITTORAL)
varying float cloudShade;
${weatherShadowGLSL}
#endif
void main() {
  float weight=slopeLevel.w>fineLevel ? 1. : blend;
  localGrid=step(90.,slopeLevel.w);
  vec4 point=mix(parent,vec4(position,elevation),weight);
  site=point.xyz;
  h=point.w;
  #if !defined(MIRROR) && !defined(FOOT) && !defined(RIDGE) && !defined(LAKE) && !defined(LITTORAL)
    cloudShade=weatherShade(site,h,clearance);
  #endif
  #ifdef TREAD
    float retreat=smoothstep(3.,6.,clearance);
    float depth=sinkAt(site.xz)+retreat*treadOffset.x;
    h-=depth;
    site.y-=depth;
    localLight=groveLight*(1.-(1.-retreat)*treadOffset.w);
  #endif
  #if !defined(MIRROR) && !defined(FOOT) && !defined(RIDGE) && !defined(GLOBE) && !defined(REGIONAL)
  // A submerged receiver several hundred metres down leaves a gap
  // between its silhouette and the sea horizon. Behind the gap even
  // land on the far side of the planet's tangent can become visible.
  // Outside the local wave and shore chart, lift only the raster
  // receiver towards the spherical sea. Keep h for the wet/dry test,
  // bathymetry and absorption. The mask and mixed tiles must agree.
  if(h<0. && cameraPosition.y>=0. && cameraPosition.y<7000.){
    vec2 offset=site.xz-cameraPosition.xz;
    // At low angles a receiver lifted too soon can cross the ray
    // before a nearer bank. Only approach the surface in the outer
    // part of the visible sea, relative to the eye's horizon distance.
    float horizon2=12742000.*max(1.,cameraPosition.y);
    float reach=smoothstep(.16,.64,dot(offset,offset)/horizon2);
    float depth=mix(240.,.025,reach);
    float weight=1.-smoothstep(2000.,7000.,cameraPosition.y);
    float surface=-dot(site.xz,site.xz)/12742000.;
    site.y+=max(0.,surface-depth-site.y)*weight;
  }
  #endif
  vSlope=mix(parentSlope,slopeLevel.xyz,weight);
  #ifdef TREAD
    vSlope.xz-=retreat*treadOffset.yz;
  #endif
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;

// Above this altitude the local surface has exactly zero weight.
// The same threshold selects the material on the CPU.
export const regionalFloor=155000;
export const groundFragment = air+/* glsl */`
${printGLSL}
${farPrintGLSL}
#ifdef TREAD
varying float localLight;
#endif
uniform vec3 treadChart;
#if !defined(MIRROR) && !defined(FOOT) && !defined(RIDGE) && !defined(LAKE) && !defined(LITTORAL)
varying float cloudShade;
#endif
varying float localGrid;
#if defined(LITTORAL) && !defined(WIND_ONLY)
uniform sampler2D shoreWater;
uniform vec3 shoreChart;
vec4 strand(vec2 uv){
  vec4 s=texture2D(shoreWater,uv);
  return vec4((s.r*255.-52.)/1200.,(s.g*255.-128.)/600.,s.ba);
}
float headAt(vec2 uv){
  vec4 layer=strand(uv);
  return layer.x+layer.y;
}
#endif
#ifdef GLOBE
uniform samplerCube planetMap;
#endif
uniform sampler2D groveShadow;
${sunMapGLSL}
${bodyShadow}
#ifndef MIRROR
uniform sampler2D bathymetry;
#if !defined(WIND_ONLY) && (defined(LAKE) || defined(LITTORAL))
${causticLight}
uniform float focusStrength;
#endif
uniform vec3 waterSpans;
#endif
centroid varying vec3 vSlope;
centroid varying vec3 site;
centroid varying float h;

uniform sampler2D rockFace,facet;
uniform highp sampler2DArray pathMask;
uniform float facetScale;
${lakeSurface}
${sedimentGLSL}
#ifndef LAKE
${forestWeightGLSL}
${stoneGLSL}

#ifndef RIDGE
${fallenGLSL}
// What lies there of layer kind, turned another way every half metre so
// that it nowhere comes again: of the three pieces that meet, the one that
// is higher covers the other two. lean: which way that looks.
vec4 strewn(vec2 p,mat2 dp,float kind,out vec2 lean){
  const float wide=${(1.2).toFixed(1)};
  vec2 s=p/.62,q=vec2(s.x-.57735*s.y,1.1547*s.y),f=fract(q);
  ivec2 cell=ivec2(floor(q));
  bool over=f.x+f.y>1.;
  vec3 share=over?vec3(1.-f.y,1.-f.x,f.x+f.y-1.):vec3(f.x,f.y,1.-f.x-f.y);
  vec4 sum=vec4(0.);
  lean=vec2(0.);
  float all=0.;
  for(int k=0;k<3;k++){
    ivec2 corner=k==0?ivec2(1,0):k==1?ivec2(0,1):over?ivec2(1,1):ivec2(0,0);
    float w=share[k];
    if(w<.03)continue;
    uvec3 h=depositHash(ivec3(cell+corner,int(kind)));
    vec3 r=vec3(h>>9u)*(1./8388608.);
    float a=6.2832*r.x;
    mat2 turn=mat2(cos(a),-sin(a),sin(a),cos(a));
    vec4 one=textureGrad(minerals,vec3(turn*p/wide+r.yz,kind),turn*dp[0]/wide,turn*dp[1]/wide);
    w*=w;w*=w*(.02+one.b*one.b*one.b);
    sum+=w*one;all+=w;
    lean+=w*((one.rg*2.-1.)*turn);
  }
  lean/=max(1e-6,all);
  return sum/max(1e-6,all);
}

// The low-frequency mask is tied to the trail, not to the pixel grid.
// Its independent channels warp and rotate the two mineral samples.
// Separate lobes keep pale rock chips visible on compacted dark earth.
vec3 verge(vec2 p,vec3 n,vec3 eye,vec3 contact,float shade,vec4 light,SnowField snowData) {
  vec3 face=n;
  vec4 patchiness=texture(pathMask,vec3(p/64.+.5,0.));
  vec2 noise=patchiness.rg-.5;
  float path=patchiness.b*(1.-smoothstep(${districtSite?'(p.y>0.?30.:27.)':'27.'},32.,max(abs(p.x),abs(p.y))));
  // Shift each scale in its own direction. Drift is smooth in world
  // space, so moving across the tile boundary never swaps a sample.
  float drift=patchiness.a-.5;
  vec2 bend=drift*vec2(1.14,.42-1.37*drift);
  vec2 offset=p+.63*bend.yx+.064*noise;
  mat2 dp=mat2(pixelGround.dx.xz,pixelGround.dy.xz);
  mat2 twist=mat2(.8,.6,-.6,.8);
  vec4 chips=textureGrad(minerals,vec3(offset/4.15,0.),dp[0]/4.15,dp[1]/4.15);
  vec4 dust=textureGrad(minerals,vec3(twist*(p-.53*bend+.049*noise)/1.69,0.),
                        twist*dp[0]/1.69,twist*dp[1]/1.69);
  float stony=clamp(.65+.9*noise.x+.52*noise.y,.24,.98);
  vec4 material=mix(dust,chips,stony);
  float grit=material.r-.5;
  float gravel=material.g-.47;
  float stems=material.b-.5;
  float waterline=smoothstep(.22,2.1,h+.39*noise.x+.23*grit);
  float seam=smoothstep(.11,.68,path+.47*grit+.29*(dust.a-.5));
  vec3 groundUp=planetBasis*normalize(site+vec3(0.,R,0.));
  vec3 climate=climateBands(groundUp);
  float vegetated=waterline*(1.-seam);
  // A washed bank or compact trail has neither litter nor regional
  // pigment. The grain reads and relief derivatives still span the quad.
  float sprouts=0.,aridity=0.;
  Habitat understory;
  if(vegetated>0.){
    understory=forestHabitat(groundUp,planetBasis*face,h,patchiness.g,climate);
    sprouts=vegetated*understory.pasture;
    aridity=understory.aridity;
  }
  float tint=sat(.495+.495*noise.x-.692*noise.y);
  vec3 clay=mix(vec3(.322,.27,.207),vec3(.566,.481,.376),tint);
  clay=mix(clay,vec3(.375,.372,.356),max(0.,gravel)*1.7);
  clay+=vec3(.06,.018,-.04)*max(0.,-gravel);
  float aggregate=smoothstep(.22,.69,patchiness.r-.25*noise.y);
  clay*=.99+mix(.44,.8,aggregate)*grit+.49*(dust.r-.5)+.17*(chips.a-.5)+.31*noise.x;
  clay+=vec3(.068,.063,.050)*seam*(1.-aggregate);
  // Keep the ecotone fixed to the site while the camera moves. Let the
  // ground carry the shapes of the plants once individual blades resolve
  // to less than a pixel. Fine gravel and the larger fans share lighting.
  float groundDistance=distance(cameraPosition,site);
  float distanceFade=smoothstep(17.,62.,groundDistance);
  vec4 bed=grainSample(mat2(.28,.96,-.96,.28)*(p-.83*bend.yx+.14*noise)/20.3);
  float bank=(1.-waterline)*(.4+.6*aggregate);
  // Dry pockets expose the bed of coarse grains between windblown fines.
  float gravelBed=aridity*vegetated*smoothstep(.22,.75,bed.g+.28*noise.x);
  float debris=mix(.13+.28*aggregate,.87,max(bank,gravelBed));
  float shingle=smoothstep(.52,.89,bed.g)*debris;
  clay=mix(clay,vec3(.39,.375,.345),shingle);
  clay*=1.+debris*(.85*(bed.r-.5)+.39*(bed.a-.5));
  vec3 fall=vec3(0.);
  if(distanceFade>0.) {
    // Leaf litter and grass clearings extend beyond the tuft geometry.
    vec4 heath=texture2D(field,(p+2.6*bend)/105.);
    vec4 needles=texture2D(field,(p+3.8*(heath.ab-.5)-bend)/14.);
    fall=mix(vec3(.128,.155,.067),vec3(.425,.44,.199),sat(.75*heath.a+.45*heath.b-.045));
    vec2 tuft=texture(pathMask,vec3(mat2(.6,-.8,.8,.6)*p/26.+heath.ba*.04,0.)).rg-.5;
    float nest=sat(.5+1.23*tuft.x+.54*noise.y+.66*(needles.a-.5));
    fall=mix(fall,vec3(.347,.284,.163),.48*smoothstep(.36,.79,nest)*sat(.49+tuft.y*2.));
    fall*=.48+.65*needles.b+.20*needles.a+.33*(heath.g-.5)+.26*nest
        +.56*tuft.y+.59*(bed.b-.5)+.36*(bed.r-.5);
    clay*=1.+distanceFade*(.44*(heath.a-.5)+.57*(needles.a-.5));
  }
  vec2 stones=vec2(0.);
  vec3 scan=vec3(0.);
  // Fully vegetated pixels still receive the filtered normal but the
  // mineral pigment has zero weight, including in the wash zone.
  if(groundDistance<67.)scan=groundScan(p,dp,true,sprouts<1.,stones);
  float exposed=(1.-smoothstep(27.,67.,groundDistance))*(.4+.54*aggregate);
  clay=mix(clay,scan*vec3(.92,.97,1.04)*(.91+.24*noise.y+.17*grit),exposed);
  vec3 soil=clay;
  if(vegetated>0.){
    vec3 litter=mix(vec3(.115,.186,.08),vec3(.352,.397,.183),patchiness.r);
    litter=mix(litter,vec3(.396,.341,.228),smoothstep(.52,.98,patchiness.g+.29*stems));
    litter*=.96+.96*stems+.68*(dust.b-.5)+.51*grit+.26*noise.y;
    if(distanceFade>0.)litter=mix(litter,fall,distanceFade);
    // Follow the same dry clearings, mossy slopes and broadleaf pockets
    // as the canopy. Keep the mineral trail and the wash zone intact.
    float moss=smoothstep(.21,.59,understory.damp);
    vec3 mulch=mix(vec3(1.22,.93,.74),vec3(.72,.93,.82),moss);
    mulch+=understory.vigor*vec3(.16,.04,-.04)*understory.leaf;
    litter*=mix(vec3(1.),mulch,smoothstep(1.4,6.,h));
    // Drought exposes the fine gravel between tufts. Preserve the mineral
    // scan there and carry the regional soil tint up to the nearest blades.
    soil=mix(clay,litter,sprouts);
    soil=mix(soil,soilPigment(soil,understory),vegetated);
    soil=mix(soil,clay*(.75+.48*grit),.53*gravelBed);
  }
  // Leaves and needles over it, as crates/flora has let them fall: thin
  // at the edge of a wood, where the soil comes through first where they
  // lie low, and thick under its crowns.
  float fallen=0.;
  vec2 lying=vec2(0.);
  float outside=max(abs(p.x),abs(p.y));
  if(vegetated>.02&&outside<500.){
    vec2 much=texture(pathMask,vec3(p/1024.+.5,3.)).rg*(1.-smoothstep(420.,500.,outside));
    // Moss on what they leave free, where it is damp.
    float open=0.;
    much*=smoothstep(0.,.35,vegetated)*(1.-.55*smoothstep(.55,.95,patchiness.g+.4*stems));
    vec3 cover=vec3(0.);
    float top=0.;
    for(int kind=0;kind<2;kind++){
      float there=much[kind];
      if(there<.02)continue;
      vec2 lean;
      vec4 one=strewn(p,dp,3.+float(kind),lean);
      float own=smoothstep(-.10,.14,there*1.30-.86+.62*(one.b-.34)+.24*noise.x);
      // Beech leaves lie on the needles, unless there are few.
      own*=1.-(kind==1?.82*fallen:0.);
      cover+=own*fallenColour(float(kind),one.a);lying+=own*lean;fallen+=own;
    }
    open=smoothstep(.05,.4,vegetated)*smoothstep(.12,.45,understory.damp)*(1.-min(1.,fallen))*(1.-smoothstep(35.,70.,groundDistance));
    if(open>.02){
      vec2 lean;
      vec4 one=strewn(p,dp,5.,lean);
      float own=open*smoothstep(-.25,.10,one.b-.30+.8*noise.y+.5*(patchiness.r-.5));
      cover+=own*fallenColour(2.,one.a)*mix(vec3(1.),vec3(1.35,1.22,.9),patchiness.r);lying+=own*lean;fallen+=own;
    }
    if(fallen>0.){
      cover/=fallen;lying/=fallen;fallen=min(1.,fallen);
      soil=mix(soil,pow(cover,vec3(1./2.2)),fallen);
      sprouts=max(sprouts,fallen);
    }
  }
  // The mineral alpha channel carries height, independent of tint.
  // Differentiate the filtered height in the tangent plane. Subpixel
  // stones naturally lose their specular sparkle under minification.
  vec3 dx=pixelGround.dx,dy=pixelGround.dy;
  vec3 u=cross(dy,n),v=cross(n,dx);
  float gritWeight=detailWeight(pixelGround.span,width_gravel);
  float fibreWeight=detailWeight(pixelGround.span,width_fibres);
  float relief=material.a*.0024+.014*debris*(bed.a-.5);
  // Frayed dry stems and soil grains have different aspect ratios.
  // Return the mean reflected light when neither is resolved.
  soil*=1.+sprouts*fibreWeight*(.46*(dust.b-.5)+.19*stems);
  float det=dot(dx,u);
  vec3 gradient=(u*dFdx(relief)+v*dFdy(relief))*sign(det)/max(1e-8,abs(det));
  vec3 chipsNormal=vec3(2.*stones,0.).xzy;
  n=normalize(n-gradient*gritWeight*(1.-.7*sprouts)+(chipsNormal-n*dot(chipsNormal,n))*exposed*(1.-.92*sprouts));
  if(fallen>0.)n=normalize(n+1.15*fallen*(vec3(lying.x,0.,lying.y)-face*dot(vec3(lying.x,0.,lying.y),face)));
  float sand=0.;
  #ifdef LITTORAL
    // Graded sand in the wash zone. Keep individual gravel inclusions
    // but do not give fine grains the relief of the inland scree.
    sand=(1.-smoothstep(.06,.57,h+.065*grit))*(1.-smoothstep(.21,.56,-h))
        *(1.-smoothstep(80.,160.,length(p-cameraPosition.xz)));
    // Blend in the bank pigment as it resolves instead of changing
    // colour at the first pixel below the old 2 km handoff.
    #ifdef WIND_ONLY
      sand*=1.-smoothstep(2000.,3000.,clearance);
    #endif
    vec3 quartz=vec3(.592,.519,.422)*(.98+.25*noise.x+.44*grit+.29*(dust.r-.5));
    quartz=mix(quartz,scan,(.23+.54*shingle)*(1.-smoothstep(27.,67.,groundDistance)));
    soil=mix(soil,quartz,sand);
    // Smooth individual grains, retaining the pressure-induced
    // normal of the displaced bed at the edges of a shoe.
    n=normalize(mix(n,face,.74*sand*(1.-shingle)));
  #endif
  vec3 vis=light.rgb;
  // Capillary uptake darkens the porous grains. It does not create an
  // air/water interface across a metre-wide contour of the bank. Free
  // swash and the draining film are resolved once, below, from strand().
  float hollow=clamp(1.-mix(material.a,bed.a,.28),0.,1.);
  float mineral=1.-sprouts;
  float wick=mineral*(1.-smoothstep(.015,.39,h+.106*grit+.18*noise.x))*(.64+.36*hollow);
  vec4 runoff=filmAt(debris,face.y);
  float mm=runoff.r,glaze=runoff.a;
  vec2 rain=retainedRain(light.a,mineral,hollow,mm);
  rain.x=max(wick,rain.x);
  // Pore closure exposes damp grains and polishes the compressed
  // floor. Uplifted grains outside the tread remain loose and dry.
  float packedBed=contact.z*(2.-contact.z)*mineral;
  rain.x+=(1.-rain.x)*packedBed*(.18+.47*wick);
  soil*=1.-packedBed*vec3(.113,.128,.139);
  float puddle=mineral*filmArea(mm,glaze,hollow,face.y,runoff.gb);
  rain.y*=puddle;
  // Mix the dry response first. Porous sand wicks water into the
  // grains. Only connected pools carry a smooth water reflection.
  float porous=mix(${surfaces.soil.roughness},${surfaces.sand.roughness},sand);
  float bareRoughness=mix(porous,${surfaces.rock.roughness},shingle);
  float dry=mix(bareRoughness,${surfaces.vegetation.roughness},sprouts);
  float roughness=mix(dry-(.10+.04*shingle)*rain.x-.072*packedBed,.46,puddle);
  float film=mix(.046,.11+.11*shingle,mineral)+(.10-.06*sand)*rain.x+.41*puddle;
  // The FOOT pass can be inside the polar cap even at sea level. Cover
  // the exposed soil after the wet sand pass, just like exposed rock.
  vec3 up=normalize(site+vec3(0.,R,0.)),geographic=planetBasis*up;
  vec3 ground=dayDielectric(rainAlbedo(soil,rain),n,eye,roughness,
      groundVisibility(vis,shade,contact.y),film,mix(.035,.0204,puddle));
  ground=filmLight(ground,n,face,eye,mm*mineral,glaze*mineral,puddle,vis.g*shade,runoff.gb);
  float snow=max(polarSnow(geographic,h),dusting(face.y,hollow));
  if(snow>0.){
    vec3 catchment=normalize(vSlope);
    float pitch=dot(catchment,up);
    float lee=dot(planetBasis*catchment,cross(snowAxis,geographic));
    snow*=snowLedge(pitch,pitch,0.,lee);
    ground=mix(ground,snowLight(snowSurface(snowData,face),eye,face,vis,contact),snow);
  }
  return ground;
}
#endif

vec3 shore(vec3 n,vec2 p,vec3 eye) {
  float r=length(p),rangeToEye=distance(site,cameraPosition);
  float high=max(smoothstep(52.,164.,r)*smoothstep(.0,4.,h),smoothstep(600.,1350.,h));
  high=max(high,smoothstep(310.,510.,r));
  // Resolve soil under distant observers as well as at the landing
  // site. Preserve cliff and alpine rock on steep or high ground.
  float meadow=smoothstep(.56,.93,n.y)*(1.-smoothstep(600.,1350.,h));
  high*=1.-meadow*(1.-smoothstep(20.,90.,rangeToEye));
  // The clearing material only represents nearby ground. At altitude
  // the terrain below the eye must use the same biome as its neighbours.
  high=max(high,smoothstep(104.,276.,rangeToEye)*smoothstep(.0,4.,h));
  high=max(high,smoothstep(740.,1008.,h));
  float shade=1.;
  float trees=forestWeight(site);
  float canopy=1.;
  #ifndef FOOT
  float regional=(1.-smoothstep(110.,310.,clearance))*(1.-trees)*(1.-smoothstep(3570.,4090.,r));
  if(regional>0.)canopy=mix(1.,texture(pathMask,vec3(p/8192.+.5,2.)).g,regional);
  #endif
  if(trees>0.&&r<512.)canopy*=mix(1.,texture(pathMask,vec3(p/1024.+.5,2.)).r,trees);
  #ifdef TREAD
    shade*=localLight;
  #else
    if(r<58.&&clearance<${groveFar}.)shade*=mix(1.,texture2D(groveShadow,(p+vec2(32.,48.))/vec2(64.,80.)).r,
      1.-smoothstep(${groveNear}.,${groveFar}.,clearance));
  #endif
  #if defined(WIND_ONLY) && !defined(WALKER)
    const float body=0.;
  #else
    float body=swimmerShadow(p,h);
  #endif
  float compression=0.,block=0.;
  float depth=printDepth(site.xz);
  if(abs(depth)>.0001){
    // Probe the lip facing the sun. A heel cavity can lose direct
    // illumination while still receiving broad blue skylight.
    vec2 dx=vec2(.01172,0.);
    vec2 slope=vec2(printDepth(site.xz+dx)-printDepth(site.xz-dx),
                    printDepth(site.xz+dx.yx)-printDepth(site.xz-dx.yx));
    vec2 beam=sun.xz/max(sun.y,.12);
    float horizon=max(depth-printDepth(site.xz+.012*beam)-.012,
                      depth-printDepth(site.xz+.029*beam)-.029);
    block=smoothstep(-.008,.012,horizon);
    compression=1.-exp(-34.*max(0.,depth));
    n=normalize(n+vec3(slope.x,0.,slope.y)*38.);
  }
  vec3 contact=vec3(shade*shade*(1.-body)*(1.-block),
        (1.-.24*compression)*(1.-.15*body)*(.64+.36*shade),compression);
  shade*=1.-.63*body;
  shade=shade*shade*(1.-.48*compression);
  vec4 light=terrainExposure(p);
  // Tree shadows attenuate direct sunlight. Skylight still reaches the
  // forest floor through gaps between the crowns.
  vec3 geographic=planetBasis*normalize(site+vec3(0.,R,0.));
  float snowBelt=max(smoothstep(740.,1008.,h-snowlineLift(geographic)),polarSnow(geographic,h));
  light.rgb=reliefLight(light.rgb,dot(n,sun),sun.y,snowBelt);
  // Under the trees around the eye, the spots of sun between their
  // leaves. Their crowns hold back the sky as before.
  vec2 spots=throughTrees(site,.10,.11);
  light.rgb=groundVisibility(light.rgb,mix(canopy*canopy,spots.x,spots.y),.80+.20*canopy);
  // Match the original selection of each material. A polar soil pixel
  // also satisfies the rock cap test, but low latitudes need no samples
  // on a pure grass pixel, even above the mountain snowline.
  #ifdef FOOT
    bool sampleSnow=polarSnow(geographic,h)>0.;
  #elif defined(RIDGE)
    bool sampleSnow=h+.5*fwidth(h)>300.||dot(geographic,snowAxis)>.62;
  #else
    bool sampleSnow=high>0.?h+.5*fwidth(h)>300.||dot(geographic,snowAxis)>.62:
      polarSnow(geographic,h)>0.;
  #endif
  SnowField snowData=bareSnowField();
  if(sampleSnow||freshSnow.x>.0)snowData=snowField(p);
  vec3 c=vec3(0.);
  #ifdef FOOT
    c=verge(p,n,eye,contact,shade,light,snowData);
  #elif defined(RIDGE)
    c=stone(n,p,eye,contact,shade,light,snowData);
  #else
    if(high<1.)c=verge(p,n,eye,contact,shade,light,snowData);
    if(high>0.)c=mix(c,stone(n,p,eye,contact,shade,light,snowData),high);
  #endif
  return c;
}
#endif

#if !defined(MIRROR) && !defined(FOOT) && !defined(RIDGE)
${lakeOptics}
// The local water and orbital pass share one slope integration. Compute
// it before branching on the shoreline so a dry lane has valid gradients.
vec3 seaState=vec3(1.,0.,0.);
float integratedSea=0.;
vec3 lunarSea=vec3(0.);
uniform float moonTransmission;
${moonGlitterGLSL}
#if !defined(WIND_ONLY) && (defined(LAKE) || defined(LITTORAL))
${transmissionGLSL}
#endif
#ifdef OCEAN_SURFACE
uniform float oceanLevel;
#endif
vec3 inlet(vec2 p,vec3 ray,vec4 sheet,float weight,vec3 shoreColour,out vec4 bankLight) {
  mat2 dp;
  vec4 wake;
  float broken,crest;
  vec3 n=waterFacet(p,ray,dp,wake,broken,crest);
  #if defined(LITTORAL) && !defined(WIND_ONLY)
    if(weight>0.){
      // A tongue of water running up the sand has its own surface
      // gradient. Deep-water normals would reflect through dry sand.
      vec2 uv=(site.xz-shoreChart.xy)*shoreChart.z+.5;
      vec2 texel=vec2(1./float(textureSize(shoreWater,0).x),0.);
      vec2 grad=vec2(headAt(uv-texel)-headAt(uv+texel),headAt(uv-texel.yx)-headAt(uv+texel.yx));
      grad*=.5*shoreChart.z/texel.x;
      // The leading few millimetres curve down around exposed grains.
      // Broader ripples lose amplitude with the diminishing water column.
      float lip=1.-smoothstep(.001,.008,sheet.x);
      grad+=lip*.72*vSlope.xz;
      n=normalize(mix(n,vec3(grad.x,1.,grad.y),weight*(1.-.36*smoothstep(.002,.063,sheet.x))));
    }
  #endif
  float facing=sat(dot(n,-ray));
  // Unpolarised air-to-water reflection, including the rapid change
  // of reflected sky coverage on the shoulders of a steep ripple.
  float transmitted=sqrt(1.-(1.-facing*facing)/1.777);
  float rs=(facing-1.333*transmitted)/(facing+1.333*transmitted);
  float rp=(1.333*facing-transmitted)/(1.333*facing+transmitted);
  float fresnel=.5*(rs*rs+rp*rp);
  vec3 r=reflect(ray,n);
  // A facet facing away at grazing incidence cannot show the underside
  // of the lake. Bound its outgoing angle by the undisturbed horizon.
  r.y=max(r.y,-.35*ray.y);
  r=normalize(r);
  // Sample the submerged terrain vertically, then correct the first hit
  // along the refracted ray. Avoid dragging a remote slope underneath the
  // viewer at grazing incidence. No repeated colour field in deep water.
  float depth=dayBedDepth(bathymetry,p,dp,waterSpans,max(0.,-h));
  vec3 deep=vec3(.0026,.051,.072);
  vec3 water=deep;
  if(depth<55.){
    vec3 sub=refract(ray,n,1./1.333);
    vec2 offset=sub.xz/max(.36,-sub.y);
    // Signed dry-cell extrapolation is useful for coverage, but cannot
    // define negative optical depth or reverse the bed clamp bounds.
    depth=max(0.,mix(max(0.,depth+wake.z),sheet.x,weight));
    // Inside the solved shore sheet, or beyond the optical depth fade,
    // the second bathymetry lookup has exactly zero weight.
    float keepDepth=max(weight,smoothstep(12.,38.,depth));
    if(keepDepth<1.){
      float corrected=dayBedDepth(bathymetry,p+offset*depth,dp,waterSpans,depth);
      depth=mix(clamp(corrected,.55*depth,1.8*depth),depth,keepDepth);
    }
    vec2 hit=p+offset*depth;
    vec3 bed=vec3(.073,.108,.107);
    if(depth<12.){
      // Follow the refracted ray into the hollow before evaluating
      // sediment, shadows and caustics. The shore sheet already measures
      // its depth from displaced ground.
      float cut=printDepth(hit);
      if(abs(cut)>.0001){
        depth=max(0.,depth+cut*(1.-weight));
        hit=p+offset*depth;
        cut=printDepth(hit);
      }
      vec4 depositBed=sedimentBars(hit,dp,field);
      vec2 bars=depositBed.ba-.5;
      vec2 unusedSlope;
      vec3 gravel=sediment(hit,dp*(1.+.52*broken),false,unusedSlope);
      float fine;
      gravel=bedSediment(hit,dp,depositBed,gravel,depth,cut,fine);
      float seams=1.+(.45*bars.x+.34*bars.y)*(1.-fine);
      if(abs(cut)>.0001){
        vec3 face=vec3(0.,1.,0.);
        float transmission=bedImprint(hit,cut,face);
        vec3 light=-refract(-sun,vec3(0.,1.,0.),1./1.333);
        float diffuse=max(.0,dot(face,light))/max(.6,light.y);
        gravel*=transmission*mix(1.,diffuse,.72*smoothstep(.0,.18,sun.y));
      }
      bed=mix((.013+gravel)*vec3(.61,.72,.74)*seams,bed,smoothstep(3.,12.,depth));
    }
    // Two optical paths. Attenuate the incoming solar beam independently
    // of the return path through the water, especially in the red band.
    vec3 sigma=vec3(.36,.096,.112);
    float sunPath=depth*inversesqrt(1.-(1.-sun.y*sun.y)/1.777);
    vec3 bottom=bed*exp(-sigma*sunPath);
    #if !defined(WIND_ONLY) || defined(WALKER) || defined(LAKE)
      bottom*=1.-.76*waterShadow(hit,-depth);
    #endif
    #if !defined(WIND_ONLY) && (defined(LAKE) || defined(LITTORAL))
      // Only direct sunlight focuses. Use the same receiver and solar
      // projection as the underwater view, at the refracted bed hit.
      if(focusStrength>0. && depth<18.)bottom*=mix(1.,focusedSun(vec3(hit.x,-depth,hit.y)),.63*focusStrength);
    #endif
    water=daySubmerged(bottom,deep+vec3(.002,.024,.016)*exp(-depth*.044),sigma,depth,facing);
    water=mix(water,deep,smoothstep(34.,55.,depth));
  }
  water*=dayFill(sun.y);
  vec3 reflection;
  float planar=1.-smoothstep(500.,950.,clearance);
  vec4 tap=vec4(0.);
  if(planar>0.) {
    // A perturbed ray starts at the water hit, not the virtual eye.
    // Reproject against the distance to the smooth surface's reflected
    // receiver. Near a bank a small normal change must not look through
    // the ground below the far shoreline into the sky behind it.
    vec3 hit=vec3(p.x-cameraPosition.x,cameraPosition.y,p.y-cameraPosition.z);
    #ifdef OCEAN_SURFACE
      // Mirror eye at 2*level-eye.y. A high face can be metres above
      // the tangent plane and must reproject from its own elevation.
      hit.y+=wake.z-2.*oceanLevel;
    #endif
    vec2 flatUV=gl_FragCoord.xy/size;
    // Sample one texel into the bank. At grazing incidence the
    // unshifted texel may still belong to the clipped lake bed.
    flatUV.y=1.-flatUV.y+1./float(textureSize(mirror,0).y);
    float invD=max(0.,textureLod(mirror,flatUV,0.).a-1.)/8.;
    vec3 reflectedDir=normalize(r*max(0.,1.-invD*length(hit))+hit*invD);
    tap=bankSample(reflectedDir,sqrt(max(dot(dp[0],dp[0]),dot(dp[1],dp[1]))),length(hit));
    #ifdef OCEAN_SURFACE
      // A distant crest cannot carry an image of the swimmer behind
      // it. Reject mirror hits outside the reflected ray's body volume.
      if(actor.w>0.){
        vec3 delta=vec3(actor.x-p.x,actor.z+1.16-wake.z,actor.y-p.y);
        float miss=length(delta-r*max(0.,dot(delta,r)));
        tap=mix(tap,vec4(0.,0.,0.,1.),smoothstep(.85,1.35,miss));
      }
    #endif
  }
  // Both the edge of the mirror and its altitude blend use the same
  // reflected sky. Keep the two mixes in order and sample the sky once.
  vec3 sky=vec3(0.);
  // Fade both discs as the slope distribution takes over. The fallback
  // sky must also respect clouds along the incoming lunar path.
  if(tap.a>0.||planar<1.)sky=daySky(r,1.-integratedSea,(1.-integratedSea)*moonTransmission);
  vec3 bank=tap.rgb+sky*tap.a;
  reflection=planar==1.?bank:mix(sky,bank,planar);
  // Neighbouring lanes on the bank may not enter inlet(). Using
  // implicit derivatives of the displaced water point there produced
  // a different shadow mip even when rendering the exact same frame.
  mat2 shadowAxes=mat2(axis.x,-axis.y,axis.y,axis.x);
  vec2 chart=shadowAxes*(p-dayCenter);
  mat2 footprint=shadowAxes*dp;
  vec3 vis=mix(textureGrad(lightMap,chart+.5,footprint[0],footprint[1]).rgb,
               vec3(1.,1.,0.),smoothstep(.415,.5,max(abs(chart.x),abs(chart.y))));
  vec3 waterLight=mix(vec3(.26,.39,.61)*vis.g,vec3(1.),vis.r);
  water*=waterLight;
  #ifdef OCEAN_SURFACE
    // Light enters the steep face of a crest, while less sky reaches
    // the hollow behind it. Resolve the long wave separately from its
    // short reflecting facets so whitewater keeps the trough's relief.
    float gale=smoothstep(.78,1.68,oceanParams.w)*oceanEnvelope(p);
    vec3 face=normalize(vec3(oceanFace.x,1.,oceanFace.y));
    float exposure=clamp(.65+2.7*oceanFace.z+1.6*dot(face.xz,sun.xz),.19,1.46);
    water*=mix(1.,exposure,gale);
    float rim=smoothstep(.01,.29,oceanFace.z);
    float throughWave=.37+.63*max(0.,dot(ray.xz,sun.xz));
    water+=dayFill(sun.y)*waterLight*(vec3(.008,.102,.107)*rim*throughWave*gale
           +vec3(.038,.148,.143)*oceanAir.y);
  #endif
  // A millimetre of water sits on the same sand as the retreating
  // edge. Expose the local material continuously through the thin film.
  water=mix(water,shoreColour,weight*(1.-smoothstep(.0,.09,sheet.x)));
  float bodyCoverage=0.;
  #if !defined(WIND_ONLY) && (defined(LAKE) || defined(LITTORAL))
    if(traceSwimmer&&distance(p,actor.xy)<2.4)
      water=throughSwimmer(water,p,ray,n,facing,wake,waterLight,bodyCoverage);
  #endif
  vec3 c=mix(water,reflection,fresnel);
  float glint=pow(max(0.,dot(r,sun)),1650.);
  if(broken>.02){
    // A distribution of unresolved facets broadens the solar glint
    // around the resolved normal. Integrate GGX with Smith masking.
    vec3 halfVector=normalize(sun-ray);
    float nh=max(0.,dot(n,halfVector)),nl=max(0.,dot(n,sun));
    float a=.028+.039*broken+.081*crest;
    float a2=a*a,d=nh*nh*(a2-1.)+1.;
    float visibility=.5/max(.001,nl*sqrt(facing*facing*(1.-a2)+a2)
                                    +facing*sqrt(nl*nl*(1.-a2)+a2));
    float specular=dayFresnel(dot(halfVector,sun),.0204)*a2*visibility*nl/(d*d);
    // The mirror already contains the direct solar disc. Add
    // only its unresolved fraction, avoiding a second sun in the wake.
    glint=mix(glint,min(1.7,.063*specular),.78*smoothstep(.02,.85,broken));
  }
  // At altitude the specular lobe represents all unresolved crests,
  // including the solar disc that was removed from the sky sample.
  glint=mix(glint,.33*seaState.y,integratedSea);
  c+=dayBeam*glint*vis.r;
  vec3 lunarPath=vec3(0.);
  if(integratedSea<1.&&moonlight>0.&&moonDirection.y>0.){
    float wind=oceanParams.x>0.?oceanParams.w:1.;
    float span=sqrt(max(dot(dp[0],dp[0]),dot(dp[1],dp[1])));
    float rough=lunarSlope(wind,span,broken);
    lunarPath=dayLunarTint()*(moonlight*moonTransmission*vis.g*waterGlint(n,ray,moonDirection,facing,rough));
  }
  c+=mix(lunarPath,lunarSea,integratedSea);
  // Only short, fast, shallow flows can whiten along the sand.
  float foam=0.;
  #if defined(LITTORAL) && !defined(WIND_ONLY)
    if(weight>0.){
      // Patchy microbubble coverage only where air actually arrived.
      float pores=grainSample(p/2.35).b;
      foam=weight*sheet.w*(.14+.68*smoothstep(.41,.69,pores+.15*sheet.w));
    }
  #endif
  // Diffuse return from entrained air *below* the interface. Individual
  // surface bubbles are carried by the flow, never stamped from rippleMap.
  c+=bubbleLight(wake.a,facing,vis.r)*dayFill(sun.y);
  // Surface whitewater masks the reflection, unlike submerged bubbles.
  if(crest>.0001){
    vec3 scatter=dayAmbient(n,vis)+dayBeam*vis.r*max(0.,dot(n,sun));
    #ifdef OCEAN_SURFACE
      scatter*=mix(.34,.72,smoothstep(.19,1.26,exposure));
    #endif
    c=mix(c,scatter*vec3(.69,.78,.79),min(.91,crest));
  }
  #ifndef WIND_ONLY
  if(inspectWaves){
    bankLight=vec4(0.);
    return mix(c,waveDisplay(p),mix(inspectRipples?.69:.91,.42,bodyCoverage));
  }
  #endif
  // Virtual-eye radiance already travelled the *whole* optical path.
  // Apply the foreground air to the remaining light just once.
  bankLight=vec4(bank,1.)*(planar*fresnel*(1.-foam)*(1.-min(.91,crest)));
  return mix(c,vec3(.78,.854,.82),foam);
}
#endif

void main(){
  #ifndef LAKE
    pixelGround=surfacePixel(site);
  #endif
  #if !defined(MIRROR) && defined(SOFTWARE_CUT)
    vec2 gap=abs(site.xz-treadChart.xy);
    if(localGrid<.5&&max(gap.x,gap.y)<treadChart.z)discard;
  #endif
  vec3 ray=site-cameraPosition;
  float d=length(ray);
  ray/=d;
  vec3 n=normalize(vSlope);
  vec3 up=normalize(site+vec3(0.,R,0.));
  vec2 p=site.xz*2./(1.+up.y);
  #if !defined(MIRROR) && !defined(FOOT) && !defined(RIDGE) && !defined(LAKE)
  // Project the pixel centre onto the interpolated altitude. Interpolating
  // large XZ directly introduces a small UV drift when one triangle becomes
  // four, even at the exact same elevation and camera pose.
  if(clearance>2000.) {
    vec2 uv=2.*gl_FragCoord.xy/size-1.;
    vec3 beam=vec3(uv.x/projectionMatrix[0][0],uv.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix);
    float lock=smoothstep(2000.,9000.,clearance)*smoothstep(.15,.38,-beam.y);
    vec2 footprint=cameraPosition.xz+beam.xz*((cameraPosition.y-site.y)/max(.15,-beam.y));
    p=mix(p,footprint*2./(1.+up.y),lock);
  }
  #endif
  #if defined(FOOT) || defined(RIDGE) || defined(LAKE)
    const float overhead=0.;
  #else
    float overhead=smoothstep(12500.,${regionalFloor}.,clearance);
  #endif
  vec3 c=vec3(0.);
  vec4 layer=vec4(0.,0.,0.,1.);
  #if !defined(MIRROR) && !defined(FOOT) && !defined(RIDGE) && !defined(LAKE) && !defined(LITTORAL)
    vec2 screen=2.*gl_FragCoord.xy/size-1.;
    vec3 column=normalize(vec3(screen.x/projectionMatrix[0][0],screen.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix));
    // Peaks entering a cloud need a shorter ray than the sky.
    if(h>cloudFloor || !projectedClouds)layer=cloudLayer(column,d);
    else layer=projectedLayer(gl_FragCoord.xy/size);
    #ifdef GLOBE
      // Cast the same ray as pickLocation. Normalizing a newly inserted
      // mid-edge vertex here would change the surface under the texel
      // before the mesh had even started to morph.
      float world=smoothstep(1500000.,4700000.,clearance);
      vec2 uv=2.*gl_FragCoord.xy/size-1.;
      vec3 beam=normalize(vec3(uv.x/projectionMatrix[0][0],uv.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix));
      vec3 eye=cameraPosition/R+vec3(0.,1.,0.);
      float along=-dot(eye,beam);
      float hit=along-sqrt(max(0.,along*along+1.-dot(eye,eye)));
      up=normalize(mix(up,normalize(eye+hit*beam),world));
      ray=normalize(mix(ray,beam,world));
    #endif
    integratedSea=smoothstep(1300.,5400.,clearance);
    if(integratedSea>0.){
      // The local column follows the ray to the Moon. Once above the
      // weather, the same unresolved column covers both legs at the
      // specular point. The outgoing leg is applied by the sky pass.
      float beam=mix(moonTransmission,layer.a,smoothstep(3100.,10800.,clearance));
      bool moonlit=beam*lunarPower>0.&&dot(up,sun)<.025&&dot(up,moonPositionKm)>6371.;
      seaState=orbitalGlitter(planetBasis*up,planetBasis*(sun-ray),moonlit);
      if(moonlit)lunarSea=broadMoon(up,ray,.012+seaWind*seaState.z)*beam;
    }
  #endif
  #if !defined(GLOBE) && !defined(REGIONAL)
  if(overhead<1.) {
    #if !defined(FOOT) && !defined(RIDGE) && !defined(LAKE)
      // The moving tread, shoaling solver, actor and optical surface use
      // the tangent chart (y=0). On the underlying rings h is *radial*
      // elevation, nearly a metre higher 3.5 km from the landing site.
      // Use the physical receiver for the entire local water footprint,
      // then return to the spherical shoreline with the wave envelope.
      float reach=1.-smoothstep(42.,116.,d);
      float bankHeight=mix(h,site.y,reach);
      #ifdef MIRROR
        float level=0.;
        if(abs(bankHeight)<.65 && reach>0.)level=lakeSample(site.xz).z*reach;
        if(site.y<level || bankHeight<level) discard;
      #endif
    #endif
    vec4 bankLight=vec4(0.);
    #if defined(FOOT) || defined(RIDGE) || defined(MIRROR)
      c=shore(n,p,-ray);
    #elif defined(OCEAN_SURFACE)
      c=inlet(site.xz,ray,vec4(0.),0.,vec3(0.),bankLight);
    #elif defined(LAKE)
      float surfaceDistance=clamp(cameraPosition.y/max(.00001,-ray.y),0.,d);
      vec2 surface=cameraPosition.xz+ray.xz*surfaceDistance;
      c=inlet(surface,ray,vec4(0.),0.,vec3(0.),bankLight);
      d=surfaceDistance;
    #else
      float beach=max(mix(.012,.04,smoothstep(12.,60.,d)),.52*fwidth(bankHeight));
      beach=mix(min(.8,beach),beach,smoothstep(2000.,4500.,clearance));
      float swash=0.;
      vec4 sheet=vec4(0.);
      float weight=0.;
      #if defined(LITTORAL) && !defined(WIND_ONLY)
        vec2 uv=(site.xz-shoreChart.xy)*shoreChart.z;
        if(shoreChart.z>0.&&abs(bankHeight)<.32&&max(abs(uv.x),abs(uv.y))<.5){
          sheet=strand(uv+.5);
          weight=(1.-smoothstep(.36,.49,max(abs(uv.x),abs(uv.y))))*
            smoothstep(-.105,-.051,bankHeight)*(1.-smoothstep(.18,.31,bankHeight));
          float grit=grainSample(p/4.15).a-.5;
          beach=mix(beach,.0017,weight);
          swash=.0019+.005*grit-sheet.x;
        }
      #endif
      // The wake can lift the water independently of the wind. Sample
      // it first. Outside the entire blend band even the sum of all
      // crest amplitudes cannot move an unmixed pixel across an edge.
      // The fully solved shore sheet replaces both wave heights.
      float level=0.;
      if(weight<1.&&abs(bankHeight)<.65&&reach>0.){
        float wake=lakeContact(site.xz).z;
        if(weight>0.||abs(bankHeight-wake*reach)<=beach+${windHeightBound})
          wake=windWave(site.xz,0.).z+wake;
        level=wake*reach;
      }
      float exposed=mix(bankHeight-level,swash,weight);
      if(exposed>-beach||weight>0.){
        c=shore(n,p,-ray);
        // Moisture remains behind a retreating front, including
        // isolated puddles disconnected from the advancing crest.
        if(weight>0.){
          float saturated=weight*sheet.z;
          c*=1.-.39*saturated;
          // A draining film catches the sky before the pores dry.
          // Limit this lobe to exposed grains to avoid two reflections.
          float coat=saturated*saturated*(1.-smoothstep(.0,.002,sheet.x));
          if(coat>0.){
            vec3 glint=daySky(reflect(ray,n))*dayVisibility(p).g;
            c=mix(c,glint,coat*dayFresnel(dot(n,-ray),.0204));
          }
        }
      }
      if(exposed<beach) {
        float surfaceDistance=clamp(cameraPosition.y/max(.00001,-ray.y),0.,d);
        vec2 surface=cameraPosition.xz+ray.xz*surfaceDistance;
        float dry=smoothstep(-beach,beach,exposed);
        surface=mix(surface,site.xz,weight);
        c=mix(inlet(surface,ray,sheet,weight,c,bankLight),c,dry);
        bankLight*=1.-dry;
        d=mix(surfaceDistance,d,dry);
      }
    #endif
    #if !defined(MIRROR) && !defined(FOOT) && !defined(RIDGE) && !defined(LAKE) && !defined(LITTORAL)
      c*=1.-cloudShade*vec3(.52,.46,.36);
    #endif
    vec3 transmittance,scatter;
    landscapeTransport(ray,d,transmittance,scatter);
    // The mirror already includes both legs of the atmospheric path.
    // Exclude its share from extinction, light shafts and rain alike.
    c=(c-bankLight.rgb)*transmittance+(1.-bankLight.a)*scatter+bankLight.rgb;
    c=layer.rgb+layer.a*c;
    #ifndef MIRROR
      c=dayDisplay(c);
    #endif
  }
  #endif
  #if !defined(MIRROR) && !defined(FOOT) && !defined(RIDGE) && !defined(LAKE) && !defined(LITTORAL)
  if(clearance>12500.) {
    // Keep broad colour zones and cloud systems on the globe when
    // choosing a different landing site, including across the terminator.
    vec3 geographic=planetBasis*up;
    vec3 localFace=planetNormal(up,n);
    float altitude=h;
    #ifdef GLOBE
      // The tangent chart only covers one hemisphere. At orbital scale
      // sample a seamless, planet-fixed map generated from the same
      // elevation field. Linear decoding also works across mip levels.
      vec4 terrain=textureCube(planetMap,geographic);
      float broad=(dot(terrain.rg,vec2(256.,1.))*255.-32768.)*.25;
      altitude=mix(h,broad,world);
      localFace=normalize(mix(localFace,up,world));
    #endif
    p=orbitalChart(geographic);
    vec4 biomes=texture2D(field,p/5000000.);
    vec4 detail=texture2D(field,(shearAxis*p+180000.*(biomes.ba-.5))/408000.);
    vec4 valleys=texture2D(field,(windAxis*p+51600.*(detail.ba-.5))/168000.+.27);
    vec4 cuts=brokenGrain((p+17000.*(valleys.ab-.5))/31400.+.24,detail.ba-.63*valleys.ba);
    float delta=(detail.b-.5)*70.+(biomes.a-.5)*150.;
    // At orbital scale one texel can contain both a glacier and deep
    // water. Evaluate the dry component above the two shore exclusions
    // (snow 2 m, trees 4 m). Applying them to the mixed height would
    // flash the entire dry fraction as the globe moves by a subpixel.
    float landHeight=altitude;
    #ifdef GLOBE
      landHeight=mix(altitude,max(4.,altitude),world);
    #endif
    vec4 coverLand=orbitalBiome(geographic,up,localFace,landHeight,planetBasis*sun,biomes,detail,valleys,cuts);
    #ifdef GLOBE
      float deposits=world*terrain.a;
      coverLand=mix(coverLand,vec4(snowAlbedo,1.),deposits);
    #endif
    // Let snow follow the illuminated slopes. Fine bare-earth markings
    // can only contribute through the exposed fraction of a pixel.
    float marks=dot(cuts.ba-.5,vec2(.16,.22))+dot(valleys.ba-.5,vec2(.08,.19));
    float slopeLight=max(0.,dot(sun,localFace));
    vec3 land=coverLand.rgb*(.69+.75*slopeLight+(1.-coverLand.a)*marks);
    vec3 ocean=mix(vec3(.008,.045,.112),vec3(.037,.278,.309),exp(min(0.,altitude+delta)/140.));
    ocean=ocean*seaState.x+vec3(1.,.914,.747)*seaState.y;
    float coast=max(3.,.45*fwidth(altitude));
    float landArea=smoothstep(-coast,coast,altitude);
    #ifdef GLOBE
      landArea=mix(landArea,terrain.b,world*.47);
    #endif
    vec3 albedo=mix(ocean,land,landArea);
    float light=dot(sun,up);
    float lit=smoothstep(-.12,.28,light);
    float view=sat(dot(up,-ray));
    float airMass=1.-pow(view,.32);
    vec3 veil=mix(vec3(.24,.56,1.),vec3(.66,.814,.945),1.-smoothstep(25000.,500000.,clearance));
    vec3 orbital=albedo*(.51+.65*max(0.,light))*(1.-cloudShade*vec3(.32,.28,.22)) + vec3(.022,.067,.137);
    // Display-space shoulder for sunlit ice. Preserve hue and slope
    // contrast before the atmospheric veil and cloud passes.
    float peak=max(orbital.r,max(orbital.g,orbital.b));
    float excess=max(0.,peak-.65);
    orbital*=1.-landArea*coverLand.a*excess*excess/((excess+.33)*max(peak,.01));
    orbital=mix(orbital,veil,sat(airMass*1.13));
    vec3 beamColour=daySolar(light)/vec3(2.2,1.81,1.42);
    vec3 tint=sqrt(.51*beamColour+.49*dayFill(light));
    orbital*=mix(vec3(.028,.05,.106),tint*vec3(1.,.997,.974),lit);
    // The Moon has its own terminator. Combine radiances before
    // encoding the display, never painting over the land fraction.
    if(lunarSea.r>.000001&&landArea<1.){
      float water=(1.-landArea)*(1.-sat(airMass*1.13));
      orbital=dayDisplay(sRGBTransferEOTF(vec4(orbital,1.)).rgb+water*lunarSea);
    }
    float opacity=1.-layer.a;
    vec3 cloudColour=dayDisplay(layer.rgb/max(opacity,.0001));
    orbital=mix(orbital,cloudColour,opacity*(1.-.78*airMass));
    // At orbital scale each surface point has its own parallax. Use a
    // smooth penumbra on the globe, including cloud tops, at conjunction.
    if(light>0. && dot(moonPositionKm,sun)>.999*length(moonPositionKm)){
      vec3 relative=moonPositionKm-up*6371.;
      float range=length(relative);
      float separation=length(relative/range-sun),radius=1737.4/range;
      float visible=smoothstep(abs(radius-sunRadius),radius+sunRadius,separation);
      orbital*=1.-.82*(1.-visible)*min(1.,radius*radius/(sunRadius*sunRadius));
    }
    c=mix(c,orbital,overhead);
  }
  #endif
  #ifdef MIRROR
    // Store reciprocal range in the existing HDR mirror. One means
    // infinity (sky). The [0,1] range remains available for coverage.
    gl_FragColor=vec4(c,1.+8./max(d,.125));
  #else
    gl_FragColor=vec4(c,1.);
  #endif
}`;
