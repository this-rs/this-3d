import * as T from 'three';
import {stormField} from './storms.js';

// The return stroke retraces the same descending channel. Build only
// when the electrical event changes. Endpoints share their displacement.
function channels(){
  const geometry=new T.InstancedBufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute([0,-1,0,1,-1,0,0,1,0,1,1,0],3));
  geometry.setIndex([0,1,2,2,1,3]);
  const start=new T.InstancedBufferAttribute(new Float32Array(320*4),4);
  const end=new T.InstancedBufferAttribute(new Float32Array(320*3),3);
  geometry.setAttribute('leader',start);
  geometry.setAttribute('tip',end);
  const material=new T.ShaderMaterial({
    uniforms:{pulse:{value:0}},depthWrite:false,transparent:true,side:T.DoubleSide,
    forceSinglePass:true,blending:T.AdditiveBlending,
    vertexShader:`
      attribute vec4 leader;
      attribute vec3 tip;
      varying vec2 uvBolt;
      void main(){
        vec3 a=(viewMatrix*vec4(leader.xyz,1.)).xyz,b=(viewMatrix*vec4(tip,1.)).xyz;
        vec3 p=mix(a,b,position.x);
        vec2 axis=b.xy-a.xy;
        axis/=max(.01,length(axis));
        float w=clamp(-p.z*.011,4.,165.)*sqrt(leader.w);
        p.xy+=w*(position.y*vec2(-axis.y,axis.x)+.12*(position.x-.5)*axis);
        uvBolt=vec2(position.y,leader.w*exp(-.000075*length(p)));
        gl_Position=projectionMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      uniform float pulse;
      varying vec2 uvBolt;
      void main(){
        float x=abs(uvBolt.x);
        vec3 light=vec3(.39,.55,1.)*exp(-4.*x)+vec3(2.4,2.4,2.)*exp(-107.*x*x);
        gl_FragColor=vec4(light*uvBolt.y,pulse);
      }`
  });
  const mesh=new T.Mesh(geometry,material);
  mesh.frustumCulled=mesh.visible=false;
  mesh.renderOrder=11;
  geometry.instanceCount=0;
  let previous;
  function update(s,site){
    mesh.visible=s.lightning>.001;
    if(!mesh.visible)return;
    material.uniforms.pulse.value=s.lightning;
    if(previous===s.seed)return;
    let seed=previous=s.seed,count=0;
    const jitter=()=>((seed=Math.imul(seed,1664525)+1013904223|0)/2147483648);
    const floor=Math.max(0,site.height(s.strikeX,s.strikeZ));
    function branch(a,b,n,weight){
      const midpoint=a.clone().lerp(b,.5);
      const bend=a.distanceTo(b)*.165;
      midpoint.x+=bend*jitter();
      midpoint.z+=bend*jitter();
      if(n){
        branch(a,midpoint,n-1,weight);
        branch(midpoint,b,n-1,weight);
        if(n===3&&weight===1){
          const fork=midpoint.clone().add(new T.Vector3(650*jitter(),-460,650*jitter()));
          fork.y=Math.max(floor,fork.y);
          branch(midpoint,fork,3,.43);
        }
      }else{
        start.setXYZW(count,a.x,a.y,a.z,weight);
        end.setXYZ(count++,midpoint.x,midpoint.y,midpoint.z);
        start.setXYZW(count,midpoint.x,midpoint.y,midpoint.z,weight);
        end.setXYZ(count++,b.x,b.y,b.z);
      }
    }
    branch(new T.Vector3(s.chargeX,s.chargeBase+420,s.chargeZ),new T.Vector3(s.strikeX,floor,s.strikeZ),6,1);
    geometry.instanceCount=count;
    start.needsUpdate=end.needsUpdate=true;
  }
  return {mesh,update};
}

