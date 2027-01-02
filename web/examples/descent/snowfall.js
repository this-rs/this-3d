import {bulkAir} from './hail-lens.js';
import {hailLightGLSL} from './hail-light.js';
import {Vector4,Points,InstancedBufferGeometry,BufferAttribute,ShaderMaterial,Vector2,Vector3} from 'three';
import {precipitationExtinction,inspectionSnowRate} from './precipitation.js';
import {daylightAirGLSL} from '../../src/daylight.js';
import {hydrometeor} from '../../src/hydrometeors.js';

const water=hydrometeor('rain',.001),ice=hydrometeor('snow',.001);

// One entry per size bin, sampled once at construction. A melting
// aggregate changes volume and terminal velocity but retains its mass.
function population(geometry,seeds,flakes,samples){
  geometry.setAttribute('position',new BufferAttribute(seeds,3));
  geometry.setAttribute('crystal',new BufferAttribute(flakes,4,true));
  const rain=[],snow=[],stones=[];
  for(let i=0;i<flakes.length;i+=4){
    const {drop,flake,stone}=samples[flakes[i]];
    for(const [array,h] of [[rain,drop],[snow,flake],[stones,stone]])
      array.push(h.diameter,h.aspect,h.speed,h.density);
  }
  geometry.setAttribute('water',new BufferAttribute(new Float32Array(rain),4));
  geometry.setAttribute('hailstone',new BufferAttribute(new Float32Array(stones),4));
  geometry.setAttribute('aggregate',new BufferAttribute(new Float32Array(snow),4));
}

