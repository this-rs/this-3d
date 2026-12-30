import {Box3,MathUtils,Triangle,Vector3} from 'three';
import {handEffort,setHandResistance} from './people-tendons.js';
import {tissueGrid} from './people-tissue-grid.js';

const {clamp,smoothstep}=MathUtils;
const v=()=>new Vector3();
const a=v(),b=v(),hit=v(),bary=v();
const digits=['Thumb','Index','Middle','Ring','Pinky'];

// Refit branches in mesh space. Topology is fixed in the rest pose,
// independent of the visible index mask and the HD render patch.
function tree(faces){
  if(!faces.length)return;
  const node={box:new Box3()};
  if(faces.length<=10)node.faces=faces;
  else{
    for(const f of faces)node.box.expandByPoint(f.a.point.base);
    const {x,y,z}=node.box.getSize(a),k=x>=y&&x>=z?'x':y>z?'y':'z';
    faces.sort((l,r)=>l.a.point.base[k]-r.a.point.base[k]);
    const half=faces.length>>1;
    node.left=tree(faces.slice(0,half));node.right=tree(faces.slice(half));
  }
  return node;
}
function refit(node){
  if(node.faces){
    node.box.makeEmpty();
    for(const f of node.faces)node.box.expandByPoint(f.a.point.p).expandByPoint(f.b.point.p).expandByPoint(f.c.point.p);
  }else node.box.copy(refit(node.left)).union(refit(node.right));
  return node.box;
}
function nearest(node,n){
  const p=n.point.p;
  if(node.box.clampPoint(p,hit).distanceToSquared(p)>=n.d2)return;
  if(node.faces){
    for(const f of node.faces){
      f.tri.closestPointToPoint(p,hit);
      const d2=p.distanceToSquared(hit);
      if(d2<n.d2){
        n.d2=d2;n.opposed=f;
        n.hit.copy(hit);
      }
    }
  }else{
    nearest(node.left,n);nearest(node.right,n);
  }
}

// Normal contact on both sides, through the finite pad envelope used
// in the power-grip fit. Reactions are normalized (not pascals).
function press(h){
  const {surfaces,tips,loads}=h;
  loads.fill(0);
  for(const s of surfaces)if(s)refit(s);
  for(const n of tips){
    n.d2=.0024**2;n.opposed=undefined;
    for(const i of n.others)if(surfaces[i])nearest(surfaces[i],n);
    const f=n.opposed;
    if(!f)continue;
    const value=1-smoothstep(Math.sqrt(n.d2),.00018,.0024);
    n.pressure=Math.max(n.pressure,value);
    f.tri.getBarycoord(n.hit,bary);
    f.a.pressure=Math.max(f.a.pressure,bary.x*value);
    f.b.pressure=Math.max(f.b.pressure,bary.y*value);
    f.c.pressure=Math.max(f.c.pressure,bary.z*value);
    loads[n.digit]=Math.max(loads[n.digit],value);
    if(f.a.digit<5)loads[f.a.digit]=Math.max(loads[f.a.digit],value);
  }
}

