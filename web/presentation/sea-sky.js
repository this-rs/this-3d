// Orbiting and wave reflections sample the same distant radiance.
import {coastShader} from './sea-coast.js';

export const screenVertex=`
  varying vec2 coord;
  void main(){
    coord=uv;
    gl_Position=vec4(position.xy,1.,1.);
  }`;

const atmosphere=`
  uniform vec3 sunlight, sun, haze, zenith;
  uniform float cloudCover, atmosphereStrength;
  const float pi=3.14159265359;
  // Concentrate the atlas around the view axis and just above the horizon.
  const float range=1.19028995; // atan(2.5)
`;

export const bakeSky=atmosphere+`
  uniform highp sampler3D vapour;
`+coastShader+`
  varying vec2 coord;
  float humidity(vec3 p,float detailWeight){
    vec3 uvw=p*vec3(.082,.128,.075);
    // Rotate the noise lattice away from the view direction so low
    // elevations do not reveal rows of samples on the cloud deck.
    uvw.xz=mat2(.8,.6,-.6,.8)*uvw.xz+vec2(.068,.048);
    float base=texture(vapour,uvw).r;
    float billows=texture(vapour,uvw*3.82+vec3(.1,.43,.69)).r;
    float detail=mix(.5,texture(vapour,uvw*11.16+vec3(.04*billows,.032*base,.03*billows)).r,detailWeight);
    float edge=abs(p.y-1.42)*2.1;
    return clamp((base+billows*.46+detail*.244-1.021+cloudCover-.27*edge*edge)*5.7,0.,1.);
  }

  vec3 clouds(vec3 ray,vec3 sky,float alignment,out float visibility){
    visibility=1.;
    if(ray.y<.014)return sky;
    float entry=.94/ray.y;
    float span=min(9.,1.02/ray.y);
    float ds=span/float(CLOUD_STEPS);
    // Suppress sub-step frequencies and decorrelate neighbouring rays.
    float detailWeight=1.-.54*smoothstep(.06,.258,ds);
    vec3 seed=fract(gl_FragCoord.xyx*vec3(.1031,.103,.0973));
    seed+=dot(seed,seed.yzx+33.33);
    float jitter=fract((seed.x+seed.y)*seed.z);
    vec3 scatter=vec3(0.);
    float forward=pow(alignment,24.);
    vec3 ambient=mix(zenith,haze,.09);
    for(int i=0;i<CLOUD_STEPS;i++){
      vec3 p=ray*(entry+ds*(float(i)+.22+.56*jitter));
      float density=humidity(p,detailWeight)*smoothstep(.018,.12,ray.y)*(1.-.91*smoothstep(.994,1.,alignment)*(1.-smoothstep(.03,.13,ray.y)));
      if(density>.002){
        // Attenuate sunlight along a short path towards the sun.
        float shadow=humidity(p+sun*.27,detailWeight)*.64+humidity(p+sun*.74,detailWeight)*.36;
        float diffuse=.255+.72*smoothstep(.9,1.96,p.y);
        float direct=exp(-shadow*4.46-density*.86);
        vec3 colour=ambient*diffuse+sunlight*(.033+direct)*(.7+1.19*forward);
        float a=1.-exp(-density*ds*3.8);
        scatter+=visibility*a*colour;
        visibility*=1.-a;
        if(visibility<.008)break;
      }
      jitter=fract(jitter+.61803399);
    }
    float fog=exp(-entry*.023*atmosphereStrength)*smoothstep(.026,.093,ray.y);
    visibility=mix(1.,visibility,fog);
    vec3 combined=sky*visibility+scatter*fog;
    visibility=clamp((visibility-.12)*1.14,0.,1.);
    return combined;
  }

  void main(){
    float az=tan((coord.x*2.-1.)*range)*pi/2.5;
    float el=coord.y*(.62+(.5*pi-.62)*coord.y);
    vec3 ray=vec3(sin(az)*cos(el),sin(el),-cos(az)*cos(el));
    float alignment=max(0.,dot(ray,sun));
    float scatter=pow(alignment,7.);
    vec3 horizon=mix(zenith*1.24+haze*.11,haze,.13+.87*pow(alignment,13.));
    vec3 sky=mix(horizon,zenith,1.-exp(-5.4*ray.y));
    // A thin high layer, stretched by wind over the lower cloud deck.
    vec3 cirrus=ray*vec3(.32,.43,.64)/(.19+ray.y);
    float veil=texture(vapour,cirrus).r;
    float ice=texture(vapour,2.1*cirrus+veil*.16).r;
    sky+=sunlight*max(.0,veil+.61*ice-.91)*.36*smoothstep(.016,.14,ray.y);
    sky+=sunlight*(.09*scatter+.88*pow(alignment,125.)+3.55*pow(alignment,1730.));
    float visibility;
    vec3 light=clouds(ray,sky,alignment,visibility);
    // Streaks of distant rain below the squall line.
    if(cloudCover>.2){
      vec3 curtain=vec3(az*1.35+.19*ray.y,ray.y*.37,.78);
      float rain=texture(vapour,curtain).r+.25*texture(vapour,curtain*5.).r;
      float weight=smoothstep(.23,.89,rain)*(1.-smoothstep(.019,.198,ray.y));
      light=mix(light,horizon*.35,weight*.84*atmosphereStrength);
    }
    vec3 mist=mix(horizon,sky*.48+light*.23,.78*smoothstep(.03,.24,ray.y));
    vec3 scene=applyCoast(ray,light,sun,sunlight,mist);
    if(distance(scene,light)>.0001)visibility=0.;
    // A bounded representation retains the solar aureole on RGBA8 targets.
    gl_FragColor=vec4(scene/(1.+scene),visibility);
  }`;

export const environment=atmosphere+`
  uniform sampler2D panorama;
  vec2 atlasUV(vec3 r){
    float az=atan(r.x,-r.z);
    float h=asin(clamp(r.y,0.,1.));
    float a=.5*pi-.62;
    return vec2(.5+.5*atan(az*2.5/pi)/range,(sqrt(.62*.62+4.*a*h)-.62)/ (2.*a));
  }
  vec4 skySample(vec3 r,float level){
    vec4 c=textureLod(panorama,atlasUV(r),level);
    return vec4(c.rgb/max(1.-c.rgb,vec3(.015)),c.a);
  }
  vec3 display(vec3 light,vec2 uv){
    light*=1.08-.54*dot(uv-.5,uv-.5);
    vec3 col=(light*(2.51*light+.03))/(light*(2.43*light+.59)+.14);
    float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    return max(vec3(0.),col+grain*(.0007+.004*col));
  }`;
