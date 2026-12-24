// Ocean geometry is sampled at regular angles, with logarithmic distance
// rings. It stays centred on the camera while the waves stay in world space.
import {environment} from './sea-sky.js';

const varyings=`
  varying vec3 world, normalAtWave;
  varying vec2 label, compression;
  uniform float seconds, wind;
`;

export const seaVertex=varyings+`
  // Hardware trigonometric accuracy varies. Reduce both phases to
  // [-pi/2, pi/2] and evaluate the same ninth-degree sine polynomial.
  // Spatial frequency filtering bounds the active phase to about 186 rad.
  vec2 sinCos(float angle){
    vec2 x=vec2(angle,angle+1.57079632679);
    x-=floor(x*.15915494309+.5)*6.28318530718;
    x=clamp(x,-1.57079632679,1.57079632679)*2.-x;
    vec2 t=x*x;
    return x*(1.+t*(-.1666666667+t*(.0083333333+t*(-.0001984127+t*.00000275573))));
  }
  uniform vec4 wave[24];
  uniform vec3 phase[24];
  uniform float yaw;
  void main(){
    float radius=.42*exp(8.35*uv.y);
    float angle=(uv.x-.5)*3.05+yaw;
    label=radius*vec2(sin(angle),-cos(angle));
    vec3 displaced=vec3(label.x,0.,label.y);
    vec3 jac=vec3(1.,0.,1.), past=jac;
    vec2 gradient=vec2(0.);
    for(int i=0;i<24;i++){
      vec2 k=wave[i].xy;
      // Remove frequencies that the increasingly coarse rings cannot cover.
      float fade=1.-smoothstep(68.,179.,length(k)*radius);
      float amplitude=wave[i].z*fade;
      float theta=dot(k,label)+phase[i].x;
      vec2 arc=amplitude*sinCos(theta);
      float a=arc.x, b=arc.y;
      displaced+=vec3(k.x*wave[i].w*b,a,k.y*wave[i].w*b);
      vec3 derivative=wave[i].w*vec3(k.x*k.x,k.x*k.y,k.y*k.y);
      jac-=derivative*a;
      past-=derivative*dot(phase[i].yz,vec2(a,b));
      gradient+=k*b;
    }
    compression=vec2(jac.x*jac.z-jac.y*jac.y,past.x*past.z-past.y*past.y);
    normalAtWave=normalize(vec3(gradient.y*jac.y-gradient.x*jac.z,compression.x,
                               gradient.x*jac.y-gradient.y*jac.x));
    world=displaced;
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
  }`;

export const backdrop=environment+`
  varying vec2 coord;
  uniform mat4 rayMatrix;
  uniform int mode;
  void main(){
    vec3 ray=normalize((rayMatrix*vec4(coord*2.-1.,1.,1.)).xyz);
    vec4 sky=skySample(ray,.68);
    float disc=1.-smoothstep(.0085,.0102,length(ray-sun));
    vec3 light=sky.rgb+sunlight*disc*smoothstep(.07,.55,sky.a)*31.;
    if(mode!=0)light=mix(vec3(.085,.124,.168),vec3(.012,.024,.044),smoothstep(.0,.48,ray.y));
    gl_FragColor=vec4(display(light,coord),1.);
    #include <colorspace_fragment>
  }`;

