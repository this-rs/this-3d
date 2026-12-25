// Orbiting and wave reflections sample the same distant radiance.
import {coastShader,bandHeight,gutter,coastBands} from './sea-coast.js';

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
    float detailWeight=1.-.81*smoothstep(.04,.20,ds);
    float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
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
    // A bounded representation retains the solar aureole on RGBA8 targets.
    gl_FragColor=vec4(light/(1.+light),visibility);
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
    return max(vec3(0.),col);
  }`;

// Empty texels separate the layers at every mip level used for reflections.
// Extend the foot of a cliff into the lower gutter to keep its colour solid.
const bandLayout=`
  const float bands=${coastBands.length}.;
  const float margin=${gutter}. / ${bandHeight}.;
  const float span=1.-2.*margin;
`;

export const bakeCoast=environment+bandLayout+`
  uniform highp sampler3D vapour;
`+coastShader+`
  varying vec2 coord;
  void main(){
    float band=floor(coord.y*bands);
    float v=max(bands/float(textureSize(coast,0).y),fract(coord.y*bands)-margin);
    if(v>=span){gl_FragColor=vec4(0.);return;}
    float az=(coord.x-.5)*2.8,el=.30*v/span;
    vec3 ray=vec3(sin(az)*cos(el),sin(el),-cos(az)*cos(el));
    vec3 light=skySample(ray,0.).rgb;
    float alignment=max(0.,dot(ray,sun));
    vec3 horizon=mix(zenith*1.24+haze*.11,haze,.13+.87*pow(alignment,13.));
    vec3 mist=mix(horizon,light*.71,.78*smoothstep(.03,.24,ray.y));
    vec2 uv=vec2(coord.x,.5*(band+margin+v)/bands);
    gl_FragColor=shadeCoast(uv,ray,light,sun,sunlight,mist);
  }`;

// Ray intersection with a vertical cylinder. Radius and the returned
// horizontal travel are in metres. Angles are measured from the atlas eye.
export const coastProjection=bandLayout+`
  uniform sampler2D coast,coastLight;
  uniform vec2 coastOffset;
  vec3 bayPoint(vec3 local){
    return local+vec3(coastOffset.x,0.,coastOffset.y);
  }
  vec3 coastUV(vec3 origin,vec3 ray,float radius){
    float horizontal=max(1.e-6,length(ray.xz));
    vec2 d=ray.xz/horizontal;
    float along=dot(origin.xz,d);
    float across=dot(origin.xz,vec2(-d.y,d.x));
    float t=sqrt(max(0.,radius*radius-across*across))-along;
    vec2 p=origin.xz+d*t;
    return vec3(atan(p.x,-p.y),atan(origin.y+ray.y*t/horizontal,radius),t);
  }
  vec2 bandUV(vec3 hit,float band){
    return vec2(.5+hit.x/2.8,(band+margin+span*clamp(hit.y/.30,0.,1.))/bands);
  }
  // Recover the measured range in the appropriate layer, including at a
  // partially covered silhouette. A second lookup follows sloping faces.
  vec4 coastLayer(vec3 origin,vec3 ray,float band,float radius,vec2 bounds,float lod,float limit){
    vec3 hit=coastUV(origin,ray,radius);
    float halfTexel=1./float(textureSize(coast,0).y);
    float previous=0.;
    for(int i=0;i<3;i++){
      vec2 uv=bandUV(hit,band);
      float row=clamp(uv.y,(band+margin)/bands+halfTexel,(band+1.-margin)/bands-halfTexel);
      float depth=textureLod(coast,vec2(uv.x,.5+.5*row),0.).a;
      if(depth<1./255.)break;
      float next=mix(bounds.x,bounds.y,(255.*depth-1.)/254.);
      if(abs(next-radius)<.5)break;
      // At a depth discontinuity the iteration can oscillate between
      // layers of rock. In that case the nearer surface wins.
      if(abs(next-previous)<.5){radius=min(radius,next);hit=coastUV(origin,ray,radius);break;}
      previous=radius;
      radius=next;
      hit=coastUV(origin,ray,radius);
    }
    if(hit.z<=0.||hit.z>limit||abs(hit.x)>=1.4||hit.y<0.||hit.y>=.30)return vec4(0.);
    vec4 c=textureLod(coastLight,bandUV(hit,band),lod);
    return vec4(c.rgb*c.a/max(vec3(c.a)-c.rgb,vec3(.001)),c.a);
  }
  vec4 coastAt(vec3 local,vec3 ray,float lod,float limit){
    vec3 origin=bayPoint(local);
    if(ray.y>.46||ray.y<-.18||ray.z>.52)return vec4(0.);
    vec4 result=vec4(0.);
    ${coastBands.map(({start,end,seed},i)=>`
    if(result.a<.999&&limit+length(origin.xz)>=${start}.){
      result+=(1.-result.a)*coastLayer(origin,ray,${i}.,${seed}.,vec2(${start}.,${end}.),lod,limit);
    }`).join('')}
    return result;
  }
  vec4 sceneAt(vec3 local,vec3 ray,float level){
    vec4 sky=skySample(ray,level);
    vec4 land=coastAt(local,ray,min(level,4.),1.e6);
    return vec4(land.rgb,0.)+(1.-land.a)*sky;
  }`;
