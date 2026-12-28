import {Vector3,Quaternion} from 'three';

// MakeHuman finger helpers after fit-swimmer.py, in metres. Four
// landmarks per ray: MCP, PIP, DIP, tip (CMC to tip for the thumb).
const bind=[
  [.1766,.811,.0274, .1484,.8022,.0413, .128,.7778,.0551, .114,.7549,.0545],
  [.1865,.74,.0278, .1785,.7139,.0286, .167,.6923,.0282, .151,.6701,.0274],
  [.2002,.7381,.006, .1905,.7038,.0005, .1796,.6778,-.0028, .1658,.6541,-.0074],
  [.2066,.7431,-.0114, .2004,.7136,-.0194, .1924,.6897,-.0249, .1808,.6666,-.0331],
  [.2058,.7522,-.0308, .2012,.7326,-.0377, .195,.719,-.0422, .1868,.7023,-.0489],
].map(row=>[0,3,6,9].map(k=>new Vector3().fromArray(row,k)));
const edge=bind.map(points=>points.slice(1).map((v,i)=>v.clone().sub(points[i])));
const lengths=edge.map(links=>links.map(p=>p.length()));
for(const links of edge)for(const e of links)e.normalize();
const axis=[.2,.03,-.08,-.14,-.27];

// Independent rigid phalanges. Transport the start of each segment into
// its parent's frame so the webbing stays attached during the catch.
// The right hand uses reflected bind space, sharing the same anatomy.
export function createHands(){
  const rotation=Array.from({length:31},()=>new Quaternion());
  const shift=Array.from({length:31},()=>new Vector3());
  const anchor=new Vector3(),target=new Vector3();
  const tips=Array.from({length:10},()=>new Vector3());
  const uniforms={digitRotation:{value:rotation},digitShift:{value:shift}};
  function pose(side,curl,fan){
    const base=side<0?15:0;
    for(let i=0;i<5;i++){
      anchor.copy(bind[i][0]);
      const bend=curl*(.81+.088*i);
      for(let j=0;j<3;j++){
        const k=base+3*i+j+1;
        if(!i){
          // Thumb opposes the palm. Draw it in when the fingers close
          // together, without laying it over the index finger.
          if(j===0)target.set(-.56-.2*fan,-.74+.39*fan,.5);
          else target.set(-.26-.35*fan,-.95,.19+.22*fan-.2*j-.21*bend);
        }else{
          const theta=(j===0?.285:j===1?.83:1.13)*bend+.061+.019*i;
          const spread=axis[i]*fan*(.93-.29*curl)-.035;
          target.set(-Math.sin(theta),-Math.cos(theta),spread);
        }
        target.normalize();
        rotation[k].setFromUnitVectors(edge[i][j],target);
        shift[k].copy(bind[i][j]).applyQuaternion(rotation[k]).negate().add(anchor);
        anchor.addScaledVector(target,lengths[i][j]);
      }
      // Last link of the same chain used by moveDigits in the vertex shader.
      tips[(side<0?5:0)+i].set(side*anchor.x,anchor.y,anchor.z);
    }
  }
  return {uniforms,pose,tips};
}

export const handMotion=/* glsl */`
attribute vec3 digits;
uniform vec4 digitRotation[31];
uniform vec3 digitShift[31];
void moveDigits(inout vec3 p,inout vec3 n){
  if(digits.x+digits.y<.5)return;
  float side=sign(p.x);
  p.x*=side;
  n.x*=side;
  vec2 id=digits.xy+(side<0.?15.:0.)*step(vec2(.5),digits.xy);
  int a=int(id.x),b=int(id.y);
  p=mix(rotateJoint(digitRotation[a],p)+digitShift[a],
        rotateJoint(digitRotation[b],p)+digitShift[b],digits.z);
  n=normalize(mix(rotateJoint(digitRotation[a],n),rotateJoint(digitRotation[b],n),digits.z));
  p.x*=side;
  n.x*=side;
}`;