function funnel(cloudDensity){
  // Concentric shells sample the same turbulent field as the cloud
  // march. The diffuse halo becomes dust as it approaches the ground.
  const mesh=new T.InstancedBufferGeometry();
  const tube=new T.CylinderGeometry(1,1,1,48,72,true);
  mesh.index=tube.index;
  mesh.attributes=tube.attributes;
  mesh.instanceCount=4;
  return new T.Mesh(mesh,new T.ShaderMaterial({
    transparent:true,side:T.DoubleSide,depthWrite:false,forceSinglePass:true,
    uniforms:{spin:{value:0},intensity:{value:0},cloudDensity:{value:cloudDensity}},
    vertexShader:`
      uniform float spin;
      varying vec4 v;
      varying float shell;
      void main(){
        shell=.61+.37*float(gl_InstanceID);
        float h=uv.y,theta=uv.x*6.283185;
        float a=theta+spin-5.*h;
        float width=shell*(51.+214.*h+1230.*pow(h,3.)+185.*exp(-31.*h));
        width*=1.+.084*sin(4.*a+22.*h)+.047*cos(7.*a-65.*h);
        vec3 p=vec3(position.x*width,h,position.z*width);
        p.xz+=h*vec2(412.*sin(4.6*h+spin*.12),316.*cos(6.*h-spin*.08));
        p.xz+=vec2(56.*sin(18.*h+spin*.13),39.*cos(15.*h-spin*.12))*smoothstep(0.,.18,h);
        vec3 ray=normalize((modelMatrix*vec4(p,1.)).xyz-cameraPosition);
        v=vec4(theta,h,dot(normal,vec3(1.,0.,.43)),abs(dot(normal,ray)));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec4 v;
      uniform float spin,intensity;
      uniform highp sampler3D cloudDensity;
      varying float shell;
      void main(){
        float a=v.x+spin-5.*v.y;
        vec3 p=vec3(.39*shell*vec2(cos(a),sin(a)),v.y*6.-spin*.07);
        float eddy=texture(cloudDensity,p).r-.5;
        float detail=texture(cloudDensity,p*3.47).r-.5;
        float wave=sin(5.*a+32.*v.y)+.4*sin(7.*a-126.*v.y);
        float bands=.5+.2*wave+.14*cos(23.*a-83.*v.y+wave)+.11*sin(33.*a+91.*v.y);
        float dust=1.-smoothstep(.0,.12,v.y);
        vec3 colour=mix(vec3(.22,.26,.32),vec3(.46,.395,.32),dust)+(.16*bands+.085*v.z);
        float mist=clamp(1.45-.85*shell+.72*eddy+.41*detail+.32*(bands-.5),0.,1.);
        float edge=smoothstep(.03,.62,v.w+.09*wave+.19*eddy);
        float opacity=.53*mist*edge*(1.-smoothstep(.48,.97,v.y))*smoothstep(0.,.058,v.y);
        gl_FragColor=vec4(colour+.14*eddy+.07*detail,opacity*smoothstep(.04,.40,intensity));
      }`
  }));
}

export function stormView(columns,site,cloudDensity){
  const field=stormField(columns,site);
  const bolt=channels(),tube=funnel(cloudDensity),group=new T.Group();
  tube.frustumCulled=tube.visible=false;
  group.add(tube,bolt.mesh);
  const stormCell=new T.Vector4(),stormState=new T.Vector4(),gust=new T.Vector4(),chargeSite=new T.Vector2();
  return {group,wind:{value:gust},uniforms:{stormCell:{value:stormCell},stormState:{value:stormState},chargeSite:{value:chargeSite}},
    update(seconds,time,visibility=1){
      const s=field(seconds);
      stormCell.set(s.x,s.z,s.base,s.top);
      chargeSite.set(s.chargeX??0,s.chargeZ??0);
      stormState.set(visibility*s.strength,visibility*s.lightning,visibility*s.cyclone,
        (site.lat<0?-1:1)*(1+seconds%6283.1853*.001));
      gust.set(s.east,s.south,time,s.strength);
      tube.visible=visibility>0&&s.tornado>.04;
      if(tube.visible){
        const floor=Math.max(0,site.relief(s.x,s.z));
        tube.position.set(s.x,floor-60,s.z);
        tube.scale.y=Math.max(1,s.base-floor+660);
        tube.material.uniforms.spin.value=seconds*.48;
        tube.material.uniforms.intensity.value=s.tornado;
      }
      bolt.update(s,site);
      return s;
    },
    dispose(){
      for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
    }
  };
}
