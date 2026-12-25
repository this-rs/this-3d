import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {lathe,tau,metalGeometry} from './metalwork.js';

const moduleMM = .2;
const pitch = teeth => moduleMM * teeth / 2;

// Solve x so adjacent pitch circles remain tangent, even for the return bend.
function next(previous, teeth, y, side=1){
  const distance = pitch(teeth + previous.teeth);
  const x = previous.x + side * Math.sqrt(distance**2 - (y-previous.y)**2);
  return {x,y,teeth};
}
const a = {x:-6.66,y:7.5,teeth:59};
const b = next(a,42,6.4), c = next(b,47,.6);
export const trainLayout = [a,b,c,next(c,53,-9,-1)];

// The polar angle swept by an unwinding string is tan(alpha) - alpha.
// A 20° rack gives every wheel the same base pitch. Leave 7 µm per flank
// for clearance and cut the dedendum a quarter-module deeper than the tip.
function blank(teeth){
  const radius = pitch(teeth), pressure = Math.PI / 9;
  const base = radius * Math.cos(pressure);
  const roll = r => Math.sqrt((r/base)**2 - 1);
  const root = roll(radius - 1.25*moduleMM), tip = roll(radius + moduleMM);
  const half = Math.PI/(2*teeth) - .007/radius + Math.tan(pressure) - pressure;
  const flank = [];
  for(let i=0;i<=4;i++){
    const u = root + (tip-root)*i/4;
    flank.push([base*Math.sqrt(1+u*u),half-u+Math.atan(u)]);
  }
  const points = [];
  for(let i=0;i<teeth;i++){
    const angle = tau*i/teeth;
    for(const side of [-1,1]){
      for(let j=0;j<flank.length;j++){
        const [r,offset] = flank[side<0 ? j : flank.length-1-j];
        const f = angle+side*offset;
        points.push(new THREE.Vector2(r*Math.cos(f),r*Math.sin(f)));
      }
    }
  }
  return new THREE.Shape(points);
}

// The root of each swept arm is wider than its end. Fillets join both
// edges to the hub and the rim, so light can follow the recessed bevel.
function aperture(start,end,outer,sweep){
  const path = new THREE.Path();
  const polar = (r,a)=>[r*Math.cos(a),r*Math.sin(a)];
  const inner = 1.07, mid = (inner+outer)/2;
  const lo = start+.25, hi = end-.25;
  const left = start+sweep+.17/outer, right = end+sweep-.17/outer;
  path.moveTo(...polar(inner+.23,lo));
  path.quadraticCurveTo(...polar(mid,start+.22/mid),...polar(outer-.19,left));
  path.quadraticCurveTo(...polar(outer,left),...polar(outer,left+.19/outer));
  path.absarc(0,0,outer,left+.19/outer,right-.19/outer);
  path.quadraticCurveTo(...polar(outer,right),...polar(outer-.19,right));
  path.quadraticCurveTo(...polar(mid,end-.22/mid),...polar(inner+.23,hi));
  path.quadraticCurveTo(...polar(inner,hi),...polar(inner,hi-.13));
  path.absarc(0,0,inner,hi-.13,lo+.13,true);
  path.quadraticCurveTo(...polar(inner,lo),...polar(inner+.23,lo));
  return path;
}

function wheel(teeth,arms,sweep){
  const shape = blank(teeth);
  for(let i=0;i<arms;i++){
    shape.holes.push(aperture(i*tau/arms,(i+1)*tau/arms,pitch(teeth)-.82,sweep));
  }
  // Inset the end caps. A standard outward bevel would close the tooth gap.
  return new THREE.ExtrudeGeometry(shape,{
    depth:.50,curveSegments:4,bevelSegments:1,
    bevelOffset:-.03,bevelSize:.03,bevelThickness:.03
  }).translate(0,0,-1.39);
}

export function createTrain({brass,copper,gold,steel}){
  const group = new THREE.Group();
  function add(geometry,material){
    const mesh = new THREE.Mesh(metalGeometry(geometry),material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  const finishes = [brass,copper,gold,brass];
  const phases = [0];
  const wheels = trainLayout.map(({x,y,teeth},i)=>{
    if(i){
      const prev = trainLayout[i-1];
      const line = Math.atan2(y-prev.y,x-prev.x);
      // At the contact line, the two tooth phases must sum to half a pitch.
      phases[i] = (line + Math.PI + ((line-phases[i-1])*prev.teeth-Math.PI)/teeth) % (tau/teeth);
    }
    const mesh = add(wheel(teeth,i%2 ? 5 : 6,i%2 ? -.15 : .15),finishes[i]);
    mesh.position.set(x,y,0);
    return mesh;
  });

  // Axisymmetric steel collars need only one static draw.
  const profile = [[.81,-.86],[.81,-.81],[.76,-.76],[.57,-.76],[.53,-.73],
    [.53,-.64],[.47,-.58],[.36,-.58],[.34,-.56],[.34,.46],[.32,.48],[0,.48]];
  const axles = trainLayout.map(({x,y})=>lathe(profile,32).translate(x,y,0));
  add(mergeGeometries(axles),steel);

  // A driven study train, with four teeth passing the contact each second.
  // Absolute time keeps reversal, seeking and dropped frames deterministic.
  function setTime(seconds){
    for(let i=0;i<wheels.length;i++){
      const period = trainLayout[i].teeth / 4;
      wheels[i].rotation.z = phases[i] + (i%2 ? tau : -tau)*(seconds%period)/period;
    }
  }
  setTime(0);
  return {group,setTime,wheels};
}
