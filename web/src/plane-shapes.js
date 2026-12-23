// Shapes cut out of a grid of rectangles: what share of each cell and of each
// side is left, and where the rim goes. Polygons and discs, anywhere on the
// grid. Sums, products, quotients and square roots only: the native twin
// (`crates/liquid`) finds the same bits.

const fail=(need,what)=>need(false,what);
// A disc is a polygon of the same area.
const SIDES=256;
function disc(x,y,radius){
  let ring=[[1,0],[0,1],[-1,0],[0,-1]];
  while(ring.length<SIDES)ring=ring.flatMap(([a,b],i)=>{
    const [c,d]=ring[(i+1)%ring.length], s=a+c, t=b+d, long=Math.sqrt(s*s+t*t);
    return [[a,b],[s/long,t/long]];
  });
  let twice=0;
  ring.forEach(([a,b],i)=>{const [c,d]=ring[(i+1)%SIDES];twice+=a*d-b*c;});
  const r=radius*Math.sqrt(2*Math.PI/twice);
  return ring.map(([a,b])=>[x+r*a,y+r*b]);
}
const twiceArea=points=>{let sum=0;points.forEach(([x,y],i)=>{const [p,q]=points[(i+1)%points.length];sum+=(x-points[0][0])*(q-points[0][1])-(y-points[0][1])*(p-points[0][0]);});return sum;};

/** One authored shape, as a polygon that turns from x to y. */
export function readShape(shape,label,{length,width},need){
  if(!shape||typeof shape!=='object'||Array.isArray(shape))fail(need,label);
  const finite=(v,low,high)=>typeof v==='number'&&v>=low&&v<=high, keys=Object.keys(shape).sort().join();
  if(keys==='radius,x,y'){
    need(finite(shape.x,-1e4,1e4)&&finite(shape.y,-1e4,1e4)&&finite(shape.radius,1e-6,1e4),label);
    need(shape.x-shape.radius>=0&&shape.x+shape.radius<=length&&shape.y-shape.radius>=0&&shape.y+shape.radius<=width,label+' over an edge');
    return disc(shape.x,shape.y,shape.radius);
  }
  need(keys==='points'&&Array.isArray(shape.points)&&shape.points.length>=3&&shape.points.length<=256,label);
  const points=Array.from(shape.points,p=>{need(Array.isArray(p)&&p.length===2&&finite(p[0],0,length)&&finite(p[1],0,width),label+' over an edge');return [p[0],p[1]];}), twice=twiceArea(points);
  need(Math.abs(twice)>1e-12*length*width,label+' without a surface');
  return twice>0?points:points.reverse();
}
// What of a polygon is on one side of a line: `sign` times coordinate `k` at least `sign * at`.
function clip(points,k,at,sign){
  const out=[];
  points.forEach((p,i)=>{
    const q=points[(i+1)%points.length], a=sign*(p[k]-at), b=sign*(q[k]-at);
    if(a>=0)out.push(p);
    if((a>0&&b<0)||(a<0&&b>0)){const t=a/(a-b), other=1-k, r=[0,0];r[k]=at;r[other]=p[other]+t*(q[other]-p[other]);out.push(r);}
  });
  return out;
}
/**
 * The mean, over what of the cell is before the rim, of the fourth root of how far it is from it; to the fourth. What
 * thins to nothing at a rim, as a film that runs over it does, goes as that root: this is where it is as thick as its mean.
 */
