import {BufferAttribute,BufferGeometry,Points,Sphere,ShaderMaterial,Vector4} from 'three';
import {surfGLSL} from '../../src/surf.js';
import {oceanGLSL} from '../../src/ocean.js';
import {seaCurveGLSL} from '../../src/scene-water.js';
import {daylightAirGLSL} from '../../src/daylight.js';

// One bounded draw for wind-blown spray. Every candidate belongs to a
// fixed square of sea and a launch interval. Evaluate the breaking crest
// at launch, not under the moving plume. No history buffer or readback.
const side=112;
const launchSurf=/* glsl */`
  ${surfGLSL}
  vec2 launchSurf(vec2 p){
    vec3 past;vec2 orbit;vec4 bed;float loss;
    vec4 wave=surfWave(p,surfChart.z,past,orbit,bed,loss);
    float wet=smoothstep(.08,.55,bed.x);
    return vec2(wave.z,wet*(wave.w+.12*loss*smoothstep(.0,.3,wave.z)));
  }
`;
const offshore=/* glsl */`
  uniform float sprayTime;
  uniform vec2 oceanCurrent,localWindDirection;
  float seconds;
  ${oceanGLSL}
  #ifdef COASTAL_SEA
    #define OCEAN_PACKETS
    ${launchSurf}
  #endif
  vec2 launch(vec2 p,float age){
    seconds=sprayTime-age;
    #ifdef COASTAL_SEA
    return launchSurf(p+age*oceanCurrent);
    #else
    return oceanWave(p+age*oceanCurrent,.12).zw;
    #endif
  }
`;
const breakers=/* glsl */`
  uniform vec4 uWaterWind,uWaterFlow;
  uniform float uTime;
  uniform vec2 bounds;
  float seconds;
  #define OCEAN_PACKETS
  ${oceanGLSL}
  ${launchSurf}
  vec2 launch(vec2 p,float age){
    seconds=uTime-age;
    return launchSurf(p+age*uWaterFlow.zw);
  }
`;
function local(count){
  return /* glsl */`
  ${seaCurveGLSL}
  uniform vec4 uSeaCurve[${count}],uWaves[${count}],uWaterWind,uWaterFlow;
  uniform float uTime;
  uniform vec2 bounds;
  vec2 launch(vec2 p,float age){
    vec2 wave=vec2(0.);
    for(int i=0;i<${count};i++){
      vec4 q=uWaves[i];
      float k=length(q.xy);
      float turn=dot(q.xy,p)+q.w-age*(sqrt(9.81*k)*uWaterWind.w-dot(q.xy,uWaterFlow.zw));
      vec2 gradient=q.xy;
      if(uSeaPackets)turn+=curvePhase(uSeaCurve[i],p-uSeaParcel.xy+age*uSeaParcel.zw,gradient);
      float y=q.z*sin(turn);
      wave+=y*vec2(1.,k);
    }
    return wave;
  }`;
}

