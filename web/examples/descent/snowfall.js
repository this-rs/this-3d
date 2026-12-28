import {Points,BufferGeometry,BufferAttribute,ShaderMaterial,Vector2,Vector3} from 'three';
import {daylightAirGLSL} from '../../src/daylight.js';

// Wind and terminal velocity run in real seconds. Accelerating deposition
// for inspection does not turn the flakes into rain streaks.
export function createSnowfall({sun=new Vector3(.748,.36,-.567).normalize(),seed=0}={}){
  const count=3400,geometry=new BufferGeometry();
  const seeds=new Float32Array(count*3),flakes=new Uint8Array(count*4);
  let state=3819^seed;
  const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<count;i++){
    for(let k=0;k<3;k++)seeds[3*i+k]=random();
    // Independent size, fall-speed variation, wrap scale and flutter.
    // A broad population of small crystals, a few larger aggregates.
    flakes[4*i]=Math.round(255*random()**2);
    for(let k=1;k<4;k++)flakes[4*i+k]=Math.floor(256*random());
  }
  geometry.setAttribute('position',new BufferAttribute(seeds,3));
  geometry.setAttribute('crystal',new BufferAttribute(flakes,4,true));
  const clock={value:0},pixels={value:1};
  const drift=new Vector2(),wind=new Vector2();
  const flow=new Vector2(),liquid={value:0},strength={value:1};
  let previous;
  const material=new ShaderMaterial({uniforms:{clock,pixels,liquid,strength,sun:{value:sun},drift:{value:drift},wind:{value:wind}},
    transparent:true,depthWrite:false,
    vertexShader:daylightAirGLSL+`
    uniform float clock,pixels,liquid,strength;
    uniform vec2 drift,wind;
    attribute vec4 crystal;
    varying vec4 tint,shape;
    void main(){
      // Overlapping volumes give near flakes enough samples. Each has
      // its own period, in metres. Only wrapping depends on the viewer.
      float span=3.2+12.6*crystal.z*crystal.z;
      vec3 box=span*vec3(1.,.89,1.08);
      float diameter=.0028+.0085*crystal.x;
      float fall=.36+.61*sqrt(crystal.x)+.31*crystal.y;
      // A stable subset of each size class melts within the transition
      // band. Never multiply a changing terminal velocity by absolute time.
      float drop=step(crystal.w+.001,liquid);
      diameter=mix(diameter,.0014+.0029*crystal.x,drop);
      fall=mix(fall,4.2+4.*sqrt(crystal.x),drop);
      vec3 travel=vec3(drift.x,-fall*clock,drift.y);
      vec3 centre=mod(position*box+travel-cameraPosition,box)-box*.5;
      vec3 edge=abs(2.*centre/box);
      float fade=1.-smoothstep(.73,1.,max(max(edge.x,edge.y),edge.z));
      // Neighbours share gusts. Smaller crystals turn more quickly.
      // Differentiate the same path for the projected shutter footprint.
      vec3 velocity=vec3(wind.x,-fall,wind.y);
      const vec3 axis=vec3(.39,.61,-.87);
      float phase=dot(centre+cameraPosition,axis)-1.36*clock;
      float rate=dot(velocity,axis)-1.36;
      float spin=2.1+2.7*(1.-crystal.x)+1.2*crystal.y;
      float angle=6.283185*crystal.w+spin*clock;
      vec2 gust=vec2(sin(phase),cos(phase)),turn=vec2(sin(angle),cos(angle));
      float flutter=1.-.96*drop;
      vec3 local=centre+flutter*(vec3(.18,.032,.15)*gust.xxy+vec3(.05,.014,.063)*turn.yxx);
      velocity+=flutter*(rate*vec3(.18,.032,-.15)*gust.yyx+spin*vec3(-.05,.014,.063)*turn.xyy);
      vec3 eye=mat3(viewMatrix)*local;
      gl_Position=projectionMatrix*vec4(eye,1.);
      float depth=max(.2,-eye.z),scale=pixels/depth;
      vec3 speed=mat3(viewMatrix)*velocity;
      vec2 trail=(speed.xy+eye.xy*(speed.z/depth))*(.005*scale);
      float length2=dot(trail,trail);
      vec2 line=length2>.0001?trail*inversesqrt(length2):vec2(0.,1.);
      // Integrate unresolved particles and defocus those close to the
      // lens. Spreading the same crystal over more pixels costs opacity.
      float blur=1.36+.008*pixels*(1.-smoothstep(.25,1.42,depth));
      float size=diameter*scale;
      float width=sqrt(size*size+blur*blur),extent=sqrt(width*width+length2);
      gl_PointSize=min(22.,extent);
      shape=vec4(line,min(extent,22.)/width,(1.-drop)*smoothstep(2.,6.,size)*(2.*crystal.w-1.));
      vec3 normal=normalize(vec3(turn.y,.45+crystal.y,turn.x));
      float light=abs(dot(normal,sun));
      float back=max(0.,dot(local,sun)/max(.01,length(local)));
      // These small sprites blend directly into the display buffer.
      vec3 colour=sqrt(dayFill(sun.y))*vec3(.50,.59,.71)
        +sqrt(dayBeam/vec3(2.2,1.81,1.42))*(vec3(.55,.48,.38)*light+.22*back*back);
      float coverage=min(1.,1.62*size*size/(width*extent));
      // A streak represents multiple unresolved drops in the shutter.
      coverage=mix(coverage,min(.42,coverage*4.+.075*size),drop);
      tint=vec4(colour,strength*.89*coverage*fade*smoothstep(.22,.62,depth));
    }`,
    fragmentShader:`
    varying vec4 tint,shape;
    void main(){
      vec2 uv=(gl_PointCoord-.5)*vec2(2.,-2.);
      vec2 p=vec2(dot(uv,shape.xy),dot(uv,vec2(shape.y,-shape.x))*shape.z);
      // Only a resolved aggregate can show an uneven silhouette.
      p.y+=shape.w*(.14-.42*p.x*p.x);
      float mask=1.-smoothstep(.06,1.,dot(p,p));
      gl_FragColor=vec4(tint.rgb,tint.a*mask);
    }`,
  });
  const mesh=new Points(geometry,material);
  mesh.frustumCulled=mesh.visible=false;
  mesh.renderOrder=14;
  return {mesh,update(time,rate,focal,front=null){
    mesh.visible=rate>0;
    liquid.value=front&&rate>0?front.rain/rate:0;
    strength.value=front?Math.min(1,Math.sqrt(rate/11)):1;
    clock.value=time;
    pixels.value=focal;
    // Analytic advection keeps seeking and sparse redraws deterministic.
    const a=.64*time,b=1.47*time,c=.91*time;
    drift.set(.69*time+.53*Math.sin(a)+.21*Math.sin(b),.11*time+.45*Math.sin(c));
    wind.set(.69+.53*.64*Math.cos(a)+.21*1.47*Math.cos(b),.11+.45*.91*Math.cos(c));
    if(front){
      const dt=previous===undefined?0:Math.max(0,time-previous);
      flow.x+=dt*(front.east-.69);
      flow.y+=dt*(front.south-.11);
      drift.add(flow);
      wind.x+=front.east-.69;
      wind.y+=front.south-.11;
    }
    previous=front?time:undefined;
  },dispose(){geometry.dispose();material.dispose();}};
}
