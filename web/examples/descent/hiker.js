import * as T from 'three';
import {dyed,finish,garmentGLSL} from './hiker-surface.js';
import {daylightGLSL} from '../../src/daylight.js';
import {createHikerBody,recoilGLSL,sleeve,stance} from './hiker-body.js';

const tau=Math.PI*2;
const vector=([x,y,z])=>new T.Vector3(x,y,z);
const at=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);

// A single indexed mesh, in metres relative to the midpoint of the boots.
// Each pattern follows the line between two joints. The local positive Z
// axis points forward. The exponent squares off packs, soles and buckles.
export function tailor(radialScale=1) {
  const pos=[],tint=[],index=[],surface=[];
  function form(a,b,profile,colour,sides=12,fold=0,power=1,rough=.8,sewn=false) {
    sides=Math.max(4,Math.round(sides*radialScale));
    const start=vector(a),axis=vector(b).sub(start).normalize();
    const right=new T.Vector3().crossVectors(axis,Math.abs(axis.z)<.94?
      new T.Vector3(0,0,1):new T.Vector3(0,-Math.sign(axis.z),0)).normalize();
    const front=new T.Vector3().crossVectors(right,axis);
    const base=pos.length/3,ink=new T.Color(colour.colour??colour);
    const kind=colour.kind??0;
    const shape=t=>Math.sign(t)*Math.pow(Math.abs(t),power);
    for(const [j,[t,w,d=w,dx=0,dz=0]] of profile.entries()) {
      const centre=vector(at(a,b,t)).addScaledVector(right,dx).addScaledVector(front,dz);
      for(let i=0;i<sides;i++) {
        const angle=i*tau/sides;
        const ripple=Math.sin(4*angle+12*t)+.64*Math.cos(7*angle-5*t);
        const crease=fold*ripple,scale=1+crease;
        const p=centre.clone().addScaledVector(right,scale*w*shape(Math.sin(angle)))
          .addScaledVector(front,scale*d*shape(Math.cos(angle)))
          .addScaledVector(axis,crease*w*.83);
        pos.push(p.x,p.y,p.z);
        surface.push(kind,sewn?Math.round(127*shape(Math.sin(angle))):0,sewn?Math.round(127*(2*t-1)):0);
        const pigment=1+2*crease;
        tint.push(ink.r*pigment,ink.g*pigment,ink.b*pigment,rough);
        if(j) {
          const u=base+(j-1)*sides+i,v=base+(j-1)*sides+(i+1)%sides;
          index.push(u,v,u+sides,v,v+sides,u+sides);
        }
      }
    }
    const last=pos.length/3-sides;
    for(let i=1;i<sides-1;i++)index.push(base,base+i+1,base+i,last,last+i,last+i+1);
  }
  function rod(a,b,r,colour,sides=6,rough=.63) {
    form(a,b,[[0,r],[1,r]],colour,sides,0,1,rough);
  }
  function cord(points,r,colour,sides=5) {
    for(let i=1;i<points.length;i++)rod(points[i-1],points[i],r,colour,sides);
  }
  function pad([x,y,z],w,h,d,colour,power=.46,sides=12,rough=.78) {
    form([x,y-h,z],[x,y+h,z],[[0,w*.84,d*.84],[.14,w,d],[.86,w,d],[1,w*.84,d*.84]],
      colour,sides,0,power,rough,true);
  }
  function oval([x,y,z],w,h,d,colour,sides=12) {
    const ring=[-1.48,-.94,-.44,0,.44,.94,1.48].map(a=>[.5+.5*Math.sin(a),w*Math.cos(a),d*Math.cos(a)]);
    form([x,y-h,z],[x,y+h,z],ring,colour,sides);
  }
  function boot(floor,heel) {
    const first=pos.length;
    return ()=>{
      for(let i=first;i<pos.length;i+=3) {
        const height=pos[i+1]-heel,grade=floor(pos[i],pos[i+2])-heel;
        pos[i+1]+=grade*(1-T.MathUtils.smoothstep(height,.046,.19));
      }
    };
  }
  function finish() {
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    g.setAttribute('materialTag',new T.BufferAttribute(new Int8Array(surface),3));
    g.setAttribute('tint',new T.Float32BufferAttribute(tint,4));
    g.setIndex(index);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    g.boundingSphere.radius+=.008;
    return g;
  }
  function vertex(x,y,z,r,g,b,rough,kind,coverage){
    pos.push(x,y,z);
    tint.push(r,g,b,rough);
    surface.push(kind,coverage,0);
  }
  return {form,rod,cord,pad,oval,boot,finish,vertex,index:i=>index.push(i),get count(){return pos.length/3;}};
}

