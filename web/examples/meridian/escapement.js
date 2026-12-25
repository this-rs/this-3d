import * as T from 'three';
import {assembly,cap,metalGeometry,plate,polygon,tau,washer} from './metalwork.js';

const pitch=tau/15;
const radius=2.30;
const reach=3.16;
const swing=.10;
const opening=1.75*pitch;
const polar=(r,a)=>[r*Math.cos(a),r*Math.sin(a)];

// The escape wheel shares a shaft with the 19-tooth pinion. Give each
// asymmetric tooth a narrow impulse face and a relieved back.
function escapeWheel(){
  const points=[];
  for(let i=0;i<15;i++){
    const a=i*pitch;
    points.push(polar(1.59,a-.15),polar(2.16,a-.045),polar(radius,a-.02),
      polar(radius,a+.022),polar(2.25,a+.057),polar(2.14,a+.05),polar(1.59,a+.13));
  }
  const shape=polygon(points);
  for(let i=0;i<5;i++){
    const start=i*tau/5,end=(i+1)*tau/5;
    const window=new T.Path();
    window.absarc(0,0,1.38,start+.08,end-.08);
    window.absarc(0,0,.79,end-.16,start+.16,true);
    window.closePath();
    shape.holes.push(window);
  }
  return metalGeometry(new T.ExtrudeGeometry(shape,{
    depth:.25,bevelOffset:-.016,bevelSize:.016,bevelThickness:.016,bevelSegments:1,curveSegments:5
  }).translate(0,0,-.71));
}

export function escapement(m,{x,y}){
  const axis=Math.atan2(-6.5-y,-7-x);
  const pivot=new T.Vector3(x+reach*Math.cos(axis),y+reach*Math.sin(axis),0);
  const star=new T.Mesh(escapeWheel(),m.gold);
  star.position.set(x,y,0);
  const {add,finish}=assembly();

  // Draw each pallet at its bank, then undo the lever rotation. The banks
  // span 3.5 tooth pitches, putting the other stone at the next half-step.
  for(const sign of [-1,1]){
    const a=sign*opening;
    const end=polar(2.74,a);
    const arm=new T.Shape();
    arm.moveTo(-.22,0);
    arm.quadraticCurveTo(-.62,sign*.84,end[0]-reach-.15,end[1]-.08*sign);
    arm.lineTo(end[0]-reach+.12,end[1]+.14*sign);
    arm.quadraticCurveTo(.04,sign*.56,.23,0);
    arm.closePath();
    add(m.steel,plate(arm,-.67,-.39,.035).rotateZ(-sign*swing));
    add(m.ruby,plate(polygon([[radius+.022,-.096],[2.74,-.124],[2.74,.124],[radius+.022,.096]]),
      -.75,-.345,.022).rotateZ(a).translate(-reach,0,0).rotateZ(-sign*swing));
  }
  // The fork passes below the balance rim and above the rear bearing.
  add(m.steel,plate(polygon([[0,-.22],[4.92,-.10],[5.49,-.41],[6.02,-.42],[5.66,-.20],
    [5.50,0],[5.66,.20],[6.02,.42],[5.49,.41],[4.92,.1],[0,.22]]),-2.04,-1.89,.025));
  const anchor=finish();
  anchor.position.copy(pivot);

  const support=assembly();
  support.add(m.steel,washer(0,0,0,.24,-2.62,-.23,.03,32));
  support.add(m.gold,washer(0,0,.15,.41,-.43,-.23,.04,32));
  support.add(m.ruby,cap(0,0,.206,-.23,.1));
  support.add(m.steel,cap(0,0,.068,-.135,.038));
  const base=support.finish();
  base.position.copy(pivot);
  return {star,anchor,base,setLever(escape,lever){
    star.rotation.z=axis-opening-escape;
    anchor.rotation.z=axis+swing*lever;
  }};
}
