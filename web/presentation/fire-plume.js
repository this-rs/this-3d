// A small, emitter-local transport model for wood fire detail. Heat controls
// the upward drift of the next parcel, and counter-rotating eddies entrain
// air. There is no chemical or world-space feedback. These normalized tracers
// are for rendering and cannot be interpreted as temperatures or emissions.
const nx=28, ny=36, nz=28, plane=nx*ny, hz=24;
const spacing=2.64/nx, rise=3.04/ny, lateral=1/(spacing*hz);
const clamp=v=>Math.max(0,Math.min(1,v));
const byte=v=>Math.round(255*clamp(v));
const jetSeeds=[
  // x, z, two widths, pulse frequency, phase
  [-.58,.12,.19,.16,6.1,2.1],[-.24,.41,.26,.148,9.3,.3],
  [.26,.31,.25,.17,5.4,1.4],[.62,-.09,.17,.19,7.3,4.6],
  [.16,-.30,.26,.235,8.5,2.8],[-.39,-.27,.214,.19,5.2,.6],
  [-.09,-.03,.20,.21,6.4,5.5],
];

// Sample the two layers immediately below the destination. 'i' is the
// left, near corner of the higher of the two, y increases by nx.
function sample(a,i,x,y,z){
  const k=i+plane, j=i-nx, l=k-nx;
  const u=(1-x)*a[i]+x*a[i+1], v=(1-x)*a[k]+x*a[k+1];
  const w=(1-x)*a[j]+x*a[j+1], q=(1-x)*a[l]+x*a[l+1];
  return (1-y)*((1-z)*u+z*v)+y*((1-z)*w+z*q);
}

/**
 * Uniform cell centres, x,z in [-1.32,1.32], y in [0,3.04]. A fixed RGBA8
 * buffer, x fastest. R = heat, G/B = horizontal velocity biased by 128
 * (100 units per scene unit/s), A = slower cooling tracer for the wake.
 * Call advance with absolute nonnegative seconds before the first upload.
 * It returns false for a repeated timestamp. The emitter has a pre-roll so
 * the first frame and a seek both show a fire that is already burning.
 */
