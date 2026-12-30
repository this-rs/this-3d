import {DataTexture,FloatType,Matrix3,NearestFilter,RGBAFormat,Vector4} from 'three';
import {stellarAtlas,nightFrame,side,atlasWidth} from './stellar-atlas.js';

// The immutable backing data is shared across sites. The only moving
// uniforms are a rotation and seven planets, even with thousands of stars.
export function createNightSky(){
  const {data,width,height}=stellarAtlas();
  const field=new DataTexture(data,width,height,RGBAFormat,FloatType);
  field.minFilter=field.magFilter=NearestFilter;
  field.needsUpdate=true;
  const axes=new Matrix3(),toEquatorial=new Matrix3();
  const positions=Array.from({length:7},()=>new Vector4());
  const colours=Array.from({length:7},()=>new Vector4());
  let bodies=[];
  function rotate(rotation){
    toEquatorial.copy(axes);
    if(rotation)toEquatorial.premultiply(rotation);
    toEquatorial.transpose();
  }
  return {
    uniforms:{nightMap:{value:field},nightToEq:{value:toEquatorial},
      nightPositions:{value:positions},nightColours:{value:colours}},
    get bodies(){return bodies;},
    update(day,hour,basis,solar){
      const current=nightFrame(day,hour,basis,solar);
      axes.fromArray(current.frame);
      bodies=current.bodies;
      rotate();
      for(let i=0;i<7;i++){
        const {direction,color,energy,radius}=bodies[i];
        // Store equatorial directions so a moving globe rotates every
        // point, including planets, with the same matrix.
        const [x,y,z]=direction,a=axes.elements;
        positions[i].set(a[0]*x+a[1]*y+a[2]*z,a[3]*x+a[4]*y+a[5]*z,a[6]*x+a[7]*y+a[8]*z,radius);
        colours[i].set(color[0],color[1],color[2],energy);
      }
    },
    rotate,dispose(){field.dispose();},
  };
}

export const nightGLSL=/* glsl */`
uniform highp sampler2D nightMap;
uniform mat3 nightToEq;
uniform vec4 nightPositions[7],nightColours[7];
int nightCell(vec3 v){
  vec3 d=abs(v);
  int face;
  vec2 uv;
  if(d.x>=d.y&&d.x>=d.z){face=v.x<0.?1:0;uv=v.yz/d.x;}
  else if(d.y>=d.z){face=v.y<0.?3:2;uv=v.zx/d.y;}
  else{face=v.z<0.?5:4;uv=v.xy/d.z;}
  const int cells=${side};
  ivec2 ij=clamp(ivec2((uv+1.)*float(cells)*.5),ivec2(0),ivec2(cells-1));
  return (face*cells+ij.y)*cells+ij.x;
}
vec4 nightTexel(int ix){
  const int w=${atlasWidth};
  return texelFetch(nightMap,ivec2(ix%w,ix/w),0);
}
vec3 nightRadiance(vec3 ray,vec3 solarDir,vec3 lunarDir,float rs,float rm,float reflected,float occulted,float space){
  float px=clamp(max(length(dFdx(ray)),length(dFdy(ray))),.00001,.004);
  float night=max(1.-smoothstep(-.30,-.045,solarDir.y),smoothstep(.97,1.,occulted)*.53);
  float dark=mix(night*smoothstep(0.,.07,ray.y),1.,space);
  if(dark<=0.)return vec3(0.);
  vec3 v=nightToEq*ray;
  float fromMoon=length(ray-lunarDir);
  float mask=smoothstep(rm-.55*px,rm+.55*px,fromMoon)*smoothstep(rs-.55*px,rs+.55*px,length(ray-solarDir));
  vec3 sum=vec3(0.);
  vec2 span=nightTexel(nightCell(v)).xy;
  float footprint=.76*px*px;
  for(int j=0;j<int(span.y);++j){
    vec4 point=nightTexel(int(span.x)+j);
    vec3 dp=point.xyz-v;
    float r2=dot(dp,dp)/footprint;
    if(r2<9.){
      vec3 rgb=mod(floor(point.w/vec3(1.,256.,65536.)),256.)/255.;
      sum+=5.*rgb*rgb*exp(-r2);
    }
  }
  for(int i=0;i<7;i++){
    vec4 p=nightPositions[i],c=nightColours[i];
    vec3 delta=p.xyz-v;
    float r2=dot(delta,delta)/(footprint+p.w*p.w);
    sum+=c.rgb*c.w*(exp(-.86*r2)+.025*exp(-.1*r2));
  }
  // Stronger extinction at the horizon, and loss of contrast in the
  // scattered light around a bright Moon. Apply before cloud coverage.
  float path=max(0.,inversesqrt(.0013+ray.y*ray.y)-1.)*(1.-space);
  vec3 air=exp(-vec3(.14,.20,.33)*path);
  float halo=reflected*(1.-space)/(1.+200.*fromMoon*fromMoon);
  return mask*dark*(air*sum/(1.+2.8*reflected+22.*halo)+vec3(.033,.043,.063)*halo);
}
`;
