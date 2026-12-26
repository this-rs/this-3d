import * as T from 'three';
import {assembly,washer,torus,tau,lathe} from './metalwork.js';

// Draw the enamel print once in the local coordinates of the chapter ring.
function enamel(){
  const c=document.createElement('canvas');
  c.width=c.height=2048;
  const g=c.getContext('2d');
  g.translate(1024,1024);
  g.scale(1024/22.6,1024/22.6);
  g.fillStyle='#0a1e2d';
  g.fillRect(-23,-23,46,46);
  g.strokeStyle='#395262';
  g.lineWidth=.016;
  for(let i=0;i<720;i++){
    g.beginPath();
    g.moveTo(0,-17.5);
    g.quadraticCurveTo(.26,-19.35,1.65,-20.97);
    g.stroke();
    g.rotate(tau/720);
  }
  g.strokeStyle='#baa174';
  for(const r of [17.96,18.05,20.86,21.02,22.07]){
    g.beginPath();g.arc(0,0,r,0,tau);g.lineWidth=.033;g.stroke();
  }
  for(let i=0;i<240;i++){
    g.fillStyle=i%4?'#b18c53':'#fbe4bb';
    g.fillRect(-.023,-22.05,.046,i%4 ? .39 : 1.04);
    g.rotate(tau/240);
  }
  g.font='2.55px "Liberation Serif",serif';
  g.textAlign='center';
  g.textBaseline='middle';
  g.fillStyle='#ffedcd';
  for(const number of ['XII','I','II','III','IV','V','VI','VII','VIII','IX','X','XI']){
    g.fillText(number,0,-19.39,7.6);
    g.rotate(tau/12);
  }
  const map=new T.CanvasTexture(c);
  map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=4;
  return map;
}

export function casework(m){
  const {add,finish}=assembly();
  add(m.gold,lathe([[0,-5.7],[21.5,-5.7],[22.8,-5.56],[23.74,-5.22],[24.46,-4.65],
    [24.99,-4.18],[25.06,-3.93],[25.03,-3.79],[24.75,-3.55],[24.75,1.26],
    [25.01,1.45],[25.02,1.69],[24.76,1.93],[24.39,2.14],[23.93,2.27],
    [23.84,2.44],[23.52,2.76],[23.18,2.89],[22.96,2.91],[22.68,2.83],
    [22.45,2.51],[22.36,2.12],[22.32,1.41],[17.62,1.41],[17.47,1.25],
    [17.47,-2.62],[0,-4.74]],256));
  add(m.blue,torus(24.77,.044,1.96,256));
  add(m.copper,torus(24.00,.065,2.24,256));
  add(m.gold,torus(22.44,.093,2.31,256));
  add(m.dark,torus(22.37,.078,2.12,256));
  add(m.copper,washer(0,0,24.7,24.85,-3.54,1.26,.06,192));
  // Coin edge cut into the cylindrical band.
  const teeth=268;
  const edge=new T.CylinderGeometry(25,25,4.52,teeth*2,1,true).rotateX(Math.PI/2);
  const pos=edge.attributes.position;
  for(let i=0;i<pos.count;i++){
    const scale=i%(teeth*2+1)%2 ? .994 : 1;
    pos.setXYZ(i,pos.getX(i)*scale,pos.getY(i)*scale,pos.getZ(i)-1.12);
  }
  edge.computeVertexNormals();
  add(m.brass,edge);
  const dial=new T.MeshStandardMaterial({map:enamel(),roughness:.36,metalness:.18});
  add(dial,new T.RingGeometry(17.6,22.6,256).translate(0,0,1.425));
  add(m.gold,torus(17.7,.127,1.44,192));
  add(m.gold,torus(22.19,.084,1.46,192));
  for(let i=0;i<60;i++){
    const a=i*tau/60;
    if(i%5===0){
      add(m.gold,new T.OctahedronGeometry(.27).scale(.98,2.02,.58).translate(0,21.54,1.53).rotateZ(a));
    }else{
      add(m.gold,new T.BoxGeometry(.115,.88,.085).translate(0,21.59,1.471).rotateZ(a));
    }
  }
  // Pendant, ridged winding button and bow. The winding axis lies along y.
  const pendant=lathe([[1.72,24.5],[1.83,25.2],[1.68,25.7],[1.27,26.24],[1.44,27.29],
    [2.77,27.45],[3.17,27.85],[3.42,28.47],[3.1,29.24],[2.5,29.62],[0,29.62]],72);
  add(m.gold,pendant.rotateX(-Math.PI/2).translate(0,0,-1));
  for(let i=0;i<48;i++){
    add(m.brass,new T.SphereGeometry(1,8,6).scale(.19,.16,1.04).translate(3.35,0,28.45)
      .rotateZ(i*tau/48).rotateX(-Math.PI/2).translate(0,0,-1));
  }
  add(m.gold,torus(5.18,.68,0,96,16).scale(1.13,1,1).translate(0,31.52,-1));
  add(m.copper,torus(1.69,.13,0,48).rotateX(-Math.PI/2).translate(0,25.59,-1));
  return finish();
}
