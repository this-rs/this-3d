// Diffusive-wave routing on a fixed bed. Depth and water equivalent here
// are in metres. Only the vertical surface budget uses kg/m² (= mm).
import {surfaceBudget} from './hydrometeors.js';

const bounded=(x,low,high)=>Number.isFinite(x)&&x>=low&&x<=high;
function check(condition,label){
  if(!condition)throw new RangeError('Invalid catchment '+label);
}
const LAKE=1,EDGE=2;

export function createCatchment({nx,nz,dx,bed:heights,depth:water=0,ice:frost=0,snow:pack=0,
  permeability,lakeLevel,lakeArea,openEdges=false}={}){
  const n=nx*nz;
  check([nx,nz].every(v=>Number.isInteger(v)&&bounded(v,1,512))&&n<=65536,'grid');
  check(bounded(dx,.01,1000),'spacing');
  check(typeof openEdges==='boolean'&&(!openEdges||Math.min(nx,nz)>=3),'boundary');
  check(lakeLevel===undefined||bounded(lakeLevel,-1e5,1e5),'lake level');
  check(lakeArea===undefined||lakeLevel!==undefined&&bounded(lakeArea,.0001,1e12),'lake area');
  const layer=()=>new Float64Array(n),area=dx*dx;
  function field(source,name,min,max){
    const uniform=typeof source==='number';
    check(uniform||source?.length===n,name);
    const values=layer();
    for(let i=0;i<n;i++){
      const v=uniform?source:source[i];
      check(bounded(v,min,max),name);
      values[i]=v;
    }
    return values;
  }
  const bed=field(heights,'bed',-1e5,1e5);
  const depth=field(water,'depth',0,10),ice=field(frost,'ice',0,10),snow=field(pack,'snow',0,10);
  const pores=field(permeability??0,'permeability',0,1);
  const velocityX=layer(),velocityZ=layer(),delta=layer(),slope=layer(),retained=layer();
  const kind=new Uint8Array(n),land=new Int32Array(n),near=new Int32Array(n*4);
  let count=0,initial=0,shores=0;
  for(let i=0;i<n;i++){
    const x=i%nx,z=Math.floor(i/nx);
    if(lakeLevel!==undefined&&bed[i]<=lakeLevel)kind[i]=LAKE;
    else if(openEdges&&(x===0||x===nx-1||z===0||z===nz-1))kind[i]=EDGE;
    if(kind[i]){
      check(depth[i]+ice[i]+snow[i]===0,'initial water on an outlet');
      continue;
    }
    initial+=area*(depth[i]+ice[i]+snow[i]);
    land[count++]=i;
    // A missing face is a reflecting wall (zero head difference).
    near[4*i]=x?i-1:i;
    near[4*i+1]=x<nx-1?i+1:i;
    near[4*i+2]=z?i-nx:i;
    near[4*i+3]=z<nz-1?i+nx:i;
  }
  for(let k=0;k<count;k++){
    const i=land[k];
    let fall=0;
    for(let f=4*i;f<4*i+4;f++){
      const j=near[f];
      if(kind[j]===LAKE)shores++;
      fall=Math.max(fall,bed[i]-(kind[j]===LAKE?lakeLevel:bed[j]));
    }
    const grade=slope[i]=fall/Math.sqrt(dx*dx+fall*fall);
    // Fewer soil pores on exposed scarps. A thin adsorbed layer
    // remains until the vertical model evaporates or absorbs it.
    if(permeability===undefined)pores[i]=.82-.73*grade;
    retained[i]=.00005+.00015*pores[i]*(1-grade);
  }

  let time=0,input=0,infiltrated=0,evaporated=0,melted=0,frozen=0,lake=0,escaped=0;
  const stage=()=>lakeArea===undefined?lakeLevel:lakeLevel+lake/lakeArea;
  // Simultaneous transfers over four faces. A flux F (depth) can spend
  // at most half the available potential drop even in a checkerboard:
  // sum(deltaH²)/2 <= 4 sum(F²) <= sum(F * headDrop)/2.
  // For a finite lake the receiving node has 'shores' incident faces,
  // and a different area. Bound its quadratic energy term separately.
  const shoreLimit=lakeArea===undefined||!shores ? .125 : Math.min(.125,lakeArea/(2*area*shores));
  const flux=new Float64Array(4);
  function route(dt){
    const level=stage(),ratio=dt/dx;
    delta.fill(0);
    for(let k=0;k<count;k++){
      const i=land[k],h=depth[i],mobile=h-retained[i];
      velocityX[i]=velocityZ[i]=0;
      if(mobile<=0)continue;
      const head=bed[i]+h;
      let total=0;
      for(let d=0;d<4;d++){
        const j=near[4*i+d],pool=kind[j]===LAKE;
        const drop=head-(pool?level:bed[j]+depth[j]);
        if(drop<=0){flux[d]=0;continue;}
        // Hydrostatic reconstruction over an uphill lip. Use the same
        // laminar mobility as thin-film.js (water nu=1e-6 m²/s), limited
        // by rough-bed drag and the energy available across this face.
        const film=Math.min(mobile,head-bed[j]);
        const grade=drop/Math.sqrt(dx*dx+drop*drop);
        // Reserve half the ballistic energy for the other axis. Even
        // diagonal flow has |v|²/2 <= g times the largest head drop.
        const speed=Math.min(9.81/3e-6*film*film*grade,
          Math.sqrt(9.81*Math.min(4*film*grade,drop)));
        flux[d]=Math.min(drop*(pool?shoreLimit:.125),film*speed*ratio);
        total+=flux[d];
      }
      if(!total)continue;
      // All branches draw on the same initial stock. Incoming water
      // cannot cross a second cell until the next routing step.
      const scale=Math.min(1,.8*mobile/total);
      const toSpeed=scale/(ratio*h);
      velocityX[i]=(flux[1]-flux[0])*toSpeed;
      velocityZ[i]=(flux[3]-flux[2])*toSpeed;
      for(let d=0;d<4;d++){
        if(!flux[d])continue;
        const j=near[4*i+d],sent=scale*flux[d];
        delta[i]-=sent;
        if(kind[j]===LAKE)lake+=sent*area;
        else if(kind[j]===EDGE)escaped+=sent*area;
        else delta[j]+=sent;
      }
    }
    for(let k=0;k<count;k++)depth[land[k]]+=delta[land[k]];
  }

  const stock={},forcing={};
  function advance(seconds,fall){
    check(bounded(seconds,1e-6,60),'interval');
    check(fall===undefined||fall&&typeof fall==='object'&&!Array.isArray(fall),'forcing');
    const {rain=0,snow:flakes=0,hail=0,temperature=0,netRadiation=0,snowRadiation=netRadiation}=fall??{};
    check([rain,flakes,hail].every(v=>bounded(v,0,1e4))&&bounded(temperature,-200,200)&&
      [netRadiation,snowRadiation].every(v=>bounded(v,-1e4,1e4)),'forcing');
    const steps=Math.ceil(seconds/10),dt=seconds/steps;
    Object.assign(forcing,{rain,snow:flakes,hail,temperature});
    input+=count*area*(rain+flakes+hail)*seconds/3.6e6;
    for(let step=0;step<steps;step++){
      if(fall){
        let soaked=0,vapour=0,thaw=0,freeze=0;
        for(let k=0;k<count;k++){
          const i=land[k];
          stock.liquid=depth[i]*1000;
          stock.ice=ice[i]*1000;
          stock.snow=snow[i]*1000;
          forcing.permeability=pores[i];
          forcing.slope=slope[i];
          forcing.netRadiation=snow[i]>0||flakes>0?snowRadiation:netRadiation;
          surfaceBudget(stock,forcing,dt,stock);
          // Local runoff is still in this cell until routed through
          // a face. Discarding it here would silently lose water.
          depth[i]=(stock.liquid+stock.runoff)*.001;
          ice[i]=stock.ice*.001;
          snow[i]=stock.snow*.001;
          soaked+=stock.infiltrated;
          vapour+=stock.evaporated;
          thaw+=stock.melted;
          freeze+=stock.frozen;
        }
        infiltrated+=soaked*area*.001;
        evaporated+=vapour*area*.001;
        melted+=thaw*area*.001;
        frozen+=freeze*area*.001;
      }
      route(dt);
    }
    time+=seconds;
  }

  function ledger(){
    let liquid=0,glaze=0,cover=0;
    for(let k=0;k<count;k++){
      const i=land[k];
      liquid+=depth[i];
      glaze+=ice[i];
      cover+=snow[i];
    }
    const volume=area*(liquid+glaze+cover);
    return {time,initial,input,infiltrated,evaporated,melted,frozen,lake,lakeLevel:stage(),escaped,
      volume,liquid:liquid*area,ice:glaze*area,snow:cover*area,
      residual:volume+lake+escaped+infiltrated+evaporated-initial-input};
  }
  return Object.freeze({nx,nz,dx,depth,ice,snow,velocityX,velocityZ,advance,ledger});
}
