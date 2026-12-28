import {checkCoordinates} from './planet-cell.js';
export {panLanding} from '../../presentation/planet-navigation.js';
export {planetCell} from './planet-cell.js';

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
