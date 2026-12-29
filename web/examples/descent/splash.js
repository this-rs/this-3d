import * as T from 'three';
import {daylightAirGLSL} from '../../src/daylight.js';

const gravity=9.81,columns=29,mid=(columns-1)/2;
// Match the runup chart's resolved velocity range. A finite height
// difference across two charts is not a water velocity.
const waterSpeed=v=>Math.max(-2,Math.min(2,v??0));
const maxLift=4.2;

// Only a fraction of the displaced water reaches the free surface.
// Specific kinetic energy sets jet speed, momentum flux sets how much
// of the lip stays intact. A faster strike atomises a larger fraction.
function discharge(flow,vx,vz,normal){
  const {volume,energy,dt}=flow;
  if(!(volume>0&&energy>0&&dt>0))return;
  const speed=Math.sqrt(2*energy/(1000*volume));
  const power=-Math.expm1(-volume*speed/(dt*.024));
  if(!(speed>.38&&power>.065))return;
  const slide=Math.hypot(vx,vz),incidence=normal/Math.max(.001,Math.hypot(slide,normal));
  const entry=Math.max(0,-incidence),exit=Math.max(0,incidence);
  // Limit the fastest coherent jet as energy goes to breakup and air.
  const jet=maxLift*Math.tanh(speed/maxLift);
  return {
    power,volume,radius:flow.radius,
    vx:waterSpeed(flow.currentX),vz:waterSpeed(flow.currentZ),vy:waterSpeed(flow.vertical),
    carry:jet*(.42+.2*exit)/Math.max(speed,slide),
    across:jet*(.34+.21*entry-.19*exit),
    lift:jet*(.49+.15*entry+.31*exit),
    drops:Math.round(18*Math.tanh(Math.sqrt(volume/.0004)*speed/7))
  };
}

