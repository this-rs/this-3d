// The atlas also contains a painted nail. Reconstruct the plate against
// the actual distal pad of each export, including the reduced street mesh.
import {BufferAttribute,BufferGeometry,DynamicDrawUsage,Mesh,
  Matrix4,Vector3} from 'three';
import {plateMaterial} from './people-keratin.js';
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z);
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const names=['Thumb','Index','Middle','Ring','Pinky'];
const dot=(p,a)=>p.dot(a);
const NX=12,NY=14;

const mix=(a,b,t)=>a+(b-a)*t;
const fraction=x=>Number.isFinite(x)?clamp(x,0,1):0;
// Signed offsets (m) from the plate. The five adherent rows follow
// its exact triangle slopes up to the sulcus. The crown and shoulder
// then transfer the outer epidermis to the moving pad.
const lipWidth=[-.00035,-.000236,-.00014,-.000066,-.000022,.000036,.000108,.00022,.000397,.00061,.00085,.00111,.001335];
const lipRise=[.000008,.000016,.000027,.000041,.000034,.000059,.000154,.000238,.000271,.00021,.000104,.000022,-.000029];
const padBlend=[0,0,0,0,0,0,.005,.024,.094,.29,.62,.91,1];
const rimCount=lipWidth.length,wallCount=4,arcSteps=3;
const filmRows=5;

// Keep the two hands related, with smaller differences between homologous
// digits. The fallback uses the actual exported phalanx dimensions.
function morphology(profile,digit,side,radius,end){
  const age=fraction(((profile.age??35)-24)/64);
  const seed=profile.seed??(Math.round(radius*1e5)+65537*Math.round(end*1e5));
  function noise(key){
    let h=Math.imul(seed^key,0x9e3779b1);
    h=Math.imul(h^h>>>16,0x85ebca6b);
    h=Math.imul(h^h>>>13,0xc2b2ae35);
    return ((h^h>>>16)>>>0)/2147483648-1;
  }
  const trait=k=>.49*noise(k)+.34*noise(k+41*(digit+1))+.17*noise(k+41*(digit+(side==='Left'?6:11)));
  const fat=clamp(((profile.fatMm??10)-10)/30,-.3,1);
  // Jung et al. (doi:10.5999/aps.2015.42.6.753) measure the chord
  // between the side grooves and the span from fold to FINGERTIP.
  // Allow for the exposed pad beyond the trimmed plate. Keep a weak
  // phalangeal prior for unusually long or short terminal segments.
  const width=radius*[.759,.759,.771,.743,.708][digit]*(1+.072*trait(1)-.047*fat);
  const ratio=[.975,.928,.933,.93,.92][digit]+.092*trait(2)+.028*trait(27);
  const tilt=.068*trait(3);
  const tip=end-radius*([.263,.308,.315,.302,.34][digit]+.047*trait(4));
  const span=mix(2*width/ratio,end*[.64,.62,.63,.61,.56][digit],.09);
  const length=clamp(span-(end-tip),1.53*width,Math.min(.73*end,2.24*width));
  const curvature=[.74,.695,.666,.63,.591][digit]+.045*trait(18)+.039*age;
  // Longitudinal ultrasound means (Bellinato et al., PMC10020276).
  const depth=clamp([.475,.465,.46,.45,.415][digit]*.001*(1+.05*age+.19*trait(5)),.0003,.00058);
  // Bed thickness medians in mm, 210 participants (PMC13771313, table 2).
  const bedMm=[1.4,1.2,1.3,1.3,.9][digit]*(1+.13*trait(14)+.08*fat);
  const moon=clamp([.192,.134,.103,.08,.048][digit]+.07*trait(6)-.04*age,.016,.25);
  const edge=clamp(.061+.061*trait(7)+.023*trait(23)+.21*(tip/end-.89),.016,.138);
  const hue=clamp(.55*(profile.skin??.44)+.2+.18*trait(8),0,1);
  const phase=3.14*(1+noise(17+digit+(side==='Left'?0:5)));
  const roughness=clamp(.282+.1*age+.067*trait(9),.242,.47);
  // Lateral inset at the two ends of the bed and central curvature
  // of the proximal fold. The index and thumb have broader shoulders.
  const taper=clamp([.123,.136,.146,.152,.172][digit]+.042*trait(10),.095,.197);
  const arch=clamp([.156,.184,.198,.207,.222][digit]+.078*trait(11),.102,.263);
  const rootInset=.176+.053*trait(21);
  const flare=.036*trait(22);
  const tipBend=clamp([.079,.092,.113,.126,.139][digit]+.067*trait(24),.042,.19);
  const corner=clamp(.71+.31*trait(25),.36,1);
  // Both wall curvatures must dominate the lateral drift.
  const limit=Math.min(.045-flare,.064+flare)-.004;
  const slant=clamp(.033*trait(26),-limit,limit);
  const fold=clamp(.97+.19*trait(12)+.07*fat,.8,1.22);
  const sensitivity=clamp(1+.12*trait(13)+.05*((profile.muscle??1)-1)-.13*fat,.76,1.21);
  // Hydration controls scattering and specular width together. Fluting
  // is correlated between hands but grows independently on each plate.
  // These are bounded rendering priors, inferred from the source profile.
  const hydration=clamp(.57+.32*trait(14)+.13*trait(18)-.21*age,.09,.94);
  const perfused=clamp(.82+.31*trait(15)+.37*((profile.blood??1)-1)-.13*age,.35,1.22);
  const fluting=clamp(.62+.62*trait(16)+.54*age,.22,1.64);
  const fan=clamp(.08+.21*trait(19),-.15,.31);
  const rake=.036*trait(20);
  const matrix={
    camber:trait(28),drift:trait(29),band:trait(30),sweep:trait(31),
    lanes:Array.from({length:9},(_,i)=>trait(32+i)),
  };
  return {matrix,curvature,bedMm,rootInset,flare,tipBend,corner,slant,hydration,perfused,fluting,fan,rake,age,width,length,tilt,tip,depth,moon,edge,hue,phase,roughness,taper,arch,fold,sensitivity};
}

// Cubic B-spline in the matrix's transverse coordinate. Follow the same
// divergent growth frame as the material. Limit the spatial bandwidth to
// the support lattice, leaving finer striations to the optical normal.
function matrixLane(h,traits,width){
  const x=h.x/(1+traits.fan*clamp(h.y/traits.length,-.5,.5));
  const u=clamp(4+x/Math.max(.0011,width/3),1,6.999);
  const i=Math.floor(u),t=u-i,s=1-t,k=traits.matrix.lanes;
  return (s**3*k[i-1]+(4-6*t*t+3*t**3)*k[i]+(4-6*s*s+3*s**3)*k[i+1]+t**3*k[i+2])/6;
}

