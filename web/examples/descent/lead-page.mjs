import {readFileSync} from 'node:fs';

// Build input only. Never resolve a person from a query string or a URL.
export function embedLead(html,lead){
  if(lead===undefined)return html;
  if(!(lead instanceof Uint8Array)||lead.byteLength>32*1024*1024||
     Buffer.from(lead.subarray(0,4)).toString()!=='glTF')throw Error('Expected a local People GLB');
  if(!html.includes('<main>'))throw Error('Missing player container');
  const notes=['NOTICE.md','LICENSE-Apache-2.0.txt'].map(name=>
    readFileSync(new URL('../../../crates/people/data/'+name,import.meta.url),'utf8')).join('\n');
  const data='<script type="application/octet-stream" id="people-lead">'+Buffer.from(lead).toString('base64')+'</script>';
  return html.replace('<main>',()=>'<main>'+data+'<!-- '+notes.replaceAll('--','- -')+' -->');
}
