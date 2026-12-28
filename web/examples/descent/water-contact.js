import * as T from 'three';
import {daylightAirGLSL} from '../../src/daylight.js';
import {hydrometeor,representative} from '../../src/hydrometeors.js';

import {impactGrid,impactFrequency,impactSpan} from './precipitation.js';

const saturate=x=>Math.max(0,Math.min(1,x));
const radius=4,stride=16,rimSegments=72;
const past=Math.ceil(.36*impactFrequency),future=Math.ceil(.19*impactFrequency);
// 7×7 tiles per tick. The central 3×3 may transition to full density.
const capacity=9*(past+future+1)+49*Math.ceil((past+future+1)/8);

// Normal kinetic energy relative to the moving receiver. A thin wet
// film ejects more water than porous soil. Snow absorbs the impulse.
// The resolved jets share a small fraction of the incoming energy;
// surface creation costs capillary work before the sheet can lift.
export function contactResponse(drop,ice,normalSpeed,lake,snowy,wetness,pellet=false){
  const energy=.5*drop.mass*Math.max(0,normalSpeed)**2;
  const surfaceWork=Math.PI*.073*drop.diameter**2;
  const excess=Math.max(0,energy-3*surfaceWork);
  // The ice skeleton stores elastic energy. Retained water travels
  // with it but dissipates its share. Rough rime crushes on contact.
  const restitution=.105*(1-.63*saturate(wetness));
  let launch=0;
  if(pellet&&!lake&&!snowy){
    if(drop.ice===undefined)launch=Math.min(1.65,restitution*Math.max(0,normalSpeed));
    else{
      const elastic=energy*(drop.ice/drop.mass)*restitution**2*(1-.65*saturate(drop.roughness));
      // Smoothly limit the flight time to the contact history.
      launch=1.65*Math.tanh(Math.sqrt(2*elastic/drop.mass)/1.65);
    }
  }else if(!ice&&(lake||!snowy)){
    const fraction=lake?.015:.001+.009*saturate(wetness);
    // A lake ejects water at the scale of the displaced volume.
    const ejecta=pellet&&drop.ice!==undefined?1000*Math.PI/6*drop.diameter**3:drop.mass;
    launch=Math.sqrt(2*excess*fraction/ejecta);
  }
  const spread=1+Math.min(5,Math.pow(energy/surfaceWork,.25));
  return {energy,launch,spread};
}

function hash(n){
  n=Math.imul(n^(n>>>16),0x21f0aaad);
  n=Math.imul(n^(n>>>15),0x735a2d97);
  return ((n^(n>>>15))>>>0)/4294967296;
}

// One receiver, one incident particle, six ballistic beads and a
// connected scalloped sheet. Inactive parts collapse before rasterisation.
function contactGeometry(buffer,sheet=false){
  const geometry=new T.InstancedBufferGeometry(),vertices=[],indices=[];
  function quad(i){indices.push(i,i+1,i+2,i+2,i+1,i+3);}
  if(!sheet)for(let k=0;k<8;k++){
    quad(vertices.length/3);
    vertices.push(-1,-1,k,1,-1,k,-1,1,k,1,1,k);
  }
  else for(let i=0;i<=rimSegments;i++){
    if(i<rimSegments)quad(vertices.length/3);
    vertices.push(i,0,8,i,1,8);
  }
  geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geometry.setIndex(indices);
  for(const [i,name] of ['strike','plane','incident','response'].entries())
    geometry.setAttribute(name,new T.InterleavedBufferAttribute(buffer,4,i*4));
  return geometry;
}

