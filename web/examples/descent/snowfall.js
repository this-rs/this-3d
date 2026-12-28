import {Points,InstancedBufferGeometry,BufferAttribute,ShaderMaterial,Vector2,Vector3} from 'three';
import {precipitationExtinction,inspectionSnowRate} from './precipitation.js';
import {daylightAirGLSL} from '../../src/daylight.js';
import {hydrometeor} from '../../src/hydrometeors.js';

const water=hydrometeor('rain',.001),ice=hydrometeor('snow',.001);

// One entry per size bin, sampled once at construction. A melting
// aggregate changes volume and terminal velocity but retains its mass.
function population(geometry,seeds,flakes,samples){
  geometry.setAttribute('position',new BufferAttribute(seeds,3));
  geometry.setAttribute('crystal',new BufferAttribute(flakes,4,true));
  const rain=[],snow=[];
  for(let i=0;i<flakes.length;i+=4){
    const {drop,flake}=samples[flakes[i]];
    for(const [array,h] of [[rain,drop],[snow,flake]])
      array.push(h.diameter,h.aspect,h.speed,h.density);
  }
  geometry.setAttribute('water',new BufferAttribute(new Float32Array(rain),4));
  geometry.setAttribute('aggregate',new BufferAttribute(new Float32Array(snow),4));
}

function pair(flake){
  const drop=hydrometeor('rain',Math.cbrt(6*flake.mass/(Math.PI*water.density)));
  return {drop,flake};
}

