import * as T from 'three';
import {smooth} from '../../presentation/planet-rings.js';
import {noise} from './site.js';
import {groundForm} from './ground-form.js';

// Coordinates for the three rings are integers on a common 1/32 m lattice.
const unit=1/32,half=6,rim=half/unit,width=2*rim+1,skirt=.12;
const key=(x,z)=>(z+rim)*width+x+rim;
let layout;
// Group triangles once in 75 cm tiles. Folded seams and skirt triangles
// can extend beyond the nominal cell, so retain every referenced vertex
// when measuring its bounds. No tile owns a second copy of the vertices.
function partition(xs,zs,border,indices){
  const top=i=>i<xs.length?i:border[i-xs.length];
  const tiles=new Map();
  for(let i=0;i<indices.length;i+=3){
    const a=top(indices[i]),b=top(indices[i+1]),c=top(indices[i+2]);
    const x=Math.floor(Math.min(xs[a],xs[b],xs[c])/24);
    const z=Math.floor(Math.min(zs[a],zs[b],zs[c])/24);
    const key=x+32*z;
    let tile=tiles.get(key);
    if(!tile)tiles.set(key,tile=[]);
    tile.push(indices[i],indices[i+1],indices[i+2]);
  }
  return Array.from(tiles.values(),tile=>{
    const samples=Uint16Array.from(new Set(tile));
    let left=rim,right=-rim,near=rim,far=-rim;
    for(const i of samples){
      const x=xs[top(i)],z=zs[top(i)];
      left=Math.min(left,x);right=Math.max(right,x);
      near=Math.min(near,z);far=Math.max(far,z);
    }
    return {indices:Uint16Array.from(tile),samples,left:left*unit,right:right*unit,near:near*unit,far:far*unit};
  });
}

function topology(){
  const lookup=new Int32Array(width*width).fill(-1);
  const xs=[],zs=[],indices=[],border=[];
  function vertex(x,z){
    const address=key(x,z);
    if(lookup[address]<0){
      lookup[address]=xs.length;
      xs.push(x);
      zs.push(z);
    }
    return lookup[address];
  }
  for(const step of [1,2,4]){
    const radius=48*step;
    // Fold odd points on each outgoing edge onto the next coarser
    // lattice. Both sides of the seam then use the same vertex indices.
    function at(x,z){
      if(radius<rim){
        if(Math.abs(x)===radius)z-=z&step;
        if(Math.abs(z)===radius)x-=x&step;
      }
      return vertex(x,z);
    }
    for(let z=-radius;z<radius;z+=step)for(let x=-radius;x<radius;x+=step){
      if(step>1&&x>=-radius/2&&x<radius/2&&z>=-radius/2&&z<radius/2)continue;
      const a=at(x,z),b=at(x+step,z),c=at(x,z+step),d=at(x+step,z+step);
      if(a!==c&&c!==d&&a!==d)indices.push(a,c,d);
      if(a!==b&&b!==d&&a!==d)indices.push(a,d,b);
    }
  }
  for(let i=-rim;i<rim;i+=4)border.push(vertex(i,-rim));
  for(let i=-rim;i<rim;i+=4)border.push(vertex(rim,i));
  for(let i=rim;i>-rim;i-=4)border.push(vertex(i,rim));
  for(let i=rim;i>-rim;i-=4)border.push(vertex(-rim,i));
  const count=xs.length;
  for(let i=0;i<border.length;i++){
    const j=(i+1)%border.length;
    // The viewer is inside the patch. Face the skirt inward so that a
    // downhill step at the outer edge cannot expose a crack to the sky.
    indices.push(border[j],border[i],count+i,count+j,border[j],count+i);
  }

  // Cache finite-difference neighbours. At a collapsed vertex or the
  // outside edge use a one-sided difference rather than sampling again.
  const adjacent=new Uint16Array(4*count),fade=new Float32Array(count);
  for(let i=0;i<count;i++){
    const x=xs[i],z=zs[i],r=Math.max(Math.abs(x),Math.abs(z));
    const s=r<48?1:r<96?2:4;
    const at=(a,b)=>Math.max(Math.abs(a),Math.abs(b))>rim||lookup[key(a,b)]<0?i:lookup[key(a,b)];
    adjacent[4*i]=at(x-s,z);
    adjacent[4*i+1]=at(x+s,z);
    adjacent[4*i+2]=at(x,z-s);
    adjacent[4*i+3]=at(x,z+s);
    fade[i]=smooth((half-r*unit)/2);
  }
  return {count,lookup,adjacent,fade,tiles:partition(xs,zs,border,indices),xs:Int16Array.from(xs),zs:Int16Array.from(zs),
    border:Uint16Array.from(border),indices:Uint16Array.from(indices)};
}