// A fan of neighbouring jets leaves the free surface together. The
// leading edge travels furthest, the slower interior falls back first.
// One pooled, double-sided draw covers all active splashes.
function createSheets(sun,surfaceAt,groundAt,stats) {
  const capacity=18,rows=5;
  // Each cross section keeps its own launch time, position, velocity
  // and load. A new stroke can never pull the old lip along with it.
  const fans=Array.from({length:capacity},()=>({start:-Infinity,jets:new Float64Array(columns*8)}));
  const data=new T.InterleavedBuffer(new Float32Array(capacity*columns*rows*7),7);
  data.setUsage(T.DynamicDrawUsage);
  const geometry=new T.BufferGeometry(),indices=[];
  geometry.setAttribute('position',new T.InterleavedBufferAttribute(data,3,0));
  geometry.setAttribute('film',new T.InterleavedBufferAttribute(data,4,3));
  for(let i=0;i<capacity;i++)for(let j=0;j<columns-1;j++)for(let h=0;h<rows-1;h++){
    const a=(i*columns+j)*rows+h,b=a+rows;
    indices.push(a,b,a+1,b,b+1,a+1);
  }
  geometry.setIndex(indices);
  geometry.setDrawRange(0,0);
  const material=new T.ShaderMaterial({
    side:T.DoubleSide,forceSinglePass:true,transparent:true,depthWrite:false,
    uniforms:{sun:{value:sun}},
    vertexShader:/* glsl */`
      attribute vec4 film;
      varying vec3 world;
      varying vec4 flow;
      void main(){
        world=position;
        flow=film;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:daylightAirGLSL+/* glsl */`
      varying vec3 world;
      varying vec4 flow;
      // Coordinates ride with each jet. Thin spots open as the sheet
      // stretches, leaving the thicker rolled lip between the holes.
      float hash(vec2 p){
        vec3 q=fract(p.xyx*vec3(.1031,.11369,.13787));
        q+=dot(q,q.yzx+19.19);
        return fract((q.x+q.z)*q.y);
      }
      float noiseAt(vec2 p){
        vec2 i=floor(p),u=fract(p);
        u=u*u*(3.-2.*u);
        return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),
                   mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.)),u.x),u.y);
      }
      void main(){
        vec2 uv=flow.xy*vec2(13.,3.4);
        float life=flow.z,power=flow.w;
        float fold=noiseAt(uv);
        float textureFine=noiseAt(uv*2.7+fold);
        float spray=noiseAt(uv*vec2(4.3,7.5)+textureFine);
        // Fixed material volume thins as the physical area grows. Use
        // the Jacobian, independent of the camera or pixel density, so
        // a widely separating pair of jets cannot stretch a glass wall.
        vec3 area=cross(dFdx(world),dFdy(world));
        vec2 du=dFdx(flow.xy),dv=dFdy(flow.xy);
        float stretch=length(area)/max(1.e-12,abs(du.x*dv.y-du.y*dv.x));
        float rupture=smoothstep(.075,.32,stretch/(.7+.85*power));
        float border=flow.y-.65-.22*fold-.16*textureFine+.24*life;
        float lip=1.-smoothstep(0.,.11,abs(border));
        float thickness=mix(fold,textureFine,.47)+.10*lip-.21-.68*life+.38*(spray-.5);
        float edge=max(.035,.55*fwidth(thickness));
        float depth=thickness-.26*rupture;
        float intact=smoothstep(-edge,edge,depth)*(1.-smoothstep(-.05,.05,border));
        float rim=max(lip,1.-smoothstep(.0,.11,abs(depth)));
        vec3 n=area*inversesqrt(max(1.e-24,dot(area,area)));
        n=normalize(n+vec3(fold-.5,textureFine-.5,spray-.5)*(.71+.45*rim));
        vec3 v=normalize(cameraPosition-world);
        vec3 r=reflect(-v,n);
        float fresnel=.0204+.9796*pow(1.-clamp(abs(dot(v,n)),0.,1.),5.);
        vec3 sky=mix(vec3(.77,.85,.89),vec3(.17,.37,.59),sqrt(max(0.,r.y)));
        vec3 reflected=mix(vec3(.033,.107,.116),sky,smoothstep(-.09,.24,r.y));
        float glint=pow(max(0.,dot(r,sun)),145.);
        float froth=smoothstep(.31,.86,textureFine)*(1.-smoothstep(.16,.88,flow.y))*power;
        // Thin films transmit most light. The curved lip exposes sky on
        // the far side and glints, rather than a solid white contour.
        vec3 through=refract(-v,faceforward(n,-v,n),1./1.333);
        vec3 tint=mix(vec3(.021,.097,.109),sky,smoothstep(-.4,.28,through.y));
        vec3 colour=mix(tint,reflected,.28+.72*fresnel);
        colour=mix(colour,vec3(.73,.84,.83),.38*rim+.54*froth);
        colour=dayFill(sun.y)*colour+dayBeam/vec3(2.2,1.81,1.42)*vec3(1.,.92,.76)*glint;
        float opacity=.075+.45*fresnel+.47*rim+.62*froth+.77*glint;
        float fade=smoothstep(0.,.055,life)*(1.-smoothstep(.34,.86,life));
        float fragments=smoothstep(.05,.25,spray-.27*life);
        gl_FragColor=sRGBTransferOETF(vec4(colour,intact*fade*fragments*min(.91,opacity)));
      }`
  });
  const mesh=new T.Mesh(geometry,material);
  mesh.name='Nadir · breaking water sheets';
  mesh.renderOrder=1;
  mesh.visible=mesh.frustumCulled=false;
  let head=0;
  function fresh(x,z,t,power,member,random){
    const f=fans[head];
    head=(head+1)%capacity;
    f.member=member;f.angle=undefined;
    f.start=f.latest=f.end=t;
    f.x=x;f.z=z;f.power=power;f.seed=random()*8;
    f.left=0;f.right=columns-1;
    return f;
  }
  function section(f,j,t,x,y,z,vx,vy,vz,power){
    const k=j*8,a=f.jets;
    a[k]=t;a[k+1]=x;a[k+2]=y;a[k+3]=z;
    vy=Math.min(maxLift,vy);
    a[k+4]=vx;a[k+5]=vy;a[k+6]=vz;a[k+7]=power;
    f.end=Math.max(f.end,t+2*vy/gravity+.055);
  }

  // At a moving cut the two sides of the limb shed water at successive
  // *measured* positions. Join only consecutive samples of the same cut.
  // Entry ejects water across the track. Withdrawal carries a narrower
  // film higher, with more of the horizontal velocity of the limb.
  function sweep(x,z,t,power,vx,vz,random,member,normal,speed,flow){
    const angle=Math.atan2(vz,vx);
    let fan;
    for(const f of fans){
      if(f.member!==member||t<=f.latest||t-f.latest>.035||f.left===0)continue;
      if((x-f.x)**2+(z-f.z)**2>.145**2||Math.cos(angle-f.angle)<.6)continue;
      if(!fan||f.latest>fan.latest)fan=f;
    }
    const start=!fan;
    if(start){
      fan=fresh(x,z,t,power,member,random);
      fan.left=mid-3;fan.right=mid+3;
      fan.radius=(flow?.radius??(member<2?.045:member<4?.053:.039))*(.89+.22*random());
    }else{
      fan.left--;fan.right++;
      fan.latest=t;fan.x=x;fan.z=z;
    }
    fan.angle=angle;
    const rise=Math.min(3,Math.max(0,normal)),fall=Math.min(3,Math.max(0,-normal));
    const carry=flow?.carry??Math.min(.27+.055*rise,1.45/speed);
    const across=flow?.across??.11+.24*power+.12*fall+.042*speed;
    const lift=flow?.lift??.22+.43*power+.29*rise+.21*fall+.083*speed;
    const radius=fan.radius*(.85+.22*power);
    for(let j=fan.left;j<=fan.right;j+=start?1:fan.right-fan.left){
      // Wrap the initial front around the bow on entry, around the
      // trailing edge on withdrawal. Both end columns lie abeam.
      const offset=.5*Math.PI*(j-mid)/(mid-fan.left);
      const theta=angle+(flow&&normal<=0?offset:Math.PI-offset);
      const c=Math.cos(theta),s=Math.sin(theta);
      const u=x+c*radius,w=z+s*radius;
      const ridge=.94+.09*Math.sin(fan.seed+61*(t-fan.start)+.7*j)+.10*random();
      const out=across*(1.52-.52*ridge);
      const vy=flow?Math.max(.03,flow.vy+lift*ridge):Math.min(1.81,lift*ridge);
      section(fan,j,t,u,surfaceAt(u,w),w,(flow?.vx??0)+carry*vx+out*c,
        vy,(flow?.vz??0)+carry*vz+out*s,power);
    }
    return fan;
  }

  function launch(x,y,z,t,power,vx,vz,random,member,normal,flow){
    if(power<.17&&!flow)return;
    const speed=Math.hypot(vx,vz);
    if(member!==undefined&&speed>.18)return sweep(x,z,t,power,vx,vz,random,member,normal,speed,flow);
    // A vertical hit lacks a resolved sweep direction. Keep a single
    // short fan per local impact patch in this case.
    for(const f of fans){
      if(t-f.start<.088&&f.member===member&&power<f.power+.27&&(x-f.x)**2+(z-f.z)**2<.15**2)return;
    }
    const fan=fresh(x,z,t,power,member,random);
    const centre=(speed>.1?Math.atan2(vz,vx):random()*Math.PI*2)+.32*(random()-.5);
    const span=5.84-3.31*Math.min(1,speed/1.8),carry=Math.min(.29,.95/Math.max(.001,speed));
    const radius=flow?.radius??.043+.024*random();
    let phase=6.28*random(),lobe=6.28*random();
    for(let j=0;j<columns;j++){
      const u=j/(columns-1)-.5,angle=centre+span*u;
      const c=Math.cos(angle),s=Math.sin(angle);
      // Different launch speeds give a naturally scalloped edge. The
      // more vertical jets spend less of the impulse on radial travel.
      phase+=.83+.94*random();
      lobe+=.24+.19*random();
      const ridge=.83+.11*Math.sin(phase)+.105*Math.sin(lobe)+.067*random();
      if(flow){
        const px=x+c*radius,pz=z+s*radius,out=flow.across*(1.36-.53*ridge);
        section(fan,j,t,px,surfaceAt(px,pz),pz,flow.vx+flow.carry*vx+c*out,
          Math.max(.03,flow.vy+flow.lift*ridge),flow.vz+flow.carry*vz+s*out,power);
        continue;
      }
      const lift=(.41+1.54*power)*ridge*(1-2*u*u);
      const outward=(.18+.61*power)*(1.36-.53*ridge);
      section(fan,j,t,x+c*radius,y,z+s*radius,vx*carry+c*outward,lift,vz*carry+s*outward,power);
    }
    return fan;
  }

  function update(elapsed,reset){
    let n=0;
    stats.sheets=stats.jets=stats.height=0;
    for(const f of fans){
      if(reset){f.start=f.latest=-Infinity;continue;}
      if(!Number.isFinite(f.start)||elapsed<f.start||elapsed>=f.end)continue;
      const a=data.array,jets=f.jets,stride=rows*7;
      const start=n;
      n+=stride*f.left;
      for(let j=f.left;j<=f.right;j++){
        const k=8*j,age=Math.max(0,elapsed-jets[k]),lift=jets[k+5];
        const rise=age*lift,y=jets[k+2]-.5*gravity*age*age;
        const u=jets[k+1],w=jets[k+3],dx=age*jets[k+4],dz=age*jets[k+6];
        const root=Math.min(1,.5*gravity*age/lift),s=.18+.82*root*root;
        const px=u+dx*s,pz=w+dz*s;
        const water=surfaceAt(px,pz),floor=groundAt(px,pz);
        const first=rise>0?Math.min(1,Math.max(0,(Math.max(water,floor)-y)/rise)):0;
        const life=first===1?1:root;
        if(life<1){
          stats.jets++;
          stats.height=Math.max(stats.height,y+rise-jets[k+2]);
        }
        for(let h=0;h<rows;h++){
          const v=first+(1-first)*h/(rows-1),travel=.18+.82*v*v;
          a[n++]=u+travel*dx;
          a[n++]=Math.max(water,y+rise*v);
          a[n++]=w+travel*dz;
          a[n++]=f.seed+j/(columns-1);
          a[n++]=v;
          a[n++]=life;
          a[n++]=jets[k+7];
        }
      }
      // Collapse unused columns to a zero-area strip. This keeps the
      // draw index immutable as cuts grow by one sample on either side.
      const first=start+stride*f.left,end=start+stride*columns;
      for(let k=start;k<first;k+=stride)a.copyWithin(k,first,first+stride);
      for(let k=n;k<end;k+=stride)a.copyWithin(k,n-stride,n);
      n=end;
    }
    if(reset)head=0;
    geometry.setDrawRange(0,n/(7*columns*rows)*(columns-1)*(rows-1)*6);
    stats.sheets=n/(7*columns*rows);
    mesh.visible=n>0;
    if(n){
      data.clearUpdateRanges();
      data.addUpdateRange(0,n);
      data.needsUpdate=true;
    }
  }
  return {mesh,launch,update,dispose(){geometry.dispose();material.dispose();}};
}

// Each fixed-step contact releases a few drops. Keep launch data in world
// metres so the swimmer can move away without dragging the spray along.
export function createSplash({sun=new T.Vector3(.748,.36,-.567).normalize(),surfaceAt=()=>0,
  groundAt=()=>-Infinity,surfaceSample,onLand,onAir}={}) {
  const stats={sheets:0,jets:0,drops:0,height:0,waterHits:0,groundHits:0,emitted:0,skipped:0};
  const capacity=512,sheets=createSheets(sun,surfaceAt,groundAt,stats);
  const launch=new Float64Array(8*capacity);
  const clearance=new Float64Array(capacity),secondary=new Uint8Array(capacity);
  const buffer=new T.InterleavedBuffer(new Float32Array(4*capacity),4);
  buffer.setUsage(T.DynamicDrawUsage);
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.InterleavedBufferAttribute(buffer,3,0));
  geometry.setAttribute('diameter',new T.InterleavedBufferAttribute(buffer,1,3));
  const motion=new T.InterleavedBuffer(new Float32Array(4*capacity),4).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('velocity',new T.InterleavedBufferAttribute(motion,3,0));
  geometry.setAttribute('flightTime',new T.InterleavedBufferAttribute(motion,1,3));
  geometry.setDrawRange(0,0);
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{viewportHeight:{value:1},sun:{value:sun}},
    vertexShader:/* glsl */`
      attribute float diameter;
      attribute vec3 velocity;
      attribute float flightTime;
      uniform float viewportHeight;
      varying vec4 streak;
      varying vec3 eye;
      varying vec2 ligament;
      void main(){
        vec4 head=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*head;
        eye=normalize(cameraPosition-position);
        // A ligament rises behind the head of the jet, then pinches off
        // on its inertial-capillary time scale sqrt(rho*d^3/sigma).
        // Keep the head on its ballistic path, trailing towards launch.
        float capillary=sqrt(1000.*diameter*diameter*diameter/.072);
        float neck=1.-smoothstep(.92,2.85,flightTime/capillary);
        float trail=min(flightTime,min(.024,.38*capillary)*neck+.0034);
        // Project both ends of the chord, including perspective at the
        // edge of a wide-angle view. Never trail behind the launch point.
        float depth=max(.001,-head.z);
        vec2 sight=head.xy/depth;
        vec3 delta=mat3(modelViewMatrix)*(velocity+vec3(0.,4.905*trail,0.))*trail;
        vec2 v=(delta.xy+delta.z*sight)*(depth/max(.001,depth+delta.z));
        float s=length(v);
        float px=.5*viewportHeight*projectionMatrix[1][1]/depth;
        vec2 axis=s>.00001?v/s:vec2(1.,0.);
        // A tracer covers a small packet of spray. Preserve its projected
        // coverage as the packet becomes smaller than the filter kernel.
        float pixels=px*diameter*(1.57+.65*neck);
        float width=sqrt(pixels*pixels+1.96);
        // The chord uses mean velocity, the offset perpendicular to it
        // is the ballistic arc. Detached beads retain a short exposure.
        float bend=dot(vec2(-axis.y,axis.x),modelViewMatrix[1].xy+modelViewMatrix[1].z*sight);
        ligament=vec2(neck,bend*9.81*trail*trail*px/width);
        float tail=min(8.*width,px*s);
        float span=width+tail;
        gl_PointSize=clamp(span,1.,48.);
        gl_Position.xy-=axis*(tail*gl_PointSize/span)*gl_Position.w/
          viewportHeight*vec2(projectionMatrix[0][0]/projectionMatrix[1][1],1.);
        streak=vec4(axis,tail/width,pixels*pixels/(width*width));
      }`,
    fragmentShader:daylightAirGLSL+/* glsl */`
      varying vec4 streak;
      varying vec3 eye;
      varying vec2 ligament;
      void main(){
        vec2 q=(gl_PointCoord-.5)*vec2(2.,-2.);
        vec2 axis=streak.xy;
        float along=dot(q,axis)*(1.+streak.z),end=streak.z;
        float u=clamp(.5+.5*along/max(.01,end),0.,1.);
        // The narrow root recedes as the tip becomes a detached drop.
        float neck=ligament.x;
        float width=mix(1.,.36+.64*smoothstep(.26,.98,u),neck);
        vec2 perp=vec2(-axis.y,axis.x);
        float side=dot(q,perp)*(1.+end)-ligament.y*u*(1.-u);
        vec2 p=(perp*side+axis*(along-clamp(along,-end,end)))/width;
        float r2=dot(p,p);
        if(r2>=1.)discard;
        vec3 n=vec3(p,sqrt(1.-r2))*mat3(viewMatrix);
        vec3 r=reflect(-eye,n);
        float rim=smoothstep(.14,.73,r2);
        // Integrate unresolved sky and sun highlights over the packet.
        float resolved=smoothstep(.14,.81,streak.w);
        float glint=mix(.14,pow(max(dot(r,sun),0.),15.),resolved);
        float sky=smoothstep(-.22,.21,r.y);
        vec3 colour=mix(vec3(.032,.119,.133),vec3(.64,.81,.94),sky);
        colour+=vec3(.48,.52,.52)*rim;
        colour=dayFill(sun.y)*mix(vec3(.56,.74,.81),colour,resolved)
          +dayBeam/vec3(2.2,1.81,1.42)*vec3(1.7,1.56,1.22)*glint;
        float alpha=streak.w*(.48+.38*rim+.24*sky+1.9*glint)*mix(1.,.49+.51*u,neck);
        alpha=min(.97,alpha)*(1.-smoothstep(.46,1.,r2));
        gl_FragColor=sRGBTransferOETF(vec4(colour,alpha));
      }`
  });
  const mesh=new T.Points(geometry,material);
  mesh.add(sheets.mesh);
  mesh.renderOrder=1;
  mesh.visible=mesh.frustumCulled=false;
  let head=0,count=0,previous=-Infinity,clock=-Infinity,seed=0;
  function random() {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }

  function bead(t,x,z,vx,vy,vz,size,level){
    // Never evict an airborne particle and lose its pending return
    // impulse. Saturated pools skip a new droplet until one lands.
    if(count===capacity&&clock!==-Infinity){
      let free=0;
      while(Number.isFinite(launch[head*8])){
        if(++free===capacity){stats.skipped++;return;}
        head=(head+1)%capacity;
      }
    }
    stats.emitted++;
    const k=head*8;
    launch[k]=t;
    launch[k+1]=x;
    launch[k+2]=z;
    launch[k+3]=vx;
    launch[k+4]=Math.min(maxLift,vy);
    launch[k+5]=vz;
    launch[k+6]=size;
    launch[k+7]=level??surfaceAt(x,z);
    clearance[head]=secondary[head]=0;
    head=(head+1)%capacity;
    count=Math.min(capacity,count+1);
  }

  function shed(flow,fan,t,x,y,z,vx,vz){
    const drops=flow.drops;
    // A packet traces part of the lip. Limit the represented bead
    // volume to 0.5% of the swept volume, even for a shallow skim.
    const diameter=Math.min(.006,Math.cbrt(.005*flow.volume*6/(Math.PI*Math.max(1,drops))));
    for(let i=0;i<drops;i++){
      let launchTime=t,px=x,pz=z,level=y,dx,dz,dy;
      if(fan){
        const a=fan.jets,left=random()<.5;
        const k=8*(fan.start===t?fan.left+Math.floor((i+random())*(fan.right-fan.left+1)/drops)
          :left?fan.left:fan.right);
        const prev=k+(left?8:-8);
        const f=fan.start===t?0:(i+random())/drops;
        const g=1-f,b=f?prev:k;
        px=g*a[k+1]+f*a[b+1];level=g*a[k+2]+f*a[b+2];pz=g*a[k+3]+f*a[b+3];
        dx=g*a[k+4]+f*a[b+4];dy=g*a[k+5]+f*a[b+5];dz=g*a[k+6]+f*a[b+6];
        launchTime=g*a[k]+f*a[b];
      }else{
        // A continuing vertical strike shares the existing crown.
        const angle=2*Math.PI*(i+random())/drops;
        dx=flow.vx+flow.carry*vx+flow.across*Math.cos(angle);
        dz=flow.vz+flow.carry*vz+flow.across*Math.sin(angle);
        dy=flow.vy+flow.lift;
      }
      const scatter=flow.across*.84;
      const size=.24+.76*random();
      bead(launchTime,px,pz,dx+scatter*(random()-.5),
        Math.max(.03,flow.vy+(dy-flow.vy)*(1.43-.57*size+.26*random())),
        dz+scatter*(random()-.5),diameter*size,level);
    }
  }

  function impact(x,z,t,strength,vx=0,vz=0,member,normal=0,contact) {
    const flow=contact&&discharge(contact,vx,vz,normal);
    if(contact ? !flow : strength<.12)return;
    const power=flow?.power??Math.min(1,strength);
    seed=Math.round(t*100000)^Math.imul(Math.round(x*1000),7919)^Math.round(z*1000);
    const y=contact?.wave??surfaceAt(x,z);
    const dropSeed=seed;
    const fan=sheets.launch(x,y,z,t,power,vx,vz,random,member,normal,flow);
    seed=dropSeed;
    if(flow)return shed(flow,fan,t,x,y,z,vx,vz);
    // Break the same entrained volume into smaller beads at high
    // normal speed. The cube root keeps the mass budget independent
    // of the number of fragments.
    const fragments=member===undefined?1:1+Math.min(3,Math.abs(normal));
    const drops=Math.round(power*6*fragments);
    const scale=1/Math.cbrt(fragments);
    for(let i=0;i<drops;i++) {
      if(fan&&member!==undefined&&fan.angle!==undefined){
        // A plunging hand throws droplets sideways. An exiting one
        // takes a tight streak of water along its path. Sample the
        // actual sheet edges, even when the limb turns on the spot.
        const left=random()<.5,k=8*(left?fan.left:fan.right),a=fan.jets;
        // A hand can skim 14 cm in one tick. Stratify release over the
        // swept edge in space *and* time, avoiding a row of parallel
        // bursts. On the first tick there is no previous cut to join.
        const prev=k+(left?8:-8);
        const f=a[prev]<t?(i+random())/drops:0,g=1-f;
        const scatter=(normal<0?.65:.27)*power;
        bead(t+f*(a[prev]-t),g*a[k+1]+f*a[prev+1],g*a[k+3]+f*a[prev+3],
          g*a[k+4]+f*a[prev+4]+scatter*(2*random()-1),
          (g*a[k+5]+f*a[prev+5])*(.70+.88*random()),
          g*a[k+6]+f*a[prev+6]+scatter*(2*random()-1),
          scale*(.0014+.0043*random()),g*a[k+2]+f*a[prev+2]);
      }else{
        const angle=random()*2*Math.PI,s=Math.sin(angle),c=Math.cos(angle);
        const offset=.025+.085*random(),speed=(.25+random()*1.04)*power;
        bead(t,x+c*offset,z+s*offset,speed*c+Math.min(.9,Math.max(-.9,.26*vx)),
          .38+power*(.52+1.62*random()),speed*s+Math.min(.9,Math.max(-.9,.26*vz)),
          .002+.0045*random());
      }
    }
    // New beads share the launch position and tangent of the lip.
    // Once detached, their return and secondary impacts are ballistic.
    if(!fan)return;
    const jets=fan.jets;
    for(let j=fan.left;j<=fan.right;j++){
      const k=j*8,lift=jets[k+5];
      if(jets[k]!==t||lift<.67)continue;
      if(j>fan.left&&lift<jets[k-3]||j<fan.right&&lift<jets[k+13])continue;
      bead(t,jets[k+1],jets[k+3],jets[k+4],lift*(1.025+.085*random()),
        jets[k+6],.0026+.003*random());
    }
  }

  function reset(){
    stats.drops=stats.waterHits=stats.groundHits=stats.emitted=stats.skipped=0;
    clock=previous=-Infinity;
    head=count=0;
    mesh.visible=false;
    geometry.setDrawRange(0,0);
    sheets.update(0,true);
  }

  // Only the simulation advances the impacts. A second draw of the same
  // tick (mirror, recording, interpolation) must never feed the wake.
  function advance(dt,elapsed){
    if(elapsed<clock)reset();
    if(!(dt>0&&elapsed>clock))return;
    clock=elapsed;
    let active=0;
    for(let i=0;i<count;i++){
      const k=i*8,age=elapsed-launch[k];
      if(!Number.isFinite(age))continue;
      if(age<=1e-8){active++;continue;}
      const vx=launch[k+3],vy=launch[k+4],vz=launch[k+5],d=launch[k+6];
      const x=launch[k+1]+age*vx,z=launch[k+2]+age*vz;
      const water=surfaceAt(x,z),gap=launch[k+7]+age*(vy-.5*gravity*age)-water;
      if(gap>0&&groundAt(x,z)>=water+gap){
        stats.groundHits++;
        launch[k]=-Infinity;
        continue;
      }
      if(gap>0){
        clearance[i]=gap;
        active++;
        continue;
      }
      const started=launch[k];
      launch[k]=-Infinity;

      // Interpolate only the time of intersection. A freshly released
      // bead can already lie inside the updated wave. No separation
      // means no falling impact, even for a very short first substep.
      const span=Math.min(age,dt),h=clearance[i],b=(gap-h)/span+.5*gravity*span;
      if(h===0&&b<=0)continue;
      const closing=Math.sqrt(b*b+2*gravity*h);
      const hit=age-span+Math.min(span,(b+closing)/gravity);
      const u=launch[k+1]+hit*vx,v=launch[k+2]+hit*vz;
      const level=launch[k+7]+hit*(vy-.5*gravity*hit);
      if(groundAt(u,v)>=level){stats.groundHits++;continue;}
      // Use the local water frame at the hit, never a jump in chart
      // height divided by a tiny release interval. Height-only callers
      // approximate the wave velocity within the same physical bounds.
      const sample=surfaceSample?.(u,v),fall=vy-gravity*hit;
      const sx=sample?.slopeX??0,sz=sample?.slopeZ??0,n=Math.hypot(1,sx,sz);
      const cx=waterSpeed(sample?.currentX),cz=waterSpeed(sample?.currentZ);
      const cy=waterSpeed(sample?sample.vertical:fall+closing);
      const entry=(cy-fall+sx*(vx-cx)+sz*(vz-cz))/n;
      if(!(entry>0))continue;
      stats.waterHits++;
      // Weber number compares impact inertia with surface tension. A
      // strong cavity can eject one smaller drop; it cannot start a fan.
      const weber=1000*d*entry*entry/.072;
      const rebound=!secondary[i]&&d>.004&&weber>110;
      const jet=rebound?Math.min(.64,.26*entry):0;
      // Include the recoil of the smaller outgoing bead. The fine
      // ripple solver takes kg m/s, the broad wake a bounded strength.
      const transfer=d*d*d*(entry+.42**3*jet);
      const impulse=(1000*Math.PI/6)*transfer;
      onLand?.(u,v,started+hit,Math.min(.16,2.4e5*transfer),impulse);
      if(weber>45&&!secondary[i]){
        const area=4*d*d*Math.min(1,(weber-45)/180);
        onAir?.(u,v,area,.27*vx,.27*vz,3*d);
      }
      if(!rebound)continue;
      launch[k]=started+hit;
      launch[k+1]=u;launch[k+2]=v;
      // Retain 27% of tangential velocity, reversing only the normal
      // component. The smaller bead receives at most 26% of entry speed.
      const correction=(jet+.27*entry)/n;
      launch[k+3]=cx+.27*(vx-cx)-sx*correction;
      launch[k+4]=Math.min(maxLift,cy+.27*(fall-cy)+correction);
      launch[k+5]=cz+.27*(vz-cz)-sz*correction;
      launch[k+6]=.42*d;
      launch[k+7]=level;
      clearance[i]=Math.max(0,(age-hit)*(n*jet-.5*gravity*(age-hit)));
      secondary[i]=1;
      active++;
    }
    if(!active)head=count=0;
  }

  function update(elapsed,enabled,viewportHeight) {
    // With a simulation clock only advance/reset can cancel a return.
    // Flying out of view must not destroy the pending impact.
    if(clock===-Infinity&&(!enabled||elapsed<previous)){reset();return;}
    if(!enabled){
      mesh.visible=sheets.mesh.visible=false;
      stats.drops=stats.sheets=stats.jets=stats.height=0;
      geometry.setDrawRange(0,0);
      return;
    }
    sheets.update(elapsed,false);
    previous=elapsed;
    let n=0;
    for(let i=0;i<count;i++) {
      const k=i*8,age=Math.max(0,elapsed-launch[k]);
      if(!Number.isFinite(age))continue;
      const y=age*(launch[k+4]-.5*gravity*age);
      if(y<0&&clock===-Infinity)continue;
      stats.height=Math.max(stats.height,y);
      motion.array[n]=launch[k+3];
      motion.array[n+1]=launch[k+4]-gravity*age;
      motion.array[n+2]=launch[k+5];
      motion.array[n+3]=age;
      buffer.array[n++]=launch[k+1]+age*launch[k+3];
      buffer.array[n++]=y+launch[k+7];
      buffer.array[n++]=launch[k+2]+age*launch[k+5];
      buffer.array[n++]=launch[k+6];
    }
    stats.drops=n/4;
    mesh.visible=n>0||sheets.mesh.visible;
    geometry.setDrawRange(0,n/4);
    if(!n){
      if(clock===-Infinity)head=count=0;
      return;
    }
    material.uniforms.viewportHeight.value=viewportHeight;
    buffer.clearUpdateRanges();
    buffer.addUpdateRange(0,n);
    buffer.needsUpdate=true;
    motion.clearUpdateRanges();
    motion.addUpdateRange(0,n);
    motion.needsUpdate=true;
  }

  function dispose() {
    sheets.dispose();
    geometry.dispose();
    material.dispose();
  }
  return {mesh,stats,impact,advance,reset,update,dispose};
}
