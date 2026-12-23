// What a lattice is drawn with: one closed surface, in plain numbers. A sheet
// has two sides and a rim. A link that no face goes along is a cord, round,
// with rounded ends; so is a thread that a tear leaves behind. All that still
// holds is drawn, and nothing that is broken.
//
// It knows no renderer. Only sums, products, quotients and square roots: the
// native twin (`crates/lattice`) finds the same bits.

const HALF=Math.sqrt(.5), TURN=2*Math.PI;
const fail=message=>{throw new RangeError('lattice skin: '+message);};
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const size=value=>typeof value==='number'&&value>=1e-6&&value<=1e3;
const pairOf=(a,b)=>a<b?a+':'+b:b+':'+a;
const AXES=[[1,0,0],[0,1,0],[0,0,1]];

// The points of a circle, the first one twice, found by halving its quarters: a sine is not the same everywhere.
function circle(sides){
  let ring=[[1,0],[0,1],[-1,0],[0,-1]];
  while(ring.length<sides)ring=ring.flatMap(([x,y],i)=>{
    const [u,v]=ring[(i+1)%ring.length], s=x+u, t=y+v, long=Math.sqrt(s*s+t*t);
    return [[x,y],[s/long,t/long]];
  });
  return [...ring,ring[0]];
}
// Where each node is on a picture laid over the sheet at rest: along its two longest sides, from 0 to 1.
function spread(nodes){
  const box=AXES.map((_,k)=>nodes.reduce(([low,high],{position})=>[Math.min(low,position[k]),Math.max(high,position[k])],[Infinity,-Infinity]));
  const long=box.map(([low,high])=>high-low), short=long[2]<=long[0]&&long[2]<=long[1]?2:long[1]<=long[0]?1:0, [u,v]=[0,1,2].filter(k=>k!==short);
  return nodes.flatMap(({position})=>[u,v].map(k=>long[k]>0?(position[k]-box[k][0])/long[k]:0));
}

/**
 * The surface of a lattice made from `spec`. `thickness` is that of its faces, and `radius` that of its cords: half the
 * thickness for the threads of a sheet. `faces` are those of the lattice, or others: all turned the same way.
 */
