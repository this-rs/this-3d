// Port of the European frontage pass from this-rs/this-game 8e9578ef,
// crates/decor/src/{ville,bruit,facade}.rs. Metres along a buildable
// street edge. Keep parcel decisions independent of the renderer and LOD.
const names=['V I N S','B R A S S E R I E','GALERIE','HÔTEL  DU  PORT','DELPHINE','CAFÉ DES ARTS','ATELIER  N° 7','PHARMACIE',
  'C A V E','BISTROT  DU  PARC','ANTIQUITÉS','HÔTEL  BELLEVUE','MAISON ROZE','CAFÉ DU PASSAGE','LIBRAIRIE','PHARMACIE'];
const frames=[0x302320,0x651e19,0x10232a,0x283335,0x303133,0x112f2c,0x3c3128,0x233d34];
const f32=Math.fround;

// bruit::Alea. A street has its own stream. Retain the draws for furniture
// and floor count even when the host only needs the ground-floor openings.
function random(seed,index){
  const step=0x9e3779b97f4a7c15n;
  const wrap=x=>BigInt.asUintN(64,x);
  let state=wrap(BigInt(seed*6151+index*92821+17)*step)^0xd1b54a32d192ed03n;
  return ()=>{
    state=wrap(state+step);
    let z=wrap((state^(state>>30n))*0xbf58476d1ce4e5b9n);
    z=wrap((z^(z>>27n))*0x94d049bb133111ebn);
    return Number((z^(z>>31n))>>40n)/16777216;
  };
}

// facade::Immeuble::batir. The stone piers take 427 mm at either end.
// A passage (type 8) gives the upper floors a separate street entrance.
function groundFloor(width,first,seed){
  let salt=Math.imul(seed,0x9e3779b9)|1;
  const draw=()=>f32(((salt=Math.imul(salt,48271)+11)>>>4)/268435456);
  for(let i=0;i<8;i++)draw(); // Warm-up, height, stone, joinery, glazing, balcony.
  const room=width-.854;
  const parts=room>9?[[first,.42],[8,.18],[(first+3)%8,.4]]:
    room>6.5?[[first,.68],[8,.32]]:[[first,1]];
  if(draw()<.5)parts.reverse();
  let start=-room/2;
  return parts.map(([type,fraction])=>{
    const span=room*fraction,x=start+span/2;
    start+=span;
    if(type===8)return {type,x,span};
    const wine=type===0,cafe=[1,3,5].includes(type);
    const open=wine||cafe||draw()<.7;
    const name=names[type+(draw()<.5?8:0)];
    const count=wine?2:Math.max(2,Math.round(span/2.12));
    const pitch=(span-.42)/count;
    const bays=Array.from({length:count},(_,i)=>({
      x:x+pitch*(i+.5-count/2),door:!wine&&i===Math.floor(count/2)
    }));
    return {type,x,span,name,frame:frames[type],awning:[1,4,5].includes(type),open,cafe,wine,bays,pitch};
  });
}

// ville::europe divides a free run into party-wall buildings. Where the
// host already owns the lots, fit the shops to those widths instead.
// A parcel index is local to this run, before any terrain rejection.
export function streetFrontage({length,widths,seed=0,index=0,floors=[4,7]}){
  if(![seed,index].every(n=>Number.isInteger(n)&&n>=0&&n<=0xffffffff))
    throw new RangeError('Expected unsigned street seed and index');
  if(widths!==undefined){
    if(!Array.isArray(widths)||!widths.every(w=>Number.isFinite(w)&&w>=5&&w<=24))
      throw new RangeError('Expected 5–24 m plots');
    length=widths.reduce((sum,w)=>sum+w,0);
  }
  if(!(Number.isFinite(length)&&length>=0&&length<=600)||
    !Array.isArray(floors)||floors.length!==2||!floors.every(Number.isInteger)||
    floors[0]<1||floors[0]>floors[1]||floors[1]>14)
    throw new RangeError('Invalid frontage length or floor range');
  const draw=random(seed,index),first=Math.floor(draw()*8),row=[];
  const between=(a,b)=>f32(a+f32((b-a)*draw()));
  let start=0;
  while(widths?row.length<widths.length:length-start>6){
    const left=length-start;
    let width=Math.min(between(10.5,14.5),left);
    if(left-width<7)width=left;
    if(width>17)width/=2;
    if(widths)width=widths[row.length];
    const storeys=Math.min(6,Math.max(2,Math.floor(between(floors[0],floors[1]+1))));
    const variant=Math.floor(f32(draw()*1e6));
    const openings=groundFloor(width,(first+5*row.length)%8,variant);
    const table=draw()<.28?start+width*between(.2,.8):null;
    row.push({start,width,storeys,variant,openings,table});
    start+=width;
  }
  return row;
}
