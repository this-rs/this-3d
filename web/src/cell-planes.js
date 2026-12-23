// A plane in a cube of side one: how much of the cube is behind it, where it
// lies when so much is, and where the middle of what it shows there is. In
// closed form, by the corner that it cuts (Scardovelli and Zaleski 2000), told
// so that no normal, however it leans, costs digits. Sums, products, quotients
// and square roots only.

// `low ≤ mid ≤ top` are the shares of its normal, one in all; `x`, up to a half, how far along it. The corner that it cuts off,
// less what of that is out of the cube.
function corner(low,mid,top,x){
  if(x<low)return x*x*x/(6*low*mid*top);
  const both=low+mid;
  if(x>=both)return (2*x-both)/(2*top);
  let v=(3*x*(x-low)+low*low)/(6*mid*top);
  if(x>mid){const y=x-mid;v-=y*y*y/(6*low*mid*top);}
  if(x>top){const y=x-top;v-=y*y*y/(6*low*mid*top);}
  return v;
}
// The parts of a normal from the least to the most, as shares of their sum, which comes last.
const parts=new Float64Array(4);
function inOrder(a,b,c){
  let low=a<b?a:b, top=a<b?b:a, mid=c;
  if(c<low){mid=low;low=c;}else if(c>top){mid=top;top=c;}
  const sum=a+b+c;
  low/=sum;
  parts[0]=low<1e-60?0:low;parts[1]=mid/sum;parts[2]=top/sum;parts[3]=sum;
}
/** How much of a cube of side one lies behind a plane: `a`, `b`, `c`, none below nothing, are its normal, `d` how far along it. */
export function behindPlane(a,b,c,d){
  if(d<=0)return 0;
  if(d>=a+b+c)return 1;
  inOrder(a,b,c);
  const x=d/parts[3];
  return x>.5?1-corner(parts[0],parts[1],parts[2],1-x):corner(parts[0],parts[1],parts[2],x);
}
/** The other way round: how far along its normal the plane lies that has `share` of the cube behind it. */
export function planeFor(a,b,c,share){
  inOrder(a,b,c);
  const low=parts[0], mid=parts[1], top=parts[2], sum=parts[3], far=share>.5, v=far?1-share:share, both=low+mid;
  let x;
  if(v<=0)x=0;
  else if(both<=.5&&v>=both/(2*top))x=v*top+both/2;
  else{
    const first=low*low/(6*mid*top), second=first+(mid-low)/(2*top);
    if(v>=first&&v<=second)x=(low+Math.sqrt(Math.max(0,8*mid*top*v-low*low/3)))/2;
    else if(v<first){
      // The cube root, from above.
      const cube=6*low*mid*top*v;
      x=low;
      while(cube<x*x*x/8)x/=2;
      for(let turn=0;turn<8;turn++){const next=(2*x+cube/(x*x))/3;if(!(next<x))break;x=next;}
    }else{
      // The share grows ever faster up to the middle: Newton comes down on it from there.
      x=both<.5?both:.5;
      for(let turn=0;turn<12;turn++){
        const y=x-mid, z=x-top;
        let slope=(2*x-low)/(2*mid*top);
        if(y>0)slope-=y*y/(2*low*mid*top);
        if(z>0)slope-=z*z/(2*low*mid*top);
        const next=x-(corner(low,mid,top,x)-v)/slope;
        if(!(next<x))break;
        x=next;
      }
    }
  }
  return sum*(far?1-x:x);
}
// What of a square of side one has `low a + mid b` under q: its surface, and the sums of a and of b over it.
const square=new Float64Array(3);
function under(low,mid,q){
  if(q<=0){square[0]=square[1]=square[2]=0;return;}
  if(q>=low+mid){square[0]=1;square[1]=square[2]=.5;return;}
  if(q<low){const s=q*q/(2*low*mid);square[0]=s;square[1]=s*q/(3*low);square[2]=s*q/(3*mid);return;}
  if(q<=mid){square[0]=(q-low/2)/mid;square[1]=(q/2-low/3)/mid;square[2]=(q*q-q*low+low*low/3)/(2*mid*mid);return;}
  const r=low+mid-q, s=r*r/(2*low*mid);
  square[0]=1-s;square[1]=.5-s*(1-r/(3*low));square[2]=.5-s*(1-r/(3*mid));
}
/** The middle of what the plane of `planeFor` shows in the cube, axis by axis, into `middle`; and how large that is. */
export function planeMiddle(a,b,c,share,middle){
  const far=share>.5, d=planeFor(a,b,c,far?1-share:share), low=parts[0], mid=parts[1], top=parts[2], x=d/parts[3];
  under(low,mid,x);
  let area=square[0], p=square[1], q=square[2];
  if(x>top){under(low,mid,x-top);area-=square[0];p-=square[1];q-=square[2];}
  let one=.5, two=.5, three=.5;
  if(area>0){one=p/area;two=q/area;three=(x-low*one-mid*two)/top;}
  if(far){one=1-one;two=1-two;three=1-three;}
  // Back to the axes that these were.
  const last=c>=a&&c>=b?2:b>=a?1:0, first=last===2?(a<=b?0:1):last===1?(a<=c?0:2):(b<=c?1:2);
  middle[first]=one;middle[last]=three;middle[3-first-last]=two;
  return area*Math.sqrt(a*a+b*b+c*c)/(top*parts[3]);
}
