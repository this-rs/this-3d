// Rings follow the eye while phase stays fixed in the tangent chart.
// Keep the swimmer's 8 cm contact grid. Spend fewer vertices around its
// tiny circumferences and beyond the fading horizon, more on the swell
// at 200–1000 m. The half-disc is the lower-resolution Canvas version.
export function oceanGrid(half=false){
  const scale=half?1.4:1,angle=half?Math.PI:2*Math.PI;
  const points=[0,0,0],triangles=[];
  let inner=0,n=0;
  for(let r=.08*scale;;){
    const step=scale*(Math.max(.08,Math.min(.08*r-.06,.037*r+.10,.020*r+3.9))
                      +.095*Math.max(0,r-1000));
    const m=Math.max(4,Math.round(angle*r/step));
    const span=Math.max(step,angle*r/m),outer=points.length/3;
    for(let i=0;i<m;i++){
      const a=i*angle/m;
      points.push(r*Math.sin(a),span,r*Math.cos(a));
    }
    if(half)points.push(0,span,-r);
    // Merge the ordered edge midpoints. Each triangle advances one
    // edge, with the opposite vertex nearest its angular midpoint.
    // Use the same first vertex at the wrap to avoid a hairline crack.
    let a=inner,b=outer;
    for(let i=0,j=0;i<n||j<m;){
      if((2*j+1)*n<=(2*i+1)*m){
        const c=++j===m&&!half?outer:outer+j;
        triangles.push(a,b,c);
        b=c;
      }else{
        const c=++i===n&&!half?inner:inner+i;
        triangles.push(a,b,c);
        a=c;
      }
    }
    inner=outer;n=m;
    if(r===2050)break;
    r=Math.min(2050,r+step);
  }
  return {points:new Float32Array(points),triangles:new Uint16Array(triangles)};
}
