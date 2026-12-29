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
// Local joint excursions. Key times are in seconds. Stagger the peaks so
// that the hands turn after the elbows bend and the trunk unwinds before
// loading both feet. Every track eases to rest at the loop boundary.
const length=16;
const tracks={
  reach:[[0,0],[2.65,1],[3.25,1],[4.8,.18],[6.8,.12],[9.6,.04],[11.3,.15],[13,.12],[14.5,.4],[16,0]],
  elbow:[[0,0],[2.2,.06],[3.7,.03],[4.95,.72],[6.15,.63],[7.6,.1],[10,.06],[12,.2],[14,.12],[16,0]],
  wrist:[[0,0],[1.9,-.24],[3,.19],[4.2,0],[5.3,.7],[6.2,-.45],[7.45,0],[13,.08],[14.5,-.4],[16,0]],
  fingers:[[0,0],[2,.14],[3.25,0],[4.35,.04],[5.1,.8],[5.85,.94],[6.65,0],[9,.13],[12,.08],[14.3,.66],[16,0]],
  neck:[[0,0],[2.5,-.2],[4.5,0],[5.8,.14],[7,.84],[8.65,-.72],[9.55,0],[11,.15],[13,-.25],[16,0]],
  nod:[[0,0],[3,-.48],[4.5,0],[5.6,.31],[7,0],[8.1,-.28],[9.15,.79],[10.2,-.54],[11.5,.07],[13.2,0],[16,0]],
  spine:[[0,0],[3,.08],[5.2,-.14],[7,.34],[8.7,-.48],[10.2,.52],[11.2,0],[13,0],[14.6,-.21],[16,0]],
  squat:[[0,0],[10.45,0],[11.95,.91],[12.35,.91],[13.9,0],[16,0]],
};
const joints=Object.keys(tracks);
export function sampleMobilite(seconds){
  const t=Number.isFinite(seconds)&&seconds>0?seconds%length:0;
  const pose={side:'both'};
  for(const key of joints){
    const keys=tracks[key];
    let i=1;
    while(keys[i][0]<t)i++;
    const [a,x]=keys[i-1],[b,y]=keys[i],u=(t-a)/(b-a);
    pose[key]=x+(y-x)*u*u*u*(10+u*(6*u-15));
  }
  return pose;
}

const digits=['thumb','index','middle','ring','pinky'];
const handDuration=8;
// Keep the elbow raised and the wrist visible as the ulnar fingers lead
// closure. The second half isolates thumb opposition from the power grip.
export function sampleHand(seconds){
  const t=Number.isFinite(seconds)&&seconds>0?seconds%handDuration:0;
  const span=(a,b)=>{
    const u=Math.min(1,Math.max(0,(t-a)/(b-a)));
    return u*u*u*(10+u*(6*u-15));
  };
  const fingers=.95*(span(.35,1.9)-span(2.4,3.8))+.24*(span(4,5.1)-span(6.7,7.85));
  const pinch=span(4.15,5.5)-span(6.38,7.72);
  return {...sampleMobilite(0),elbow:.78,reach:.08,wrist:.14+.39*(span(1.7,3.7)-span(4,5.3)),fingers,pinch};
}

const labels={rest:'Au repos',joy:'Joie',tenderness:'Tendresse',anger:'Colère',sorrow:'Tristesse',
  surprise:'Surprise',fear:'Peur',disgust:'Dégoût',contempt:'Mépris',doubt:'Doute',weariness:'Fatigue',effort:'Effort'};
