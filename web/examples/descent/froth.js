import * as T from 'three';
import {lakeSurface} from './wake-surface.js';

// Small clusters follow three advected points on each material line.
// Differential currents bend the strand independently of camera and FPS.
// Only the surface solver creates air. These passive tracers carry no load.
export function createFroth({sample,uniforms={}}){
  const capacity=224,perLine=36,stride=5;
  const lines=Array.from({length:capacity},()=>({life:0,points:new Float32Array(perLine*6)}));
  const buffer=new T.InterleavedBuffer(new Float32Array(stride*perLine*capacity),stride);
  buffer.setUsage(T.DynamicDrawUsage);
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.InterleavedBufferAttribute(buffer,3,0));
  geometry.setAttribute('bubble',new T.InterleavedBufferAttribute(buffer,2,3));
  const {wakeSurface,wakeChart,seconds,sun={value:new T.Vector3(.748,.36,-.567).normalize()}}=uniforms;
  const material=new T.ShaderMaterial({
    uniforms:{wakeSurface,wakeChart,seconds,sun,viewportHeight:{value:1}},
    transparent:true,depthWrite:false,
    vertexShader:/* glsl */`
      ${lakeSurface}
      attribute vec2 bubble;
      uniform float viewportHeight;
      uniform vec3 sun;
      varying vec4 optical;
      varying vec2 glint;
      varying vec4 raft;
      void main(){
        vec4 water=lakeSample(position.xz);
        float depth=-position.y;
        vec3 p=vec3(position.x,water.z+.001-depth,position.z);
        vec3 view=normalize(cameraPosition-p);
        vec3 n=normalize(vec3(water.x,1.,water.y));
        if(cameraPosition.y>0. && depth>0.){
          vec3 ray=-refract(-view,n,1./1.333);
          p+=depth*(ray-view/1.333)/max(.4,ray.y);
        }
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        float air=smoothstep(.015,.42,water.a);
        float diameter=bubble.x*(1.+.31*bubble.y);
        float d=.5*viewportHeight*projectionMatrix[1][1]*diameter/max(.001,gl_Position.w);
        // Fresh pockets scatter through a cluster of unresolved bubbles.
        // Leave distinct menisci as the gas from the solver disperses.
        float packet=d*(1.+air*.51);
        // Foreshorten rafts with the moving water plane. Each one's
        // orientation comes from its immutable size, never screen pixels.
        vec2 axis=fract(bubble.x*vec2(16312.49,19282.71))-.5;
        raft=vec4((mat3(viewMatrix)*n).xy*air,axis*inversesqrt(max(.0001,dot(axis,axis))));
        // Reserve a filter footprint when a bubble covers one pixel.
        // Projected area stays continuous across the size change.
        float width=clamp(sqrt(packet*packet+4.),2.,32.);
        gl_PointSize=width;
        float coverage=min(1.,2.1*bubble.y)*min(1.,packet*packet/(width*width))*exp(-depth*4.);
        if(cameraPosition.y<0.)coverage*=.77*exp(-.26*distance(cameraPosition,p));
        optical=vec4(coverage,smoothstep(.0,.13,depth),smoothstep(1.9,5.6,packet),air);
        // Local half-vector on the visible spherical cap. Filter the
        // highlight itself below a pixel, rather than a white point.
        vec3 light=mix(sun,-refract(-sun,n,1./1.333),
          smoothstep(0.,.014,depth));
        glint=(mat3(viewMatrix)*normalize(view+light)).xy;
      }`,
    fragmentShader:/* glsl */`
      varying vec4 optical;
      varying vec2 glint;
      varying vec4 raft;
      void main(){
        vec2 p=(gl_PointCoord-.5)*vec2(2.,-2.);
        float foam=optical.w;
        p+=raft.xy*dot(p,raft.xy)*(1.-optical.y)*.86;
        // A resolved pocket separates into adjacent, differently sized
        // caps. The same filtered cap covers unresolved packets.
        float split=foam*smoothstep(.0,.44,optical.z);
        vec2 a=(p+.31*raft.zw)/.65;
        vec2 b=(p-.44*raft.zw+.16*vec2(-raft.w,raft.z))/.48;
        p=mix(p,dot(a,a)<dot(b,b)?a:b,.88*split);
        float r=dot(p,p);
        if(r>=1.)discard;
        float rim=smoothstep(.15,.64,r);
        float highlight=1.-smoothstep(.0,.14,dot(p-glint,p-glint));
        vec3 cap=mix(vec3(.051,.19,.205),vec3(.69,.85,.86),rim);
        cap+=vec3(.86,.78,.62)*highlight;
        vec3 c=mix(vec3(.55,.72,.74)+foam*vec3(.28,.2,.17),cap,optical.z*(1.-.27*foam));
        c=mix(c,vec3(.077,.29,.27),optical.y);
        float alpha=min(.94,optical.x*(.45+.28*rim+.25*foam+.44*highlight*optical.z));
        gl_FragColor=sRGBTransferOETF(vec4(c,alpha*(1.-smoothstep(.30,1.,r))));
      }`,
  });
  const mesh=new T.Points(geometry,material);
  mesh.renderOrder=1;
  mesh.frustumCulled=false;
  let head,seed,active;
  function reset(){
    for(const line of lines)line.life=0;
    active=head=0;
    seed=0x5ea115;
    mesh.visible=false;
    geometry.setDrawRange(0,0);
  }
  reset();
  function random(){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }

  function emit(x,z,area,vx,vz,radius){
    // Stochastic rounding preserves sparse weak contacts. For a strong
    // entry split the population across multiple independent strands.
    let total=Math.min(3*perLine,Math.floor(area*23900+random()));
    while(total>0){
      const line=lines[head];
      head=(head+1)%capacity;
      if(!line.life)active++;
      const speed=Math.hypot(vx,vz);
      const angle=Math.atan2(vz,vx)+(random()-.5)*(speed>.15?2.1:6.28);
      const nx=Math.cos(angle),nz=Math.sin(angle);
      const side=radius*(random()-.5),along=radius*(random()-.65);
      const length=radius*(.36+.7*random())+.015*Math.min(4,speed);
      line.x=x+nx*along-nz*side;
      line.z=z+nz*along+nx*side;
      line.endX=line.x+nx*length;
      line.endZ=line.z+nz*length;
      line.length=length;
      line.spread2=length*length;
      line.age=0;
      line.life=.53+random()*1.34;
      const bend=(random()-.5)*.2*length;
      line.middleX=line.x+.5*nx*length-nz*bend;
      line.middleZ=line.z+.5*nz*length+nx*bend;
      line.count=Math.min(total,perLine);
      total-=line.count;
      const penetration=Math.min(1.3*radius,1.42*Math.sqrt(area));
      let u=0,v=0;
      for(let j=0;j<line.count*6;j+=6){
        if(!j||random()<.23){u=random();v=(random()-.5)*.34;}
        line.points[j]=u+(random()-.5)*.25;
        line.points[j+1]=v+(random()-.5)*.19;
        // Diameter in metres. The largest sprites represent small rafts
        // of coalescing bubbles. Entrapment depth follows the strength
        // and footprint of the cavity. Rise speed from buoyancy balanced
        // by drag, limited by deformation of millimetre-scale bubbles.
        const d=.00095+.0086*random()**2;
        line.points[j+2]=d;
        line.points[j+3]=.26+.74*random();
        line.points[j+4]=random()**2*penetration;
        line.points[j+5]=Math.min(.29,Math.sqrt(4*9.81*d/(3*.87)));
      }
    }
  }

  function advance(dt){
    if(!active)return;
    for(const line of lines){
      if(!line.life)continue;
      line.age+=dt;
      if(line.age>=line.life){
        line.life=0;
        active--;
        continue;
      }
      const a=sample(line.x,line.z),b=sample(line.endX,line.endZ);
      const m=sample(line.middleX,line.middleZ);
      // Turbulent diffusivity from the local velocity variation across
      // the strand. Uniform translation cannot widen a patch of air.
      const du=(a.currentX??0)-(b.currentX??0),dv=(a.currentZ??0)-(b.currentZ??0);
      const wa=a.vertical??0,wb=b.vertical??0,wm=m.vertical??0;
      const shear=Math.sqrt(du*du+dv*dv+(wa-wb)**2+(wa+wb-2*wm)**2);
      line.spread2+=5.4*dt*line.length*shear;
      // The surface moves faster than a bubble several centimetres
      // below it. Attenuate orbital motion with depth over one eddy
      // length. A bubble that has reached the surface stays there.
      const curve=4*(wm-.5*(wa+wb));
      const p=line.points;
      for(let j=0;j<line.count*6;j+=6){
        const depth=p[j+4];
        if(depth<=0)continue;
        const u=p[j],w=wa+u*(wb-wa+curve*(1-u));
        p[j+4]=Math.max(0,depth+dt*(w*depth/(depth+line.length)-p[j+5]));
      }
      line.middleX+=dt*(m.currentX??0);
      line.middleZ+=dt*(m.currentZ??0);
      line.x+=dt*(a.currentX??0);
      line.z+=dt*(a.currentZ??0);
      line.endX+=dt*(b.currentX??0);
      line.endZ+=dt*(b.currentZ??0);
    }
  }

  function update(enabled,height){
    let n=0;
    if(enabled&&active)for(const line of lines){
      if(!line.life)continue;
      const dx=line.endX-line.x,dz=line.endZ-line.z;
      // Interpolate through all three material points. A sheared
      // pocket wraps around an eddy without sampling each bubble.
      const bendX=4*(line.middleX-line.x-.5*dx),bendZ=4*(line.middleZ-line.z-.5*dz);
      const width=Math.sqrt(line.spread2)/Math.max(.03,Math.hypot(dx,dz,bendX,bendZ));
      const age=line.age/line.life;
      for(let j=0;j<line.count*6;j+=6){
        const decay=1-age/line.points[j+3];
        if(decay<=0)continue;
        const u=line.points[j],v=line.points[j+1]*width,b=u*(1-u);
        buffer.array[n++]=line.x+dx*u+bendX*b-(dz+bendZ*(1-2*u))*v;
        buffer.array[n++]=-line.points[j+4];
        buffer.array[n++]=line.z+dz*u+bendZ*b+(dx+bendX*(1-2*u))*v;
        buffer.array[n++]=line.points[j+2];
        buffer.array[n++]=decay;
      }
    }
    mesh.visible=n>0;
    geometry.setDrawRange(0,n/stride);
    if(!n)return;
    material.uniforms.viewportHeight.value=height;
    buffer.clearUpdateRanges();
    buffer.addUpdateRange(0,n);
    buffer.needsUpdate=true;
  }
  function dispose(){
    geometry.dispose();
    material.dispose();
  }
  return {mesh,emit,advance,update,reset,dispose};
}
