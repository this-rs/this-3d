// Both sides of the playable boundary use the explorer's planetary
// faults and folds. The cloud volume has no part in the terrain.
import {localAirGLSL} from '../../src/daylight.js';
import {worldFrame} from './world.js';
import {radius} from './site.js';
import {coverField} from './ecology.js';
import {tile,substrate} from './soil.js';
import {reliefChart,localFoldGLSL} from './relief-material.js';
import {snowChart,biomeGLSL} from './biome.js';
import {snowPackGLSL,surfaceFilmGLSL} from './stone.js';
import {snowTexels} from './material-array.js';
import {Vector2,Vector3} from 'three';

// On restart retain only the last site's immutable grain bytes. Each
// scene can still release its GPU texture without affecting another.
let previous,crystalBytes;
function groundGrains(seed){
  if(previous?.seed===seed)return tile(previous.bytes,256);
  const grains=substrate(seed,256);
  previous={seed,bytes:grains.image.data};
  return grains;
}

export function groundField({latitude,longitude,surface},near=false,crystals=false){
  const site=worldFrame(latitude,longitude);
  const {faultOrigin,foldOrigin}=reliefChart(site);
  const field=tile(coverField(),256);
  const uniforms={...surface?.day,field:{value:field},faultOrigin,foldOrigin,...snowChart(site),
    rainFilm:surface?.rainFilm??{value:new Vector3()},frostFilm:surface?.frostFilm??{value:new Vector3()},
    freshSnow:surface?.freshSnow??{value:new Vector2()},groundSun:surface?.groundSun??{value:new Vector3(0,1,0)},
    planetBasis:{value:new Float32Array(site.basis)},datum:{value:Math.max(0,site.height(0,0))}};
  const grains=near?groundGrains(site.seed):null;
  if(grains)uniforms.nadirGrains={value:grains};
  const powder=crystals?tile(crystalBytes??=snowTexels(),1024):null;
  if(powder)uniforms.nadirPowder={value:powder};
  return {uniforms,dispose(){field.dispose();grains?.dispose();powder?.dispose();}};
}

// Only the foot-scale renderer needs the millimetre ice atlas. Use the
// same deposit lattice as the mineral scans and the explorer's powder.
export const gamePowderGLSL=/* glsl */`
#define NADIR_CRYSTALS
uniform sampler2D nadirPowder;
vec4 crystalTap(vec2 uv,vec2 dx,vec2 dy){return textureGrad(nadirPowder,uv,dx,dy);}
`;

export const gameFoldGLSL=/* glsl */`
#ifdef NADIR_DAY
${localAirGLSL}
#endif
uniform sampler2D field;
uniform mat3 planetBasis;
uniform float datum;
uniform vec3 groundSun;
const float R=${radius.toFixed(1)};
${biomeGLSL}
${surfaceFilmGLSL}
${snowPackGLSL}
${localFoldGLSL}
// Two oblique cuts through the same bands keep a single wavelength
// from reappearing across a whole hillside. Keep lookups filtered on
// each side of the waterline, where implicit derivatives are undefined.
vec4 groundBands(vec3 p,float height,SurfacePixel pixel){
  vec3 delta=planetBasis*p;
  vec2 fold=localFold(delta,height,pixel.span)-.5;
  vec2 q=vec2(p.x-.41*p.z+.25*p.y,p.z+.35*p.x+.58*p.y);
  vec2 uv=q/105.+fold*2.7;
  vec2 a=textureLod(field,uv,max(0.,log2(max(.00001,pixel.span)*256./105.))).ba;
  vec2 b=textureLod(field,crossGrain*uv+.37-.81*fold.yx,max(0.,log2(max(.00001,pixel.span)*2.65))).ba;
  return vec4(fold,.76*(a-.5)+.65*(b-.5));
}

// Project the explorer's film and powder onto the game material in
// linear light. Both renderers see the same surface stocks. Keep the
// undisturbed face for snow retention, before resolving the soil pores.
void groundCover(vec3 p,float height,float heightSpan,SurfacePixel pixel,vec3 face,
                 vec4 bands,vec3 bed,inout vec3 base,inout vec3 n,inout float roughness){
  vec3 up=normalize(p+vec3(0.,R,0.)),geographic=planetBasis*up;
  float pitch=dot(face,up),hollow=bed.x,rock=bed.y,mineral=bed.z;
  float weight=weatherPatch(p,height);
  if(weight>0.&&any(greaterThan(rainFilm+frostFilm,vec3(0.)))){
    float mm=retained(rainFilm,rock,pitch,weight),ice=retained(frostFilm,rock,pitch,weight);
    vec2 rain=retainedRain(0.,mineral,hollow,mm);
    float puddle=mineral*filmArea(mm,ice,hollow,pitch,vec2(0.));
    rain.y*=puddle;
    base*=rainAbsorption(rain);
    roughness=mix(roughness-(.10+.04*rock)*rain.x,.46,puddle);
  }

  if(height+.5*heightSpan<=300.&&dot(geographic,snowAxis)<=.62&&freshSnow.x*weight<=0.)return;
  SnowField data=snowField(p.xz,height,pixel,p,face);
  float shelter=.38*bands.y+.16*bands.z+.21*data.pack.x;
  float snow=snowCover(geographic,planetBasis*face,planetBasis*groundSun,height,heightSpan,
                      pitch,shelter,.5+data.pack.x+.34*data.pack.y);
  snow=max(snow,dusting(pitch,hollow,weight));
  if(snow>0.){
    Powder coat=snowSurface(data,face,groundSun,p);
    vec3 tint=snowTint(coat.pack,snowPocket(coat.pack));
    base=mix(base,sRGBTransferEOTF(vec4(clamp(tint,0.,.99),1.)).rgb,snow);
    n=normalize(mix(n,coat.normal,snow));
    roughness=mix(roughness,coat.roughness,snow);
  }
}
// Evaluate the same projected field in the transition band of the
// physical tile material and on the outer rings. Inputs are metres
// relative to the site's datum, with absolute altitude kept separately.
vec3 landLight(vec3 local,float height,float heightSpan,SurfacePixel pixel,vec3 n,
               vec3 pigment,vec3 beam,vec3 source,float diffuse){
  vec4 strata=groundBands(local,height,pixel);
  float lightness=dot(strata,vec4(.45,.32,.71,.37));
  vec3 ground=pigment*clamp(1.+lightness,.37,1.58);
  vec3 face=n;
  n=normalize(n+vec3(.17*strata.xy+.30*strata.zw,0.).xzy);
  float stone=1.-smoothstep(.56,.92,face.y);
  vec3 bed=vec3(clamp(.5-strata.w,0.,1.),stone,1.-smoothstep(.012,.112,pigment.g-pigment.r));
  float roughness=.96;
  groundCover(local,height,heightSpan,pixel,face,strata,bed,ground,n,roughness);
  #ifdef NADIR_DAY
  return ground*(dayAmbient(n,vec3(1.,1.,0.))+dayBeam*max(0.,dot(n,sun)));
  #else
  float up=n.y;
  return ground*(vec3(.38,.47,.61)*diffuse*(.45+.55*up)+beam*max(0.,dot(n,source)));
  #endif
}
`;

