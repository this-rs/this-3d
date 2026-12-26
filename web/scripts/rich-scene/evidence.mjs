// Test-only checks for fixed, lit, opaque courtyard fixtures. No renderer.
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const hash=b=>createHash('sha256').update(b).digest('hex');
const EMPTY=0xffffffff,ROW=64;
// History belongs to the immutable fixture manifest; the tested checkout is supplied explicitly.
export function verifyCheckout(repo,expected){
  if(typeof expected!=='string'||!(/^[0-9a-f]{40}$/).test(expected))throw Error('Explicit full checkout SHA required');
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
  const checkout=git('rev-parse','HEAD'),checkoutTree=git('rev-parse','HEAD^{tree}');
  if(checkout!==expected)throw Error('Unexpected checkout: '+checkout+' != '+expected);
  if(git('status','--porcelain=v1','--untracked-files=all'))throw Error('Checkout is not clean');
  const manifest=readFileSync(new URL('./manifest.json',import.meta.url));
  return {checkout,checkoutTree,engineBasis:JSON.parse(manifest).targetCommit,fixtureManifestSHA256:hash(manifest)};
}
const identityKeys=['checkout','checkoutTree','engineBasis','fixtureManifestSHA256'];
export function verifyIdentity(actual,expected){
  for(const key of identityKeys)if(typeof actual?.[key]!=='string'||actual[key]!==expected[key])throw Error('Different qualification identity '+key);
}
export function verifyAdmissionReceipt(j,identity,scene,cookedHashes,cookerHash){
  verifyIdentity(j,identity);
  if(j.mode!=='admission'||j.status?.startsWith('software admission only')!==true||j.width!==480||j.height!==480||j.requestedGpu!==false||j.bounced!==false||j.init?.light?.shadow!==false||j.frames?.length!==6)throw Error('No completed software admission receipt');
  if(JSON.stringify(j.source)!==JSON.stringify(scene)||JSON.stringify(j.cookedHashes)!==JSON.stringify(cookedHashes)||j.cookerHash!==cookerHash)throw Error('Different admitted scene or cooked input');
}
// Same identity interpretation as 9b19416's virtual-geometry-browser.mjs:
// seen>>7 is a renderer-local drawn index; two u32 records at row +24/+28
// name the actual thing and cluster, seen&127 names the triangle.
// Raw active records copied in two slices, with exact original index ranges.
function table(drawn,ranges,capacity){
  if(!Buffer.isBuffer(drawn)||!Array.isArray(ranges)||ranges.length!==2||!Number.isInteger(capacity)||capacity<drawn.length||capacity%ROW)throw Error('Invalid drawn table');
  let offset=0;
  for(const [i,r] of ranges.entries()){
    if(r.list!==['drawn','drawn, later'][i]||![r.first,r.count,r.byteOffset].every(Number.isInteger)||r.first<0||r.count<0||r.byteOffset!==offset||(r.first+r.count)*ROW>capacity)throw Error('Invalid drawn range');
    offset+=r.count*ROW;
  }
  const [a,b]=ranges;
  if(offset!==drawn.length||!offset||(a.count&&b.count&&a.first<b.first+b.count&&b.first<a.first+a.count))throw Error('Invalid drawn cardinality');
  return id=>{
    const slot=id>>>7;
    for(const r of ranges)if(slot>=r.first&&slot<r.first+r.count){
      const o=r.byteOffset+(slot-r.first)*ROW;
      return [drawn.readUInt32LE(o+24),drawn.readUInt32LE(o+28),id&127];
    }
    throw Error('Seen index outside active drawn ranges');
  };
}
export function validateFrame(width,height,rgba,seen,depth,drawn,ranges,capacity) {
  const n=width*height;
  if (![rgba,seen,depth].every(b=>b.length===4*n)) throw Error('Wrong raw output size');
  const identity=table(drawn,ranges,capacity);
  let occupied=0,lit=0,badDepth=0;
  for(let i=0;i<n;i++){
    const p=4*i,id=seen.readUInt32LE(p),z=depth.readFloatLE(p);
    if(id===EMPTY){if(z!==0)badDepth++;continue;}
    identity(id);occupied++;
    // draw/draw later: clear depth 0, depth32float/greater, same seen color attachment.
    if(!(z>0&&z<=1))badDepth++;
    if(rgba[p]||rgba[p+1]||rgba[p+2])lit++;
  }
  if(occupied<.3*n||badDepth||!lit)throw Error('Insufficient scene evidence: '+JSON.stringify({occupied,badDepth,lit}));
  return {occupied,badDepth,lit};
}
// Only canonical visible primitive and same depth bits count as comparable.
// Separate background, occupancy, ID and depth mismatch categories.
// Nonzero effect is a liveness witness, not accuracy or a quality threshold.
export function compareEffect(a,b){
  if(a.width!==b.width||a.height!==b.height)throw Error('Different dimensions');
  const ai=table(a.drawn,a.ranges,a.capacity),bi=table(b.drawn,b.ranges,b.capacity);
  let backgroundBoth=0,onlyA=0,onlyB=0,differentPrimitive=0,differentDepth=0,matched=0,changed=0,maxByteDifference=0;
  for(let p=0;p<a.rgba.length;p+=4){
    const x=a.seen.readUInt32LE(p),y=b.seen.readUInt32LE(p);
    if(x===EMPTY&&y===EMPTY){backgroundBoth++;continue}
    if(x===EMPTY){onlyB++;continue} if(y===EMPTY){onlyA++;continue}
    const q=ai(x),r=bi(y);
    if(q[0]!==r[0]||q[1]!==r[1]||q[2]!==r[2]){differentPrimitive++;continue}
    if(a.depth.readUInt32LE(p)!==b.depth.readUInt32LE(p)){differentDepth++;continue}
    matched++;
    let d=0;
    for(let k=0;k<3;k++)d=Math.max(d,Math.abs(a.rgba[p+k]-b.rgba[p+k]));
    if(d){changed++;maxByteDifference=Math.max(maxByteDifference,d);}
  }
  if(backgroundBoth+onlyA+onlyB+differentPrimitive+differentDepth+matched!==a.width*a.height)throw Error('Comparison pixel accounting failed');
  return {backgroundBoth,onlyA,onlyB,differentPrimitive,differentDepth,matched,changed,maxByteDifference,outcome:matched?(changed?'observed effect':'no effect on matched samples'):'indeterminate: no common primitive/depth sample'};
}
export function requireEffect(name,rows){
  if(!rows.some(r=>r.matched>0))throw Error(name+': indeterminate, no matched occupied primitive/depth samples');
  if(!rows.some(r=>r.matched>0&&r.changed>0))throw Error(name+': no matched occupied samples changed');
  return rows;
}
function readMode(root,mode){
  const j=JSON.parse(readFileSync(join(root,mode+'.receipt.json')));
  const adapter=j.init?.adapter;
  if(j.status?.startsWith('full render on attested nonsoftware adapter')!==true||j.mode!==mode||j.width!==1600||j.height!==900||j.frames.length!==6||j.requestedGpu!==true||adapter?.isFallbackAdapter!==false||![adapter.vendor,adapter.architecture,adapter.device,adapter.description].some(Boolean)||/swiftshader|llvmpipe|software|basic render|lavapipe|cpu/i.test(JSON.stringify(adapter)))throw Error('Incomplete fixed-size nonsoftware receipt '+mode);
  const frames=new Map();
  for(const f of j.frames){
    if(!Number.isInteger(f.k)||f.k<0||f.k>2||!['arrival','settled'].includes(f.phase))throw Error('Unexpected capture');
    const key=f.k+':'+f.phase;
    if(frames.has(key))throw Error('Duplicate capture '+key);
    if(JSON.stringify(f.camera)!==JSON.stringify(j.source.camera[f.k]))throw Error('Different camera from source');
    if(f.phase==='settled'&&(!Number.isInteger(f.calm)||f.calm<24))throw Error('Unsettled capture '+key);
    const raw={};
    for(const suffix of ['rgba','seen.u32','depth.f32','drawn.u32']){
      const name=[mode,f.k,f.phase,suffix].join('.'), row=f.files[suffix];
      if(row?.name!==name)throw Error('Unexpected file in capture '+key);
      const b=readFileSync(join(root,name));
      if(hash(b)!==row.sha256||b.length!==row.bytes)throw Error('Capture bytes differ '+name);
      raw[suffix]=b;
    }
    if(JSON.stringify(f.drawnRanges.map(r=>r.count))!==JSON.stringify(f.telemetry.at(-1).visible))throw Error('Active drawn count differs from telemetry');
    const a={width:j.width,height:j.height,rgba:raw.rgba,seen:raw['seen.u32'],depth:raw['depth.f32'],drawn:raw['drawn.u32'],ranges:f.drawnRanges,capacity:f.drawnCapacityBytes,camera:f.camera};
    const checked=validateFrame(a.width,a.height,a.rgba,a.seen,a.depth,a.drawn,a.ranges,a.capacity);
    if(checked.occupied!==f.occupied||checked.badDepth!==f.badDepth||checked.lit!==f.lit)throw Error('Receipt counters differ');
    if(f.phase==='settled')frames.set(key,a);else frames.set(key,null);
  }
  return {j,frames};
}
export function compareScene(root){
  const bounced=readMode(root,'bounced'),direct=readMode(root,'direct'),unshadowed=readMode(root,'unshadowed');
  const lightControl=l=>{const{bounced,shadow,...other}=l;return other};
  for(const x of [bounced,unshadowed]){
    for(const k of [...identityKeys,'source','cookedHashes','cookerHash','width','height','browser']){
      if(JSON.stringify(x.j[k])!==JSON.stringify(direct.j[k]))throw Error('Different scene/input '+k);
    }
    for(const k of ['adapter','features','lamps','passes','frameEdition']){
      if(JSON.stringify(x.j.init[k])!==JSON.stringify(direct.j.init[k]))throw Error('Different comparison environment '+k);
    }
    if(JSON.stringify(lightControl(x.j.init.light))!==JSON.stringify(lightControl(direct.j.init.light)))throw Error('Different uncontrolled light parameters');
  }
  if(bounced.j.bounced!==true||direct.j.bounced!==false||unshadowed.j.bounced!==false||
     bounced.j.init.light.shadow!==true||direct.j.init.light.shadow!==true||unshadowed.j.init.light.shadow!==false)
    throw Error('Wrong comparison modes');
  const pairs=[['bounce',bounced,direct],['shadow',direct,unshadowed]];
  const results={}, failures=[];
  for(const [name,a,b] of pairs){
    const rows=[];
    for(let k=0;k<3;k++){
      const x=a.frames.get(k+':settled'),y=b.frames.get(k+':settled');
      if(!x||!y||JSON.stringify(x.camera)!==JSON.stringify(y.camera))throw Error('Missing matching camera '+k);
      rows.push({k,...compareEffect(x,y)});
    }
    results[name]=rows;
    try{requireEffect(name,rows)}catch(error){failures.push(error.message);}
  }
  writeFileSync(join(root,'effects.json'),JSON.stringify({status:failures.length?'failed or indeterminate liveness':'nontrivial matched-sample effects only, not accuracy or photorealism',failures,...results},null,2)+'\n');
  if(failures.length)throw Error(failures.join('; '));
}
function selfTest(){
  const width=2,height=2,n=4;
  const rgba=Buffer.from([16,32,64,255,0,0,0,255,3,7,9,255,0,0,0,255]);
  const seen=Buffer.alloc(4*n),depth=Buffer.alloc(4*n),drawn=Buffer.alloc(2*ROW);
  [7,EMPTY,(1<<7)|8,EMPTY].forEach((v,i)=>seen.writeUInt32LE(v,4*i));
  [.1,0,.7,0].forEach((v,i)=>depth.writeFloatLE(v,4*i));
  drawn.writeUInt32LE(42,28);drawn.writeUInt32LE(43,ROW+28);
  const ranges=[{list:'drawn',first:0,count:1,byteOffset:0},{list:'drawn, later',first:1,count:1,byteOffset:ROW}],capacity=drawn.length;
  const a={width,height,rgba,seen,depth,drawn,ranges,capacity};
  const validate=x=>validateFrame(x.width,x.height,x.rgba,x.seen,x.depth,x.drawn,x.ranges,x.capacity);
  const expected={backgroundBoth:2,onlyA:0,onlyB:0,differentPrimitive:0,differentDepth:0,matched:2,changed:1,maxByteDifference:1,outcome:'observed effect'};
  assert.deepEqual(validate(a),{occupied:2,badDepth:0,lit:2});
  const black=Buffer.from(rgba);for(let p=0;p<black.length;p+=4)black.fill(0,p,p+3);
  assert.throws(()=>validate({...a,rgba:black}),/Insufficient/);
  assert.throws(()=>validate({...a,depth:Buffer.alloc(4*n)}),/Insufficient/);
  const backgroundDepth=Buffer.from(depth);backgroundDepth.writeFloatLE(.5,4);
  assert.throws(()=>validate({...a,depth:backgroundDepth}),/Insufficient/);
  const changed=Buffer.from(rgba);changed[0]++;
  assert.deepEqual(compareEffect(a,{...a,rgba:changed}),expected);
  for(const name of ['shadow','bounce']){
    assert.throws(()=>requireEffect(name,[compareEffect(a,a)]),/no matched occupied/);
    assert.deepEqual(requireEffect(name,[compareEffect(a,{...a,rgba:changed})]),[expected]);
  }
  const differentIds=Buffer.from(seen);differentIds.writeUInt32LE(99,0);
  assert.throws(()=>requireEffect('different geometry',[compareEffect(a,{...a,seen:differentIds,rgba:changed})]),/no matched occupied/);
  console.log('10/10 original abstract evidence controls passed; no GPU');
  // Additional canonical identity and coverage counterexamples.
  const swapped=Buffer.concat([drawn.subarray(ROW),drawn.subarray(0,ROW)]),reorderedSeen=Buffer.from(seen);
  reorderedSeen.writeUInt32LE((1<<7)|7,0);reorderedSeen.writeUInt32LE(8,8);
  assert.deepEqual(compareEffect(a,{...a,seen:reorderedSeen,drawn:swapped,rgba:changed}),expected);
  const unrelated=compareEffect(a,{...a,drawn:swapped,rgba:changed});
  assert.equal(unrelated.differentPrimitive,2);assert.equal(unrelated.matched,0);
  assert.throws(()=>requireEffect('unrelated drawn slot',[unrelated]),/indeterminate/);
  const outside=Buffer.from(seen);outside.writeUInt32LE(2<<7,0);
  assert.throws(()=>validate({...a,seen:outside}),/outside active/);
  const alteredDepth=Buffer.from(depth);alteredDepth.writeFloatLE(.2,0);
  const d=compareEffect(a,{...a,depth:alteredDepth,rgba:changed});
  assert.equal(d.differentDepth,1);assert.equal(d.changed,0);
  const only=Buffer.from(seen);only.writeUInt32LE(EMPTY,0);
  const o=compareEffect(a,{...a,seen:only});
  assert.equal(o.onlyA,1);assert.equal(o.matched,1);
  console.log('5/5 additional canonical/coverage control cases passed; no GPU');
}
function identitySelfTest(){
  // Real Git commits in an isolated temporary directory only, no renderer or remote.
  const dir=mkdtempSync(join(tmpdir(),'rich-checkout-'));
  const git=(...args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8'}).trim();
  const commit=message=>git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm',message);
  try {
    git('init','-q');writeFileSync(join(dir,'engine'),'v1');git('add','engine');commit('first');
    const first=git('rev-parse','HEAD'),one=verifyCheckout(dir,first);
    assert.equal(one.checkout,first);
    writeFileSync(join(dir,'engine'),'v2');git('add','engine');commit('second');
    const second=git('rev-parse','HEAD'),two=verifyCheckout(dir,second);
    assert.equal(two.checkout,second);assert.notEqual(two.checkoutTree,one.checkoutTree);
    assert.throws(()=>verifyCheckout(dir,first),/Unexpected checkout/);
    assert.throws(()=>verifyCheckout(dir,second.slice(0,8)),/full checkout SHA/);
    writeFileSync(join(dir,'engine'),'dirty');assert.throws(()=>verifyCheckout(dir,second),/not clean/);git('checkout','--','engine');
    writeFileSync(join(dir,'untracked'),'dirty');assert.throws(()=>verifyCheckout(dir,second),/not clean/);rmSync(join(dir,'untracked'));
    console.log('6/6 real checkout identity cases passed (including later commit and dirty states)');
    const scene={sha256:'example only'},cookedHashes={clus:'example only'},cookerHash='example only';
    const j={...two,mode:'admission',status:'software admission only; abstract control',width:480,height:480,requestedGpu:false,bounced:false,init:{light:{shadow:false}},frames:Array(6).fill(null),source:scene,cookedHashes,cookerHash};
    verifyAdmissionReceipt(j,two,scene,cookedHashes,cookerHash);
    assert.throws(()=>verifyAdmissionReceipt({...j,checkoutTree:one.checkoutTree},two,scene,cookedHashes,cookerHash),/Different qualification identity/);
    assert.throws(()=>verifyAdmissionReceipt({...j,cookedHashes:{clus:'changed'}},two,scene,cookedHashes,cookerHash),/Different admitted scene/);
    assert.throws(()=>verifyAdmissionReceipt({...j,cookerHash:'changed'},two,scene,cookedHashes,cookerHash),/Different admitted scene/);
    assert.throws(()=>verifyAdmissionReceipt({...j,status:'partial'},two,scene,cookedHashes,cookerHash),/No completed software admission/);
    console.log('5/5 abstract artifact identity controls passed; no GPU');
  } finally {rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(process.argv[2]==='--self-test'){selfTest();identitySelfTest();}
  else if(process.argv[2]==='--checkout'&&process.argv.length===5)console.log(JSON.stringify(verifyCheckout(process.argv[3],process.argv[4])));
  else if(process.argv.length===3)compareScene(process.argv[2]);
  else throw Error('node evidence.mjs (--self-test | --checkout REPO EXPECTED_SHA | SCENE_DIR)');
}
