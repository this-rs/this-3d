import {installPlanet} from './software-surface.js';
import {softwareRenderer} from './software-renderer.js';
const render=softwareRenderer();
self.onmessage=({data:{view,id,buffer,planet}})=>{
  if(planet){installPlanet(planet);return;}
  const pixels=render(view,id,buffer);
  self.postMessage({id,pixels},[pixels]);
};
