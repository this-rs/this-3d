import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import test from 'node:test';
import {createShallowWater2D} from '../src/shallow-water-2d.js';

const nx=12,nz=7,dx=.2,dz=.3,gravity=9,depth=Array(nx*nz).fill(.6),
  outlet={row:2,crest:.15,coefficient:.75};
const options={nx,nz,dx,dz,gravity,depth,boundary:'reflecting',allowDry:true,outlet};
const near=(actual,expected,tol)=>ok(Math.abs(actual-expected)<=tol,`${actual} != ${expected}`);
const water=basin=>basin.state().depth.reduce((a,b)=>a+b,0)*dx*dz;

test('one drain face uses the critical-flow oracle and publishes the same volume',()=>{
  const basin=createShallowWater2D(options),dt=.004,initial=water(basin);
  const hCritical=.3,criticalSpeed=Math.sqrt(2.7);
  const expected=.75*hCritical*criticalSpeed*dz*dt;
  equal(basin.advance(dt).substeps,1);
  near(basin.drainedVolume(),expected,1e-16);
  near(initial-water(basin),expected,2e-14);
  const s=basin.state();
  const out=outlet.row*nx+nx-1;
  for(let i=0;i<depth.length;i++){
    near(s.depth[i],i===out?.6-expected/(dx*dz):.6,1e-14);
    near(s.dischargeX[i],0,1e-14);near(s.dischargeZ[i],0,1e-14);
  }
  const closed=createShallowWater2D({...options,outlet:{...outlet,coefficient:0}});
  const wall=createShallowWater2D({...options,outlet:undefined});
  wall.advance(dt);closed.advance(dt);
  deepEqual(closed.state(),wall.state());
  equal(closed.drainedVolume(),0);
});

test('crest threshold, dry cells, static bed and inventory stay consistent',()=>{
  const stopped=createShallowWater2D({...options,outlet:{...outlet,crest:.6}});
  stopped.advance(.15);
  deepEqual(Array.from(stopped.state().depth),depth);
  equal(stopped.drainedVolume(),0);
  const bed=depth.map((_,i)=>.015*(i%nx)+.002*Math.floor(i/nx));
  const moving=createShallowWater2D({...options,depth:bed.map(b=>.5-b),bedElevation:bed});
  const initial=water(moving);
  for(let i=0;i<100;i++){
    moving.advance(.01);
    near(water(moving)+moving.drainedVolume(),initial,3e-14);
  }
  ok(moving.drainedVolume()>.035);
  const dry=createShallowWater2D({...options,depth:depth.map(()=>0)});
  dry.advance(10);
  equal(dry.drainedVolume(),0);
  equal(water(dry),0);
});

test('restore binds the outlet and a rejected long step rolls back the ledger',()=>{
  const basin=createShallowWater2D(options);
  basin.advance(.125);
  const saved=basin.checkpoint();
  const resumed=createShallowWater2D({...options,snapshot:saved});
  basin.advance(.075);resumed.advance(.075);
  deepEqual(resumed.checkpoint(),basin.checkpoint());
  throws(()=>createShallowWater2D({...options,outlet:{...outlet,row:4},snapshot:saved}),/checkpoint/);
  throws(()=>createShallowWater2D({...options,snapshot:{...saved,drainedVolume:-1}}),/drained volume/);
  const before=basin.checkpoint();
  throws(()=>basin.advance(60),/CFL substep budget/);
  deepEqual(basin.checkpoint(),before);
  for(const bad of [{boundary:'periodic'},{allowDry:false},{outlet:{...outlet,coefficient:1.01}},
                    {outlet:{...outlet,row:nz}},{outlet:{...outlet,face:'-X'}}]){
    throws(()=>createShallowWater2D({...options,...bad}),/outlet/);
  }
});

test('integrated outlet volume converges under timestep refinement',()=>{
  function run(steps){
    const basin=createShallowWater2D(options);
    for(let i=0;i<steps;i++)basin.advance(.12/steps);
    return basin.drainedVolume();
  }
  const reference=run(512),coarse=run(16),medium=run(32),fine=run(64);
  ok(Math.abs(medium-reference)<.6*Math.abs(coarse-reference));
  ok(Math.abs(fine-reference)<.6*Math.abs(medium-reference));
});

