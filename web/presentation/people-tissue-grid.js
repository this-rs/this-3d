// Surface columns. Normal displacements of the fascia (f) and skin (s)
// are in mm. Fat occupies the interval s - f. Column energy (times two):
//   m (f - drive)^2 + k (s - f - thickening)^2 + p (s - stop)^2
// plus edge differences on each sheet. Longitudinal slip uses the same
// surface operator with its own tether. Coefficients are relative.
// Recursive aggregation is topological: a closed hand never welds the
// pad to the opposing palm, even when both occupy the same spatial cell.
function grid(n,edges,groups,depth){
  const array=()=>new Float64Array(n);
  const rows=Array.from({length:n},()=>[]);
  for(const [a,b,k] of edges){
    rows[a].push({j:b,k});
    rows[b].push({j:a,k});
  }
  const start=new Uint32Array(n+1),to=new Uint32Array(2*edges.length);
  const weight=new Float64Array(to.length),degree=array();
  let count=0;
  for(let i=0;i<n;i++){
    start[i]=count;
    for(const {j,k} of rows[i]){
      degree[i]+=k;weight[count]=k;to[count++]=j;
    }
  }
  start[n]=count;
  const g={n,start,to,weight,degree,m:array(),k:array(),p:array(),t:array(),
    f:array(),s:array(),u:array(),bf:array(),bs:array(),bu:array()};
  if(depth===1||n<16)return g;
  // Restriction sums forces. Prolongation gives each child the same
  // correction. Internal springs cancel in the coarse operator P' A P.
  const parent=new Int32Array(n).fill(-1),labels=[];
  for(let i=0;i<n;i++){
    if(parent[i]>=0)continue;
    const id=labels.length;
    labels.push(groups[i]);
    parent[i]=id;
    for(const {j} of rows[i])if(parent[j]<0&&groups[j]===groups[i])parent[j]=id;
  }
  if(labels.length>=.9*n)return g;
  const map=new Map(),coarse=[];
  for(const [a,b,k] of edges){
    const l=Math.min(parent[a],parent[b]),r=Math.max(parent[a],parent[b]);
    if(l===r)continue;
    const key=l*labels.length+r;
    const entry=map.get(key);
    if(entry)entry[2]+=k;
    else{const edge=[l,r,k];map.set(key,edge);coarse.push(edge);}
  }
  g.parent=parent;
  g.coarse=grid(labels.length,coarse,labels,depth-1);
  return g;
}

// Exact block relaxation (paired normal DOFs + longitudinal glide),
// or restrict the unbalanced tractions to the next coarser sheet.
function sweep(g,direction,restrict){
  const {n,start,to,weight,degree,m,k,p,t,f,s,u,bf,bs,bu,parent,coarse:c}=g;
  for(let i=direction===1?0:n-1;i>=0&&i<n;i+=direction){
    let rf=0,rs=0,ru=0;
    for(let edge=start[i];edge<start[i+1];edge++){
      const j=to[edge],w=weight[edge];
      rf+=w*f[j];rs+=w*s[j];ru+=w*u[j];
    }
    const a=m[i]+k[i]+degree[i],b=p[i]+k[i]+.56*degree[i],d=t[i]+.78*degree[i];
    rf+=bf[i];rs=bs[i]+.56*rs;ru=bu[i]+.78*ru;
    if(restrict){
      const h=parent[i];
      c.m[h]+=m[i];c.k[h]+=k[i];c.p[h]+=p[i];c.t[h]+=t[i];
      c.bf[h]+=rf-a*f[i]+k[i]*s[i];
      c.bs[h]+=rs-b*s[i]+k[i]*f[i];
      c.bu[h]+=ru-d*u[i];
    }else{
      const inv=1/(a*b-k[i]*k[i]);
      f[i]=(b*rf+k[i]*rs)*inv;
      s[i]=(a*rs+k[i]*rf)*inv;
      u[i]=ru/d;
    }
  }
}

function cycle(g){
  sweep(g,1,false);
  const c=g.coarse;
  if(c){
    c.bf.fill(0);c.bs.fill(0);c.bu.fill(0);
    c.m.fill(0);c.k.fill(0);c.p.fill(0);c.t.fill(0);
    c.f.fill(0);c.s.fill(0);c.u.fill(0);
    sweep(g,1,true);
    cycle(c);
    for(let i=0;i<g.n;i++){
      const h=g.parent[i];
      g.f[i]+=c.f[h];g.s[i]+=c.s[h];g.u[i]+=c.u[h];
    }
  }
  sweep(g,-1,false);
}

export function tissueGrid(groups,edges,depth=4){
  const g=grid(groups.length,edges,groups,depth);
  g.levels=[];
  for(let v=g;v;v=v.coarse)g.levels.push(v.n);
  g.solve=()=>{
    g.f.fill(0);g.s.fill(0);g.u.fill(0);
    cycle(g);
  };
  return g;
}
