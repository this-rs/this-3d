// A close-up of inclined glass in 1280 × 720 screen coordinates. Time in seconds.
// Pinned spherical caps conserve r³ on contact. Drainage and contact-line
// pinning are visual approximations in pixel units, not an SI fluid solver.
export const dropCapacity=20480;
const W = 1280, H = 720, HZ = 60, REST = 1.16, TURN = -0.65, SWEEP = 69;
// The blade spans the visible glass along radii from its pivot. Each
// eight-pixel strip carries the local collected r³, draining towards the hub.
export const bladePitch=8, bladeStrips=192;
const CELL = 32, STRIDE = Math.ceil(W / CELL) + 4;
const volume = r => r * r * r;
const key = (x,y) => Math.floor(x/CELL) + 2 + STRIDE * (Math.floor(y/CELL) + 2);

export class Rain {
  constructor(seed = 137) {
    this.state = (seed >>> 0) || 137;
    this.angle = REST;
    this.blade = 0;
    this.ticks = this.impacts = 0;
    this.ridge = new Float64Array(bladeStrips);
    this.drained = 0;
    this.drops = [];
    this.films = [];
    this.grid = new Array(STRIDE * (Math.ceil(H/CELL) + 4));
    for (let i=0; i<11500; i++) this.impact();
    this.bead(180+900*this.random(), H*.15, 10.6, 116);
    this.contacts();
    this.nextRun = .65;
  }

  random() {
    let n = this.state;
    n ^= n << 13; n ^= n >>> 17; n ^= n << 5;
    this.state = n >>> 0;
    return this.state / 4294967296;
  }

  bead(x, y, r, vy=0) {
    this.drops.push({x,y,r,vy,seed:this.random(),vx:0,trail:15,test:true,next:null});
  }

  impact() {
    const x = this.random()*W;
    // Broad bands of uneven exposure to rain across the glass.
    let y = this.random()*H;
    if(y>H*.68 && this.random()<.66)y=H*(.49+.15*this.random());
    y += (10*Math.sin(y*.025+x*.011)+8*Math.cos(y*.051-x*.022))*Math.sin(Math.PI*y/H);
    const f = this.random();
    const r = f < .924 ? .69+1.94*this.random()**1.85 :
              f < .993 ? 2.8+1.79*this.random() : 4.65+3.82*this.random();
    this.bead(x,y,r);
  }

  wipe() {
    if (!this.blade) this.blade = 1;
  }

  drain() {
    // At rest the rubber is parked over the scuttle, outside the picture.
    const fraction=this.blade ? .135 : 1;
    for(let i=0;i<this.ridge.length;i++){
      const amount=this.ridge[i]*fraction;
      this.ridge[i]-=amount;
      if(this.blade && i>0)this.ridge[i-1]+=amount;
      else this.drained+=amount;
    }
  }

  step(dt) {
    if (!(dt>0 && Number.isFinite(dt))) return;
    this.ticks += dt*HZ;
    while (this.ticks >= 1-1e-9) {
      this.tick();
      this.ticks--;
    }
  }

