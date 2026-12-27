// Receipt for actual preflight data, not a substitute for its geometry tests.
// This also replays the public GLB/cooked verifier and the negative mesh oracle.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {verifyCheckout} from '../rich-scene/evidence.mjs';

const [mode,repoArg,expected,outArg,...extra]=process.argv.slice(2);
if(!['--write','--check'].includes(mode)||!repoArg||!expected||!outArg||extra.length)throw Error('node preflight-receipt.mjs (--write|--check) CHECKOUT EXPECTED_SHA OUTPUT');
const repo=fs.realpathSync(repoArg),out=fs.realpathSync(outArg),fixture=path.dirname(fileURLToPath(import.meta.url));
if(fixture!==path.join(repo,'web/scripts/masonry-witness'))throw Error('Use fixture source of the exact checkout');
if(out===repo||out.startsWith(repo+path.sep))throw Error('Output must be outside engine checkout');
const identity=verifyCheckout(repo,expected);
const receiptPath=path.join(out,'preflight.receipt.json');
if(mode==='--write'&&fs.existsSync(receiptPath))throw Error('Use a fresh preflight receipt');
const sha=b=>createHash('sha256').update(b).digest('hex');
function regular(p){if(!fs.lstatSync(p).isFile())throw Error('Not a regular preflight file: '+p);return fs.readFileSync(p);}
const names=['checkout.txt','masonry.glb','replay.glb','overlap-mutant.glb','masonry.clus','masonry.cook.json','render-recipe.json','rust-tests.log','geometry.log','geometry-verification.log','mutant-generate.log','mutant-verification.log','stable-controls.log','shadow-budget.log'];
const bytes=Object.fromEntries(names.map(name=>[name,regular(path.join(out,name))]));
if(bytes['checkout.txt'].toString()!==identity.checkout+'\n'+identity.checkoutTree+'\n')throw Error('Different preflight checkout identity');
if(!bytes['masonry.glb'].equals(bytes['replay.glb']))throw Error('GLB replay differs');
if(bytes['masonry.glb'].equals(bytes['overlap-mutant.glb']))throw Error('Overlap mutant equals accepted GLB');
assert.match(bytes['rust-tests.log'].toString(),/test result: ok\. 4 passed; 0 failed;/);
assert.match(bytes['mutant-generate.log'].toString(),/NEGATIVE FIXTURE: deliberate local stone\/mortar overlap/);
assert.match(bytes['mutant-verification.log'].toString(),/AssertionError \[ERR_ASSERTION\]: west-jamb-course-00-stone-00/);
const sourceNames=['README.md','masonry.rs','preflight-receipt.mjs','render-masonry.mjs','run-check.sh','verify-cooked.mjs','verify-masonry.mjs','stable-controls.mjs','shadow-budget.mjs','shadow-budget.test.mjs'];
const source=Object.fromEntries(sourceNames.map(name=>{const b=regular(path.join(fixture,name));return [name,{bytes:b.length,sha256:sha(b)}]}));
const workflow=regular(path.join(repo,'.github/workflows/masonry-witness.yml'));
const receipt={edition:1,identity,source,workflowSHA256:sha(workflow),files:Object.fromEntries(names.map(name=>[name,{bytes:bytes[name].length,sha256:sha(bytes[name])}])),status:'Rust and public cooker preflight, geometry and overlap mutant verified; GPU not executed'};
if(mode==='--check'&&JSON.stringify(JSON.parse(regular(receiptPath)))!==JSON.stringify(receipt))throw Error('Preflight receipt differs from actual identity, fixture or artifact bytes');
const stable=execFileSync(process.execPath,[path.join(fixture,'stable-controls.mjs'),'--self-test']);
if(!stable.equals(bytes['stable-controls.log']))throw Error('Stabilized comparison self-test log differs');
const budgetTest=execFileSync(process.execPath,[path.join(fixture,'shadow-budget.test.mjs'),repo,path.join(out,'masonry.clus')]);
if(!budgetTest.equals(bytes['shadow-budget.log']))throw Error('Shadow budget self-test log differs');
const runGeometry=glb=>spawnSync(process.execPath,[path.join(fixture,'verify-masonry.mjs'),path.join(out,glb)],{encoding:'utf8',maxBuffer:8*1024*1024});
const positive=runGeometry('masonry.glb');if(positive.error||positive.status!==0)throw Error('Actual GLB oracle failed: '+positive.stderr);
if(mode==='--write'&&!bytes['geometry-verification.log'].equals(Buffer.from(positive.stdout)))throw Error('GLB oracle log does not match the actual verifier');
const negative=runGeometry('overlap-mutant.glb');if(negative.error||negative.status===null||negative.status===0||!negative.stderr.includes('AssertionError [ERR_ASSERTION]: west-jamb-course-00-stone-00'))throw Error('Overlap mutant did not fail its partition assertion');
const verified=execFileSync(process.execPath,[path.join(fixture,'verify-cooked.mjs'),path.join(out,'masonry.glb'),path.join(out,'masonry.clus'),path.join(out,'masonry.cook.json')]);
if(JSON.stringify(JSON.parse(verified))!==JSON.stringify(JSON.parse(bytes['render-recipe.json'])))throw Error('Cooked recipe differs');
if(mode==='--write')fs.writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n');
console.log('Verified exact masonry preflight, real GLB and negative overlap oracle: '+identity.checkout+' '+identity.checkoutTree);
