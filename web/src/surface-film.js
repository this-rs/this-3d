// A two-reservoir thin film model. Patch areas are m², layer depths are
// mm (= kg/m² for fresh water) and all stored / exchanged amounts are kg.
// Rates in s^-1 are tunable material estimates, not measured fabric data.
// Retained moisture decays on a slower scale than the mobile film.
// At rest the late drying half-lives are about 45 s for neoprene,
// 2 min for the shell and 3 min for the thicker woven trousers.
export const finishes={
  skin:     {coat:.097,pores:0,   uptake:0,   drain:3.3, seep:0,   dry:0},
  neoprene: {coat:.100,pores:.008,uptake:.87, drain:3.8, seep:.14, dry:.0155},
  shell:    {coat:.083,pores:.16, uptake:.96, drain:2.2, seep:.24, dry:.0058},
  fabric:   {coat:.075,pores:.39, uptake:.72, drain:1.55,seep:.16, dry:.0038},
  boot:     {coat:.088,pores:.056,uptake:.5,  drain:2.7, seep:.12, dry:.0075},
};

export function createSurfaceFilm({areas,edges}){
  const n=areas.length;
  const layer=()=>new Float64Array(n);
  const free=layer(),bound=layer(),feed=layer(),lost=layer(),flux=layer();
  // Approximate a patch's width by sqrt(area). A seam can carry flow
  // over at most the narrower width, relative to the supplying patch.
  const paths=Array.from({length:n},()=>[]);
  function connect(i,j){
    paths[i].push({to:j,width:Math.min(1,Math.sqrt(areas[j]/areas[i])),weight:0});
  }
  for(const [a,b] of edges){connect(a,b);connect(b,a);}
  // Fixed accumulation order even when the mesh lists edges backwards.
  for(const links of paths)links.sort((a,b)=>a.to-b.to);
  let carried=0,active=false;
  function reset(){
    for(const a of [free,bound,feed,lost,flux])a.fill(0);
    carried=0;active=false;
  }
  function advance({dt,positions,immersed,motion,materials,airSpeed=0}){
    feed.fill(0);
    lost.fill(0);
    for(let i=0;i<n;i++){
      const m=materials[i],a=areas[i],cap=a*m.pores;
      const uptake=-Math.expm1(-dt*m.uptake);
      if(immersed[i]){
        free[i]=a*m.coat;
        bound[i]+=(cap-bound[i])*uptake;
        flux[i]=0;
        continue;
      }
      // In air only capillary water is held against gravity. Excess
      // pore water seeps out. Prevent a patch from reabsorbing its own
      // seepage every other step, which would bias slow idle updates.
      const excess=bound[i]-.48*cap;
      const wick=Math.min(free[i],Math.max(0,-excess),(cap-bound[i])*uptake);
      const squeeze=Math.min(3,motion[i])*Math.min(1,Math.max(0,free[i]/(a*m.coat)*10-1));
      const seep=Math.max(0,excess)*(-Math.expm1(-dt*m.seep*(1+squeeze)));
      // Movement ventilates a wet surface, even after it stops dripping.
      const ventilation=1+.14*Math.min(3,Math.max(0,airSpeed));
      bound[i]=(bound[i]+wick-seep)*Math.exp(-dt*m.dry*ventilation);
      free[i]+=seep-wick;
      const drainage=free[i]*(-Math.expm1(-dt*(m.drain+.87*squeeze)));
      free[i]-=drainage;
      flux[i]=drainage/Math.max(1e-10,dt*a*m.coat);
      if(!drainage)continue;
      // Gravity acts along each downhill seam. One shared budget keeps
      // branching elbows and hips from draining the same water twice.
      const links=paths[i],p=3*i;
      let total=0;
      for(let k=0;k<links.length;k++){
        const link=links[k],q=3*link.to;
        const dy=positions[p+1]-positions[q+1];
        if(dy<=0){link.weight=0;continue;}
        const dx=positions[p]-positions[q],dz=positions[p+2]-positions[q+2];
        link.weight=link.width*dy/Math.max(.05,Math.hypot(dx,dy,dz));
        total+=link.weight;
      }
      const scale=drainage*.87/Math.max(1,total);
      for(let k=0;k<links.length;k++){
        const link=links[k];
        feed[link.to]+=scale*link.weight;
      }
      lost[i]=drainage-scale*total;
    }
    // A transfer is applied exactly once, regardless of iteration order.
    // Water flowing back onto an immersed area returns to the reservoir.
    carried=0;active=false;
    for(let i=0;i<n;i++)if(!immersed[i]){
      free[i]+=feed[i];
      carried+=free[i]+bound[i];
      if(free[i]>areas[i]*.0009)active=true;
    }
  }
  return {advance,reset,free,bound,lost,flux,get carried(){return carried;},get active(){return active;}};
}