// Keep the pigment from the WASM tile. As in verge(), let separate
// bent cuts expose stones, stems and fine soil. Alpha carries height in
// the same units as the explorer, independently of the colour scan.
export const gameSoilGLSL=/* glsl */`
uniform sampler2D nadirGrains;
vec4 mineralGrain(vec2 p,mat2 dp){
  return textureGrad(nadirGrains,p,dp[0],dp[1]);
}
void groundSkin(SurfacePixel pixel,vec3 p,vec3 u,vec3 v,inout vec3 base,inout vec3 n,
                out float exposed,out vec4 bands,out vec3 receiver){
  bands=groundBands(p+vec3(0.,datum,0.),p.y+datum,pixel);
  vec2 noise=bands.zw;
  vec2 bend=noise.y*vec2(1.14,.42-1.37*noise.y)+.4*bands.xy;
  mat2 dp=mat2(pixel.dx.xz,pixel.dy.xz);
  const mat2 twist=mat2(.8,.6,-.6,.8);
  const mat2 sweep=mat2(.28,.96,-.96,.28);
  vec4 chips=mineralGrain((p.xz+.63*bend.yx+.064*noise)/4.15,dp/4.15);
  vec4 dust=mineralGrain(twist*(p.xz-.53*bend+.049*noise)/1.69,twist*dp/1.69);
  vec4 bed=mineralGrain(sweep*(p.xz-.83*bend.yx+.14*noise)/20.3,sweep*dp/20.3);
  vec4 grain=mix(dust,chips,clamp(.65+.9*noise.x+.52*noise.y,.24,.98));
  float turf=smoothstep(.012,.112,base.g-base.r);
  exposed=1.-.86*turf;
  float grit=grain.r-.5,stems=grain.b-.5;
  float gravel=smoothstep(.22,.69,bed.g-.25*noise.y);
  float debris=mix(.13+.28*gravel,.87,1.-smoothstep(.22,2.1,p.y+datum+.39*noise.x+.23*grit));
  receiver=vec3(clamp(1.-mix(grain.a,bed.a,.28),0.,1.),debris,1.-turf);
  float relief=grain.a*.0024+.014*debris*(bed.a-.5);
  vec3 dx=cross(v,n),dy=cross(n,u);
  float det=dot(dx,u);
  vec3 gradient=(dx*dFdx(relief)+dy*dFdy(relief))*sign(det)/max(1.e-8,abs(det));
  n=normalize(n-gradient*detailWeight(pixel.span,width_gravel)*(.3+.7*exposed));
  vec3 mulch=mix(vec3(.69,.90,.70),vec3(1.42,1.04,.74),smoothstep(-.25,.25,noise.y+.4*stems));
  float tone=.27*bands.x+.35*noise.x+.42*grit+.29*(dust.r-.5)+.38*(bed.r-.5);
  tone+=turf*(.44*stems+.37*(dust.b-.5));
  base*=mix(vec3(1.),mulch,turf)*clamp(1.+tone,.32,1.7);
}
`;
