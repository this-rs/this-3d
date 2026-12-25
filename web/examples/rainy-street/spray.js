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

export function wheelSpray(fleet){
  const quad=new T.PlaneGeometry(2,2);
  const geometry=new T.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute('position',quad.attributes.position);
  function attribute(name){
    const a=new T.InstancedBufferAttribute(new Float32Array(fleet.length*4*slots*4),4);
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
        float r=origin.w, extent=r+length(drift)*.006;
        // Project a short exposure along the trajectory, conserving brightness.
        eye.xy+=axis*position.x*extent+vec2(-axis.y,axis.x)*position.y*r;
        gl_Position=projectionMatrix*eye;
        uvDrop=position.xy;
        vec3 lamp=motion.w>0.?vec3(.69,.85,1.):vec3(1.,.51,.39);
        scatter=lamp*abs(motion.w)*sqrt(r/extent)*smoothstep(.2,2.4,-eye.z);
      }`,
    fragmentShader:`
      varying vec2 uvDrop;
      varying vec3 scatter;
      void main(){
        float core=max(0.,1.-dot(uvDrop,uvDrop));
        gl_FragColor=vec4(scatter,core*core);
      }`
  });
  const root=new T.Mesh(geometry,material);
  root.frustumCulled=false;
  root.name='Tire spray';
  geometry.instanceCount=0;

  function update(t,poses){
    let count=0;
    for(let i=0;i<fleet.length;i++){
      const {speed}=fleet[i];
      if(!(speed>0))continue;
      const {position:[x,y,z],rotation}=poses[i];
      if(z>7||z< -37||Math.abs(x)>19)continue;
      const yaw=rotation[1]*Math.PI/180, c=Math.cos(yaw), s=Math.sin(yaw);
      for(let wheel=0;wheel<4;wheel++){
        const side=wheel%2?1:-1, front=wheel<2;
        const hubZ=front?-halfBase:halfBase;
        for(let slot=0;slot<slots;slot++){
          const index=(i*4+wheel)*slots+slot;
          const phase=t/period+(slot+random(index))/slots;
          const birth=Math.floor(phase), age=(phase-birth)*period;
          const key=(index+1)*137+birth*1000003;
          // Fluid leaving the trailing face travels along the tread tangent.
          const angle=.066+.25*random(key), up=speed*Math.sin(angle);
          const height=radius*(1-Math.cos(angle))+age*(up-.5*gravity*age);
          if(height<=0)continue;
          const out=side*speed*(.05+.31*random(key+1));
          const behind=speed*Math.cos(angle)*(.54+.45*random(key+2));
          const localX=side*(halfTrack+.018+.08*random(key+3))+out*age;
          const localZ=hubZ+radius*Math.sin(angle)+behind*age;
          const fine=random(key+4)>.16;
          const size=fine ? .013+.062*age+.011*random(key+5) : .003+.006*random(key+5);
          // A shallow wet patch varies the amount of water at the contact
          // point at birth, never the velocity of an already launched drop.
          const travel=(t-age)*speed-hubZ;
          const wet=.71+.20*Math.sin(travel*3.13+side)+.09*Math.sin(travel*9.24);
          const fade=clamp(height/.031)*clamp(1-age/period)*clamp(speed/8);
          const light=front?1:-.54;
          const energy=(fine ? .028 : .213)*light*wet*fade*(.54+random(key+6));
          origin.setXYZW(count,x+c*localX+s*localZ,y+height,z-s*localX+c*localZ,size);
          motion.setXYZW(count,c*out+s*(behind-speed),up-gravity*age,-s*out+c*(behind-speed),energy);
          count++;
        }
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