test('all four sides match the same outlet under reflection and axis exchange',()=>{
  const base={...options,outlet:undefined,depth:depth.map((h,i)=>h+.01*(i%7)),
    dischargeX:depth.map((_,i)=>.03-.001*(i%5)),dischargeZ:depth.map((_,i)=>-.02+.001*(i%4)),
    bedElevation:depth.map((_,i)=>.03*Math.sin(i))};
  const inlet={side:'+x',index:2,crest:.18,coefficient:.71};
  const original=createShallowWater2D({...base,outlets:[inlet]});
  for(let i=0;i<16;i++)original.advance(.008);
  for(const [swap,reflect] of [[false,true],[true,false],[true,true]]){
    const W=swap?nz:nx,D=swap?nx:nz;
    const move=(x,z)=>{
      const u=reflect?nx-1-x:x;
      return swap?z+W*u:u+W*z;
    };
    const convert=(values,scale=1)=>{
      const result=new Array(nx*nz);
      for(let z=0;z<nz;z++)for(let x=0;x<nx;x++)result[move(x,z)]=scale*values[x+nx*z];
      return result;
    };
    const sign=reflect?-1:1;
    const mapped=createShallowWater2D({...base,nx:W,nz:D,dx:swap?dz:dx,dz:swap?dx:dz,
      depth:convert(base.depth),bedElevation:convert(base.bedElevation),
      dischargeX:swap?convert(base.dischargeZ):convert(base.dischargeX,sign),
      dischargeZ:swap?convert(base.dischargeX,sign):convert(base.dischargeZ),
      outlets:[{...inlet,side:(reflect?'-':'+')+(swap?'z':'x')}]});
    for(let i=0;i<16;i++)mapped.advance(.008);
    const a=original.state(),b=mapped.state();
    const ex=swap?convert(a.dischargeZ):convert(a.dischargeX,sign);
    const ez=swap?convert(a.dischargeX,sign):convert(a.dischargeZ);
    const eh=convert(a.depth);
    for(let i=0;i<eh.length;i++){
      near(b.depth[i],eh[i],4e-15);near(b.dischargeX[i],ex[i],4e-15);near(b.dischargeZ[i],ez[i],4e-15);
    }
    near(mapped.drainedVolume(),original.drainedVolume(),1e-16);
  }
});

test('two corner faces use their own width, share a donor and restore without double-counting',()=>{
  const corners=[{side:'-x',index:0,crest:.15,coefficient:.75},{side:'-z',index:0,crest:.15,coefficient:.5}];
  const config={...options,outlet:undefined,outlets:corners};
  const basin=createShallowWater2D(config),dt=.004,initial=water(basin);
  const perWidth=.3*Math.sqrt(2.7)*dt;
  const expected=[perWidth*.75*dz,perWidth*.5*dx];
  basin.advance(dt);
  const port=basin.outletLedger();
  for(let i=0;i<port.length;i++)near(port[i].volume,expected[i],1e-16);
  const sum=expected[0]+expected[1];
  near(basin.state().depth[0],.6-sum/(dx*dz),1e-15);
  near(water(basin)+basin.drainedVolume(),initial,2e-14);
  port[0].volume=99;
  near(basin.outletLedger()[0].volume,expected[0],1e-16);
  const snapshot=basin.checkpoint();
  const copy=createShallowWater2D({...config,outlets:corners.slice().reverse(),snapshot});
  throws(()=>createShallowWater2D({...config,outlets:[corners[0],corners[0]]}),/duplicate outlet/);
  throws(()=>createShallowWater2D({...config,outlet}),/ambiguous outlet/);
  throws(()=>createShallowWater2D({...config,snapshot:{...snapshot,outletVolumes:[0,0]}}),/drained volume/);
  throws(()=>basin.advance(60),/CFL substep budget/);
  deepEqual(basin.checkpoint(),snapshot);
  basin.advance(.032);copy.advance(.032);
  deepEqual(basin.checkpoint(),copy.checkpoint());
});