const shell=dyed(finish.shell,0xcd5324),reinforced=dyed(finish.shell,0x9a381d),zip=0x322c27,strap=dyed(finish.webbing,0x302f2a),stitch=dyed(finish.webbing,0x9d8e6d);
const trousers=dyed(finish.canvas,0x625e49),knee=dyed(finish.canvas,0x3c3a31),leather=dyed(finish.leather,0x503329),sole=dyed(finish.rubber,0x262421);
const canvas=dyed(finish.canvas,0x415558),trim=dyed(finish.canvas,0x273337),flap=dyed(finish.canvas,0x607172),skin=dyed(finish.skin,0xb87858),hair=dyed(finish.hair,0x39271f);

function legs({form,pad,cord,boot},floor) {
  // Feet splay apart, with the trail-side leg bearing the weight. Sample
  // the ground at each sole so the stance survives a cross-slope.
  for(const s of [-1,1]) {
    const {heel,foot,hip,joint,ankle}=stance(s,floor);
    form(joint,hip,[[-.093,.071,.085],[.01,.077,.089],[.055,.084,.093],[.111,.079,.089],
      [.17,.086,.084],[.27,.079,.085],[.41,.09,.099],[.74,.096,.117],[.93,.105,.114],
      [1.12,.098,.106]],trousers,16,.036);
    form(ankle,joint,[[-.013,.071,.073],[.055,.078,.082],[.12,.071,.076],[.155,.076,.082],
      [.21,.064,.067],[.29,.073,.073],[.38,.066,.071],[.58,.077,.085,0,-.013],
      [.74,.068,.075],[.85,.076,.082],[1.02,.08,.085]],trousers,16,.048);
    pad([joint[0],joint[1],joint[2]+.066],.061,.075,.025,knee,.75);
    const pocket=at(joint,hip,.58);
    pocket[0]+=.088*s;
    pad(pocket,.016,.083,.073,trousers);
    pad([pocket[0]+s*.005,pocket[1]+.057,pocket[2]],.019,.029,.078,knee);
    // Moulded sole, contrasting midsole and leather upper. The toe box
    // rises towards the front while the heel cups the ankle.
    const fit=boot(floor,heel);
    const bottom=foot(0,-.004,0),top=foot(0,.19,0);
    form(bottom,top,[[0,.054,.134,s*.012,.065],[.05,.062,.147,s*.012,.063],
      [.17,.063,.151,s*.012,.065]],sole,14,0,.64);
    form(bottom,top,[[.16,.063,.15,s*.012,.065],[.23,.062,.149,s*.012,.065]],dyed(finish.rubber,0x907658),14,0,.64);
    form(bottom,top,[[.2,.06,.147,s*.012,.065],[.4,.061,.14,s*.012,.061],
      [.51,.056,.117,s*.01,.044],[.68,.056,.086,s*.005,.016],
      [.86,.06,.072],[1,.066,.075]],leather,14,.019,.76);
    form(bottom,top,[[.81,.062,.077],[.99,.067,.08],[1.04,.061,.075]],sole,12);
    for(let j=0;j<4;j++) {
      const u=.125-.014*j,h=.103+.012*j;
      cord([foot(-.032,h-.011,u),foot(0,h,u+.01),foot(.032,h-.011,u)],.0033,stitch);
    }
    fit();
  }
}

