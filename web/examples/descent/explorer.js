import {planetClimate,growthSeason,treeScale,birdScale} from '../../src/planet-climate.js';
import {checkCoordinates} from './planet-cell.js';
export {panLanding} from '../../presentation/planet-navigation.js';
export {planetCell} from './planet-cell.js';

// Convert the public geographic convention to the same up-vector as
// the terrain frame. Sampling this model needs neither a renderer nor a map.
function direction(lat,lon,altitude,wet,exposure,stress){
  checkCoordinates(lat,lon);
  if(![altitude,wet,exposure,stress].every(Number.isFinite)||
    wet<0||wet>1||Math.abs(exposure)>1||stress<0||stress>1)
    throw new RangeError('Invalid climate sample');
  const a=lat*Math.PI/180,b=lon*Math.PI/180,c=Math.cos(a);
  return [Math.sin(b)*c,Math.cos(b)*c,-Math.sin(a)];
}

export function planetClimateAt({lat,lon,altitude=0,wet=.5,exposure=0,stress=0}){
  return planetClimate(...direction(lat,lon,altitude,wet,exposure,stress),altitude,wet,exposure,stress);
}

export function planetGrowthAt({lat,lon,altitude=0,wet=.5,exposure=0,stress=0,
  shelter=.5,generation=0,seed=0,food=.5}){
  const [X,Y,Z]=direction(lat,lon,altitude,wet,exposure,stress);
  if(![food,shelter].every(n=>Number.isFinite(n)&&n>=0&&n<=1)||
     !Number.isInteger(generation)||generation<0||generation>0xffffffff||
     !Number.isInteger(seed)||seed< -0x80000000||seed>0xffffffff)
    throw new RangeError('Invalid growth sample');
  const normal=planetClimate(X,Y,Z,altitude,wet);
  const season=growthSeason(X,Y,Z,normal,wet,exposure,stress,shelter,generation);
  const {minimum,maximum,water,productivity}=season;
  return {minimum,maximum,water,productivity,
    treeScale:treeScale(season,seed),birdScale:birdScale(season,seed,food)};
}

function destination({lat=0,lon=0,view='orbit',progress=.25}){
  checkCoordinates(lat,lon);
  if(!['orbit','flight','ground'].includes(view))throw new RangeError('Expected orbit, flight or ground');
  if(!Number.isFinite(progress)||progress<1e-8||progress>1-1e-8)throw new RangeError('Invalid flight progress');
  // Match the player's route precision, including near-zero coordinates
  // that Number.toString() would otherwise express in exponential notation.
  const route={orbit:'monde',flight:'vol',ground:'sol'}[view];
  const hash='#'+route+'='+lat.toFixed(7)+','+lon.toFixed(7)+(view==='flight'?','+progress.toFixed(8):'');
  return {lat,lon,view,progress,hash};
}

/**
 * Embed the Nadir player, its camera controls and both rendering paths.
 * Serve the examples tree directly or supply the standalone HTML URL.
 *
 * const world = createExplorer(container, {lat: 46.5, lon: 7.9});
 * world.navigate({view: 'ground'});
 * world.destroy();
 */
export function createExplorer(container,options={}){
  const doc=container?.ownerDocument;
  if(!doc||typeof container.appendChild!=='function')throw new TypeError('Expected a DOM container');
  const {title='Nadir · Exploration de la planète en 3D',url}=options;
  if(typeof title!=='string'||!title.trim())throw new TypeError('Expected an accessible frame title');
  if(url!==undefined&&(url===null||!String(url).trim()))throw new TypeError('Expected a player URL');
  const source=url===undefined?new URL('./index.html',import.meta.url):new URL(url,doc.baseURI);
  if(!['http:','https:','file:','blob:'].includes(source.protocol))throw new TypeError('Expected a player URL');
  let site=destination(options),loaded=false,destroyed=false;
  const frame=doc.createElement('iframe');
  frame.title=title;
  frame.style.cssText='display:block;width:100%;height:100%;aspect-ratio:16/9;border:0';
  source.hash=site.hash;
  function move(){
    // Only the fragment changes, so both renderers keep their running
    // instance. Location.replace also works on a cross-origin child.
    source.hash=site.hash;
    frame.contentWindow.location.replace(source.href);
  }
  function ready(){
    loaded=true;
    if(source.hash!==site.hash)move();
  }
  frame.addEventListener('load',ready,{once:true});
  frame.src=source.href;
  container.appendChild(frame);
  return {
    frame,
    navigate(next){
      if(destroyed)throw new Error('Explorer destroyed');
      site=destination({...site,...next});
      if(loaded)move();
    },
    destroy(){
      if(destroyed)return;
      destroyed=true;
      frame.removeEventListener('load',ready);
      frame.remove();
    },
  };
}
