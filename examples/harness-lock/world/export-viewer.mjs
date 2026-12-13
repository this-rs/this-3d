import {readFile, stat, writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import assert from 'node:assert/strict';

const [input,output,...extra] = process.argv.slice(2);
if (!input || !output || extra.length) throw Error('Usage: node world/export-viewer.mjs <canvas.json> <new-output.html>');
if ((await stat(input)).size > 1_048_576) throw Error('Artifact exceeds 1 MiB');
const artifact = JSON.parse(await readFile(input,'utf8'));
const valid = arm => Array.isArray(arm?.frames) && arm.frames.length === 150 &&
  arm.frames.every((f,i)=>f.tick===i+1 && [f.gate,f.buoy].every(p=>
    p?.position?.length===3 && p.position.every(Number.isFinite) &&
    p?.rotation?.length===4 && p.rotation.every(Number.isFinite)));
assert.match(artifact.experiment.verification.receiptDigest,/^[a-f0-9]{64}$/);
assert.ok(artifact.scene.version==='2' && valid(artifact.experiment.control) && valid(artifact.experiment.treatment));
const base = new URL('.', import.meta.url).pathname;
const code = await build({bundle:true,format:'iife',platform:'browser',write:false,minify:true,
  stdin:{resolveDir:base,contents:`
import {mountGateCanvas} from './gate-canvas.mjs';
const a=JSON.parse(document.querySelector('#artifact').textContent);
const exp=a.experiment;
document.querySelector('#receipt').textContent=exp.verification.receiptDigest;
document.querySelector('#scenario').textContent=exp.triggerTick===null
 ? 'Le capteur ne détecte pas la bouée : les deux portes restent fermées.'
 : 'Capteur au tick '+exp.triggerTick+' ; passage au tick '+exp.treatment.passageTick+' dans le traitement seulement.';
document.querySelector('#treatment-title').textContent=exp.triggerTick===null
 ? 'Traitement : porte restée fermée' : 'Traitement : porte levée';
const range=document.querySelector('#tick'), stamp=document.querySelector('output');
const tracks=['control','treatment'].map(arm=>({arm,canvas:document.querySelector('#'+arm)}));
for(const track of tracks)track.view=mountGateCanvas(track.canvas,a.scene);
let clock=null;
function paint(){
 const tick=Number(range.value);
 stamp.value=tick+' / 150';
 for(const track of tracks){
   const b=track.canvas.getBoundingClientRect();
   const w=Math.max(1,Math.floor(b.width)), h=Math.max(1,Math.floor(b.height));
   if(track.w!==w||track.h!==h){track.view.resize(w,h);track.w=w;track.h=h}
   track.view.setFrame(a.experiment[track.arm].frames[tick-1]);
 }
}
range.addEventListener('input',paint);
window.addEventListener('resize',paint);
document.querySelector('button').addEventListener('click',()=>{
 clearInterval(clock);range.value=1;paint();
 clock=setInterval(()=>{if(Number(range.value)>=150){clearInterval(clock);return}range.stepUp();paint()},1000/30);
});
paint();
`}});
const embedded = JSON.stringify(artifact).replaceAll('<','\\u003c');
const js = code.outputFiles[0].text.replaceAll(/<\/script/gi,'<\\/script');
await writeFile(output,`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Écluse · rejeu local</title>
<style>
:root{color-scheme:dark;font:16px system-ui;background:#142230;color:#f2f7ff}main{max-width:1250px;margin:auto;padding:20px}
h1{margin-top:0}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:16px}
figure{margin:0}figcaption{margin-bottom:6px}canvas{display:block;width:100%;aspect-ratio:4/3;background:#152f45;border-radius:8px}
.controls{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:18px 0}
code{overflow-wrap:anywhere}input{flex:1;min-width:100px}button{padding:.5em .9em}p{line-height:1.55}
</style>
<main><h1>Écluse · rejeu du harnais</h1>
<p id="scenario"></p><p>Reçu du harnais : <code id="receipt"></code></p>
<div class="controls"><button type="button">Rejouer les deux</button><label for="tick">Tick</label>
<input id="tick" type="range" min="1" max="150" value="150"><output for="tick"></output></div>
<section><figure><figcaption>Témoin : porte fermée</figcaption><canvas id="control" width="600" height="450"></canvas></figure>
<figure><figcaption id="treatment-title"></figcaption><canvas id="treatment" width="600" height="450"></canvas></figure></section>
<p>Le mouvement affiché est un rejeu de Rapier. La comparaison hydrostatique est une expérience séparée.</p>
</main><script type="application/json" id="artifact">${embedded}</script><script>${js}</script>`,{mode:0o600,flag:'wx'});