export const seaFragment=environment+varyings+`
  uniform sampler2D ripples;
  uniform int mode;
  uniform vec2 size;
  uniform vec3 water;
  float sat(float a){return clamp(a,0.,1.);}
  void main(){
    vec3 toEye=cameraPosition-world;
    float distanceToEye=length(toEye);
    vec3 v=toEye/distanceToEye;
    vec2 screen=gl_FragCoord.xy/size;
    vec3 normal=normalize(normalAtWave);
    float agitation=smoothstep(.0,12.,wind);
    float time=seconds*min(1.3,wind*.12);
    vec2 p=label;
    vec2 drift=time*vec2(.24,.73);
    vec4 a=texture2D(ripples,(p-drift)*vec2(.099,.204));
    vec4 b=texture2D(ripples,mat2(.83,-.55,.55,.83)*(p-.66*drift)*vec2(.218,.414));
    vec4 c=texture2D(ripples,(p-.29*drift)*.97);
    vec2 slope=(a.rg-.5)+.57*(b.rg-.5)+.47*(c.rg-.5);
    float rippleStrength=(.063+.175*agitation)*smoothstep(0.,2.8,wind);
    vec3 n=normalize(normal+vec3(slope.x,0.,slope.y*1.35)*rippleStrength);
    float unresolved=smoothstep(.018,.32,length(fwidth(n)));
    float distant=smoothstep(9.,146.,distanceToEye);
    n=normalize(mix(n,vec3(0.,1.,0.),.33*distant));
    float facing=sat(dot(n,v));
    vec3 reflected=reflect(-v,n);
    float fresnel=.02037+.97963*pow(1.-facing,5.);

    // Sheet breakup and short-lived foam left in a compressed patch.
    // Reconstruct its state 0.46 s ago in material coordinates, so a seek
    // produces the same froth as forward playback.
    vec4 bubbles=texture2D(ripples,p*.157+vec2(.02*(a.b-.5)));
    float froth=abs(bubbles.a-.5)+.22*abs(b.b-.5);
    float threads=1.-smoothstep(.0,.11,froth);
    float crest=1.-smoothstep(.68,.88,compression.x-.0058*max(wind-10.,0.)+.22*(a.b-.5)+.113*(bubbles.a-.5));
    float trail=1.-smoothstep(.63,.838,compression.y-.006*max(wind-10.,0.)+.18*(bubbles.b-.5));
    float foam=sat(crest*(.06+.79*c.a+threads*1.1)+trail*(.88*threads+.24*c.a));
    foam*=smoothstep(4.,13.,wind)*(1.-smoothstep(40.,280.,distanceToEye));
    vec3 light;
    if(mode==1){
      light=mix(vec3(.032,.086,.128),vec3(.69,.85,.86),sat(dot(normal,normalize(vec3(.6,.65,-.5)))));
      vec2 grid=abs(fract(label*.5-.5)-.5)/max(fwidth(label*.5),vec2(.0001));
      light*=mix(.42,1.,smoothstep(.25,1.,min(grid.x,grid.y)));
    }else if(mode==2){
      light=mix(vec3(.005,.017,.024)+.014*normal.y,vec3(.5,1.3,1.65),foam);
    }else{
      float level=clamp(.86+log2(1.+distanceToEye*.033)+agitation*.7,.6,5.);
      vec4 sky=skySample(reflected,level);
      float sunView=smoothstep(.05,.65,skySample(sun,2.).a);
      float sunFacing=pow(sat(dot(-v,sun)),6.);
      float through=sat(.48+world.y*.53-dot(normal,sun)*.48);
      float glow=(.25+sunFacing)*through*through;
      // Sky light reflected at the interface, blue-green body colour and
      // light transmitted through the thinner, backlit crests.
      vec3 body=water*(.38+.67*sat(dot(n,sun))+.27*through);
      body+=water*vec3(.55,1.38,1.09)*glow*1.25;
      float horizon=smoothstep(-.2,.11,reflected.y);
      vec3 mirror=mix(body*.86,sky.rgb,horizon);
      light=mix(body,mirror,fresnel);
      vec3 avg=skySample(normalize(vec3(-v.x,max(.08,v.y),-v.z)),4.).rgb;
      light=mix(light,mix(body,avg,.54),unresolved*(.12+.55*distant));
      float delta=length(reflected-sun);
      float rough=.006+.015*agitation+.00018*min(distanceToEye,188.);
      float highlight=exp(-delta*delta/(2.*rough*rough));
      light+=sunlight*sunView*(highlight*.079/(rough*rough)+.36*exp(-delta*delta*42.))*fresnel;
      vec3 whiteWater=(vec3(.22,.30,.34)+zenith*.54+sunlight*(.42+.45*sat(dot(n,sun))))*(.25+1.28*c.b);
      light=mix(light,whiteWater,foam);
      float mist=1.-exp(-distanceToEye*(.0027+.007*cloudCover));
      vec3 farColour=skySample(normalize(vec3(-v.x,.001,-v.z)),2.).rgb;
      light=mix(light,farColour,mist*.83);
    }
    gl_FragColor=vec4(display(max(light,vec3(0.)),screen),1.);
    #include <colorspace_fragment>
  }`;