function pair(flake){
  const drop=hydrometeor('rain',Math.cbrt(6*flake.mass/(Math.PI*water.density)));
  // Hail grows in a separate convective population, never by merely
  // squeezing the water in one flake into a solid sphere.
  const stone=hydrometeor('hail',.005+1.1*(flake.diameter-.002));
  return {drop,flake,stone};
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
  const inspectHail={value:0},pellets={value:0},growth=new Vector2();
  const hailMotion=new Vector3(-1,0,0),hailSurface=new Vector4(.8,.66,0,1);
  const tiles={value:1},accretion=new Vector2(),airProfile=new Float32Array(12);
  const clock={value:0},pixels={value:1};
  const drift=new Vector2(),wind=new Vector2();
  const flow=new Vector2(),liquid={value:0},strength={value:1},extinction={value:0};
  let previous;
  const material=new ShaderMaterial({uniforms:{
    screen,resolution,hasScene,specimens,magnification,inspectRain,dayObscuration,
    inspectHail,pellets,tiles,airProfile:{value:airProfile},accretion:{value:accretion},hailMotion:{value:hailMotion},hailSurface:{value:hailSurface},growth:{value:growth},
    indices:{value:new Vector2(ice.index,water.index)},
    absorption:{value:water.absorption},iceAbsorption:{value:ice.absorption},
    clock,pixels,liquid,strength,extinction,sun:{value:sun},drift:{value:drift},wind:{value:wind}},
    transparent:true,depthWrite:false,
    vertexShader:daylightAirGLSL+`
    uniform float clock,pixels,liquid,strength,extinction;
    uniform vec2 drift,wind;
    uniform vec3 hailMotion;
    uniform float tiles;
    uniform float specimens,magnification,inspectRain,inspectHail,pellets;
    uniform vec4 hailSurface;
    uniform vec2 resolution;
    attribute vec4 crystal,water,aggregate,hailstone;
    varying vec4 medium;
    varying vec3 incident;
    varying float solid,identity;
    varying vec4 tint,shape;
    void main(){
      // Overlapping volumes give near flakes enough samples. Each has
      // its own period, in metres. Only wrapping depends on the viewer.
      float level=specimens>0.?0.:.5*float(gl_InstanceID);
      vec3 seed=fract(position+level*vec3(.618034,.414214,.732051));
      float span=(3.5+3.4*crystal.z)*exp2(.98*level);
      vec3 box=span*vec3(1.,.89,1.08);

      // A stable subset of each size class melts within the transition
      // band. Never multiply a changing terminal velocity by absolute time.
      float family=fract(crystal.w+.382*level+.21*position.x);
      float drop=1.-step(liquid,family);
      float pellet=step(1.-pellets,family);
      identity=fract(dot(crystal.yzw,vec3(.317,2.733,7.127))+.317*level);
      // A melting particle disappears briefly between the two orbits,
      // so no visible speck teleports when the freezing level moves.
      float transition=pellet>.5?min(.012,.28*pellets):.04;
      float alive=smoothstep(0.,transition,abs(family-liquid));
      if(pellets>0.)alive*=smoothstep(0.,min(.012,.28*pellets),abs(1.-family-pellets));
      if(specimens>0.){drop=inspectRain;pellet=inspectHail;}
      vec4 body=mix(mix(aggregate,water,drop),hailstone,pellet);
      bool tracked=pellet>.5&&hailMotion.x>=0.;
      float descent=body.z*clock;
      if(tracked){
        float relative=specimens>0.?1.:hailstone.x/.010;
        body.x=max(.00001,hailMotion.x*relative);
        body.z=hailMotion.y*sqrt(relative);
        descent=hailMotion.z*sqrt(relative);
        if(hailSurface.w<=0.){
          pellet=0.;
          drop=1.;
          body.y=clamp(1.03-62.*body.x,.56,1.);
          body.w=1000.;
        }
      }
      float diameter=body.x,fall=body.z;
      vec3 travel=vec3(drift.x,-descent,drift.y);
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
      float flutter=1.-.96*drop-.99*pellet;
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
      medium=vec4(drop+2.*pellet,aspect,breadth,angle);
      solid=body.w/917.; // volume fraction of solid ice in an aggregate
      incident=normalize(eye);
      if(specimens>0.){
        float x=2.*(float(gl_VertexID)+.5)/specimens-1.;
        gl_Position=vec4(x,0.,-.99999,1.);
        gl_PointSize=breadth*magnification;
        if(tiles>1.){
          // Tile a single magnified particle beyond WebGL point limits.
          // Even integer widths keep adjacent edges on pixel boundaries.
          vec2 tile=vec2(mod(float(gl_InstanceID),tiles),floor(float(gl_InstanceID)/tiles));
          gl_PointSize=2.*ceil(.5*min(.57*resolution.y,.94*resolution.x)/tiles);
          gl_Position.xy=(2.*tile+1.-tiles)*gl_PointSize/resolution;
        }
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
      if(tracked&&hailMotion.x==0.)tint.a=0.;
    }`,
    fragmentShader:daylightAirGLSL+`
    varying vec4 tint,shape,medium;
    varying vec3 incident;
    varying float solid,identity;
    uniform vec2 resolution,indices,growth,accretion;
    uniform float pixels,specimens,inspectHail,magnification,tiles;
    uniform vec4 hailSurface;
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
    vec3 hash3(float seed){
      vec3 q=fract(seed*vec3(.1031,.1030,.0973));
      q+=dot(q,q.yzx+33.33);
      return fract((q.xxy+q.yzz)*q.zyx);
    }
    float grain(vec2 p){
      vec2 i=floor(p),u=fract(p);
      u=u*u*(3.-2.*u);
      vec4 h=fract((dot(i,vec2(1.,57.))+vec4(0.,1.,57.,58.))*.1031);
      h*=h+33.33;
      h=fract(h*(h+h));
      return mix(mix(h.x,h.y,u.x),mix(h.z,h.w,u.x),u.y);
    }
    mat2 rotation(float a){
      float c=cos(a),s=sin(a);
      return mat2(c,s,-s,c);
    }
    ${hailLightGLSL}
    // Hexagonal basal plane. Each arm has an individual growth limit,
    // a tapered spine and alternating generations of sixty-degree ribs.
    float dendrite(vec2 p,float width,float habit){
      vec2 q=abs(p);
      if(q.y>.57735*q.x)q=abs(mat2(.5,-.8660254,.8660254,.5)*q);
      float tip=.9+.081*sin(dot(p,vec2(2.7,3.8))+habit);
      float core=width*(.96-.42*q.x+.22*cos(26.*q.x+habit));
      float stem=max(q.y-core,q.x+.43*q.y-tip);
      float hub=q.x-.113-width;
      float side=q.x-.57735*q.y;
      float spacing=.118+.021*cos(habit);
      float group=clamp(floor(side/spacing+.5),1.,7.);
      float fork=spacing*group;
      float rib=abs(.866*(side-fork));
      float reach=min(.45*fork,.65*(tip-fork))*(.91+.25*sin(group*4.+habit));
      float twig=max(rib-.54*width,q.y+.46*rib-reach);
      float barbs=max(abs(fract(q.y*13.+.5)-.5)*.077-.3*width,
        max(rib-.055,q.y-reach+.045));
      return min(min(stem,hub),min(barbs,twig));
    }
    // Intersect a tumbling, seeded stack of tilted plates. Keep the
    // nearest interface and the optical thickness of crystals behind it.
    vec4 crystalLight(vec2 p,float aa){
      float spin=medium.w;
      mat2 turn=rotation(spin*.68);
      float pitch=.78*sin(.49*spin+identity*4.);
      mat2 tumble=rotation(pitch);
      vec2 uv=turn*p;
      float size=smoothstep(.0018,.011,medium.z);
      float joined=growth.x*(.52+.48*size);
      float count=1.+joined*(6.+4.*size+identity*1.6);
      float cover=0.,layers=0.,nearest=-10.;
      vec2 local=vec2(0.),axis=vec2(1.,0.);
      float tilt=1.,width=.05,habit=0.,pixel=aa;
      for(int i=0;i<12;i++){
        float k=float(i);
        if(k>=count)break;
        vec3 h=hash3(identity*183.+k*3.71);
        vec3 j=hash3(identity*61.+k*7.53+31.);
        float a=k*2.39996+2.2*h.x;
        float offset=i==0?0.:min(.64,(.19+.44*sqrt(k/count))*(.75+.39*j.y));
        vec3 centre=vec3(vec2(cos(a),sin(a))*offset,(j.z-.5)*.42);
        centre.yz=tumble*centre.yz;
        float radius=i==0?mix(.92,.44,joined):min(.98-offset,.29+.30*h.z);
        vec2 delta=(uv-centre.xy)/radius;
        if(dot(delta,delta)>1.21)continue;
        float azimuth=6.283185*j.x;
        vec2 tangent=vec2(cos(azimuth),sin(azimuth));
        float cosine=.24+.76*abs(cos(1.39*h.y+.43*pitch));
        vec2 q=vec2(dot(tangent,delta),dot(vec2(-tangent.y,tangent.x),delta)/cosine);
        float px=aa/radius;
        float type=13.*h.x+7.*j.z;
        float thick=(.037+.23*solid+.083*growth.y)*(.74+.62*h.z);
        float distance=dendrite(q,thick,type);
        // Accreted droplets roughen and eventually bridge adjacent ribs.
        distance+=(grain(18.*q+type)-.5)*(.027+.077*growth.y);
        float mask=1.-smoothstep(-px,px,distance);
        if(mask<=0.)continue;
        float z=centre.z+radius*q.y*sqrt(1.-cosine*cosine);
        cover+=mask*(1.-cover);
        layers+=mask;
        if(z+mask*px>nearest){
          nearest=z+mask*px;
          axis=transpose(turn)*tangent;
          tilt=cosine;
          width=thick;
          habit=type;
          local=q;
          pixel=px;
        }
      }
      if(cover<=0.)return vec4(0.);
      // A bevel follows both sides of each vein. Distinct entry and
      // exit normals bend the scene through the thinner transparent tips.
      float e=clamp(pixel,.014,.042);
      float centre=dendrite(local,width,habit);
      vec2 gradient=vec2(dendrite(local+vec2(e,0.),width,habit),
                         dendrite(local+vec2(0.,e),width,habit))-centre;
      float frost=grain(38.*local+habit);
      vec3 u=vec3(axis,0.);
      vec3 v=vec3(vec2(-axis.y,axis.x)*tilt,sqrt(1.-tilt*tilt));
      vec3 face=cross(u,v);
      vec3 n=normalize(face+(u*gradient.x+v*gradient.y)*(.76/e)+
        (.12+.43*growth.y)*(frost-.5)*v);
      vec3 d=incident;
      if(dot(n,d)>0.)n=-n;
      float f=fresnel(-dot(d,n),indices.x);
      float joins=clamp(layers-cover,0.,2.);
      vec3 inside=refract(d,n,1./indices.x);
      vec3 ray=refract(inside,normalize(mix(n,face,.4)),indices.x);
      vec3 reflected=environment(reflect(d,n));
      vec3 through=reflected;
      if(dot(ray,ray)>.5)
        through=background(ray)*exp(-iceAbsorption*(solid*medium.z));
      vec3 light=mat3(viewMatrix)*sun;
      float glint=pow(max(0.,dot(reflect(d,n),light)),64.);
      float shadow=1.-.16*joins;
      float scatter=clamp(.43+.28*growth.y+.22*joins+.35*frost,0.,1.);
      vec3 milky=dayFill(sun.y)*vec3(.76,.87,.96)*(.73+.27*dot(n,viewMatrix[1].xyz))
        +dayBeam*(.42*max(0.,dot(n,light))+.09*abs(dot(face,light)));
      vec3 radiance=mix(mix(through,milky,scatter)*shadow,reflected,f)+dayBeam*glint*.81;
      return vec4(sRGBTransferOETF(vec4(radiance,1.)).rgb,cover);
    }
    void main(){
      vec2 uv=(gl_PointCoord-.5)*vec2(2.,-2.);
      if(tiles>1.)uv=(2.*gl_FragCoord.xy-resolution)/(medium.z*magnification);
      vec2 across=vec2(shape.y,-shape.x);
      vec2 p=uv+across*(dot(uv,across)*(shape.z-1.));
      float mask=1.-smoothstep(.06,1.,dot(p,p));
      vec4 colour=vec4(tint.rgb,mask);
      float aa=max(.001,length(dFdy(p))+length(dFdx(p)))*.5;
      if(tint.a>0.&&shape.w>0.&&dot(p,p)<1.1){
        vec4 resolved=medium.x>1.5?hailLight(p,aa):medium.x>.5?lens(p,aa):crystalLight(p,aa);
        colour=mix(colour,resolved,shape.w);
      }
      if(tiles>1.){
        // A fixed optical field separates the magnified specimen from
        // the landscape. Only the ice samples the real scene behind it.
        float radius=min(.28*resolution.y,.46*resolution.x);
        float r=length(gl_FragCoord.xy-.5*resolution)-radius;
        vec3 well=mix(vec3(.15,.23,.30),vec3(.034,.079,.114),smoothstep(-radius,0.,r));
        well=mix(well,vec3(.68,.85,.86),.70*smoothstep(-2.2,-.8,r));
        gl_FragColor=vec4(mix(well,colour.rgb,colour.a*tint.a),1.-smoothstep(-.8,.4,r));
      }else gl_FragColor=vec4(colour.rgb,colour.a*tint.a);
    }`,
  });
  const mesh=new Points(geometry,material);
  mesh.frustumCulled=mesh.visible=false;
  mesh.renderOrder=14;
  let maxWidth=0,hailScale=0;
  function resize(){
    const {x,y}=resolution.value;
    const single=specimens.value===1&&inspectHail.value&&hailScale>0;
    tiles.value=single?Math.max(2,Math.ceil(Math.min(.57*y,.94*x)/128)):1;
    if(specimens.value)mesh.geometry.instanceCount=tiles.value**2;
    magnification.value=single?Math.min(.52*y,.83*x)/hailScale:maxWidth?Math.min(248,.60*y,.90*x/specimens.value)/maxWidth:0;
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
    tiles.value=1;
    if(!phase)return;
    const sizes=[diameterMm].flat(),flakes=new Uint8Array(sizes.length*4);
    if(!sizes.length||sizes.length>256)throw new RangeError('Expected 1–256 specimens');
    const samples=sizes.map((d,i)=>{
      // Each site retains its specimen identities across loupe toggles.
      flakes.set(geometry.attributes.crystal.array.subarray(i*4,i*4+4),i*4);
      flakes[4*i]=i;
      const particle=hydrometeor(phase,d*.001);
      return {drop:particle,flake:particle,stone:particle};
    });
    maxWidth=Math.max(...samples.map(({drop:h})=>h.diameter/Math.cbrt(h.aspect)));
    mesh.geometry=new InstancedBufferGeometry();
    mesh.geometry.instanceCount=1;
    population(mesh.geometry,new Float32Array(sizes.length*3),flakes,samples);
    specimens.value=sizes.length;
    inspectRain.value=Number(phase==='rain');
    inspectHail.value=Number(phase==='hail');
    resize();
  },update(time,rate,focal,front=null){
    mesh.visible=rate>0||specimens.value>0;
    const flux=front?rate:inspectionSnowRate;
    const rain=front?.rain??0,snow=front?.snow??inspectionSnowRate;
    // Heavy stones carry more mass per visible sample and spend less
    // time in a viewing volume. Keep sparse hail within the same draw.
    const hail=front?.hail??0,weight=rain+snow+.12*hail;
    pellets.value=weight>0?.12*hail/weight:0;
    liquid.value=weight>0?rain/weight:0;
    const dt=previous===undefined?0:Math.max(0,time-previous);
    const body=front?.hailBody;
    if(body){
      const {diameter,speed,ice,water,dry,wet,roughness}=body;
      const frozen=ice/Math.max(1e-15,ice+water);
      // Integrate changing fall speed so a new diameter never shifts the
      // whole population by the speed difference times absolute time.
      const distance=hailMotion.x<0||time<previous?speed*time:
        hailMotion.z+.5*(hailMotion.y+speed)*dt;
      hailMotion.set(ice+water>0?diameter:0,speed,distance);
      // Fraction of the radius built up by collection. Porosity drives
      // internal scattering. The same size can carry different ice masses.
      const original=Math.max(0,ice+(body.melted??0)-dry-wet);
      const volume=Math.max(1e-16,Math.PI/6*diameter**3-water/1000);
      const shell=Math.max(0,1-Math.cbrt(original/(450*volume)));
      accretion.set(shell,bulkAir(body));
      if(body.porosity)airProfile.set(body.porosity);
      else airProfile.fill(accretion.y);
      hailSurface.set(roughness,dry+wet>0?dry/(dry+wet):1,Math.min(1,18*(1-frozen)),frozen);
    }else{
      hailMotion.set(-1,0,0);
      accretion.set(.5,.2);
      airProfile.fill(.2);
      hailSurface.set(.8,.66,0,1);
    }
    hailScale=body?front.hailScale??.010:0;
    resize();
    growth.set(front?.aggregation??.86,front?.rime??.22);
    extinction.value=precipitationExtinction(rain,snow,hail,body);
    strength.value=1.22*Math.sqrt(flux/(flux+5));
    // A paused or scrubbed track must recover the same orientation even
    // while wind and waves keep running. Slow the tumble for inspection.
    clock.value=body&&specimens.value&&Number.isFinite(body.time)?body.time*.003:time;
    pixels.value=focal;
    // Analytic advection keeps seeking and sparse redraws deterministic.
    const a=.64*time,b=1.47*time,c=.91*time;
    drift.set(.69*time+.53*Math.sin(a)+.21*Math.sin(b),.11*time+.45*Math.sin(c));
    wind.set(.69+.53*.64*Math.cos(a)+.21*1.47*Math.cos(b),.11+.45*.91*Math.cos(c));
    if(front){
      const east=(front.east??.69)-.69,south=(front.south??.11)-.11;
      flow.x+=dt*east;
      flow.y+=dt*south;
      drift.add(flow);
      wind.x+=east;
      wind.y+=south;
    }
    previous=front?time:undefined;
  },dispose(){if(mesh.geometry!==geometry)mesh.geometry.dispose();geometry.dispose();material.dispose();}};
}