function patch(mesh,arch,points,faces){
  const {normal,digitChart:chart,digitPad:pad}=mesh.geometry.attributes;
  const nodes=[],tips=[],edges=[],triangles=[],regions=Array.from({length:6},()=>[]);
  const {side,wrist,forward}=arch;
  const prefix=wrist.name;
  const local=new Map();
  const profile=mesh.material?.userData?.this?.skinProfile??{};
  const adipose=clamp((profile.fatMm??4)/4,.6,1.8);
  const power=clamp(profile.muscle??1,.6,1.55);
  const rest=mesh.skeleton.boneInverses;
  const axes=mesh.skeleton.bones.map((bone,i)=>{
    if(!bone.name.startsWith(prefix)||!/[123]$/.test(bone.name))return forward;
    const prev=bone.name.endsWith('3')?i-1:i;
    const origin=j=>v().setFromMatrixPosition(rest[j].clone().invert());
    return origin(prev+1).sub(origin(prev)).normalize();
  });
  const primary=mesh.geometry.attributes.skinIndex;
  for(const point of points){
    if(point.arm||point.side!==side)continue;
    const i=point.i,phase=chart.getX(i);
    const digit=point.digit?digits.indexOf(point.digit.slice(prefix.length)):5;
    if(digit<0)continue;
    const palm=clamp(pad.getW(i),0,1),volar=smoothstep(pad.getZ(i),-.08,.76);
    const ring=1-smoothstep(Math.abs(phase-Math.round(phase)),.02,.37);
    const padWeight=volar*smoothstep(phase,2.9,3.55)*(1-palm);
    // Relative compliance from the local cross-section. The distal
    // nail bed is tethered to bone; keep most compliance on the pulp.
    const fat=clamp(.17*chart.getW(i),.65,3.6)*(.32+.68*volar)*adipose;
    const anchor=(1-volar)*smoothstep(phase,2.94,3.28)*(1-palm);
    const direction=axes[primary.getX(i)]??forward;
    const n={point,digit,phase,palm,volar,padWeight,ring,fat,anchor,
      across:smoothstep(Math.abs(pad.getZ(i)),.08,.76),axis:direction,normal:v().fromBufferAttribute(normal,i),area:0,loss:0,
      pressure:0,id:nodes.length};
    local.set(point,n);nodes.push(n);
    if(digit<5&&phase>3.01&&pad.getZ(i)>-.4){
      n.hit=v();n.others=digit===0?[1,2]:digit===1||digit===2?[0,5]:[5];
      tips.push(n);
    }
  }
  if(!nodes.length)return;
  const seen=new Set();
  function connect(x,y){
    if(x.id>y.id)[x,y]=[y,x];
    const id=x.id*nodes.length+y.id;
    if(seen.has(id))return;
    seen.add(id);
    a.subVectors(x.point.base,y.point.base);
    const len=Math.max(.35,1000*a.length());
    const longitudinal=Math.abs(a.dot(x.axis))*1000/len;
    const align=Math.max(0,x.normal.dot(y.normal));
    edges.push([x.id,y.id,(.12+.6*align)*(.62+.48*longitudinal)/Math.max(1,len*.36)]);
  }
  for(const f of faces){
    const l=local.get(f.a);
    if(!l)continue;
    const r=local.get(f.b),s=local.get(f.c);
    if(!r||!s)continue;
    connect(l,r);connect(r,s);connect(s,l);
    l.area+=f.rest;r.area+=f.rest;s.area+=f.rest;
    const tri=new Triangle(f.a.p,f.b.p,f.c.p);
    triangles.push({l,r,s,tri,rest:f.rest});
    if(l.digit===r.digit&&l.digit===s.digit)
      regions[l.digit].push({a:l,b:r,c:s,tri});
  }
  const grid=tissueGrid(nodes.map(n=>n.digit),edges);
  return {nodes,triangles,grid,tips,side,wrist,power,
    loads:new Float64Array(5),surfaces:regions.map(tree)};
}

// Map the four tendon paths per ray into soft-tissue columns. There
// are no muscle bellies over the distal phalanges. Tension is carried
// there by the flexors on the volar side and the extensor hood dorsally.
function recruit(h,effort){
  const {grid:g,nodes,power}=h;
  for(const n of nodes){n.pressure=0;n.loss=0;}
  for(const {l,r,s,tri,rest} of h.triangles){
    const deficit=rest-2*tri.getArea();
    l.loss+=deficit;r.loss+=deficit;s.loss+=deficit;
  }
  press(h);
  for(const n of nodes){
    const {id:i,volar:v,anchor,ring,pressure,phase,padWeight,fat}=n;
    const d=effort[n.digit];
    const contact=pressure*pressure;
    const under=clamp(n.loss/Math.max(1e-10,n.area),-.32,.38);
    const bend=d?Math.min(1,d.angles[clamp(Math.round(phase)-1,0,2)]):0;
    const tension=d?(1-v)*d.extensor+v*d.flexor:0;
    const guide=d?d.ligament*ring:0;
    const track=d?(.36+.64*ring)*tension:0;
    // A reduced isochoric estimate from local stretch J. The part
    // accommodated laterally must not be added again as thickness.
    const extra=fat*.24*under/(1-under);
    const bed=(n.point.belly??0)+power*(.23*track-.10*guide+(.18-.38*v)*bend*ring);
    const slip=d?(d.excursionMm[0]*v+d.excursionMm[3]*(1-v)):0;
    const free=1-.93*anchor;
    const m=g.m[i]=1.7+.86*guide;
    const k=g.k[i]=2.2/(.6+fat)+4*anchor;
    const t=g.t[i]=1+.9*ring+contact*4+5*anchor;
    const stop=6*contact;
    g.p[i]=stop+.28+6*anchor+(n.point.free?0:8);
    g.bf[i]=m*bed-k*extra;
    g.bs[i]=k*extra-stop*(.085+.025*fat);
    // Distal tendon excursion is taken up mostly in the sheath. The
    // residual fraction moves skin towards the proximal retinaculum.
    g.bu[i]=free*(-.013*slip+.19*under*(2*v-1))*(1-.5*padWeight);
  }
  g.solve();
}

