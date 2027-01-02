import {createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';

const compress=promisify(gzip);
function acceptsGzip(header=''){
  let wildcard=false;
  for(const entry of header.toLowerCase().split(',')){
    const match=/^\s*(gzip|\*)\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/.exec(entry);
    if(!match)continue;
    const allowed=Number(match[2]??1)>0;
    if(match[1]==='gzip')return allowed;
    wildcard=allowed;
  }
  return wildcard;
}

// Compress the immutable player once, off the event loop. Validators are
// specific to the bytes transmitted. Live PNG frames never use this cache.
export function htmlResponse(html){
  const variant=body=>({body,etag:'"'+createHash('sha256').update(body).digest('base64url')+'"'});
  const plain=variant(Buffer.isBuffer(html)?html:Buffer.from(html));
  const compressed=compress(plain.body,{level:3}).then(variant,()=>plain);
  return async(req,res)=>{
    const page=acceptsGzip(req.headers['accept-encoding'])?await compressed:plain;
    if(res.destroyed)return;
    const headers={'Cache-Control':'private, no-cache','Vary':'Accept-Encoding','ETag':page.etag};
    const tags=req.headers['if-none-match']?.split(',');
    if(tags?.some(t=>t.trim()==='*'||t.trim().replace(/^W\//,'')===page.etag)){
      res.writeHead(304,headers);
      return res.end();
    }
    if(page!==plain)headers['Content-Encoding']='gzip';
    res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8','Content-Length':page.body.length});
    res.end(req.method==='HEAD'?undefined:page.body);
  };
}
