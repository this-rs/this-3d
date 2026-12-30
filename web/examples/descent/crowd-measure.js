// Diagnostic only. One full world draw, then synchronous readback of a
// single pixel to include GPU completion. The normal player never stalls
// for this. A fixed animation clock makes consecutive runs comparable.
const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
export async function measureCrowd(view,gl,start,count,driver,walk=false){
  if(walk&&!(start.walkLength>2))throw Error('Missing surveyed path');
  // Stay within the straight strip, even on a short survey. Use the same
  // simulated metre per frame on fast and slow devices.
  const speed=walk?Math.min(1.38,(start.walkLength-2)*24/count):0;
  const canvas=view.canvas;
  const {drawingBufferWidth:width,drawingBufferHeight:height}=gl;
  if(width!==canvas.width||height!==canvas.height)throw Error('Insufficient drawing buffer');
  const sample=new Uint8Array(4),rows=[];
  const look={...start,heading:start.yaw,elapsed:0,weatherTime:0,footContact:true,crowded:true};
  const label=document.createElement('output');
  label.style.cssText='position:fixed;bottom:1rem;left:1rem;background:#111e;color:white;font:14px system-ui;padding:.8rem;z-index:100';
  document.body.append(label);
  label.textContent='Préparation de la promenade…';
  const packs=await view.loadPedestrianDetails();
  while(view.waiting(1,1,look))await tick();
  let first;
  for(let i=-1;i<count;i++){
    await tick();
    look.time=look.elapsed=(i+1)/24;
    const walkMetres=look.time*speed;
    if(walk){
      look.x=start.x-walkMetres*Math.sin(start.yaw);
      look.z=start.z-walkMetres*Math.cos(start.yaw);
    }
    console.info("Nadir frame",i,width,height);
    const begin=performance.now();
    if(i===0)first=begin;
    view.draw(1,look);
    const submitted=performance.now();
    gl.readPixels(width>>1,height>>1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,sample);
    const end=performance.now();
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR||gl.drawingBufferWidth!==width||
       gl.drawingBufferHeight!==height)throw Error('Crowd frame invalidated');
    const d=canvas.dataset;
    const row={frame:i,seconds:look.time,walkMetres,population:+d.population,visible:+d.passants,
      levels:d.crowdLevels?.split(',').map(Number),detailed:+d.detailed,ready:Number(d.details??0),triangles:+d.triangles,travel:+d.travel,
      peopleMs:+d.peopleMs,submitMs:submitted-begin,completeMs:end-begin};
    if(!row.visible||!row.population)throw Error('Aucun passant visible dans la vue de mesure');
    if(row.ready!==packs)throw Error('Chargement incomplet des textures des passants');
    rows.push(row);
    console.info('Nadir crowd',JSON.stringify(row));
    label.textContent=width+' × '+height+' · '+row.visible+' passants dans le champ · '+(i+1)+' / '+count;
  }
  const elapsedMs=performance.now()-first;
  const report={width,height,driver,packs,elapsedMs,fps:1000*count/elapsedMs,warmup:rows.shift(),frames:rows};
  // Report long tails only for a sample large enough to give a
  // percentile distinct from the worst frame. Only overall fps includes scheduling.
  if(count>=20){
    const ordered=rows.map(r=>r.completeMs).sort((a,b)=>a-b);
    report.drawMs={median:(ordered[(count-1)>>1]+ordered[count>>1])/2,
      p95:ordered[Math.ceil(.95*count)-1],max:ordered.at(-1)};
  }
  label.textContent+=' · '+report.fps.toFixed(3)+' i/s';
  canvas.dataset.benchmark=JSON.stringify(report);
}
