import {PhysicsWorld} from '@this-rs/3d/physics';
import {readSurface} from './src/surfaces.js';
const N=16, SIZE=16;
const flat=(border=0,lower=0)=>{const n=N+2*border,h=[];for(let i=0;i<=n;i++)for(let j=0;j<=n;j++)h.push(border&&(i===0||j===0||i===n||j===n)?-lower:0);return readSurface({id:'s',kind:'heights',heights:h,cells:[n,n],size:[SIZE*n/N,SIZE*n/N]});};
const mesh=(border=0,lower=0)=>{const {heights,cells:[n],size}=flat(border,lower),v=[],t=[];for(let i=0;i<=n;i++)for(let j=0;j<=n;j++)v.push((i/n-.5)*size[0],heights[i*(n+1)+j],(j/n-.5)*size[1]);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){const a=i*(n+1)+j,b=a+n+1;t.push(a,a+1,b,a+1,b+1,b);}return readSurface({id:'m',kind:'mesh',vertices:v,triangles:t});};
const shapes={box:[{kind:'box',halfExtents:[.3,.3,.3]},.3],sphere:[{kind:'sphere',radius:.3},.3],capsule:[{kind:'capsule',radius:.2,halfHeight:.3},.5],cylinder:[{kind:'cylinder',radius:.3,halfHeight:.2},.2]};
for(const [what,make] of [['heights',()=>flat()],['mesh',()=>mesh()],['heights+skirt',()=>flat(1,.05)],['mesh+skirt',()=>mesh(1,.05)],['heights+overlap',()=>flat(1,0)]]){
  for(const [name,[shape,high]] of Object.entries(shapes))for(const speed of [2,10,30]){
    const out=[];
    for(const seams of [false,true]){
      const world=await PhysicsWorld.create({});
      if(seams)for(let i=-3;i<=3;i++)world.addRigidBody('t'+i,{position:[i*SIZE,0.5,0],shape:make(),fixed:true,friction:0});
      else {const h=[];const n=112;for(let i=0;i<=n;i++)for(let j=0;j<=16;j++)h.push(0);world.addRigidBody('t',{position:[0,.5,0],shape:readSurface({id:'s',kind:'heights',heights:h,cells:[n,16],size:[112,16]}),fixed:true,friction:0});}
      world.addRigidBody('b',{position:[-20,.5+high,.13],rotation:[0,Math.sin(.15),0,Math.cos(.15)],shape,friction:0,canSleep:false,velocity:[speed,0,0]});
      for(let i=0;i<Math.min(600,40/speed*60);i++)world.step();
      const body=world.props.get('b').body,p=body.translation(),v=body.linvel();
      out.push([p.x+20,v.x,v.y,p.y-.5-high].map(x=>+x.toFixed(4)));
      world.dispose();
    }
    console.log(what.padEnd(16),name.padEnd(9),speed,'one',JSON.stringify(out[0]),'tiles',JSON.stringify(out[1]));
  }
}
