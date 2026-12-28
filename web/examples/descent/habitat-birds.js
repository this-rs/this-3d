import * as THREE from 'three';
import {createPlacement,climate,chartHeight} from './placement.js';

const tau=2*Math.PI;
const pale=[.68,.64,.54],pearl=[.32,.37,.398],slate=[.041,.039,.037],ink=[.009,.008,.007];

// Local X is span, +Z is the bill. Cross-sections give the body, head
// and bill a volume even when seen from directly below or along a wing.
function anatomy(){
  const points=[],colours=[],indices=[];
  let wing=0;
  function vertex(x,y,z,c){
    colours.push(...c,wing);
    points.push(x,y,z);
    return points.length/3-1;
  }
  function quad(a,b,c,d){indices.push(a,b,c,a,c,d);}
  const sections=[
    [-.231,.012,.014,.017],[-.12,.011,.061,.061],[.021,0,.079,.087],
    [.105,.003,.065,.069],[.153,.024,.047,.044],[.197,.043,.049,.048],
    [.226,.045,.033,.026],[.277,.037,.008,.009],[.287,.025,.002,.003]
  ];
  for(const [i,[z,y,w,h]] of sections.entries())for(let j=0;j<10;j++){
    const a=tau*j/10,n=vertex(w*Math.cos(a),y+h*Math.sin(a),z,
      i>=7?[.67,.33,.041]:j<5&&i<4?pearl:pale);
    const next=j===9?n-9:n+1;
    if(i)quad(n-10,next-10,next,n);
  }
  for(const side of [-1,1]){
    const x=.049*side;
    quad(vertex(x,.06,.198,ink),vertex(x,.054,.207,ink),vertex(x,.048,.198,ink),vertex(x,.054,.192,ink));
    // Leading edge, raised camber line and the trailing edge. The elbow
    // sweeps forward at the wrist, then the narrow primaries sweep back.
    wing=1;
    for(const [i,[span,y,front,rear]] of [
      [.045,.028,.102,-.115],[.193,.046,.069,-.138],[.348,.065,.133,-.061],
      [.476,.047,.144,-.016],[.586,.016,.105,-.027],[.685,-.014,.042,-.067]
    ].entries()){
      vertex(side*span,y,front,i>4?slate:pale);
      const n=vertex(side*span,y+.026,.62*front+.38*rear,i>4?slate:pearl);
      vertex(side*span,y-.009,rear,i>3?slate:pale);
      if(i)for(const k of [n-1,n])quad(k-3,k-2,k+1,k);
    }
    for(let i=0;i<7;i++){
      const x=.52+i*.024,z=.074-.009*i;
      const tip=.60+.024*i+.078*Math.sin(i*.47);
      quad(vertex(side*x,.027,z,slate),vertex(side*(x+.035),.025,z,slate),
        vertex(side*tip,-.039,-.131+.012*i,ink),vertex(side*(tip-.025),-.044,-.139+.012*i,ink));
    }
    wing=0;
    for(let i=0;i<5;i++){
      const x=.021*i;
      quad(vertex(0,.01,-.125,pale),vertex(side*.041,.016,-.125,pearl),
        vertex(side*(x+.026),.019,-.316+.005*i,pale),vertex(side*x,.014,-.321+.005*i,pale));
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setAttribute('feather',new THREE.Float32BufferAttribute(colours,4));
  geometry.setIndex(indices);
  return geometry;
}

const vertexShader=/* glsl */`
attribute vec4 motion,feather;
varying vec3 site,pigment;
varying float visibility;
vec2 bone(float span,float angle){return span*vec2(cos(angle),sin(angle));}
void main(){
  vec3 p=position;
  float x=abs(p.x),hawk=motion.w;
  if(feather.w>.5){
    // Sum three rigid wing segments from the shoulder to the primaries.
    vec2 wing=bone(clamp(x-.045,0.,.148),motion.x)+
              bone(clamp(x-.193,0.,.283),motion.y)+bone(max(0.,x-.476),motion.z);
    p.x=sign(p.x)*(.045+wing.x);
    p.y+=wing.y;
    p.z+=hawk*(.34*p.z+.014-.084*smoothstep(.12,.58,x));
  }
  if(p.z<-.24)p.x*=1.+.44*hawk;
  pigment=mix(feather.rgb,feather.rgb*vec3(.39,.241,.124),hawk);
  site=(instanceMatrix*vec4(p,1.)).xyz;
  visibility=1.-smoothstep(102.,164.,length(cameraPosition-site));
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;

// Colder uplands carry broad-winged raptors. Shorebirds range lower over
// water. Bound the circuit against relief before rendering its first pose.
export function birdTracks(origin,search){
  const tracks=[],map=createPlacement(origin);
  search.visit(66,246,66943,(point,rand,seed)=>{
    const {y,wet,trees}=climate(point),hawk=y>4.5||y>.5&&wet<.39;
    if(y>2900||rand()>(hawk?.34:.69))return;
    const {u,v,k,sign}=point;
    const centre=map.project(u,v,sign);
    const span=22+rand()*19,depth=span*(.61+.28*rand());
    let summit=0;
    for(let j=0;j<20;j++){
      const a=j*tau/20;
      summit=Math.max(summit,chartHeight(u+1.12*span*Math.cos(a)/k,v+1.14*depth*Math.sin(a)/k,sign));
    }
    const altitude=summit+(hawk?10:4.7)+rand()*4+(summit>1?10*trees:0);
    tracks.push({seed,centre,span,depth,altitude,hawk,phase:rand()*tau,
      scale:(hawk?1.08:.95)*(.91+.17*rand()),rate:(rand()<.5?-1:1)*(9+4*rand())/span});
  });
  return tracks;
}

// Analytic velocity and curvature give direction, pitch and bank. A
// brief train of strokes blends into gliding. The wrist follows the
// shoulder with a phase lag on the recovery stroke.
export function birdPose(track,time){
  const {centre,span,depth,altitude,hawk,phase,rate}=track;
  const a=phase+rate*time,c=Math.cos(a),s=Math.sin(a);
  // The centre drifts on a slower current. The bird doesn't retrace
  // an identical ellipse each time it circles the updraft.
  const drift=.437*rate,b=drift*time+2.42*phase,h=Math.cos(b),k=Math.sin(b);
  const u=(c+.11*h)*span,v=(s+.14*k)*depth;
  const du=(-s*rate-.11*k*drift)*span,dv=(c*rate+.14*h*drift)*depth;
  const ddu=(-c*rate*rate-.11*h*drift*drift)*span,ddv=(-s*rate*rate-.14*k*drift*drift)*depth;
  const x=Math.cos(centre.turn),z=Math.sin(centre.turn);
  const speed=Math.hypot(du,dv),lift=.61*time+phase;
  const stroke=phase+time*(hawk?18.2:22.3)/track.scale;
  const beat=THREE.MathUtils.smoothstep(Math.sin(.93*time+2*phase),hawk?.41:.04,.89);
  const shoulder=.057+.43*beat*Math.sin(stroke);
  return {
    x:centre.x+x*u-z*v,z:centre.z+z*u+x*v,y:altitude+1.65*Math.sin(lift)-.049*beat*Math.sin(stroke),
    yaw:Math.atan2(du,dv)-centre.turn,pitch:-Math.atan2(1.0065*Math.cos(lift),speed),
    bank:Math.atan2(du*ddv-dv*ddu,9.81*speed),
    shoulder,arm:.038+.52*beat*Math.sin(stroke-.41),wrist:-.036+.69*beat*Math.sin(stroke-.96)
  };
}

export function createBirds({origin,uniforms,fragmentShader,searchFrame}){
  const geometry=anatomy(),capacity=64;
  const motion=new THREE.InstancedBufferAttribute(new Float32Array(4*capacity),4);
  geometry.setAttribute('motion',motion.setUsage(THREE.DynamicDrawUsage));
  const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,uniforms,defines:{AIRBORNE:1},
    side:THREE.DoubleSide,alphaToCoverage:true});
  const mesh=new THREE.InstancedMesh(geometry,material,capacity),body=new THREE.Object3D();
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled=false;
  let tracks,east=Infinity,south=Infinity;
  function update(camera,time=uniforms.seconds.value){
    const {x,z}=camera.position;
    if(Math.hypot(x-east,z-south)>32){
      tracks=birdTracks(origin,searchFrame(origin,x,z));
      east=x;south=z;
    }
    let count=0;
    for(const track of tracks){
      const pose=birdPose(track,time);
      body.position.set(pose.x,pose.y,pose.z);
      if(body.position.distanceToSquared(camera.position)>166**2)continue;
      body.rotation.set(pose.pitch,pose.yaw,pose.bank,'YXZ');
      body.scale.setScalar(track.scale);
      body.updateMatrix();
      mesh.setMatrixAt(count,body.matrix);
      motion.setXYZW(count,pose.shoulder,pose.arm,pose.wrist,+track.hawk);
      if(++count===capacity)break;
    }
    mesh.visible=count>0;
    mesh.count=count;
    mesh.instanceMatrix.needsUpdate=motion.needsUpdate=true;
  }
  return {mesh,update};
}
