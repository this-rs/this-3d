// The surface of a liquid that is told by how much of each cell it fills, as
// triangles: where it stands over the middle of each cell, found from the
// column that it closes, joined across the corners of the grid. With what it
// leans on, walls and blocks, it is a closed body, flat where the wall is flat,
// that a ray goes into and out of; without, it is what the gas touches.
// Only sums, products, quotients and square roots.
const REACH=4, WISP=1e-6;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=message=>{throw new RangeError('liquid skin: '+message);};

/** `positions`, `normals` (out of the liquid) and `indices` of the triangles; metres, from the corner of the box. */
export function liquidSkin(source,options={}){
  if(!plain(source)||!plain(options))fail('expected cells and options');
  for(const key of Object.keys(options))if(key!=='closed')fail('unknown field '+key);
  const {nx,ny,nz=1,cell:h,fraction,solid=null,wrap=[]}=source, {closed=false}=options;
  if(![nx,ny,nz].every(v=>Number.isInteger(v)&&v>=1&&v<=2048)||!(typeof h==='number'&&h>0&&h<1e6)||fraction?.length!==nx*ny*nz||(solid!==null&&solid?.length!==nx*ny*nz)||!Array.isArray(wrap)||!wrap.every(axis=>['x','y','z'].includes(axis))||typeof closed!=='boolean')fail('invalid cells');
  const round=['x','y','z'].map(axis=>wrap.includes(axis));
  const cellAt=gridCellAt(nx,ny,nz,solid,round);
  const share=c=>{const v=fraction[c];return v<0?0:v>1?1:v;};
  // Between a cell that is liquid and the next along `d`, that is not: how far from the middle of the first, in cells.
  function crossing(place,d,way){
    const at=t=>{const p=[...place];p[d]+=t*way;return cellAt(p[0],p[1],p[2]);}, here=share(at(0)), next=share(at(1));
    // The whole column, if it goes from full to empty and never back.
    let all=here, last=here, top=here<=WISP, foot=here>=1-WISP;
    for(let t=1;t<=REACH&&!top;t++){const c=at(t);if(c<0)break;const v=share(c);if(v>last+WISP)break;all+=v;last=v;top=v<=WISP;}
    last=here;
    for(let t=1;t<=REACH&&!foot;t++){const c=at(-t);if(c<0)break;const v=share(c);if(v<last-WISP)break;all+=v-1;last=v;foot=v>=1-WISP;}
    const straight=(here-.5)/(here-next), far=top&&foot?all-.5:straight;
    return far<0?0:far>1?1:far;
  }
  return extractGridSurface({nx,ny,nz,h,cellAt,inside:c=>share(c)>=.5,crossing,closed,correctFraction:true});
}

// The two consumers share grid addressing and topology. Only liquid fractions use the column correction.
export function gridCellAt(nx,ny,nz,solid,round){
  // The cell at a place; or −1, in a wall.
  return (i,j,k)=>{
    if(i<0||i>=nx){if(!round[0])return -1;i=(i+nx)%nx;}
    if(j<0||j>=ny){if(!round[1])return -1;j=(j+ny)%ny;}
    if(k<0||k>=nz){if(!round[2])return -1;k=(k+nz)%nz;}
    const c=i+nx*(j+ny*k);
    return solid!==null&&solid[c]?-1:c;
  };
}

