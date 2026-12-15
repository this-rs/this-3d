import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import init,{editMesh} from '../web/examples/mesh-authoring/wasm/mesh_edit.js';

const wasm=new URL('../web/examples/mesh-authoring/wasm/mesh_edit_bg.wasm',import.meta.url);
await init({module_or_path:await readFile(wasm)});
const exe=resolve(process.env.CARGO_TARGET_DIR??'target','debug',
  process.platform==='win32'?'mesh-edit.exe':'mesh-edit');
const wire={
  native(input){
    const p=spawnSync(exe,[],{input,encoding:'utf8'});
    if(p.error)throw p.error;
    if(p.status!==0)throw new Error(p.stderr||`mesh-edit status ${p.status}`);
    return JSON.parse(p.stdout);
  },
  wasm(input){
    return JSON.parse(new TextDecoder().decode(editMesh(new TextEncoder().encode(input))));
  },
};
function stack(ops,{mesh,dry_run=false}={}){
  return JSON.stringify({version:1,mesh,operation:{kind:'apply_stack',ops,dry_run}});
}
const width=.24, thickness=.02, depth=.16, segments=24;
const small=.0175, large=.021;
const holes=[-.05,.05];
const bore=(x,radius)=>({op:'boolean',mode:'difference',tool:[
  {op:'cylinder',radius,height:.06,segments,at:[x,0,0]},
]});
const plate={op:'box',size:[width,thickness,depth]};
const polygonArea=r=>segments*r*r*Math.sin(2*Math.PI/segments)/2;
const expectedVolume=(...r)=>thickness*(width*depth-r.reduce((a,x)=>a+polygonArea(x),0));
const near=(a,b)=>assert.ok(Math.abs(a-b)<2e-10,`${a} != ${b}`);

// Independent point-in-polygon oracle in the XZ plan view. Select only planar
// top faces, and count ray crossings without assuming rectangular or convex
// output faces. Include boundary so face seams cannot masquerade as holes.
function topSkin({positions,faces},x,z){
  return faces.some(({vertices})=>{
    const ps=vertices.map(i=>positions[i]);
    if(ps.some(p=>Math.abs(p[1]-thickness/2)>1e-10))return false;
    let inside=false;
    for(let i=0;i<ps.length;i++){
      const a=ps[i],b=ps[(i+1)%ps.length];
      const cross=(b[0]-a[0])*(z-a[2])-(b[2]-a[2])*(x-a[0]);
      const dot=(x-a[0])*(x-b[0])+(z-a[2])*(z-b[2]);
      if(Math.abs(cross)<1e-14&&dot<=0)return true;
      if((a[2]>z)!==(b[2]>z)&&x<a[0]+(z-a[2])*(b[0]-a[0])/(b[2]-a[2]))inside=!inside;
    }
    return inside;
  });
}
function verifyTopology({positions,faces},holes){
  const vertices=new Set(),edges=new Map();
  for(const face of faces){
    const row=face.vertices;
    for(let i=0;i<row.length;i++){
      const a=row[i],b=row[(i+1)%row.length];
      assert.ok(a!==b&&positions[a]&&positions[b]);
      vertices.add(a);
      const key=a<b?`${a}:${b}`:`${b}:${a}`;
      const pair=edges.get(key)??[0,0];
      pair[a<b?0:1]++;
      edges.set(key,pair);
    }
  }
  for(const [key,pair] of edges)assert.deepEqual(pair,[1,1],`edge ${key}`);
  assert.equal(vertices.size-edges.size+faces.length,2-2*holes);
}
function verifyMesh(result,...radii){
  assert.equal(result.stats.open_edges,0);
  verifyTopology(result.mesh,radii.length);
  near(result.stats.volume,expectedVolume(...radii));
  const size=[width,thickness,depth];
  for(let i=0;i<3;i++){
    const coords=result.mesh.positions.map(p=>p[i]);
    near(Math.min(...coords),-size[i]/2);
    near(Math.max(...coords),size[i]/2);
  }
  assert.ok(topSkin(result.mesh,0,.03),'the land between the holes must stay solid');
}

