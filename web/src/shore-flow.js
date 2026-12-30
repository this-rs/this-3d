// Local-inertial shallow water on square cells. bed is elevation and
// water is column height, both in metres. u[k], v[k] are the signed
// discharges per unit width (m²/s) across k's +x and +z faces. All cells
// belong to the domain. The exterior is impermeable, with no ghost ring.
// An optional fixed mask selects reservoir cells whose levels are
// prescribed by another solver. Only their shore-facing faces evolve.
export function createShoreFlow(size,dx,fixed=null){
  if(!Number.isInteger(size)||size<2||!Number.isFinite(dx)||dx<=0)
    throw new RangeError('Expected a positive grid spacing and at least two cells');
  const field=()=>new Float32Array(size*size);
  // A tidal step moves less than a nanometre of a centimetre-deep
  // column. Rounding each update to Float32 loses that transport and
  // can leave a persistent current against a closed bank.
  const bed=field(),water=new Float64Array(size*size),u=field(),v=field(),stage=new Float64Array(size*size);
  const prevV=new Float32Array(size);
  const g=9.81;
  // This solver resolves swash, not the deep lake. Below the coupling
  // band limit the accelerated layer, never the stored water volume.
  const layer=.3,c=Math.sqrt(g*layer),maxStep=.57*dx/c;
  const drag=.018,viscosity=1e-6;
  function flux(a,b,q,dt,gravity,budget,drift){
    const l=stage[a],r=stage[b];
    if(l===r&&!q&&!drift)return 0;
    // Hydrostatic reconstruction over the common sill. A dry high
    // neighbour exerts no pressure and is flooded only by overtopping.
    const sill=Math.max(bed[a],bed[b]);
    const left=Math.max(0,l-sill),right=Math.max(0,r-sill);
    const h=Math.min(layer,.5*(left+right));
    if(!h)return 0;
    // Body force changes discharge over the wetted sill (m²/s).
    // Apply drag, donor limits and exchange to the combined flux.
    const trial=q+gravity*h*(l-r)+h*drift;
    const donor=trial>0?Math.min(left,water[a]):Math.min(right,water[b]);
    if(!donor)return 0;
    // Semi-implicit quadratic bed drag and viscous film resistance.
    // The thin tail decelerates continuously without deleting water.
    const h2=h*h;
    const damped=trial*h2/(h2+dt*(drag*Math.abs(trial)+3*viscosity));
    // Reserve at most a quarter of the donor for each outgoing face.
    // Even four simultaneous outflows cannot export more than it owns.
    const limit=budget*donor;
    return Math.max(-limit,Math.min(limit,damped));
  }
  function step(dt,transfer,tide){
    if(!(dt>=0&&Number.isFinite(dt)))throw new RangeError('Expected a finite nonnegative step');
    if(!dt)return;
    const steps=Math.ceil(dt/maxStep),time=dt/steps;
    const east=time*(tide?.east??0),south=time*(tide?.south??0);
    if(!Number.isFinite(east)||!Number.isFinite(south))throw new RangeError('Expected finite tidal acceleration');
    const ratio=time/dx,gravity=g*ratio,budget=.24999/ratio;
    const mix=.27*c*ratio;
    for(let k=0;k<size;k++){
      u[(k+1)*size-1]=0;
      v[water.length-size+k]=0;
    }
    for(let i=0;i<steps;i++){
      for(let k=0;k<water.length;k++)stage[k]=bed[k]+water[k];
      // de Almeida-style local inertia: blend each discharge with
      // its two collinear neighbours to suppress alternating peaks at
      // steep fronts. Read only the old discharges, never smoothed
      // terrain or heights. One row of scratch suffices in scan order.
      for(let j=0,k=0;j<size;j++){
        let prevU=0;
        for(let x=0;x<size;x++,k++){
          const a=u[k],b=v[k];
          if(x+1<size)u[k]=fixed&&fixed[k]&&fixed[k+1]?0:flux(k,k+1,a+mix*(prevU+u[k+1]-2*a),time,gravity,budget,east);
          if(j+1<size)v[k]=fixed&&fixed[k]&&fixed[k+size]?0:flux(k,k+size,b+mix*((j?prevV[x]:0)+v[k+size]-2*b),time,gravity,budget,south);
          prevU=a;
          prevV[x]=b;
        }
      }
      // Exchange the face-integrated amounts before the continuity
      // update, so rejected flow never leaves the donor cell.
      transfer?.(time);
      // A face appears once with each sign, including at a wet/dry front.
      for(let j=0,k=0;j<size;j++)for(let x=0;x<size;x++,k++){
        if(fixed&&fixed[k])continue;
        const incoming=(x?u[k-1]:0)+(j?v[k-size]:0);
        water[k]+=ratio*(incoming-u[k]-v[k]);
      }
    }
  }
  return {bed,water,u,v,step};
}
