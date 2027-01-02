import * as T from 'three';
import {daylightAirGLSL} from '../../src/daylight.js';

import {causticLight} from './caustics.js';

function generator(seed) {
  return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
}

// One static index stream for the stones and plants. The fourth channel
// gives the flexibility of a blade, zero at its anchor and on all rock.
function basin(height) {
  const pos=[],tint=[],index=[],shade=[],opacity=[],shadowIndex=[];
  const random=generator(1497),turn=()=>2*Math.PI*random();
  function point(x,y,z,c,light,bend=0){
    pos.push(x,y,z);
    tint.push(c[0]*light,c[1]*light,c[2]*light,bend);
    return pos.length/3-1;
  }
  // Conform the contact penumbra to the sloping lake bed. Reject holes
  // at the edge of a cropped terrain rather than spanning them.
  function shadow(x,y,z,r,alpha) {
    const start=opacity.length;
    shade.push(x,y+.005,z);
    opacity.push(alpha);
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4,u=x+r*(Math.cos(a)-.22),v=z+r*(Math.sin(a)+.17);
      const h=height(u,v);
      shade.push(u,Number.isFinite(h)&&h<-.01?h+.008:y,v);
      opacity.push(0);
      shadowIndex.push(start,start+1+i,start+1+(i+1)%8);
    }
  }
  const granite=[[.19,.176,.144],[.09,.086,.073],[.31,.298,.257],[.164,.132,.107],[.105,.12,.126]];
  function stone(x,z,r){
    const y=height(x,z);
    if(!Number.isFinite(y)||y>-.25||y< -16)return;
    const c=granite[Math.floor(random()*granite.length)],a=turn(),s=Math.sin(a),b=Math.cos(a);
    const tall=Math.min(r*(.35+.68*random()),-y*.7),thin=.52+.43*random();
    const large=r>.17,n=large?12:5;
    const peak=point(x+r*.16,y+tall,z-r*.13,c,1);
    // Sink the lowest ring into the substrate so stones cannot float
    // above the downhill side of the slope.
    for(let i=0;i<n;i++){
      const t=2*Math.PI*(i+.26*random())/n,m=r*(.89+.22*random());
      const u=m*Math.cos(t),v=m*thin*Math.sin(t);
      const dx=u*b+v*s,dz=v*b-u*s;
      const j=point(x+dx,y-.57*r,z+dz,c,.24);
      const k=i===n-1?peak+1:j+(large?3:2);
      point(x+dx,y+tall*(.17+.16*random()),z+dz,c,.54+.2*random());
      index.push(j,j+1,k,k,j+1,k+1);
      if(large){
        const scale=.56+.26*random();
        point(x+dx*scale,y+tall*(.63+.27*random()),z+dz*scale,c,.86+.18*random());
        index.push(j+1,j+2,k+1,k+1,j+2,k+2);
      }
      index.push(peak,k+(large?2:1),j+(large?2:1));
    }
    shadow(x,y,z,1.86*r,.76);
  }
  function tuft(x,z,h) {
    const floor=height(x,z);
    if(!Number.isFinite(floor)||floor>-.39||floor< -9.5)return;
    const tall=Math.min(h,-floor-.22),reeds=random()>.36;
    const c=reeds?[.185,.311,.048]:[.318,.232,.064];
    shadow(x,floor,z,.19+.26*tall,.56);
    const blades=5+Math.floor(random()*5);
    for(let i=0;i<blades;i++) {
      const a=turn(),length=tall*(.54+.46*random()),arc=length*(.15+.65*random());
      const dx=Math.cos(a),dz=Math.sin(a),radius=.024+.046*random();
      const width=(reeds?.022:.035)*(.65+.9*random()),twist=turn(),tone=.64+.45*random();
      const segments=length>.63?5:3;
      for(let j=0;j<=segments;j++) {
        const t=j/segments,spread=radius+arc*t*t,span=width*(1-.98*t**3);
        const u=x+dx*spread+.15*length*t*t,v=z+dz*spread;
        const y=floor-.048+length*t*(1-.26*arc*t);
        const ax=span*Math.cos(twist+2*t),az=span*Math.sin(twist+2*t);
        const light=tone*(.12+.94*Math.sqrt(t)),bend=length*t*t;
        const k=point(u-ax,y,v-az,c,light*.77,bend);
        point(u+ax,y,v+az,c,light,bend);
        if(j)index.push(k-2,k-1,k,k,k-1,k+1);
      }
    }
  }

  // Gravel fans form around larger erratics. Leave an open swath along
  // the swimming route while allowing small grit across the whole basin.
  for(let i=0;i<105;i++){
    const x=(random()-.5)*32,z=-44-42*random();
    const r=(.16+.94*random()**2)*Math.min(1,.17+.18*Math.abs(x));
    stone(x,z,r);
    for(let j=0;j<10;j++){
      const a=turn(),range=r*(.92+2.7*random())+.38*random();
      stone(x+Math.sin(a)*range,z+Math.cos(a)*range,.025+random()**3*(.073+.25*r));
    }
  }
  for(let i=0;i<57;i++){
    const x=(random()-.5)*23,z=-45-36*random(),h=.64+1.39*random();
    for(let j=0;j<12;j++){
      const a=turn(),d=1.85*random(),u=x+d*Math.cos(a);
      tuft(u,z+d*.58*Math.sin(a),h*(1-.27*d)*Math.min(1,.17+.44*Math.abs(u)));
    }
  }
  const bed=new T.BufferGeometry(),contacts=new T.BufferGeometry();
  bed.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  bed.setAttribute('tint',new T.Float32BufferAttribute(tint,4));
  bed.setIndex(index);
  bed.computeVertexNormals();
  contacts.setAttribute('position',new T.Float32BufferAttribute(shade,3));
  contacts.setAttribute('weight',new T.Float32BufferAttribute(opacity,1));
  contacts.setIndex(shadowIndex);
  return {bed,contacts};
}

