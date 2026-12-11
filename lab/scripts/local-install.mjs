import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {accessSync,constants,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

// Use npm's real packlist and tar integrity. The file: dependency is copied
// with install-links=true, so its version can stay stable while bytes change.
function packIntegrity(cwd,path){
  const [record]=JSON.parse(execFileSync('npm',['pack','--dry-run','--json','--ignore-scripts','--offline',path],
    {cwd,encoding:'utf8'}));
  if(record?.name!=='@this-rs/3d'||!record.integrity)throw new Error('Invalid local web package');
  return record.integrity;
}

export function syncLocalInstall(cwd=fileURLToPath(new URL('../',import.meta.url))){
  const installed='node_modules/@this-rs/3d';
  const stamp=join(cwd,'node_modules','.this-3d-lab-install');
  const expected=packIntegrity(cwd,'../web');
  const hash=createHash('sha256').update(expected);
  for(const name of ['package.json','package-lock.json','.npmrc'])
    hash.update('\0'+name+'\0').update(readFileSync(join(cwd,name)));
  const fingerprint=hash.digest('hex');
  let ready=false;
  try{
    accessSync(join(cwd,'node_modules','.bin','vite'),constants.X_OK);
    ready=existsSync(join(cwd,installed,'package.json'))&&readFileSync(stamp,'utf8').trim()===fingerprint;
  }catch(error){if(!['ENOENT','EACCES'].includes(error.code))throw error;}
  if(ready)return false;

  execFileSync('npm',['ci','--prefer-offline','--no-audit','--no-fund'],{cwd,stdio:'inherit'});
  if(packIntegrity(cwd,'./'+installed)!==expected)
    throw new Error('Installed web package differs from the current local source after npm ci');
  writeFileSync(stamp,fingerprint+'\n');
  return true;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)syncLocalInstall();