const vertexShader=/* glsl */`
  uniform float focal;
  attribute vec4 strike,plane,incident,response;
  varying vec2 uvLocal;
  varying vec4 pigment;
  varying vec3 eyeRay,axis;
  void main(){
    float t=strike.w,kind=position.z,d=incident.w;
    float speed=response.x,spread=response.y;
    bool ice=response.z<0.,lake=plane.w>0.,hail=response.z>7.;
    bool bounce=hail&&!lake;
    if((bounce&&kind>=2.5)||(kind>=1.5&&kind<7.5&&(t<=.006||speed<=0.))||
        (kind<.5&&t<0.)||(kind==1.&&t>0.)){
      gl_Position=vec4(2.,2.,2.,1.);
      return;
    }
    vec3 n=plane.xyz;
    axis=n;
    vec3 u=normalize(cross(n,vec3(0.,0.,1.))),v=cross(n,u);
    vec3 p=strike.xyz-cameraPosition+n*.001;
    vec2 uv=position.xy;
    float opacity=response.w;
    // 0 bead, 1 wet mark, 2 capillary wave, 3 snow, 4 sheet, 5 hail
    float mode=0.,size=0.;
    vec2 blur=vec2(0.);
    if(kind<.5){
      float age=max(0.,t);
      float r=d*mix(.5,spread,smoothstep(0.,.018,age));
      if(lake){
        // Deep-water gravity/capillary dispersion at a centimetric
        // wavelength. The atlas resolves the longer waves separately.
        float k=6.283185/max(.009,6.*d);
        r=.5*d+age*sqrt(9.81/k+.000073*k);
        mode=2.;
        opacity*=min(1.,.2+speed)*(ice?.35:.85);
      }else if(ice||hail){
        r=d*(.55+.23*smoothstep(0.,.05,age));
        mode=3.;
        if(hail&&speed>0.)opacity=0.;
      }else{
        mode=1.;
      }
      opacity*=1.-smoothstep(.055,.36,age);
      p+=r*(uv.x*u+uv.y*v);
    }else if(kind<1.5){
      p+=incident.xyz*t;
      size=.5*d;
      opacity*=smoothstep(-.19,-.04,t*abs(incident.y));
      mode=hail?5.:ice?3.:0.;
      blur=(mat3(viewMatrix)*incident.xyz).xy*(ice?.001:.0025);
    }else if(bounce){
      vec3 slip=incident.xyz-n*dot(n,incident.xyz);
      vec3 flight=(speed*n+.11*slip)*t-vec3(0.,4.905*t*t,0.);
      if(dot(n,flight)<0.)opacity=0.;
      p+=flight+.5*d*n;
      size=.5*d;
      mode=5.;
    }else{
      float angle=abs(response.z)+6.283185*(kind<7.5?(kind-2.)/6.:uv.x/${rimSegments}.);
      // Each rim finger and its bead share a curved, irregular arc.
      float azimuth=angle+.098*sin(3.*angle)+.054*cos(5.*angle);
      vec3 outwards=cos(azimuth)*u+sin(azimuth)*v;
      vec3 slip=incident.xyz-n*dot(n,incident.xyz);
      float age=max(0.,t);
      float lobe=cos(3.*(angle-abs(response.z)));
      // Rim fingers detach along the same azimuth as the sheet.
      // Break sixfold symmetry with a phase fixed to this impact.
      float asymmetry=sin(5.*angle+abs(response.z))+.72*cos(2.*angle);
      float jet=speed*(.405+.26*lobe*lobe+.076*asymmetry+.06*sin(angle));
      vec3 offset=age*(jet*n+(.43+.063*asymmetry)*speed*outwards+.08*slip);
      offset.y-=4.905*age*age;
      if(kind<7.5){
        if(dot(n,offset)<=0.)opacity=0.;
        size=(.20+.042*asymmetry)*d;
        p+=offset;
        opacity*=smoothstep(.006,.026,age);
      }else{
        mode=4.;
        // The film spreads at the foot and beads up at the lip.
        // Pass a continuous radial normal across strip boundaries.
        // Surface tension draws the sheet back under the free beads.
        float retract=.58*smoothstep(.011,.05,age);
        vec3 lip=offset-retract*max(0.,dot(offset,n))*n;
        p+=mix(outwards*mix(d,length(offset)*.53,.81),lip,uv.y);
        axis=outwards;
        opacity*=1.-smoothstep(.014,.064,age);
      }
    }
    vec3 eye=mat3(viewMatrix)*p;
    if(size>0.){
      float minimum=max(.00001,-eye.z*.84/focal);
      float radius=max(size,minimum);
      vec2 along=length(blur)>.00001?normalize(blur):vec2(1.,0.);
      eye.xy+=uv.x*(radius+length(blur))*along+uv.y*radius*vec2(-along.y,along.x);
      opacity*=size/radius;
    }
    gl_Position=projectionMatrix*vec4(eye,1.);
    if(opacity<=0.)gl_Position=vec4(2.,2.,2.,1.);
    eyeRay=p;
    uvLocal=uv;
    pigment=vec4(opacity,mode,t,d);
  }`;

