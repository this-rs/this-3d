import * as T from 'three';

// Wheel hubs and tyre radius in cars.js. Local +Z points towards the rear.
const halfTrack=.853, halfBase=1.355, radius=.325;
const slots=440, period=.57, gravity=9.81;
const clamp=x=>Math.min(1,Math.max(0,x));

// One sample per independently phased slot. Its launch velocity only changes
// at the next birth, so scrubbing or skipping frames never changes the spray.
function random(key){
  let h=Math.imul(key^(key>>>16),0x7feb352d);
  h=Math.imul(h^(h>>>15),0x846ca68b);
  return ((h^(h>>>16))>>>0)/4294967296;
}

// Refresh launch parameters only at birth. A backwards seek reconstructs
// the same particle without replaying the intervening frames.
function launch(p,index,birth,speed,side,hubZ){
  const key=(index+1)*137+birth*1000003;
  const mist=random(key+4)>.26;
  const angle=.066+.25*random(key);
  // A wet patch changes the water entrained at the point of emission.
  const travel=(birth-p.offset)*period*speed-hubZ;
  const wet=.71+.20*Math.sin(travel*3.13+side)+.09*Math.sin(travel*9.24);
  p.birth=birth;
  p.up=speed*Math.sin(angle);
  p.out=side*speed*(.05+.31*random(key+1));
  p.rear=speed*(Math.cos(angle)*(.54+.45*random(key+2))-1);
  p.x=side*(halfTrack+.018+.08*random(key+3));
  p.z=hubZ+radius*Math.sin(angle);
  p.y=radius*(1-Math.cos(angle));
  p.drag=mist?5.4+2.6*random(key+7):.68;
  p.size=mist?.018+.012*random(key+5):.002+.0036*random(key+5);
  p.spread=mist?.123:0;
  p.energy=(mist?.019:.39)*wet*(.54+random(key+6))*clamp(speed/8);
}

export function wheelSpray(fleet){
  // The timeline uses constant speeds. Stationary cars need no GPU slots.
  const wheels=[];
  for(const [i,{speed}] of fleet.entries()){
    if(!(speed>0))continue;
    for(let w=0;w<4;w++){
      const first=(i*4+w)*slots;
      const records=Array.from({length:slots},(_,j)=>({
        offset:(j+random(first+j))/slots,birth:NaN
      }));
      wheels.push({i,first,records,speed,side:w%2?1:-1,hubZ:w<2?-halfBase:halfBase});
    }
  }
  const quad=new T.PlaneGeometry(2,2);
  const geometry=new T.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute('position',quad.attributes.position);
  function attribute(name){
    const a=new T.InstancedBufferAttribute(new Float32Array(wheels.length*slots*4),4);
    geometry.setAttribute(name,a.setUsage(T.DynamicDrawUsage));
    return a;
  }
  const origin=attribute('origin'), motion=attribute('motion');
  const material=new T.ShaderMaterial({
    transparent:true, depthWrite:false, blending:T.AdditiveBlending,
    vertexShader:`
      attribute vec4 origin, motion;
      varying vec2 uvDrop;
      varying vec3 scatter;
      void main(){
        vec4 eye=modelViewMatrix*vec4(origin.xyz,1.);
        vec3 velocity=mat3(modelViewMatrix)*motion.xyz;
        vec2 drift=velocity.xy-velocity.z*eye.xy/min(-.1,eye.z);
        vec2 axis=normalize(drift+vec2(.0001,0.));
        // Mist expands as it slows. Drops leave narrow streaks along
        // their projected velocity during a short shutter interval.
        float r=origin.w,mist=step(.01,r);
        float extent=r*mix(1.,1.54,mist)+min(.099,length(drift)*.011);
        float width=r*mix(.68,.76,mist);
        eye.xy+=axis*position.x*extent+vec2(-axis.y,axis.x)*position.y*width;
        gl_Position=projectionMatrix*eye;
        uvDrop=position.xy;
        vec3 lamp=motion.w>0.?vec3(.69,.85,1.):vec3(1.,.51,.39);
        scatter=lamp*abs(motion.w)*sqrt(r/extent)*smoothstep(.2,2.4,-eye.z);
      }`,
    fragmentShader:`
      varying vec2 uvDrop;
      varying vec3 scatter;
      void main(){
        float d=dot(uvDrop,uvDrop);
        gl_FragColor=vec4(scatter,exp(-3.9*d)*(1.-smoothstep(.59,1.,d)));
      }`
  });
  const root=new T.Mesh(geometry,material);
  root.frustumCulled=false;
  root.name='Tire spray';
  geometry.instanceCount=0;

  const bounds=new T.Box3(),frustum=new T.Frustum(),vp=new T.Matrix4();
  function update(t,poses,camera){
    // The reflection pass has already updated the camera's world transform.
    if(camera)frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    let count=0;
    for(const {i,first,records,speed,side,hubZ} of wheels){
      const {position:[x,y,z],rotation}=poses[i];
      if(z>7||z< -37||Math.abs(x)>19)continue;
      const yaw=rotation[1]*Math.PI/180, c=Math.cos(yaw), s=Math.sin(yaw);
      if(camera){
        // Bound every possible birth over a full period. Drag can only
        // reduce side travel and height. Include the expanded billboard.
        const lateral=.36*speed*period+.10, rear=speed*period+.11;
        const u=side*(halfTrack+lateral/2),v=hubZ+rear/2;
        const dx=(Math.abs(c)*lateral+Math.abs(s)*rear)/2+.27;
        const dz=(Math.abs(s)*lateral+Math.abs(c)*rear)/2+.27;
        const cx=x+c*u+s*v,cz=z-s*u+c*v;
        bounds.min.set(cx-dx,y-.27,cz-dz);
        bounds.max.set(cx+dx,y+.29+(.316*speed)**2/(2*gravity),cz+dz);
        if(!frustum.intersectsBox(bounds))continue;
      }
      const light=hubZ<0?1:-.54;
      for(let j=0;j<slots;j++){
        const p=records[j], phase=t/period+p.offset;
        const birth=Math.floor(phase),age=(phase-birth)*period;
        if(p.birth!==birth)launch(p,first+j,birth,speed,side,hubZ);
        // Exact solution of dv/dt = g - k v in still air. The car
        // translates by speed*age since release, independent of drag.
        const decay=Math.exp(-p.drag*age), flight=(1-decay)/p.drag;
        const height=p.y+p.up*flight+gravity*(flight-age)/p.drag;
        if(height<=0)continue;
        const localX=p.x+p.out*flight,localZ=p.z+speed*age+p.rear*flight;
        const fade=clamp(height/.031)*(1-age/period);
        origin.setXYZW(count,x+c*localX+s*localZ,y+height,z-s*localX+c*localZ,p.size+p.spread*age);
        motion.setXYZW(count,(c*p.out+s*p.rear)*decay,p.up*decay-gravity*flight,
          (-s*p.out+c*p.rear)*decay,p.energy*light*fade);
        count++;
      }
    }
    geometry.instanceCount=count;
    if(count===0)return;
    for(const a of [origin,motion]){
      a.clearUpdateRanges();
      a.addUpdateRange(0,count*4);
      a.needsUpdate=true;
    }
  }
  return {root,update};
}
