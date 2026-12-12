import {WebGLRenderer} from 'three';
import {createCoupledWorld} from '../../src/coupled-world.js';
import {engineMotion} from '../../src/motion.js';
import {buildHabitat} from './habitat.js';
import {createPilot} from './pilot.js';

const byId = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const status = byId('status'), toggle = byId('toggle'), step = byId('step');
const reset = byId('reset'), grip = byId('grip'), field = byId('field');
const buttons = [...document.querySelectorAll('.pad button')];
const keys = new Set(), pointers = new Map();
const controls = new AbortController(), {signal} = controls;
let world, drive, renderer, habitat, observer, frameId, last, remainder=0;
let hintUntil=0, running=false, hold=false, state='released', loading=true;

function dispose() {
  controls.abort();
  cancelAnimationFrame(frameId);
  observer?.disconnect();
  world?.dispose();
  habitat?.dispose();
  renderer?.dispose();
}
function fail(error) {
  dispose();
  for(const el of document.querySelectorAll('button,input')) el.disabled=true;
  status.dataset.running='false';
  status.textContent='Simulation indisponible — '+error.message;
}
function draw() {
  habitat.update(world,state==='holding',field.checked);
  renderer.render(habitat.scene,habitat.camera);
  const [a,b]=world.totals();
  byId('a').textContent=a.toFixed(1);
  byId('b').textContent=b.toFixed(1);
  Object.assign(status.dataset,{tick:world.tick,grip:state,running,
    x:world.pose('pilot').position[0],beaconX:world.pose('beacon').position[0],total:a+b});
  status.textContent=(running?'En direct':'En pause')+' · '+(world.tick/60).toFixed(2)+' s';
  toggle.textContent=running?'Pause':'Reprendre';
  step.disabled=running || loading;
  grip.textContent=hold?'Lâcher la balise':'Saisir la balise';
  const hint={
    holding:'Balise arrimée au drone.',
    released:'Saisie à moins de 2,5 m.',
    unavailable:'Rapprochez-vous de la balise.'
  }[world.tick < hintUntil ? 'unavailable' : state];
  if(byId('hint').textContent!==hint) byId('hint').textContent=hint;
}

function advance() {
  const pressed = key => keys.has(key) || [...pointers.values()].includes(key);
  const x = Number(pressed('ArrowRight'))-Number(pressed('ArrowLeft'));
  const z = Number(pressed('ArrowDown'))-Number(pressed('ArrowUp'));
  const length = Math.max(1,Math.hypot(x,z));
  state=drive([x/length,z/length],hold).status;
  if(state==='unavailable') {
    hold=false;
    hintUntil=world.tick+90;
  }
}
function animate(now) {
  try {
    if(running) {
      const frame=engineMotion.fixedFrame(remainder,last===undefined?0:(now-last)/1000);
      remainder=frame.remainder;
      last=now;
      for(let i=0;i<frame.steps;i++) advance();
      if(frame.steps) draw();
    }
    frameId=requestAnimationFrame(animate);
  } catch(error) { fail(error); }
}

function clearInput() {
  keys.clear();
  pointers.clear();
}
function requestGrip() {
  if(loading) return;
  hintUntil=0;
  hold=!hold;
  // A paused interaction consumes a single fixed tick, just like Pas suivant.
  if(!running) advance();
  draw();
}
function bindInput() {
  const map = {z:'ArrowUp',w:'ArrowUp',q:'ArrowLeft',a:'ArrowLeft',s:'ArrowDown',d:'ArrowRight'};
  const arrows=buttons.map(button=>button.dataset.key);
  const direction=e=>map[e.key.toLowerCase()] ?? (arrows.includes(e.key)?e.key:undefined);
  window.addEventListener('keydown',e=>{
    if(e.altKey || e.ctrlKey || e.metaKey) return;
    if(e.code==='Space' && !e.target.matches('button:focus-visible,input')) {
      e.preventDefault();
      if(!e.repeat) requestGrip();
    }
    const key=direction(e);
    if(key) { e.preventDefault(); keys.add(key); }
  },{signal});
  window.addEventListener('keyup',e=>keys.delete(direction(e)),{signal});
  window.addEventListener('blur',clearInput,{signal});
  buttons.forEach(button=>{
    button.addEventListener('pointerdown',e=>{
      if(loading) return;
      button.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId,button.dataset.key);
      if(!running) { advance(); draw(); }
    },{signal});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])
      button.addEventListener(type,e=>pointers.delete(e.pointerId),{signal});
    button.addEventListener('click',e=>{
      if(e.detail!==0 || loading) return; // keyboard activation
      keys.add(button.dataset.key);
      advance();
      keys.delete(button.dataset.key);
      draw();
    },{signal});
  });
  grip.addEventListener('click',requestGrip,{signal});
  field.addEventListener('change',draw,{signal});
  toggle.addEventListener('click',()=>{running=!running;last=undefined;draw()},{signal});
  step.addEventListener('click',()=>{advance();draw()},{signal});
}

async function start() {
  const [documentResponse,binary]=await Promise.all([fetch('./scenario.json'),fetch('../../build/field.wasm')]);
  if(!documentResponse.ok || !binary.ok) throw new Error('Vérifiez le scénario et la compilation de field.wasm.');
  const scenario=await documentResponse.json(), wasm=new Uint8Array(await binary.arrayBuffer());
  if(signal.aborted) return;
  renderer=new WebGLRenderer({canvas,antialias:true});
  habitat=buildHabitat(scenario);
  async function launch(run) {
    loading=true;
    running=false;
    for(const el of [grip,step,toggle,reset]) el.disabled=true;
    clearInput();
    const next=await createCoupledWorld(scenario,{wasm,journalLimit:0});
    if(signal.aborted) {next.dispose();return;}
    world?.dispose();
    world=next;
    drive=createPilot(world);
    hintUntil=0; hold=false; state='released'; running=run; loading=false;
    last=undefined; remainder=0;
    for(const el of [grip,toggle,reset]) el.disabled=false;
    resize();
  }
  function resize() {
    const {clientWidth:w,clientHeight:h}=canvas;
    if(!w || !h) return;
    renderer.setPixelRatio(Math.min(2,window.devicePixelRatio));
    renderer.setSize(w,h,false);
    habitat.fit(w/h);
    draw();
  }
  await launch(true);
  if(signal.aborted) return;
  bindInput();
  reset.addEventListener('click',()=>launch(false).catch(fail),{signal});
  observer=new ResizeObserver(resize);
  observer.observe(canvas);
  frameId=requestAnimationFrame(animate);
}
window.addEventListener('pagehide',dispose,{once:true});
start().catch(fail);