function jacket({form,rod,cord,pad,oval}) {
  const low=[.025,.877,0],high=[.027,1.518,.082];
  form(low,high,[[0,.186,.139],[.03,.203,.151],[.086,.199,.158],[.14,.176,.132],
    [.19,.187,.136],[.27,.174,.129],[.32,.179,.137],[.45,.159,.129],[.58,.181,.14],
    [.72,.197,.146],[.82,.212,.133],[.9,.215,.126],[.957,.181,.11],[1,.102,.094]],shell,24,.028);
  form(low,high,[[0,.189,.143],[.028,.208,.156]],reinforced,20,.02);
  form(low,high,[[.215,.187,.145],[.315,.188,.145]],strap,20,0,.84);
  pad([.026,1.04,.169],.046,.027,.014,zip);
  for(const s of [-1,1]) {
    const {shoulder,elbow,wrist}=sleeve(s);
    // Slightly offset elbows, with extra material pooling by the cuffs.
    form(shoulder,elbow,[[-.21,.04],[-.16,.076],[-.06,.094],[.06,.098],[.19,.088],[.29,.079],
      [.35,.086],[.48,.078],[.55,.085],[.72,.071],[.8,.079],[.88,.069],[1.055,.07]],shell,16,.045);
    form(elbow,wrist,[[-.15,.048],[-.06,.074],[.02,.078],[.09,.071],[.14,.079],[.26,.072],
      [.35,.08],[.43,.069],[.67,.064],[.76,.056],[.828,.067],[.91,.055],[1,.044]],shell,16,.043);
    form(elbow,wrist,[[.89,.058],[.96,.053],[1.01,.046]],reinforced,12);
    form(elbow,wrist,[[.98,.047],[1.09,.044]],zip,12);
    // Load lifters and padded shoulder harness.
    const edge=.026+s*.141;
    cord([[edge,1.358,-.084],[edge,1.493,.012],[edge,1.517,.099],
      [edge-s*.036,1.401,.20],[edge-s*.022,1.224,.156],[edge+s*.035,1.103,.029]],.032,trim,8);
    rod([edge-s*.036,1.386,.225],[edge-s*.03,1.272,.197],.018,strap);
    pad([edge-s*.032,1.32,.218],.022,.014,.012,stitch,.48,8);
    cord([[.024+s*.115,1.47,-.219],[edge,1.526,.012],[edge,1.53,.1]],.013,strap);
  }
  cord([[.025,.935,.155],[.025,1.126,.156],[.025,1.342,.215],[.025,1.506,.178]],.005,zip);
  oval([.025,1.49,.008],.192,.093,.132,reinforced,18);
  form([.025,1.46,.079],[.025,1.583,.079],[[0,.124,.133],[.46,.146,.13],
    [.8,.128,.116],[1,.133,.123]],shell,20,.04);
}

function optics({form,rod,cord,pad,oval}) {
  const head=[.024,1.664,.107];
  oval(head,.089,.123,.104,skin,18);
  oval([.024,1.686,.076],.095,.108,.095,hair,16);
  oval([.024,1.605,.15],.085,.067,.069,hair,12);
  oval([.024,1.658,.204],.018,.034,.024,skin,10);
  form([.024,1.715,.103],[.024,1.807,.099],[[0,.098,.121],[.29,.101,.121],[.64,.09,.099],
    [.92,.059,.068],[1,.018,.02]],dyed(finish.canvas,0x535039),20,.014);
  oval([.024,1.738,.224],.102,.008,.102,dyed(finish.canvas,0x444430),14);
  pad([.024,1.731,-.017],.049,.011,.006,leather,.5,8);
  pad([.047,1.731,-.023],.009,.008,.003,stitch,.5,8);
  rod([-.029,1.693,.307],[.077,1.693,.307],.013,trim);
  for(const s of [-1,1]) {
    oval([.024+s*.089,1.66,.102],.014,.028,.021,skin,8);
    const a=[.024+s*.041,1.68,.195],b=[.024+s*.052,1.718,.413];
    form(a,b,[[0,.019],[.11,.021],[.2,.02],[.23,.031],[.66,.031],[.8,.04],[.997,.042]],0x25292a,16);
    form(a,b,[[.94,.044],[1,.044]],0x161719,16);
    form(a,b,[[1,.038],[1.004,.037]],0x25424b,16,0,1,.21);
    cord([[.024+s*.048,1.677,.284],[.024+s*.117,1.56,.148],[.024+s*.096,1.553,.021]],.005,strap);
    // Gloves clasp each barrel. Stagger the finger tips around its axis.
    oval([.024+s*.11,1.676,.304],.043,.061,.054,leather,10);
    for(let i=0;i<4;i++) {
      const z=.266+.021*i,h=1.697+.007*i-.004*(i-2)**2;
      cord([[.024+s*.122,h-.018,z],[.024+s*.086,h+.026,z],[.024+s*.046,h+.021,z]],.0105,dyed(finish.leather,0x513f33),7);
    }
    rod([.024+s*.102,1.657,.285],[.024+s*.056,1.667,.254],.014,leather,8);
  }
}

