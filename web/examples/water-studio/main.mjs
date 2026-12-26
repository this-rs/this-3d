import {waterView} from './optics.mjs';
import {studioScene} from './scene.mjs';

const $ = selector => document.querySelector(selector);
const canvas = $('canvas'), seek = $('#progress'), play = $('#play');
const clips = {};
let view, current, frame, playing, timer, redraw, worker, amber = false, close = false;
let azimuth, elevation, selection = 0;
const pressed = (selector,on) => $(selector).setAttribute('aria-pressed',String(on));

function settings(width,height,samples) {
  const drop = current === 'drop';
  const y = drop ? (close ? .35 : .27) : .39;
  const r = 3*Math.cos(elevation);
  const span = (close ? .83 : drop ? 1.42 : 1.64)*Math.max(1,1.35*height/width);
  return {width,height,samples,span,
    eye:[r*Math.sin(azimuth), y+3*Math.sin(elevation), r*Math.cos(azimuth)],
    target:[0,y,0], ...(amber ? {extinction:[.88,2.65,5.6],tint:[.108,.019,.002]} : {})};
}

function draw() {
  redraw = 0;
  if (!view || frame < 0) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(devicePixelRatio,Math.sqrt((playing ? 280000 : 1100000)/(w*h)));
  view.render(settings(Math.round(w*scale), Math.round(h*scale),playing ? 1 : 2));
}
function invalidate() {
  if (!redraw) redraw = requestAnimationFrame(draw);
}

function show(index) {
  frame = index;
  seek.value = index;
  $('output').textContent = String(index*10).padStart(3,'0')+' ms';
  view.upload(clips[current].frames[index]);
  invalidate();
}

function pause() {
  playing = false;
  clearTimeout(timer);
  play.classList.remove('playing');
  play.setAttribute('aria-label','Lecture');
  invalidate();
}

function tick() {
  const clip = clips[current];
  if (frame+1<clip.frames.length) show(frame+1);
  if (frame===clip.last) return pause();
  timer = setTimeout(tick,100);
}

play.onclick = () => {
  if (playing) return pause();
  if (frame===clips[current].last) show(0);
  playing = true;
  play.classList.add('playing');
  play.setAttribute('aria-label','Pause');
  timer = setTimeout(tick,100);
};
seek.oninput = () => { pause(); show(Number(seek.value)); };
$('#colour').onclick = () => { amber = !amber; pressed('#colour',amber); invalidate(); };
$('#zoom').onclick = () => { close = !close; pressed('#zoom',close); invalidate(); };
function download(url, extension) {
  const link = document.createElement('a');
  link.download = 'this-3d-'+current+'-'+frame*10+'ms.'+extension;
  link.href = url;
  link.click();
}
$('#scene').onclick = () => {
  pause();
  const {n,frames} = clips[current];
  const scene = studioScene(n,frames[frame],settings(1600,1000,1));
  const file = new Blob([JSON.stringify(scene)],{type:'application/json'});
  const url = URL.createObjectURL(file);
  download(url,'json');
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
$('#save').onclick = () => {
  pause();
  view.render(settings(1600,1000,4));
  download(canvas.toDataURL('image/png'),'png');
  invalidate();
};

function rotate(x,y) {
  azimuth -= x;
  elevation = Math.min(1.48,Math.max(.15,elevation+y));
  invalidate();
}
canvas.onpointerdown = e => canvas.setPointerCapture(e.pointerId);
canvas.onpointermove = e => {
  if (canvas.hasPointerCapture(e.pointerId)) rotate(.009*e.movementX,.008*e.movementY);
};
canvas.onkeydown = e => {
  const delta = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[e.key];
  if (delta) { e.preventDefault(); rotate(.12*delta[0],.1*delta[1]); }
};

function refresh() {
  const {n,frames,last} = clips[current];
  $('#info').textContent = '36 cm  ·  '+n+'³'+(frames.length<=last ? '  ·  Calcul '+frames.length+'/'+(last+1) : '');
  play.disabled = seek.disabled = frames.length<2;
  $('#scene').disabled = $('#save').disabled = !frames.length;
  seek.max = Math.max(0,frames.length-1);
  if (frames.length && frame<0) show(Math.min(current==='drop'?13:19, frames.length-1));
}

function fail(error) {
  $('#fail').hidden = false;
  $('#fail').textContent = 'Impossible de charger le bassin. Vérifiez la disponibilité de WebGL 2. '+error.message;
}

// The standalone file carries the same frames, packed into one gzip stream
// per shot. There is no network or worker dependency in this mode.
async function unpack({n,data}) {
  const gzip = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const stream = new Blob([gzip]).stream().pipeThrough(new DecompressionStream('gzip'));
  const all = new Uint8Array(await new Response(stream).arrayBuffer());
  const count = all.length/n**3;
  const frames = Array.from({length:count}, (_,i) => all.subarray(i*n**3,(i+1)*n**3));
  return {n,frames,last:count-1};
}

async function select(kind) {
  const request = ++selection;
  pause();
  worker?.terminate();
  view?.dispose();
  view = null;
  current = kind;
  frame = -1;
  pressed('#drop',kind==='drop');
  pressed('#dam',kind==='dam');
  play.disabled = seek.disabled = $('#scene').disabled = $('#save').disabled = true;
  $('#fail').hidden = true;
  azimuth = kind==='drop' ? .4 : .96;
  elevation = kind==='drop' ? .405 : .47;
  try {
    if (!clips[kind] && globalThis.waterClips) {
      clips[kind] = await unpack(globalThis.waterClips[kind]);
      if (request!==selection) return;
    }
    const clip = clips[kind] ??= {n:24, frames:[], last:30};
    view = waterView(canvas,clip.n);
    refresh();
    if (clip.frames.length>clip.last) return;
    // Regenerate interrupted prefixes on a fresh worker, retaining cached
    // frames so the viewer can scrub immediately after switching back.
    worker = new Worker(new URL('./worker.mjs',import.meta.url),{type:'module'});
    let i=0;
    worker.onmessage = ({data}) => {
      if (request!==selection || i++ < clip.frames.length) return;
      clip.frames.push(data);
      refresh();
      if (clip.frames.length>clip.last) worker.terminate();
    };
    worker.onerror = fail;
    worker.postMessage({kind,n:clip.n,last:clip.last});
  } catch (error) { if (request===selection) fail(error); }
}

for (const name of ['drop','dam']) $('#'+name).onclick = () => {
  if (current!==name) select(name);
};
new ResizeObserver(invalidate).observe(canvas);
select('drop');