export function thinning({cell:c,out,at,far},{nx,dx,dy}){
  const x0=c%nx*dx, y0=Math.floor(c/nx)*dy, corner=(x,y)=>[-(x-at[0])*out[0]-(y-at[1])*out[1],(x-at[0])*out[1]-(y-at[1])*out[0]];
  const part=clip([corner(x0,y0),corner(x0+dx,y0),corner(x0+dx,y0+dy),corner(x0,y0+dy)],0,0,1);
  const root=d=>Math.sqrt(Math.sqrt(d));
  let area=0, sum=0;
  part.forEach(([d,t],i)=>{
    // ∮ d^p dt/p along each side, for p = 1 and for p = 5/4.
    const [e,u]=part[(i+1)%part.length], a=Math.max(0,d), b=Math.max(0,e), wide=u-t;
    area+=wide*(a+b)/2;
    sum+=wide*(Math.abs(b-a)>1e-6*dx?(b*b*root(b)-a*a*root(a))/(2.25*(b-a)):(a+b)/2*root((a+b)/2))/1.25;
  });
  if(!(Math.abs(area)>1e-9*dx*dy))return far;
  const mean=sum/area;
  return Math.max(mean*mean*mean*mean,.02*Math.min(dx,dy));
}
// How much of the line `coordinate k = at`, from `low` to `high` along the other, is inside.
function inside(points,k,at,low,high){
  const other=1-k, cuts=[];
  points.forEach((p,i)=>{
    const q=points[(i+1)%points.length];
    // Each end belongs to one of the two sides that meet there.
    if((p[k]<at)!==(q[k]<at))cuts.push(p[other]+(at-p[k])/(q[k]-p[k])*(q[other]-p[other]));
  });
  cuts.sort((a,b)=>a-b);
  let sum=0;
  for(let i=0;i+1<cuts.length;i+=2)sum+=Math.max(0,Math.min(high,cuts[i+1])-Math.max(low,cuts[i]));
  return sum;
}
// The cells that a polygon may touch.
function reach(points,{nx,ny,dx,dy}){
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]), from=(low,step,count)=>Math.max(0,Math.min(count-1,Math.floor(low/step)));
  return {i0:from(Math.min(...xs),dx,nx),i1:from(Math.max(...xs),dx,nx),j0:from(Math.min(...ys),dy,ny),j1:from(Math.max(...ys),dy,ny)};
}
// What of a polygon is in the rectangle from (x0, y0) to (x1, y1): its surface and its moments about the middle.
function covered(points,x0,x1,y0,y1){
  const part=clip(clip(clip(clip(points,0,x0,1),0,x1,-1),1,y0,1),1,y1,-1);
  if(part.length<3)return null;
  const X=(x0+x1)/2, Y=(y0+y1)/2;
  let mx=0, my=0;
  for(let k=1;k+1<part.length;k++){
    const [a,b,d]=[part[0],part[k],part[k+1]], t=((b[0]-a[0])*(d[1]-a[1])-(b[1]-a[1])*(d[0]-a[0]))/2;
    mx+=t*((a[0]+b[0]+d[0])/3-X);my+=t*((a[1]+b[1]+d[1])/3-Y);
  }
  return {area:twiceArea(part)/2,mx,my};
}
// The part of the side from p to q that is in that rectangle; what lies on its first edges is, what lies on its last is
// not, unless there is nothing beyond them.
function within(p,q,[x0,x1,endX],[y0,y1,endY]){
  const w=[q[0]-p[0],q[1]-p[1]];let low=0, high=1;
  for(const [axis,least,most,end] of [[0,x0,x1,endX],[1,y0,y1,endY]]){
    if(w[axis]===0){if(p[axis]<least||p[axis]>most||(p[axis]===most&&!end))return null;continue;}
    const a=(least-p[axis])/w[axis], b=(most-p[axis])/w[axis];
    low=Math.max(low,Math.min(a,b));high=Math.min(high,Math.max(a,b));
  }
  if(!(high>low))return null;
  const long=Math.sqrt(w[0]*w[0]+w[1]*w[1]), middle=(low+high)/2;
  // The polygon turns from x to y, so what is inside it lies to the left: `way` goes in.
  return {length:(high-low)*long,way:[-w[1]/long,w[0]/long],at:[p[0]+middle*w[0],p[1]+middle*w[1]]};
}
// One rim for each cell and each way round, however many sides a polygon has there.
function gather(pieces){
  const found=new Map();
  for(const {key,length,way,at,...rest} of pieces){
    const list=found.get(key)??[];
    if(!list.length)found.set(key,list);
    let rim=list.find(({out,size})=>out[0]*way[0]+out[1]*way[1]>.7*size);
    if(!rim){rim={...rest,length:0,out:[0,0],at:[0,0],size:0};list.push(rim);}
    rim.length+=length;
    for(const k of [0,1]){rim.out[k]+=length*way[k];rim.at[k]+=length*at[k];}
    rim.size=Math.sqrt(rim.out[0]*rim.out[0]+rim.out[1]*rim.out[1]);
  }
  return [...found.values()].flat().map(({out,at,size,length,...rest})=>({...rest,length:size,out:[out[0]/size,out[1]/size],at:[at[0]/length,at[1]/length]}));
}
const inOrder=(a,b)=>a.cell-b.cell||(a.shape??0)-(b.shape??0)||a.out[0]-b.out[0]||a.out[1]-b.out[1];
/**
 * What one shape covers of a grid: `cover`, the share of each cell, and `middle` of that, x then y; `sideX` and `sideY`,
 * the share of each side; `rims`, for each cell that has a part of its rim, the length of that, the way out of the shape, its middle, how far the middle of what
 * is covered is from it, and `over`, the cell that is beyond it: the same where one is covered in part, −1 where the
 * grid ends.
 */
