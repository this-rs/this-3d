import {hailStage} from './hail-lens.js';

// Independent of the weather clock, so a frozen storm can be inspected.
export function hailPlayback(panel,look,redraw,formats){
  const button=panel.querySelector('button'),seek=panel.querySelector('input');
  const stage=panel.querySelector('strong'),age=panel.querySelector('time'),values=panel.querySelector('span');
  let playing=true,last;
  function play(on){
    playing=on;
    last=undefined;
    button.setAttribute('aria-label',on?'Pause':look.hailProgress===1?'Rejouer':'Lire');
    button.dataset.playing=String(on);
  }
  function reset(){
    look.hailProgress=0;
    play(true);
  }
  reset();
  button.addEventListener('click',()=>{
    if(look.hailProgress===1)reset();
    else play(!playing);
    redraw();
  });
  seek.addEventListener('input',()=>{
    look.hailProgress=seek.valueAsNumber/1000;
    play(false);
    redraw();
  });
  panel.addEventListener('keydown',e=>e.stopPropagation());
  return {
    advance(now){
      if(look.inspectFall!=='hail'||!playing||panel.hidden)return false;
      // Do not skip entire stages during GPU warm-up or tab suspension.
      if(last!==undefined)look.hailProgress=Math.min(1,look.hailProgress+Math.min(250,Math.max(0,now-last))/18000);
      last=now;
      if(look.hailProgress===1)play(false);
      return true;
    },
    show(body){
      if(!body){
        if(!panel.hidden)reset();
        panel.hidden=true;
        return;
      }
      panel.hidden=false;
      const seconds=Math.round(body.time);
      age.textContent=Math.floor(seconds/60)+'∶'+String(seconds%60).padStart(2,'0');
      stage.textContent=hailStage(body);
      values.textContent=formats[0].format(body.altitude)+' m   ·   '+formats[1].format(body.temperature)+' °C   ·   Ø '+formats[2].format(body.diameter*1000)+' mm';
      seek.value=String(Math.round(look.hailProgress*1000));
      seek.style.setProperty('--done',look.hailProgress*100+'%');
      seek.setAttribute('aria-valuetext',age.textContent+' · '+stage.textContent+' · '+values.textContent);
    },
    get active(){return playing&&!panel.hidden;},
  };
}
