import {Points,InstancedBufferGeometry,BufferAttribute,ShaderMaterial,Vector2,Vector3} from 'three';
import {precipitationExtinction,inspectionSnowRate} from './precipitation.js';
import {daylightAirGLSL} from '../../src/daylight.js';

// Wind and terminal velocity run in real seconds. Accelerating deposition
// for inspection does not turn the flakes into rain streaks.
export function createSnowfall({sun=new Vector3(.748,.36,-.567).normalize(),seed=0}={}){
  const count=3400,geometry=new InstancedBufferGeometry();
  // One draw for a continuous range of depths. Reuse the seed buffer,
  // not the same particle positions, across the half-octave sampling scales.
  geometry.instanceCount=12;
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
  const flow=new Vector2(),liquid={value:0},strength={value:1},extinction={value:0};
  let previous;
  const material=new ShaderMaterial({uniforms:{clock,pixels,liquid,strength,extinction,sun:{value:sun},drift:{value:drift},wind:{value:wind}},
    transparent:true,depthWrite:false,
    vertexShader:daylightAirGLSL+`
    uniform float clock,pixels,liquid,strength,extinction;
    uniform vec2 drift,wind;
    attribute vec4 crystal;
    varying vec4 tint,shape;
    void main(){
      // Overlapping volumes give near flakes enough samples. Each has
      // its own period, in metres. Only wrapping depends on the viewer.
      float level=.5*float(gl_InstanceID);
      vec3 seed=fract(position+level*vec3(.618034,.414214,.732051));
      float span=(3.5+3.4*crystal.z)*exp2(.98*level);
      vec3 box=span*vec3(1.,.89,1.08);
      float diameter=.0035+.0095*crystal.x;
      float fall=.36+.61*sqrt(crystal.x)+.31*crystal.y;
      // A stable subset of each size class melts within the transition
      // band. Never multiply a changing terminal velocity by absolute time.
      float family=fract(crystal.w+.382*level+.21*position.x);
      float drop=step(family,liquid);
      // A melting particle disappears briefly between the two orbits,
      // so no visible speck teleports when the freezing level moves.
      float alive=smoothstep(0.,.04,abs(family-liquid));
      diameter=mix(diameter,.0014+.0029*crystal.x,drop);
      fall=mix(fall,4.2+4.*sqrt(crystal.x),drop);
      vec3 travel=vec3(drift.x,-fall*clock,drift.y);
      vec3 centre=mod(seed*box+travel-cameraPosition,box)-box*.5;
      vec3 edge=abs(2.*centre/box);
      float rim=max(max(edge.x,edge.y),edge.z);
      float fade=1.-smoothstep(.70,1.,rim);
      if(level>0.)fade*=smoothstep(.18,.47,rim);
      // Neighbours share gusts. Smaller crystals turn more quickly.
      // Differentiate the same path for the projected shutter footprint.
      vec3 velocity=vec3(wind.x,-fall,wind.y);
      const vec3 axis=vec3(.39,.61,-.87);
      float phase=dot(centre+cameraPosition,axis)-1.36*clock;
      float rate=dot(velocity,axis)-1.36;
      float spin=2.1+2.7*(1.-crystal.x)+1.2*crystal.y;
      float angle=6.283185*family+spin*clock;
      vec2 gust=vec2(sin(phase),cos(phase)),turn=vec2(sin(angle),cos(angle));
      float flutter=1.-.96*drop;
      vec3 local=centre+flutter*(vec3(.18,.032,.15)*gust.xxy+vec3(.05,.014,.063)*turn.yxx);
      velocity+=flutter*(rate*vec3(.18,.032,-.15)*gust.yyx+spin*vec3(-.05,.014,.063)*turn.xyy);
      vec3 eye=mat3(viewMatrix)*local;
      gl_Position=projectionMatrix*vec4(eye,1.);
      // Terrain pushes out its near plane in flight. Preserve nearby
      // drops in that otherwise empty interval without disabling depth.
      gl_Position.z=max(gl_Position.z,-.99999*gl_Position.w);
      float depth=max(.12,-eye.z),scale=pixels/depth;
      vec3 speed=mat3(viewMatrix)*velocity;
      vec2 trail=(speed.xy+eye.xy*(speed.z/depth))*(mix(.004,.012,drop)*scale);
      float length2=dot(trail,trail);
      vec2 line=length2>.0001?trail*inversesqrt(length2):vec2(0.,1.);
      // Integrate unresolved particles and defocus those close to the
      // lens. Spreading the same crystal over more pixels costs opacity.
      float blur=1.62+.009*pixels*(1.-smoothstep(.24,1.75,depth));
      // Distant samples represent many subpixel particles. Integrate
      // their cross section, bounded to keep distant flakes unresolved.
      float size=diameter*scale;
      float farBand=smoothstep(2.,40.,depth);
      size+=mix(1.09,.42,drop)*smoothstep(3.,15.,depth)*(1.-.5*farBand);
      float width=sqrt(size*size+blur*blur),extent=sqrt(width*width+length2);
      gl_PointSize=min(54.,extent);
      shape=vec4(line,min(extent,54.)/width,(1.-drop)*smoothstep(2.,6.,size)*(2.*crystal.w-1.));
      vec3 normal=normalize(vec3(turn.y,.45+crystal.y,turn.x));
      float light=abs(dot(normal,sun));
      float back=max(0.,dot(local,sun)/max(.01,length(local)));
      // These small sprites blend directly into the display buffer.
      vec3 colour=sqrt(dayFill(sun.y))*vec3(.50,.59,.71)
        +sqrt(dayBeam/vec3(2.2,1.81,1.42))*(vec3(.55,.48,.38)*light+.22*back*back);
      float coverage=min(1.,2.15*size*size/(width*extent));
      // A streak represents multiple unresolved drops in the shutter.
      float streak=min(.66,coverage*3.+.33*size/width+.098*size);
      coverage=mix(coverage,streak,drop);
      float range=length(local);
      // Scattering by the air between this drop and the eye is already
      // included in the surfaces behind it. Fade its contrast only.
      fade*=alive*exp(-extinction*range);
      float glint=.5+.5*turn.x;
      // Rotating aggregates show both a shaded side against a bright
      // snowfield and a glint against the dark side of a ridge.
      colour*=mix(.67+.53*glint,.67+.61*glint,drop);
      coverage*=.80+.20*glint;
      tint=vec4(colour,min(.96,strength*coverage*fade*smoothstep(.14,.52,-eye.z)));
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
    const flux=front?rate:inspectionSnowRate;
    const rain=front?.rain??0,snow=front?.snow??inspectionSnowRate;
    extinction.value=precipitationExtinction(rain,snow);
    strength.value=1.22*Math.sqrt(flux/(flux+5));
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
