import {groupSpeedRatio} from './sea-flow.js';
import {maxOceanDepth} from '../../src/ocean-atlas.js';

// At tens of metres per pixel the camera resolves wind patches, not
// individual crests. Integrate their slope distribution about the specular
// half-vector. A fixed world-space footprint avoids changing the wave
// phases when a different landing site (and lake spectrum) is loaded.
export const seaTransportGLSL=/* glsl */`
uniform vec3 windRotation,currentTravel;
uniform highp sampler2DArray oceanCurrents;
vec3 seaTransport(vec3 geo){
  vec2 uv=.5+vec2(atan(geo.x,geo.y)/6.28318530718,asin(clamp(geo.z,-1.,1.))/3.14159265359);
  // The atlas starts with a coarse rectangular directory. A pointer
  // opens four children only where the physical solve refined the bed.
  // Across the antimeridian and at the poles the CPU shares the knots.
  ivec2 extent=textureSize(oceanCurrents,0).xy;
  vec2 root=vec2(extent.x,extent.x/2);
  vec2 p=vec2(fract(uv.x),clamp(uv.y,0.,1.))*root;
  ivec2 address=ivec2(min(floor(p),root-1.));
  p-=vec2(address);
  for(int level=0;level<=${maxOceanDepth};level++){
    vec3 link=texelFetch(oceanCurrents,ivec3(address,0),0).xyz;
    if(link.z==0.)return vec3(0.);
    if(link.z<0.){
      uv=(link.xy+p+.5)/vec2(extent);
      break;
    }
    ivec2 child=ivec2(step(.5,p));
    address=ivec2(link.xy)+ivec2(child.x+2*child.y,0);
    p=p*2.-vec2(child);
  }
  vec3 d=currentTravel.x*textureLod(oceanCurrents,vec3(uv,0.),0.).xyz
        +currentTravel.y*textureLod(oceanCurrents,vec3(uv,1.),0.).xyz
        +currentTravel.z*textureLod(oceanCurrents,vec3(uv,2.),0.).xyz;
  return d-geo*dot(geo,d);
}`;
export const orbitalWaterGLSL=seaTransportGLSL+/* glsl */`
vec3 orbitalGlitter(vec3 geo,vec3 viewSun,bool moonlit){
  vec3 p=geo*R;
  float metres=max(length(dFdx(p)),length(dFdy(p)));
  vec3 along=cross(windRotation,geo);
  // Large patches follow the very same pressure front as the clouds.
  // Advect its finer surface traces by the mixed-layer response.
  vec3 q=flow*(transport*(geo*planetBasis)*R);
  vec3 parcel=p-seaTransport(geo)-${groupSpeedRatio}*cross(currentTravel,geo);
  // Two oblique cuts through the atmospheric basis. Give the small gusts
  // a fixed bend, independent of the mip used to integrate their energy.
  vec3 uv=q/vec3(91270.,58830.,36670.);
  // Skip subpixel fetches in orbit. Take gradients outside every
  // varying branch to keep them defined at the cutoff and terminator.
  vec3 air=vec3(0.);
  if(metres<3900.)air=textureLod(weather,uv,0.).gba-.5;
  vec3 gust=flow*(flow*parcel+1270.*air)/vec3(8230.,5480.,3640.);
  vec3 gx=dFdx(gust),gy=dFdy(gust);
  vec4 fine=vec4(0.);
  if(metres<640.)fine=textureGrad(weather,gust,gx,gy)-.5;
  float exposure=(air.x+.57*air.z)*(1.-smoothstep(600.,3900.,metres))
                 +(.71*fine.x-.52*fine.y)*(1.-smoothstep(110.,640.,metres));
  // Mean square slope grows with wind. Rougher patches have a wider
  // and dimmer centre. A finite solar disc bounds the calm-water peak.
  float variance=.003+.00512*clamp(.65+.078*length(along)+1.48*exposure,.89,2.85);
  float h=dot(viewSun,geo);
  vec3 tilt=(viewSun-h*geo)/max(.04,h);
  float a=dot(tilt,along)/sqrt(.01+dot(along,along));
  float power=max(0.,1.16*dot(tilt,tilt)-.30*a*a);
  float glint=exp(-power/variance)*(.0046/variance)*smoothstep(.0,.08,h);
  // The lunar and solar tracks share the moving wind patches. Beyond
  // the small eddies resolve the larger fronts of the very same field,
  // filtering by footprint to avoid moiré when the planet turns.
  vec3 bank=flow*(q+vec3(334800.,-105300.,72800.))/vec3(9631000.,4130000.,5710000.);
  vec3 bx=dFdx(bank),by=dFdy(bank);
  if(!moonlit)return vec3(1.+.054*exposure,glint,0.);
  vec2 broad=textureGrad(weather,bank,bx,by).ba-.5;
  float drift=exposure+1.65*broad.x-1.15*broad.y
             +(1.15*fine.z-.87*fine.w)*(1.-smoothstep(110.,640.,metres));
  return vec3(1.+.054*exposure,glint,sqrt(.003+.00512*clamp(.65+.078*length(along)+1.48*drift,.35,3.8)));
}
`;
