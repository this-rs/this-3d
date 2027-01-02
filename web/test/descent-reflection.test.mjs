import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {lakeSurface,lakeOptics} from '../examples/descent/wake-surface.js';
import {fov} from '../examples/descent/site.js';

// Read the actual packed wave amplitudes and cutoffs sent to the GPU.
// The unmodulated spatial frequency follows independently from dispersion.
test('the reflected gravity waves retain the near field and lose unresolved slope energy before Nyquist',()=>{
  const waves=[];
  const [,low,high]=lakeSurface.match(/1\.-smoothstep\(([.\d]+),([.\d]+),radiansPerPixel\)/).map(Number);
  for(const [,coefficients] of lakeSurface.matchAll(/gravityWaves\(p,(.*?)\)(?=\+|;)/g)){
    const [,,amplitude,bounds,,omega]=[...coefficients.matchAll(/vec4\(([^)]+)\)/g)]
      .map(([,row])=>row.split(',').map(Number));
    for(let i=0;i<4;i++){
      const k=omega[i]**2/9.81;
      // The phase gradient is affine in the bend derivative. Its norm
      // reaches its maximum at one of the two ends of the interval.
      for(const turn of [-6*1.36,6*1.36])
        ok(bounds[i]>=k*Math.hypot(1+.025*turn,.033*turn));
      waves.push({bound:bounds[i],energy:(amplitude[i]*k)**2});
    }
  }
  equal(waves.length,8);
  ok(low>0 && low<high && high<=Math.PI);
  function slopeRatio(metres,height){
    const focal=height*.5/Math.tan(fov*Math.PI/360);
    // Horizontal eye, 4 m above the water, centre column. Differentiate
    // distance = eyeHeight * focal / pixelsBelowHorizon.
    const span=metres**2/(4*focal);
    let filtered=0,total=0;
    for(const {bound,energy} of waves){
      const t=Math.max(0,Math.min(1,(span*bound-low)/(high-low)));
      filtered+=energy*(1-t*t*(3-2*t))**2;
      total+=energy;
    }
    return Math.sqrt(filtered/total);
  }
  equal(slopeRatio(12,540),1);
  ok(slopeRatio(25,540)>.9);
  ok(slopeRatio(60,540)<.15);
  equal(slopeRatio(80,540),0);
  ok(slopeRatio(60,1080)>.45);
});

test('the mirror filter retains constant light and suppresses a narrow ridge across subtexel phases',()=>{
  const radius=Number(lakeOptics.match(/spread=min\(([.\d]+)\*texel/)[1]);
  const [,centre,side]=lakeOptics.match(/bank=([.\d]+)\*bank\+([.\d]+)\*\(bankTap/).map(Number);
  const [,start,end]=lakeOptics.match(/smoothstep\(([.\d]+)\*texel,([.\d]+)\*texel,room\)/).map(Number);
  // The biased central ray already covers a bilinear footprint. Extra
  // taps must stay off clipped terrain for every subpixel pitch.
  for(let room=0;room<=6;room+=1/64){
    const t=Math.max(0,Math.min(1,(room-start)/(end-start)));
    const spread=radius*t*t*(3-2*t);
    if(room<=2)equal(spread,0);
    else ok(room-spread>=2);
    if(room>=5)equal(spread,radius);
  }
  // One bright row every 3 or 4 texels. These rows formerly aligned
  // with all three taps, making an isolated ridge appear or vanish.
  for(const period of [1,3,4]){
    const row=i=>i%period===0 ? 1 : 0;
    const light=y=>{
      const i=Math.floor(y),t=y-i;
      return row(i)*(1-t)+row(i+1)*t;
    };
    let low=1,high=0;
    for(let i=0;i<=128;i++){
      const y=period*i/128;
      const value=centre*light(y)+side*(light(y-radius)+light(y+radius));
      low=Math.min(low,value);
      high=Math.max(high,value);
    }
    if(period===1)equal(low,1);
    else {
      ok(low>0);
      ok(high-low<.36);
    }
  }
});
