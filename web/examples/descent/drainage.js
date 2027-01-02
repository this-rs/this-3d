// Keep the neutral daylight alpha at dry divides. The first 60% of the
// range records excess moisture, the rest marks wet depositional fans.
// Linear filtering and ordinary light-map mipmaps preserve the mean.
export function encodeDrainage(data,{water,silt}){
  for(let k=0;k<water.length;k++){
    const wet=Math.min(1,Math.max(0,(water[k]-.005)/.016));
    const fines=silt[k]/(silt[k]+.000045);
    data[4*k+3]=255-Math.round(255*(.6*wet+.4*fines));
  }
}