function grade(normal,k=0){
  // The mesh interpolates the unit normals of adjacent vertices. The
  // result is generally shorter than one, especially beside a fracture.
  const x=normal[k],y=normal[k+1],z=normal[k+2];
  return y/Math.sqrt(x*x+y*y+z*z||1);
}

// Planting needs the same centimetre heights as the walker, but none
// of the moving mesh, skirt, culling or shadow buffers.
// `mounds`: what the trees have made of it, in metres up at a place.
export function treadSurface(rootHeight,seed=0,origin,mounds,datum=0){
  if(origin){
    const material=groundForm(origin);
    const slope=new Float32Array([0,1,0]);
    function relief(x,z,y,up){
      if(!Number.isFinite(y))return 0;
      y+=datum;
      if(y<=-.22)return 0;
      if(up===undefined){
        rootHeight(x,z,slope);
        up=grade(slope);
      }
      const own=material.sample(x,z,y,up,0);
      return mounds?own+mounds(x,z)*smooth((y+.1)/.4):own;
    }
    function height(x,z,normal){
      const n=ArrayBuffer.isView(normal)?normal:slope;
      const base=rootHeight(x,z,n);
      return base+relief(x,z,base,grade(n));
    }
    return {height,relief};
  }
  // Legacy height-only fields have no geographic basis or climate.
  const a=12.91+(Math.imul(seed,0x597ca985)>>>0)/16777216;
  const b=-7.63+(Math.imul(seed,0x8db3d749)>>>0)/16777216;
  function relief(x,z,y){
    const r2=x*x+z*z;
    if(r2<=2.25||y<=-.22)return 0;
    // Rotate and warp successive scales in fixed world space. Keep the
    // landing footprint and deeper lake bed unchanged.
    const roll=noise(1.71*x-.83*z+a,.83*x+1.71*z+b);
    const clod=noise(3.43*z+2.86*x+b+.39*roll,3.43*x-2.86*z-a);
    const grit=noise(5.43*x-6.97*z-b,6.97*x+5.43*z+a+.38*clod);
    return (.014*roll+.008*clod+.003*grit)*smooth((r2-2.25)/6.75)*smooth((y+.22)/.15);
  }
  function height(x,z,normal){
    const y=rootHeight(x,z,normal);
    return y+relief(x,z,y);
  }
  return {height,relief};
}

