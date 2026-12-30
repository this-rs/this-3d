// Dyadic finite volumes in longitude and latitude. The cell budget limits
// the number of active leaves, not the angular resolution of a coast.
import {maxOceanDepth,packOcean,readPlanetCurrents} from './ocean-atlas.js';
import {oceanPressure} from './ocean-pressure.js';

const tau=2*Math.PI;
function choose(worth){
  const ranks=worth.map((_,i)=>i);
  return {worth,oneOf:[ranks],apart:ranks.flatMap(i=>ranks.slice(i+1).map(j=>[i,j]))};
}

// A cut through a wet passage matters before the accuracy of the open
// water quadrature. First fit as many high-priority cuts as possible,
// then spend what remains on the steepest drag and Coriolis gradients.
// Questions are over *prefixes*, not 2^N unrelated per-cell decisions.
function allocation(cuts,slopes,limit,solver){
  const offers=n=>[...new Set([0,Math.ceil(n/2),Math.min(n,limit),n])].sort((a,b)=>a-b);
  const a=offers(cuts);
  const b=a.map(n=>[...new Set([...offers(slopes),Math.min(slopes,limit-n)])]
    .filter(v=>v>=0&&v+n<=limit).sort((a,b)=>a-b));
  if(!solver){
    const i=a.findLastIndex(n=>n<=limit);
    return [a[i],b[i].at(-1)];
  }
  const receipt=solver.descend({...choose(a.map(n=>n+1)),children:b.map((list,i)=>({
    because:[i],left:cuts+slopes,question:choose(list.map(n=>n+1)),
  }))});
  if(receipt.status!=='ok'||receipt.scales.some(s=>s.cut||s.proved!==s.parts))
    throw Error('Unresolved ocean detail: '+receipt.status);
  const i=receipt.parts.find(p=>p.path.length===0).taken[0];
  const j=receipt.parts.find(p=>p.path[0]===i).taken[0];
  return [a[i],b[i][j],receipt];
}

function survey(height,width,budget,solver,layer){
  const size=2**maxOceanDepth,span=width*size,step=tau/span;
  const nodes=[],ends=[],scales=[];
  let probes=0,leaves=width*width/2;
  const sin=i=>Math.sin(step*i-Math.PI/2),cos=i=>Math.cos(step*i-Math.PI/2);
  function wet(i,j){
    const a=step*(i%span)-Math.PI,c=cos(j);
    const h=height(c*Math.sin(a),c*Math.cos(a),sin(j));
    if(!Number.isFinite(h))throw RangeError('Expected finite ocean bed elevations');
    probes++;
    return Math.max(0,Math.min(layer,-h));
  }
  function cell(i,j,s,parent,centre=wet(i+s/2,j+s/2)){
    const q=s/4,a=cos(j+q),b=cos(j+3*q);
    const child=[wet(i+q,j+q),wet(i+3*q,j+q),wet(i+q,j+3*q),wet(i+3*q,j+3*q)];
    const volume=(a*(child[0]+child[1])+b*(child[2]+child[3]))/(2*(a+b));
    // Test both sides of narrow ridges. Reuse the quarter samples as
    // centres when the descent opens children. A dry final centre is
    // never a shortcut between disconnected wet corners.
    const l=wet(i,j+2*q),r=wet(i+s,j+2*q),t=wet(i+2*q,j),bott=wet(i+2*q,j+s);
    const lo=Math.min(centre,...child,l,r,t,bott),hi=Math.max(centre,...child,l,r,t,bott);
    const cut=lo===0&&hi>0;
    // Alternating corners are ambiguous passages. Also promote a
    // potential bridge when opposing wet faces have a dry centre.
    const [nw,ne,sw,se]=child;
    const passage=(nw&&se&&!ne&&!sw)||(ne&&sw&&!nw&&!se)||(!centre&&((l&&r)||(t&&bott)));
    const turn=Math.abs(sin(j+s)-sin(j))/(.32+Math.abs(sin(j+2*q)));
    const score=(passage?1:0)+(hi-lo)/layer+Math.abs(volume-centre)/layer+turn;
    const lon=step*(i+2*q)-Math.PI;
    nodes.push({i,j,s,parent,child:0,depth:centre?(4*volume+centre)/5:0,
      cos:cos(j+2*q),sin:sin(j+2*q),east:Math.sin(lon),front:Math.cos(lon),childDepth:child,cut,score});
  }
  for(let j=0;j<span/2;j+=size)for(let i=0;i<span;i+=size)cell(i,j,size,-1);
  let start=0;
  for(let level=0;;level++){
    const end=nodes.length;
    ends.push(end);
    if(level===maxOceanDepth||budget-leaves<3)break;
    const cuts=[],slopes=[];
    for(let i=start;i<end;i++){
      const c=nodes[i];
      if(c.cut)cuts.push(i);
      else if(c.depth&&c.score>.22)slopes.push(i);
    }
    if(!cuts.length&&!slopes.length)break;
    // Keep room for straits discovered on the next scale. Uniform seas
    // need no reserve. The last scale can spend all remaining leaves.
    const left=Math.floor((budget-leaves)/3);
    const limit=level+1===maxOceanDepth||!cuts.length?left:Math.ceil(.6*left);
    const [a,b,receipt]=allocation(cuts.length,slopes.length,limit,solver);
    scales.push({level,cuts:cuts.length,slopes:slopes.length,split:a+b,receipt});
    const byError=(i,j)=>nodes[j].score-nodes[i].score||i-j;
    const open=cuts.sort(byError).slice(0,a).concat(slopes.sort(byError).slice(0,b));
    if(!open.length)break;
    // Preserve row and parent order in the compact tree.
    for(const k of open.sort((i,j)=>i-j)){
      const c=nodes[k],s=c.s/2;
      c.child=nodes.length;
      for(let q=0;q<4;q++)cell(c.i+(q%2)*s,c.j+(q>>1)*s,s,k,c.childDepth[q]);
    }
    leaves+=3*open.length;
    start=end;
  }
  function at(i,j){
    let k=Math.floor(j/size)*width+Math.floor(i/size);
    for(let c=nodes[k];c.child;c=nodes[k])
      k=c.child+Number(i>=c.i+c.s/2)+2*Number(j>=c.j+c.s/2);
    return k;
  }
  return {nodes,ends,span,step,at,wet,cos,sin,scales,leaves,get probes(){return probes;}};
}