function rotate(out,r,{x,y,z}){
  return out.set(r[0]*x+r[3]*y+r[6]*z,r[1]*x+r[4]*y+r[7]*z,r[2]*x+r[5]*y+r[8]*z);
}

function deform(h,move){
  const g=h.grid;
  for(const n of h.nodes){
    const {point:p,id:i}=n;
    if(!p.free)continue;
    const normal=rotate(a,p.r,n.normal).normalize();
    const along=rotate(b,p.r,n.axis).projectOnPlane(normal).normalize();
    const lift=clamp(g.s[i],-.52,.67);
    const glide=clamp(g.u[i],-.42,.42);
    // Never push a pad out through the skin it rests on.
    // Interdigital skin remains mobile along the finger. Suppress
    // outward expansion between the close lateral collateral bands.
    const lateral=.08+.92*Math.max(n.across,n.palm);
    const relief=lift>0?lift*(1-n.pressure)*lateral:lift;
    move(p,normal.multiplyScalar(relief).addScaledVector(along,glide),.001);
  }
}

// Re-read the constrained positions, including any correction imposed
// by the webs. The motor sees the actual fitted gap at its next step,
// independent of which hand, if any, is selected by the camera.
function measure(h,field){
  const {grid:g,nodes,wrist}=h;
  for(const n of nodes)n.pressure=0;
  press(h);
  let peak=0,slip=0,compression=0;
  for(const n of nodes){
    const {point:p,id:i,fat}=n;
    const delta=a.subVectors(p.p,p.source).multiplyScalar(1000);
    const lift=delta.dot(rotate(b,p.r,n.normal).normalize());
    const slide=delta.dot(rotate(b,p.r,n.axis).normalize());
    const squeeze=clamp((g.f[i]-lift)/Math.max(.7,fat),0,1);
    const value=1-(1-squeeze)*(1-n.pressure);
    const shear=clamp(slide/Math.max(.52,.3*fat),-1,1);
    for(const j of p.ids){
      field.compression[j]=value;
      field.shear[j]=shear;
    }
    peak=Math.max(peak,Math.abs(g.f[i]));
    slip=Math.max(slip,Math.abs(g.u[i]));
    compression=Math.max(compression,squeeze);
  }
  setHandResistance(wrist,h.loads);
  const report=h.report;
  report.peakFasciaMm=peak;report.peakSlipMm=slip;report.compression=compression;
}

// The mesh may not carry a digit chart on legacy exports. Allocate
// nothing for those meshes or for a walker who never uses the hands.
export function bindHandTissue(mesh,arches,points,faces){
  const g=mesh.geometry;
  if(!g.attributes.digitChart||!g.attributes.digitPad||!arches.length)return;
  let field;
  function reset(){
    if(!field)return;
    for(const arch of arches)if(arch.patch){
      setHandResistance(arch.wrist,null);
      const {loads,report}=arch.patch;
      loads.fill(0);
      report.active=false;
      report.peakFasciaMm=report.peakSlipMm=report.compression=0;
    }
    field.compression.fill(0);field.shear.fill(0);
  }
  return {
    reset,
    apply(sides,move){
      let changed=false;
      for(const arch of arches){
        if(!(sides&arch.side))continue;
        const effort=handEffort(arch.wrist);
        if(!effort)continue;
        const h=arch.patch??=patch(mesh,arch,points,faces);
        if(!h)continue;
        if(!field){
          const n=g.attributes.position.count;
          field=g.userData.handTissue={compression:new Float32Array(n),shear:new Float32Array(n),reports:[]};
        }
        if(!h.report){
          h.report={side:h.wrist.name,levels:h.grid.levels,loads:h.loads};
          field.reports.push(h.report);
        }
        h.report.active=true;
        recruit(h,effort);
        deform(h,move);
        changed=true;
      }
      return changed;
    },
    finish(){
      for(const arch of arches)if(arch.patch?.report.active)measure(arch.patch,field);
    },
    dispose(){reset();delete g.userData.handTissue;},
  };
}