export function createLatticeSkin(spec,options={}){
  if(!plain(spec)||!Array.isArray(spec.nodes)||!Array.isArray(spec.links))fail('expected what a lattice is made from');
  const unknown=Object.keys(options).find(name=>!['faces','thickness','radius','sides','uvs'].includes(name));
  if(unknown!==undefined)fail('unknown option '+unknown);
  const {nodes,links}=spec, n=nodes.length, {faces=spec.faces??[],thickness,radius=thickness===undefined?spec.contact?.radius:thickness/2,sides=8,uvs=spread(nodes)}=options;
  if(faces.length&&!size(thickness))fail('a sheet needs a thickness, 1e-6 to 1000 m');
  if(!size(radius))fail('a cord needs a radius, 1e-6 to 1000 m');
  if(![4,8,16,32].includes(sides))fail('a cord has 4, 8, 16 or 32 sides');
  if((!Array.isArray(uvs)&&!ArrayBuffer.isView(uvs))||uvs.length!==2*n||!uvs.every(Number.isFinite))fail('expected two uvs for each node');
  const ring=circle(sides), step=sides+1, half=faces.length?thickness/2:0;
  // Which face has each side, taken the way the face turns.
  const owner=new Map(), linkAt=new Map(links.map(({a,b},l)=>[pairOf(a,b),l])), sidesOf=([a,b,c])=>[[a,b],[b,c],[c,a]];
  faces.forEach((face,k)=>{
    if(!Array.isArray(face)||face.length!==3||new Set(face).size!==3||face.some(i=>!Number.isInteger(i)||i<0||i>=n))fail('faces['+k+'] must be three distinct nodes');
    for(const [a,b] of sidesOf(face)){
      if(owner.has(a+'>'+b))fail('faces['+k+'] is turned another way than faces['+owner.get(a+'>'+b)+'], or is one too many on a side');
      owner.set(a+'>'+b,k);
    }
  });
  const along=faces.map(face=>sidesOf(face).map(([a,b])=>linkAt.get(pairOf(a,b))??-1));
  // A link is within the surface when a face goes along it, or when it is the other diagonal of two that stand together.
  const covers=links.map(()=>[]);
  faces.forEach((face,k)=>sidesOf(face).forEach(([a,b],s)=>{
    const l=along[k][s], other=owner.get(b+'>'+a);
    if(l>=0)covers[l].push([k]);
    if(other===undefined||other<k)return;
    const across=linkAt.get(pairOf(face[(s+2)%3],faces[other].find(i=>i!==a&&i!==b)));
    if(across!==undefined)covers[across].push([k,other]);
  }));
  // A cord starts to turn round from the axis that its first link was the furthest from, at rest.
  const lean=links.map(({a,b})=>{const d=AXES.map((_,k)=>Math.abs(nodes[b].position[k]-nodes[a].position[k]));return d[0]<=d[1]&&d[0]<=d[2]?0:d[1]<=d[2]?1:2;});
  const lengths=links.map(({a,b,rest})=>rest??Math.sqrt([0,1,2].reduce((sum,k)=>{const d=nodes[b].position[k]-nodes[a].position[k];return sum+d*d;},0)));

  // Which triangles there are, and what they are made of: it changes only when something breaks or leaves.
  function weave(intact,gone){
    const stands=faces.map((face,k)=>face.every(i=>!gone[i])&&along[k].every(l=>l<0||intact[l]));
    const alive=faces.flatMap((_,k)=>stands[k]?[k]:[]), slots=new Int32Array(n).fill(-1), places=[], indices=[], rims=[];
    for(const k of alive)for(const i of faces[k])if(slots[i]<0){slots[i]=places.length;places.push(i);}
    for(const k of alive){
      const [a,b,c]=faces[k].map(i=>4*slots[i]);
      indices.push(a,b,c,c+1,b+1,a+1);
    }
    // Where a face has no neighbour, the two sides are joined.
    for(const k of alive)for(const [a,b] of sidesOf(faces[k])){
      const next=owner.get(b+'>'+a);
      if(next!==undefined&&stands[next])continue;
      const p=4*slots[a]+2, q=4*slots[b]+2;
      rims.push([a,b,k]);indices.push(p,p+1,q+1,p,q+1,q);
    }
    const drawn=places.flatMap(i=>Array.from({length:4},()=>[uvs[2*i],uvs[2*i+1]])).flat();
    // What holds under no face, followed from one end to the other: from the ends first, then round what has none.
    const loose=links.map(({a,b},l)=>intact[l]&&!gone[a]&&!gone[b]&&!covers[l].some(set=>set.every(k=>stands[k]))), at=Array.from({length:n},()=>[]), runs=[];
    links.forEach(({a,b},l)=>{if(loose[l]){at[a].push(l);at[b].push(l);}});
    const follow=(from,first)=>{
      const run={nodes:[from],links:[]};
      for(let i=from,l=first;l!==undefined;l=at[i].length===2?at[i].find(other=>loose[other]):undefined){
        loose[l]=false;i=links[l].a===i?links[l].b:links[l].a;run.links.push(l);run.nodes.push(i);
      }
      runs.push(run);
    };
    for(let i=0;i<n;i++)if(at[i].length!==2)for(const l of at[i])if(loose[l])follow(i,l);
    for(let i=0;i<n;i++)for(const l of at[i])if(loose[l])follow(i,l);
    let first=4*places.length;
    for(const run of runs){
      run.first=first;
      const rings=run.links.length+3, end=first+rings*step;
      // A pole, a ring half way to it, one at each node, and the same at the other end.
      for(let j=0;j+1<rings;j++)for(let s=0;s<sides;s++){const p=first+j*step+s, q=p+step;indices.push(p,p+1,q+1,p,q+1,q);}
      for(let s=0;s<sides;s++){const p=first+s, q=end-step+s;indices.push(end,p+1,p,end+1,q,q+1);}
      // A square of picture stays square on a cord: once round is once along.
      const turns=[0];
      for(const l of run.links)turns.push(turns.at(-1)+lengths[l]/(TURN*radius));
      const last=turns.at(-1);
      for(const v of [-.125,...turns,last+.125])for(let s=0;s<step;s++)drawn.push(s/sides,v);
      drawn.push(.5,-.25,.5,last+.25);
      first=end+2;
    }
    return {alive,places,rims,runs,slots,indices:Uint32Array.from(indices),uvs:Float32Array.from(drawn),vertices:first};
  }

  const up=new Float64Array(3*n), out=new Float64Array(3*n), faced=new Float64Array(3*faces.length);
  // Where the vertices are, and how they are turned, with the nodes at `x`. Returns the box that holds them.
  function dress({alive,places,rims,runs,slots},x,positions,normals){
    const low=[Infinity,Infinity,Infinity], high=[-Infinity,-Infinity,-Infinity];
    const put=(at,px,py,pz,nx,ny,nz)=>{
      positions[3*at]=px;positions[3*at+1]=py;positions[3*at+2]=pz;normals[3*at]=nx;normals[3*at+1]=ny;normals[3*at+2]=nz;
      if(px<low[0])low[0]=px;if(py<low[1])low[1]=py;if(pz<low[2])low[2]=pz;if(px>high[0])high[0]=px;if(py>high[1])high[1]=py;if(pz>high[2])high[2]=pz;
    };
    const count=places.length;
    up.fill(0,0,3*count);out.fill(0,0,3*count);
    for(const k of alive){
      const [a,b,c]=faces[k], i=3*a, j=3*b, l=3*c, ex=x[j]-x[i], ey=x[j+1]-x[i+1], ez=x[j+2]-x[i+2], gx=x[l]-x[i], gy=x[l+1]-x[i+1], gz=x[l+2]-x[i+2];
      const nx=ey*gz-ez*gy, ny=ez*gx-ex*gz, nz=ex*gy-ey*gx;
      faced[3*k]=nx;faced[3*k+1]=ny;faced[3*k+2]=nz;
      for(const node of faces[k]){const s=3*slots[node];up[s]+=nx;up[s+1]+=ny;up[s+2]+=nz;}
    }
    // The rim looks away from the sheet: across the side it closes, and across the face.
    for(const [a,b,k] of rims){
      const i=3*a, j=3*b, ex=x[j]-x[i], ey=x[j+1]-x[i+1], ez=x[j+2]-x[i+2], nx=faced[3*k], ny=faced[3*k+1], nz=faced[3*k+2];
      const ox=ey*nz-ez*ny, oy=ez*nx-ex*nz, oz=ex*ny-ey*nx, long=Math.sqrt(ox*ox+oy*oy+oz*oz);
      if(long===0)continue;
      for(const node of [a,b]){const s=3*slots[node];out[s]+=ox/long;out[s+1]+=oy/long;out[s+2]+=oz/long;}
    }
    for(let s=0;s<count;s++){
      const i=3*places[s], u=Math.sqrt(up[3*s]*up[3*s]+up[3*s+1]*up[3*s+1]+up[3*s+2]*up[3*s+2]), o=Math.sqrt(out[3*s]*out[3*s]+out[3*s+1]*out[3*s+1]+out[3*s+2]*out[3*s+2]);
      // Folded flat on itself, a sheet has no side there.
      const nx=u===0?0:up[3*s]/u, ny=u===0?1:up[3*s+1]/u, nz=u===0?0:up[3*s+2]/u, rx=o===0?nx:out[3*s]/o, ry=o===0?ny:out[3*s+1]/o, rz=o===0?nz:out[3*s+2]/o;
      const hx=half*nx, hy=half*ny, hz=half*nz;
      put(4*s,x[i]+hx,x[i+1]+hy,x[i+2]+hz,nx,ny,nz);put(4*s+1,x[i]-hx,x[i+1]-hy,x[i+2]-hz,-nx,-ny,-nz);
      put(4*s+2,x[i]+hx,x[i+1]+hy,x[i+2]+hz,rx,ry,rz);put(4*s+3,x[i]-hx,x[i+1]-hy,x[i+2]-hz,rx,ry,rz);
    }
    for(const {nodes:way,links:held,first} of runs){
      const last=held.length;
      // The way of each link; where two nodes are at one place, that of the link before.
      let dx=0, dy=0, dz=0, px=0, py=0, pz=0, ax=0, ay=0, az=0;
      const ahead=j=>{
        const a=3*way[j], b=3*way[j+1], ex=x[b]-x[a], ey=x[b+1]-x[a+1], ez=x[b+2]-x[a+2], long=Math.sqrt(ex*ex+ey*ey+ez*ez);
        px=dx;py=dy;pz=dz;
        if(long>0){dx=ex/long;dy=ey/long;dz=ez/long;}else if(j===0){dx=0;dy=1;dz=0;}
      };
      const around=(at,cx,cy,cz,tx,ty,tz,wide,forth,ex,ey,ez,more)=>{
        // A ring about the way (t): `a` is the first of its two axes, and what leans to the inside of a turn (e) is let out by `more`.
        const bx=ty*az-tz*ay, by=tz*ax-tx*az, bz=tx*ay-ty*ax;
        for(let s=0;s<step;s++){
          const [c,d]=ring[s], qx=c*ax+d*bx, qy=c*ay+d*by, qz=c*az+d*bz, lean=more*(qx*ex+qy*ey+qz*ez);
          if(forth===0)put(at+s,cx+wide*(qx+lean*ex),cy+wide*(qy+lean*ey),cz+wide*(qz+lean*ez),qx,qy,qz);
          else{
            const mx=HALF*(qx+forth*tx), my=HALF*(qy+forth*ty), mz=HALF*(qz+forth*tz);
            put(at+s,cx+wide*mx,cy+wide*my,cz+wide*mz,mx,my,mz);
          }
        }
      };
      const end=first+(last+3)*step;
      let tx=0, ty=0, tz=0;
      for(let j=0;j<=last;j++){
        const i=3*way[j], cx=x[i], cy=x[i+1], cz=x[i+2];
        if(j<last)ahead(j);
        if(j===0){
          // Across the first link, from the axis it was the furthest from; or from the next, should it now go along that one.
          for(let turn=0;turn<2;turn++){
            const axis=AXES[(lean[held[0]]+turn)%3], flat=axis[0]*dx+axis[1]*dy+axis[2]*dz;
            ax=axis[0]-flat*dx;ay=axis[1]-flat*dy;az=axis[2]-flat*dz;
            const long=Math.sqrt(ax*ax+ay*ay+az*az);
            if(long<1e-3&&turn===0)continue;
            ax/=long;ay/=long;az/=long;break;
          }
          tx=dx;ty=dy;tz=dz;
          around(first,cx,cy,cz,tx,ty,tz,radius,-1,0,0,0,0);put(end,cx-radius*dx,cy-radius*dy,cz-radius*dz,-dx,-dy,-dz);
          around(first+step,cx,cy,cz,tx,ty,tz,radius,0,0,0,0,0);
          continue;
        }
        // Between two links the ring stands half way, and is long enough there to be round along both, up to a sharp turn.
        let sx=dx, sy=dy, sz=dz, ex=0, ey=0, ez=0, more=0;
        if(j<last){
          const mx=px+dx, my=py+dy, mz=pz+dz, long=Math.sqrt(mx*mx+my*my+mz*mz), wx=dx-px, wy=dy-py, wz=dz-pz, bent=Math.sqrt(wx*wx+wy*wy+wz*wz);
          if(long>1e-6){
            sx=mx/long;sy=my/long;sz=mz/long;
            if(bent>0){ex=wx/bent;ey=wy/bent;ez=wz/bent;more=(long<1?2:2/long)-1;}
          }
        }
        // The axes turn with the way, and not about it.
        const flat=ax*sx+ay*sy+az*sz, both=1+tx*sx+ty*sy+tz*sz;
        if(both>1e-6){const by=flat/both;ax-=by*(tx+sx);ay-=by*(ty+sy);az-=by*(tz+sz);}
        tx=sx;ty=sy;tz=sz;
        around(first+(j+1)*step,cx,cy,cz,tx,ty,tz,radius,0,ex,ey,ez,more);
        if(j===last){around(first+(j+2)*step,cx,cy,cz,tx,ty,tz,radius,1,0,0,0,0);put(end+1,cx+radius*dx,cy+radius*dy,cz+radius*dz,dx,dy,dz);}
      }
    }
    return count||runs.length?{low,high}:{low:[0,0,0],high:[0,0,0]};
  }

  const whole={intact:links.map(()=>true),gone:new Uint8Array(n)};
  let seen=null, net=null, positions=new Float32Array(0), normals=new Float32Array(0), box={low:[0,0,0],high:[0,0,0]};
  const flags=list=>{
    const out=new Uint8Array(n);
    for(const i of list)out[i]=1;
    return out;
  };
  return {
    /** Three numbers a vertex, and two for `uvs`: the first `vertices` are in use. */
    get positions(){return positions;},
    get normals(){return normals;},
    get uvs(){return net?.uvs??new Float32Array(0);},
    /** Three a triangle, all in use, counter-clockwise from outside. */
    get indices(){return net?.indices??new Uint32Array(0);},
    get vertices(){return net?.vertices??0;},
    get low(){return box.low;},
    get high(){return box.high;},
    /**
     * Put the surface where the nodes are: `places` is three numbers for each. `intact` and `gone` are those of a state,
     * a checkpoint or a `peek`. Returns whether the triangles are others than before.
     */
    update(places,{intact=whole.intact,gone=[]}={}){
      if(places?.length!==3*n||intact.length!==links.length)fail('expected three numbers for each node, and whether each link is whole');
      const left=flags(gone), same=net&&seen.intact.every((flag,l)=>flag===intact[l])&&seen.gone.every((flag,i)=>flag===left[i]);
      if(!same){
        seen={intact:Array.from(intact),gone:left};net=weave(seen.intact,left);
        if(3*net.vertices>positions.length){positions=new Float32Array(3*net.vertices);normals=new Float32Array(3*net.vertices);}
      }
      box=dress(net,places,positions,normals);
      return !same;
    },
    /** A piece that left, to be drawn with what carries it: `nodes`, its whole `links`, and the `places` of its nodes there. */
    part({nodes:kept,links:held,places}){
      if(![kept,held,places].every(Array.isArray)||kept.length!==places.length||kept.some(i=>!(i in nodes))||held.some(l=>!(l in links)))fail('expected nodes, links and as many places as nodes');
      const x=new Float64Array(3*n), there=new Uint8Array(n).fill(1), whole=links.map(()=>false);
      kept.forEach((i,at)=>{there[i]=0;x.set(places[at],3*i);});
      for(const l of held)whole[l]=true;
      const own=weave(whole,there), part={positions:new Float32Array(3*own.vertices),normals:new Float32Array(3*own.vertices),uvs:own.uvs,indices:own.indices};
      return {...part,...dress(own,x,part.positions,part.normals)};
    },
  };
}

/** What `createLatticeSkin` or its `part` gives, as a node of a SceneV2 document: to be kept, sent, or drawn where Rust draws. */
export function latticeNode(id,{positions,normals,uvs,indices,vertices=positions.length/3},{material,uv=false,...rest}={}){
  return {id,mesh:{positions:Array.from(positions.subarray(0,3*vertices)),normals:Array.from(normals.subarray(0,3*vertices)),...(uv?{uvs:Array.from(uvs)}:{}),indices:Array.from(indices)},...(material===undefined?{}:{material}),...rest};
}
