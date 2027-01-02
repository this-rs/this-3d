import {randomStream} from './placement.js';

const tau=2*Math.PI;
const wood=[.132,.057,.018],reed=[.43,.246,.076],twig=[.217,.108,.038];

// Reuse the folded plant strips for rigid sticks (profile 4) and leaves
// (profile 5). Only the foot follows the fine walking surface. Shapes and
// orientation are fixed by the territory, even after moving the landing.
export function nestPatch({seed,species,centre,direction,guardScale=1},groundAt){
  const {x,z}=centre,ground=groundAt(x,z),rand=randomStream(seed^43907);
  const data=[],tree=species==='tanager',hawk=species==='hawk';
  function stick(u,y,v,a,length,rise,width,tint,bow=0,profile=4){
    const c=Math.cos(a),s=Math.sin(a);
    data.push(x+u,ground+y,z+v,y,c*length,rise,s*length,bow,
      -s*width,0,c*width,profile,...tint,0);
  }
  if(species==='tern'){
    // Beach scrapes lie flush with the bank. Short fragments line the
    // floor, longer reed stems collect unevenly around the sitting bird.
    // Ground both ends independently so the downhill edge never floats.
    const straw=[.59,.407,.194],bleached=[.68,.554,.342];
    for(let i=0;i<78;i++){
      const rim=i>=24,a=direction+i*2.4+.49*rand();
      const r=guardScale*(rim?.113+.089*rand():.075*rand());
      const length=guardScale*((rim?.086:.043)+.185*rand());
      const b=a+Math.PI/2+(rand()-.5)*(rim?1.28:3);
      const dx=length*Math.cos(b),dz=length*Math.sin(b);
      const u=r*Math.cos(a)-.5*dx,v=r*Math.sin(a)-.5*dz;
      const start=groundAt(x+u,z+v)-ground+.004;
      const end=groundAt(x+u+dx,z+v+dz)-ground+.004;
      const tint=[wood,twig,reed,straw,bleached][Math.floor(5*rand())];
      stick(u,start,v,b,length,end-start,.003+.009*rand(),tint,
        rim?.007+.024*rand():.004+.011*rand());
    }
    const scale=.95*guardScale;
    const guard={y:ground+.014+.087*scale,yaw:Math.PI/2-direction,scale};
    return {centre,guard,data:new Float32Array(data)};
  }
  const base=tree?1.35+.25*rand():.14;
  const radius=(tree?.154:.52)*guardScale;
  if(tree){
    // A woody crotch with living side shoots to carry the raised cup.
    // A fluted stem beneath a fan of fine, crossing twigs.
    for(let i=0;i<11;i++){
      const a=direction+tau*i/11;
      stick(.031*Math.cos(a),-.08,.031*Math.sin(a),a,-.012,base+.08,.012,
        i%3===0?twig:wood);
    }
    for(let i=0;i<5;i++){
      const a=direction+2.4*i,start=base-.39-.41*rand(),run=.49+.38*rand();
      const rise=base-start-.27+.26*rand();
      stick(0,start,0,a,run,rise,.013,wood,.053);
      stick(0,start,0,a,.126,base-start,.012,twig,.019);
      for(let j=0;j<7;j++){
        const t=.49+.084*j;
        stick(t*run*Math.cos(a),start+t*rise+.212*t*(1-t),t*run*Math.sin(a),
          2.4*j+a,.15+.14*rand(),.13*rand()-.11,.03+.026*rand(),
          [.031,.087+.102*rand(),.015],.051,5);
      }
    }
  }
  // Crossed bed with an interlocking rim. Build up from a narrow
  // foundation, leaving the hollow inside the top rings uncovered.
  for(let i=0;i<22;i++){
    const a=direction+i*2.4,r=radius*(.54+.34*rand());
    stick(-r*Math.cos(a),base,-r*Math.sin(a),a,2*r,0,.083*radius,twig,-.27*radius);
  }
  for(let j=0;j<6;j++){
    const r=radius*(.63+.064*j),y=base+radius*(.074*j-.12);
    for(let i=0;i<12;i++){
      const a=direction+i*tau/12+.27*j+.17*rand(),b=a+Math.PI/2+.23+.31*rand();
      stick(r*Math.cos(a),y,r*Math.sin(a),b,r*(.71+.36*rand()),
        radius*(.15*rand()-.064),radius*(.028+.045*rand()),rand()<.43?twig:hawk||rand()<.45?wood:reed,.035*radius);
    }
  }
  const scale=(tree?.64:.95)*guardScale;
  const guard=hawk?null:{y:ground+base+.101*scale,yaw:Math.PI/2-direction,scale};
  return {centre,guard,data:new Float32Array(data)};
}
