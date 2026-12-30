// Fixed admitted CPU scene oracle. Primary identity+depth, raw linear XYZ,
// and independent sphere chord all matter; a visual thumbnail is not proof.
export function compareScene(got,cpu,pack){
 const n=cpu.width*cpu.height,bands=pack.bands.length,offset=n*bands*8;
 if(got.result.length!==offset+n*8)throw Error('bad GPU readback size');
 let refused=0,ownerDiff=0,depthMax=0,max=0,sum=0;
 const rowErrors=[];
 const dot=(a,b)=>a.reduce((s,x,k)=>s+x*b[k],0),mul=(a,m)=>a.map(x=>m*x),add=(a,b)=>a.map((x,k)=>x+b[k]),norm=a=>mul(a,1/Math.hypot(...a));
 const camera=cpu.camera,glass=cpu.objects.findIndex(x=>x.name==='glass'),o=cpu.objects[glass],radius=o.half[0];
 if(o.half.some(x=>x!==radius))throw Error('independent chord oracle requires sphere');
 let chordMax=0,chordCount=0,byteDiff=0;
 const srgb=x=>{x=Math.max(0,Math.min(1,Math.fround(x)));return Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055))};
 const rgb=([x,y,z])=>[3.2406*x-1.5372*y-.4986*z,-.9689*x+1.8758*y+.0415*z,.0557*x-.204*y+1.057*z].map(srgb);
 for(let i=0;i<n;i++){
  const p=got.result.slice(offset+i*8,offset+i*8+8),c=cpu.xyz[i],status=p[3],owner=p[4],id=cpu.primaryIds[i];
  if(!p.every(Number.isFinite))throw Error('nonfinite GPU pixel');
  if(status!==1)refused++;
  if(owner!==id)ownerDiff++;
  depthMax=Math.max(depthMax,Math.abs(p[5]-cpu.primaryDepth[i]));
  const d=p.slice(0,3).map((x,k)=>x-c[k]),m=Math.max(...d.map(Math.abs));max=Math.max(max,m);sum+=d.reduce((s,x)=>s+x*x,0);rowErrors.push(m);
  rgb(p).forEach((v,k)=>{if(v!==rgb(c)[k])byteDiff++;});
  if(id===glass+1){
   const x=i%cpu.width+.5-cpu.width/2,y=cpu.height/2-(Math.floor(i/cpu.width)+.5);
   const d=norm(add(add(mul(camera.forward,cpu.height/2/camera.tan),mul(camera.right,x)),mul(camera.up,y)));
   const local=mul(add(camera.eye,mul(o.position,-1)),1/radius),ld=mul(d,1/radius),a=dot(ld,ld),center=-dot(local,ld)/a,close=add(local,mul(ld,center)),ch=1-dot(close,close),first=center-Math.sqrt(ch/a),normal=norm(add(local,mul(ld,first))),ci=-dot(d,normal);
   for(let b=0;b<bands;b++){
    const index=pack.bands[b][0],expected=2*radius*Math.sqrt(1-(1-ci*ci)/(index*index)),v=got.result[(i*bands+b)*8+2];
    if(!Number.isFinite(v))throw Error('nonfinite GPU chord');
    chordMax=Math.max(chordMax,Math.abs(v-expected));chordCount++;
   }
  }
 }
 rowErrors.sort((a,b)=>a-b);
 return {passed:refused===0&&ownerDiff===0&&depthMax<=1e-5&&max<=1e-5&&chordCount===2730&&chordMax<=1e-5&&byteDiff===0,n,refused,ownerDiff,depthMax,max,rms:Math.sqrt(sum/(3*n)),p95:rowErrors[Math.floor(.95*n)],p99:rowErrors[Math.floor(.99*n)],chordCount,chordMax,byteDiff};
}