// All cells share corners. A fine point in the middle of a coarser wet
// edge takes its value from the endpoints. This is the same constraint
// needed by the terrain rings to avoid a crack at a change of scale.
function topology({nodes,span,step,at,wet,cos,sin}){
  const corners=[],vertices=[],keys=new Map(),edges=[];
  function knot(i,j){
    i=j===0||j===span/2?0:i%span;
    const k=j*span+i;
    if(!keys.has(k)){
      const a=i*step-Math.PI;
      keys.set(k,vertices.length);
      vertices.push({i,j,east:Math.sin(a),front:Math.cos(a),sin:sin(j),cos:cos(j),
        values:new Float64Array(9),weight:0,closed:0});
    }
    return keys.get(k);
  }
  for(const c of nodes){
    if(c.child||!c.depth)continue;
    const {i,j,s}=c;
    c.slot=corners.length/4;
    corners.push(knot(i,j),knot(i+s,j),knot(i,j+s),knot(i+s,j+s));
    for(let k=c.slot*4;k<c.slot*4+4;k++)vertices[corners[k]].weight+=1/s;
  }
  function edge(a,b,axis,start,length){
    const p=nodes[a],q=nodes[b];
    if(!p.depth&&!q.depth)return;
    const x=axis?start:q.i,y=axis?q.j:start;
    const depth=t=>wet(x+(axis?t:0),y+(axis?0:t));
    const sill=p.depth&&q.depth?Math.min(p.depth,q.depth,(depth(.25*length)+depth(.75*length))/2):0;
    const near=vertices[knot(x,y)],far=vertices[knot(x+axis*length,y+(1-axis)*length)];
    if(!sill){
      near.closed|=1<<axis;far.closed|=1<<axis;
    }else{
      const c=cos(y+(1-axis)*length*.5),distance=.5*(p.s+q.s)*(axis?1:c);
      const area=sill*length*(axis?c:1);
      edges.push({a,b,axis,w:area/distance,area,q:0});
    }
    if(p.s===q.s)return;
    const large=p.s>q.s?p:q;
    if(!large.depth)return;
    const k=4*large.slot+(p===large?axis+1:0),base=axis?large.i:large.j;
    const lo=vertices[corners[k]],hi=vertices[corners[k+(axis?1:2)]];
    for(const [v,t] of [[near,start],[far,start+length]])if(t>base&&t<base+large.s)
      v.between={lo,hi,f:(t-base)/large.s};
  }
  for(let a=0;a<nodes.length;a++){
    const {i,j,s,child}=nodes[a];
    if(child)continue;
    // East and south only, so the two neighbours have exactly one
    // common transport. No flux crosses the zero-length polar face.
    for(let t=j;t<j+s;){
      const b=at((i+s)%span,t),length=Math.min(s,nodes[b].s);
      edge(a,b,0,t,length);t+=length;
    }
    if(j+s<span/2)for(let t=i;t<i+s;){
      const b=at(t,j+s),length=Math.min(s,nodes[b].s);
      edge(a,b,1,t,length);t+=length;
    }
  }
  return {corners,vertices,edges};
}

