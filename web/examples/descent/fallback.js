import {startRelay} from './webgl-relay.js';
import {startSoftwareFlight} from './software-flight.js';
import {explanation,showRecording} from './render-support.js';
import {worldFrame} from './world.js';

// Only included by the compatibility bundles.
export function fallback(error,site,destination,showError,instant){
  const $=q=>document.querySelector(q),status=$('#status');
  try{
    if(typeof __NADIR_WEBGL_ONLY__!=='undefined'&&__NADIR_WEBGL_ONLY__){
      const http=/^https?:$/.test(location.protocol);
      if(http&&new URLSearchParams(location.search).get('rendu')!=='local'){
        startRelay(site,destination,pose=>startSoftwareFlight(error,worldFrame(pose.lat,pose.lon),pose,instant),explanation(error));
        return;
      }
      // A file or an explicitly local URL cannot silently replace the
      // requested 3D scene with the simplified rasterizer.
      const offer=document.createElement('button');
      offer.textContent='Vue simplifiée (Canvas)';
      offer.onclick=()=>{
        if(!startSoftwareFlight(error,site,undefined,instant))offer.disabled=true;
      };
      status.querySelector('.actions').append(offer);
      if(http){
        const remote=document.createElement('button');
        remote.textContent='Utiliser WebGL 2 à distance';
        remote.onclick=()=>{
          const url=new URL(location.href);
          url.searchParams.delete('rendu');
          location.replace(url);
        };
        status.querySelector('.actions').append(remote);
      }
    }else if(startSoftwareFlight(error,site,undefined,instant))return;
  }catch(reason){console.error(reason);}
  showError(error);
  // A poster can load even with preload="none". Keep both media files
  // dormant until the live renderer is unavailable.
  const template=status.querySelector('template');
  if(!template.content.querySelector('video[data-recording]')){
    status.querySelector('h1').textContent='Nadir · WebGL 2 indisponible sur cet appareil';
    if(status.querySelector('.actions').childElementCount>2)
      $('#video-note').textContent='La vue Canvas simplifie le paysage et ne montre ni les personnages ni la plongée.';
    return;
  }
  template.replaceWith(template.content);
  const video=$('#weather-demo'),compare=$('#compare-weather'),panel=$('#comparison');
  const chapters=status.querySelectorAll('[data-start]');
  const note=$('#video-note'),replay=$('#replay-rate'),slider=$('#compare-seek');
  function highlight(){
    const crossing=video.currentTime>=Number(chapters[1].dataset.start);
    chapters[0].ariaPressed=String(panel.hidden&&!crossing);
    chapters[1].ariaPressed=String(panel.hidden&&crossing);
    compare.ariaPressed=String(!panel.hidden);
  }
  video.ontimeupdate=highlight;
  for(const button of chapters)button.onclick=()=>{
    panel.hidden=true;
    replay.parentElement.hidden=false;
    video.currentTime=Number(button.dataset.start);
    showRecording(video,note,false);
    highlight();
  };
  compare.onclick=()=>{
    video.pause();
    video.hidden=replay.parentElement.hidden=true;
    panel.hidden=false;
    note.textContent='Glisse sur les images pour comparer le passage des nuages à caméra fixe.';
    highlight();
  };
  slider.oninput=()=>panel.style.setProperty('--split',slider.valueAsNumber/10+'%');
  replay.onchange=()=>{video.playbackRate=Number(replay.value);};
  $('#weather-start').src=video.poster;
  // The inert template has its own document. Associate the media with
  // the active page only after adopting the controls into that page.
  if(video.canPlayType('video/mp4; codecs="avc1.64001E"')){
    video.src=video.dataset.recording;
    video.removeAttribute('data-recording');
    showRecording(video,note,globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }else{
    for(const button of chapters)button.hidden=true;
    compare.click();
  }
}
