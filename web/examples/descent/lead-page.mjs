import {readFileSync} from 'node:fs';
import {bakeFace} from './prepare/lead-thickness.mjs';

// Cargo hosts may supply Three only to their browser bundler. Keep the
// unmodified export for the runtime fallback in that configuration.
export function bakeLeadThickness(lead,three){
  if(!(lead instanceof Uint8Array)||lead.byteLength<28||lead.byteLength>32*1024*1024)return lead;
  return three?bakeFace(lead,three):lead;
}

// Build input only. Never resolve a person from a query string or a URL.
export function embedLead(html,lead,three){
  if(lead===undefined)return html;
  if(!(lead instanceof Uint8Array)||lead.byteLength>32*1024*1024||
     Buffer.from(lead.subarray(0,4)).toString()!=='glTF')throw Error('Expected a local People GLB');
  if(!html.includes('<main>'))throw Error('Missing player container');
  const notes=['NOTICE.md','LICENSE-Apache-2.0.txt'].map(name=>
    readFileSync(new URL('../../../crates/people/data/'+name,import.meta.url),'utf8')).join('\n');
  const data='<script type="application/octet-stream" id="people-lead">'+Buffer.from(bakeLeadThickness(lead,three)).toString('base64')+'</script>';
  const voice='<audio id="people-voice" preload="none" src="data:audio/mpeg;base64,'+
    readFileSync(new URL('./materials/bonjour.mp3',import.meta.url),'base64')+'"></audio>';
  return html.replace('<main>',()=>'<main>'+data+voice+'<!-- '+notes.replaceAll('--','- -')+' -->');
}