export function spindrift(uniforms,water){
  const geometry=new BufferGeometry();
  // gl_VertexID enumerates cells. One byte per candidate sets the count.
  geometry.setAttribute('position',new BufferAttribute(new Uint8Array(side*side),1));
  geometry.boundingSphere=new Sphere(undefined,120);
  const port=new Vector4();
  const inputs=water?{bounds:{value:[water.parameters.width*.5,water.parameters.height*.5]}}:
    {sprayTime:uniforms.seconds};
  const material=new ShaderMaterial({
    uniforms:{...uniforms,...inputs,sprayPort:{value:port}},
    defines:water?{LOCAL_SEA:1,...(uniforms.surfChart?{WET_LAUNCH:1}:{})}:(uniforms.surfChart?{COASTAL_SEA:1}:{}),
    depthWrite:false,transparent:true,
    vertexShader:/* glsl */`
      ${water?(uniforms.surfChart?breakers:local(uniforms.uWaves.value.length)):offshore}
      uniform vec4 sprayPort;
      varying vec3 mist;
      varying vec2 trail;
      vec3 randomCell(vec3 p){
        p=fract(p*vec3(.1031,.1030,.0973));
        p+=dot(p,p.yxz+33.33);
        return fract((p.xxy+p.yxx)*p.zyx);
      }
      void main(){
        gl_Position=vec4(2.,2.,2.,1.);
        gl_PointSize=1.;
        vec3 eye=(cameraPosition-modelMatrix[3].xyz)*mat3(modelMatrix);
        if(abs(eye.y)>100.)return;
        const float side=${side}.;
        float id=float(gl_VertexID);
        vec2 cell=vec2(mod(id,side),floor(id/side))+floor(eye.xz/1.5)-.5*side;
        vec3 seed=randomCell(vec3(cell,.17));
        #ifdef LOCAL_SEA
          vec2 wind=-uWaterWind.xy;
          float time=uTime;
        #else
          vec2 wind=localWindDirection;
          float time=sprayTime;
        #endif
        float phase=time/1.25+seed.x,age=1.25*fract(phase);
        vec3 jet=randomCell(vec3(cell,floor(phase)));
        vec2 p=1.5*(cell+jet.xy);
        float radius=distance(p,eye.xz);
        if(radius>79.)return;
        #ifdef LOCAL_SEA
          if(any(greaterThan(abs(p),bounds)))return;
        #endif
        vec2 wave=launch(p,age);
        float strength=smoothstep(.115,.25,wave.y);
        if(strength<=.001)return;
        // A short ballistic plume. Wind accelerates the fine drops
        // downwind. Weight by launch strength and dissolve as they fall.
        float lift=(2.3+3.45*jet.z)*(.6+.4*strength);
        float rise=age*(lift-4.905*age);
        if(rise<=0.)return;
        p+=age*((3.+4.*seed.y+2.25*age)*wind+(seed.z-.5)*vec2(-wind.y,wind.x));
        #ifdef WET_LAUNCH
          if(surfDepth(p).x<.12)return;
        #endif
        vec4 v=modelViewMatrix*vec4(p.x,wave.x+rise,p.y,1.);
        if(v.z>=-.12)return;
        gl_Position=projectionMatrix*v;
        vec3 velocity=mat3(modelViewMatrix)*vec3(wind.x*6.,lift-9.81*age,wind.y*6.);
        vec2 projected=velocity.xy-velocity.z*v.xy/v.z;
        trail=projected*vec2(1.,-1.)/max(.01,length(projected));
        float diameter=(.36+1.12*seed.y+1.1*age)*(.48+.52*strength);
        float px=.5*sprayPort.w*projectionMatrix[1][1]*diameter/(-v.z);
        gl_PointSize=clamp(px,1.,56.);
        float fade=smoothstep(0.,.21,rise)*(1.-smoothstep(.45,1.22,age));
        fade*=(1.-smoothstep(60.,100.,abs(eye.y)))*(1.-smoothstep(54.,79.,radius))*smoothstep(.5,3.,-v.z);
        mist=vec3(strength*fade*min(1.,px*px),seed.yz);
      }`,
    fragmentShader:/* glsl */`
      varying vec3 mist;
      varying vec2 trail;
      #ifdef LOCAL_SEA
        uniform vec4 uWaterLight;
      #else
        ${daylightAirGLSL}
      #endif
      void main(){
        vec2 p=gl_PointCoord*2.-1.;
        vec2 lateral=vec2(-trail.y,trail.x);
        float forward=dot(p,trail);
        float spread=1.86+.68*mist.y+.44*forward;
        float offset=dot(p,lateral)*spread+.24*forward*forward;
        float r=forward*forward+offset*offset;
        if(r>=1.)discard;
        vec3 hash=fract(vec3(p.xyx+mist.yzy)*vec3(73.23,63.31,85.12));
        hash+=dot(hash,hash.yzx+19.19);
        float scatter=fract((hash.x+hash.y)*hash.z);
        float opacity=mist.x*(.038+.28*scatter*scatter)*(.86+.38*forward)*(1.-r)*(1.-r);
        #ifdef LOCAL_SEA
          vec3 light=vec3(.73,.83,.88)*max(0.,uWaterLight.w)+.015*uWaterLight.rgb;
          gl_FragColor=vec4(light,opacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        #else
          vec3 light=dayFill(sun.y)*vec3(.66,.79,.87)+.13*dayBeam;
          gl_FragColor=sRGBTransferOETF(vec4(light,opacity));
        #endif
      }`
  });
  const points=new Points(geometry,material);
  points.name='Nadir · embruns';
  points.frustumCulled=false;
  points.raycast=()=>{};
  points.renderOrder=1;
  points.onBeforeRender=renderer=>{renderer.getCurrentViewport(port);};
  return {points,dispose(){points.removeFromParent();geometry.dispose();material.dispose();}};
}
