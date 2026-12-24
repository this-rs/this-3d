import * as THREE from 'three';

const TAU=2*Math.PI;
const {sin,cos,hypot}=Math;
const clamp=x=>Math.min(1,Math.max(0,x));

// A repeatable surface, shared by all instances of a part. All maps contain
// linear values, including the scalar height and ember masks.
function surface(size, paint, repeat=1) {
  const values=new Uint8ClampedArray(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const [r,g=r,b=r,a=255]=paint(x/size,y/size);
    values.set([r,g,b,a],(y*size+x)*4);
  }
  const map=new THREE.DataTexture(new Uint8Array(values.buffer),size,size);
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.repeat.set(repeat,repeat);
  map.magFilter=THREE.LinearFilter;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}

// The same seams are recessed in the crust and bright in the hot layer.
// A jittered periodic grid gives each cell a different size and shape.
function crust(random) {
  const points=Array.from({length:16*10},()=>[random(),random(),random()]);
  const masks=new Float32Array(256*256);
  const map=surface(256,(u,v)=>{
    const x=16*u+.21*sin(TAU*5*v)+.075*sin(TAU*(9*u+15*v))+.05*random();
    const y=10*v+.16*sin(TAU*6*u)+.07*sin(TAU*(19*u-3*v));
    let nearest=Infinity, second=Infinity, value=0;
    for(let i=Math.floor(x)-1;i<=Math.floor(x)+1;i++){
      for(let j=Math.floor(y)-1;j<=Math.floor(y)+1;j++){
        const [dx,dy,shade]=points[(i+16)%16+16*((j+10)%10)];
        const d=(i+dx-x)**2+(j+dy-y)**2;
        if(d<nearest){second=nearest;nearest=d;value=shade;}
        else if(d<second)second=d;
      }
    }
    const edge=Math.sqrt(second)-Math.sqrt(nearest);
    const heat=clamp(.42+.35*sin(TAU*(2*u+v))+.28*cos(TAU*(4*u-3*v))+.16*random());
    const vein=clamp(1-edge*11)*heat**2;
    masks[256*v*256+256*u]=255*(vein+heat**6*.125*random());
    const grain=sin(TAU*(37*u+.22*sin(TAU*5*v)))+2*random();
    return [(26+value**3*95+13*grain)*clamp(edge*7)];
  });
  const hot=surface(256,(u,v)=>[masks[256*v*256+256*u]]);
  return {map,hot};
}

/** Decorative hardware in scene units. The dynamic source plane is y=0.
 * Burn rates, air supply and energy are determined by the simulation. */
