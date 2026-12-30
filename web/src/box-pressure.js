// What each cell of a box is to have so that what it gives through its sides is
// what it is asked for: Σ w (p − p′) = b, over the sides that it shares, with a
// weight `w` for each side that may differ a thousandfold from the next. By
// conjugate gradients, led by the same question asked of cells twice as wide,
// and of cells twice as wide as those, down to a few: as many turns for a large
// box as for a small one. Sums, products and quotients only.

const BESIDE=[[1,2],[0,2],[0,1]];

/**
 * `size`: cells along each axis; `dims`: two axes or three; `wide`, `stride`, `first`: how a cell is found in arrays that
 * have a frame of at least one more all around; `wrapped`: which axes come round; `cells`: those that are no walls.
 * Fill `w[axis]`, what joins each cell to the one before it, and `b`; then `solve(p, enough, least)` betters `p`.
 */
export function createBoxPressure({size,dims,wide,stride,first,wrapped,cells}){
  const flat=dims===2, axes=flat?[0,1]:[0,1,2], count=cells.length, all=wide[0]*wide[1]*wide[2], field=()=>new Float64Array(all);
  const r=field(), way=field(), given=field(), [,sy,sz]=stride;
  // `w`: what joins; `one`: all that joins a cell to others, `part`: one over that; `b`: what it is asked for; `x`: the answer.
  const levels=[];
  for(let n=[...size];;){
    const top=levels.length===0, s=top?stride:[1,n[0]+2,flat?0:(n[0]+2)*(n[1]+2)], many=top?all:(n[0]+2)*(n[1]+2)*(flat?1:n[2]+2), own=()=>new Float64Array(many);
    levels.push({n,s,first:top?first:1+s[1]+s[2],w:axes.map(own),one:own(),part:own(),b:top?r:own(),x:own()});
    const next=n.map((v,d)=>d<dims&&v>2?Math.ceil(v/2):v);
    if(next.every((v,d)=>v===n[d]))break;
    n=next;
  }
  // Which axes the next level has half as many cells along.
  const halves=levels.slice(1).map(({n},l)=>n.map((v,d)=>v!==levels[l].n[d]?1:0)), finest=levels[0], last=levels.length-1;
  // Across a side that comes round is the cell at the other end.
  function round({n,s,first},x){
    for(const d of axes)if(wrapped[d]){
      const [a,b]=BESIDE[d], long=b<dims?n[b]:1;
      for(let k=0;k<long;k++)for(let i=0;i<n[a];i++){const low=first+i*s[a]+k*s[b], high=low+(n[d]-1)*s[d];x[low-s[d]]=x[high];x[high+s[d]]=x[low];}
    }
  }
  function joined(level){
    const {n:[nx,ny,nz],s,first,w,one,part}=level;
    for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0,c=first+j*s[1]+k*s[2];i<nx;i++,c++){
      let sum=0;for(const d of axes)sum+=w[d][c]+w[d][c+s[d]];
      one[c]=sum;part[c]=sum>0?1/sum:0;
    }
  }
  // Two larger cells are joined by all the sides that they share; twice as far apart, half as well.
  function coarsen(fine,own,half){
    const {n,s,first}=fine, t=own.s;
    for(const d of axes){
      const w=fine.w[d], to=own.w[d], end=n[d];
      to.fill(0);
      for(let k=0;k<n[2]+(d===2?1:0);k++)for(let j=0;j<n[1]+(d===1?1:0);j++)for(let i=0;i<n[0]+(d===0?1:0);i++){
        const here=d===0?i:d===1?j:k;
        if(half[d]&&here%2&&here!==end)continue;
        // The last side is the last side, whatever half a number of cells makes.
        const beyond=here===end?1:0, I=half[0]?(i+(d===0?beyond:0))>>1:i, J=half[1]?(j+(d===1?beyond:0))>>1:j, K=half[2]?(k+(d===2?beyond:0))>>1:k;
        to[own.first+I+J*t[1]+K*t[2]]+=w[first+i+j*s[1]+k*s[2]]*(half[d]?.5:1);
      }
    }
    joined(own);
  }
  // Down: each cell set right by those before it, from nothing; what that leaves undone is asked of the larger cells.
  function down(own,next,half){
    const {n:[nx,ny,nz],n,s,first,w,part,b,x}=own, [wx,wy,wz]=w, t=s[1], q=s[2], {b:to,first:start}=next, T=next.s[1], Q=next.s[2], [hx,hy,hz]=half;
    for(const d of axes)if(wrapped[d]){const [e,g]=BESIDE[d], long=g<dims?n[g]:1;for(let k=0;k<long;k++)for(let i=0;i<n[e];i++){const low=first+i*s[e]+k*s[g];x[low-s[d]]=0;x[low+n[d]*s[d]]=0;}}
    if(flat)for(let j=0;j<ny;j++)for(let c=first+j*t, end=c+nx;c<end;c++)x[c]=(b[c]+wx[c]*x[c-1]+wy[c]*x[c-t])*part[c];
    else for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let c=first+j*t+k*q, end=c+nx;c<end;c++)x[c]=(b[c]+wx[c]*x[c-1]+wy[c]*x[c-t]+wz[c]*x[c-q])*part[c];
    round(own,x);
    to.fill(0);
    for(let k=0;k<nz;k++)for(let j=0;j<ny;j++){
      const row=start+(j>>hy)*T+(k>>hz)*Q;let c=first+j*t+k*q;
      if(flat)for(let i=0;i<nx;i++,c++)to[row+(i>>hx)]+=wx[c+1]*x[c+1]+wy[c+t]*x[c+t];
      else for(let i=0;i<nx;i++,c++)to[row+(i>>hx)]+=wx[c+1]*x[c+1]+wy[c+t]*x[c+t]+wz[c+q]*x[c+q];
    }
    for(const d of axes)if(wrapped[d]){
      const [e,g]=BESIDE[d], v=w[d], long=g<dims?n[g]:1, place=[0,0,0];
      for(let k=0;k<long;k++)for(let i=0;i<n[e];i++){
        const low=first+i*s[e]+k*s[g];
        place[e]=i;if(g<dims)place[g]=k;
        to[start+(place[0]>>hx)+(place[1]>>hy)*T+(place[2]>>hz)*Q]+=v[low]*x[low-s[d]];
      }
    }
  }
  // Up: what the larger cells answer, then each set right by all around it, from the last to the first.
  function up(own,next,half){
    const {n:[nx,ny,nz],s,first,w,part,b,x}=own, [wx,wy,wz]=w, t=s[1], q=s[2], {x:from,first:start}=next, T=next.s[1], Q=next.s[2], [hx,hy,hz]=half;
    for(let k=0;k<nz;k++)for(let j=0;j<ny;j++){const row=start+(j>>hy)*T+(k>>hz)*Q;let c=first+j*t+k*q;for(let i=0;i<nx;i++,c++)x[c]+=from[row+(i>>hx)];}
    round(own,x);
    if(flat)for(let j=ny-1;j>=0;j--)for(let end=first+j*t, c=end+nx-1;c>=end;c--)x[c]=(b[c]+wx[c]*x[c-1]+wx[c+1]*x[c+1]+wy[c]*x[c-t]+wy[c+t]*x[c+t])*part[c];
    else for(let k=nz-1;k>=0;k--)for(let j=ny-1;j>=0;j--)for(let end=first+j*t+k*q, c=end+nx-1;c>=end;c--)x[c]=(b[c]+wx[c]*x[c-1]+wx[c+1]*x[c+1]+wy[c]*x[c-t]+wy[c+t]*x[c+t]+wz[c]*x[c-q]+wz[c+q]*x[c+q])*part[c];
  }
  // The few largest cells: to and fro.
  function few(own){
    const {n:[nx,ny,nz],s,first,w,part,b,x}=own, [wx,wy,wz]=w, t=s[1], q=s[2];
    const right=c=>{let sum=b[c]+wx[c]*x[c-1]+wx[c+1]*x[c+1]+wy[c]*x[c-t]+wy[c+t]*x[c+t];if(!flat)sum+=wz[c]*x[c-q]+wz[c+q]*x[c+q];x[c]=sum*part[c];};
    x.fill(0);
    for(let turn=0;turn<4;turn++){for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)right(first+i+j*t+k*q);round(own,x);}
    for(let turn=0;turn<4;turn++){for(let k=nz-1;k>=0;k--)for(let j=ny-1;j>=0;j--)for(let i=nx-1;i>=0;i--)right(first+i+j*t+k*q);round(own,x);}
  }
  function lead(){
    for(let l=0;l<last;l++)down(levels[l],levels[l+1],halves[l]);
    few(levels[last]);
    for(let l=last-1;l>=0;l--)up(levels[l],levels[l+1],halves[l]);
  }
  // What cells that have `x` give through their sides.
  function gives(x,out){
    const [wx,wy,wz]=finest.w, one=finest.one;
    round(finest,x);
    for(let q=0;q<count;q++){
      const c=cells[q];
      let sum=one[c]*x[c]-wx[c]*x[c-1]-wx[c+1]*x[c+1]-wy[c]*x[c-sy]-wy[c+sy]*x[c+sy];
      if(!flat)sum-=wz[c]*x[c-sz]+wz[c+sz]*x[c+sz];
      out[c]=sum;
    }
  }
  const worst=()=>{let most=0;for(let q=0;q<count;q++){const v=Math.abs(r[cells[q]]);if(!(v<=most))most=v;}return most;};
  return {
    w:finest.w,b:r,
    // A nonuniform chart can restrict its residual to this box. Prepare
    // the coarser operators once for fixed face weights. Each call uses
    // b as input, starts from zero and returns borrowed scratch space.
    preconditioner(){
      joined(finest);
      for(let l=1;l<=last;l++)coarsen(levels[l-1],levels[l],halves[l-1]);
      return ()=>{lead();return finest.x;};
    },
    /**
     * Betters `p`, that starts from what it holds, until no cell misses what it is asked for by more than `enough`; it is left
     * as it is if none misses it by more than `least` times the most that any is asked for: no digits are left for that.
     * How many turns it took; −1 when it is not found. What was in `b` is used up.
     */
    solve(p,enough,least){
      joined(finest);
      const slack=least*worst(), within=Math.max(slack,enough), z=finest.x;
      gives(p,given);
      for(let q=0;q<count;q++){const c=cells[q];r[c]-=given[c];}
      let turns=0, most=worst();
      if(most<=slack){round(finest,p);return 0;}
      for(let l=1;l<=last;l++)coarsen(levels[l-1],levels[l],halves[l-1]);
      lead();
      let rho=0;
      for(let q=0;q<count;q++){const c=cells[q];way[c]=z[c];rho+=r[c]*z[c];}
      for(;;){
        if(++turns>2000)return -1;
        gives(way,given);
        let under=0;
        for(let q=0;q<count;q++){const c=cells[q];under+=way[c]*given[c];}
        const step=rho/under;
        for(let q=0;q<count;q++){const c=cells[q];p[c]+=step*way[c];r[c]-=step*given[c];}
        most=worst();
        if(!Number.isFinite(most))return -1;
        if(most<=within)break;
        lead();
        let now=0;
        for(let q=0;q<count;q++){const c=cells[q];now+=r[c]*z[c];}
        const more=now/rho;rho=now;
        for(let q=0;q<count;q++){const c=cells[q];way[c]=z[c]+more*way[c];}
      }
      round(finest,p);
      return turns;
    },
  };
}
