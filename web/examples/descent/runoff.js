import * as T from 'three';
import {createSurfaceFilm,finishes} from '../../src/surface-film.js';

// Reservoirs on fingertips, toes, mouth, shoulders, sternum, pelvis,
// elbows, knees and crown. The radial offsets place the release points
// outside the skin. Larger areas retain more water after emergence.
// Subdivide the long segments for cloth coverage without increasing
// the number of buoyancy probes or the area of the suit. In order:
// calves, thighs, forearms, upper arms, waist.
const midpoints=[[11,2],[12,3],[8,11],[8,12],[9,0],[10,1],[5,9],[6,10],[7,8]];
const radius=[.032,.032,.048,.048,.022,.097,.097,.14,.15,.06,.06,.072,.072,.104,
  .068,.068,.091,.091,.046,.046,.073,.073,.14];
// Sum of triangle areas below the 10.3 cm cuff is .0573 m² and
// .0586 m² per foot at the two LODs. Keep the same mass at a swap.
const areas=[.104,.104,.058,.058,.04,.11,.11,.104,.076,.07,.07,.047,.047,.128,
  .044,.044,.055,.055,.042,.042,.058,.058,.104];
const edges=[[13,4],[4,7],[7,5],[7,6]];
midpoints.forEach(([a,b],i)=>edges.push([a,14+i],[14+i,b]));
const {skin,neoprene:n,shell,fabric,boot}=finishes;
// Bare palms and feet carry a mobile film but have no textile reservoir.
const suit=[skin,skin,skin,skin,skin,n,n,n,n,n,n,n,n,n,n,n,n,n,n,n,n,n,n];
const trail=[skin,skin,boot,boot,skin,shell,shell,shell,fabric,skin,skin,fabric,fabric,shell,
  fabric,fabric,fabric,fabric,skin,skin,shell,shell,shell];
const totalArea=areas.reduce((a,b)=>a+b,0);
const count=radius.length,hz=60,g=9.81,capacity=256;
// A visible bead represents a packet of fine droplets. Store the
// actual shed mass (kg), independently of the visible bead diameter.
const packet=.0008,firstPacket=.4*packet;
// A finger has a much smaller contact line than an entire sleeve.
// Tate's hanging drop estimate with a 3.2 mm wetted neck, SI units.
const fingerMass=2*Math.PI*.0032*.072/g;
const clamp=(x,limit)=>Math.max(-limit,Math.min(limit,x));

// Project the short exposure of a real ballistic path, including a round
// leading bead. At a distance subpixel width reduces coverage, not energy.
const vertexShader=/* glsl */`
attribute vec3 tail;
attribute vec2 corner;
attribute float diameter;
uniform float heightPx;
varying vec2 dripUV;
varying float coverage,stretch;
void main(){
  vec4 a=projectionMatrix*modelViewMatrix*vec4(tail,1.);
  vec4 b=projectionMatrix*modelViewMatrix*vec4(position,1.);
  vec2 resolution=heightPx*vec2(projectionMatrix[1][1]/projectionMatrix[0][0],1.);
  vec2 shift=(b.xy/max(.001,b.w)-a.xy/max(.001,a.w))*resolution*.5;
  float travel=length(shift);
  vec2 axis=travel>.001?shift/travel:vec2(0.,1.);
  float width=.5*diameter*heightPx*projectionMatrix[1][1]/max(.001,b.w);
  float support=max(1.7,width);
  vec2 offset=axis*(corner.y-.5)+vec2(axis.y,-axis.x)*corner.x*.5;
  gl_Position=mix(a,b,corner.y);
  gl_Position.xy+=offset*support*gl_Position.w*2./resolution;
  coverage=min(1.,width/support)*smoothstep(.09,.33,min(a.w,b.w));
  stretch=travel/support;
  dripUV=corner;
}`;
const fragmentShader=/* glsl */`
varying vec2 dripUV;
varying float coverage,stretch;
void main(){
  float along=dripUV.y*(1.+stretch);
  float edge=max(0.,.5-min(along,1.+stretch-along))*2.;
  float r=length(vec2(dripUV.x,edge));
  float bead=1.-smoothstep(.09,.82,abs(along-stretch-.5));
  float opacity=coverage*(1.-smoothstep(.56,1.,r))*(.18*dripUV.y+.57*bead+.10);
  // The head catches a narrow sky glint, the opposite limb refracts
  // the darker bank. A short tail follows the ballistic exposure.
  vec2 head=vec2(dripUV.x,2.*(along-stretch-.5));
  float glint=1.-smoothstep(.04,.48,length(head-vec2(-.33,.4)));
  float rim=smoothstep(.45,.87,r);
  float caustic=1.-smoothstep(.0,.28,abs(head.y+.48-.31*head.x*head.x));
  vec3 colour=mix(vec3(.039,.101,.116),vec3(.61,.79,.87),.12+.39*rim+.43*caustic);
  colour+=vec3(1.,.96,.89)*glint;
  gl_FragColor=vec4(colour,opacity);
  gl_FragColor=sRGBTransferOETF(gl_FragColor);
}`;