export function createPlume(){
  const size=plane*nz;
  const hot=new Float32Array(size), wake=new Float32Array(size);
  const xsin=new Float32Array(nx), xcos=new Float32Array(nx);
  const zsin=new Float32Array(nz), zcos=new Float32Array(nz);
  const sources=jetSeeds.map(()=>new Float32Array(5));
  const data=new Uint8Array(4*size);
  let current=new Uint8Array(data.length), next=new Uint8Array(data.length);
  let tick=-Infinity, last=-1;

  function step(at,rows,pack){
    const t=at/hz;
    for(let i=0;i<jetSeeds.length;i++){
      const [x,z,r,s,w,p]=jetSeeds[i], jet=sources[i];
      const f=t*w+p;
      jet[0]=x+.066*Math.sin(.63*f+p);
      jet[1]=z+.056*Math.sin(.84*f);
      jet[2]=1/(r*(1+.18*Math.cos(f)));
      jet[3]=1/(s*(1+.2*Math.sin(f*.84)));
      jet[4]=.92+.34*Math.sin(f)+.17*Math.sin(1.71*f+p);
    }
    // Separable stream functions in xy and zy. Evaluate the repeating
    // parts once per row rather than computing trigonometry per cell.
    for(let i=0;i<nx;i++){
      const d=(i+.5-nx*.5)*spacing;
      xsin[i]=Math.sin(9*d+.94*t);
      xcos[i]=Math.cos(9*d+.94*t);
      zsin[i]=Math.sin(11*d-1.17*t);
      zcos[i]=Math.cos(11*d-1.17*t);
    }
    // Backtrace at least one layer per tick. Reading only lower rows
    // permits in-place transport from top to bottom across all z slices.
    for(let y=rows-1;y>=2;y--){
      const height=(y+.5)*rise;
      const windX=.45*Math.sin(height*5.7-t*9.3)+.19*Math.sin(height*11.4-t*18.1);
      const windZ=.46*Math.cos(height*4.3-t*8.6)+.14*Math.sin(height*9.6-t*17.6);
      const curlX=.62*Math.cos(height*8.1-t*15.3);
      const curlZ=.55*Math.cos(height*10.6-t*19.7);
      const liftX=-.62*(9/8.1)*Math.sin(height*8.1-t*15.3);
      const liftZ=-.55*(11/10.6)*Math.sin(height*10.6-t*19.7);
      const cooling=.978-.09*clamp((height-1.2)/1.2);
      const fade=clamp((ny-1-y)*.2);
      for(let z=0;z<nz;z++){
        const pz=(z+.5-nz*.5)*spacing;
        const vx=windX+.24*zsin[z];
        const vz=windZ+curlZ*zsin[z]-.46*pz;
        const vy=liftZ*zcos[z];
        for(let x=0,i=y*nx+z*plane;x<nx;x++,i++){
          const px=(x+.5-nx*.5)*spacing;
          const u=vx+curlX*xsin[x]-.46*px;
          const w=vz-.24*xsin[x];
          const up=clamp((1.1*hot[i-nx]+vy+liftX*xcos[x])/(rise*hz));
          const bx=Math.min(nx-1.001,Math.max(0,x-lateral*u));
          const bz=Math.min(nz-1.001,Math.max(0,z-lateral*w));
          const ix=bx|0, iz=bz|0, j=(y-1)*nx+iz*plane+ix;
          const h=sample(hot,j,bx-ix,up,bz-iz)*cooling;
          const a=sample(wake,j,bx-ix,up,bz-iz)*.989;
          hot[i]=h;
          wake[i]=a;
          if(pack){
            const q=4*i;
            next[q]=byte(h*clamp(h*6)*fade);
            next[q+1]=Math.max(0,Math.min(255,Math.round(128+100*u)));
            next[q+2]=Math.max(0,Math.min(255,Math.round(128+100*w)));
            next[q+3]=byte(a*fade);
          }
        }
      }
    }
    for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
      const px=(x+.5-nx*.5)*spacing,pz=(z+.5-nz*.5)*spacing;
      let h=0;
      for(let n=0;n<sources.length;n++){
        const jet=sources[n],dx=(px-jet[0])*jet[2],dz=(pz-jet[1])*jet[3];
        const r=Math.max(0,1-.51*(dx*dx+dz*dz));
        h=Math.max(h,r*r*jet[4]);
      }
      h=Math.min(h,1);
      for(let y=0;y<2;y++){
        const i=x+y*nx+z*plane;
        hot[i]=wake[i]=h;
        if(pack){
          const q=4*i;
          next[q]=next[q+3]=byte(h);
          next[q+1]=next[q+2]=128;
        }
      }
    }
  }

  return {nx,ny,nz,data,
    advance(time){
      if(!Number.isFinite(time)||time<0||time>Number.MAX_SAFE_INTEGER/(hz*2))
        throw new RangeError('Expected nonnegative plume time in seconds');
      if(last===time)return false;
      const frame=time*hz, goal=Math.floor(frame);
      // Transport state is one tick ahead for subframe interpolation.
      // A seek visits only layers that can reach the output by 'goal'.
      // Backtracing by at least one layer bounds the history to ny ticks.
      if(goal!==tick){
        const start=goal<tick ? goal-ny+2 : Math.max(tick+2,goal-ny+2);
        for(let at=start;at<=goal;at++)step(at,ny+at-goal,at===goal);
        const tmp=current;current=next;next=tmp;
        step(goal+1,ny,true);
      }
      tick=goal;
      last=time;
      const frac=frame-goal;
      if(frac===0)data.set(current);
      else for(let i=0;i<data.length;i++)data[i]=current[i]+(next[i]-current[i])*frac+.5;
      return true;
    }
  };
}
