// A basin of shallow water in two directions as a side of a network, and what
// it does to a lattice that is in it: it bears it up, pushes it down the slope
// of the surface, and drags it along. What the lattice takes, the water gives,
// cell by cell; what is up and down, the ground bears.
import {createShallowWater2D} from './shallow-water-2d.js';
import {digest} from './digest.js';

const fail=message=>{throw new RangeError('water side: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
// Less water than this holds nobody's momentum.
const LEAST=1e-6;

/**
 * Basin options are those of `createShallowWater2D`; `origin` is where the corner of its first cell stands, at the height
 * that beds are told from. It takes momentum in every cell that has water, and accounts for it whatever its walls and its
 * bed: what they give it is told by the solver. Read between two of its steps, a cell goes as it has been pushed since.
 * With `volume`, the name of a quantity in m³, it takes and gives water too, one number a cell: what comes brings no speed.
 */
export function basinSide(basin,options={}){
  only(options,['id','period','density','origin','turns','momentum','volume'],'basin side options');
  const {id='water',period,density=1000,origin=[0,0,0],momentum:pushed=true,turns=pushed,volume}=options;
  if(typeof id!=='string'||!finite(period,1e-6,60)||!finite(density,1,25000)||!Array.isArray(origin)||origin.length!==3||!origin.every(v=>finite(v,-1e6,1e6))||typeof turns!=='boolean'||typeof pushed!=='boolean'||!(volume===undefined?pushed:typeof volume==='string')||(turns&&!pushed))fail('invalid basin side options');
  if(!plain(basin)||basin.snapshot!==undefined)fail('the water side takes plain basin options, without snapshot');
  const solver=createShallowWater2D(basin), template=solver.checkpoint(), {nx,nz,dx,dz,gravity=9.81,boundary='periodic'}=basin, n=nx*nz, area=dx*dz, bed=solver.bedElevation();
  const {time,depth,dischargeX,dischargeZ}=solver.state(), start={time,depth,dischargeX,dischargeZ,outlets:template.outletVolumes,outside:[0,0,0]};
  const sums=({dischargeX:X,dischargeZ:Z},of=v=>v)=>{let x=0, z=0;for(let i=0;i<n;i++){x+=of(X[i]);z+=of(Z[i]);}return [density*area*x,density*area*z];};
  const build=state=>createShallowWater2D({...basin,snapshot:{...template,time:state.time,depth:state.depth,dischargeX:state.dischargeX,dischargeZ:state.dischargeZ,outletVolumes:Array.from(state.outlets),drainedVolume:Array.from(state.outlets).reduce((sum,v)=>sum+v,0)}});
  const show=({depth,dischargeX:X,dischargeZ:Z},given,{frame}={})=>{
    const u=new Float64Array(n), w=new Float64Array(n);
    for(let i=0;i<n;i++)if(depth[i]>=LEAST){
      u[i]=(X[i]+(given?given[3*i]/(density*area):0))/depth[i];w[i]=(Z[i]+(given?given[3*i+2]/(density*area):0))/depth[i];
    }
    return {nx,nz,dx,dz,area,period,origin:frame?origin.map((v,k)=>v-frame[k]):origin,gravity,density,periodic:boundary==='periodic',bed,depth,u,w};
  };
  return {
    id,observes:'basin',period,exchanges:{...(pushed?{momentum:n}:{}),...(turns?{'angular momentum':1}:{}),...(volume?{[volume]:n}:{})},resolution:{period,nx,nz,dx,dz},identity:digest(JSON.stringify([template.config,density,origin,period,...(volume||!pushed?[pushed,volume??null]:[])])),
    initial:()=>start,
    // `given.frame`: where the zero of places now stands, for those who are told from it.
    view:(state,given)=>show(state,undefined,given),
    foresee:(state,{momentum},_,given)=>show(state,momentum,given),
    advance(state,bank){
      const {momentum}=bank, exchange=[];
      const X=Float64Array.from(state.dischargeX), Z=Float64Array.from(state.dischargeZ), [ox,oy,oz]=state.outside;
      let borne=0;
      if(volume)for(let cell=0;cell<n;cell++)if(bank[volume][cell]!==0)exchange.push({cell,volume:bank[volume][cell]});
      if(momentum)for(let i=0;i<n;i++){
        const x=momentum[3*i], z=momentum[3*i+2];
        borne+=momentum[3*i+1];
        if(x===0&&z===0)continue;
        if(!(state.depth[i]>=LEAST))fail('a cell without water was given momentum');
        X[i]+=x/(density*area);Z[i]+=z/(density*area);
      }
      const next=build({...state,dischargeX:X,dischargeZ:Z});
      next.advance(period,exchange.length?{exchange}:undefined);
      const had=next.momentumGiven(), {outletVolumes}=next.checkpoint(), now=next.state(), by=k=>density*(had.walls[k]+had.bed[k]+had.film[k]+had.friction[k]+had.pull[k]+had.exchange[k]);
      return {time:now.time,depth:now.depth,dischargeX:now.dischargeX,dischargeZ:now.dischargeZ,outlets:outletVolumes,outside:[ox+by(0),oy-borne,oz+by(1)]};
    },
    amount(state){const [x,z]=sums(state);return {...(pushed?{momentum:[x,0,z]}:{}),...(volume?{[volume]:area*state.depth.reduce((sum,h)=>sum+h,0)}:{})};},
    supplied:({outside,outlets})=>({...(pushed?{momentum:outside}:{}),...(volume?{[volume]:-Array.from(outlets).reduce((sum,v)=>sum+v,0)}:{})}),
    // Its flow, signs aside, and what its columns press each other with in a step.
    scale(state){
      const [x,z]=sums(state,Math.abs);let press=0;
      for(let i=0;i<n;i++)press+=state.depth[i]*state.depth[i];
      press*=.5*density*gravity*period;
      return {...(pushed?{momentum:[x+press*dz,x+z+press*(dx+dz),z+press*dx]}:{}),...(volume?{[volume]:area*state.depth.reduce((sum,h)=>sum+h,0)}:{})};
    },
    encode:({time,depth,dischargeX,dischargeZ,outlets,outside})=>({time,depth:Array.from(depth),dischargeX:Array.from(dischargeX),dischargeZ:Array.from(dischargeZ),outlets:Array.from(outlets),outside:[...outside]}),
    decode(saved){
      only(saved,['time','depth','dischargeX','dischargeZ','outlets','outside'],'basin state');
      if(!Array.isArray(saved.outside)||saved.outside.length!==3||!saved.outside.every(v=>finite(v,-1e18,1e18)))fail('invalid basin state');
      const {outletVolumes,...checked}=build(saved).checkpoint();
      return {time:checked.time,depth:checked.depth,dischargeX:checked.dischargeX,dischargeZ:checked.dischargeZ,outlets:outletVolumes,outside:[...saved.outside]};
    },
    /** m³ held and gone through outlets, momentum along x and z in kg·m/s, energies in J. */
    measure(state){
      let volume=0, kinetic=0, potential=0;
      for(let i=0;i<n;i++){const h=state.depth[i], x=state.dischargeX[i], z=state.dischargeZ[i];volume+=h;if(h>0)kinetic+=(x*x+z*z)/h;potential+=h*(bed[i]+h/2);}
      const [x,z]=sums(state);
      return {volume:area*volume,drained:Array.from(state.outlets).reduce((sum,v)=>sum+v,0),momentum:[x,z],kinetic:.5*density*area*kinetic,potential:density*gravity*area*potential};
    },
  };
}

/**
 * What the water of a basin does to the nodes of a lattice in it. `volume` is how much water each displaces, in m³, one
 * number or one for each node: it is borne up by the weight of that water, and pushed down the slope of the surface as
 * that water would be; a node that is half out, as a ball would be. `drag` (kg/s) and `resistance` (kg/m) slow it against
 * the water as its speed through it, and as the square of it: found at the end of the tick, so that no drag is too stiff.
 */
export function waterOnLattice(options={}){
  only(options,['volume','drag','resistance'],'water options');
  const {volume=0,drag=0,resistance=0}=options, lists=[volume,drag,resistance].map(value=>Array.isArray(value)?value:null);
  if(![volume,drag,resistance].every((value,k)=>lists[k]?lists[k].every(v=>finite(v,0,1e9)):finite(value,0,1e9)))fail('invalid water options');
  const of=k=>lists[k]?i=>lists[k][i]:()=>[volume,drag,resistance][k], [spaceOf,slowOf,squareOf]=[of(0),of(1),of(2)];
  const radiusOf=space=>Math.cbrt(3*space/(4*Math.PI)), radii=lists[0]?.map(radiusOf), round=lists[0]?0:radiusOf(volume);
  return {
    id:'water-on-lattice/1/'+digest(JSON.stringify([volume,drag,resistance])),reads:['lattice','basin'],
    exchange(net,water,dt,intoNet,intoWater){
      // A push that lasts is given in the middle of each tick, half of it before and half after; at the first, half is past.
      const begun=net.tick===0?.5:1, {nodes:n,mass,pinned,gone,position:x,ahead:v}=net, {nx,nz,dx,dz,area,origin,gravity,density,periodic,bed,depth,u,w}=water;
      for(const list of lists)if(list&&list.length!==n)fail('one value for each node');
      const push=intoNet.momentum, bank=intoWater.momentum, turn=intoNet['angular momentum'], back=intoWater['angular momentum'];
      for(let i=0;i<n;i++){
        if(pinned[i]||gone[i])continue;
        let a=Math.floor((x[3*i]-origin[0])/dx), b=Math.floor((x[3*i+2]-origin[2])/dz);
        if(periodic){a=((a%nx)+nx)%nx;b=((b%nz)+nz)%nz;}else if(a<0||a>=nx||b<0||b>=nz)continue;
        const cell=b*nx+a, h=depth[cell];
        if(!(h>=LEAST))continue;
        const space=spaceOf(i), surface=bed[cell]+h, high=x[3*i+1]-origin[1], radius=radii?radii[i]:round, floor=bed[cell];
        // The share of it that is under water: all, none, or that of a ball the surface cuts.
        const dip=radius>0?Math.min(1,Math.max(0,(surface-high+radius)/(2*radius))):surface>high?1:0, share=dip*dip*(3-2*dip);
        if(share===0||high+radius<floor)continue;
        const slope=(k,step,before,after)=>{
          const p=before>=0&&depth[before]>=LEAST?before:cell, q=after>=0&&depth[after]>=LEAST?after:cell;
          return p===q?0:(bed[q]+depth[q]-bed[p]-depth[p])/((p===cell||q===cell?1:2)*step);
        };
        const west=a>0?cell-1:periodic?cell+nx-1:-1, east=a<nx-1?cell+1:periodic?cell-nx+1:-1, south=b>0?cell-nx:periodic?cell+nx*(nz-1):-1, north=b<nz-1?cell+nx:periodic?cell-nx*(nz-1):-1;
        const borne=density*gravity*space*share*dt*begun, j=[-borne*slope(0,dx,west,east),borne,-borne*slope(2,dz,south,north)];
        // What it is slowed by: against the water of the cell, which is no heavier than it is, and against the ground, up and down.
        const m=mass[i], cellMass=density*area*h, there=[u[cell]+bank[3*cell]/cellMass,0,w[cell]+bank[3*cell+2]/cellMass];
        const through=[0,1,2].map(k=>v[3*i+k]+j[k]/m-there[k]+(k===1?0:j[k]/cellMass)), fast=Math.sqrt(through[0]*through[0]+through[1]*through[1]+through[2]*through[2]);
        const rate=share*(slowOf(i)+squareOf(i)*fast)*dt;
        if(rate>0)for(let k=0;k<3;k++){const light=1/m+(k===1?0:1/cellMass);j[k]-=rate*through[k]/(1+rate*light);}
        for(let k=0;k<3;k++){push[3*i+k]+=j[k];bank[3*cell+k]-=j[k];}
        if(!turn)continue;
        const at=[x[3*i],x[3*i+1],x[3*i+2]];
        for(let k=0;k<3;k++){const p=(k+1)%3, q=(k+2)%3, by=at[p]*j[q]-at[q]*j[p];turn[k]+=by;back[k]-=by;}
      }
    },
  };
}