const records={};
for(const [platform,call] of Object.entries(wire)){
  // An accepted datum remains the host's input after a refusal, a dry run or
  // a correction. The first bore is kept; only the second diameter changes.
  const first=bore(holes[0],small);
  const accepted=call(stack([plate,first]));
  verifyMesh(accepted,small);
  assert.equal(topSkin(accepted.mesh,holes[0],0),false);
  assert.equal(topSkin(accepted.mesh,holes[1],0),true);
  const acceptedBytes=JSON.stringify(accepted.mesh);
  const malformed=bore(holes[1],large);
  malformed.tool[0].tool=[{op:'sphere'}];
  assert.throws(()=>call(stack([malformed],{mesh:accepted.mesh,dry_run:true})));
  const before=call(stack([bore(holes[1],small)],{mesh:accepted.mesh}));
  const proposed=bore(holes[1],large);
  const trial=call(stack([proposed],{mesh:accepted.mesh,dry_run:true}));
  assert.equal(trial.dry_run,true);
  assert.equal(trial.mesh,undefined);
  near(trial.stats.volume,expectedVolume(small,large));
  const corrected=call(stack([proposed],{mesh:accepted.mesh}));
  verifyMesh(before,small,small);
  verifyMesh(corrected,small,large);
  assert.deepEqual(trial.stats,corrected.stats);
  assert.equal(topSkin(corrected.mesh,holes[0],0),false);
  assert.equal(topSkin(corrected.mesh,holes[1],0),false);
  const probeZ=.019;
  assert.equal(topSkin(before.mesh,holes[1],probeZ),true);
  assert.equal(topSkin(corrected.mesh,holes[1],probeZ),false);
  assert.equal(topSkin(corrected.mesh,holes[0],probeZ),true);
  assert.equal(JSON.stringify(accepted.mesh),acceptedBytes);
  assert.deepEqual(call(stack([proposed],{mesh:accepted.mesh})),corrected);
  const measured=call(JSON.stringify({version:1,mesh:corrected.mesh,operation:{kind:'measure'}}));
  verifyTopology(corrected.mesh,2);
  assert.equal(measured.boundary_edges,0);
  assert.equal(measured.components,1);
  assert.equal(measured.triangles,corrected.stats.triangles);
  near(measured.signed_volume_m3,expectedVolume(small,large));
  measured.size_m.forEach((value,i)=>near(value,[width,thickness,depth][i]));
  const open=call(JSON.stringify({version:1,mesh:{positions:[[0,0,0],[.1,0,0],[0,0,.2]],
    faces:[{vertices:[0,1,2]}]},operation:{kind:'measure'}}));
  assert.equal(open.boundary_edges,3);
  assert.equal(open.signed_volume_m3,null);
  near(open.surface_m2,.01);
  const spec={bore_radius_m:.0105,depth_m:.025,pin_radius_m:.01,pin_length_m:.020,
    offset_xz_m:[0,0],lower_cap_y_m:.002};
  const goPin=(spec,radial=.0003)=>call(JSON.stringify({version:1,
    operation:{kind:'measure_parallel_pin',spec,radial_min_m:radial,axial_min_m:.001}}));
  const located=goPin(spec);
  assert.equal(located.meets,true);
  near(located.margins.radial_m,.0005);
  near(located.margins.lower_m,.002);
  near(located.margins.upper_m,.003);
  const displaced=goPin({...spec,offset_xz_m:[.0004,.0004]});
  assert.equal(displaced.meets,false);
  near(displaced.margins.radial_m,.0005-Math.SQRT2*.0004);
  assert.throws(()=>goPin({...spec,tilt_radians:.01}),/tilt_radians/);
  assert.throws(()=>goPin(spec,-.001),/InvalidClearance/);
  records[platform]={volume:corrected.stats.volume,vertices:corrected.stats.vertices,
    triangles:corrected.stats.triangles,areaM2:measured.surface_m2};
}
near(records.native.volume,records.wasm.volume);
near(records.native.areaM2,records.wasm.areaM2);
assert.equal(records.native.vertices,records.wasm.vertices);
assert.equal(records.native.triangles,records.wasm.triangles);
console.log(JSON.stringify({fixture:'two-bore-plate',units:'metres',records,malformedRefused:2}));
