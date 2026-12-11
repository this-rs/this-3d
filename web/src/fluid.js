// 2D periodic MAC grid. u(i,j) is the left face, v(i,j) the bottom
// face, and dye(i,j) the cell average. Coordinates and spacing are in metres.
// This is an inviscid toy model: no solid boundaries or two-way body coupling.
const positive = (n, name) => {
  if (!Number.isFinite(n) || n <= 0) throw new RangeError(`${name} must be finite and positive`);
};

export class FluidGrid {
  constructor(width, height, spacing = 1) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 3 || height < 3)
      throw new RangeError('grid dimensions must be integers >= 3');
    positive(spacing, 'spacing');
    this.width = width; this.height = height; this.spacing = spacing;
    this.u = new Float64Array(width * height);
    this.v = new Float64Array(width * height);
    this.dye = new Float64Array(width * height);
  }
  index(x, y) {
    const w = this.width, h = this.height;
    return ((y % h + h) % h) * w + ((x % w + w) % w);
  }
  sample(a, x, y) {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    return (1-fy)*((1-fx)*a[this.index(i,j)] + fx*a[this.index(i+1,j)]) +
      fy*((1-fx)*a[this.index(i,j+1)] + fx*a[this.index(i+1,j+1)]);
  }
  divergence() {
    const out = new Float64Array(this.u.length), h = this.spacing;
    for (let y=0;y<this.height;y++) for (let x=0;x<this.width;x++) {
      const k=this.index(x,y);
      out[k]=(this.u[this.index(x+1,y)]-this.u[k]+this.v[this.index(x,y+1)]-this.v[k])/h;
    }
    return out;
  }
  // Conjugate gradients on -L p = -div(u), then u -= grad(p).
  // Returns an actual divergence residual; callers choose whether it is small enough.
  project({tolerance=1e-8, maxIterations=500} = {}) {
    positive(tolerance, 'tolerance');
    if (!Number.isInteger(maxIterations) || maxIterations < 1) throw new RangeError('maxIterations must be a positive integer');
    const n=this.u.length, h=this.spacing, invh2=1/(h*h), p=new Float64Array(n);
    const r=this.divergence().map(x => -x), d=r.slice(), q=new Float64Array(n);
    let rr=0; for (const x of r) rr+=x*x;
    let iterations=0;
    while (Math.sqrt(rr/n)>tolerance && iterations<maxIterations) {
      let dq=0;
      for (let y=0;y<this.height;y++) for(let x=0;x<this.width;x++) {
        const k=this.index(x,y);
        q[k]=(4*d[k]-d[this.index(x-1,y)]-d[this.index(x+1,y)]-d[this.index(x,y-1)]-d[this.index(x,y+1)])*invh2;
        dq+=d[k]*q[k];
      }
      if (!(dq>0)) break;
      const a=rr/dq; let next=0;
      for(let k=0;k<n;k++){p[k]+=a*d[k]; r[k]-=a*q[k]; next+=r[k]*r[k];}
      const b=next/rr;
      for(let k=0;k<n;k++) d[k]=r[k]+b*d[k];
      rr=next; iterations++;
    }
    for(let y=0;y<this.height;y++) for(let x=0;x<this.width;x++) {
      const k=this.index(x,y);
      this.u[k]-=(p[k]-p[this.index(x-1,y)])/h;
      this.v[k]-=(p[k]-p[this.index(x,y-1)])/h;
    }
    const div=this.divergence(); let sum=0;
    for(const value of div) sum+=value*value;
    return {iterations, divergenceRms:Math.sqrt(sum/n)};
  }
  // Backtrace each staggered face with bilinear velocity interpolation.
  advectVelocity(dt) {
    if (!Number.isFinite(dt) || dt<0) throw new RangeError('dt must be finite and nonnegative');
    const u=this.u.slice(), v=this.v.slice(), s=dt/this.spacing;
    for(let y=0;y<this.height;y++) for(let x=0;x<this.width;x++) {
      const k=this.index(x,y);
      const ux=u[k], uy=this.sample(v,x-.5,y+.5);
      const vx=this.sample(u,x+.5,y-.5), vy=v[k];
      this.u[k]=this.sample(u,x-s*ux,y-s*uy);
      this.v[k]=this.sample(v,x-s*vx,y-s*vy);
    }
  }
  // Conservative donor-cell advection. The CFL bound ensures nonnegative cell
  // averages for nonnegative input, provided the velocity is divergence-free.
  advectDye(dt) {
    if (!Number.isFinite(dt) || dt<0) throw new RangeError('dt must be finite and nonnegative');
    let umax=0,vmax=0;
    for(const v of this.u) umax=Math.max(umax,Math.abs(v));
    for(const v of this.v) vmax=Math.max(vmax,Math.abs(v));
    if(dt*(umax+vmax)/this.spacing > 1+1e-12) throw new RangeError('dye advection CFL exceeds 1');
    const old=this.dye.slice(), next=old.slice(), s=dt/this.spacing;
    for(let y=0;y<this.height;y++) for(let x=0;x<this.width;x++) {
      const k=this.index(x,y), left=this.index(x-1,y), bottom=this.index(x,y-1);
      const fx=s*this.u[k]*(this.u[k]>=0 ? old[left] : old[k]);
      const fy=s*this.v[k]*(this.v[k]>=0 ? old[bottom] : old[k]);
      next[left]-=fx; next[k]+=fx; next[bottom]-=fy; next[k]+=fy;
    }
    this.dye.set(next);
  }
  step(dt, options) {
    // A rejected CFL or projection option must not leave a half-updated grid.
    const u=this.u.slice(), v=this.v.slice();
    try {
      this.advectVelocity(dt);
      const result=this.project(options);
      this.advectDye(dt);
      return result;
    } catch (error) {
      this.u.set(u); this.v.set(v);
      throw error;
    }
  }
}

// 2D force in newtons: incoming velocity = air velocity - body velocity.
// liftCoefficient is signed relative to a 90° CCW turn of incoming velocity.
// Coefficients and reference area are supplied by the caller, not fitted here.
export function aerodynamicForce({airVelocity, bodyVelocity={x:0,y:0}, density, area, liftCoefficient=0, dragCoefficient=0}) {
  for(const [name,n] of Object.entries({density,area,dragCoefficient}))
    if(!Number.isFinite(n) || n<0) throw new RangeError(`${name} must be finite and nonnegative`);
  for(const n of [airVelocity?.x,airVelocity?.y,bodyVelocity?.x,bodyVelocity?.y,liftCoefficient])
    if(!Number.isFinite(n)) throw new RangeError('velocities and lift coefficient must be finite');
  const x=airVelocity.x-bodyVelocity.x, y=airVelocity.y-bodyVelocity.y, speed=Math.hypot(x,y);
  const factor=.5*density*area*speed;
  return {x:factor*(dragCoefficient*x-liftCoefficient*y), y:factor*(dragCoefficient*y+liftCoefficient*x)};
}
