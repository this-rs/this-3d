import * as THREE from 'three';

const {sin,cos,hypot,PI} = Math;
const clamp = x => Math.max(0,Math.min(x,1));
const mix = (a,b,t) => a+(b-a)*t;
const smooth = x => x*x*(3-2*x);

// Tileable strata, mineral flecks and pits. The same fissures modulate
// reflectance and relief so the moving light grazes their edges.
function mineral(random) {
  const size=256;
  const levels=[5,14,39,103].map(n=>{
    const values=Float32Array.from({length:n*n},random);
    return (u,v)=>{
      const x=u*n,y=v*n,i=Math.floor(x),j=Math.floor(y);
      const a=i%n,b=(i+1)%n,c=(j%n)*n,d=((j+1)%n)*n;
      const t=smooth(x-i);
      return mix(mix(values[c+a],values[c+b],t),mix(values[d+a],values[d+b],t),smooth(y-j));
    };
  });
  const data=new Uint8ClampedArray(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=x/size,v=y/size;
    const a=levels[0](u,v),b=levels[1](u,v),c=levels[2](u,v),d=levels[3](u,v);
    const seam=clamp(1-26*Math.abs(a+.24*b+.09*c-.57));
    const grit=random();
    const h=12+40*a+52*b+68*c+80*d+90*grit-90*seam-52*clamp(3-10*d);
    data.set([h,h*(.89+.19*c),h*(.78+.36*c),255],4*(x+y*size));
  }
  const map=new THREE.DataTexture(new Uint8Array(data.buffer),size,size);
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.generateMipmaps=true;
  map.magFilter=THREE.LinearFilter;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.anisotropy=4;
  map.needsUpdate=true;
  return map;
}

function ground(x,z) {
  const r=hypot(x,z);
  const relief=.023*sin(5*x+3*z)*cos(8*z)+.011*cos(14*x-5*z)+.006*sin(37*x+61*z);
  return -.31+smooth(clamp((r-1)/.7))*(-.26+relief);
}

function earth() {
  // Dense tessellation around the contact shadows, stretched at the edges.
  const geometry=new THREE.PlaneGeometry(12,12,96,96).rotateX(-PI/2);
  const {position,uv}=geometry.attributes;
  const colors=[];
  const stretch=x=>x*(1+.012*x**4);
  for(let i=0;i<position.count;i++){
    const x=stretch(position.getX(i)),z=stretch(position.getZ(i)),r=hypot(x,z);
    position.setXYZ(i,x,ground(x,z),z);
    uv.setXY(i,x*.64,z*.64);
    const dirt=.68+.21*sin(x*3+2*z)+.17*cos(z*7+6*x)+.13*sin(21*x-25*z);
    const ash=clamp(1-1.6*Math.abs(r-.96))*(.2+.65*dirt);
    const contact=.24+.76*smooth(clamp(Math.abs(r-1.49)/.48));
    const bed=.22+.78*smooth(clamp((r-.7)/.52));
    const v=(.105*dirt+.195*ash)*contact*clamp(2.5-r*.24)*bed;
    colors.push(v,v*(.72+.25*ash),v*(.51+.43*ash));
  }
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  return geometry;
}

// Clip the radial profile against tilted fracture planes, then chip away
// at the silhouette. Adjacent triangles sample identical coordinates.
function stone(phase,detail) {
  const geometry=new THREE.IcosahedronGeometry(1,detail);
  const {position,uv,normal}=geometry.attributes;
  const colors=[];
  for(let i=0;i<position.count;i++){
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    const k=sin(phase);
    const plane=Math.max(Math.abs(x+.18*z),Math.abs(y-.32*k*x+.09*z),Math.abs(z+.22*k*x));
    const chip=sin(5*x+8*z+phase)*cos(6*y+z)+.41*sin(37*x+14*z+6*y);
    const r=1/Math.max(.82,plane)+.082*chip+.055*cos(7*y-3*z+phase);
    position.setXYZ(i,x*r,y*r,z*r);
    uv.setXY(i,uv.getX(i)*1.46+phase,uv.getY(i)*.78);
    const v=(.85+.22*chip)*(.1+.9*smooth(clamp(y+.74)));
    colors.push(v,v,v);
  }
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  // Retain broad facets without exposing a perfectly triangulated surface.
  const n=new THREE.Vector3(), radial=new THREE.Vector3();
  for(let i=0;i<position.count;i++){
    radial.fromBufferAttribute(position,i).normalize();
    n.fromBufferAttribute(normal,i).lerp(radial,.39).normalize();
    normal.setXYZ(i,n.x,n.y,n.z);
  }
  return geometry;
}

export function createFirepit(){
  let seed=41406;
  const random=()=>(seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  const object=new THREE.Group(),map=mineral(random);
  const material=new THREE.MeshStandardMaterial({map,bumpMap:map,bumpScale:.014,
    vertexColors:true,roughness:.97});
  const soil=new THREE.Mesh(earth(),material);
  soil.receiveShadow=true;
  object.add(soil);

  function batch(geometry,count,castShadow,place){
    const batch=new THREE.InstancedMesh(geometry,material,count);
    batch.castShadow=castShadow;
    batch.receiveShadow=true;
    const m=new THREE.Object3D(),color=new THREE.Color();
    for(let i=0;i<count;i++){
      place(m,color,i);
      m.updateMatrix();
      batch.setMatrixAt(i,m.matrix);
      batch.setColorAt(i,color);
    }
    object.add(batch);
  }

  // Allocate unequal arcs and fit individual slabs to them.
  const spans=Array.from({length:15},()=>.63+random()*.83);
  const turn=2*PI/spans.reduce((a,b)=>a+b);
  let angle=.18;
  for(let j=0;j<3;j++){
    batch(stone(j*2.7+.3,6),5,true,(m,color,i)=>{
      const arc=turn*spans[i+5*j],a=angle+arc*.5;
      angle+=arc;
      const r=1.49+.23*(random()-.5),h=.164+.158*random();
      const burial=.5+.5*cos(6.7*a-2.6);
      m.position.set(r*sin(a),-.365-.135*burial+.055*(random()-.5),r*cos(a));
      m.rotation.set(.56*(random()-.5),a+.52*(random()-.5),.62*(random()-.5),'YXZ');
      m.scale.set(r*arc*(.47-.095*burial),h,.18+.137*random());
      color.setHex([0x807566,0x645e5b,0x8c8173,0x57534f,0x73706b][Math.floor(random()*5)]);
    });
  }

  // Scatter small stones, bits of char and fallen twigs in the dirt.
  batch(stone(.7,0),900,false,(m,color,i)=>{
    const a=2*PI*random(), r=i<220?1.33*Math.sqrt(random()):1.55+4.4*random()**1.8;
    const x=r*sin(a),z=r*cos(a),s=.009+.071*random()**4;
    m.position.set(x,ground(x,z),z);
    const twig=i%12===0&&r>1.8;
    m.scale.set(twig?.12+random()*.14:s*1.35,twig?.011:s*.63,twig?.013:s);
    m.rotation.set(.37*random(),a+random()*PI,.16*(random()-.5));
    color.setHex(twig?0x684128:r<1.2?0x494442:0x817567).multiplyScalar(.16+random());
  });

  return {object,dispose(){
    object.removeFromParent();
    for(const child of object.children){
      if(child.isInstancedMesh)child.dispose();
      child.geometry.dispose();
    }
    material.dispose();
    map.dispose();
  }};
}