export function coverGrid({nx,ny,dx,dy,points}){
  const cover=new Float64Array(nx*ny), sideX=new Float64Array((nx+1)*ny), sideY=new Float64Array(nx*(ny+1)), mx=new Float64Array(nx*ny), my=new Float64Array(nx*ny), cell=dx*dy, pieces=[];
  const {i0,i1,j0,j1}=reach(points,{nx,ny,dx,dy});
  const tidy=v=>v<1e-9?0:v>1-1e-12?1:v;
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
    const part=covered(points,i*dx,(i+1)*dx,j*dy,(j+1)*dy), c=j*nx+i;
    if(part){cover[c]=tidy(part.area/cell);mx[c]=part.mx;my[c]=part.my;}
  }
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1+1;i++)sideX[j*(nx+1)+i]=tidy(inside(points,0,i*dx,j*dy,(j+1)*dy)/dy);
  for(let j=j0;j<=j1+1;j++)for(let i=i0;i<=i1;i++)sideY[j*nx+i]=tidy(inside(points,1,j*dy,i*dx,(i+1)*dx)/dx);
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++)points.forEach((p,k)=>{
    const piece=within(p,points[(k+1)%points.length],[i*dx,(i+1)*dx,i===nx-1],[j*dy,(j+1)*dy,j===ny-1]);
    if(!piece)return;
    const out=[-piece.way[0],-piece.way[1]], sideways=Math.abs(out[0])>=Math.abs(out[1]), step=sideways?(out[0]>0?1:-1):(out[1]>0?1:-1);
    const beside=(i,j,by)=>{const a=sideways?i+by:i, b=sideways?j:j+by;return a<0||a>=nx||b<0||b>=ny?-1:b*nx+a;};
    let c=j*nx+i, over=c;
    // A rim that lies on the side of a cell belongs to the one that is covered.
    if(cover[c]===0){c=beside(i,j,-step);if(c<0||cover[c]===0)return;}
    else if(cover[c]===1)over=beside(i,j,step);
    pieces.push({key:c,cell:c,over,length:piece.length,way:out,at:piece.at});
  });
  // Nothing goes through the side of a cell that is not covered.
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)if(cover[j*nx+i]===0){sideX[j*(nx+1)+i]=0;sideX[j*(nx+1)+i+1]=0;sideY[j*nx+i]=0;sideY[(j+1)*nx+i]=0;}
  const middle=new Float64Array(2*nx*ny);
  for(let c=0;c<nx*ny;c++){const has=cover[c]*cell;middle[2*c]=(c%nx+.5)*dx+(has>0?mx[c]/has:0);middle[2*c+1]=(Math.floor(c/nx)+.5)*dy+(has>0?my[c]/has:0);}
  const rims=gather(pieces).map(rim=>{const {cell:c,at,out}=rim;return {...rim,far:Math.max((at[0]-middle[2*c])*out[0]+(at[1]-middle[2*c+1])*out[1],.02*Math.min(dx,dy))};}).sort(inOrder);
  return {cover,middle,sideX,sideY,rims};
}
/**
 * What `shapes` leave of an `nx` × `ny` grid of cells `dx` by `dy`: `open`, the share of each cell; `sideX` and `sideY`,
 * of each side across x and across y; `rims`, for each cell that a rim crosses, its length there, the way out of the cell,
 * the middle of it and how far that is from the middle of what is left.
 */
