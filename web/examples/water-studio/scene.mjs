import {liquidSkin} from '../../src/liquid-skin.js';

// Average occupied volume over each new cell, including partial overlaps.
// The native SceneV2 loader caps its UTF-8 input at 512 KiB.
function resample(n,frame,m) {
  const scale = n/m;
  const overlap = Array.from({length:m},(_,i)=>{
    const a=i*scale, b=(i+1)*scale, span=[];
    for (let j=Math.floor(a);j<Math.min(n,b);j++) {
      span.push([j,(Math.min(b,j+1)-Math.max(a,j))/scale]);
    }
    return span;
  });
  const result = new Float64Array(m**3);
  let q=0;
  for (const z of overlap) for (const y of overlap) for (const x of overlap) {
    let value=0;
    for (const [k,w] of z) for (const [j,v] of y) for (const [i,u] of x) {
      value += u*v*w*frame[i+n*(j+n*k)];
    }
    result[q++]=value/255;
  }
  return result;
}

// A diagonal-only contact gives four triangles on one edge. Join the two
// cells through the wetter neighbour on the export grid. Every repair adds
// one wet cell, so this converges without changing the displayed frame.
function joinContacts(f,n) {
  let changed;
  do {
    changed = false;
    for (const [a,b,c] of [[1,n,n*n],[n,n*n,1],[n*n,1,n]]) {
      for (let k=0;k<n;k++) for (let j=0;j<n-1;j++) for (let i=0;i<n-1;i++) {
        const p=i*a+j*b+k*c, q=p+a, r=p+b, s=q+b;
        if ((f[p]>=.5)!==(f[s]>=.5) || (f[q]>=.5)!==(f[r]>=.5) || (f[p]>=.5)===(f[q]>=.5)) continue;
        const u=f[p]>=.5 ? q:p, v=f[p]>=.5 ? r:s;
        f[f[u]>=f[v]?u:v]=.55;
        changed=true;
      }
    }
  } while (changed);
}

// Save the displayed volume as a closed, metre-scale SceneV2 mesh. Both
// buildSceneV2 and the native optics renderer can read this single file.
export function studioScene(n, frame, {eye, target, span, extinction=[4.2,1.58,.99]}) {
  const size = .36;
  const distance = Math.hypot(...eye.map((x,i)=>x-target[i]));
  const metres = p => p.map(v=>v*size);
  const box = (id, material, position, width, height, depth) =>
    ({id,material,position,primitive:{kind:'box',width,height,depth}});
  const scene = {
    version:'2',
    camera:{kind:'perspective',position:metres(eye),target:metres(target),
      near:.001,far:12,fov:360/Math.PI*Math.atan(span/(2*distance))},
    environment:{toneMapping:'neutral',exposure:1.35,
      sky:{mode:'gradient',horizon:'#abc9e9',zenith:'#253750',ground:'#0f1824'}},
    lights:[{kind:'ambient',intensity:2.4},
      {kind:'directional',direction:[.35,-1,.3],intensity:1.6,color:'#fff5ed'}],
    materials:[
      {id:'liquid',transmission:1,ior:1.333,baseColor:[1,1,1],roughness:0,
        attenuationColor:extinction.map(k=>Math.exp(-k)),attenuationDistance:size,thickness:.1},
      {id:'slate',baseColor:[.145,.215,.3],roughness:.5},
      {id:'diffuser',baseColor:[0,0,0],emissive:[.63,.88,1],emissiveIntensity:1.2},
      {id:'softbox',baseColor:[0,0,0],emissive:[.86,.94,1],emissiveIntensity:5},
      {id:'rim',baseColor:[0,0,0],emissive:[1,.62,.3],emissiveIntensity:4},
    ],
    nodes:[
      {id:'water',material:'liquid',position:[-size/2,0,-size/2]},
      box('floor','slate',[0,-.017,0],10,.01,10),
      box('base','diffuser',[0,-.006,0],size,.01,size),
      box('overhead','softbox',[-.2,1.55,-.56],1.3,.01,.32),
      box('strip','softbox',[1.5,1.3,.72],.16,.01,1.4),
      box('side','rim',[-1.8,.65,.27],.01,.65,.12),
      box('back','softbox',[-.74,.81,-1.7],.52,1.35,.01),
    ],
  };
  const round = x=>Math.round(x*1e6)/1e6 || 0;
  for (let m=Math.min(n,40);m>=4;m-=4) {
    const fraction = resample(n,frame,m);
    joinContacts(fraction,m);
    const surface = liquidSkin({nx:m,ny:m,nz:m,cell:size/m,fraction},{closed:true});
    scene.nodes[0].mesh = {positions:Array.from(surface.positions,round),
      normals:Array.from(surface.normals,round),indices:surface.indices};
    if (JSON.stringify(scene).length<=524288) return scene;
  }
  throw new RangeError('Water mesh exceeds the native scene limit');
}
