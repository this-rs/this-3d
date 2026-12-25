export default /* glsl */ `
uniform mat4 eyeToWorld, projection;
uniform sampler2D noiseMap;
uniform float carFront;
vec3 hoodPaint(vec2 uv,vec3 background){
  vec3 rayCam=vec3((uv-.5)*sensor*vec2(1.,-1.),-1.);
  vec3 d=mat3(eyeToWorld)*rayCam;
  vec3 o=eyeToWorld[3].xyz;
  // Intersect a crowned hood in car space. The front and the rounded
  // shoulders slope away from the driver. Parameter s is view-axis depth.
  float s=clamp((.839-o.y)/d.y,.6,2.1);
  vec3 P,N;
  for(int i=0;i<4;i++){
    P=o+d*s;
    float x=P.x-.228,z=P.z+1.25;
    float surface=.892+.05*z-.031*z*z-.019*x*x-.032*pow(abs(x),6.);
    N=vec3(.038*x+.192*x*x*x*x*x,1.,.062*z-.05);
    s+=clamp((surface-P.y)/min(-.026,dot(N,d)),-.24,.24);
  }
  float edge=abs(P.x-.228);
  float limit=1.993-.128*edge*edge;
  float mask=smoothstep(-.037,.037,limit+P.z)*(1.-smoothstep(.88,.96,edge));
  if(mask<.001)return background;
  vec2 q=P.xz;
  // The paint is composed at output resolution. Project one sensor pixel
  // and the aperture onto this grazing surface, in metres. The analytic
  // footprint stays valid where adjacent pixels miss the edge of the hood.
  float px=1./float(textureSize(cabin,0).x);
  float coc=radius*abs(1.-focus/max(.1,s));
  float footprint=s*sensor.x*length(vec2(px,1.4*coc))/max(.055,abs(dot(normalize(N),d)));
  float coatLod=log2(max(1.,footprint*256.));
  // The normal contribution from a water lens averages away when the
  // projected footprint exceeds its diameter. Keep its position on the car.
  vec2 k=q*103.;
  vec3 drop=textureLod(noiseMap,(floor(k)+.5)/256.,0.).rgb;
  vec2 f=fract(k)-.5+.28*(drop.gb-.5);
  float size=mix(.16,.33,smoothstep(.70,1.,drop.r));
  float wet=smoothstep(.68,.77,drop.r)*(1.-smoothstep(.0,size*size,dot(f,f)));
  wet*=1.-smoothstep(.4,1.6,footprint*103./(2.*size));
  vec2 g=textureLod(noiseMap,q*1.36,coatLod+.44).gb-.5;
  vec2 h=textureLod(noiseMap,q*.152,max(0.,coatLod-2.72)).rg-.5;
  N.xz+=.004*g+.002*h+wet*.16*f;
  N=normalize(N);
  vec3 r=reflect(normalize(d),N);
  // Parallax on the lead vehicle, with a shorter hit distance for the near facades.
  float dist=min((carFront-P.z)/min(-.1,r.z),5./max(.1,abs(r.x)));
  vec4 hit=projection*vec4(P+r*dist,1.);
  vec2 screen=vec2(.5)+vec2(.5,-.5)*hit.xy/hit.w;
  vec2 smear=vec2(.002,.013);
  vec3 reflected=.46*world(screen,2.34)+.27*(world(screen+smear,2.37)+world(screen-smear,2.37));
  float fresnel=.043+.87*pow(1.-clamp(-dot(normalize(d),N),0.,1.),5.);
  float seam=1.-.47*(1.-smoothstep(.002,.006,abs(edge-.73)));
  vec3 paint=vec3(.009,.007,.006)+reflected*(.127+.37*fresnel)*(.76+.25*g.x);
  return mix(background,paint*seam,mask);
}
`;