const fragmentShader=daylightAirGLSL+/* glsl */`
  varying vec2 uvLocal;
  varying vec4 pigment;
  varying vec3 eyeRay,axis;
  uniform sampler2D screen;
  uniform vec2 resolution;
  uniform bool hasScene;
  uniform float focal,waterIndex,hailRoughness;
  void main(){
    float r=length(uvLocal),mode=floor(pigment.y+.5);
    vec3 ray=normalize(eyeRay),n=normalize(axis);
    float rim=0.;
    float a=pigment.x;
    vec3 colour;
    if(mode==5.){
      float shell=r+(.016+.054*hailRoughness)*sin(7.*uvLocal.x+4.*uvLocal.y);
      a*=1.-smoothstep(.80,1.,shell);
      vec3 cap=normalize(vec3(uvLocal,sqrt(max(.002,1.-r*r))))*mat3(viewMatrix);
      vec3 fill=dayFill(sun.y)*(.38+.55*max(0.,cap.y));
      colour=sRGBTransferOETF(vec4((fill+.38*dayBeam*max(0.,dot(cap,sun)))*vec3(.76,.87,.94),1.)).rgb;
    }else if(mode==3.){
      a*=1.-smoothstep(.48,1.,r+.09*sin(8.*uvLocal.x)*sin(9.*uvLocal.y));
      colour=dayFill(sun.y)*vec3(.75,.85,.98);
    }else{
      if(mode==2.){
        float width=clamp(fwidth(r),.044,.25);
        float crest=1.-smoothstep(0.,width,abs(r-.89));
        float trough=1.-smoothstep(0.,width,abs(r-.72));
        a*=.70*crest+.46*trough;
        n=normalize(n+vec3(uvLocal.x,0.,-uvLocal.y)*(.68*crest-.46*trough));
      }else if(mode==4.){
        float height=uvLocal.y;
        rim=smoothstep(.82,1.,height);
        // Rolled lip. The changing normal alternately reflects the
        // bright sky and the darker water beneath the sheet.
        n=normalize(n+vec3(0.,-.18-.62*(1.-height)+1.62*rim,0.));
        a*=.45+.53*smoothstep(.65,.97,height);
      }else{
        a*=1.-smoothstep(.84,1.,r);
        if(mode==0.){
          // Spherical cap on the ballistic bead, in the camera frame.
          vec3 cap=vec3(uvLocal,sqrt(max(.001,1.-r*r)));
          n=normalize(cap)*mat3(viewMatrix);
        }
      }
      n=faceforward(n,ray,n);
      vec3 through=refract(ray,n,1./waterIndex);
      vec3 reflection=reflect(ray,n);
      float fresnel=.0204+.9796*pow(1.-clamp(-dot(ray,n),0.,1.),5.);
      vec3 base=mix(vec3(.026,.066,.074),vec3(.61,.76,.87),smoothstep(-.43,.17,through.y));
      vec3 sky=mix(vec3(.09,.15,.18),vec3(.72,.84,.91),smoothstep(-.2,.35,reflection.y));
      float glint=pow(max(0.,dot(reflection,sun)),98.);
      vec3 fill=dayFill(sun.y);
      base*=fill;
      if(hasScene){
        // Perturb the actual receiver over a local path through the
        // splash. The long path through the lake is already in the image.
        vec2 shift=(mat3(viewMatrix)*(through-ray)).xy;
        float radius=focal*pigment.w/max(.01,length(eyeRay));
        vec2 uv=(gl_FragCoord.xy+shift*radius*(mode==2.?4.:1.8))/resolution;
        base=sRGBTransferEOTF(vec4(textureLod(screen,clamp(uv,0.,1.),0.).rgb,1.)).rgb;
      }
      // A thin sheet or a bead has two interfaces. The rim picks up
      // skylight even in overcast conditions, without an opaque outline.
      if(mode==4.||mode==0.){
        // A bead has a spherical back face. A film has almost parallel
        // interfaces below a rounded capillary rim. Both can redirect
        // a downward viewing ray out of the water towards the sky.
        vec3 inner=reflect(-n,through);
        if(mode==4.)inner=normalize(mix(n,inner,.05+.91*rim));
        vec3 exitRay=refract(through,inner,waterIndex);
        if(dot(exitRay,exitRay)<.5)fresnel=1.;
        else{
          float outF=.0204+.9796*pow(1.-clamp(-dot(through,inner),0.,1.),5.);
          fresnel+=outF*(1.-fresnel);
          float open=smoothstep(-.21,.26,exitRay.y);
          vec3 horizon=mix(vec3(.64,.74,.85),vec3(.28,.50,.82),max(0.,exitRay.y));
          base=mix(base,horizon*fill,open*(mode==4.?.64:1.));
          glint+=open*pow(max(0.,dot(exitRay,sun)),72.);
        }
      }
      vec3 radiance=mix(base,sky*fill,fresnel)+dayBeam*glint;
      if(mode==1.){radiance*=.68;a*=.56;}
      colour=sRGBTransferOETF(vec4(radiance,1.)).rgb;
    }
    gl_FragColor=vec4(colour,a);
  }`;