export function createHearth(scene) {
  let seed=391943;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const root=new THREE.Group();
  scene.add(root);
  const material=(color,metalness=.5,roughness=.4,options={})=>
    new THREE.MeshStandardMaterial({color,metalness,roughness,...options});
  const mesh=(parent,geometry,mat,y=0)=>{
    const m=new THREE.Mesh(geometry,mat);
    m.position.y=y;m.receiveShadow=true;m.castShadow=true;
    parent.add(m);return m;
  };
  const batch=(parent,geometry,mat,count,place)=>{
    const group=new THREE.InstancedMesh(geometry,mat,count);
    const item=new THREE.Object3D();
    for(let i=0;i<count;i++){
      place(item,i,TAU*i/count);
      item.updateMatrix();
      group.setMatrixAt(i,item.matrix);
    }
    group.receiveShadow=true;group.castShadow=true;
    parent.add(group);
    return group;
  };
  const profile=(parent,mat,path)=>mesh(parent,new THREE.LatheGeometry(
    path.map(([r,y])=>new THREE.Vector2(r,y)),96),mat);
  const tube=(parent,radius,thickness,y,mat)=>{
    const torus=mesh(parent,new THREE.TorusGeometry(radius,thickness,8,96),mat,y);
    torus.rotation.x=-Math.PI/2;
    return torus;
  };
  const disk=(parent,radius,bottom,top,mat)=>mesh(parent,
    new THREE.CylinderGeometry(radius,radius,top-bottom,96),mat,(top+bottom)/2);

  const grit=surface(256,()=>[100+155*random()],22);
  const floor=mesh(root,new THREE.PlaneGeometry(60,60),material(0x282e37,.17,.71,
    {map:grit,bumpMap:grit,bumpScale:.0018}),-.60);
  floor.rotation.x=-Math.PI/2;
  floor.castShadow=false;
  const shade=surface(128,(u,v)=>{
    const d=hypot(u-.5,v-.5);
    return [0,0,0,244*clamp((.495-d)/.22)**2];
  });
  const shadow=mesh(root,new THREE.PlaneGeometry(5.1,5.1),
    new THREE.MeshBasicMaterial({map:shade,transparent:true,depthWrite:false}),-.598);
  shadow.rotation.x=-Math.PI/2;
  shadow.castShadow=shadow.receiveShadow=false;

  // Low turned-steel housing, recessed ventilation slots and fasteners.
  const brushed=surface(256,(x,y)=>[132+56*sin(TAU*(2*x-.3))**8+27*sin(TAU*95*y)+40*random()]);
  const steel=material(0x738091,.65,.36,{map:brushed});
  const trim=material(0xb3bfcd,.73,.27);
  const graphite=material(0x323944,.4,.49);
  const black=material(0x101419,.16,.68);
  const brass=material(0xb37137,.62,.34);
  disk(root,1.26,-.60,-.45,black);
  profile(root,steel,[[1.27,-.55],[1.42,-.543],[1.465,-.51],[1.465,-.472],[1.44,-.45],
    [1.435,-.235],[1.48,-.205],[1.48,-.155],[1.455,-.136],[1.17,-.136],[1.135,-.185],[1.135,-.395]]);
  disk(root,1.15,-.49,-.385,black);
  tube(root,1.458,.009,-.505,trim);
  tube(root,1.435,.012,-.266,black);
  tube(root,1.44,.006,-.245,brass);
  tube(root,1.472,.012,-.16,trim);
  tube(root,1.15,.016,-.15,graphite);
  tube(root,1.357,.004,-.135,black);
  batch(root,new THREE.BoxGeometry(.034,.12,.02),black,96,(m,i,a)=>{
    m.position.set(1.429*sin(a),-.355,1.429*cos(a));
    m.rotation.y=a;
  });
  batch(root,new THREE.CylinderGeometry(.042,.046,.017,6),graphite,12,(m,i,a)=>{
    m.position.set(1.397*sin(a),-.13,1.397*cos(a));
    m.rotation.y=a;
  });
  batch(root,new THREE.BoxGeometry(.008,.003,.055),trim,120,(m,i,a)=>{
    m.position.set(1.274*sin(a),-.134,1.274*cos(a));
    m.rotation.y=a;
    m.scale.z=i%5===0?2:1;
  });
  batch(root,new THREE.BoxGeometry(1,.044,.036),graphite,19,(m,i)=>{
    const z=(i-9)*.12;
    m.position.set(0,-.335,z);
    m.scale.x=2*Math.sqrt(1.14**2-z*z);
  });

  const fuelGroup=()=>{
    const group=new THREE.Group();
    root.add(group);
    return group;
  };
  const wood=fuelGroup(), charcoal=fuelGroup(), burner=fuelGroup(), cup=fuelGroup(), wax=fuelGroup();
  const {map,hot}=crust(random);
  const bark=material(0x936947,0,.91,{map,bumpMap:map,bumpScale:.012,emissiveMap:hot,emissive:0xff4a09});
  const coal=material(0x736b60,0,.95,{map,bumpMap:map,bumpScale:.01,emissiveMap:hot,emissive:0xff4e0a});
  const endGrain=surface(128,(u,v)=>{
    const r=hypot(u-.5,v-.5);
    return [(32+70*random()+27*sin(135*r+.5*sin(u*15)))*clamp((.52-r)*7)];
  });
  const grain=material(0xc6946d,0,.88,{map:endGrain,bumpMap:endGrain,bumpScale:.005,
    emissive:0xff3a06,emissiveMap:hot});
  const log=new THREE.CylinderGeometry(.122,.142,1,16,10);
  const positions=log.attributes.position;
  for(let i=0;i<positions.count;i++){
    const x=positions.getX(i), y=positions.getY(i), z=positions.getZ(i);
    const warp=1+.088*sin(29*x-18*z+2*y)+.07*cos(44*z+y*5)+.035*sin(65*x+38*z+28*y);
    positions.setXYZ(i,x*warp,y+.13*x-.12*z,z*warp+.012*sin(8*y));
  }
  log.computeVertexNormals();
  const up=new THREE.Vector3(0,1,0);
  batch(wood,log,[bark,grain,grain],6,(piece,i)=>{
    const turn=(i<3?.24:1.75)+.32*(random()-.5);
    const off=(i%3-1)*.39;
    piece.position.set(off,i<3?-.185:.059,(random()-.5)*.15).applyAxisAngle(up,turn);
    piece.rotation.set(Math.PI/2+.085*(random()-.5),random()*TAU,0);
    piece.rotateOnWorldAxis(up,turn);
    piece.scale.set(1+.1*sin(i),1.89-.6*Math.abs(off)-.16*random(),.96+.12*cos(i));
  });
  const lump=new THREE.IcosahedronGeometry(1,1);
  const vertices=lump.attributes.position;
  for(let i=0;i<vertices.count;i++){
    const x=vertices.getX(i), y=vertices.getY(i), z=vertices.getZ(i);
    const radius=1+.22*sin(6*x+4*y)+.15*cos(10*z-7*x);
    vertices.setXYZ(i,x*radius,y*radius,z*radius);
  }
  lump.computeVertexNormals();
  function coals(parent,count,top) {
    batch(parent,lump,coal,count,(m,i)=>{
      const angle=2.4*i,r=Math.sqrt(i/count)*.97;
      m.position.set(r*cos(angle),top-.17*r*r+.125*(random()-.5),r*sin(angle));
      m.rotation.set(3*random(),3*random(),3*random());
      m.scale.set(.09+.115*random(),.07+.085*random(),.12+.05*random());
    });
  }
  coals(wood,43,-.12);
  coals(charcoal,91,.02);

  disk(burner,.81,-.32,-.11,graphite);
  disk(burner,.76,-.11,-.063,steel);
  disk(burner,.54,-.068,-.048,graphite);
  disk(burner,.36,-.049,-.04,black);
  disk(burner,.32,-.041,-.028,steel);
  tube(burner,.77,.021,-.078,trim);
  tube(burner,.54,.009,-.043,brass);
  for(const [radius,y,mat] of [[.055,-.035,brass],[.036,-.033,black]]){
    batch(burner,new THREE.CylinderGeometry(radius,radius,.066,12),mat,24,(m,i,a)=>{
      m.position.set(.65*cos(a),y,.65*sin(a));
    });
  }
  disk(cup,.725,-.32,-.024,steel);
  tube(cup,.709,.02,-.01,trim);
  const liquid=surface(128,(u,v)=>[176+36*sin(38*u+2*sin(12*v))+32*sin(37*v+3*cos(18*u))]);
  const pool=disk(cup,.70,-.025,0,material(0x273b4d,.13,.115,{map:liquid,bumpMap:liquid,bumpScale:.002}));

  const cream=material(0xf4ddae,.02,.47);
  disk(wax,.41,-.32,-.275,brass);
  tube(wax,.4,.018,-.27,trim);
  const candle=new THREE.Group();
  wax.add(candle);
  profile(candle,cream,[[.27,-.275],[.27,-.015],[.255,0],[.21,-.008],[.17,-.037],[0,-.04]]);
  batch(candle,new THREE.SphereGeometry(1,10,8),cream,9,(m,i,a)=>{
    const length=.022+.068*random();
    m.position.set(.26*sin(a),-.014-length,.26*cos(a));
    m.scale.set(.022,length,.022);
  });
  const wick=mesh(candle,new THREE.CylinderGeometry(.011,.013,.105,8),black,.007);
  wick.rotation.z=.16;

  const sources={wood,charcoal,methane:burner,propane:burner,ethanol:cup,wax};
  const groups=new Set(Object.values(sources));
  let current;
  function setFuel(id){
    if(!Object.hasOwn(sources,id))throw new RangeError('Unknown hearth fuel');
    current=sources[id];
    for(const group of groups)group.visible=group===current;
  }
  setFuel('wood');
  bark.emissiveIntensity=coal.emissiveIntensity=grain.emissiveIntensity=0;
  return {
    setFuel,
    update({time,intensity,remaining}){
      const heat=intensity*(1+.07*sin(8*time)+.05*cos(17*time));
      bark.emissiveIntensity=heat*1.6;
      grain.emissiveIntensity=heat*.55;
      coal.emissiveIntensity=heat*3.9;
      // The support and nozzle heights stay fixed as the fuel is consumed.
      // At zero stock the grate, empty cup or candle holder remains.
      const fraction=clamp(remaining), scale=.5+.5*fraction;
      wood.visible=current===wood&&fraction>0;
      charcoal.visible=current===charcoal&&fraction>0;
      candle.visible=pool.visible=fraction>0;
      candle.scale.x=candle.scale.z=Math.sqrt(fraction);
      pool.position.y=-.0125-.023*(1-fraction);
      wood.scale.y=charcoal.scale.y=scale;
      wood.position.y=charcoal.position.y=-.3*(1-scale);
    },
    dispose(){
      scene.remove(root);
      const assets=new Set([grit,shade,brushed,map,hot,endGrain,liquid]);
      root.traverse(m=>{
        if(!m.isMesh)return;
        if(m.isInstancedMesh)m.dispose();
        assets.add(m.geometry);
        for(const mat of [m.material].flat())assets.add(mat);
      });
      for(const asset of assets)asset.dispose();
    }
  };
}
