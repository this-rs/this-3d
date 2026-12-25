import bytes from '../../build/meridian.js';

let module;
export function createMechanics(){
  module??=new WebAssembly.Module(bytes);
  const w=new WebAssembly.Instance(module).exports;
  const rate=w.frequency();
  let step=0,remainder=0,live=false;
  function reset(){
    w.reset();
    w.wind(.75);
    step=remainder=0;
    live=false;
  }
  reset();

  function state(){
    return {
      live,escape:w.value(0),balance:w.value(1),lever:w.value(2),
      beats:w.value(3),wind:w.value(4),energy:w.value(5)*1e6,
      speed:w.value(6),brake:!!w.value(7),stopped:!!w.value(8),locked:!!w.value(9)
    };
  }
  return {
    state,
    // The film replays the same initial conditions, even when scrubbing.
    // In the workshop the camera never sets mechanical time.
    sample(tick){
      if(!live){
        const target=Math.round(tick*rate/60);
        if(!Number.isSafeInteger(target)||target<0||target>12*rate)
          throw RangeError('Outside the 12-second sequence');
        if(target<step)reset();
        w.advance(target-step);
        step=target;
      }
      return state();
    },
    control(action){
      switch(action){
        case 'reset':return reset();
        case 'run':break;
        case 'wind':w.wind(.25);break;
        case 'brake':w.brake(!w.value(7));break;
        case 'empty':w.empty();break;
        default:throw RangeError('Unknown watch control');
      }
      live=true;
    },
    advance(seconds){
      if(!live)return;
      if(!Number.isFinite(seconds)||seconds<0)throw RangeError('Invalid elapsed time');
      // Preserve partial steps across animation frames. Stop consuming long
      // gaps once the movement has reached a fixed point.
      const total=seconds*rate+remainder;
      let count=Math.floor(total+1e-9);
      if(!Number.isSafeInteger(count))throw RangeError('Elapsed time too large');
      remainder=total-count;
      while(count>0&&!w.value(8)){
        const n=Math.min(count,rate);
        w.advance(n);
        count-=n;
      }
    }
  };
}
