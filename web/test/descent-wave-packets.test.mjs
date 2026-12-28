import {test} from 'node:test';
import {ok} from 'node:assert/strict';
import {createLake,rainPacket} from '../examples/descent/wake-surface.js';

// Free water without a body wake. Keep a margin around the 64 m window
// so translating it by three wave periods never wraps to the other side.
function survey(time,x,z){
  const lake=createLake({sample:()=>({wave:0,slopeX:0,slopeZ:0})});
  lake.time=time;
  const n=256,step=.5,h=new Float64Array(n*n),sx=h.slice(),sz=h.slice();
  let hh=0,ss=0;
  for(let k=0;k<h.length;k++){
    const a=lake.sample(x+(k%n)*step,z+Math.floor(k/n)*step);
    h[k]=a.wave;
    sx[k]=a.slopeX;
    sz[k]=a.slopeZ;
    hh+=h[k]**2;
    ss+=sx[k]**2+sz[k]**2;
  }
  // The slope dot product measures actual reflection directions, which
  // can keep a strong repeat even if the heights have decorrelated.
  function correlation(offset){
    let aa=0,ab=0,bb=0,uu=0,uv=0,vv=0;
    for(let row=64;row<192;row+=2)for(let i=row*n+64;i<row*n+192;i+=2){
      const j=i+offset;
      aa+=h[i]*h[i];
      ab+=h[i]*h[j];
      bb+=h[j]*h[j];
      uu+=sx[i]*sx[i]+sz[i]*sz[i];
      uv+=sx[i]*sx[j]+sz[i]*sz[j];
      vv+=sx[j]*sx[j]+sz[j]*sz[j];
    }
    return [ab/Math.sqrt(aa*bb),uv/Math.sqrt(uu*vv)];
  }
  // A single neighbour should often agree. Search all directions for
  // entire rows that repeat at one, two AND three times the same offset.
  let height=0,slope=0;
  for(let v=0;v<=18;v++)for(let u=-18;u<=18;u++){
    const distance=step*Math.hypot(u,v);
    if(distance<4||distance>9)continue;
    let a=0,b=0;
    for(let i=1;i<=3;i++){
      const [wave,normal]=correlation(i*(u+v*n));
      a+=wave;
      b+=normal;
    }
    height=Math.max(height,a/3);
    slope=Math.max(slope,b/3);
  }
  return {height,slope,rms:Math.sqrt(hh/h.length),tilt:Math.sqrt(ss/h.length),
    neighbours:[correlation(1),correlation(n)]};
}

test('wind waves form locally coherent packets without rows of repeated crests',()=>{
  for(const [t,x,z] of [[0,-64,-110],[18.73,-10,150],[29.2,70,-460]]){
    const {height,slope,rms,tilt,neighbours}=survey(t,x,z);
    // Flattening the lake or introducing fine noise would also remove
    // correlations. Retain the swell and its half-metre continuity.
    ok(rms>.009&&rms<.018,'RMS elevation in metres '+rms);
    ok(tilt>.013&&tilt<.032,'RMS slope '+tilt);
    for(const [wave,normal] of neighbours){
      ok(wave>.65&&normal>.38,'neighbouring waves lost coherence');
    }
    ok(height<.55,'repeated crest heights '+height);
    ok(slope<.35,'repeated reflection slopes '+slope);
  }
});

test('rain packet phases wrap seamlessly and their support fits four neighbouring anchors',()=>{
  const {pitch,period,clock,short,long}=rainPacket;
  ok(Number.isInteger(clock/period));
  for(let i=0;i<=100;i++){
    const wavelength=short+(long-short)*i/100;
    const k=2*Math.PI/wavelength,tension=.000073*k*k;
    const omega=Math.sqrt(k*(9.81+tension));
    const group=(9.81+3*tension)/(2*omega);
    // Farthest front plus taper, with the largest random offset.
    ok(group*period+.043<.18&&.18+.3*pitch<pitch);
    // At 60 Hz even the shortest carrier moves less than half a cycle.
    ok(omega/60<Math.PI);
  }
});