function plateRelief(h,traits,width){
  const {matrix:m,depth,fluting,length}=traits,{r,t}=h;
  // Keep the first supporting strip under the cuticle and side folds
  // unchanged. The relief ends at the sides but runs to the free edge.
  const u=fraction((1-Math.abs(r))*NX/2-1),v=fraction((t*NY-1)/2);
  if(!u||!v)return 0;
  const arch=(1-r*r)**2;
  const crown=.26*m.camber*(1-.61*t)+.47*r*m.drift*(.31+t);
  const lane=matrixLane(h,traits,width);
  // A local variation in growth crosses several lanes at once. Its
  // position bows towards the lunula and follows the matrix asymmetry.
  const offset=(t-.56-.18*m.band+.091*r*r+.077*m.sweep*r)*length;
  const band=Math.exp(-((offset/Math.max(.001,length/NY))**2));
  const profile=arch*crown+.144*fluting*lane+.087*m.sweep*band;
  return depth*clamp(profile,-.29,.29)*u*v*v*(3-2*v);
}

// Intersect the actual phalanx with successive transverse planes. A wide
// strip across the dorsal shell determines the roll of the broad, flatter
// thumb. The other fingers keep a stronger prior on the hand's dorsal axis.
function sections(tri,end,thumb){
  const rings=[];
  for(const t of [.29,.42,.55,.68,.78]){
    const y=end*t,points=[];
    for(const {A,B,C} of tri)for(const [a,b] of [[A,B],[B,C],[C,A]]){
      if((a.y<y)===(b.y<y))continue;
      points.push(a.clone().lerp(b,(y-a.y)/(b.y-a.y)));
    }
    if(points.length>=6)rings.push({t,points});
  }
  if(rings.length<3)return;
  let best;
  const max=thumb?17:9;
  for(let i=-max;i<=max;i++){
    const angle=i*Math.PI/90,c=Math.cos(angle),s=Math.sin(angle);
    const slices=[];
    let cost=angle*angle*(thumb?.012:.12);
    for(const {t,points} of rings){
      let left=Infinity,right=-Infinity;
      for(const p of points){
        const x=p.x*c-p.z*s;
        left=Math.min(left,x);
        right=Math.max(right,x);
      }
      const center=.5*(left+right),radius=.5*(right-left);
      // Support in two oblique directions resists sparse tessellation near
      // the crown. Compare signed heights on either side of the centre.
      let a=-Infinity,b=-Infinity;
      for(const p of points){
        const x=p.x*c-p.z*s-center,z=p.z*c+p.x*s;
        a=Math.max(a,z+.68*x);
        b=Math.max(b,z-.68*x);
      }
      cost+=((a-b)/radius)**2/rings.length;
      slices.push({t,center,radius});
    }
    if(!best||cost<best.cost)best={cost,slices,c,s};
  }
  const {slices}=best;
  let t=0,x=0;
  for(const a of slices){t+=a.t;x+=a.center;}
  t/=slices.length;x/=slices.length;
  let num=0,den=0;
  for(const a of slices){num+=(a.t-t)*(a.center-x);den+=(a.t-t)**2;}
  const radius=(slices[0].radius+2*slices[1].radius+slices[2].radius)/4;
  if(radius<.003||radius>.02)return;
  const slope=clamp(num/den,-.21*radius,.21*radius);
  return {...best,radius,centerAt:y=>x+slope*(y/end-t)};
}

