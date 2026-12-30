// The leaves of a spherical quadtree share one pressure problem. Keep
// both halves of a subdivided face, including their different sills.
// Combine shared apertures and rescale by the new centre distance.
// Coarse levels only guide the search. The residual is
// always measured on the original fine faces, even in a narrow strait.
import {createBoxPressure} from './box-pressure.js';

function root(width,edges){
  const height=width/2,stride=width+2,first=stride+1,n=width*height;
  const box=createBoxPressure({size:[width,height,1],dims:2,wide:[stride,height+2,1],
    stride:[1,stride,0],first,wrapped:[true,false],cells:[]});
  const index=i=>first+i+2*Math.floor(i/width);
  for(const {b,axis,w} of edges)box.w[axis][index(b)]+=w;
  for(let i=first;i<first+height*stride;i+=stride)box.w[0][i+width]=box.w[0][i];
  const turn=box.preconditioner(),b=new Float64Array(n),x=new Float64Array(n);
  return {b,x,lead(){
    for(let i=0;i<n;i++)box.b[index(i)]=b[i];
    const y=turn();
    for(let i=0;i<n;i++)x[i]=y[index(i)];
  }};
}

function graph(width,nodes,ends,level,edges){
  if(!level)return root(width,edges);
  const n=ends[level],start=ends[level-1],parent=new Uint32Array(n);
  for(let i=0;i<n;i++)parent[i]=i<start?i:nodes[i].parent;
  const offset=new Uint32Array(n+1),weight=new Float64Array(2*edges.length);
  const column=new Uint32Array(weight.length),diag=new Float64Array(n),coarse=[];
  for(const {a,b,w,axis} of edges){
    offset[a+1]++;offset[b+1]++;
    diag[a]+=w;diag[b]+=w;
    const i=parent[a],j=parent[b];
    if(i!==j)coarse.push({a:i,b:j,w:w*(nodes[a].s+nodes[b].s)/(nodes[i].s+nodes[j].s),axis});
  }
  for(let i=0;i<n;i++)offset[i+1]+=offset[i];
  const head=offset.slice(),inverse=diag.map(w=>w?1/w:0);
  const active=[];
  for(let i=0;i<n;i++)if(diag[i])active.push(i);
  for(const {a,b,w} of edges){
    const l=head[a]++,r=head[b]++;
    column[l]=b;column[r]=a;
    weight[l]=weight[r]=w;
  }
  const next=graph(width,nodes,ends,level-1,coarse);
  const b=new Float64Array(n),x=new Float64Array(n);
  return {b,x,lead(){
    // Symmetric Gauss-Seidel above and below the same coarse correction
    // as the free-surface solver. Interior tree nodes have zero diagonal.
    for(let k=0;k<active.length;k++){
      const i=active[k];
      let v=b[i];
      for(let j=offset[i];j<offset[i+1];j++)if(column[j]<i)v+=weight[j]*x[column[j]];
      x[i]=v*inverse[i];
    }
    next.b.fill(0);
    for(let k=0;k<active.length;k++){
      const i=active[k];
      let v=0;
      for(let j=offset[i];j<offset[i+1];j++)if(column[j]>i)v+=weight[j]*x[column[j]];
      next.b[parent[i]]+=v;
    }
    next.lead();
    for(let k=0;k<active.length;k++){const i=active[k];x[i]+=next.x[parent[i]];}
    for(let k=active.length-1;k>=0;k--){
      const i=active[k];
      let v=b[i];
      for(let j=offset[i];j<offset[i+1];j++)v+=weight[j]*x[column[j]];
      x[i]=v*inverse[i];
    }
  }};
}

export function oceanPressure(width,nodes,ends,edges){
  const {b,x,lead}=graph(width,nodes,ends,ends.length-1,edges);
  const n=b.length,p=new Float64Array(n),way=new Float64Array(n),given=new Float64Array(n);
  function dot(a,b){
    let s=0;
    for(let i=0;i<n;i++)s+=a[i]*b[i];
    return s;
  }
  // The solve uses the oriented face fluxes and returns the projected
  // fluxes in place. A single shared number is both cells' boundary.
  return ()=>{
    b.fill(0);p.fill(0);
    for(const {a,b:j,q} of edges){b[a]-=q;b[j]+=q;}
    let rho=0;
    for(let pass=0;;pass++){
      let worst=0;
      for(let i=0;i<n;i++)worst=Math.max(worst,Math.abs(b[i]));
      if(worst<=1e-8)break;
      if(pass===2000||!Number.isFinite(worst))throw Error('Ocean pressure did not converge');
      lead();
      const next=dot(b,x),ratio=pass?next/rho:0;
      rho=next;
      for(let i=0;i<n;i++)way[i]=x[i]+ratio*way[i];
      given.fill(0);
      for(const {a,b:j,w} of edges){
        const q=w*(way[a]-way[j]);
        given[a]+=q;given[j]-=q;
      }
      const step=rho/dot(way,given);
      for(let i=0;i<n;i++){p[i]+=step*way[i];b[i]-=step*given[i];}
    }
    let residual=0;
    b.fill(0);
    for(const f of edges){
      f.q+=f.w*(p[f.a]-p[f.b]);
      b[f.a]-=f.q;b[f.b]+=f.q;
    }
    for(let i=0;i<n;i++)residual=Math.max(residual,Math.abs(b[i]));
    return residual;
  };
}