const poseLabels={
  reach:'Élévation des bras',elbow:'Flexion des coudes',wrist:'Rotation des poignets',
  fingers:'Fermeture des mains',neck:'Rotation de la tête',nod:'Inclinaison de la tête',
  spine:'Rotation du tronc',squat:'Flexion des jambes',pinch:'Pince pouce-index',squeeze:'Serrer le poing',
  thumb:'Pouce',index:'Index',middle:'Majeur',ring:'Annulaire',pinky:'Auriculaire',
};
function slider(key){
  const min=['wrist','neck','nod','spine'].includes(key)?-100:0;
  return `<label><span>${poseLabels[key]}<output for="${key}">0 %</output></span>
    <input id="${key}" aria-label="${poseLabels[key]}" type="range" min="${min}" max="100" value="0"></label>`;
}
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
#status:empty,[hidden]{display:none!important}
#body,#manual,#playback,#digits{display:grid;gap:10px}
#body{padding-bottom:13px;border-bottom:1px solid #ecffff29}
#body #neutral{width:auto;padding-inline:12px}
#settings,#hand-settings{text-align:left;padding-inline:13px}
#settings::after,#hand-settings::after{content:"+";float:right;color:#aff2d9}
#settings[aria-expanded=true]::after,#hand-settings[aria-expanded=true]::after{content:"−"}
#playback{padding:10px;background:#95ebd015;border-radius:12px}
#playback label:last-child{flex-direction:row;align-items:center;gap:7px;cursor:pointer}
#loop{width:15px}
#manual{padding-bottom:4px}
#manual small{color:#c3dfda}
#manual select{font-size:13px}
#reset{display:inline;width:auto;background:none;border:0;color:#aff2d9;padding:2px;font:inherit}
</style>
<details><summary>Personnage</summary>
<section>
<div id="body">
<div class="row"><button id="articulations" aria-pressed="false">Tester les articulations</button><button id="neutral" title="Remettre les articulations au repos">Repos</button></div>
<button id="grip" aria-pressed="false">Tester la main</button>
<div id="playback" hidden>
<label><span><span id="phase"></span><output for="instant"></output></span>
<input id="instant" type="range" aria-label="Position dans le test" min="0" max="${length}" step="0.05" value="0"></label>
<label><input id="loop" type="checkbox" checked>En boucle</label>
</div>
${slider('reach')}
<button id="settings" aria-expanded="false" aria-controls="manual">Régler la pose</button>
<div id="manual" hidden>
<label>Côté du personnage<select id="side">
<option value="both">Les deux bras</option><option value="left">Bras gauche</option><option value="right">Bras droit</option>
</select></label>
${joints.slice(1,4).map(slider).join('')}
${slider('pinch')}
${slider('squeeze')}
<button id="hand-settings" aria-expanded="false" aria-controls="digits">Doigt par doigt</button>
<div id="digits" hidden>
${digits.map(slider).join('')}
<small>La fermeture globale synchronise les cinq doigts. La pince guide le pouce et l’index.</small>
</div>
${joints.slice(4).map(slider).join('')}
<small>La flexion des jambes se fait à l’arrêt, sur les deux pieds.</small>
</div>
<button id="mobility" aria-pressed="false">Lever puis baisser les bras</button>
</div>
<label>Expression<select id="mood"></select></label>
<label><span>Intensité<output for="strength">100 %</output></span><input id="strength" type="range" min="0" max="100" value="100"></label>
<label><span>Transition<output for="duration">0,48 s</output></span><input id="duration" type="range" min="16" max="160" step="4" value="48"></label>
<button id="sequence" aria-pressed="false" title="Repos, colère, doute, joie, repos">Enchaîner les expressions</button>
<label><span>Respiration<output for="breath"></output></span><input id="breath" type="range" min="0" max="200" value="100"></label>
<label><span>Ouverture de la bouche<output for="jaw"></output></span><input id="jaw" type="range" min="0" max="100" value="0"></label>
<div class="row"><button data-tool="" aria-pressed="true">Sans objet</button><button data-tool="mic" aria-pressed="false">Micro</button><button data-tool="lamp" aria-pressed="false">Lampe</button><button data-tool="weight" aria-pressed="false">Haltère</button></div>
<label id="charge" style="display:none"><span>Masse de l’haltère<output for="mass">4 kg</output></span>
<input id="mass" type="range" min="0.5" max="12" value="4" step="0.5"></label>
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
  const state={...sampleMobilite(0),pinch:0,squeeze:0,jaw:0,breath:1,tool:null,lift:0,power:false};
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
  let raised=false,last,cycle,test;
  const smooth=t=>t*t*(3-2*t);
  const panel=shadow.querySelector('details');
  const outputs=Object.fromEntries([...joints,'pinch','squeeze',...digits,'instant'].map(key=>[key,shadow.querySelector('output[for='+key+']')]));
  function showJoint(key){
    const value=digits.includes(key)?(state.digits?.[key]??state.fingers):state[key];
    const percent=Math.round(value*100);
    if($(key).valueAsNumber!==percent)$(key).value=String(percent);
    const text=percent+' %';
    if(outputs[key].value!==text)outputs[key].value=text;
  }
  function showPose(){
    for(const key of [...joints,'pinch','squeeze',...digits])showJoint(key);
    if(!test)return;
    const t=test.time;
    const label=test.hand?(t<2.4?'Fermeture':t<4?'Extension':t<6.38?'Pince':'Relâchement'):t<3.3?'Épaules':t<5?'Coudes':t<6.7?'Poignets et mains':
      t<9.5?'Cou et regard':t<10.7?'Tronc':t<13.9?'Jambes et appuis':'Retour au repos';
    if($('phase').textContent!==label)$('phase').textContent=label;
    $('instant').value=String(t);
    outputs.instant.value=t.toFixed(1).replace('.',',')+' s';
  }
  panel.addEventListener('toggle',()=>{if(panel.open)showPose();});
  function stopReach(){
    cycle=undefined;
    $('mobility').setAttribute('aria-pressed','false');
    $('mobility').textContent='Lever puis baisser les bras';
  }
  function playback(){
    $('playback').hidden=!test;
    $('instant').max=String(test?.duration??length);
    for(const [key,name] of [['articulations','Tester les articulations'],['grip','Tester la main']]){
      const chosen=test&&test.hand===(key==='grip');
      $(key).setAttribute('aria-pressed',String(!!(chosen&&test.running)));
      $(key).textContent=!chosen?name:test.running?'Pause du test':
        test.time>=test.duration?'Rejouer le test':'Reprendre le test';
    }
  }
  function stopMotion(){
    stopReach();
    test=undefined;
    playback();
  }
  function poseAt(time){
    const pose=test?.hand?sampleHand(time):sampleMobilite(time);
    delete state.digits;
    state.squeeze=pose.squeeze??0;
    state.pinch=pose.pinch??0;
    for(const key of joints)state[key]=pose[key];
    if(panel.open)showPose();
  }
  function resetPose(){
    stopMotion();
    poseAt(0);
    change();
  }
  function startReach(){
    if(state.tool)return;
    stopMotion();
    cycle={start:last,from:state.reach};
    $('mobility').setAttribute('aria-pressed','true');
    $('mobility').textContent='Garder cette pose';
    frame('reach');
    resume();change();reveal();
  }
  function startMobilite(hand=false){
    if(state.tool)selectTool(null);
    stopReach();
    test={time:0,running:true,last,hand,duration:hand?handDuration:length};
    poseAt(0);
    playback();
    frame(hand?'hand':'articulations');
    resume();change();reveal();
  }
  $('articulations').onclick=()=>toggleTest(false);
  $('grip').onclick=()=>toggleTest(true);
  function toggleTest(hand){
    if(!test||test.hand!==hand||test.time>=test.duration){startMobilite(hand);return;}
    test.running=!test.running;
    test.last=last;
    playback();
    if(test.running){resume();reveal();}
    change();
  };
  $('instant').oninput=()=>{
    test.running=false;
    test.time=$('instant').valueAsNumber;
    poseAt(test.time);
    playback();change();
  };
  $('hand-settings').onclick=()=>{
    $('digits').hidden=!$('digits').hidden;
    $('hand-settings').setAttribute('aria-expanded',String(!$('digits').hidden));
    showPose();
  };
  $('settings').onclick=()=>{
    $('manual').hidden=!$('manual').hidden;
    $('settings').setAttribute('aria-expanded',String(!$('manual').hidden));
    if(!$('manual').hidden)showPose();
  };
  $('side').onchange=()=>{
    state.side=$('side').value;
    change();
  };
  $('neutral').onclick=resetPose;
  $('mobility').onclick=()=>cycle?stopReach():startReach();
  for(const key of [...joints,'pinch','squeeze',...digits])$(key).oninput=()=>{
    stopMotion();
    const value=$(key).valueAsNumber/100;
    if(digits.includes(key))state.digits={...state.digits,[key]:value};
    else state[key]=value;
    if(key==='squeeze'){
      delete state.digits;
      state.fingers=state.pinch=0;
    }else if(key==='fingers'||key==='pinch'||digits.includes(key))state.squeeze=0;
    if(key==='fingers')delete state.digits;
    showPose();change();
  };
  $('mass').oninput=()=>{
    state.massKg=$('mass').valueAsNumber;
    shadow.querySelector('output[for=mass]').textContent=String(state.massKg).replace('.',',')+' kg';
    change();
  };
  function showTool(){
    $('charge').style.display=state.tool==='weight'?'block':'none';
    for(const b of shadow.querySelectorAll('[data-tool]'))b.setAttribute('aria-pressed',String((state.tool??'')===b.dataset.tool));
    $('actions').style.display=state.tool?'flex':'none';
    $('power').hidden=state.tool!=='lamp';
    $('lift').textContent=raised?'Baisser':'Lever';
    $('power').textContent=state.power?'Éteindre':'Allumer';
    $('power').disabled=!raised;
    resume();
    change();
  }
  function selectTool(tool){
    state.tool=tool;
    state.massKg=tool==='weight'?$('mass').valueAsNumber:undefined;
    raised=state.power=!!tool;
    resetPose();
    $('mobility').disabled=$('reach').disabled=raised;
    if(!raised)state.lift=0;
    showTool();
    if(raised)frame(state.tool);
    reveal();
  }
  for(const b of shadow.querySelectorAll('[data-tool]'))b.onclick=()=>selectTool(b.dataset.tool||null);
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
    if(test)test.last=undefined;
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
    if(test?.running&&!paused){
      test.time+=Math.max(0,seconds-(test.last??seconds));
      test.last=seconds;
      if(test.time>=test.duration){
        if($('loop').checked)test.time%=test.duration;
        else{test.time=test.duration;test.running=false;playback();}
      }
      poseAt(test.time);
    }
    if(cycle){
      cycle.start??=seconds;
      const t=Math.max(0,seconds-cycle.start);
      state.reach=t<2.2?cycle.from+(1-cycle.from)*smooth(t/2.2):
        1-smooth(Math.min(1,Math.max(0,t-2.85)/2.45));
      showJoint('reach');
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
    state.lift=Math.max(0,Math.min(1,state.lift+(raised?dt:-dt)/(.74+.05*(state.massKg??0))));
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
  return {host,sample,pause,stop,startSequence,startReach,startMobilite,resetPose,dispose(){stop();host.remove();}};
}
