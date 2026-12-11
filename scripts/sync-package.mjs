import {readFileSync,writeFileSync} from 'node:fs';
const path=new URL('../package.json',import.meta.url);
const w=JSON.parse(readFileSync(new URL('../web/package.json',import.meta.url),'utf8'));
const manifest=Object.fromEntries(['name','version','private','description','type','engines','dependencies','peerDependencies','peerDependenciesMeta'].map(k=>[k,w[k]]));
manifest.repository={type:'git',url:'git+https://github.com/this-rs/this-3d.git'};
manifest.files=w.files.map(f=>'web/'+f);
manifest.exports=Object.fromEntries(Object.entries(w.exports).map(([k,formats])=>[k,Object.fromEntries(Object.entries(formats).map(([kind,p])=>[kind,'./web/'+p.slice(2)]))]));
const next=JSON.stringify(manifest,null,2)+'\n';
if(process.argv.includes('--check')){
  if(readFileSync(path,'utf8')!==next)throw new Error('Root package is stale: run node scripts/sync-package.mjs');
}else writeFileSync(path,next);
