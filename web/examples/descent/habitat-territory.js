import {climate,grade,createPlacement,chartHeight} from './placement.js';
import {niche} from './ecology.js';
import {trailDistance} from './site.js';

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
  if(ledge)return {species:'hawk',home:ledge,summit,food:1-forest.cover};
}

// The amount of forage limits party size. Followers trail their leader
// along the same route with staggered wing strokes and a small height
// separation. Their angular speed stays locked, even after a long flight.
export function birdTracks(origin,search){
  const tracks=[],map=createPlacement(origin);
  search.visit(66,246,66943,(point,rand,seed)=>{
    const draw=rand();
    if(draw>.7)return;
    const local=climate(point);
    if(local.y>2900||local.y< -35||local.temperature< -8)return;
    const span=22+rand()*19,depth=span*(.61+.28*rand());
    const range=territory(point,local,span,depth);
    if(!range)return;
    const {species,home,summit,food}=range;
    const hawk=species==='hawk',tern=species==='tern';
    if(draw>(tern?.7:hawk?.10+.29*food:.18+.36*food))return;
    const centre=map.project(point.u,point.v,point.sign);
    const nest=map.project(home.u,home.v,home.sign);
    const roost={seed,species,centre:nest,slope:home.slope,
      direction:nest.turn+point.sign*home.down};
    const altitude=summit+(hawk?10:tern?4.7:8)+rand()*4+(summit>1?10*local.trees:0);
    const phase=rand()*tau,scale=(hawk?1.08:tern?.95:.56)*(.91+.17*rand());
    const rate=(rand()<.5?-1:1)*(9+4*rand())/span;
    const size=hawk?1:2+Math.floor(food*(tern?5:3));
    for(let rank=0;rank<size;rank++){
      const lag=rank*(tern?3.9:2.9)/span;
      tracks.push({seed,centre,span,depth,altitude:altitude+.39*rank,hawk,species,roost,
        food,rank,size,phase:phase-Math.sign(rate)*lag,scale:rank?scale*(.89+.18*rand()):scale,
        rate,driftPhase:2.42*phase,strokePhase:rank?rand()*tau:phase,shoreAngle:range.shoreAngle??0,
        sign:point.sign});
    }
  });
  return tracks;
}