// Wind and terminal velocity run in real seconds. Accelerating deposition
// for inspection does not turn the flakes into rain streaks.
export function createSnowfall({sun=new Vector3(.748,.36,-.567).normalize(),seed=0,dayObscuration={value:0}}={}){
  const count=3400,geometry=new InstancedBufferGeometry();
  // One draw for a continuous range of depths. Reuse the seed buffer,
  // not the same particle positions, across the half-octave sampling scales.
  geometry.instanceCount=12;
  const seeds=new Float32Array(count*3),flakes=new Uint8Array(count*4);
  let state=3819^seed;
  const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<count;i++){
    for(let k=0;k<3;k++)seeds[3*i+k]=random();
    // Independent size, spin variation, wrap scale and flutter.
    // A broad population of small crystals, a few larger aggregates.
    flakes[4*i]=Math.round(255*random()**2);
    for(let k=1;k<4;k++)flakes[4*i+k]=Math.floor(256*random());
  }
  population(geometry,seeds,flakes,Array.from({length:256},(_,i)=>
    pair(hydrometeor('snow',.002+.010*i/255))));
  const screen={value:null},resolution={value:new Vector2(640,360)},hasScene={value:false};
  const specimens={value:0},magnification={value:0},inspectRain={value:0};
  const clock={value:0},pixels={value:1};
  const drift=new Vector2(),wind=new Vector2();
  const flow=new Vector2(),liquid={value:0},strength={value:1},extinction={value:0};
  let previous;
  const material=new ShaderMaterial({uniforms:{
    screen,resolution,hasScene,specimens,magnification,inspectRain,dayObscuration,
    indices:{value:new Vector2(ice.index,water.index)},
    absorption:{value:water.absorption},iceAbsorption:{value:ice.absorption},
    clock,pixels,liquid,strength,extinction,sun:{value:sun},drift:{value:drift},wind:{value:wind}},
    transparent:true,depthWrite:false,
    vertexShader:daylightAirGLSL+`
    uniform float clock,pixels,liquid,strength,extinction;
    uniform vec2 drift,wind;
    uniform float specimens,magnification,inspectRain;
    uniform vec2 resolution;
    attribute vec4 crystal,water,aggregate;
    varying vec4 medium;
    varying vec3 incident;
    varying float solid;
    varying vec4 tint,shape;
    void main(){
      // Overlapping volumes give near flakes enough samples. Each has
      // its own period, in metres. Only wrapping depends on the viewer.
      float level=.5*float(gl_InstanceID);
      vec3 seed=fract(position+level*vec3(.618034,.414214,.732051));
      float span=(3.5+3.4*crystal.z)*exp2(.98*level);
      vec3 box=span*vec3(1.,.89,1.08);

      // A stable subset of each size class melts within the transition
      // band. Never multiply a changing terminal velocity by absolute time.
      float family=fract(crystal.w+.382*level+.21*position.x);
      float drop=step(family,liquid);
      // A melting particle disappears briefly between the two orbits,
      // so no visible speck teleports when the freezing level moves.
      float alive=smoothstep(0.,.04,abs(family-liquid));
      if(specimens>0.)drop=inspectRain;
      vec4 body=mix(aggregate,water,drop);
      float diameter=body.x,fall=body.z;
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
      // Rayleigh l=2 capillary mode, angular frequency sqrt(8σ/ρr³).
      // Keep volume fixed as the minor and major axes oscillate.
      float aspect=body.y;
      if(drop>.5){
        float omega=sqrt(64.*.073/(body.w*diameter*diameter*diameter));
        aspect+=.19*(1.-aspect)*sin(clock*omega+6.283185*family);
      }
      float breadth=diameter*pow(aspect,-1./3.);
      float size=breadth*scale;
      // Distant samples represent many subpixel particles.
      float farBand=smoothstep(2.,40.,depth);
      size+=mix(1.09,.42,drop)*smoothstep(3.,15.,depth)*(1.-.5*farBand);
      float width=sqrt(size*size+blur*blur),extent=sqrt(width*width+length2);
      gl_PointSize=min(54.,extent);
      shape=vec4(line,max(1.,min(extent,54.)/width),smoothstep(1.6,6.,size)*(size/width)*mix(1.,.42+.58*width/extent,drop));
      medium=vec4(drop,aspect,breadth,angle);
      solid=body.w/917.; // volume fraction of solid ice in an aggregate
      incident=normalize(eye);
      if(specimens>0.){
        float x=2.*(float(gl_VertexID)+.5)/specimens-1.;
        gl_Position=vec4(x,0.,-.99999,1.);
        gl_PointSize=breadth*magnification;
        shape=vec4(0.,1.,1.,1.);
        incident=normalize(vec3(x*.5*resolution.x/pixels,0.,-1.));
      }
      vec3 normal=normalize(vec3(turn.y,.45+crystal.y,turn.x));
      float light=abs(dot(normal,sun));
      float back=max(0.,dot(local,sun)/max(.01,length(local)));
      // These small sprites blend directly into the display buffer.
      vec3 colour=sqrt(dayFill(sun.y))*vec3(.50,.59,.71)
        +sqrt(dayBeam/vec3(2.2,1.81,1.42))*(vec3(.55,.48,.38)*light+.22*back*back);
      float coverage=min(1.,2.15*size*size/(width*extent));
      // A streak represents multiple unresolved drops in the shutter.
      float streak=min(.52,coverage*2.7+.31*size/width+.069*size);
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
      if(specimens>0.)tint.a=1.;
    }`,
    fragmentShader:daylightAirGLSL+`
    varying vec4 tint,shape,medium;
    varying vec3 incident;
    varying float solid;
    uniform vec2 resolution,indices;
    uniform float pixels;
    uniform sampler2D screen;
    uniform bool hasScene;
    uniform vec3 absorption,iceAbsorption;

    float fresnel(float cosine,float index){
      float a=(index-1.)/(index+1.);
      return a*a+(1.-a*a)*pow(clamp(1.-cosine,0.,1.),5.);
    }
    vec3 environment(vec3 ray){
      vec3 world=ray*mat3(viewMatrix);
      float sky=smoothstep(-.18,.15,world.y);
      vec3 colour=mix(vec3(.082,.081,.065)*dayFill(sun.y),
        mix(dayHorizon(world),vec3(.055,.185,.39)*dayFill(sun.y),smoothstep(.0,.75,world.y)),sky);
      colour=mix(colour,mix(vec3(.070,.072,.062),vec3(.48,.54,.63),sky)*dayFill(sun.y),dayObscuration);
      return colour+dayBeam*9.*pow(max(0.,dot(world,sun)),420.);
    }
    vec3 background(vec3 ray){
      vec2 uv=.5+ray.xy/max(.001,-ray.z)*pixels/resolution;
      // Taper to the environment before a ray leaves the camera. A
      // narrow linear strip here would print the rectangular frame.
      vec2 ellipse=(uv-.5)*vec2(2.,2.);
      float valid=1.-smoothstep(.48,1.,dot(ellipse,ellipse));
      if(!hasScene||valid<=0.)return environment(ray);
      vec3 display=textureLod(screen,uv,0.).rgb;
      return mix(environment(ray),sRGBTransferEOTF(vec4(display,1.)).rgb,valid);
    }
    // Intersect a unit spheroid in eye coordinates. The same quadratic
    // form gives both interface normals and the path length in water.
    vec3 metric(vec3 v,vec3 up,float k){return v+up*(k*dot(v,up));}
    vec4 lens(vec2 p,float aa){
      vec3 d=incident,right=normalize(cross(d,vec3(0.,1.,0.)));
      vec3 origin=right*p.x+cross(right,d)*p.y;
      vec3 up=viewMatrix[1].xyz;
      float k=1./(medium.y*medium.y)-1.;
      vec3 axis=metric(d,up,k);
      float a=dot(d,axis),b=dot(origin,axis);
      float h=b*b/a+1.-dot(origin,metric(origin,up,k));
      if(h<-aa)return vec4(0.);
      vec3 entry=origin-d*(b/a+sqrt(max(0.,h/a)));
      vec3 n=normalize(metric(entry,up,k));
      vec3 path=refract(d,n,1./indices.y);
      vec3 gradient=metric(path,up,k);
      float chord=max(0.,-2.*dot(entry,gradient)/dot(path,gradient));
      vec3 inner=-normalize(metric(entry+chord*path,up,k));
      vec3 outgoing=refract(path,inner,indices.y);
      float f=fresnel(-dot(d,n),indices.y);
      vec3 reflected=environment(reflect(d,n));
      vec3 radiance=reflected;
      if(dot(outgoing,outgoing)>.5){
        vec3 transmission=exp(-absorption*(.5*medium.z*chord));
        vec3 through=mix(background(outgoing)*transmission,reflected,fresnel(-dot(path,inner),indices.y));
        radiance=mix(through,reflected,f);
      }
      return vec4(sRGBTransferOETF(vec4(radiance,1.)).rgb,smoothstep(-aa,aa,h));
    }
    // Facets grow along three equivalent axes of hexagonal ice. Fold
    // onto the closest arm, then put short side branches at 60 degrees.
    // Successive growth bands share a history across the whole plate,
    // with small local changes in the length of each tip.
    float dendrite(vec2 p,float width,float habit){
      float a=atan(p.y,p.x+.00001);
      float arm=floor(a*0.954929659+.5);
      float f=a-arm*1.04719755;
      vec2 q=length(p)*vec2(cos(f),abs(sin(f)));
      float tip=.91+.047*sin(2.0943951*arm+habit)+.026*cos(arm*5.235988);
      float hub=max(q.x,.866*q.x+.5*q.y)-(.118+width);
      float band=.5+.5*cos(q.x*24.+habit);
      float core=width*(.63+.81*band)+.009;
      float stem=max(q.y-core,max(q.x-tip,.866*(q.x-tip)+.5*q.y));
      float side=q.x-.57735*q.y;
      float shift=.018*sin(habit);
      float group=clamp(floor((side-shift)*6.8+.5),1.,5.);
      float fork=shift+group/6.8;
      float reach=min(.42*fork,.58*(tip-fork))*(.95+.24*sin(group*4.+habit));
      float rib=abs(.866*(side-fork));
      float twig=max(rib-.58*width-.004,q.y+.46*rib-reach);
      float cap=max(abs(q.x-(tip-.115))*.866+q.y*.5,q.y)-(.034+width*.52);
      return min(min(stem,hub),min(cap,twig));
    }
    vec4 crystalLight(vec2 p,float aa){
      float spin=medium.w;
      vec2 t=vec2(cos(spin),sin(spin));
      vec2 q=mat2(t.x,-t.y,t.y,t.x)*p;
      float tilt=mix(medium.y,1.,.5+.5*cos(.7*spin));
      q.y/=tilt;
      float width=.30*solid+.017;
      float habit=medium.z*2430.;
      float front=dendrite(q,width,habit);
      float rear=dendrite(mat2(1.48,.57,-.57,1.48)*q+vec2(.15,-.11),width,habit+1.7);
      float dist=min(front,rear);
      float mask=1.-smoothstep(-aa,aa,dist);
      float bevel=1.-smoothstep(0.,max(.021,aa),abs(dist));
      float facet=smoothstep(-aa,aa,rear-front);
      // The broad transparent faces and the milky, rough joins transmit
      // different fractions of light. A second crystal occludes the first.
      vec3 n=vec3(t*sqrt(max(0.,1.-tilt*tilt)),tilt);
      if(dot(incident,n)>0.)n=-n;
      float f=fresnel(-dot(incident,n),indices.x);
      vec3 inside=refract(incident,n,1./indices.x);
      float edge=sin(6.*atan(q.y,q.x+.00001)+habit);
      vec3 exitNormal=normalize(n+vec3(t.y,-t.x,0.)*(.09*(2.*facet-1.)+.41*bevel*edge));
      vec3 ray=refract(inside,exitNormal,indices.x);
      float clear=smoothstep(-aa,aa,max(front,rear))*(1.-f);
      vec3 light=mix(tint.rgb*mix(.86,1.09,facet),sqrt(dayFill(sun.y)),.31+f*.42);
      if(hasScene&&mask>.0&&dot(ray,ray)>.5){
        vec3 through=background(ray)*exp(-iceAbsorption*(solid*medium.z));
        light=mix(light,sRGBTransferOETF(vec4(through,1.)).rgb,.50*clear);
      }
      light*=1.+bevel*(.34*edge-.14);
      return vec4(light,mask);
    }
    void main(){
      vec2 uv=(gl_PointCoord-.5)*vec2(2.,-2.);
      vec2 across=vec2(shape.y,-shape.x);
      vec2 p=uv+across*(dot(uv,across)*(shape.z-1.));
      float mask=1.-smoothstep(.06,1.,dot(p,p));
      vec4 colour=vec4(tint.rgb,mask);
      float aa=max(.001,length(dFdy(p))+length(dFdx(p)))*.5;
      if(tint.a>0.&&shape.w>0.&&dot(p,p)<1.1){
        vec4 resolved=medium.x>.5?lens(p,aa):crystalLight(p,aa);
        colour=mix(colour,resolved,shape.w);
      }
      gl_FragColor=vec4(colour.rgb,colour.a*tint.a);
    }`,
  });
  const mesh=new Points(geometry,material);
  mesh.frustumCulled=mesh.visible=false;
  mesh.renderOrder=14;
  let maxWidth=0;
  function resize(){
    const {x,y}=resolution.value;
    magnification.value=maxWidth?Math.min(200,.48*y,.76*x/specimens.value)/maxWidth:0;
  }
  return {mesh,setScene(texture,width,height){
    screen.value=texture;
    hasScene.value=!!texture;
    if(width>0&&height>0)resolution.value.set(width,height);
    resize();
  },inspect(phase,diameterMm=4){
    // Isolate actual particles at a common magnification, freezing
    // translation and shutter blur only. Retain the same shader and clock.
    if(mesh.geometry!==geometry)mesh.geometry.dispose();
    mesh.geometry=geometry;
    specimens.value=maxWidth=0;
    if(!phase)return;
    const sizes=[diameterMm].flat(),flakes=new Uint8Array(sizes.length*4);
    if(!sizes.length||sizes.length>256)throw new RangeError('Expected 1–256 specimens');
    const samples=sizes.map((d,i)=>{
      flakes.set([i,93,131,(217+97*i)%256],4*i);
      const particle=hydrometeor(phase,d*.001);
      return {drop:particle,flake:particle};
    });
    maxWidth=Math.max(...samples.map(({drop:h})=>h.diameter/Math.cbrt(h.aspect)));
    mesh.geometry=new InstancedBufferGeometry();
    mesh.geometry.instanceCount=1;
    population(mesh.geometry,new Float32Array(sizes.length*3),flakes,samples);
    specimens.value=sizes.length;
    inspectRain.value=Number(phase==='rain');
    resize();
  },update(time,rate,focal,front=null){
    mesh.visible=rate>0||specimens.value>0;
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
  },dispose(){if(mesh.geometry!==geometry)mesh.geometry.dispose();geometry.dispose();material.dispose();}};
}
