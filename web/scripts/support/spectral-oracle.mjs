// Compare genuine GPU readback directly to the independent compiled Rust
// oracle, on the fields its cases define. The fixture has extra controls
// (effective extinction, satin .38 physical alpha) with independent V8 values.
export function compareRustOracle(fixture,oracle,raw,tolerance=3e-5){
 const result=raw??[...fixture.expected.flat(),...fixture.sums.flat()];
 let max=0,comparisons=0;
 const c=(a,b)=>{if(!Number.isFinite(a)||!Number.isFinite(b))throw Error('nonfinite oracle');const d=Math.abs(a-b);max=Math.max(max,d);comparisons++;if(d>tolerance*(1+Math.abs(b)))throw Error('Rust oracle mismatch: '+JSON.stringify({a,b,d}));};
 for(let i=0;i<21;i++){
  const g=fixture.grid[i],v=oracle.bands[i];
  for(const [a,b] of [[g.wavelength,v.wavelength],[g.nGlass,v.nGlass],[g.al[0],v.nAl],[g.al[1],v.kAl],[g.weight,v.weight],...g.observer.map((x,j)=>[x,v.observerXYZ[j]])])c(a,b);
 }
 const map={'glass-enter-0':'glass-enter-0','glass-enter-30':'glass-enter-30','glass-enter-60':'glass-enter-60','glass-exit-30':'glass-leave-30','glass-exit-50-TIR':'glass-leave-50','matched-index':'matched-30','Al-polished-0':'al-0','Al-polished-30':'al-30','Al-polished-60':'al-60','Al-rough-alpha-.25':'rough-brdf'};
 for(let g of fixture.groups){
  const k=map[g.name];
  for(let j=0;j<g.count;j++){
   const v=oracle.bands[j],a=result.slice(24*(g.first+j),24*(g.first+j)+24);
   if(k){
    const b=v.cases[k];
    if(k.startsWith('al-')){c(a[0],b.R);c(a[2],b.A);c(a[12],b.Rs);c(a[13],b.Rp);b.reflect.forEach((v,j)=>c(a[j+4],v));}
    else if(k==='rough-brdf')c(a[14],b.brdfPerSteradian);
    else {c(a[0],b.R);c(a[1],b.T);b.reflect.forEach((v,j)=>c(a[j+4],v));(b.transmit??[0,0,0]).forEach((v,j)=>c(a[j+8],v));}
   }else if(g.name.startsWith('synthetic-')){
    const b=v.cases.absorption,t=v.cases['glass-enter-30'].T;c(a[1],t*b.direct);c(a[g.name.includes('extinction')?3:2],t*b.absorbed);
   }
  }
  if(k){
   const gi=fixture.groups.indexOf(g),a=result.slice(fixture.samples.length*24+gi*8,fixture.samples.length*24+gi*8+8);
   if(k==='rough-brdf')oracle.weightedXYZ[k].forEach((v,j)=>c(a[j],v*Math.cos(Math.PI/6)));
   else {
    oracle.weightedXYZ[k+'-R'].forEach((v,j)=>c(a[j],v));
    if(!k.startsWith('al-'))oracle.weightedXYZ[k+'-T'].forEach((v,j)=>c(a[j+4],v));
   }
  }
 }
 return {comparisons,maxAbsolute:max};
}