function fingertip(body,side,digit,mask,profile,guard){
  const {skeleton:s,geometry:{index,attributes:{position:p,skinIndex:j,uv}}}=body;
  const name=side+'Hand'+names[digit];
  const id=s.bones.findIndex(b=>b.name===name+'3');
  if(id<2||!uv||!index)return;
  const at=i=>v().setFromMatrixPosition(s.boneInverses[i].clone().invert());
  const joint=at(id),forward=joint.clone().sub(at(id-1)).normalize();
  const ids=[],points=new Map();
  let end=0;
  for(let i=0;i<p.count;i++){
    const bone=j.getX(i);
    if(bone!==id&&bone!==id-1)continue;
    const q=v().fromBufferAttribute(p,i).sub(joint);
    points.set(i,q);
    if(bone===id){ids.push(i);end=Math.max(end,dot(q,forward));}
  }
  if(ids.length<12||end<.009)return;
  const axis=v();
  for(const i of ids)if(dot(points.get(i),forward)>end*.84)axis.add(points.get(i));
  axis.normalize();
  const sign=side==='Left'?1:-1;
  const up=digit===0?v(.09*sign,0,.99):v(sign,0,(digit-2)*.049);
  up.addScaledVector(axis,-up.dot(axis)).normalize();
  const lateral=v().crossVectors(axis,up);
  const local=new Map();
  let donor,score=Infinity;
  end=0;
  for(const [i,p] of points){
    const q=v(dot(p,lateral),dot(p,axis),dot(p,up));
    local.set(i,q);
    end=Math.max(end,q.y);
    // A pigment sample from the same phalanx just behind the cuticle.
    const d=Math.hypot(q.x,q.y+.005,Math.min(q.z-.005,0));
    if(d<score){score=d;donor=i;}
  }
  const tri=[];
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
    const A=local.get(a),B=local.get(b),C=local.get(c);
    if(!A||!B||!C)continue;
    const det=(B.x-A.x)*(C.y-A.y)-(C.x-A.x)*(B.y-A.y);
    if(Math.abs(det)>1e-12)tri.push({a,b,c,A,B,C,det});
  }
  const section=sections(tri,end,digit===0);
  if(!section)return;
  const {c,s:roll,radius,centerAt}=section;
  const rest=lateral.clone();
  lateral.multiplyScalar(c).addScaledVector(up,-roll);
  up.multiplyScalar(c).addScaledVector(rest,roll);
  for(const q of local.values())q.set(q.x*c-q.z*roll,q.y,q.z*c+q.x*roll);
  for(const f of tri){
    const {A,B,C}=f;
    f.det=(B.x-A.x)*(C.y-A.y)-(C.x-A.x)*(B.y-A.y);
  }
  const traits=morphology(profile,digit,side,radius,end);
  let {width,tip}=traits;
  const {length}=traits;
  // Shoot along the local dorsal normal. Choosing the highest hit keeps
  // the plate on the dorsal shell even near the arched sides of the nail.
  function sample(x,y){
    let best;
    for(const {a,b,c,A,B,C,det} of tri){
      if(Math.abs(det)<1e-12)continue;
      const u=((x-A.x)*(C.y-A.y)-(y-A.y)*(C.x-A.x))/det;
      const w=((B.x-A.x)*(y-A.y)-(B.y-A.y)*(x-A.x))/det;
      if(u<-.00001||w<-.00001||u+w>1.00001)continue;
      const z=A.z*(1-u-w)+B.z*u+C.z*w;
      if(!best||z>best.z)best={a,b,c,u,w,z};
    }
    return best;
  }
  // Keep the side walls close to parallel over the middle of the pad.
  // Choose the high-order rounding term from the two tangents meeting
  // at a corner. Their product stays below the singular Jacobian of
  // an exact quarter-turn, leaving room for lateral asymmetry and tilt.
  const ends=[true,false].map(root=>{
    const inset=root?traits.rootInset:traits.taper;
    const side=root?.064+traits.flare:.045-traits.flare;
    const bend=root?traits.arch:traits.tipBend;
    const order=root?4:4+2*traits.corner;
    const slope=2*side+order*(inset-side);
    const budget=.89*(1-inset);
    const corner=(budget*(1-bend)-2*bend*slope)/(order*slope+budget);
    return {side,round:inset-side,bend,corner,order};
  });
  // Concentrate the same samples around the four turns.
  const space=u=>u*(1+.205*(1-u*u));
  const grid=[];
  // A coarser simplification may have shortened one of the lateral edges.
  // Refit the entire patch symmetrically rather than clipping one sample.
  for(let pass=0;pass<6;pass++){
    grid.length=0;
    rows: for(let row=0;row<=NY;row++){
      const b=space(2*row/NY-1),t=.5*(1+b);
      const {side,round,bend,corner,order}=ends[b<0?0:1];
      const half=1-side*b*b-round*Math.abs(b)**order+traits.rake*b;
      const offset=traits.slant*b*b+.012*Math.sin(traits.phase)*b;
      for(let col=0;col<=NX;col++){
        const r=space(2*col/NX-1);
        const arch=1-bend*r*r-corner*Math.abs(r)**order;
        const y=tip-length*.5*(1-b*arch)
          +width*r*(traits.tilt*t+.026*(1-t)*Math.cos(traits.phase));
        const x=centerAt(y)+width*(r*half+offset);
        const hit=sample(x,y);
        if(!hit)break rows;
        grid.push({...hit,r,t,x:x-centerAt(tip-length*.5),y:y-tip+length*.5});
      }
    }
    if(grid.length===(NX+1)*(NY+1))break;
    width*=.953;
    tip-=.041*radius;
  }
  if(grid.length!==(NX+1)*(NY+1))return;
  traits.tip=tip;
  // Diffuse the scan's small facets in material space. Preserve the broad
  // transverse arch of this finger and seat the rigid plate as a whole.
  let surface=grid.map(a=>a.z);
  for(let pass=0;pass<6;pass++){
    surface=surface.map((z,i)=>{
      const x=i%(NX+1),y=Math.floor(i/(NX+1));
      const smooth=(j,n,d)=>j===0||j===n?0:surface[i-d]+surface[i+d]-2*z;
      return z+.195*smooth(x,NX,1)+.154*smooth(y,NY,NX+1);
    });
  }
  // Convert the target radius/chord ratio to a sagitta. A bounded
  // correction to the measured section preserves steep lateral walls.
  const mid=(grid.length-1)/2,R=2*width*traits.curvature;
  const sag=width**2/(R+Math.sqrt(R*R-width**2));
  const native=surface[mid]-.5*(surface[mid-NX/2]+surface[mid+NX/2]);
  const crown=clamp(sag-native-.51*traits.depth,-.000105,.00015);
  for(const [i,a] of grid.entries()){
    const arch=1-a.r*a.r,emerge=1-(1-a.t)**7;
    const delta=clamp(surface[i]-a.z,-.00022,.00032);
    // Seat the curved surface close to the skin across the proximal
    // and lateral rim. The distal margin retains a full keratin return.
    const tip=a.t**8;
    const relief=.000028*tip-.000041*a.t**23+plateRelief(a,traits,width);
    const high=traits.depth*(emerge*(.064+.51*arch)+.295*tip);
    a.height=Math.max(.000109,.000115+high+relief+.72*delta+crown*arch*emerge);
  }
  // At the four turns the two grid directions run nearly parallel.
  // Use arc length on the adjoining edges to limit a cusp in the scan.
  for(const i of [0,NX,NY*(NX+1),grid.length-1]){
    const a=grid[i],b=grid[i+(i%(NX+1)?-1:1)],c=grid[i+(i>NX?-1:1)*(NX+1)];
    const ab=Math.hypot(a.x-b.x,a.y-b.y),ac=Math.hypot(a.x-c.x,a.y-c.y);
    const chord=mix(b.z+b.height,c.z+c.height,ab/(ab+ac));
    a.height=Math.max(.000109,a.height+clamp(.43*(chord-a.z-a.height),-.00009,.00015));
  }
  // The collision cage seats the plate. A closer render patch must
  // preserve that surface even when it rounds the rest of the pad.
  // Intersect the actual nail half-planes, allowing a shoulder outside
  // lateral and proximal folds. Release the skin just past the cut.
  const sides=[];
  function wall(i,j,margin){
    const a=grid[i],b=grid[j],dx=b.x-a.x,dy=b.y-a.y;
    const len=Math.hypot(dx,dy);
    sides.push({x:a.x,y:a.y,u:dy/len,v:-dx/len,margin});
  }
  for(let k=0;k<NX;k++){
    wall(k,k+1,.0011);
    wall(grid.length-1-k,grid.length-2-k,.00012);
  }
  for(let k=0;k<NY;k++){
    const j=k*(NX+1);
    wall(j+NX,j+2*NX+1,.00085);
    wall(j+NX+1,j,.00085);
  }
  for(const [i,q] of local){
    const x=q.x-centerAt(tip-length*.5),y=q.y-tip+length*.5;
    let over=0;
    for(const f of sides)over=Math.max(over,(x-f.x)*f.u+(y-f.y)*f.v-f.margin);
    guard[i]=clamp(1-over/.0011,0,1)*clamp((q.z/radius-.20)*4,0,1);
    // limbs.rs paints the reference hand, before the distal joints
    // are rolled and resized for this person. Some texels wrap over
    // the flank of the new section. Carry their replacement far enough
    // up the sides and across coarse triangles from the DIP, without
    // wiping the friction skin in the centre of the pulp.
    const dorsal=clamp((q.z/radius+.65)*2.8,0,1);
    const flank=clamp((Math.abs(q.x-centerAt(q.y))/radius-.4)*3.1,0,1);
    const back=Math.max(dorsal,flank);
    const distal=Math.max(clamp((q.y-tip+length+.004)/.003,0,1),
      clamp((q.y/end-.12)*4.6,0,1));
    const cap=clamp((q.y/end-.68)*8,0,1);
    mask.setXYZ(i,uv.getX(donor),uv.getY(donor),Math.max(back*distal,cap));
  }
  // On rolled fingers a supporting triangle can straddle the dorsal
  // cutoff. Constrain the interpolated mask at each actual contact,
  // including the two corners of the free edge. Scale only its remaining
  // freedom so the projection cannot loosen an earlier constraint.
  for(const {a,b,c,u,w} of grid){
    const coverage=guard[a]*(1-u-w)+guard[b]*u+guard[c]*w;
    if(coverage>=.86)continue;
    const keep=.14/(1-coverage);
    for(const i of [a,b,c])guard[i]=1-(1-guard[i])*keep;
  }
  // Keep the entire nail support plus a margin for skin motion. The
  // second phalanx and palmar faces never need per-frame depth samples.
  const floor=Math.min(...grid.map(h=>h.z))-.003;
  // A refined skin point can lie well outside the plate even though
  // its coarse triangle touches it. Retain the fitted footprint for
  // the macro solver, in the unposed finger frame (metres).
  const center=joint.clone().addScaledVector(axis,tip-length*.5)
    .addScaledVector(lateral,centerAt(tip-length*.5));
  const seat={center,axis,lateral,up,sides,low:floor+.003,pinch:digit<2};
  const support=tri.filter(({A,B,C})=>Math.max(A.y,B.y,C.y)>=tip-length-.003&&
    Math.max(A.z,B.z,C.z)>=floor);
  return {name,id,digit,traits,seat,pressure:0,grid,tri:support,skinUV:[uv.getX(donor),uv.getY(donor)],up,axis,lateral,widthM:2*width,lengthM:length,tipM:end,side};
}