function backpack({form,pad,cord,rod}) {
  const a=[.027,1.004,-.203],b=[.016,1.505,-.15];
  form(a,b,[[0,.125,.095],[.045,.158,.125],[.21,.173,.129],[.44,.166,.128],
    [.61,.177,.125],[.84,.169,.116],[.93,.156,.105],[1,.137,.085]],canvas,20,.018,.63);
  pad([.02,1.237,-.301],.115,.133,.039,dyed(finish.canvas,0x39464a),.6,16);
  pad([.016,1.444,-.171],.177,.074,.148,flap,.63,16);
  pad([.018,1.391,-.296],.144,.012,.022,trim);
  pad([.018,1.447,-.319],.034,.021,.005,dyed(finish.leather,0xb99864),.55,8);
  for(const s of [-1,1]) {
    const x=.023+s*.092;
    cord([[x,1.013,-.273],[x,1.058,-.331],[x,1.143,-.353],[x,1.31,-.347],
      [x,1.404,-.333],[x,1.487,-.304],[x,1.515,-.239]],.012,strap,6);
    for(const y of [1.121,1.349]){
      pad([x,y,-.352],.02,.019,.01,0x181b1c,.36,8);
      pad([x,y,-.363],.012,.006,.003,stitch,.4,8);
    }
    const side=.022+.17*s;
    for(const y of [1.15,1.323])cord([[x,y,-.343],[side,y+.023,-.271],[side,y+.053,-.122]],.009,strap);
    pad([side,1.104,-.172],.043,.077,.082,trim);
    cord([[side,1.19,-.258],[side+s*.047,1.19,-.174],[side,1.19,-.095]],.006,stitch);
  }
  // Bottle with a narrow neck, and a collapsed pole on the opposite side.
  form([.21,1.102,-.173],[.207,1.364,-.177],[[0,.038],[.73,.039],[.79,.035],
    [.84,.023],[.9,.023]],0x567c8c,14,0,1,.41);
  rod([.207,1.33,-.177],[.207,1.358,-.177],.027,strap,12);
  const pole=[-.173,1.019,-.235],grip=[-.202,1.469,-.246];
  rod(pole,grip,.009,0x777976,8,.35);
  rod(grip,[-.21,1.586,-.249],.017,leather,8);
  cord([grip,[-.245,1.477,-.232],[-.212,1.563,-.251]],.004,zip);
  // A rolled sleeping pad above the hip belt.
  const roll=[-.192,1.016,-.292],end=[.244,1.024,-.293];
  form(roll,end,[[0,.061],[.05,.068],[.95,.067],[1,.063]],dyed(finish.canvas,0x8e7950),16,.015);
  for(const t of [.21,.79])form(roll,end,[[t-.026,.071],[t+.026,.071]],strap,16);
}

// Bake the clothing's self-occlusion from the actual triangles. A small
// temporary depth grid serves each direction, retaining only two values
// per vertex afterwards. The sun is fixed for the duration of the flight.
function exposure(g,sun) {
  const pos=g.attributes.position,n=pos.count,indices=g.index.array;
  const samples=new Float32Array(2*n),u=new Float32Array(n),v=new Float32Array(n),w=new Float32Array(n);
  const size=192,scale=80,depth=new Float32Array(size*size);
  const p=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3();
  function cast(dir,channel,gain) {
    a.crossVectors(dir,Math.abs(dir.y)>.9?new T.Vector3(1,0,0):new T.Vector3(0,1,0)).normalize();
    b.crossVectors(a,dir);
    depth.fill(-Infinity);
    for(let i=0;i<n;i++) {
      p.fromBufferAttribute(pos,i);
      p.y-=.91;
      u[i]=size/2+scale*p.dot(a);
      v[i]=size/2+scale*p.dot(b);
      w[i]=p.dot(dir);
    }
    for(let i=0;i<indices.length;i+=3) {
      const j=indices[i],k=indices[i+1],l=indices[i+2];
      const x=u[j],y=v[j],dx=u[k]-x,dy=v[k]-y,ex=u[l]-x,ey=v[l]-y;
      const det=dx*ey-dy*ex;
      if(Math.abs(det)<.00001)continue;
      const loX=Math.max(0,Math.ceil(Math.min(x,u[k],u[l]))),hiX=Math.min(size-1,Math.max(x,u[k],u[l]));
      const loY=Math.max(0,Math.ceil(Math.min(y,v[k],v[l]))),hiY=Math.min(size-1,Math.max(y,v[k],v[l]));
      for(let r=loY;r<=hiY;r++)for(let c=loX;c<=hiX;c++) {
        const s=((c-x)*ey-(r-y)*ex)/det,t=(dx*(r-y)-dy*(c-x))/det;
        if(s<0||t<0||s+t>1)continue;
        const id=r*size+c;
        depth[id]=Math.max(depth[id],w[j]+s*(w[k]-w[j])+t*(w[l]-w[j]));
      }
    }
    for(let i=0;i<n;i++) {
      const d=depth[Math.round(v[i])*size+Math.round(u[i])]-w[i];
      samples[i*2+channel]+=gain*(1-T.MathUtils.smoothstep(d,.014,.042));
    }
  }
  cast(sun,0,1);
  for(const [x,z] of [[1,0],[-1,0],[0,1],[0,-1]])cast(new T.Vector3(x,1,z).normalize(),1,.25);
  g.setAttribute('exposure',new T.BufferAttribute(samples,2));
}

