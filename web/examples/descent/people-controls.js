import {sequence} from '../../presentation/people-expressions.js';
import {speechDuration} from '../../presentation/people-speech.js';

// Seconds in the bundled recording, not frame numbers. Keep the silences:
// an animator can also drive the same rig with a text and an audio clock.
export const greeting='Bonjour ! Tu viens avec moi ? On va faire un tour dans le quartier.';
const phrases=[
  [.27,.99,'Bonjour'],[1.43,2.52,'Tu viens avec moi'],
  [2.91,4.03,'On va faire un tour'],[4.45,5.24,'dans le quartier'],
];
export function recordingPose(time){
  for(const [a,b,text] of phrases)if(time>=a&&time<b)return {text,elapsed:time-a,duration:b-a};
  return {text:''};
}
const labels={rest:'Au repos',joy:'Joie',tenderness:'Tendresse',anger:'Colère',sorrow:'Tristesse',
  surprise:'Surprise',fear:'Peur',disgust:'Dégoût',contempt:'Mépris',doubt:'Doute',weariness:'Fatigue',effort:'Effort'};
const ui=`<style>
:host{font:500 14px/1.35 system-ui,sans-serif;color:#f1faf8;color-scheme:dark;display:block;width:max-content;max-width:calc(100vw - 28px);pointer-events:auto}
:host([hidden]){display:none}
*{box-sizing:border-box}
details{border-radius:21px;border:1px solid #ecffff38;background:#0b191ef0;box-shadow:0 6px 24px #0815191c;backdrop-filter:blur(14px);overflow:auto;max-height:var(--room,65dvh)}
summary{display:flex;align-items:center;gap:12px;cursor:pointer;padding:11px 16px;font-weight:650;list-style:none}
summary::-webkit-details-marker{display:none}
summary::before{content:"";height:14px;width:15px;background:#a7f3d9;clip-path:polygon(0 40%,13% 40%,13% 65%,0 65%,0 40%,28% 40%,28% 14%,41% 14%,41% 84%,28% 84%,28% 40%,57% 40%,57% 0,70% 0,70% 100%,57% 100%,57% 40%,86% 40%,86% 28%,99% 28%,99% 76%,86% 76%,86% 40%)}
summary::after{content:"+";margin-left:auto;color:#aff2d9;font-size:16px;line-height:1}
details[open] summary{position:sticky;top:0;z-index:1;background:#0b191e}
details[open] summary::after{content:"−"}
section{padding:0 15px 15px;display:grid;gap:10px;width:min(278px,calc(100vw - 32px))}
label{display:flex;flex-direction:column;gap:5px;font-size:13px}
label span{display:flex;justify-content:space-between;align-items:center}
output{color:#acf3db;font-variant-numeric:tabular-nums}
input,textarea,select,button{accent-color:#aff2d9;width:100%;margin:0;font:inherit;color:inherit}
input{cursor:pointer;height:14px}
textarea,select,button{background:#ffffff0e;border:1px solid #ffffff36;border-radius:12px;padding:8px 10px}
option{background:#142328}
textarea{resize:vertical;min-height:60px;line-height:1.43}
button,select{cursor:pointer}
button{border-radius:22px;font-weight:600;font-size:13px}
button:hover{background:#ffffff26}
button[aria-pressed=true],#speak{color:#102a23;background:#aff2d9}
button:disabled{opacity:.55;cursor:default}
.row{display:flex;gap:5px}
.row button{padding:8px 4px}
#status{font-size:12px;color:#c3dfda}
#status:empty{display:none}
#reset{display:inline;width:auto;background:none;border:0;color:#aff2d9;padding:2px;font:inherit}
</style>
<details><summary>Personnage</summary>
<section>
<label>Expression<select id="mood"></select></label>
<label><span>Intensité<output for="strength">100 %</output></span><input id="strength" type="range" min="0" max="100" value="100"></label>
<label><span>Transition<output for="duration">0,48 s</output></span><input id="duration" type="range" min="16" max="160" step="4" value="48"></label>
<button id="sequence" aria-pressed="false" title="Repos, colère, doute, joie, repos">Enchaîner les expressions</button>
<label><span>Respiration<output for="breath"></output></span><input id="breath" type="range" min="0" max="200" value="100"></label>
<label><span>Ouverture de la bouche<output for="jaw"></output></span><input id="jaw" type="range" min="0" max="100" value="0"></label>
<label><span>Élévation des bras<output for="reach">0 %</output></span><input id="reach" type="range" min="0" max="100" value="0"></label>
<button id="mobility" aria-pressed="false">Lever puis baisser les bras</button>
<div class="row"><button data-tool="" aria-pressed="true">Sans objet</button><button data-tool="mic" aria-pressed="false">Micro</button><button data-tool="lamp" aria-pressed="false">Lampe</button></div>
<div class="row" id="actions" style="display:none"><button id="lift">Baisser</button><button id="power">Éteindre</button></div>
<label><span>Réplique<button type="button" id="reset">Originale</button></span><textarea id="line" rows="3" maxlength="220" spellcheck="false"></textarea></label>
<button id="speak">Parler</button><div id="status" role="status"></div>
</section></details>`;