// Grip is a normalized effort, not a pressure in pascals. Opposition
// recruits the thumb and index. Delayed colour return follows release.
function perfusion(plate,seconds,loads,action){
  const {side,digit,traits}=plate,left=side==='Left';
  const selected=action.side!==(left?'right':'left');
  const grip=loads?.[left?0:1]?.grip??(selected?action.squeeze:0);
  const pinch=digit<2&&selected?fraction(action.pinch):0;
  const force=fraction(grip)*[.73,.85,1,.91,.64][digit];
  const target=fraction(traits.sensitivity*Math.max(force,pinch*(digit===0?.52:.6)));
  const dt=seconds-plate.last;
  if(dt===0&&plate.target===target)return;
  plate.target=target;
  const tau=target>plate.pressure ? .085 : .46+.29*traits.age;
  const alpha=dt>0&&dt<=.25?1-Math.exp(-dt/tau):1;
  plate.pressure=mix(plate.pressure,target,alpha);
  plate.last=seconds;
}

// The gap between two affine triangles is linear over their common
// projection. In addition to vertices, its extrema can occur at edge
// crossings. Check these too, especially on reduced street geometry.
function edgeFit(plate,surface,segments){
  const n=surface.length;
  const cells=Array.from({length:NX*NY},()=>[]);
  const col=x=>clamp(Math.floor(NX*(.5+x/plate.widthM)),0,NX-1);
  const row=y=>clamp(Math.floor(NY*(.5+y/plate.lengthM)),0,NY-1);
  const spans=new Set(),ridges=[];
  function span(i,j){
    const key=Math.min(i,j)*n+Math.max(i,j);
    if(spans.has(key))return;
    spans.add(key);
    const a=surface[i],b=surface[j];
    const e={a,dx:b.x-a.x,dy:b.y-a.y,dz:b.z-a.z,z:Math.min(a.z,b.z),last:0};
    for(let y=row(Math.min(a.y,b.y));y<=row(Math.max(a.y,b.y));y++)
      for(let x=col(Math.min(a.x,b.x));x<=col(Math.max(a.x,b.x));x++)cells[y*NX+x].push(e);
  }
  for(let y=0;y<NY;y++)for(let x=0;x<NX;x++){
    const i=y*(NX+1)+x,j=i+NX+1;
    span(i,i+1);span(i,j);span(i+1,j);span(j,j+1);span(i+1,j+1);
  }
  for(const [a,b,c] of segments){span(a,b);span(b,c);span(c,a);}
  const seen=new Set(),stride=2**20;
  for(const t of plate.tri){
    for(const [a,b,A,B] of [[t.a,t.b,t.A,t.B],[t.b,t.c,t.B,t.C],[t.c,t.a,t.C,t.A]]){
      const k=Math.min(a,b)*stride+Math.max(a,b);
      if(!seen.has(k)){seen.add(k);ridges.push({A,B});}
    }
  }
  let visit=0;
  const w=.56*plate.widthM,h=.58*plate.lengthM;
  return lift=>{
    for(const {A,B} of ridges){
      const lowY=Math.min(A.y,B.y),highY=Math.max(A.y,B.y);
      if(highY< -h||lowY>h)continue;
      const lowX=Math.min(A.x,B.x),highX=Math.max(A.x,B.x);
      if(highX< -w||lowX>w)continue;
      const dx=B.x-A.x,dy=B.y-A.y,max=Math.max(A.z,B.z)+.00005;
      visit++;
      for(let j=row(lowY);j<=row(highY);j++)for(let i=col(lowX);i<=col(highX);i++){
        const cell=cells[j*NX+i];
        for(let l=0;l<cell.length;l++){
          const e=cell[l];
          if(max<=e.z+lift||e.last===visit)continue;
          e.last=visit;
          const det=dx*e.dy-dy*e.dx;
          if(Math.abs(det)<1e-14)continue;
          const x=e.a.x-A.x,y=e.a.y-A.y;
          const f=(x*e.dy-y*e.dx)/det,g=(x*dy-y*dx)/det;
          if(f>=0&&f<=1&&g>=0&&g<=1)
            lift=Math.max(lift,A.z+f*(B.z-A.z)-e.a.z-g*e.dz+.00005);
        }
      }
    }
    return lift;
  };
}

// Separate collision samples and render contour. Each cubic is expressed
// as its chord plus a displacement towards the outside. Its two endpoint
// slopes bisect the adjacent turns. Limit the ratio to retain convexity.
function contourOf(plate,mid){
  const {grid,outline}=plate,n=outline.length;
  const at=i=>grid[outline[(i+n)%n]];
  const slope=outline.map((_,i)=>{
    const a=at(i-1),b=at(i),c=at(i+1);
    const x=b.x-a.x,y=b.y-a.y,u=c.x-b.x,v=c.y-b.y;
    return Math.max(.001,Math.tan(.5*Math.atan2(x*v-y*u,x*u+y*v)));
  });
  // The cut has to be smooth in elevation as well as in plan.
  // Interpolate the actual supporting heights with the same slope
  // on either side of a knot. A monotone Hermite tangent prevents a
  // high point from dipping back through its neighbours on a tight arc.
  const top=h=>h.z+h.height;
  const length=(a,b)=>Math.hypot(b.x-a.x,b.y-a.y);
  const tilt=outline.map((_,i)=>{
    const a=at(i-1),b=at(i),c=at(i+1);
    const u=(top(b)-top(a))/length(a,b),w=(top(c)-top(b))/length(b,c);
    return u*w<=0?0:2*u*w/(u+w);
  });
  const result=[];
  for(let i=0;i<n;i++){
    const a=at(i),b=at(i+1);
    const start=slope[i],stop=slope[(i+1)%n];
    const x=b.x-a.x,y=b.y-a.y,span=length(a,b),rise=top(b)-top(a);
    const lo=tilt[i]*span-rise,hi=rise-tilt[(i+1)%n]*span;
    result.push(a);
    for(let j=1;j<arcSteps;j++){
      const f=j/arcSteps;
      const d=f*(1-f)*mix(Math.min(start,1.82*stop),Math.min(stop,1.82*start),f);
      const bend=clamp(f*(1-f)*mix(lo,hi,f),-.000052,.000052);
      result.push({x:a.x+x*f+d*y,y:a.y+y*f-d*x,r:mix(a.r,b.r,f),t:mix(a.t,b.t,f),
        base:mix(top(a),top(b),f)-mid+bend,height:0,extra:true});
    }
  }
  return result;
}