const vertexShader=/* glsl */`
attribute vec4 tint;
attribute vec3 materialTag;
varying vec3 swatch;
attribute vec2 exposure;
uniform float breath;
${recoilGLSL}
varying vec3 world,up,local;
varying vec4 cloth;
varying vec2 exposed;
void main(){
  local=position;
  vec3 p=position,n=normal;
  float rib=breath*smoothstep(1.02,1.42,p.y);
  react(p,n);
  p.y+=.003* rib;
  p.z+=.002* rib;
  world=(modelMatrix*vec4(p,1.)).xyz;
  up=mat3(modelMatrix)*n;
  cloth=tint;
  swatch=materialTag;
  exposed=exposure;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;

const fragmentShader=daylightGLSL+garmentGLSL+/* glsl */`
varying vec3 world,up,local;
varying vec4 cloth;
varying vec2 exposed;
void main(){
  vec3 sight=cameraPosition-world;
  vec3 eye=normalize(sight),n=normalize(up);
  vec3 vis=dayVisibility(world.xz);
  vis.r*=exposed.x;
  vis.g*=.46+.54*exposed.y;
  vec4 dye=cloth;
  float height=dressSurface(local,floor(swatch.x+.5),0.,dye);
  vec3 dx=dFdx(world),dy=dFdy(world);
  vec3 u=cross(dy,n),v=cross(n,dx);
  float area=dot(dx,u);
  vec3 gradient=(u*dFdx(height)+v*dFdy(height))*sign(area)/max(abs(area),1.e-9);
  n=normalize(n-gradient*inversesqrt(1.+4.*dot(gradient,gradient)));
  vec3 c=dayCoated(dye.rgb,n,eye,dye.a,vis,.55);
  float edge=1.-clamp(dot(n,eye),0.,1.);
  c+=dayBeam*(.068*vis.r*edge*edge*edge*max(0.,dot(n,sun)));
  gl_FragColor=vec4(dayDisplay(mix(dayHorizon(-eye),c,dayTransmission(length(sight)))),1.);
}`;

export const trailPose={x:1.55,z:-10.4,yaw:Math.PI-.48};
export function bakeHiker({x,z,yaw,height,sun}){
  const y=height(x,z),cos=Math.cos(yaw),sin=Math.sin(yaw);
  const floor=(u,v)=>height(x+u*cos+v*sin,z+v*cos-u*sin)-y;
  const suit=tailor();
  legs(suit,floor);
  jacket(suit);
  optics(suit);
  backpack(suit);
  const geometry=suit.finish();
  exposure(geometry,sun.clone().applyAxisAngle(new T.Vector3(0,1,0),-yaw).normalize());
  const attributes={};
  for(const [name,{array,itemSize}] of Object.entries(geometry.attributes))attributes[name]={array,itemSize};
  return {attributes,index:geometry.index.array};
}

export function createHiker({x,z,yaw,height,sun,light,baked}) {
  const y=height(x,z),cos=Math.cos(yaw),sin=Math.sin(yaw);
  const floor=(u,v)=>height(x+u*cos+v*sin,z+v*cos-u*sin)-y;
  const {attributes,index}=baked??bakeHiker({x,z,yaw,height,sun});
  const geometry=new T.BufferGeometry();
  for(const [name,{array,itemSize}] of Object.entries(attributes))
    geometry.setAttribute(name,new T.BufferAttribute(array,itemSize));
  geometry.setIndex(new T.BufferAttribute(index,1));
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius+=.008;
  const breath={value:0};
  const body=createHikerBody({x,y,z,yaw,floor,geometry});
  const material=new T.ShaderMaterial({uniforms:{...light.uniforms,...body.uniforms,breath},vertexShader,fragmentShader});
  const mesh=new T.Mesh(geometry,material);
  mesh.name='Hiker';
  mesh.position.set(x,y,z);
  mesh.rotation.y=yaw;
  return {mesh,body,update(clearance,seconds=0,camera) {
    mesh.visible=clearance<110 && (!camera||camera.position.distanceToSquared(mesh.position)<150*150);
    breath.value=Math.sin(seconds*1.52);
    body.update(seconds,breath.value);
  },dispose(){
    geometry.dispose();
    material.dispose();
  }};
}