export function createRunoff({groundAt=()=>-1,surfaceAt=()=>0,onImpact,sampleAt}={}) {
  const geometry=new T.BufferGeometry(),indices=[];
  const data=new T.InterleavedBuffer(new Float32Array(4*7*capacity),7);
  data.setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('position',new T.InterleavedBufferAttribute(data,3,0));
  geometry.setAttribute('tail',new T.InterleavedBufferAttribute(data,3,3));
  geometry.setAttribute('diameter',new T.InterleavedBufferAttribute(data,1,6));
  const corners=new Int8Array(capacity*8);
  for(let i=0;i<capacity;i++){
    const a=4*i;
    indices.push(a,a+1,a+2,a+2,a+1,a+3);
    corners.set([-1,0,1,0,-1,1,1,1],i*8);
  }
  geometry.setAttribute('corner',new T.BufferAttribute(corners,2));
  geometry.setIndex(indices);
  geometry.setDrawRange(0,0);
  const heightPx={value:1};
  const material=new T.ShaderMaterial({uniforms:{heightPx},vertexShader,fragmentShader,
    transparent:true,depthWrite:false});
  const mesh=new T.Mesh(geometry,material);
  mesh.name='Nadir · water draining from the suit';
  mesh.visible=mesh.frustumCulled=false;
  mesh.renderOrder=1;

  const old=new Float64Array(count*3),positions=new Float64Array(count*3);
  const tipHistory=new Float64Array(30);
  let fingertips;
  const motion=new Float64Array(count),immersed=new Uint8Array(count);
  const film=createSurfaceFilm({areas,edges}),layers=new Float32Array(count*3);
  const transport=new Float64Array(count);
  const samples=Array.from({length:count},()=>({x:0,y:0,z:0}));
  let outfit,wetness=0,drying=false,airSpeed=0;
  // The thumb and four finger pads can be at different heights as the
  // wrist rolls. Surface tension can pin water on nearby low fingertips.
  // A submerged outlet returns its water to the lake without a splash.
  function finger(i,t,wet,mass,dt,f){
    let tip=-1,min=Infinity;
    for(let j=5*i;j<5*i+5;j++){
      const a=tipHistory[3*j+1],y=a+f*(fingertips[j].y-a);
      const score=y+.015*random();
      if(score<min){min=score;tip=j;}
    }
    const p=fingertips[tip],k=3*tip;
    const dx=p.x-tipHistory[k],dy=p.y-tipHistory[k+1],dz=p.z-tipHistory[k+2];
    release(i,t,wet,mass,tipHistory[k]+dx*f,tipHistory[k+1]+dy*f-.004,tipHistory[k+2]+dz*f,
      dx/dt,dy/dt,dz/dt,true);
  }
  function advance(t,offset,dt,wet,points,materials,step){
    let coverage=0,peak=0;
    // A lateral arm sweep shakes off water, rigid translation does not.
    const dx=points[8].x-old[24],dy=points[8].y-old[25],dz=points[8].z-old[26];
    for(let i=0;i<count;i++){
      const k=3*i,p=points[i],f=dt?offset/dt:1;
      const x=positions[k]=old[k]+(p.x-old[k])*f;
      const y=positions[k+1]=old[k+1]+(p.y-old[k+1])*f;
      const z=positions[k+2]=old[k+2]+(p.z-old[k+2])*f;
      motion[i]=dt?Math.hypot(p.x-old[k]-dx,p.y-old[k+1],p.z-old[k+2]-dz)/dt:0;
      const clearance=wet?y-surfaceAt(x,z):Infinity;
      if(clearance<-.008)immersed[i]=1;
      if(clearance>.008+.27*radius[i])immersed[i]=0;
    }
    film.advance({dt:step,positions,immersed,motion,materials,airSpeed});
    for(let i=0;i<count;i++){
      const k=3*i,p=points[i];
      layers[k]=Math.min(1,film.free[i]/(areas[i]*materials[i].coat));
      // Saturation is relative to each material's own capacity. A thin
      // wet neoprene facing is visible despite its small retained mass.
      const m=materials[i],saturation=m.pores?film.bound[i]/(areas[i]*m.pores):0;
      layers[k+1]=Math.min(1,saturation)*(m===n?.72:1);
      layers[k+2]=Math.min(1,film.flux[i]*.23);
      // Integrate the local outflow in equivalent coating thicknesses.
      // An immersed patch loses its previous bead pattern under water.
      if(immersed[i])transport[i]*=Math.exp(-step*5);
      else transport[i]+=step*film.flux[i];
      const damp=layers[k]+(1-layers[k])*layers[k+1];
      coverage+=areas[i]*damp;
      peak=Math.max(peak,damp);
      if(immersed[i]){
        dropBudget[i]=0;
        threshold[i]=i<2&&fingertips?fingerMass:firstPacket;
      }
      dropBudget[i]+=film.lost[i];
      while(dropBudget[i]>=threshold[i]){
        const mass=threshold[i];
        dropBudget[i]-=mass;
        // Strain during a stroke breaks up the contact line. Vary the
        // next packet with local motion relative to the trunk, keeping
        // a rigid translation independent of the frame subdivision.
        const shear=Math.hypot(p.x-old[k]-dx,p.y-old[k+1]-dy,p.z-old[k+2]-dz)/dt;
        threshold[i]=i<2&&fingertips?
          fingerMass*(.72+.52*random())/(1+.24*Math.min(2,shear)):
          packet*(1+(.54*random()-.34)*Math.min(1,shear));
        if(live>=capacity||offset<dt-1.3)continue;
        if(i<2&&fingertips){
          // Reconstruct when the mass crossed the capillary limit.
          // Several detachments from one hand can share a solver tick.
          const early=step*dropBudget[i]/film.lost[i];
          finger(i,t-early,wet,mass,dt,(offset-early)/dt);
        }
        else release(i,t,wet,mass,positions[k],positions[k+1],positions[k+2],
          (p.x-old[k])/dt,(p.y-old[k+1])/dt,(p.z-old[k+2])/dt);
      }
    }
    wetness=coverage/totalArea;
    drying=peak>.012;
  }
  const dropBudget=new Float64Array(count);
  const threshold=new Float64Array(count).fill(firstPacket);
  const drops=new Float64Array(9*capacity);
  let live=0,last,seed=0;
  function random() {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }
  function reset() {
    live=seed=0;
    last=undefined;
    film.reset();
    wetness=0;drying=false;
    layers.fill(0);
    transport.fill(0);
    immersed.fill(0);
    fingertips=undefined;
    dropBudget.fill(0);
    threshold.fill(firstPacket);
    geometry.setDrawRange(0,0);
    mesh.visible=false;
  }

  function release(i,t,wet,mass,x,y,z,vx,vy,vz,tip=false) {
    // Surface tension delays detachment. A coherent stream persists
    // briefly along each wetted edge before it breaks into smaller beads.
    const angle=2*Math.PI*random(),r=tip?0:radius[i];
    let c=Math.cos(angle),s=Math.sin(angle),down=-.27;
    if(i>=14){
      // Project gravity onto the cross-section of the posed segment.
      // A horizontal forearm sheds from underneath. A nearly vertical
      // sleeve can drain anywhere around its circumference.
      const pair=midpoints[i-14],a=3*pair[0],b=3*pair[1];
      const u=positions[b]-positions[a],v=positions[b+1]-positions[a+1],w=positions[b+2]-positions[a+2];
      const norm=u*u+v*v+w*w;
      if(norm>1e-8){
        const along=(.23*(c*u+s*w)-v)/norm;
        c=.23*c-along*u;
        down=-1-along*v;
        s=.23*s-along*w;
        const inv=1/Math.max(1e-8,Math.hypot(c,down,s));
        c*=inv;down*=inv;s*=inv;
        // A submerged edge returns the packet directly to the lake.
        if(wet&&y+r*down<=surfaceAt(x+r*c,z+r*s))return;
      }
    }
    if(tip&&wet&&y<=surfaceAt(x,z))return;
    // Runoff leaves nearly tangent to the moving surface. Gravity
    // separates it from the hand, without a radial spray launch.
    const speed=tip?.012:.018+.061*random();
    const retained=.85+.14*random();
    const k=live++*9;
    drops[k]=t;
    drops[k+1]=x+c*r;
    drops[k+2]=y+r*down;
    drops[k+3]=z+s*r;
    drops[k+4]=clamp(vx,3.8)*retained+speed*c;
    drops[k+5]=clamp(vy,3.2)*retained-.055-.16*random();
    drops[k+6]=clamp(vz,3.8)*retained+speed*s;
    drops[k+8]=mass;
    // Fluid remaining in a neck and its satellites is represented
    // by the same parcel, with a smaller visible leading sphere.
    drops[k+7]=tip?(.72+.21*random())*Math.cbrt(6*mass/(1000*Math.PI)):.0016+(.0012+.0036*random())*Math.cbrt(mass/packet)*Math.sqrt(layers[3*i]);
  }

  function update({elapsed,wet,eyeY=1,visible=true,points,tips,viewportHeight,wetsuit=true,speed=0}) {
    const dt=elapsed-last,hips=points[8];
    if(outfit!==wetsuit||dt<0||(wet&&dt>.55)||Math.hypot(hips.x-old[24],hips.y-old[25],hips.z-old[26])>2)reset();
    outfit=wetsuit;airSpeed=speed;
    fingertips=wetsuit?tips:undefined;
    const materials=wetsuit?suit:trail;
    for(let i=0;i<14;i++)samples[i]=points[i];
    for(let i=0;i<midpoints.length;i++){
      const pair=midpoints[i],a=points[pair[0]],b=points[pair[1]],p=samples[i+14];
      p.x=(a.x+b.x)*.5;p.y=(a.y+b.y)*.5;p.z=(a.z+b.z)*.5;
    }
    if(last===undefined)advance(elapsed,0,0,wet,samples,materials,0);
    else if(dt>0){
      const start=Math.floor(last*hz+1e-8),end=Math.floor(elapsed*hz+1e-8);
      // A paused or throttled display can skip seconds on shore. Resolve
      // the initial drainage, then integrate slow evaporation in batches.
      for(let tick=start;tick<end;){
        const stride=wet||dt<=.55||tick-start<2*hz?1:Math.max(6,Math.ceil((end-start)/600));
        const steps=Math.min(stride,end-tick);
        tick+=steps;
        advance(tick/hz,tick/hz-last,dt,wet,samples,materials,steps/hz);
      }
    }
    for(let i=0;i<count;i++){
      const p=samples[i];
      old[3*i]=p.x;old[3*i+1]=p.y;old[3*i+2]=p.z;
    }
    if(fingertips)for(let i=0;i<10;i++){
      const p=fingertips[i];
      tipHistory[3*i]=p.x;tipHistory[3*i+1]=p.y;tipHistory[3*i+2]=p.z;
    }
    last=elapsed;

    let n=0;
    const draw=visible&&eyeY>0,buffer=data.array;
    for(let i=0;i<live;i++){
      const k=i*9,t=elapsed-drops[k];
      const vx=drops[k+4],vy=drops[k+5],vz=drops[k+6],diameter=drops[k+7];
      const x=drops[k+1]+vx*t,y=drops[k+2]+t*(vy-.5*g*t),z=drops[k+3]+vz*t;
      const water=surfaceAt(x,z);
      const floor=wet?water:Math.max(water,groundAt(x,z));
      if(y<=floor||t>1.3) {
        if(y<=water){
          // Recover the time of intersection on the local tangent plane.
          const h=Math.max(0,drops[k+2]-water);
          const hit=Math.min(t,(vy+Math.sqrt(vy*vy+2*g*h))/g);
          const u=drops[k+1]+vx*hit,v=drops[k+3]+vz*hit;
          const surface=sampleAt?.(u,v);
          if(groundAt(u,v)<(surface?.wave??water)){
            // Relative closing speed along the actual moving normal.
            // A glancing drop or a retreating crest couples less impulse.
            const sx=surface?.slopeX??0,sz=surface?.slopeZ??0;
            const closing=(g*hit-vy+(surface?.vertical??0)+vx*sx+vz*sz)/Math.sqrt(1+sx*sx+sz*sz);
            if(closing>0){
              const impulse=drops[k+8]*closing;
              onImpact?.(u,v,drops[k]+hit,Math.min(.16,60*impulse),impulse);
            }
          }
        }
        live--;
        if(i<live)drops.copyWithin(k,live*9,live*9+9);
        i--;
        continue;
      }
      if(!draw)continue;
      const r=Math.max(0,t-.004);
      const tx=drops[k+1]+vx*r,ty=drops[k+2]+r*(vy-.5*g*r),tz=drops[k+3]+vz*r;
      for(let j=0;j<4;j++){
        buffer[n++]=x;buffer[n++]=y;buffer[n++]=z;
        buffer[n++]=tx;buffer[n++]=ty;buffer[n++]=tz;buffer[n++]=diameter;
      }
    }
    mesh.visible=n>0;
    geometry.setDrawRange(0,draw?live*6:0);
    if(n){
      heightPx.value=viewportHeight;
      data.clearUpdateRanges();
      data.addUpdateRange(0,n);
      data.needsUpdate=true;
    }
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }
  return {mesh,update,dispose,reset,layers,transport,get carried(){return film.carried;},
    get wetness(){return wetness;},get drying(){return drying;},
    get active(){return live>0||film.active;}};
}