// One draw for all ten plates and proximal/lateral folds.
export function createNails(root,profile={}){
  let body;
  root.traverse(m=>{if(m.isSkinnedMesh&&m.material.name==='body')body=m;});
  if(!body?.geometry.attributes.digitChart)return;
  const mask=new BufferAttribute(new Float32Array(body.geometry.attributes.position.count*3),3);
  const guard=new Float32Array(mask.count);
  const plates=[];
  for(const side of ['Left','Right'])for(let k=0;k<5;k++){
    const fit=fingertip(body,side,k,mask,profile,guard);
    if(fit)plates.push(fit);
  }
  if(!plates.length)return;
  body.geometry.userData.nailGuard=guard;
  body.geometry.userData.nailSeats=Object.fromEntries(plates.map(p=>[p.id,p.seat]));
  body.geometry.setAttribute('nailSource',mask);
  body.material.defines.PEOPLE_NAILS=1;
  const layer=body.material.userData.nailLayer={value:1};
  const geometry=new BufferGeometry(),uv=[],donor=[],indices=[],shape=[],response=[],metric=[],samples=new Map();
  const n=(NX+1)*(NY+1);
  function point(i){
    if(!samples.has(i))samples.set(i,v());
    return samples.get(i);
  }
  for(const plate of plates){
    plate.start=uv.length/2;
    const projected=new Map();
    function local(i){
      if(!projected.has(i))projected.set(i,{source:point(i),pos:v()});
      return projected.get(i).pos;
    }
    for(const f of plate.tri){
      f.A=local(f.a);f.B=local(f.b);f.C=local(f.c);
    }
    plate.projected=[...projected.values()];
    const off=plate.start;
    const outline=[];
    for(const h of plate.grid){
      h.A=point(h.a);h.B=point(h.b);h.C=point(h.c);
      uv.push(h.r,h.t);
    }
    const mid=plate.grid[(n-1)/2].z;
    const surface=plate.grid.map(h=>v(h.x,h.y,h.z-mid+h.height));
    plate.faces=Array.from({length:NY},()=>[]);
    function face(A,B,C){
      const det=(B.x-A.x)*(C.y-A.y)-(C.x-A.x)*(B.y-A.y);
      const f={A,B,C,det,minX:Math.min(A.x,B.x,C.x),maxX:Math.max(A.x,B.x,C.x),
        minY:Math.min(A.y,B.y,C.y),maxY:Math.max(A.y,B.y,C.y)};
      const row=y=>clamp(Math.floor(NY*(.5+y/plate.lengthM)),0,NY-1);
      for(let j=row(f.minY);j<=row(f.maxY);j++)plate.faces[j].push(f);
    }
    for(let y=0;y<NY;y++)for(let x=0;x<NX;x++){
      const a=off+x+(NX+1)*y,b=a+NX+1;
      indices.push(a,a+1,b,b,a+1,b+1);
      const i=a-off,j=b-off;
      face(surface[i],surface[i+1],surface[j]);
      face(surface[j],surface[i+1],surface[j+1]);
    }
    for(let i=0;i<NX;i++)outline.push(i);
    for(let i=0;i<NY;i++)outline.push(NX+i*(NX+1));
    for(let i=0;i<NX;i++)outline.push(n-1-i);
    for(let i=0;i<NY;i++)outline.push((NY-i)*(NX+1));
    plate.outline=outline;
    const contour=plate.contour=contourOf(plate,mid);
    // Keep the 13 by 15 support grid. The arcs use the same gap
    // constraints, including skin edges which pierce a chord between
    // two samples even if both endpoints are clear.
    const segments=[];
    const ids=contour.map((h,i)=>h.extra?surface.push(v(h.x,h.y,h.base))-1:outline[i/arcSteps]);
    for(let i=0;i<contour.length;i++){
      const h=contour[i];
      for(let j=0;j<wallCount;j++)uv.push(h.r,h.t);
      const a=off+n+wallCount*i,b=off+n+wallCount*((i+1)%contour.length);
      if(i%arcSteps<arcSteps-1){
        // Fill the narrow circular segment between the chord and arc.
        const end=(Math.floor(i/arcSteps)+1)%outline.length;
        const corner=outline[end];
        indices.push(off+corner,a,b);
        segments.push([corner,ids[i],ids[i+1]]);
        face(surface[corner],surface[ids[i]],surface[ids[i+1]]);
      }
      for(let j=0;j<wallCount-1;j++)indices.push(a+j,a+j+1,b+j,b+j,a+j+1,b+j+1);
    }
    plate.edgeFit=edgeFit(plate,surface,segments);
    // The proximal and lateral nail folds stop before the free edge.
    // The thin cuticle overlaps the plate. Its outer lip rejoins skin.
    plate.fold=uv.length/2;
    plate.rimCount=rimCount;
    plate.wallCount=wallCount;
    plate.lip=[];
    const {phase,moon,edge,hue,roughness,age}=plate.traits;
    // Measure along the contour in the same tangent plane as bedMetric.
    // The texture seam belongs in the open distal arc, where there are no
    // fold triangles. A seam at index zero would cross the proximal lip.
    const arcMm=new Float32Array(contour.length);
    const gap=contour.findIndex((h,i)=>h.t===1&&contour[i+1]?.t===1);
    let distance=0;
    for(let i=1;i<contour.length;i++){
      const j=(gap+1+i)%contour.length,a=contour[(j+contour.length-1)%contour.length],b=contour[j];
      distance+=1000*Math.hypot(b.x-a.x,b.y-a.y);
      arcMm[j]=distance;
    }
    const directions=contour.map((h,i)=>{
      const next=contour[(i+1)%contour.length],prev=contour[(i+contour.length-1)%contour.length];
      const dx=next.y-prev.y,dy=prev.x-next.x,len=Math.hypot(dx,dy);
      return {x:dx/len,y:dy/len};
    });
    for(let i=0;i<contour.length;i++){
      const h=contour[i],next=contour[(i+1)%contour.length];
      const a=plate.fold+i*rimCount,b=plate.fold+((i+1)%contour.length)*rimCount;
      const {x,y}=directions[i];
      const root=1-h.t,free=clamp((.935-h.t)*6.4,0,1);
      const proximal=Math.max(0,-y)**2;
      const roll=Math.sin(phase+2.7*h.r+3.4*h.t)+.5*Math.sin(phase-6*h.r+5*h.t);
      const wave=Math.sin(phase+11*h.r-7*h.t)+.5*Math.sin(phase-21*h.r-23*h.t);
      // A shoulder that is broad over the proximal matrix narrows in the
      // lateral sulci, particularly on the steep side of a small digit.
      const size=clamp((plate.widthM/.0105)**.46,.79,1.16);
      const width=size*plate.traits.fold*(.645+.183*root+.221*proximal)*(1+.095*roll);
      const mmx=h.x*1000,mmy=h.y*1000;
      const scallop=Math.sin(3.9*mmx+5.1*mmy+phase)+.61*Math.sin(8.7*mmx-4.3*mmy-phase);
      const span=clamp((.811-.64*edge-h.t)/.208,0,1);
      const cover=span*span*(3-2*span);
      const reach=clamp(.79+.16*roll+.12*wave+.36*proximal+.152*scallop*root,.42,1.58)*(.21+.79*cover);
      // Inward normals converge at tight turns. Keep the scalloped
      // lip short of both neighbours' normal rays so every triangle
      // remains positively oriented, even with asymmetric coverage.
      const outer=clamp(.001335*width*(.44+.56*free),.000429,.001539);
      let inner=clamp(.00035*reach*width,.000041,.00206-outer);
      for(const j of [(i+contour.length-1)%contour.length,(i+1)%contour.length]){
        const d=directions[j],q=contour[j];
        const turn=d.x*y-d.y*x;
        if(Math.abs(turn)>1e-6){
          const limit=(d.x*(h.y-q.y)-d.y*(h.x-q.x))/turn;
          if(limit>0)inner=Math.min(inner,.72*limit);
        }
      }
      const radii=lipWidth.map(r=>r*(r<0?inner/(-lipWidth[0]):outer/lipWidth.at(-1)));
      const crest=clamp(size*plate.traits.fold*(.94+.16*proximal-.075*age)*
        (1+.083*wave+.085*roll)*(1.12-.25*plate.traits.hydration),.64,1.34);
      const film=[];
      for(let j=0;j<filmRows;j++){
        const sx=h.x+x*radii[j],sy=h.y+y*radii[j];
        const row=clamp(Math.floor(NY*(.5+sy/plate.lengthM)),0,NY-1);
        let rise=0;
        for(const face of plate.faces[row]){
          const top=depth(face,sx,sy);
          if(top!==undefined){rise=top-(h.extra?h.base:h.z-mid+h.height);break;}
        }
        film.push(rise);
      }
      // Preserve the local tilt of the nail at emergence. On a near-
      // vertical flank the fold rounds out before following the pulp.
      const slope=clamp(film[2]/radii[2],-.58,.25);
      // Round the unsupported cut to different radii across the growth
      // lanes. Do not disturb the bevel underneath the lateral folds.
      const distal=h.t===1?1-h.r*h.r:0;
      const wear=distal?distal*matrixLane(h,plate.traits,.5*plate.widthM):0;
      const bevel=plate.traits.depth*(.068+.16*h.t**6)*(1+.47*wear);
      const shoulder=bevel+.13*plate.traits.depth*distal;
      const open=h.t===1&&next.t===1&&contour[(i+contour.length-1)%contour.length].t===1;
      const contacts=open?null:Array.from({length:rimCount},(_,k)=>free<1||k===7||k>=9?{}:null);
      plate.lip.push({radii,crest,film,bevel,shoulder,x,y,slope,strength:free,samples:contacts});
      for(let j=0;j<rimCount;j++){
        uv.push(cover,2+j/(rimCount-1));
        if(h.t===1&&next.t===1)continue;
        if(j<rimCount-1)indices.push(a+j,a+j+1,b+j,b+j,a+j+1,b+j+1);
      }
    }
    plate.stop=uv.length/2;
    const metricPoint=(h,x=0,y=0)=>metric.push(1000*(h.x+x),1000*(h.y+y),1000*plate.traits.depth);
    for(const h of plate.grid)metricPoint(h);
    for(const h of contour)for(let j=0;j<wallCount;j++)metricPoint(h);
    while(shape.length<plate.fold*4)shape.push(phase,moon,edge,hue);
    // The living fold has no lunula or free edge. Reuse those three
    // channels for signed distance, arc length and overlap in mm.
    for(let i=0;i<contour.length;i++){
      const {x,y,radii}=plate.lip[i];
      for(const r of radii){
        metricPoint(contour[i],x*r,y*r);
        shape.push(phase,1000*r,arcMm[i],-1000*radii[0]);
      }
    }
    while(donor.length<uv.length){
      donor.push(...plate.skinUV);
      response.push(0,age,roughness,0);
    }
  }
  const coords=new BufferAttribute(new Float32Array(uv.length/2*3),3).setUsage(DynamicDrawUsage);
  const bedResponse=new BufferAttribute(Float32Array.from(response),4).setUsage(DynamicDrawUsage);
  const plateDepth=new BufferAttribute(new Float32Array(uv.length/2),1).setUsage(DynamicDrawUsage);
  const tissueMm=new BufferAttribute(new Float32Array(uv.length/2),1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('tissueMm',tissueMm);
  geometry.setAttribute('plateDepth',plateDepth);
  geometry.setAttribute('bedMetric',new BufferAttribute(Float32Array.from(metric),3));
  geometry.setAttribute('bedResponse',bedResponse);
  geometry.setAttribute('bedShape',new BufferAttribute(Float32Array.from(shape),4));
  geometry.setAttribute('position',coords);
  // A far-away walker can be compiled before the first close update.
  // Advertise smooth normals then, and fill them when seating the plates.
  geometry.setAttribute('normal',new BufferAttribute(new Float32Array(coords.array.length),3).setUsage(DynamicDrawUsage));
  geometry.setAttribute('bedUv',new BufferAttribute(Float32Array.from(donor),2));
  geometry.setAttribute('uv',new BufferAttribute(Float32Array.from(uv),2));
  geometry.setIndex(indices);
  const plateId=new Uint8Array(uv.length/2),axes=new Float32Array(30);
  const scale=new Float32Array(20),matrixTraits=new Float32Array(40);
  for(const [i,plate] of plates.entries()){
    plateId.fill(i,plate.start,plate.stop);
    const {hydration,perfused,fluting,fan}=plate.traits;
    matrixTraits.set([hydration,perfused,fluting,fan],4*i);
    scale[2*i]=.002/plate.widthM; // r runs from -1 to 1
    scale[2*i+1]=.001/plate.lengthM;
  }
  geometry.setAttribute('plateId',new BufferAttribute(plateId,1));
  const mesh=new Mesh(geometry,plateMaterial(body.material.map,axes,scale,matrixTraits,body.material));
  mesh.name='People fingernails';
  mesh.frustumCulled=false;mesh.castShadow=mesh.receiveShadow=true;
  mesh.renderOrder=body.renderOrder;
  body.add(mesh);
  const p=v(),frame=new Matrix4();
  function anchor(h,out){
    return out.copy(h.A).multiplyScalar(1-h.u-h.w).addScaledVector(h.B,h.u).addScaledVector(h.C,h.w);
  }
  const hip=v(),origin=v(),xAxis=v(),yAxis=v(),zAxis=v(),outward=v(),rim=v();
  // The nail follows the rotation of the distal phalanx. Skin can slide
  // under the plate. Evaluate its depth along the dorsal axis in that
  // moving frame, caching the last supporting triangle at every sample.
  function depth(f,x,y){
    if(x<f.minX||x>f.maxX||y<f.minY||y>f.maxY||Math.abs(f.det)<1e-12)return;
    const {A,B,C}=f;
    const u=((x-A.x)*(C.y-A.y)-(y-A.y)*(C.x-A.x))/f.det;
    const w=((B.x-A.x)*(y-A.y)-(B.y-A.y)*(x-A.x))/f.det;
    if(u>=-1e-5&&w>=-1e-5&&u+w<=1.00001)return A.z+u*(B.z-A.z)+w*(C.z-A.z);
  }
  function heightAt(tri,h,x,y){
    let height=h.face&&depth(h.face,x,y);
    if(height===undefined){
      height=-Infinity;
      for(const f of tri){
        const z=depth(f,x,y);
        if(z>height){height=z;h.face=f;}
      }
    }
    return height;
  }

  function seat(plate){
    const {grid,projected,tri,id,lateral,axis,up}=plate;
    const s=body.skeleton;
    frame.multiplyMatrices(body.bindMatrixInverse,s.bones[id].matrixWorld).multiply(s.boneInverses[id]).multiply(body.bindMatrix);
    xAxis.copy(lateral).transformDirection(frame);
    yAxis.copy(axis).transformDirection(frame);
    zAxis.copy(up).transformDirection(frame);
    anchor(grid[(n-1)/2],origin);
    const mid=grid[(n-1)/2].z;
    // Register the rigid plate with the current bed. The plane fit can
    // tilt with the pad under load, never stretch the keratin.
    let lift=0;
    // Re-evaluate the actual footprint after the initial tilt. At a steep
    // flank the probe can change triangle, invalidating that linear fit.
    // Only a bed with residual twist needs a second small correction.
    for(let pass=0;pass<3;pass++){
      for(const {pos,source} of projected){
        p.subVectors(source,origin);
        pos.set(xAxis.dot(p),yAxis.dot(p),zAxis.dot(p));
      }
      for(const f of tri){
        const {A,B,C}=f;
        f.minX=Math.min(A.x,B.x,C.x);f.maxX=Math.max(A.x,B.x,C.x);
        f.minY=Math.min(A.y,B.y,C.y);f.maxY=Math.max(A.y,B.y,C.y);
        f.det=(B.x-A.x)*(C.y-A.y)-(B.y-A.y)*(C.x-A.x);
      }
      lift=0;
      let xx=0,yy=0,xz=0,yz=0,low=Infinity,high=-Infinity;
      for(const h of grid){
        const height=heightAt(tri,h,h.x,h.y);
        h.base=h.z-mid;
        h.clearance=h.base+h.height-height;
        lift=Math.max(lift,.00011-h.clearance);
        if(pass<2&&Number.isFinite(height)){
          low=Math.min(low,h.clearance);high=Math.max(high,h.clearance);
          xx+=h.x*h.x;yy+=h.y*h.y;
          xz+=h.x*(height-h.base);yz+=h.y*(height-h.base);
          // A tilt also slides the probe over the curved pad. Differentiate
          // its hit depth on the supporting triangle, limiting near-vertical
          // tangents where a neighbouring triangle soon takes over.
          const {A,B,C,det}=h.face;
          const dx=((B.z-A.z)*(C.y-A.y)-(C.z-A.z)*(B.y-A.y))/det;
          const dy=((C.z-A.z)*(B.x-A.x)-(B.z-A.z)*(C.x-A.x))/det;
          h.leverX=h.x+height*clamp(dx,-2,2);
          h.leverY=h.y+height*clamp(dy,-2,2);
        }
      }
      if(pass===2||xx<1e-14||yy<1e-14)break;
      const residual=pass?fraction((high-low-.00134)/.00048):1;
      if(!residual)break;
      let rx=pass?0:clamp(xz/xx,-.075,.075),ry=pass?0:clamp(yz/yy,-.075,.075);
      // A compressed bed can twist under one corner while the other
      // remains raised. Balance the near and far support of the rigid
      // plate without fitting the detail of a single triangle. Soften
      // the extreme samples over 80 micrometres to avoid contact pops.
      let spread=0;
      for(let j=0;j<4;j++){
        let lo=Infinity,hi=-Infinity,sx=0,sy=0,s=0,tx=0,ty=0,t=0;
        for(const h of grid){
          const q=h.clearance+rx*h.leverX+ry*h.leverY;
          if(!Number.isFinite(q))continue;
          lo=Math.min(lo,q);hi=Math.max(hi,q);
          const w=Math.exp(clamp(q/.00008,-40,40));
          s+=w;sx+=w*h.leverX;sy+=w*h.leverY;
          t+=1/w;tx+=h.leverX/w;ty+=h.leverY/w;
        }
        if(!j)spread=fraction((hi-lo-.00058)/.00045);
        if(!spread)break;
        // On the second solve bound the angular step by the remaining
        // spread and lever arm. A long nail otherwise rocks from one
        // side to the other without narrowing the clearance interval.
        const span2=(sx/s-tx/t)**2+(sy/s-ty/t)**2;
        const step=spread*(pass?Math.min(.86,.30*(hi-lo)/(span2+1e-9)):1.55);
        rx=clamp(rx-step*(sx/s-tx/t),-.113,.113);
        ry=clamp(ry-step*(sy/s-ty/t),-.113,.113);
      }
      // Enter the second fit continuously. A hard angle threshold
      // shifted the free edge by up to 60 micrometres in one frame.
      const engage=fraction((Math.abs(rx)+Math.abs(ry)-.001)/.005);
      if(!engage)break;
      // Trust at most half of a residual correction. Bound travel
      // at a steep edge to a fraction of the unresolved bed depth.
      const excursion=Math.hypot(rx*plate.widthM,ry*plate.lengthM);
      const trust=pass?Math.min(.5,.22*(high-low)/Math.max(1e-8,excursion)):1;
      const weight=engage*engage*(3-2*engage)*residual*residual*(3-2*residual);
      rx*=weight*trust;ry*=weight*trust;
      zAxis.addScaledVector(xAxis,-rx).addScaledVector(yAxis,-ry).normalize();
      yAxis.crossVectors(zAxis,xAxis).normalize();
      xAxis.crossVectors(yAxis,zAxis).normalize();
    }
    // A rotating pad can leave a sample unsupported. Such points must
    // not constrain the fit, but the rigid wall still needs a finite
    // return depth. On a lost grid sample retain its rest thickness.
    for(const h of grid)if(!Number.isFinite(h.clearance))h.clearance=h.height;
    const {contour}=plate;
    for(let i=0;i<contour.length;i++){
      const h=contour[i];
      if(!h.extra)continue;
      h.clearance=h.base-heightAt(tri,h,h.x,h.y);
      if(Number.isFinite(h.clearance))lift=Math.max(lift,.000071-h.clearance);
      else{
        // The circular segment projects outside its support chord.
        // Continue the underside between the two adjacent wall depths.
        const j=i-i%arcSteps;
        const a=contour[j],b=contour[(j+arcSteps)%contour.length];
        h.clearance=mix(a.clearance,b.clearance,(i-j)/arcSteps);
      }
    }
    // A pointed skin vertex can lie between four grid samples. Include
    // those vertices in the separation constraint in the same frame.
    for(const {pos} of projected){
      if(Math.abs(pos.x)>plate.widthM*.6||Math.abs(pos.y)>plate.lengthM*.56)continue;
      const row=clamp(Math.floor(NY*(.5+pos.y/plate.lengthM)),0,NY-1);
      for(const f of plate.faces[row]){
        const top=depth(f,pos.x,pos.y);
        if(top===undefined)continue;
        lift=Math.max(lift,pos.z-top+.000065);
        break;
      }
    }
    plate.edgeLift=plate.edgeFit(lift)-lift;
    lift+=plate.edgeLift;
    plate.lift=lift;
    origin.addScaledVector(zAxis,lift);
    for(const h of grid)h.clearance+=lift;
    for(const h of plate.contour)if(h.extra)h.clearance+=lift;
  }
  // A local approach of the pad to the rigid plate reduces the
  // perfused tissue path. Remove the common lift of the whole plate.
  // Interpolate across small arc segments without their own rest gap.
  function bedPath(plate,h){
    const approach=1000*(h.height+plate.lift-h.clearance);
    return plate.traits.bedMm-clamp(approach,-.16,.31);
  }
  function update(camera,seconds=0,loads,action={}){
    // At distance use the native texture and avoid skin probes on the crowd.
    mesh.visible=!camera||hip.setFromMatrixPosition(body.skeleton.bones[0].matrixWorld).distanceToSquared(camera.position)<6**2;
    layer.value=Number(mesh.visible);
    if(!mesh.visible)return;
    for(const [index,pt] of samples)body.getVertexPosition(index,pt);
    for(const plate of plates){
      const {grid,start,contour}=plate;
      seat(plate);
      yAxis.toArray(axes,3*plateId[start]);
      const state=plate.pressure;
      perfusion(plate,seconds,loads,action);
      if(plate.pressure!==state){
        for(let i=start;i<plate.stop;i++)bedResponse.setX(i,plate.pressure);
      }
      for(let j=0;j<n;j++){
        const h=grid[j];
        p.copy(origin).addScaledVector(xAxis,h.x).addScaledVector(yAxis,h.y).addScaledVector(zAxis,h.base+h.height);
        coords.setXYZ(start+j,p.x,p.y,p.z);
        tissueMm.setX(start+j,bedPath(plate,h));
      }
      for(let i=0;i<contour.length;i++){
        const j=start+n+wallCount*i;
        const h=contour[i],skin=h.clearance;
        const arc=i-i%arcSteps;
        const path=h.extra?mix(bedPath(plate,contour[arc]),
          bedPath(plate,contour[(arc+arcSteps)%contour.length]),(i-arc)/arcSteps):bedPath(plate,h);
        for(let k=0;k<wallCount;k++)tissueMm.setX(j+k,path);
        const {x,y,crest,radii,film,bevel,shoulder,slope,strength,samples}=plate.lip[i];
        const top=h.base+h.height;
        p.copy(origin).addScaledVector(xAxis,h.x).addScaledVector(yAxis,h.y).addScaledVector(zAxis,top);
        coords.setXYZ(j,p.x,p.y,p.z);
        outward.copy(xAxis).multiplyScalar(x).addScaledVector(yAxis,y);
        for(let k=1;k<=2;k++){
          const drop=shoulder*(k===1?.29:1);
          rim.copy(p).addScaledVector(outward,bevel*(k===1?.71:1)).addScaledVector(zAxis,-drop);
          coords.setXYZ(j+k,rim.x,rim.y,rim.z);
          plateDepth.setX(j+k,1000*drop);
        }
        const drop=Math.max(.00053,skin+.00011);
        rim.copy(p).addScaledVector(zAxis,-drop);
        coords.setXYZ(j+wallCount-1,rim.x,rim.y,rim.z);
        plateDepth.setX(j+wallCount-1,1000*drop);
        // The middle of the free edge has no fold triangles. Keep its
        // unused points inside the bounds without any skin queries.
        if(!samples){
          for(let k=0;k<rimCount;k++)coords.setXYZ(plate.fold+i*rimCount+k,p.x,p.y,p.z);
          continue;
        }
        // A larger separation over a moving pad puts the thin fold
        // under tension. Limit flattening to keep the permanent roll
        // distinct from the pressure reaction of the vascular bed.
        const tension=fraction((skin-.00017)/.00062);
        const bulge=crest*(1-.19*tension);
        // A millimetre along the epidermis can occupy much less
        // than a millimetre in dorsal projection. Estimate the live
        // slope at the shoulder before projecting its material width.
        // The last side-wall rows turn under the distal margin. The
        // skin can end at the projected contour here (for instance on
        // a short, wide thumb), so seat the fading tip in the pad.
        const tuck=(1-strength)*.000046;
        const probe=radii[7],last=rimCount-1;
        // Where the return is as deep as the shoulder is wide, the pad
        // may fold back over itself in projection. A cached hit can be
        // occluded by a nearer triangle after curling or extending.
        const steep=skin>.75*radii[last];
        if(steep)samples[7].face=undefined;
        const pad=heightAt(plate.tri,samples[7],h.x+probe*x,h.y+probe*y)-plate.lift-top;
        const incline=clamp((pad+skin)/probe,-4,4);
        let projection=1/Math.hypot(1,incline);
        let outer;
        if(steep)samples[last].face=undefined;
        // Steepest flanks may curve away before reaching the outer
        // sample. Contract only the exposed skin, never the film.
        for(let pass=0;pass<9;pass++){
          const r=radii[last]*projection-tuck;
          outer=heightAt(plate.tri,samples[last],h.x+r*x,h.y+r*y)-plate.lift-top;
          const extent=Math.hypot(r,outer+skin);
          // Bound skin stretch by its chord. Relax the secant estimate
          // to avoid a sudden change where a steep face loses support.
          if(extent<=1.085*radii[last]||pass===8)break;
          // A cached face on the far side of the silhouette can still
          // cover the contracted ray. Search the frontmost skin again.
          samples[last].face=undefined;
          projection*=Math.max(.63,Math.sqrt(radii[last]/extent));
        }
        for(let k=0;k<rimCount;k++){
          const r=radii[k]*(k<filmRows?1:projection)-tuck;
          let base=-skin+incline*r,supported=false;
          if(k>=9||strength<1){
            if(steep&&k!==last)samples[k].face=undefined;
            const bed=k===last?outer:heightAt(plate.tri,samples[k],h.x+r*x,h.y+r*y)-plate.lift-top;
            supported=Number.isFinite(bed);
            if(supported)base=bed;
          }
          // The film is bonded to the plate. The roll blends the local
          // surface tangent into the slope of each moving support point.
          let z=k<filmRows?film[k]+lipRise[k]*crest:
            mix(slope*r,base,padBlend[k])+lipRise[k]*bulge;
          if(strength<1)z=mix(base-.000065,z,strength);
          rim.copy(p).addScaledVector(outward,r).addScaledVector(zAxis,z);
          const index=plate.fold+i*rimCount+k;
          coords.setXYZ(index,rim.x,rim.y,rim.z);
          // Hand over to the actual epidermis only where a moving pad
          // triangle lies directly below the roll. A missing hit can
          // instead be a folded flank with the background behind it.
          if(k>=9)bedResponse.setW(index,supported?fraction(1-(z-base)/.00052):0);
        }
      }
    }
    coords.needsUpdate=tissueMm.needsUpdate=plateDepth.needsUpdate=bedResponse.needsUpdate=true;
    geometry.computeVertexNormals();
    // Blend the root of the bevel into the plate rather than exposing
    // the normals of the thin triangles closing the circular segments.
    const normal=geometry.attributes.normal;
    for(const {start,outline} of plates)for(let i=0;i<outline.length;i++){
      const a=start+outline[i],b=start+outline[(i+1)%outline.length];
      for(let k=0;k<arcSteps;k++){
        const j=start+n+wallCount*(i*arcSteps+k);
        p.fromBufferAttribute(normal,a).lerp(rim.fromBufferAttribute(normal,b),k/arcSteps).normalize();
        normal.setXYZ(j,p.x,p.y,p.z);
      }
    }
    geometry.computeBoundingSphere();
  }
  return {mesh,plates,update,dispose(){
    mesh.removeFromParent();geometry.dispose();mesh.material.dispose();
    delete body.geometry.userData.nailGuard;
    delete body.geometry.userData.nailSeats;
    body.geometry.deleteAttribute('nailSource');delete body.material.defines.PEOPLE_NAILS;delete body.material.userData.nailLayer;
  }};
}
