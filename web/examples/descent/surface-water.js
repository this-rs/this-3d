import {advanceSurface} from '../../src/hydrometeors.js';

// The airborne hail rate includes the attached liquid. On impact the
// film joins surface water. Shed droplets are already in the rain rate.
export function surfaceForcing(fall){
  const {hailBody:body,hail=0,rain=0}=fall;
  if(!(hail>0&&body?.water>0&&body.ice>=0))return fall;
  const film=hail*(body.water/(body.ice+body.water));
  return {...fall,rain:rain+film,hail:hail-film};
}

// Local end members for the same incoming column. The material shader
// interpolates their stocks by substrate and grade. Never integrate the
// airborne camera's flux into the receiving surface.
const substrates=[
  {permeability:.82,slope:.07}, // open soil
  {permeability:.03,slope:.02}, // depressions on bare stone
  {permeability:.09,slope:.71}, // exposed slope
];
const step=5;
const dry=()=>substrates.map(()=>({liquid:0,ice:0,snow:0}));
function integrate(stocks,fall,dt,sunY){
  // Shortwave absorbed by fresh snow (albedo .82) or glaze (.55).
  // Clouds attenuate the beam and suppress clear-sky longwave loss.
  const cover=fall.cloudCover??0,forcing=surfaceForcing(fall);
  return stocks.map((stock,i)=>{
    const absorptance=stock.snow>0||fall.snow>0?.18:.45;
    const netRadiation=sunY===undefined?0:
      860*Math.max(0,sunY)*(1-.84*cover)*absorptance-(52-46*cover);
    return advanceSurface(stock,{...forcing,...substrates[i],netRadiation},dt);
  });
}

// Keep the state at a fixed atmospheric tick. Fractional steps are
// predictions only, so 30 and 120 fps give identical films. A long seek
// starts with a short local history, never an entire flight deposited at
// the instantaneous rate. The warm start must not bury old footprints.
export function surfaceWater(column){
  let anchor,stocks,forcing,previous,result;
  return {update(time,sunY){
    if(previous===time)return result;
    const target=Math.floor(time/step)*step;
    const reset=previous===undefined||time<previous||time-previous>120;
    if(reset){
      stocks=dry();
      for(let i=4;i>0;i--)stocks=integrate(stocks,column(target-(i-.5)*60),60,sunY);
      anchor=target;
      forcing=column(anchor);
    }
    while(anchor<target){
      stocks=integrate(stocks,forcing,step,sunY);
      anchor+=step;
      forcing=column(anchor);
    }
    const [soil,rock,slope]=integrate(stocks,forcing,time-anchor,sunY);
    previous=time;
    return result={soil,rock,slope,temperature:forcing.temperature};
  }};
}

// Retained water equivalent (kg/m²) to metres of fresh pack. Dense wet
// flakes near the melting point occupy less volume than cold powder.
export function snowDepth(mass,temperature){
  return Math.max(0,mass)/(68+56*Math.max(0,Math.min(1,(temperature+12)/12)));
}

// Never compare two warm starts. Revisit the site's own column when a
// long interval was spent away, with bounded work even after a long trip.
// Integrating a fresh patch discounts melt before the deposit fills a pit.
export function retainedSnow(column,from,to,sunY){
  if(!(to>from))return 0;
  const n=Math.min(96,Math.ceil((to-from)/60)),dt=(to-from)/n;
  let stocks=dry(),depth=0;
  for(let i=0;i<n;i++){
    const forcing=column(from+(i+.5)*dt),before=stocks[0].snow;
    stocks=integrate(stocks,forcing,dt,sunY);
    const mass=stocks[0].snow-before;
    if(mass>0)depth+=snowDepth(mass,forcing.temperature);
  }
  return depth;
}

// A single material contract from the orbital surface to a playable tile.
export function setSurfaceStocks({rainFilm,frostFilm,freshSnow},surfaceState,landing){
  const film=rainFilm.value,glaze=frostFilm.value,pack=freshSnow.value;
  if(surfaceState){
    const {soil,rock,slope}=surfaceState;
    film.set(soil.liquid,rock.liquid,slope.liquid);
    glaze.set(soil.ice,rock.ice,slope.ice);
    pack.set(soil.snow,landing);
  }else{
    film.setScalar(0);
    glaze.setScalar(0);
    pack.setScalar(0);
  }
}
