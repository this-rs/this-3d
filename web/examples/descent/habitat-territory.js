import {climate,grade,createPlacement,chartHeight} from './placement.js';
import {niche} from './ecology.js';
import {growthSeason,birdScale} from '../../src/planet-climate.js';
import {trailDistance,radius} from './site.js';

const tau=2*Math.PI;

// A feeding circuit needs both forage and a place to raise young. Sample
// the rim once for water depth, relief, flight clearance and potential
// homes. All decisions stay in the seed's chart, before camera projection.
function territory(point,local,span,depth){
  const {u,v,k,sign}=point;
  let summit=local.y,floor=local.y,shoals=0,seaU=0,seaV=0,bank,ledge,grove;
  const samples=[];
  for(let i=0;i<20;i++){
    const angle=i*tau/20;
    const a=u+span*Math.cos(angle)/k,b=v+depth*Math.sin(angle)/k;
    const y=chartHeight(a,b,sign);
    summit=Math.max(summit,y);
    floor=Math.min(floor,y);
    if(y<-.15&&y> -12){
      shoals++;
      seaU+=Math.cos(angle);
      seaV+=Math.sin(angle);
    }
    if(y>.38&&!(sign>0&&Math.abs(b)<34&&trailDistance(a,b)<1.2))
      samples.push({u:a,v:b,y,angle,k,sign});
  }
  if(!samples.length)return;
  // Terns fish in shallows and scrape above the wash. Fruit-eating
  // tanagers need warm, productive woodland and a damp, sheltered fork.
  // Raptors need open hunting ground below a commanding ledge.
  const forest=niche(point,local,grade(point,local.y,3));
  const fishing=shoals>=3&&local.temperature>0;
  const fruit=local.tropical*forest.cover*forest.leaf;
  const woodland=local.y>1&&fruit>.16&&forest.damp>.45;
  const hunting=local.y>2&&summit-floor>5&&forest.cover<.75&&local.grass>.08;
  if(!(fishing||woodland||hunting))return;
  for(const sample of samples){
    const {y}=sample;
    const low=fishing&&y<3.2;
    const high=hunting&&y>floor+.72*(summit-floor)&&y>5;
    if(!(low||high||woodland))continue;
    const {slope,down}=grade(sample,y,.65);
    if(slope>.45)continue;
    const candidate={...sample,slope,down};
    if(low&&slope<.26){
      const score=-Math.abs(y-.95)-4*slope;
      if(!bank||score>bank.score)bank={...candidate,score};
    }
    if(high){
      const score=y-4*slope;
      if(!ledge||score>ledge.score)ledge={...candidate,score};
    }
    if(woodland&&y>1.3&&(!grove||slope<grove.slope))grove=candidate;
  }
  if(bank){
    // Circular mean of fishable water. If shallows surround an island
    // use the leg furthest from the scrape.
    const shoreAngle=Math.hypot(seaU,seaV)<.5?bank.angle:Math.atan2(-seaV,-seaU);
    return {species:'tern',home:bank,summit,food:shoals/20,shoreAngle};
  }
  if(grove)return {species:'tanager',home:grove,summit,food:fruit};
  // Open ground exposes prey. Only productive ground feeds it.
  const prey=local.grass*(1-.82*local.aridity)*(.65+.35*forest.damp);
  if(ledge)return {species:'hawk',home:ledge,summit,food:(1-forest.cover)*prey};
}