const bedVertex=/* glsl */`
uniform float clockTime;
attribute vec4 tint;
varying vec3 site,albedo,up;
varying float flex;
void main(){
  site=position;
  up=normal;
  flex=tint.w;
  vec2 phase=position.xz*1.17+position.zx*.62;
  site.xz+=flex*(.085*sin(clockTime*1.27+phase)+.034*sin(clockTime*2.15+phase.yx));
  albedo=tint.rgb;
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;
const bedFragment=daylightAirGLSL+causticLight+/* glsl */`
uniform float clockTime;
varying vec3 site,albedo,up;
varying float flex;
void main(){
  vec3 face=normalize(cross(dFdx(site),dFdy(site)));
  vec3 n=normalize(mix(face,gl_FrontFacing?up:-up,.86));
  vec3 incident=-refract(-sun,vec3(0.,1.,0.),1./1.333);
  float cosine=dot(incident,n);
  float direct=max(cosine,0.);
  if(flex>.0001)direct=.23+.74*abs(cosine);
  // A quartz vein in the rock, broken by the grain of the matrix.
  float grain=dot(site,vec3(19.2,38.5,-13.6));
  float vein=sin(grain+.62*sin(41.*site.z-28.*site.x));
  vec3 crystal=sin(116.*site+sin(54.*site.yzx)+sin(96.*site.zxy));
  float closeup=1.-smoothstep(.026,.09,length(fwidth(site)));
  float mineral=1.+(.15*vein+.27*pow(abs(vein),21.))*(1.-smoothstep(.32,2.,fwidth(grain)))
                +closeup*dot(crystal,vec3(.11,.15,.13));
  if(flex<.0001)direct=max(.045,dot(incident,normalize(n+.17*crystal*closeup)));
  vec3 attenuation=vec3(.26,.095,.071);
  vec3 sunRay=exp(attenuation*site.y/max(.35,incident.y))*dayBeam;
  float pulse=focusedSun(site);
  vec3 ambient=dayFill(sun.y)*vec3(.091,.219,.246)*(.84+.29*n.y);
  vec3 c=albedo*(flex>.0001?1.:1.19*mineral)*(ambient+sunRay*(direct*pulse));
  vec3 ray=site-cameraPosition;
  float path=length(ray);
  float angle=ray.y/max(.001,path);
  float depth=max(0.,-cameraPosition.y-.37*angle*min(24.,path));
  // Match the angular and depth dependence of the water column. Fade
  // distant detail into its mean scattered light beyond the vegetation.
  vec3 scatter=dayFill(sun.y)*vec3(.008,.102,.124)*exp(-depth*.078)*(1.+.44*angle);
  vec3 radiance=mix(scatter,c,exp(-attenuation*path));
  vec3 excess=max(vec3(0.),radiance-.6);
  gl_FragColor=vec4(min(radiance,vec3(.6))+excess/(1.+2.5*excess),1.);
  if(cameraPosition.y<0.)gl_FragColor=sRGBTransferOETF(gl_FragColor);
}`;
const shadowVertex=/* glsl */`
attribute float weight;
varying float alpha;
void main(){
  alpha=weight*exp(-.119*distance(cameraPosition,position));
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}`;
const shadowFragment=daylightAirGLSL+/* glsl */`
varying float alpha;
void main(){
  gl_FragColor=vec4(dayFill(sun.y)*vec3(.006,.021,.022),alpha);
  if(cameraPosition.y<0.)gl_FragColor=sRGBTransferOETF(gl_FragColor);
}`;

const pointVertex=/* glsl */`
uniform float clockTime,heightPx;
attribute vec2 life;
varying float strength,bubble;
void main(){
  vec3 p=position;
  bubble=step(.0,life.y);
  float size=life.x;
  if(bubble<.5){
    // Repeat the suspended silt in a camera-centred volume. Only recycle
    // beyond the fade, keeping the points fixed as the observer moves.
    p+=vec3(.029,-.011,.023)*clockTime+.091*sin(p.zxy+clockTime*.49);
    p=cameraPosition+mod(p-cameraPosition+9.,18.)-9.;
  }else{
    float age=clockTime-life.y;
    p.y+=age*(.39+14.*size);
    p.xz+=age*vec2(.085,.04)+.038*sin(age*7.+size*340.+p.xz);
    size*=1.+.055*age;
  }
  vec4 eye=viewMatrix*vec4(p,1.);
  gl_Position=projectionMatrix*eye;
  float px=.5*heightPx*projectionMatrix[1][1]*size/max(.001,-eye.z);
  gl_PointSize=clamp(px,1.,48.);
  strength=smoothstep(.03,.13,-p.y)*smoothstep(.15,.43,-eye.z)*min(1.,px*px);
  strength*=1.-smoothstep(4.,8.95,length(eye.xyz));
}`;
const pointFragment=daylightAirGLSL+/* glsl */`
varying float strength,bubble;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  float r2=dot(p,p);
  float edge=1.-smoothstep(.67,1.,r2);
  float alpha=.124*(1.-smoothstep(.0,1.,r2));
  vec3 c=dayFill(sun.y)*vec3(.46,.61,.52);
  if(bubble>.5){
    float rim=smoothstep(.34,.87,r2);
    float glint=1.-smoothstep(.04,.31,length(p-vec2(.32,-.52)));
    alpha=.092+.56*rim+.8*glint;
    c=dayFill(sun.y)*mix(vec3(.013,.109,.123),vec3(.51,.89,.97),rim)
      +dayBeam/vec3(2.2,1.81,1.42)*glint*.67;
  }
  gl_FragColor=vec4(c,alpha*edge*strength);
  if(cameraPosition.y<0.)gl_FragColor=sRGBTransferOETF(gl_FragColor);
}`;

// Bubble birth positions are immutable. Interpolate the mouth position
// on a 30 Hz clock so a different drawing cadence cannot change the trail.
function particles(clockTime,sun){
  const dust=3200,capacity=192,count=dust+capacity,random=generator(558);
  const position=new T.BufferAttribute(new Float32Array(count*3),3);
  const life=new T.BufferAttribute(new Float32Array(count*2),2);
  for(let i=0;i<dust;i++){
    position.setXYZ(i,18*random(),18*random(),18*random());
    life.setXY(i,.002+.009*random()**3,-1);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',position.setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('life',life.setUsage(T.DynamicDrawUsage));
  geometry.setDrawRange(0,dust);
  const heightPx={value:1080},viewport=new T.Vector4();
  const mesh=new T.Points(geometry,new T.ShaderMaterial({
    uniforms:{clockTime,heightPx,sun},vertexShader:pointVertex,fragmentShader:pointFragment,
    transparent:true,depthWrite:false,
  }));
  mesh.frustumCulled=false;
  mesh.onBeforeRender=renderer=>{heightPx.value=renderer.getCurrentViewport(viewport).w;};
  let head=0,n=0,previous,firstBreath,px,py,pz;
  function reset(){
    firstBreath=previous=undefined;
    head=n=0;
    geometry.setDrawRange(0,dust);
  }
  function update(x,y,z,time,active){
    if(previous!==undefined&&(time<previous||time-previous>1||Math.hypot(x-px,y-py,z-pz)>3))reset();
    if(active)firstBreath??=Math.floor(time*30);
    else firstBreath=undefined;
    if(active&&previous!==undefined&&time>previous){
      let changed=false;
      for(let tick=Math.floor(previous*30)+1;tick<=Math.floor(time*30);tick++){
        const t=tick/30,a=(t-previous)/(time-previous);
        const h=py+a*(y-py);
        if(h>-.12||(tick-firstBreath)%64>17)continue;
        const rand=generator(Math.imul(tick,193723));
        for(let j=0;j<2;j++){
          const i=dust+head;
          position.setXYZ(i,px+(x-px)*a+.043*(rand()-.5),h,pz+(z-pz)*a+.043*(rand()-.5));
          life.setXY(i,.005+.022*rand()**3,t);
          head=(head+1)%capacity;
          n=Math.min(capacity,n+1);
          changed=true;
        }
      }
      if(changed){
        geometry.setDrawRange(0,dust+n);
        for(const attribute of [position,life]){
          attribute.clearUpdateRanges();
          attribute.addUpdateRange(dust*attribute.itemSize,n*attribute.itemSize);
          attribute.needsUpdate=true;
        }
      }
    }
    px=x;py=y;pz=z;previous=time;
  }
  return {mesh,update,reset};
}

export function createSubmerged(groundAt,light={}){
  const group=new T.Group(),clockTime={value:0};
  const sun=light.sun??{value:new T.Vector3(.748,.36,-.567).normalize()};
  const {bed,contacts}=basin(groundAt);
  const stones=new T.Mesh(bed,new T.ShaderMaterial({
    uniforms:{clockTime,...light,sun},vertexShader:bedVertex,fragmentShader:bedFragment,side:T.DoubleSide,
  }));
  const shadows=new T.Mesh(contacts,new T.ShaderMaterial({
    uniforms:{sun},vertexShader:shadowVertex,fragmentShader:shadowFragment,side:T.DoubleSide,
    transparent:true,depthWrite:false,forceSinglePass:true,
  }));
  const air=particles(clockTime,sun);
  air.mesh.renderOrder=2;
  group.add(stones,shadows,air.mesh);
  group.visible=false;
  function update({x,z,base,elapsed,yaw,dive,eyeY,mouth}){
    if(eyeY>=0){
      if(group.visible)air.reset();
      group.visible=false;
      return;
    }
    group.visible=true;
    clockTime.value=elapsed;
    air.update(mouth?.x??x-.63*Math.sin(yaw),mouth?.y??base+1.39,
      mouth?.z??z-.63*Math.cos(yaw),elapsed,dive>.26);
  }
  function dispose(){
    for(const child of group.children){
      child.geometry.dispose();
      child.material.dispose();
    }
  }
  return {group,update,dispose};
}