export function cutGrid({nx,ny,dx,dy,shapes,need}){
  const open=new Float64Array(nx*ny).fill(1), sideX=new Float64Array((nx+1)*ny).fill(1), sideY=new Float64Array(nx*(ny+1)).fill(1), cell=dx*dy;
  const mx=new Float64Array(nx*ny), my=new Float64Array(nx*ny), pieces=[];
  shapes.forEach((points,s)=>{
    const {i0,i1,j0,j1}=reach(points,{nx,ny,dx,dy});
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      const c=j*nx+i, x=[i*dx,(i+1)*dx,false], y=[j*dy,(j+1)*dy,false], part=covered(points,x[0],x[1],y[0],y[1]);
      if(part){open[c]-=part.area/cell;mx[c]-=part.mx;my[c]-=part.my;}
      points.forEach((p,k)=>{const piece=within(p,points[(k+1)%points.length],x,y);if(piece)pieces.push({shape:s,cell:c,...piece});});
    }
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=Math.min(nx,i1+1);i++)sideX[j*(nx+1)+i]-=inside(points,0,i*dx,j*dy,(j+1)*dy)/dy;
    for(let j=j0;j<=Math.min(ny,j1+1);j++)for(let i=i0;i<=i1;i++)sideY[j*nx+i]-=inside(points,1,j*dy,i*dx,(i+1)*dx)/dx;
  });
  for(const list of [open,sideX,sideY])for(let i=0;i<list.length;i++){
    need(list[i]>-1e-9,'shapes that overlap');
    // A crumb of a cell is no cell.
    if(list[i]<1e-9)list[i]=0;else if(list[i]>1-1e-12)list[i]=1;
  }
  const held=[];
  for(const piece of pieces){
    const {way}=piece, sideways=Math.abs(way[0])>=Math.abs(way[1]), along=sideways?way[0]:way[1];
    let c=piece.cell;
    if(open[c]===0){
      // A rim that lies on the side of a cell belongs to the one that is left.
      const i=c%nx+(sideways?(along>0?-1:1):0), j=Math.floor(c/nx)+(sideways?0:(along>0?-1:1));
      if(i<0||i>=nx||j<0||j>=ny)continue;
      c=j*nx+i;
      if(open[c]===0)continue;
    }
    held.push({...piece,cell:c,key:c+':'+piece.shape});
  }
  const rims=gather(held).map(rim=>{
    const {cell:c,at,out}=rim, left=open[c]*cell, middle=[(c%nx+.5)*dx+mx[c]/left,(Math.floor(c/nx)+.5)*dy+my[c]/left];
    return {...rim,far:Math.max((at[0]-middle[0])*out[0]+(at[1]-middle[1])*out[1],.02*Math.min(dx,dy))};
  }).sort(inOrder);
  // Nothing goes through the side of a cell that is not there.
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)if(open[j*nx+i]===0){sideX[j*(nx+1)+i]=0;sideX[j*(nx+1)+i+1]=0;sideY[j*nx+i]=0;sideY[(j+1)*nx+i]=0;}
  return {open,sideX,sideY,rims};
}
