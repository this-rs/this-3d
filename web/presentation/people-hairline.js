import {BufferAttribute} from 'three';

// Front surface of the forehead in the same bind space as the exported
// curves. Bucket the triangles once so each new follicle only tests its
// local patch. Keep the actual piecewise-linear surface under the hair.
function forehead(geometry,skull){
  const pos=geometry.attributes.position,index=geometry.index;
  if(!pos||!index)return;
  const bins=new Map(),cell=x=>Math.floor(x*200);
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
    const x=pos.getX(a),y=pos.getY(a),z=pos.getZ(a);
    if(y<skull.y+.055||z<skull.z+.035)continue;
    const bx=pos.getX(b)-x,by=pos.getY(b)-y,bz=pos.getZ(b)-z;
    const cx=pos.getX(c)-x,cy=pos.getY(c)-y,cz=pos.getZ(c)-z;
    const det=bx*cy-cx*by;
    if(det<=1e-12)continue;
    const triangle={x,y,z,bx,by,bz,cx,cy,cz,det};
    for(let u=cell(x+Math.min(0,bx,cx));u<=cell(x+Math.max(0,bx,cx));u++){
      for(let v=cell(y+Math.min(0,by,cy));v<=cell(y+Math.max(0,by,cy));v++){
        const key=u+256*v;
        if(!bins.has(key))bins.set(key,[]);
        bins.get(key).push(triangle);
      }
    }
  }
  return (x,y)=>{
    const bin=bins.get(cell(x)+256*cell(y));
    if(!bin)return;
    for(const t of bin){
      const u=((x-t.x)*t.cy-(y-t.y)*t.cx)/t.det;
      const v=((y-t.y)*t.bx-(x-t.x)*t.by)/t.det;
      if(u>=0&&v>=0&&u+v<=1)return t.z+t.bz*u+t.cz*v;
    }
  };
}

// The exposed, short guides along the part carry both the direction of
// growth and the irregular spacing of the original hairline. Grow small
// groups around them, spreading the finest roots further onto bare skin.
export function hairline(scene,skull,set,points,dyes){
  let face;
  scene.traverse(obj=>{if(obj.isMesh&&obj.material.name==='face')face=obj.geometry;});
  if(!face)return;
  const surface=forehead(face,skull);
  if(!surface)return;
  const curves=[],colours=[],step=set.grand/65535,src=points.array;
  let seed=41;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  // Bound the near-view overlay even on exceptionally dense exports.
  for(let i=0;i<dyes.count&&colours.length<4*2000;i++){
    const j=i*4*set.noeuds;
    const x=set.de[0]+step*src[j],y=set.de[1]+step*src[j+1],z=set.de[2]+step*src[j+2];
    if(y<skull.y+.071||y>skull.y+.113||z<skull.z+.05||src[j+3]<16000)continue;
    const angle=Math.atan2(src[j+12]-src[j],src[j+13]-src[j+1]);
    const side=Math.sign(x-skull.x),temple=Math.min(1,Math.max(0,(Math.abs(x-skull.x)-.037)/.026));
    for(let h=0;h<5;h++){
      const fine=random(),spread=.001+.007*fine*fine;
      const rx=x+(random()-.5)*.004-side*temple*spread*.6;
      const ry=y+(random()-.5)*.003-spread*(1.-.6*temple);
      const turn=angle+(random()-.5)*.64;
      const length=(.009+.009*random())*(1.-.55*fine);
      const lift=.0006+.0017*random(),curl=.003*(random()-.5);
      const start=curves.length;
      for(let k=0;k<5;k++){
        const t=k*.25,arch=4*t*(1-t);
        const px=rx+length*t*Math.sin(turn)+curl*arch*Math.cos(turn);
        const py=ry+length*t*Math.cos(turn)-curl*arch*Math.sin(turn);
        const skin=surface(px,py);
        if(skin===undefined){curves.length=start;break;}
        const pz=skin+lift*arch+.0006*t-.00012;
        curves.push(Math.round((px-set.de[0])/step),Math.round((py-set.de[1])/step),
          Math.round((pz-set.de[2])/step),Math.round(23000+9000*t));
      }
      if(curves.length>start){
        const dye=dyes.array;
        colours.push(dye[4*i],dye[4*i+1],dye[4*i+2],Math.round(110-52*fine));
      }
    }
  }
  if(!colours.length)return;
  return [{...set,noeuds:5,vaut:2.1},new BufferAttribute(new Uint16Array(curves),4,true),
    new BufferAttribute(new Uint8Array(colours),4,true)];
}