export function peopleControls(lead,{parent,source,change=()=>{},resume=()=>{},frame=()=>{},initial}={}){
  const host=document.createElement('div');
  host.id='people-controls';
  const shadow=host.attachShadow({mode:'open'});
  shadow.innerHTML=ui;
  const $=id=>shadow.getElementById(id);
  parent.append(host);
  for(const event of ['keydown','keyup','pointerdown','wheel'])host.addEventListener(event,e=>e.stopPropagation());
  const state={reach:0,jaw:0,breath:1,tool:null,lift:0,power:false};
  for(const key of ['breath','jaw']){
    $(key).oninput=()=>{
      state[key]=$(key).valueAsNumber/100;
      shadow.querySelector('output[for='+key+']').value=$(key).value+' %';
      change();
    };
    $(key).oninput();
  }
  for(const name of lead.expressions)if(labels[name])$('mood').add(new Option(labels[name],name));
  $('mood').value=labels[initial]&&lead.expressions.includes(initial)?initial:'rest';
  let demo;
  const order=sequence.filter(([,name])=>lead.expressions.includes(name));
  $('sequence').hidden=order.length<3;
  function endSequence(){
    demo=undefined;
    $('sequence').setAttribute('aria-pressed','false');
    $('sequence').textContent='Enchaîner les expressions';
  }
  function applyMood(){
    const duration=$('duration').valueAsNumber/100;
    shadow.querySelector('output[for=duration]').value=duration.toFixed(2).replace('.',',')+' s';
    shadow.querySelector('output[for=strength]').value=$('strength').value+' %';
    lead.play($('mood').value,$('strength').valueAsNumber/100,duration);
  }
  $('mood').onchange=()=>{
    endSequence();applyMood();resume();change();reveal();
  };
  $('strength').oninput=$('duration').oninput=()=>{applyMood();resume();change();};
  function startSequence(){
    demo={start:last,index:0};
    $('sequence').setAttribute('aria-pressed','true');
    $('sequence').textContent='Interrompre la séquence';
    resume();change();reveal();
  }
  $('sequence').onclick=()=>demo?endSequence():startSequence();
  // On handsets the panel covers the mouth and hand. Fold it back
  // on playback or equipment selection so the action remains visible.
  function reveal(){
    if(window.innerWidth<650)shadow.querySelector('details').open=false;
  }
  let raised=false,last,cycle;
  const smooth=t=>t*t*(3-2*t);
  function showReach(value){
    $('reach').value=String(Math.round(value*100));
    shadow.querySelector('output[for=reach]').value=$('reach').value+' %';
  }
  function stopReach(){
    cycle=undefined;
    $('mobility').setAttribute('aria-pressed','false');
    $('mobility').textContent='Lever puis baisser les bras';
  }
  function startReach(){
    if(state.tool)return;
    cycle={start:last,from:state.reach};
    $('mobility').setAttribute('aria-pressed','true');
    $('mobility').textContent='Garder cette pose';
    frame('reach');
    resume();change();reveal();
  }
  $('mobility').onclick=()=>cycle?stopReach():startReach();
  $('reach').oninput=()=>{
    stopReach();
    state.reach=$('reach').valueAsNumber/100;
    showReach(state.reach);
    change();
  };
  function showTool(){
    for(const b of shadow.querySelectorAll('[data-tool]'))b.setAttribute('aria-pressed',String((state.tool??'')===b.dataset.tool));
    $('actions').style.display=state.tool?'flex':'none';
    $('power').hidden=state.tool!=='lamp';
    $('lift').textContent=raised?'Baisser':'Lever';
    $('power').textContent=state.power?'Éteindre':'Allumer';
    $('power').disabled=!raised;
    resume();
    change();
  }
  for(const b of shadow.querySelectorAll('[data-tool]'))b.onclick=()=>{
    state.tool=b.dataset.tool||null;
    raised=state.power=!!state.tool;
    stopReach();
    state.reach=0;
    showReach(0);
    $('mobility').disabled=$('reach').disabled=raised;
    if(!raised)state.lift=0;
    showTool();
    if(raised)frame(state.tool);
    reveal();
  };
  $('lift').onclick=()=>{raised=!raised;showTool();};
  $('power').onclick=()=>{state.power=!state.power;showTool();};

  // Recorded speech uses the audio element's clock even on a slow GPU.
  // Custom dialogue stays local, with a timed silent fallback if the OS
  // has no French voice. Never submit the user's text to a speech service.
  const audio=new Audio(),synth=window.speechSynthesis;
  if(source)audio.src=source;
  let playing,paused=false;
  $('line').value=greeting;
  function stop(){
    const old=playing;
    playing=null;
    if(old?.voice)synth.cancel();
    if(old?.recording){audio.pause();audio.currentTime=0;}
    $('speak').textContent='Parler';
    $('status').textContent='';
    change();
  }
  function silent(run){
    if(playing!==run)return;
    run.recording=false;
    run.voice=null;
    run.start=performance.now();
    $('status').textContent='Voix indisponible sur cet appareil. Articulation seule.';
  }
  $('reset').onclick=()=>{stop();$('line').value=greeting;};
  $('speak').onclick=()=>{
    if(playing){stop();return;}
    const text=$('line').value.trim(),duration=speechDuration(text);
    if(!duration){$('status').textContent='Saisis une phrase à prononcer.';return;}
    resume();
    reveal();
    if(state.tool==='mic'&&!raised){raised=true;showTool();}
    $('jaw').value='0';$('jaw').oninput();
    $('speak').textContent='Arrêter';
    const run=playing={text,duration,start:performance.now(),recording:!!source&&text===greeting};
    if(run.recording){
      $('status').textContent='Voix française intégrée';
      audio.onended=()=>{if(playing===run)stop();};
      audio.play().catch(()=>silent(run));
    }else{
      const voice=synth?.getVoices().find(v=>v.localService&&/^fr(-|_|$)/i.test(v.lang));
      if(!voice||!window.SpeechSynthesisUtterance){silent(run);return;}
      const utterance=run.voice=new SpeechSynthesisUtterance(text);
      utterance.voice=voice;utterance.lang=voice.lang;
      run.start=Infinity;
      utterance.onstart=()=>{run.start=performance.now();};
      utterance.onboundary=e=>{
        if(e.name!=='word'||!e.charIndex)return;
        run.start=performance.now()-1000*speechDuration(text.slice(0,e.charIndex));
      };
      utterance.onerror=()=>silent(run);
      utterance.onend=()=>{if(playing===run)stop();};
      $('status').textContent='Voix locale · '+voice.name;
      synth.speak(utterance);
    }
    change();
  };
  function pause(value){
    if(paused===value)return;
    paused=value;
    if(!playing)return;
    const run=playing;
    if(paused)run.pauseTime=performance.now();
    else run.start+=performance.now()-(run.pauseTime??performance.now());
    if(run.recording){
      if(paused)audio.pause();else audio.play().catch(()=>silent(run));
    }else if(run.voice){
      if(paused)synth.pause();else synth.resume();
    }
  }
  function sample(seconds){
    const dt=last===undefined?0:Math.min(.2,Math.max(0,seconds-last));
    last=seconds;
    if(cycle){
      cycle.start??=seconds;
      const t=Math.max(0,seconds-cycle.start);
      state.reach=t<2.2?cycle.from+(1-cycle.from)*smooth(t/2.2):
        1-smooth(Math.min(1,Math.max(0,t-2.85)/2.45));
      showReach(state.reach);
      if(t>=5.3)stopReach();
    }
    if(demo){
      demo.start??=seconds;
      const elapsed=seconds-demo.start;
      while(demo.index<order.length&&elapsed>=order[demo.index][0]){
        $('mood').value=order[demo.index++][1];
        applyMood();
      }
      if(elapsed>=6)endSequence();
    }
    state.lift=Math.max(0,Math.min(1,state.lift+(raised?dt:-dt)/.74));
    const lift=state.lift**2*(3-2*state.lift);
    let talk;
    if(playing?.recording)talk=recordingPose(audio.currentTime);
    else if(playing){
      const {start,text,duration,pauseTime,voice}=playing;
      const elapsed=((paused?pauseTime:performance.now())-start)/1000;
      if(!voice&&elapsed>=duration)stop();
      else if(elapsed>=0)talk={text,duration,elapsed};
    }
    return {...state,lift,...talk,power:state.tool==='mic'?!!talk?.text:state.power};
  }
  return {host,sample,pause,stop,startSequence,startReach,dispose(){stop();host.remove();}};
}