// The amount of forage limits party size. Followers trail their leader
// along the same route with staggered wing strokes and a small height
// separation. Their angular speed stays locked, even after a long flight.
export function birdTracks(origin,search){
  const tracks=[],map=createPlacement(origin),hawks=[],fringe=[];
  // A ledge can be up to 41 m from either circuit centre. Include both
  // displacements so even the outermost resident sees all its rivals.
  const reach=246,spacing=200,margin=spacing+84;
  function candidate(point,rand,seed,draw,outside){
    const local=climate(point);
    if(local.y>2900||local.y< -35||local.temperature< -8)return;
    const available=local.grass*(1-.82*local.aridity);
    if(outside&&(local.y<=2||draw>.38*available))return;
    const span=22+rand()*19,depth=span*(.61+.28*rand());
    const range=territory(point,local,span,depth);
    if(!range)return;
    const {species,home,summit,food}=range;
    const hawk=species==='hawk',tern=species==='tern';
    if(draw>(tern?.7:hawk?.38*food:.18+.36*food))return;
    if(outside&&!hawk)return;
    const centre=map.project(point.u,point.v,point.sign);
    const nest=map.project(home.u,home.v,home.sign);
    if(hawk)hawks.push({seed,nest,centre,point,priority:draw/food});
    if(outside)return;
    // The local gradient belongs to the nesting site. A colony can
    // forage over open water but develop on a sheltered, dry bank.
    const bank=climate(nest),site=niche(nest,bank,home);
    const {X,Y,Z,generation}=nest;
    const shelter=Math.min(1,site.shelter+.28*site.cover);
    const season=growthSeason(X,Y,Z,bank,bank.wet,site.exposure,site.stress,shelter,generation);
    function sizeFactor(rank){
      const individual=seed^Math.imul(rank,1431374977);
      return birdScale(season,individual,food);
    }
    const roost={seed,species,centre:nest,slope:home.slope,guardScale:sizeFactor(-1),
      direction:nest.turn+point.sign*home.down};
    const altitude=summit+(hawk?10:tern?4.7:8)+rand()*4+(summit>1?10*local.trees:0);
    const phase=rand()*tau,scale=(hawk?1.08:tern?.95:.56)*(.96+.08*rand());
    const rate=(rand()<.5?-1:1)*(9+4*rand())/span;
    const size=hawk?1:2+Math.floor(food*(tern?5:3));
    for(let rank=0;rank<size;rank++){
      const lag=rank*(tern?3.9:2.9)/span;
      tracks.push({seed,centre,span,depth,altitude:altitude+.39*rank,hawk,species,roost,
        food,rank,size,phase:phase-Math.sign(rate)*lag,scale:scale*sizeFactor(rank)*(rank?.95+.1*rand():1),
        rate,driftPhase:2.42*phase,strokePhase:rank?rand()*tau:phase,shoreAngle:range.shoreAngle??0,
        sign:point.sign});
    }
  }
  search.visit(66,reach+margin,66943,(point,rand,seed)=>{
    const draw=rand();
    if(point.x**2+point.z**2<=reach**2){
      if(draw<=.7)candidate(point,rand,seed,draw,false);
    }else if(draw<=.38)fringe.push({point,rand,seed,draw});
  });
  // Food is at most one, so draw is a lower bound on a rival's priority.
  // Avoid terrain sampling outside the window unless it could win.
  const residents=hawks.slice();
  for(const {point,rand,seed,draw} of fringe){
    if(residents.some(a=>draw<=a.priority&&
      (point.x-a.point.x)**2+(point.z-a.point.z)**2<=margin**2))
      candidate(point,rand,seed,draw,true);
  }
  // Local priority, never greedy traversal order. A defeated neighbour
  // still participates so the dependency cannot propagate past the margin.
  // Chord distances use the same world coordinates on both planting discs.
  const close=(a,b)=>(a.X-b.X)**2+(a.Y-b.Y)**2+(a.Z-b.Z)**2<=(spacing/radius)**2;
  const winners=new Set();
  for(const a of residents){
    if(!hawks.some(b=>(b.priority<a.priority||b.priority===a.priority&&b.seed<a.seed)&&
      (close(a.nest,b.nest)||close(a.centre,b.centre))))winners.add(a.seed);
  }
  return tracks.filter(t=>!t.hawk||winners.has(t.seed));
}
