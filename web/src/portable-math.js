// Exponentials, logarithms, powers and sines that end on the same bit in every
// engine and in the native twin (`crates/liquid/src/math.rs`): what the system
// or the browser has does not. Good to a few units in the last place.

const LN2_HIGH=0.6931471803691238, LN2_LOW=1.9082149292705877e-10;
const QUARTER_HIGH=1.5707963267341256, QUARTER_LOW=6.077100506506192e-11;
const wide=new Float64Array(1), words=new Uint32Array(wide.buffer), HIGH=(()=>{wide[0]=1;return words[1]===0?0:1;})();
// 2 to a whole power.
function twoTo(n){
  let left=Math.abs(n), base=n<0?.5:2, result=1;
  while(left>0){if(left%2===1)result*=base;base*=base;left=Math.floor(left/2);}
  return result;
}

export function exponential(x){
  if(x>709.7)return Infinity;
  if(x<-745)return 0;
  const n=Math.floor(x/Math.LN2+.5), r=x-n*LN2_HIGH-n*LN2_LOW;
  let y=1;
  for(let k=14;k>0;k--)y=1+r*y/k;
  // In two goes, so that what is nearly nothing is not nothing.
  const half=Math.floor(n/2);
  return y*twoTo(half)*twoTo(n-half);
}
/** Of what is above nothing. */
export function logarithm(x){
  let e=0;
  if(x<2.2250738585072014e-308){x*=18014398509481984;e=-54;}
  wide[0]=x;
  e+=(words[HIGH]>>>20)-1023;words[HIGH]=(words[HIGH]&0xfffff)|0x3ff00000;
  let m=wide[0];
  if(m>1.4142135623730951){m/=2;e++;}
  const s=(m-1)/(m+1), z=s*s;
  let y=0;
  for(let k=13;k>=0;k--)y=1/(2*k+1)+z*y;
  return e*LN2_LOW+2*s*y+e*LN2_HIGH;
}
/** Of what is not below nothing. */
export const power=(x,y)=>y===0?1:x===0?0:exponential(y*logarithm(x));
function turn(x,quarter){
  const k=Math.floor(x/(Math.PI/2)+.5), r=x-k*QUARTER_HIGH-k*QUARTER_LOW, z=r*r, which=(((k+quarter)%4)+4)%4;
  let y=1;
  if(which%2===0){for(let i=9;i>0;i--)y=1-z*y/((2*i)*(2*i+1));y*=r;}
  else for(let i=9;i>0;i--)y=1-z*y/((2*i-1)*(2*i));
  return which<2?y:-y;
}
/** Of an angle in radians, up to some thousands of them. */
export const sine=x=>turn(x,0);
export const cosine=x=>turn(x,1);