export function extractGridSurface({nx,ny,nz,h,cellAt,inside,crossing,closed,correctFraction=false,maxTriangles=Infinity,strictInside}){
  const n=[nx,ny,nz];
  const positions=[], normals=[], indices=[], known=new Map(), fixed=[], patches=[];
  // The corner of the grid that is before cell (i, j, k), as the surface goes past it: among what crosses between the
  // cells around it, in the middle; but on a wall, where there is one. `side`: 0 for the surface, or which wall.
  function vertex(i,j,k,side){
    const key=side+7*(i+(nx+1)*(j+(ny+1)*k)), old=known.get(key);
    if(old!==undefined)return old;
    let many=0;const middle=[0,0,0], held=[false,false,false], corner=[i,j,k];
    for(let d=0;d<3;d++){
      const [a,b]=d===0?[1,2]:d===1?[0,2]:[0,1];
      for(let y=-1;y<1;y++)for(let x=-1;x<1;x++){
        const low=[...corner], high=[...corner];low[a]+=x;low[b]+=y;high[a]+=x;high[b]+=y;low[d]--;
        const one=cellAt(low[0],low[1],low[2]), two=cellAt(high[0],high[1],high[2]);
        if((one<0)!==(two<0))held[d]=true;
        if(one<0||two<0)continue;
        const in1=inside(one), in2=inside(two);
        if(in1===in2)continue;
        const far=in1?crossing(low,d,1):-crossing(high,d,-1), from=in1?low:high;
        for(let e=0;e<3;e++)middle[e]+=from[e]+.5+(e===d?far:0);
        many++;
      }
      // Where the box comes round it is cut, if it is to be closed; and ends there in any case.
      if(corner[d]===0||corner[d]===n[d])held[d]=true;
    }
    const index=positions.length/3;
    for(let e=0;e<3;e++)positions.push(h*(held[e]||many===0?corner[e]:middle[e]/many));
    fixed.push(...held);normals.push(0,0,0);known.set(key,index);
    return index;
  }
  function quad(a,b,c,d,requireArea=false){
    // Cut where that is shorter; each half tells its four corners which way is out, the larger the more.
    const long=(p,q)=>{let all=0;for(let e=0;e<3;e++){const v=positions[3*p+e]-positions[3*q+e];all+=v*v;}return all;};
    for(const [p,q,r] of long(a,c)<=long(b,d)?[[a,b,c],[a,c,d]]:[[a,b,d],[b,c,d]]){
      const u=[0,1,2].map(e=>positions[3*q+e]-positions[3*p+e]), v=[0,1,2].map(e=>positions[3*r+e]-positions[3*p+e]);
      const out=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
      if(!(out[0]*out[0]+out[1]*out[1]+out[2]*out[2]>0)){if(requireArea)throw new RangeError("grid surface: unrepresentable strict crossing");continue;}
      if(indices.length/3>=maxTriangles)throw new RangeError("grid surface: triangle budget exceeded");
      indices.push(p,q,r);
      for(const w of [p,q,r])for(let e=0;e<3;e++)normals[3*w+e]+=out[e];
    }
  }
  for(let d=0;d<3;d++){
    const [a,b]=d===0?[1,2]:d===1?[2,0]:[0,1];
    for(let k=0;k<nz+(d===2?1:0);k++)for(let j=0;j<ny+(d===1?1:0);j++)for(let i=0;i<nx+(d===0?1:0);i++){
      const high=[i,j,k], low=[i,j,k];low[d]--;
      const edge=high[d]===0||high[d]===n[d];
      // At the ends of a box that comes round, what is beyond is not looked at twice.
      const one=edge&&low[d]<0?-1:cellAt(low[0],low[1],low[2]), two=edge&&high[d]===n[d]?-1:cellAt(high[0],high[1],high[2]);
      const in1=one>=0&&inside(one), in2=two>=0&&inside(two);
      if(in1===in2)continue;
      const wall=one<0||two<0;
      if(wall&&!closed)continue;
      const side=wall?1+2*d+(in1?1:0):0, corners=[[0,0],[1,0],[1,1],[0,1]].map(([x,y])=>{const p=[...high];p[a]+=x;p[b]+=y;return vertex(p[0],p[1],p[2],side);});
      if(!wall&&correctFraction){
        const through=in1?low:high, far=in1?crossing(low,d,1):-crossing(high,d,-1);
        patches.push({corners,through:through.map((v,e)=>h*(v+.5+(e===d?far:0)))});
      }
      // a × b is along +d: out of the liquid if the liquid is before.
      const requireArea=strictInside?.(in1?one:two)??false;
      if(in1)quad(corners[0],corners[1],corners[2],corners[3],requireArea);else quad(corners[0],corners[3],corners[2],corners[1],requireArea);
    }
  }
  levelGridNormals(normals);
  // The middle of points that are on a round surface is inside it: each corner goes out by most of what the patches around
  // it miss the points that they are to go through by, so that as much is inside as it should be.
  if(correctFraction){
    const out=new Float64Array(positions.length/3), many=new Int32Array(positions.length/3);
    for(const {corners,through} of patches){
      let miss=0;
      for(let e=0;e<3;e++){let to=0, at=0;for(const v of corners){to+=normals[3*v+e];at+=positions[3*v+e];}miss+=(through[e]-at/4)*to/4;}
      for(const v of corners){out[v]+=miss;many[v]++;}
    }
    for(let v=0;v<out.length;v++)if(many[v]>0)for(let e=0;e<3;e++)if(!fixed[3*v+e])positions[3*v+e]+=.75*out[v]/many[v]*normals[3*v+e];
  }
  // The corners that a wall shares with the surface go with it.
  if(closed)for(const [key,v] of known){const side=key%7;if(side===0)continue;const own=known.get(key-side);if(own!==undefined)for(let e=0;e<3;e++)positions[3*v+e]=positions[3*own+e];}
  recomputeGridNormals(positions,normals,indices);
  return {positions:Float64Array.from(positions),normals:Float64Array.from(normals),indices};
}

function levelGridNormals(normals){for(let v=0;v<normals.length;v+=3){const long=Math.sqrt(normals[v]*normals[v]+normals[v+1]*normals[v+1]+normals[v+2]*normals[v+2]);if(long>0)for(let e=0;e<3;e++)normals[v+e]/=long;}}

// The identical area-weighted normal pass for the final exported geometry.
export function recomputeGridNormals(positions,normals,indices,unit=1){
  const relative=value=>unit===1?value:value/unit;
  normals.fill(0);
  for(let t=0;t<indices.length;t+=3){
    const [p,q,r]=[indices[t],indices[t+1],indices[t+2]], u=[0,1,2].map(e=>relative(positions[3*q+e]-positions[3*p+e])), v=[0,1,2].map(e=>relative(positions[3*r+e]-positions[3*p+e]));
    const turn=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    for(const w of [p,q,r])for(let e=0;e<3;e++)normals[3*w+e]+=turn[e];
  }
  levelGridNormals(normals);
}