export function createTread(rootHeight,seed=0,{origin,terrainNormals=!!origin,mounds,datum=0,pigments=false}={}){
  const {height,relief}=treadSurface(rootHeight,seed,origin,mounds,datum);
  const {count,lookup,adjacent,fade,xs,zs,border,indices,tiles}=layout??=topology();
  const geometry=new T.BufferGeometry();
  const data=new Float32Array(8*(count+border.length));
  const buffer=new T.InterleavedBuffer(data,8).setUsage(T.DynamicDrawUsage);
  // groundVertex always selects the fine endpoint at this level.
  for(const [name,n,offset] of [['position',3,0],['elevation',1,3],['slopeLevel',4,4],
    ['parent',4,0],['parentSlope',3,4]]){
    geometry.setAttribute(name,new T.InterleavedBufferAttribute(buffer,n,offset));
  }
  const stream=new T.BufferAttribute(indices.slice(),1).setUsage(T.DynamicDrawUsage);
  geometry.setIndex(stream);
  geometry.setDrawRange(0,indices.length);
  const boxes=tiles.map(()=>new T.Box3());
  const visible=new Uint8Array(tiles.length).fill(1);
  geometry.boundingSphere=new T.Sphere();
  geometry.boundingBox=new T.Box3();
  let current=new Float64Array(2*count),prior=new Float64Array(2*count);
  const normal=terrainNormals?new Float32Array([0,1,0]):undefined;
  let normals=terrainNormals?new Float32Array(3*count):null,oldNormals=normals?.slice();
  // Games can carry the colour on the exact same triangle as the root
  // height. Read only new strips, including when a point changes level.
  const colour=pigments?new T.BufferAttribute(new Uint8Array(3*(count+border.length)),3,true)
    .setUsage(T.DynamicDrawUsage):null;
  const oldColour=colour?.array.slice(0,3*count);
  if(colour)geometry.setAttribute('color',colour);
  // Displacement and the two horizontal normal differences let the GPU
  // retract the residual into the static rings as the eye takes off.
  const offsets=new T.BufferAttribute(new Float32Array(4*(count+border.length)),4)
    .setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('treadOffset',offsets);
  // Transfer the existing 24 texel/m shadow to the moving mesh. The
  // littoral material already uses all 16 fragment texture slots.
  const shadow=new T.BufferAttribute(new Uint8Array(count+border.length).fill(255),1,true);
  geometry.setAttribute('groveLight',shadow);
  let center,shoreX,shoreZ,coast;
  // Submerging the walker does not submerge an entire 12 m patch.
  // Keep the receiver until even its outskirts are under water. Cache
  // the test on the same lattice as move(), including during a dive.
  function nearShore(x,z,floor){
    // Even on a flat submerged shelf a wader can still plant a foot.
    // Allow for the 1.3 m swim transition and a passing trough.
    if(floor> -1.65)return true;
    const cx=Math.round(4*x)/4,cz=Math.round(4*z)/4;
    if(cx===shoreX&&cz===shoreZ)return coast;
    shoreX=cx;shoreZ=cz;
    for(let i=-half;i<=half;i+=half/2)for(let j=-half;j<=half;j+=half/2)
      if(rootHeight(cx+i,cz+j)>-.32)return coast=true;
    return coast=false;
  }
  function lightAt(image,x,z){
    const u=(x+32)*24-.5,v=(z+48)*24-.5;
    const {width,height,data}=image;
    if(u<0||v<0||u>=width-1||v>=height-1)return 255;
    const i=Math.floor(u),j=Math.floor(v),k=i+j*width;
    const a=u-i,b=v-j;
    return Math.round((1-b)*((1-a)*data[k]+a*data[k+1])+b*((1-a)*data[k+width]+a*data[k+width+1]));
  }
  // At a foot or a hail strike, intersect the actual two triangles of
  // the contact lattice, not a second, smoother continuous noise field.
  // Read the moving mesh when present and regenerate the same vertices
  // outside its cache. A pose replay must work even before the first draw.
  function knot(i,j){
    if(center){
      const u=i-center.x/unit,v=j-center.z/unit;
      if(Math.max(Math.abs(u),Math.abs(v))<48)
        return data[8*lookup[key(u,v)]+1];
    }
    return Math.fround(height(i*unit,j*unit));
  }
  function vertex(i,j,sink){
    const y=knot(i,j);
    return sink?y-sink(i*unit,j*unit):y;
  }
  // Sample the displaced triangle, including its pitch and bank.
  // Interpolating a height first and subtracting a texel afterwards
  // would leave pebbles hovering above the tread along a steep lip.
  function contact(x,z,normal,sink){
    const i=Math.floor(x/unit),j=Math.floor(z/unit),u=x/unit-i,v=z/unit-j;
    const a=vertex(i,j,sink);
    if(u===0&&v===0&&!normal)return a;
    const d=vertex(i+1,j+1,sink),mid=u>v?vertex(i+1,j,sink):vertex(i,j+1,sink);
    if(!Number.isFinite(a+d+mid)){
      if(ArrayBuffer.isView(normal))normal[0]=normal[1]=normal[2]=NaN;
      return -Infinity;
    }
    if(ArrayBuffer.isView(normal)){
      const dx=u>v?a-mid:mid-d,dz=u>v?mid-d:a-mid;
      const k=1/Math.hypot(unit,dx,dz);
      normal[0]=dx*k;normal[1]=unit*k;normal[2]=dz*k;
    }
    return a+(d-a)*Math.min(u,v)+(mid-a)*Math.abs(u-v);
  }
  function select(frustum){
    if(!center)return;
    let changed=false,all=true;
    for(let i=0;i<tiles.length;i++){
      const show=!frustum||frustum.intersectsBox(boxes[i])?1:0;
      if(show!==visible[i])changed=true;
      if(!show)all=false;
      visible[i]=show;
    }
    if(!changed)return;
    let n=0;
    if(all){
      stream.array.set(indices);
      n=indices.length;
    }else for(let i=0;i<tiles.length;i++)if(visible[i]){
      stream.array.set(tiles[i].indices,n);
      n+=tiles[i].indices.length;
    }
    geometry.setDrawRange(0,n);
    if(n){
      stream.clearUpdateRanges();
      stream.addUpdateRange(0,n);
      stream.needsUpdate=true;
    }
  }
  function move(x,z,shade){
    const cx=Math.round(4*x)/4||0,cz=Math.round(4*z)/4||0;
    if(center&&cx===center.x&&cz===center.z)return center;
    const dx=center?(cx-center.x)/unit:width,dz=center?(cz-center.z)/unit:width;
    const swap=prior;prior=current;current=swap;
    const old=oldNormals;oldNormals=normals;normals=old;
    if(colour)oldColour.set(colour.array.subarray(0,3*count));
    let low=Infinity,high=-Infinity;
    for(let i=0;i<count;i++){
      const u=xs[i],v=zs[i],px=cx+u*unit,pz=cz+v*unit;
      // Reuse both elevations at every overlapping world sample, even
      // between different rings. Only new strips need terrain probes.
      const j=Math.max(Math.abs(u+dx),Math.abs(v+dz))<=rim?lookup[key(u+dx,v+dz)]:-1;
      const base=current[2*i]=j>=0?prior[2*j]:colour?
        rootHeight(px,pz,normal,colour.array,3*i):rootHeight(px,pz,normal);
      if(colour&&j>=0)for(let k=0;k<3;k++)colour.array[3*i+k]=oldColour[3*j+k];
      if(terrainNormals){
        const from=j>=0?oldNormals:normal,k=j>=0?3*j:0;
        normals[3*i]=from[k];normals[3*i+1]=from[k+1];normals[3*i+2]=from[k+2];
      }
      const detail=current[2*i+1]=j>=0?prior[2*j+1]:relief(px,pz,base,terrainNormals?grade(normals,3*i):undefined);
      const k=8*i,y=base+detail*fade[i];
      if(shade)shadow.array[i]=lightAt(shade,px,pz);
      data[k]=px;data[k+1]=y;data[k+2]=pz;data[k+3]=y;data[k+7]=99;
      low=Math.min(low,data[k+1],base);
      high=Math.max(high,data[k+1],base);
    }
    for(let i=0;i<count;i++){
      const l=adjacent[4*i],r=adjacent[4*i+1],t=adjacent[4*i+2],b=adjacent[4*i+3];
      if(terrainNormals){
        // Differentiating a metre-wide triangle at centimetre spacing
        // recovers its flat face, producing a moving angular boundary.
        // Inherit the interpolated slope; differentiate only the added
        // microrelief. Its displacement and gradient vanish at the rim.
        const nx=(current[2*l+1]*fade[l]-current[2*r+1]*fade[r])/(data[8*r]-data[8*l]);
        const nz=(current[2*t+1]*fade[t]-current[2*b+1]*fade[b])/(data[8*b+2]-data[8*t+2]);
        const s=fade[i]>0?normals[3*i+1]:0;
        // The extra sky occluded by both rims of a hollow is measured
        // from the displaced neighbours. Opposing slopes cancel on a
        // plane. Ignore one-sided stencils at a collapsed edge.
        const centerY=data[8*i+1];
        const ax=l===i||r===i?0:(data[8*l+1]+data[8*r+1]-2*centerY)/(data[8*r]-data[8*l]);
        const az=t===i||b===i?0:(data[8*t+1]+data[8*b+1]-2*centerY)/(data[8*b+2]-data[8*t+2]);
        const cavity=.26*fade[i]*Math.min(1,s*(Math.max(0,ax)+Math.max(0,az)));
        offsets.setXYZW(i,current[2*i+1]*fade[i],nx*s,nz*s,cavity);
        data[8*i+4]=normals[3*i]+nx*s;
        data[8*i+5]=normals[3*i+1];
        data[8*i+6]=normals[3*i+2]+nz*s;
        continue;
      }
      const nx=(data[8*l+1]-data[8*r+1])/(data[8*r]-data[8*l]);
      const nz=(data[8*t+1]-data[8*b+1])/(data[8*b+2]-data[8*t+2]);
      const s=1/Math.sqrt(1+nx*nx+nz*nz);
      data[8*i+4]=nx*s;data[8*i+5]=s;data[8*i+6]=nz*s;
    }
    for(let i=0;i<border.length;i++){
      const k=(i+count)*8;
      if(colour)colour.copyAt(i+count,colour,border[i]);
      shadow.array[i+count]=shadow.array[border[i]];
      data.copyWithin(k,border[i]*8,border[i]*8+8);
      data[k+1]=data[k+3]=data[k+1]-skirt;
      low=Math.min(low,data[k+1]);
    }
    geometry.boundingBox.min.set(cx-half,low,cz-half);
    geometry.boundingBox.max.set(cx+half,high,cz+half);
    geometry.boundingBox.getBoundingSphere(geometry.boundingSphere);
    for(let i=0;i<tiles.length;i++){
      const {left,right,near,far,samples}=tiles[i];
      let ymin=Infinity,ymax=-Infinity;
      for(let j=0;j<samples.length;j++){
        const k=samples[j],y=data[8*k+1],base=y-offsets.array[4*k];
        ymin=Math.min(ymin,y,base);ymax=Math.max(ymax,y,base);
      }
      boxes[i].min.set(Math.fround(cx+left),ymin-.1,Math.fround(cz+near));
      boxes[i].max.set(Math.fround(cx+right),ymax+.02,Math.fround(cz+far));
    }
    if(shade)shadow.needsUpdate=true;
    if(colour)colour.needsUpdate=true;
    offsets.needsUpdate=true;
    buffer.needsUpdate=true;
    center={x:cx,z:cz,half};
    return center;
  }
  return {geometry,height,contact,relief,move,select,nearShore};
}
