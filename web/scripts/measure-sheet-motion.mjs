// How much of its way a fast body loses over the inner edges of a sheet of
// triangles: the tables of docs/physics-velocity-limit.md.
//   node scripts/measure-sheet-motion.mjs
import {createWorld} from '@this-rs/3d/world';
import {readSurface,trianglesOf} from '../src/surfaces.js';

const S=Math.SQRT1_2, DT=1/60, half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), cylinder=(radius,halfHeight)=>({kind:'cylinder',radius,halfHeight});
const SHAPES={'box, 60 × 30 × 60 cm':[half(.3,.15,.3),.15],'plate, 80 × 6 × 80 cm':[half(.4,.03,.4),.03],'sphere, 30 cm':[{kind:'sphere',radius:.15},.15],'capsule on its side':[{kind:'capsule',radius:.15,halfHeight:.2},.15,[0,0,S,S]],
  'cylinder on a face':[cylinder(.3,.15),.15],'cylinder on its side':[cylinder(.2,.3),.2,[S,0,0,S]],'box and cylinder, one body':[{kind:'compound',parts:[{shape:half(.15,.15,.15),position:[-.3,0,0]},{shape:cylinder(.15,.15),position:[.3,0,0]}]},.15]};
const SPEEDS=[3,6,12,25,50], SIZE=96, EACH=6, TICKS=150;
const GROUNDS={'flat, cells of 2 m, no friction':[48,()=>0,0],'hills of 60 cm every 12 m, cells of 1 m, friction 0.3':[96,(x,z)=>.3*Math.sin(x*2*Math.PI/12)*Math.cos(z*2*Math.PI/17),.3]};

for(const [name,[cells,height,friction]] of Object.entries(GROUNDS)){
  const heights=[], at=i=>(i/cells-.5)*SIZE;
  for(let i=0;i<=cells;i++)for(let j=0;j<=cells;j++)heights.push(height(at(i),at(j)));
  const {vertices,triangles}=trianglesOf(readSurface({id:'land',kind:'heights',cells:[cells,cells],size:[SIZE,SIZE],heights}));
  const ground={id:'land',kind:'mesh',vertices:[...vertices],triangles:[...triangles]};
  console.log(`\n${name}\n| | ${SPEEDS.map(speed=>speed+' m/s').join(' | ')} |\n|---|${SPEEDS.map(()=>'---|').join('')}`);
  for(const [kind,[shape,low,quaternion]] of Object.entries(SHAPES)){
    const row=[];
    for(const speed of SPEEDS){
      const nodes=[{id:'land',position:[0,3,0]}], bodies=[{id:'land',mode:'fixed',friction,shape:{kind:'surface',surface:'land'}}];
      for(let k=0;k<EACH;k++){
        const x=-44+k*.9, z=-12+k*3.5;
        nodes.push({id:'body'+k,position:[x,3+height(x,z)+low+(friction?.3:0),z],...(quaternion?{quaternion}:{})});
        bodies.push({id:'body'+k,mode:'dynamic',friction,velocity:[speed,0,speed/12],collisionGroups:[1,0xfffe],shape});
      }
      const world=await createWorld({format:'this.world/1',scene:{version:'2',nodes:nodes.map(node=>({...node,primitive:{kind:'sphere',radius:.1}}))},simulation:{surfaces:[ground],bodies}});
      const last=nodes.slice(1).map(({position})=>position);
      let steps=0, cut=0, lost=0;
      for(let tick=0;tick<TICKS;tick++){
        world.step();
        last.forEach((before,k)=>{
          const position=world.pose('body'+k)?.position;
          if(!position||Math.hypot(position[0],position[2])>47)return;
          const whole=Math.hypot(...world.rigidBodyKinematics('body'+k).linearVelocity)*DT, went=Math.hypot(...position.map((v,axis)=>v-before[axis]));
          if(whole>1/60){steps++;if(went<.97*whole){cut++;lost+=1-went/whole;}}
          last[k]=position;
        });
      }
      world.dispose();
      row.push(cut?`${(100*lost/steps).toFixed(1)} %, ${cut} of ${steps} steps`:'none of '+steps);
    }
    console.log(`| ${kind} | ${row.join(' | ')} |`);
  }
}