function reconstruct(nodes,{corners,vertices,edges},axis){
  const k=axis*3;
  for(const c of nodes){c.u=0;c.v=0;}
  for(const f of edges){
    const a=nodes[f.a],b=nodes[f.b];
    if(f.axis){a.v+=f.q;b.v+=f.q;}
    else{a.u+=f.q;b.u+=f.q;}
  }
  for(const c of nodes)if(c.slot!==undefined){
    const east=c.u/(2*c.s*c.depth),south=c.v/(2*c.s*c.depth*c.cos);
    for(let l=c.slot*4;l<c.slot*4+4;l++){
      // Near a change of scale, the two centres are not equidistant
      // from their shared corner. Inverse span reproduces linear shear.
      const v=vertices[corners[l]],d=v.values,w=1/(v.weight*c.s);
      d[k]+=w*(east*c.front-south*c.sin*c.east);
      d[k+1]+=w*(-east*c.east-south*c.sin*c.front);
      d[k+2]+=w*south*c.cos;
    }
  }
  for(const v of vertices){
    const d=v.values;
    if(v.closed&1){
      const e=d[k]*v.front-d[k+1]*v.east;
      d[k]-=e*v.front;d[k+1]+=e*v.east;
    }
    if(v.closed&2){
      const s=d[k+2]*v.cos-(d[k]*v.east+d[k+1]*v.front)*v.sin;
      d[k]+=s*v.sin*v.east;d[k+1]+=s*v.sin*v.front;d[k+2]-=s*v.cos;
    }
  }
}

function join(v){
  if(v.between){
    const {lo,hi,f}=v.between;
    join(lo);join(hi);
    for(let i=0;i<9;i++)v.values[i]=(1-f)*lo.values[i]+f*hi.values[i];
    v.between=null;
  }
}

/** Adapt the pressure unknowns and the face quadrature to the measured
 * bed. On a certified build the optional solver is generation.wasm.
 * Without WASM the same two prefix maxima have closed-form solutions. */
export function createPlanetCurrents({height,solver,budget=12288}={},layer,slab){
  if(typeof height!=='function'||!Number.isInteger(budget)||budget<256||budget>16000)
    throw RangeError('Expected an ocean bed and a budget of 256 to 16000 cells');
  const width=budget>=8192?64:budget>=2048?32:16;
  const tree=survey(height,width,budget,solver,layer);
  const chart=topology(tree),{edges,corners,vertices}=chart;
  const {nodes,ends,leaves,scales}=tree;
  const project=oceanPressure(width,nodes,ends,edges);
  let residual=0;
  for(let axis=0;axis<3;axis++){
    for(const c of nodes)if(c.slot!==undefined){
      const e=axis===2?-c.cos:c.sin*(axis===0?c.east:c.front);
      const s=axis===2?0:axis===0?c.front:-c.east;
      const wind=slab(e,s,c.sin,c.depth);
      c.u=wind.east;c.v=wind.south;
    }
    for(const f of edges){
      const a=nodes[f.a],b=nodes[f.b];
      f.q=.5*f.area*(f.axis?a.v+b.v:a.u+b.u);
    }
    residual=Math.max(residual,project());
    reconstruct(nodes,chart,axis);
  }
  vertices.forEach(join);
  const field=readPlanetCurrents(packOcean(width,nodes,corners,vertices));
  return {...field,residual,leaves,scales,probes:tree.probes,levels:ends.length};
}
