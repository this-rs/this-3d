import {capture, tank} from './simulation.mjs';

onmessage = ({data:{kind,n,last}}) => {
  const water = tank(kind,n);
  try {
    for(let i=0;i<=last;i++) {
      if(i) water.advance(.01);
      const frame = capture(water);
      postMessage(frame, [frame.buffer]);
    }
  } finally { water.dispose(); }
};
