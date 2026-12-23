// A film, a basin, a tank and a porous body as sides of a network that pass
// liquid to each other, and the laws that join them: what lies on a body or
// beside it soaks in, and comes back out where it is held no longer; a film runs
// off its plane into a basin or a tank, and what is there rises over the foot of
// the plane.
import {createFilm} from './film.js';
import {createFreeSurface,FREE_SIDES} from './free-surface.js';
import {createPorousMedium} from './porous-medium.js';
import {cosine,exponential,sine} from './portable-math.js';
import {digest} from './digest.js';

const fail=message=>{throw new RangeError('liquid side: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
export const LIQUID='liquid volume';

/**
 * A film as one side: m³ for each of its cells. What comes in uphill, and what goes through its opening and its holes,
 * it has from outside and gives outside; unless `hands` says that a law passes it on, which reads it `after` its step.
 * `given[id].inflow`, in m³/s, is what comes in uphill in this step instead of what the film was made with.
 */
export function filmSide(spec,options={}){
  only(options,['id','period','density','quantity','hands'],'film side options');
  const {id='film',period,density=1000,quantity=LIQUID,hands=[]}=options;
  if(typeof id!=='string'||typeof quantity!=='string'||!finite(period,1e-6,60)||!finite(density,1,25000)||!Array.isArray(hands)||!hands.every(v=>v==='edge'||v==='holes'))fail('invalid film side options');
  const working=createFilm(spec), {nx,ny,dx,dy}=working, n=nx*ny, room=working.room(), {slope,gravity=9.81,viscosity,slip=0,bed}=spec;
  const first={film:working.checkpoint(),edge:new Float64Array(ny),holes:new Float64Array(spec.holes?.length??0)};
  let latest=first;
  const at=state=>{if(state!==latest){working.restore(state.film);latest=state;}return working;}, views=new WeakMap();
  const upright=cosine(slope), plane={slope,gravity,viscosity,slip,upright,down:gravity*sine(slope),across:gravity*upright,bed:bed??null};
  return {
    id,observes:'sheet',period,exchanges:{[quantity]:n},resolution:{period,nx,ny,dx,dy},identity:digest(JSON.stringify([working.signature,density,period,hands])),
    initial:()=>first,
    view(state){
      let view=views.get(state);
      if(!view){view={nx,ny,dx,dy,cells:n,period,area:room,depth:state.film.thickness,wet:at(state).wet(),weight:density*plane.across,plane,edge:state.edge,holes:state.holes};views.set(state,view);}
      return view;
    },
    advance(state,bank,given){
      if(given!==undefined)only(given,['inflow'],'film given');
      const received=bank[quantity], exchange=[];
      for(let cell=0;cell<n;cell++)if(received[cell]!==0)exchange.push({cell,volume:received[cell]});
      const {edge,holes}=at(state).advance(period,{exchange,...given});
      latest={film:working.checkpoint(),edge,holes};
      return latest;
    },
    amount(state){let sum=0;for(let c=0;c<n;c++)sum+=room[c]*state.film.thickness[c];return {[quantity]:sum};},
    supplied:({film})=>({[quantity]:film.entered-(hands.includes('edge')?0:film.left)-(hands.includes('holes')?0:film.fallen)}),
    encode:({film,edge,holes})=>({film:structuredClone(film),edge:Array.from(edge),holes:Array.from(holes)}),
    decode(saved,checkpointMigration){
      only(saved,['film','edge','holes'],'film state');
      const list=(v,count)=>Array.isArray(v)&&v.length===count&&v.every(x=>finite(x,0,1e9));
      if(!list(saved.edge,ny)||!list(saved.holes,first.holes.length))fail('invalid film state');
      working.restore(saved.film,{checkpointMigration});
      latest={film:working.checkpoint(),edge:Float64Array.from(saved.edge),holes:Float64Array.from(saved.holes)};
      return latest;
    },
    /** m³: on the plane, through its edges, into its holes and exchanged so far. */
    measure:state=>at(state).ledger(),
  };
}

/**
 * A porous body as one side: m³ for each of its faces, those on top first, then those under it, then its rim. What no law
 * passes, it takes from outside: `given[id]` is the conditions that its faces are under besides, which the air dries or
 * from which it drips.
 */
export function mediumSide(spec,options={}){
  only(options,['id','period','quantity'],'medium side options');
  const {id='body',period,quantity=LIQUID}=options;
  if(typeof id!=='string'||typeof quantity!=='string'||!finite(period,1e-6,60))fail('invalid medium side options');
  const working=createPorousMedium(spec), names=['top','bottom','rim'], faces=Object.fromEntries(names.map(name=>[name,working.faces(name)])), first={body:working.checkpoint(),outside:0};
  const start={top:0,bottom:faces.top.length,rim:faces.top.length+faces.bottom.length}, channels=start.rim+faces.rim.length;
  let latest=first, proposed=null;
  const at=state=>{if(state!==latest){working.restore(state.body);latest=state;proposed=null;}return working;};
  // What a law says a side is under, and what the weather adds to it.
  const under=(said,given={})=>{
    const all={};
    for(const name of names){const own=said[name], more=given[name];if(own||more)all[name]={...more,...own,...(own?.pressure!==undefined||own?.given!==undefined?{open:own.open??false}:{})};}
    return all;
  };
  return {
    id,observes:'body',period,exchanges:{[quantity]:channels},resolution:{period,columns:working.columns,layers:working.layers},identity:digest(JSON.stringify([working.signature,period])),
    initial:()=>first,
    view:(state,given)=>({
      nx:working.nx,ny:working.ny,dx:working.dx,dy:working.dy,dz:working.dz,period,channels,start,faces,
      /** What would come in through each face over one of its steps, under that; and what the air would take. */
      asks(said){
        const proposal=at(state).propose(period,under(said,given));
        proposed={state,given,proposal};
        return proposal;
      },
    }),
    advance(state,bank,given){
      const received=bank[quantity], medium=at(state);
      let told=0;
      for(const v of received)told+=v;
      let proposal=proposed?.state===state&&proposed.given===given?proposed.proposal:null;
      // What it was given is what it asked for: then what it proposed is what it does. Otherwise it takes what it is given.
      if(proposal&&!names.every(name=>proposal.taken[name].every((v,i)=>v===received[start[name]+i])))proposal=null;
      if(!proposal){
        const said={};
        for(const name of names){const own=received.subarray(start[name],start[name]+faces[name].length);if(own.some(v=>v!==0))said[name]={given:own.map(v=>v===0&&given?.[name]?NaN:v)};}
        proposal=medium.propose(period,under(said,given));
      }
      const {came,air}=proposal.commit();
      latest={body:medium.checkpoint(),outside:state.outside+(came.top+came.bottom+came.rim-told-air)};proposed=null;
      return latest;
    },
    amount:state=>({[quantity]:at(state).ledger().held}),
    supplied:({outside})=>({[quantity]:outside}),
    encode:({body,outside})=>({body:structuredClone(body),outside}),
    decode(saved,checkpointMigration){
      only(saved,['body','outside'],'body state');
      if(!finite(saved.outside,-1e12,1e12))fail('invalid body state');
      working.restore(saved.body,{checkpointMigration});proposed=null;
      latest={body:working.checkpoint(),outside:saved.outside};
      return latest;
    },
    /** m³ held, received, dried; the saturation of each cell. */
    measure(state){const medium=at(state);return {...medium.ledger(),saturation:Array.from(medium.saturation())};},
  };
}

/**
 * A tank as one side: m³ for each face of its six walls, `FREE_SIDES` after each other, each in the order of `given` of a
 * free surface. What goes out of a side that is open to the room it gives outside.
 */
export function tankSide(spec,options={}){
  only(options,['id','period','quantity'],'tank side options');
  const {id='tank',period,quantity=LIQUID}=options;
  if(typeof id!=='string'||typeof quantity!=='string'||!finite(period,1e-6,60))fail('invalid tank side options');
  const working=createFreeSurface(spec), {nx,ny,nz,cell}=working, spans=FREE_SIDES.map((_,side)=>side<2?ny*nz:side<4?nx*nz:nx*ny), start={};
  let channels=0;
  FREE_SIDES.forEach((name,side)=>{start[name]=channels;channels+=nz===1&&side>3?0:spans[side];});
  // What a wall was promised and did not find, because what lay there had gone elsewhere, is still in the tank; it is no
  // longer the tank's, and goes as soon as there is some.
  const first={tank:working.checkpoint(),owed:new Float64Array(channels)};
  let latest=first;
  const at=state=>{if(state!==latest){working.restore(state.tank);latest=state;}return working;}, views=new WeakMap(), debt=({owed})=>{let all=0;for(const v of owed)all+=v;return all;};
  return {
    id,observes:'tank',period,exchanges:{[quantity]:channels},resolution:{period,nx,ny,nz,cell},identity:digest(JSON.stringify([working.signature,period])),
    initial:()=>first,
    view(state){
      let view=views.get(state);
      if(!view){
        const walls={};
        // Told when asked: what stands against a wall, and how hard.
        const wall=name=>{const told=at(state).wall(name), from=start[name];return {...told,holds:told.holds.map((v,q)=>Math.max(0,v-state.owed[from+q]))};};
        view={nx,ny,nz,cell,period,channels,start,wall:name=>walls[name]??=wall(name)};views.set(state,view);
      }
      return view;
    },
    advance(state,bank){
      const received=bank[quantity], given={};
      FREE_SIDES.forEach((name,side)=>{if(nz===1&&side>3)return;const from=start[name], own=received.slice(from,from+spans[side]).map((v,q)=>v-state.owed[from+q]);if(own.some(v=>v!==0))given[name]=own;});
      const {lacked}=at(state).advance(period,{given,partly:true}), owed=new Float64Array(channels);
      for(const [name,volumes] of Object.entries(lacked))owed.set(volumes,start[name]);
      latest={tank:working.checkpoint(),owed};
      return latest;
    },
    amount:state=>({[quantity]:at(state).ledger().volume-debt(state)}),
    supplied:({tank})=>({[quantity]:-tank.gone}),
    encode:({tank,owed})=>({tank:structuredClone(tank),owed:Array.from(owed)}),
    decode(saved,checkpointMigration){
      only(saved,['tank','owed'],'tank state');
      if(!Array.isArray(saved.owed)||saved.owed.length!==channels||!saved.owed.every(v=>finite(v,0,1e9)))fail('invalid tank state');
      working.restore(saved.tank,{checkpointMigration});
      latest={tank:working.checkpoint(),owed:Float64Array.from(saved.owed)};
      return latest;
    },
    /** m³ held, come in through walls, gone out of open sides, and promised to walls; J. */
    measure:state=>({...at(state).ledger(),...at(state).energy(),owed:debt(state)}),
  };
}

// What a law sees of a film, of a basin or of the floor of a tank, as liquid that lies on cells: whether it does, how high,
// how hard it presses, and how much there is.
const sheetOf=(view,from)=>{
  if(from==='tank'){
    const {pressure,wet,holds}=view.wall('-y');
    return {nx:view.nx,cells:view.nx*view.nz,dx:view.cell,deep:view.cell,first:view.start['-y'],stands:c=>c>=0&&wet[c]>.5?1:0,presses:c=>Math.max(0,pressure[c]),has:c=>holds[c]};
  }
  const {depth,area,wet}=view, film=from==='sheet', deep=film?view.dy:view.dz, weight=film?view.weight:view.density*view.gravity, each=view.dx*deep;
  return {nx:view.nx,cells:film?view.cells:view.nx*view.nz,dx:view.dx,deep,first:0,stands:c=>c>=0&&(film?wet[c]===1:depth[c]>1e-6)?depth[c]:0,presses:c=>weight*depth[c],has:c=>depth[c]*(film?area[c]:each),weight};
};

/**
 * Between liquid that lies on a grid (`from`: a film, 'sheet', a 'basin', or the floor of a 'tank') and a body cut out of
 * the same grid, or of one that has each of its cells in the same number of parts. Over each of its columns the liquid
 * stands on its `top`; beside it, against its `rim`, as high as it is deep. The body takes what it draws in under that, or
 * what there is; where nothing is wet, it lets out what it cannot hold.
 */
export function soaking(options={}){
  only(options,['from','top','rim','quantity'],'soaking options');
  const {from='sheet',top=true,rim=false,quantity=LIQUID}=options;
  if(!['sheet','basin','tank'].includes(from)||typeof top!=='boolean'||typeof rim!=='boolean'||typeof quantity!=='string'||!(top||rim)||(rim&&from==='tank'))fail('invalid soaking options');
  return {
    id:'soaking/1/'+[from,top,rim].join('/'),reads:[from,'body'],
    exchange(liquid,body,dt,intoLiquid,intoBody){
      const {nx,cells,dx,deep,first,stands,presses,has,weight}=sheetOf(liquid,from), {faces,start,dz,period}=body, said={};
      const fine=Math.round(body.nx/nx);
      if(!int(fine,1,64)||body.nx!==fine*nx||body.ny*nx!==fine*cells||Math.abs(body.dx*fine/dx-1)>1e-9||Math.abs(body.dy*fine/deep-1)>1e-9)fail('the body is cut out of another grid');
      const cellOf=fine===1?c=>c:c=>c<0?-1:Math.floor(c%body.nx/fine)+nx*Math.floor(Math.floor(c/body.nx)/fine);
      if(top)said.top={pressure:faces.top.map(({column})=>{const c=cellOf(column);return stands(c)>0?presses(c):NaN;}),open:true};
      if(rim){
        const share=new Float64Array(faces.rim.length), pressure=new Float64Array(faces.rim.length).fill(NaN);
        faces.rim.forEach(({over,layer},i)=>{
          const high=stands(cellOf(over))-layer*dz;
          // Of a layer that is wet in part, the part that is.
          if(high>0){share[i]=Math.min(1,high/dz);pressure[i]=weight*(high-Math.min(high,dz)/2);}
        });
        said.rim={pressure,share,open:true};
      }
      const {taken}=body.asks(said), wanted=new Map(), rows=[];
      for(const [name,of] of [['top',({column})=>column],['rim',({over})=>over]])if(said[name])taken[name].forEach((v,i)=>{
        const c=cellOf(of(faces[name][i]));
        if(v===0||c<0)return;
        rows.push([start[name]+i,c,v]);
        if(v>0)wanted.set(c,(wanted.get(c)??0)+v);
      });
      const part=dt/period, into=intoLiquid[quantity]??intoLiquid, to=intoBody[quantity]??intoBody;
      for(const [face,c,v] of rows){
        // No more than there is over the cell; of what several faces want of it, each its share.
        const least=v>0?Math.min(1,has(c)/wanted.get(c)):1, gone=v*least*part;
        to[face]+=gone;into[first+c]-=gone;
      }
    },
  };
}

/** Which cells of a basin along one of its sides face which rows of a film's downhill edge, and over how many metres. */
export function alongEdge(film,basin,side='-x'){
  only(film,['ny','width'],'film edge');only(basin,['nx','nz','dx','dz'],'basin');
  const {nx,nz,dx,dz}=basin, dy=film.width/film.ny, along=side==='-x'||side==='+x', count=along?nz:nx, step=along?dz:dx, cellOf=k=>side==='-x'?k*nx:side==='+x'?k*nx+nx-1:side==='-z'?k:(nz-1)*nx+k;
  if(!['-x','+x','-z','+z'].includes(side))fail('side: -x, +x, -z or +z');
  const pairs=[];
  for(let row=0;row<film.ny;row++)for(let k=0;k<count;k++){
    const width=Math.min((row+1)*dy,(k+1)*step)-Math.max(row*dy,k*step);
    if(width>1e-9*dy)pairs.push({row,cell:cellOf(k),width});
  }
  return pairs;
}
/** Which faces of a wall of a tank, `high` above its floor, face which rows of a film's downhill edge. */
export function alongWall(film,tank,{side='-x',high}={}){
  only(film,['ny','width'],'film edge');only(tank,['nx','ny','nz','cell'],'tank');
  const {nx,ny,nz,cell}=tank, across=side==='-x'||side==='+x', j=Math.floor(high/cell);
  if(!['-x','+x','-z','+z'].includes(side)||!int(j,0,ny-1))fail('a wall, -x, +x, -z or +z, and how high on it');
  return alongEdge(film,{nx,nz,dx:cell,dz:cell},side).map(({row,cell:c,width})=>({row,cell:across?j+ny*Math.floor(c/nx):c%nx+nx*j,width}));
}
/**
 * Between the downhill edge of a film (first) and a basin at its foot, or a tank beside it. For a basin `height` is that of
 * the edge, from where it tells its bed; `pairs` say which row of the film faces which cell. For a tank they say which
 * face of the wall `side`. Below the edge the film runs off freely. Above it what stands there stands over the foot of the
 * plane: it holds the film back, and climbs once it is higher. What passes in a tick is what would if the two were left
 * alone for it: no depth makes that too stiff.
 */
export function shore(options={}){
  only(options,['height','side','pairs','quantity'],'shore options');
  const {height=0,side,pairs,quantity=LIQUID}=options;
  if((side!==undefined&&(!FREE_SIDES.includes(side)||options.height!==undefined))||(side===undefined&&options.height===undefined))fail('the height of the edge over a basin, or the wall of a tank');
  if(!finite(height,-1e4,1e4)||!Array.isArray(pairs)||!pairs.length||!pairs.every(pair=>plain(pair)&&int(pair.row,0,1e6)&&int(pair.cell,0,1e6)&&finite(pair.width,0,1e4)))fail('invalid shore options');
  return {
    id:'shore/1/'+digest(JSON.stringify(side===undefined?[height,pairs]:[side,pairs])),reads:['sheet',side===undefined?'basin':'tank'],
    exchange(film,beside,dt,intoFilm,intoBasin){
      const {down,across,viscosity,slip,upright}=film.plane, far=film.dx/2, into=intoFilm[quantity]??intoFilm, all=intoBasin[quantity]??intoBasin;
      // A tank stands over the edge as high as it presses on its wall there; and has there what is against it.
      const wall=side===undefined?null:beside.wall(side), tall=wall?.pressure.map((v,c)=>wall.wet[c]>.5?Math.max(0,v)/film.weight:0);
      const basin=wall?{depth:tall,bed:new Float64Array(tall.length),area:beside.cell*beside.cell,period:beside.period}:beside, to=wall?all.subarray(beside.start[side],beside.start[side]+tall.length):all;
      const has=wall?c=>wall.holds[c]:c=>basin.depth[c]*basin.area;
      const mobile=h=>h*h*(h/3+slip)/viscosity, integral=h=>h*h*h*(h/12+slip/3)/viscosity;
      const gone=new Float64Array(pairs.length), eases=new Float64Array(pairs.length), fromFilm=new Float64Array(film.cells), fromBasin=new Float64Array(basin.depth.length), byFilm=new Float64Array(film.cells), byBasin=new Float64Array(basin.depth.length);
      pairs.forEach(({row,cell,width},i)=>{
        const c=(row+1)*film.nx-1, h=film.depth[c], stands=basin.depth[cell]>1e-6?Math.max(0,(basin.bed[cell]+basin.depth[cell]-height)/upright):0;
        // What pushes: the plane, and the difference of level over half a cell.
        const push=across*(h-stands)/far, drive=down+push, up=drive>0?h:stands;
        const mean=Math.abs(h-stands)>1e-9*(h+stands)?(integral(h)-integral(stands))/(h-stands):mobile(h), free=down>0?Math.max(0,1-Math.abs(push)/down):0;
        eases[i]=width*(mean+free*(mobile(up)-mean));gone[i]=eases[i]*drive;
        byFilm[c]+=eases[i]*across/(far*film.area[c]);if(stands>0)byBasin[cell]+=eases[i]*across/(far*basin.area*upright);
      });
      // As it passes, one level goes down and the other up.
      pairs.forEach(({row,cell},i)=>{
        const c=(row+1)*film.nx-1, pace=byFilm[c]+byBasin[cell];
        gone[i]*=pace*dt>1e-8?(1-exponential(-pace*dt))/pace:dt;
        if(gone[i]>0)fromFilm[c]+=gone[i];else fromBasin[cell]-=gone[i];
      });
      // No more than there is, of what goes to several.
      pairs.forEach(({row,cell},i)=>{
        const c=(row+1)*film.nx-1, v=gone[i]>0?gone[i]*Math.min(1,film.depth[c]*film.area[c]*dt/(film.period*fromFilm[c])):gone[i]<0?gone[i]*Math.min(1,has(cell)*dt/(basin.period*fromBasin[cell])):0;
        into[c]-=v;to[cell]+=v;
      });
    },
  };
}
