// At tens of metres per pixel the camera resolves wind patches, not
// individual crests. Integrate their slope distribution about the specular
// half-vector. A fixed world-space footprint avoids changing the wave
// phases when a different landing site (and lake spectrum) is loaded.
export const orbitalWaterGLSL=/* glsl */`
vec2 orbitalGlitter(vec3 geo,vec3 viewSun,float clock){
  vec3 p=geo*R;
  vec3 wind=vec3(3.9,.7,-1.8);
  vec3 along=wind-dot(wind,geo)*geo;
  vec3 q=flow*(p-along*clock);
  // Two oblique cuts through the atmospheric basis. Give the small gusts
  // a fixed bend, independent of the mip used to integrate their energy.
  vec3 uv=q/vec3(91270.,58830.,36670.);
  vec3 air=textureLod(weather,uv,0.).gba-.5;
  vec3 gust=flow*(q+1270.*air+clock*.26*flow*along)/vec3(8230.,5480.,3640.);
  vec2 fine=textureGrad(weather,gust,dFdx(gust),dFdy(gust)).rg-.5;
  float metres=max(length(dFdx(p)),length(dFdy(p)));
  float exposure=(air.x+.57*air.z)*(1.-smoothstep(600.,3900.,metres))
                 +(.71*fine.x-.52*fine.y)*(1.-smoothstep(110.,640.,metres));
  // Mean square slope grows with wind. Rougher patches have a wider
  // and dimmer centre. A finite solar disc bounds the calm-water peak.
  float variance=.003+.00512*clamp(1.38+1.48*exposure,.89,2.85);
  float h=dot(viewSun,geo);
  vec3 tilt=(viewSun-h*geo)/max(.04,h);
  float a=dot(tilt,along)/sqrt(.01+dot(along,along));
  float power=max(0.,1.16*dot(tilt,tilt)-.30*a*a);
  float glint=exp(-power/variance)*(.0046/variance)*smoothstep(.0,.08,h);
  return vec2(1.+.054*exposure,glint);
}
`;
