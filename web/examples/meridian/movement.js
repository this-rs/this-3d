import * as T from 'three';
import {assembly,bearing,screw,tau,washer,plate,cap,torus,polygon} from './metalwork.js';
import {createTrain,trainLayout} from './train.js';
import {balance} from './balance.js';

// A domed pivot at one end, a broad, screwed-down foot at the other.
function cock(length,w){
  const s=new T.Shape();
  s.absarc(0,0,w,Math.PI/2,1.5*Math.PI);
  s.bezierCurveTo(.38*length,-.88*w,.68*length,-.6*w,length,-2*w);
  s.lineTo(length,2*w);
  s.bezierCurveTo(.68*length,.6*w,.38*length,.88*w,0,w);
  return s;
}

// Gold lettering sits on the face of the central bridge.
function signature(){
  const canvas=document.createElement('canvas');
  canvas.width=1024;
  canvas.height=128;
  const g=canvas.getContext('2d');
  g.font='88px "Liberation Serif",serif';
  g.textAlign='center';
  g.textBaseline='middle';
  g.fillStyle='#ffde99';
  g.shadowColor='#111';
  g.shadowOffsetY=-4;
  g.fillText('M É R I D I E N',512,71);
  for(const x of [115,909]){
    g.beginPath();
    g.moveTo(x-51,65);
    g.lineTo(x,55);
    g.lineTo(x+51,65);
    g.lineTo(x,75);
    g.fill();
  }
  const map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=4;
  const sign=new T.Mesh(new T.PlaneGeometry(8,1),
    new T.MeshBasicMaterial({map,transparent:true,depthWrite:false}));
  sign.position.set(-9.8,.82,1.108);
  return sign;
}

function bridges(m){
  const {add,finish}=assembly();
  add(m.dark,washer(0,0,0,18.75,-4.75,-2.62,.12,144));
  add(m.steel,washer(0,0,16.9,18.28,-2.65,.42,.13,144));
  add(m.copper,torus(16.94,.09,.38));
  for(const [i,{x,y,teeth}] of trainLayout.entries()){
    add(m.steel,washer(x,y,0,.54,-2.65,-1.42,.09,32));
    add(m.dark,washer(x,y,.62,teeth*.1+.15,-2.61,-2.52,.025));
    for(let j=1;j<=4;j++)add(m.dark,torus(teeth*.1-j*.44,.054,-2.51,64,5).translate(x,y,0));
    const a=Math.atan2(y,x)+[.23,-.27,.23,-.20,0][i];
    const length=17.6-Math.hypot(x,y);
    const pinion=teeth===19;
    const foot=length-(pinion?1.35:1.6);
    add(i%2 ? m.steel : m.smoke,plate(cock(length,pinion ? .81 : 1.36),-.28,.48,.12).rotateZ(a).translate(x,y,0));
    bearing(add,m,x,y,.48,pinion ? .64 : 1);
    screw(add,m,x+foot*Math.cos(a),y+foot*Math.sin(a),.48,pinion ? .48 : .61);
  }
  // The straight member under the hands spans the exposed wheel train.
  const span=new T.Shape();
  span.moveTo(-17.7,3.8);
  span.bezierCurveTo(-11.4,.15,-7,1.74,0,1.87);
  span.bezierCurveTo(6,1.74,11,5.9,16.85,7.6);
  span.lineTo(17.6,4.2);
  span.bezierCurveTo(10,4.65,5.3,-1.65,0,-1.93);
  span.bezierCurveTo(-6,-1.6,-12,1.35,-17.7,-2.1);
  span.closePath();
  add(m.smoke,plate(span,.58,1.10,.13));
  for(const [x,y] of [[-15.67,.96],[14.78,4.93]])screw(add,m,x,y,1.10);
  add(m.gold,washer(0,0,.64,1.69,1.06,1.34,.1));
  add(m.blue,washer(0,0,0,1.41,1.30,1.55));
  add(m.steel,washer(0,0,0,.62,-2.65,2.95));
  // Balance cock and the fixed outer spring pin.
  add(m.steel,plate(cock(10.3,1.37),.18,.79,.12).rotateZ(-1.36).translate(-7,-6.5,0));
  bearing(add,m,-7,-6.5,.79);
  screw(add,m,-5.22,-14.75,.79,.82);
  add(m.brass,washer(-7,-6.5,0,.30,-2.66,.22));
  add(m.steel,washer(-7,-6.5,0,1.26,-2.58,-2.1));
  add(m.gold,washer(-7+4.66*Math.cos(-1.36),-6.5+4.66*Math.sin(-1.36),0,.19,-.75,.23,.04,24));
  for(const a of [-2.57,-1.57,-.29,.74,1.72,2.74])
    screw(add,m,17.26*Math.cos(a),17.26*Math.sin(a),.43,.42);
  return finish();
}

function hand(m,length,w,z){
  const {add,finish}=assembly();
  const blade=polygon([[-.27,-2.35],[-w,2.6],[0,length],[w,2.6],[.27,-2.35]]);
  add(m.gold,plate(blade,z,z+.21,.065));
  add(m.blue,plate(polygon([[-w*.69,2.65],[0,length-2.8],[w*.69,2.65],[0,1.28]]),z+.21,z+.28,.02));
  add(m.gold,washer(0,0,.46,1.07,z,z+.27));
  return finish();
}

export function movement(m,handAxes){
  const train=createTrain(m), regulator=balance(m);
  const hour=hand(m,14.4,.97,1.79),minute=hand(m,20.55,.65,2.18);
  const {add,finish}=assembly();
  add(m.red,plate(polygon([[-.112,-4.5],[-.046,21.6],[.046,21.6],[.112,-4.5]]),2.56,2.67,.022));
  add(m.red,washer(0,-5.12,.51,.86,2.56,2.67,.038));
  add(m.gold,washer(0,0,.39,.78,2.55,2.8));
  add(m.blue,cap(0,0,.51,2.84,.19));
  const second=finish(),group=bridges(m);
  group.add(train.group,regulator.group,hour,minute,second,signature());
  const moving=[...train.wheels,regulator.group,hour,minute,second];
  return {group,moving,setPose({escape,lever,balance:angle}){
    train.setPose(escape,lever);
    regulator.setAngle(angle);
    // 15 escape teeth, two banks per tooth, five beats per indicated
    // second. The hands measure wheel travel, including a partial lift.
    const t=10*3600+9*60+24+escape*6/tau;
    second.rotation.z=-tau*(t%60)/60;
    minute.rotation.z=-tau*(t%3600)/3600;
    hour.rotation.z=-tau*t/43200;
    handAxes.set(-Math.sin(hour.rotation.z),Math.cos(hour.rotation.z),
      -Math.sin(minute.rotation.z),Math.cos(minute.rotation.z));
  }};
}