export function createWaterContact({sun,seed=0,groundAt,depthAt,surfaceAt=()=>0,sampleAt,dayObscuration={value:0}}){
  const data=new Float32Array(capacity*stride);
  const buffer=new T.InstancedInterleavedBuffer(data,stride).setUsage(T.DynamicDrawUsage);
  const geometry=contactGeometry(buffer);
  // Only the first 64 ms of a liquid impact on water need a sheet.
  // Keep the 72-segment edge out of every snow and soil instance.
  const lips=new Float32Array(data.length);
  const lipBuffer=new T.InstancedInterleavedBuffer(lips,stride).setUsage(T.DynamicDrawUsage);
  const sheets=contactGeometry(lipBuffer,true);
  const focal={value:1},screen={value:null},hasScene={value:false},resolution={value:new T.Vector2()};
  const hailRoughness={value:.5};
  const material=new T.ShaderMaterial({vertexShader,fragmentShader,transparent:true,
    depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
    uniforms:{sun:{value:sun},dayObscuration,focal,hailRoughness,waterIndex:{value:hydrometeor('rain',.001).index},screen,hasScene,resolution}});
  const mesh=new T.Mesh(geometry,material);
  mesh.visible=mesh.frustumCulled=false;
  mesh.renderOrder=13;
  const crowns=new T.Mesh(sheets,material);
  crowns.visible=crowns.frustumCulled=false;
  crowns.renderOrder=13.5;
  mesh.add(crowns);
  const normal=new Float32Array(3);
  function update({x,z,time,focal:pixels,fall,snowy=false,wetness=0,clearance}){
    mesh.visible=false;
    geometry.instanceCount=sheets.instanceCount=0;
    crowns.visible=false;
    const body=fall?.hailBody;
    const hailRate=fall?.hail??0;
    const melted=body&&!(body.ice>0);
    const rainRate=(fall?.rain??0)+(melted?hailRate:0);
    const rate=rainRate+(fall?.snow??0)+(melted?0:hailRate);
    if(!(clearance<7&&rate>0))return false;
    focal.value=pixels;
    const east=fall.east??.69,south=fall.south??.11;
    const rain=representative('rain',rainRate),snow=representative('snow',fall.snow||0);
    // Equivalent water flux / particle mass gives the number crossing
    // a patch. A 10 mm hailstone must not count as many tiny drops.
    const hail=body?{diameter:body.diameter,speed:body.speed,ice:body.ice,
      mass:body.ice+body.water,roughness:saturate(body.roughness)}:representative('hail',hailRate);
    hailRoughness.value=hail.roughness??.5;
    const pellets=melted?0:hailRate/hail.mass,flakes=(fall.snow||0)/snow.mass;
    const unresolved=body?0:pellets;
    const population=unresolved+flakes+rainRate/rain.mass;
    const density=rate/(rate+3),fade=saturate((7-clearance)/2);
    // Fill the globally visible slots first, then the near-only slots.
    // Moving the eye cannot change the mass or identity of an event.
    const perSlot=pellets*impactSpan**2/(3600*impactFrequency);
    const sparseShare=density/8;
    const sparseChance=perSlot/sparseShare,nearChance=(perSlot-sparseShare)/(1-sparseShare);
    // Event keys use the world cell and absolute time slot, never the
    // eye or frame number. Seeking never replays missed impacts.
    const tick=Math.floor(time*impactFrequency);
    for(let s=tick-past;s<=tick+future;s++){
      const age=time-s/impactFrequency;
      if(age>.36||age<-.19)continue;
      const cell=impactGrid(s,x,z);
      for(let i=cell.i-3;i<=cell.i+3;i++)
      for(let j=cell.j-3;j<=cell.j+3;j++){
        // Keep every solver packet in the fine patch. Farther away,
        // select one tick in eight per tile and thin out light rain.
        const tile=seed^Math.imul(i,73856093)^Math.imul(j,19349663);
        const key=tile^Math.imul(s,83492791);
        const sparse=((s+tile)&7)===0&&hash(key)<density;
        if(!sparse&&(Math.abs(i-cell.i)>1||Math.abs(j-cell.j)>1))continue;
        const px=impactSpan*(i+cell.u),pz=impactSpan*(j+cell.v);
        const edge=Math.max(Math.abs(px-x),Math.abs(pz-z));
        const weight=fade*(sparse?saturate(radius-Math.hypot(px-x,pz-z)):
          saturate((.92-edge)/.32)*density);
        if(!weight)continue;
        // Rain and snow share the remaining slots. A large number
        // of small drops must not erase the resolved hail impacts.
        const draw=hash(key+4)*population;
        const pellet=body?hash(key+7)<(sparse?sparseChance:nearChance):draw<unresolved;
        if(!pellet&&!population)continue;
        const ice=!pellet&&draw<unresolved+flakes;
        let drop;
        if(pellet&&body)drop=hail;
        else{
          const diameter=(pellet?hail:ice?snow:rain).diameter*(.83+.94*hash(key+5));
          drop=hydrometeor(pellet?'hail':ice?'snow':'rain',diameter);
        }
        if(age*drop.speed<-.19)continue;
        normal[0]=normal[2]=0;normal[1]=1;
        const floor=groundAt(px,pz,normal);
        if(!Number.isFinite(floor))continue;
        const sample=floor<.25&&sampleAt?sampleAt(px,pz):null;
        const surface=floor<.25?sample?.wave??surfaceAt(px,pz):-Infinity;
        const lake=floor<surface;
        const nx=lake?-(sample?.slopeX??0):normal[0],ny=lake?1:normal[1],nz=lake?-(sample?.slopeZ??0):normal[2];
        const norm=Math.hypot(nx,ny,nz);
        const closing=((drop.speed+(lake?sample?.vertical??0:0))*ny-east*nx-south*nz)/norm;
        if(!(closing>0))continue;
        const film=!lake&&depthAt?depthAt(px,pz,wetness*.0006):0;
        // Wet soil can eject beads. Only a pool deeper than this
        // particle and on a low grade sustains a connected crown.
        const pool=film>drop.diameter&&ny/norm>.98;
        const {launch,spread}=contactResponse(drop,ice,closing,lake||pool,snowy,
          depthAt?saturate(film/.0006):wetness,pellet);
        const k=geometry.instanceCount++*stride;
        // Depth controls the response. The receiver is shaded as a film
        // on the mesh, so keep the visible foot of the sheet on that mesh.
        data.set([px,lake?surface:floor+Math.min(.001,film),pz,age,nx/norm,ny/norm,nz/norm,+(lake||pool),
          east,-drop.speed,south,drop.diameter,launch,spread,(pellet?7:0)+(ice?-1:1)*(.001+6.28*hash(key+6)),weight],k);
        if((lake||pool)&&age>=0&&age<.064&&launch>0){
          const start=sheets.instanceCount++*stride;
          for(let q=0;q<stride;q++)lips[start+q]=data[k+q];
        }
      }
    }
    if(!geometry.instanceCount)return false;
    buffer.clearUpdateRanges();
    buffer.addUpdateRange(0,geometry.instanceCount*stride);
    buffer.needsUpdate=true;
    if(sheets.instanceCount){
      lipBuffer.clearUpdateRanges();
      lipBuffer.addUpdateRange(0,sheets.instanceCount*stride);
      lipBuffer.needsUpdate=crowns.visible=true;
    }
    mesh.visible=true;
    return true;
  }
  return {mesh,update,setScene(texture,width,height){
    screen.value=texture;
    hasScene.value=!!texture;
    resolution.value.set(width,height);
  },dispose(){geometry.dispose();sheets.dispose();material.dispose();}};
}
