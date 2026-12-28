// The metre-scale solver owns the water budget. Smaller features only
// distribute its mobile stock. Survey the fixed 16 by 48 m walking strip
// at 1/8 m, with the same centimetre relief that displaces the tread.
export const rillScale=8,rillWidth=128,rillHeight=384;
const width=rillWidth,rows=rillHeight,n=width*rows,scale=rillScale;
const neighbours=[-width-1,-width,-width+1,-1,1,width-1,width,width+1];
const inverseDistance2=[.5,1,.5,1,1,.5,1,.5];

export function rillSurvey(basin,relief){
  const {bed,size,span,centerZ}=basin;
  const coarse=bed.slice(),ground=new Float64Array(n);
  // Remove the clod already in each surveyed height before resampling.
  for(let i=0;i<bed.length;i++){
    const x=i%size+.5-span/2,z=Math.floor(i/size)+.5-span/2+centerZ;
    coarse[i]-=relief(x,z,bed[i]);
  }
  for(let k=0;k<n;k++){
    const x=(k%width+.5-width/2)/scale,z=(Math.floor(k/width)+.5-rows/2)/scale;
    const a=x+size/2-.5,b=z+size/2-.5,i=Math.floor(a),j=Math.floor(b);
    const at=i+j*size,u=a-i,v=b-j;
    const y=(1-v)*(coarse[at]*(1-u)+coarse[at+1]*u)+
      v*(coarse[at+size]*(1-u)+coarse[at+size+1]*u);
    ground[k]=y+relief(x,z+centerZ,y);
  }
  // Multiple-flow-direction accumulation. An uphill neighbour contributes
  // before the cell itself is visited. A short memory (~2 m) leaves long
  // range transport to the catchment. Local minima collect standing water.
  // Only count higher neighbours. The resulting downhill graph is
  // acyclic, so a queue suffices even for a long, winding depression.
  const queue=new Uint32Array(n),incoming=new Uint8Array(n);
  let count=0;
  for(let z=1;z<rows-1;z++)for(let x=1;x<width-1;x++){
    const k=x+z*width;
    if(ground[k]<=0)continue;
    let uphill=0;
    for(let d=0;d<8;d++){
      const to=k+neighbours[d];
      if(ground[to]>ground[k]&&to>width&&to<n-width&&to%width!==0&&to%width!==width-1)uphill++;
    }
    incoming[k]=uphill;
    if(!uphill)queue[count++]=k;
  }
  const flow=new Float32Array(n).fill(1),pool=new Float32Array(n).fill(1);
  const weights=new Float64Array(8);
  for(let head=0;head<count;head++){
    const k=queue[head];
    let sum=0,hollow=0;
    for(let d=0;d<8;d++){
      const delta=ground[k]-ground[k+neighbours[d]];
      hollow-=delta;
      const square=Math.max(0,delta)**2*inverseDistance2[d];
      const to=k+neighbours[d];
      if(delta>0&&incoming[to]>0&&--incoming[to]===0)queue[count++]=to;
      weights[d]=square*square;
      sum+=weights[d];
    }
    pool[k]=Math.exp(Math.max(-3,Math.min(3,hollow/(8*.003))));
    if(sum>0)for(let d=0;d<8;d++)flow[k+neighbours[d]]+=.94*flow[k]*weights[d]/sum;
  }
  // Normalise each cell independently. The hydraulic conductance of
  // grooves is greater than that of exposed grains. Both distributions
  // average one, so blending them conserves the available stock.
  for(let z=0;z<rows;z+=scale)for(let x=0;x<width;x+=scale){
    let moving=0,still=0;
    for(let j=0;j<scale;j++)for(let i=0;i<scale;i++){
      const k=(z+j)*width+x+i;
      flow[k]*=Math.sqrt(pool[k]);
      moving+=flow[k];
      still+=pool[k];
    }
    for(let j=0;j<scale;j++)for(let i=0;i<scale;i++){
      const k=(z+j)*width+x+i;
      flow[k]*=scale*scale/moving;
      pool[k]*=scale*scale/still;
    }
  }
  return {flow,pool};
}