  tick() {
    const a = Math.tan(this.angle);
    if (this.blade) {
      this.angle = this.blade === SWEEP ? REST :
        REST + .5*(TURN-REST)*(1-Math.cos(2*Math.PI*this.blade/SWEEP));
      this.blade = this.blade === SWEEP ? 0 : this.blade+1;
    }
    const b = Math.tan(this.angle), lo=Math.min(a,b), hi=Math.max(a,b);
    const swept = p => a!==b && p.x-300>=lo*(1250-p.y) && p.x-300<=hi*(1250-p.y);
    // The thin film behind a moving drop breaks up faster than pinned caps.
    // These are optical traces. Keep them out of the volume/contact solver.
    let remaining=0;
    for (const f of this.films) {
      if (--f.life>0 && !swept(f)) this.films[remaining++]=f;
    }
    this.films.length=remaining;
    let moving = 0;
    for (const d of this.drops) {
      if (swept(d) && (d.r > 3 || d.seed > .023)) {
        const strip=Math.floor(Math.hypot(d.x-300,1250-d.y)/bladePitch);
        if(strip<bladeStrips)this.ridge[strip]+=volume(d.r);
        else this.drained+=volume(d.r);
        d.r = 0;
        continue;
      }
      if (!d.vy) continue;
      moving++;
      d.test = true;
      const phase = 117*d.seed;
      d.vy += (Math.min(420, 26*d.r+70) - d.vy)*.076;
      const drift = .16*Math.sin(d.y*.046+phase) + .11*Math.sin(d.y*.125-phase);
      d.vx += (d.vy*(drift-.018+.17*Math.sin(d.y*.084+phase)) - d.vx)*.34;
      if (d.vy>72) this.films.push({x:d.x,y:d.y,r:d.r*.28,life:66,seed:d.seed});
      d.x += d.vx/HZ;
      d.y += d.vy/HZ;
      if (d.y>H+d.r || d.x< -d.r || d.x>W+d.r) {
        d.r=0;
        continue;
      }
      d.trail -= d.vy/HZ;
      if (d.trail<=0) {
        const r = 1+2.25*this.random();
        this.bead(d.x-d.vx*(d.r+6)/d.vy+3*this.random()-1.5, d.y-d.r-6, r);
        d.r = Math.cbrt(volume(d.r)-volume(r));
        d.trail = 14+26*this.random();
      }
    }
    if(a!==b)this.drain();
    // Surface saturation limits the number of individually visible impacts.
    this.impacts += 2490/HZ * Math.min(1, Math.max(0, (14600-this.drops.length)/2020));
    while (this.impacts>=1) { this.impact(); this.impacts--; }
    this.nextRun -= 1/HZ;
    if (moving<3 && this.nextRun<=0) {
      this.bead(30+(W-60)*this.random(), this.random()*H*.64, 9.2+2.2*this.random(), 32);
      this.nextRun = .59+.81*this.random();
    }
    this.contacts();
  }

  contacts() {
    const grid=this.grid;
    grid.fill(null);
    for (const d of this.drops) {
      if (!d.r) continue;
      const k=key(d.x,d.y);
      d.next=grid[k];
      grid[k]=d;
    }
    for (const d of this.drops) {
      if (!d.r || !d.test) continue;
      d.test=false;
      const k=key(d.x,d.y);
      for (let row=k-STRIDE; row<=k+STRIDE; row+=STRIDE) {
        for (let i=row-1; i<=row+1; i++) {
          for (let p=grid[i]; p; p=p.next) {
            if (!p.r || d===p) continue;
            const dx=p.x-d.x, dy=p.y-d.y;
            if (dx*dx+dy*dy > (d.r+p.r)**2) continue;
            const v=volume(p.r), total=v+volume(d.r);
            if (p.r>d.r) d.seed=p.seed;
            d.x += dx*(v/total);
            d.y += dy*(v/total);
            d.r = Math.cbrt(total);
            d.vy = Math.max(d.vy,p.vy);
            d.vx += (p.vx-d.vx)*(v/total);
            d.test=true;
            p.r=0;
          }
        }
      }
      // Variable release threshold from local contact-angle hysteresis.
      if (!d.vy && d.r>9.9+1.6*d.seed) d.vy=30;
    }
    let n=0;
    for (const d of this.drops) {
      if (d.r) this.drops[n++]=d;
      d.next=null;
    }
    this.drops.length=n;
  }
}

// Renderer input. Keep the CPU simulation in double precision until this
// boundary. The native parity runner checks the actual data sent to WebGL.
export function packGlass(rain,beads,seeds,ridge){
  // A semicircular ridge profile. Quantise width instead of volume to
  // preserve the narrow strands when sampling a linearly filtered R8 map.
  for(let i=0;i<bladeStrips;i++){
    ridge[i]=Math.min(255,Math.round(20*Math.sqrt(rain.ridge[i]/bladePitch)));
  }
  let count=0;
  function put(d,velocity){
    beads[4*count]=d.x;
    beads[4*count+1]=d.y;
    beads[4*count+2]=d.r;
    beads[4*count+3]=velocity;
    seeds[count++]=d.seed;
  }
  // Draw the trails underneath the drops. Negative speed encodes lifetime.
  for(const f of rain.films){
    if(count>=dropCapacity-rain.drops.length)break;
    put(f,-f.life);
  }
  for(const d of rain.drops)put(d,d.vy);
  return count;
}
