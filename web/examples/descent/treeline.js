import {plantWindGLSL,growingSun,crownShadow} from './plant-light.js';
import {daylightGLSL} from '../../src/daylight.js';
import {treeAirGLSL,treeAirUniforms} from './landscape-light.js';
import * as THREE from 'three';
import {stride} from '../../presentation/planet-rings.js';
import {crownAtlas,treelineBudget,rootGradient} from './forest.js';
import {instanceWrites} from './meadow.js';
import {createPlacement,climate,grade,randomStream} from './placement.js';
import {niche,trunkRadius} from './ecology.js';
import {radius} from './site.js';

const bin=x=>Math.floor(x/32);

// Keep the last three draws of each stem independent of its family. A
// change in moisture must not advance the planting stream on a mesh.
function habit(rand,wet,leaf,pine){
  const width=.39+.19*rand(),tint=.42*wet+.58*rand(),pick=rand();
  const species=pick<leaf?1:pick<leaf+pine?2:0;
  return {species,tint,width:width*(species===1?1.2:species===2?1.09:1)};
}

// Build both indices in the worker. Large tiles cull mirrored crowns,
// small cells address just the trunks near the eye and the controller.
// The packed records keep their original back-to-front order.
function indexStand(all){
  const tiles=new Map(),cells=new Uint16Array(all.length/8);
  const low=new THREE.Vector3(),high=new THREE.Vector3();
  let i0=Infinity,j0=Infinity,i1=-Infinity,j1=-Infinity;
  for(let k=0;k<all.length;k+=8){
    const x=all[k],y=all[k+1],z=all[k+2],h=all[k+3];
    const key=Math.floor(x/192)+64*Math.floor(z/192);
    let tile=tiles.get(key);
    if(!tile)tiles.set(key,tile={id:tiles.size,bounds:new THREE.Box3()});
    const top=y+1.37*h;
    tile.bounds.expandByPoint(low.set(x-h,-top,z-h));
    tile.bounds.expandByPoint(high.set(x+h,top,z+h));
    cells[k/8]=tile.id;
    i0=Math.min(i0,bin(x));i1=Math.max(i1,bin(x));
    j0=Math.min(j0,bin(z));j1=Math.max(j1,bin(z));
  }
  const boxes=new Float64Array(6*tiles.size);
  for(const {id,bounds} of tiles.values()){
    bounds.min.toArray(boxes,6*id);
    bounds.max.toArray(boxes,6*id+3);
  }
  // Prefix sums instead of cloned maps and thousands of tiny arrays.
  if(!all.length)i0=j0=0;
  const width=all.length?i1-i0+1:0,height=all.length?j1-j0+1:0;
  const offsets=new Uint32Array(width*height+1),indices=new Uint32Array(all.length/8);
  const key=k=>bin(all[k])-i0+width*(bin(all[k+2])-j0);
  let peak=1;
  for(let k=0;k<all.length;k+=8)peak=Math.max(peak,++offsets[key(k)+1]);
  for(let k=1;k<offsets.length;k++)offsets[k]+=offsets[k-1];
  const cursor=offsets.slice();
  for(let k=0;k<all.length;k+=8)indices[cursor[key(k)]++]=k;
  // Invert the distant tile membership here, off the render thread.
  // Entries address the original back-to-front order, including crowns
  // from overlapping tiles at similar depths.
  const starts=new Uint32Array(tiles.size+1),crowns=new Uint32Array(cells.length);
  for(let i=0;i<cells.length;i++)starts[cells[i]+1]++;
  for(let i=1;i<=tiles.size;i++)starts[i]+=starts[i-1];
  const next=starts.slice();
  for(let i=0;i<cells.length;i++)crowns[next[cells[i]]++]=i;
  return {boxes,starts,crowns,grid:{offsets,indices,width,height,i0,j0,peak}};
}

function localStand(all,forest,{offsets,indices,width,height,i0,j0,peak}){
  const mapSite=forest.origin&&createPlacement(forest.origin);
  const records=new Map(),smooth=THREE.MathUtils.smoothstep;
  // A diameter of N cells can touch N+1 cells on either axis. Limit
  // the transfer distance to the guaranteed capacity of both batches.
  const side=Math.floor(Math.sqrt(treelineBudget/peak));
  const end=Math.min(56,16*Math.max(0,side-1)),start=end*.64;
  function visit(x,z,r,callback){
    const maxI=Math.min(width-1,bin(x+r)-i0),maxJ=Math.min(height-1,bin(z+r)-j0);
    for(let i=Math.max(0,bin(x-r)-i0);i<=maxI;i++){
      for(let j=Math.max(0,bin(z-r)-j0);j<=maxJ;j++){
        const cell=i+j*width;
        for(let n=offsets[cell];n<offsets[cell+1];n++)callback(indices[n]);
      }
    }
  }
  function stem(k){
    const x=all[k],y=all[k+1],z=all[k+2],h=all[k+3],tint=all[k+6];
    const species=all[k+7];
    const angle=tint*19.7+species*1.17+(mapSite?mapSite.rotation(x,z):0);
    const light=.64+.34*Math.sqrt(all[k+4]);
    const data=new Float32Array([x,y,z,h,Math.cos(angle),Math.sin(angle),light,1,
      all[k+5]/.56,0,0,tint-.5+2*species,.24,.63,.94,0]);
    if(forest.height?.length>=3&&forest.height!==forest.origin?.height){
      const normal=new Float32Array(3);
      forest.height(x,z,normal);
      data.bed=rootGradient(normal);
    }
    records.set(k,data);
    return data;
  }
  if(end)forest.attachTreeline(({x,y,z},show)=>{
    visit(x,z,end,k=>{
      const d2=(x-all[k])**2+(y-all[k+1])**2+(z-all[k+2])**2;
      if(d2<end*end)show(records.get(k)??stem(k),0,1-smooth(d2,start*start,end*end));
    });
  });
  const trunks=[];
  let lastX,lastZ;
  function nearby(x,z){
    // Cache one four-metre walking cell plus room for the camera boom.
    const u=4*Math.floor(x/4)+2,v=4*Math.floor(z/4)+2;
    if(u===lastX&&v===lastZ)return trunks;
    lastX=u;lastZ=v;
    trunks.length=0;
    visit(u,v,7,k=>{
      if(Math.abs(u-all[k])<=7&&Math.abs(v-all[k+2])<=7&&all[k+3]>.7)
        trunks.push({x:all[k],z:all[k+2],radius:trunkRadius(all[k+3])});
    });
    return trunks;
  }
  return {nearby,range:new THREE.Vector2(start*start,end*end)};
}

// A stand on a supplied, non-geographic mesh is distributed directly
// over its triangles. The full planet uses fixed roots instead.
function meshStand({vertices:v,annuli},sun){
  const alpine=randomStream(341639),islet=randomStream(49672);
  const smooth=THREE.MathUtils.smoothstep;
  const trees=[];
  for(let i=0;i<annuli.length;i+=3) {
    const a=annuli[i]*stride,b=annuli[i+1]*stride,c=annuli[i+2]*stride;
    const r=Math.max(Math.abs(v[a]),Math.abs(v[a+2]));
    // The small islands lie inside the far forest's inner radius. Use
    // an independent stream so their roots do not reseed the mountains.
    const near=r<390;
    if((near && (r<184 || v[a+2]>-45)) || r>4600 || Math.min(v[a+1],v[b+1],v[c+1])>540 ||
      Math.max(v[a+1],v[b+1],v[c+1])<4)continue;
    const rand=near?islet:alpine;
    const bx=v[b]-v[a],by=v[b+1]-v[a+1],bz=v[b+2]-v[a+2];
    const cx=v[c]-v[a],cy=v[c+1]-v[a+1],cz=v[c+2]-v[a+2];
    const nx=by*cz-bz*cy,ny=bz*cx-bx*cz,nz=bx*cy-by*cx;
    const inv=1/Math.hypot(nx,ny,nz);
    const slope=smooth(ny*inv,.63,.94);
    if(!(slope>0))continue;
    const density=slope/(near?24:41+102*smooth(r,1400,4200));
    const count=Math.floor(.5*ny*density+rand());
    const noon=Math.max(0,(nx*growingSun.x+ny*growingSun.y+nz*growingSun.z)*inv);
    const shade=Math.max(0,(nx*sun.x+ny*sun.y+nz*sun.z)*inv);
    for(let j=0;j<count;j++) {
      let u=rand(),w=rand();
      if(u+w>1){u=1-u;w=1-w;}
      const x=v[a]+u*bx+w*cx,y=v[a+1]+u*by+w*cy,z=v[a+2]+u*bz+w*cz;
      if(y<3||y>540)continue;
      const d=Math.hypot(x,z);
      // Moist gullies sustain closed stands. At their edge replace tall
      // isolated giants with smaller saplings of the same local species.
      const bend=1.5*Math.sin(.019*x+.008*z)+.92*Math.cos(.031*z-.013*x);
      const stand=.5+.24*Math.sin(.012*x+.023*z+bend)+.17*Math.sin(.057*x-.039*z-bend)
        +.11*Math.sin(.11*x+.08*z)+.11*(.5-noon);
      const zone=near?smooth(d,194,249)*(1-smooth(d,355,449)):smooth(d,400,560);
      const cover=smooth(stand,near?.21:.31,.74)*zone*(1-smooth(d,2900,4400))*
        (1-smooth(y,128+120*stand,330+210*stand));
      if(rand()>cover)continue;
      const h=(7+10*rand())*(.44+.66*cover)*smooth(y,2,11);
      const wet=Math.max(0,Math.min(1,stand));
      const leaf=.61*wet*(1-smooth(y,160,480)),pine=.45*(1-wet);
      trees.push({x,y,z,h,d,shade,...habit(rand,wet,leaf,pine)});
    }
  }
  return trees;
}

function planetStand(sun,origin,height){
  const trees=[],mapSite=createPlacement(origin),smooth=THREE.MathUtils.smoothstep;
  const [, , ,nx,ny,nz]=origin.basis;
  // The maximum change in polar cosine over the search disc is at
  // most its angular radius. Entirely frozen sites need no root bake.
  if((.32*nx+.33*ny-nz)/Math.hypot(.32,.33,1)>.89+4320/radius)return trees;
  function place(p,rand){
    const {x,z}=p;
    const local=climate(p),altitude=local.y;
    if(altitude<3||rand()>=local.trees)return;
    const terrain=grade(p,altitude,3),{slope,down}=terrain;
    const inv=1/Math.sqrt(1+slope*slope);
    // Keep the original seed dispersal sites independent of whether a
    // mature tree survives there. Apply the local cover once per root,
    // not once to the whole clump and again to its individual stems.
    const draw=rand(),seedSite=draw<smooth(inv,.63,.94);
    const {cover,leaf,pine,damp,rooting,stature,aridity,tropical,spread}=niche(p,local,terrain);
    if(draw*local.trees>=cover)return seedSite;
    const direction=p.turn+p.sign*down;
    const shade=Math.max(0,inv*(sun.y+slope*(sun.x*Math.cos(direction)+sun.z*Math.sin(direction))));
    const h=(7+10*rand())*(.44+.66*rooting)*stature*smooth(altitude,2,11);
    const d=Math.hypot(x,z),y=height(x,z);
    if(d<=4300&&y>0&&y<777){
      const tint=THREE.MathUtils.clamp(damp+.6*aridity-.7*tropical,0,1);
      const crown=habit(rand,tint,leaf,pine);
      crown.width*=spread;
      trees.push({x,y,z,h,d,shade,...crown});
    }
    return seedSite;
  }
  // Persistent sparse canopy. Its density cannot depend on the flight
  // centre: a camera crossing a tile must find exactly the same trees.
  mapSite.woods(20,4320,341639,(p,rand,seed)=>{
    if(p.sign>0&&Math.abs(p.u)<448&&p.v>-421&&p.v<361)return;
    if(!place(p,rand)||p.sign<0)return;
    // Dense woods on the slopes around the inlet. Each dispersal
    // site has its own independent seed shadow, even at the edge
    // of the current draw window or behind a collapsed ridge.
    const density=1-smooth(Math.hypot(p.u,p.v),3450,4620);
    if(!density)return;
    const scatter=randomStream(seed^139711);
    const count=Math.floor(density*(12+13*scatter()));
    for(let i=0;i<count;i++){
      const angle=2*Math.PI*scatter(),r=2+15*Math.sqrt(scatter());
      const q=mapSite.project(p.u+r*Math.cos(angle),p.v+r*Math.sin(angle));
      place(q,randomStream(seed^Math.imul(i+1,95237)));
    }
  });
  // Small islands need higher density. Address the extra roots in the
  // original lake chart, including when approached from the far shore.
  if(ny>0&&Math.hypot(nx,nz)*radius<5000){
    for(let j=-85;j< -9;j++)for(let i=-90;i<90;i++){
      const seed=49672^Math.imul(i,73856093)^Math.imul(j,19349663);
      // Interleave a second independent, offset root on the small
      // islands. Preserve the old stream and separate the trunks.
      let firstX,firstZ;
      for(let k=0;k<2;k++){
        const rand=randomStream(seed^(k*776341));
        const u=5*(i+.1+.8*rand()),v=5*(j+.1+.8*rand());
        if(k&&(u-firstX)**2+(v-firstZ)**2<1)continue;
        firstX=u;firstZ=v;
        if(Math.abs(u)>=448||v<=-421||Math.hypot(u,v)<184)continue;
        const p=mapSite.project(u,v);
        if(Math.hypot(p.x,p.z)<=4300)place(p,rand);
      }
    }
  }
  return trees;
}

export function bakeTreeline(data,sun,origin,height){
  const trees=origin?planetStand(sun,origin,height):meshStand(data,sun);
  const {inverse,strength}=crownShadow(sun);
  trees.sort((a,b)=>b.d-a.d);
  const all=new Float32Array(trees.length*8);
  trees.forEach(({x,y,z,h,shade,width,tint,species},i)=>{
    all.set([x,y,z,h,shade*strength,width,tint,species],8*i);
  });
  // Stamp a short contact shadow and the longer projected crown into
  // a separate coarse map. The trail keeps its original fine shadows.
  const side=1024,shade=new Uint8Array(side*side).fill(255);
  for(const {x,z,h,width,species} of trees)for(let k=0;k<(strength?6:1);k++){
    const t=k*.17,l=t*h*inverse;
    const px=side/2+(x-l*sun.x)/8,pz=side/2+(z-l*sun.z)/8;
    // Broadleaf crowns spread above a bare bole. Open pines hold the
    // branches higher still. Retain the short contact at the root.
    const spread=species===0?1.-t*.52:1.-Math.min(.88,2.1*(t-(species===1?.62:.77))**2);
    const rr=(.59+h*width*spread/8)**2;
    for(let j=Math.floor(pz)-2;j<=pz+2;j++)for(let i=Math.floor(px)-2;i<=px+2;i++){
      if(i<1||j<1||i>=side-1||j>=side-1)continue;
      const f=((i+.5-px)**2+(j+.5-pz)**2)/rr;
      if(f<1)shade[i+side*j]=Math.min(shade[i+side*j],255-(81-72*f-14*t)*(k?strength:1));
    }
  }
  return {all,shade,...indexStand(all)};
}

export function createTreeline(data,atlas,sun,light,forest,baked){
  const {all,shade,boxes,starts,crowns,grid}=baked??bakeTreeline(data,sun,forest?.origin,forest?.height);
  const side=1024,visible=new Uint8Array(boxes.length/6),bounds=new THREE.Box3();
  const smooth=THREE.MathUtils.smoothstep;
  const shadow=new THREE.DataTexture(shade,side,side,THREE.RedFormat);
  shadow.generateMipmaps=true;
  shadow.magFilter=THREE.LinearFilter;
  shadow.minFilter=THREE.LinearMipmapLinearFilter;
  shadow.needsUpdate=true;
  const g=new THREE.InstancedBufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([-.88,0,0,.88,0,0,0,1.31,0],3));
  const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(all.length),8);
  const bits=new Uint32Array(Math.ceil(crowns.length/32));
  const slots=new Uint32Array(crowns.length),writes=instanceWrites(buffer);
  buffer.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('root',new THREE.InterleavedBufferAttribute(buffer,4,0));
  g.setAttribute('form',new THREE.InterleavedBufferAttribute(buffer,4,4));
  g.instanceCount=0;
  const fade={value:1},local=forest?localStand(all,forest,grid):null;
  // Both the mirrored and direct view use the same array as the two
  // crossed planes of the promoted stand. A standalone mesh owns its copy.
  const shared=forest?.silhouettes??(atlas?.isDataArrayTexture?atlas:null);
  const silhouettes=shared??crownAtlas();
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{plantWind:{value:new THREE.Vector4()},atlas:{value:silhouettes},...treeAirUniforms(sun,light),fade,
      transfer:{value:local?.range??new THREE.Vector2()}},
    vertexShader:treeAirGLSL+plantWindGLSL+`
      attribute vec4 root,form;
      uniform vec2 transfer;
      varying float opacity;
      varying vec3 coord,colour,scatter;
      void main(){
        vec3 delta=root.xyz-cameraPosition;
        // The reflection pass intentionally omits the detailed forest.
        opacity=cameraPosition.y<0.||transfer.y==0.?1.:smoothstep(transfer.x,transfer.y,dot(delta,delta));
        if(opacity==0.){gl_Position=vec4(0.,0.,2.,1.);return;}
        float leaf=1.-abs(form.w-1.),pine=step(1.5,form.w);
        // Extend just the upper corner of the single triangle to fit
        // round crowns. UV coordinates still end at the same treetop.
        float y=position.y*(1.+.32*leaf+.21*pine);
        vec2 right=vec2(-delta.z,delta.x)/max(.001,length(delta.xz));
        vec3 p=root.xyz;
        p.xz+=root.w*right*position.x*form.y;
        p.y+=root.w*(y*1.16-.16);
        p.xz+=stemBend(root,p);
        vec3 visibility=dayVisibility(root.xz);
        // Diffuse reflectance in linear RGB, in the same range as
        // standColour on the terrain. Use the same direct, sky and
        // terrain bounce channels in the mirror and direct view.
        vec3 rho=vec3(.011,.019,.012)+leaf*vec3(.014,.019,.001)+pine*vec3(.008,.009,.001);
        rho*=mix(.67,1.31,form.z);
        vec3 ambient=dayAmbient(vec3(0.,.32,0.),visibility);
        // Interpolate radiance, not squared brightness. The apex of
        // the triangle extends above the treetop to fit broad crowns.
        float side=position.x*dot(right,sun.xz);
        float back=max(0.,dot(normalize(delta),sun));
        // At grazing incidence the lit face turns away from the eye.
        // Leave the transmitted light at the tips as a separate term.
        float direct=visibility.r*form.x*(.47+.71*y+.48*side)*(1.-.84*back*back);
        float through=visibility.r*back*back*y*(.025+.055*leaf);
        vec3 crown=rho*(ambient*(.49+.69*y)+dayBeam*(direct+vec3(1.,.86,.24)*through));
        vec3 sight=p-cameraPosition,transmittance;
        float d=max(.001,length(sight));
        landscapeTransport(sight/d,d,transmittance,scatter);
        colour=crown*transmittance;
        // Match the rounded promoted tag before selecting the habit.
        // A fixed flank per stem avoids popping when the camera turns.
        float tag=form.z-.5+2.*form.w;
        float tint=tag-2.*form.w;
        float habit=floor(fract(root.w*17.23+tint*7.61)*6.);
        float flank=step(.5,fract(form.z*31.7));
        coord=vec3(position.x+.5,y,form.w*12.+2.*habit+flank);
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader:daylightGLSL+`
      uniform highp sampler2DArray atlas;
      uniform float fade;
      varying float opacity;
      varying vec3 coord,colour,scatter;
      void main(){
        float cover=texture(atlas,coord,-.74).r;
        float edge=max(abs(coord.x-.5),abs(coord.y-.5));
        float a=(1.-smoothstep(.38,.5,edge))*smoothstep(.039,.44,cover);
        vec3 c=colour*(.72+.62*cover)+scatter;
        gl_FragColor=vec4(cameraPosition.y<0.?c:dayDisplay(c),fade*a*opacity);
      }`,
  });
  const mesh=new THREE.Mesh(g,material);
  mesh.frustumCulled=false;
  const frustum=new THREE.Frustum(),clip=new THREE.Matrix4();
  return {mesh,shadow,nearby:local?.nearby,update(clearance,camera,cull=true){
    fade.value=1-smooth(clearance,110,310);
    mesh.visible=fade.value>0;
    if(!mesh.visible)return;
    if(cull){
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    let changed=false;
    for(let i=0;i<visible.length;i++){
      bounds.min.fromArray(boxes,6*i);
      bounds.max.fromArray(boxes,6*i+3);
      const next=!cull||frustum.intersectsBox(bounds)?1:0;
      if(visible[i]===next)continue;
      // Each crown belongs to exactly one tile. Change just its bit
      // when the tile crosses a plane, leaving other tiles untouched.
      for(let j=starts[i];j<starts[i+1];j++){
        const index=crowns[j];
        bits[index>>>5]^=1<<(index&31);
      }
      changed=true;
      visible[i]=next;
    }
    if(!changed)return;
    let count=0;
    const target=buffer.array;
    for(let j=0;j<bits.length;j++){
      let first=-1,last;
      // Consume the lowest set bit first to retain the draw order.
      for(let m=bits[j];m;m&=m-1){
        const i=32*j+31-Math.clz32(m&-m);
        // Keep the resident tail when a visible tile drops out of view.
        if(slots[count]!==i+1){
          slots[count]=i+1;
          const p=count*8,k=i*8;
          target[p]=all[k];target[p+1]=all[k+1];
          target[p+2]=all[k+2];target[p+3]=all[k+3];
          target[p+4]=all[k+4];target[p+5]=all[k+5];
          target[p+6]=all[k+6];target[p+7]=all[k+7];
          if(first<0)first=p;
          last=p+8;
        }
        count++;
      }
      // At eight floats per crown one word spans at most 256 floats,
      // which instanceWrites would merge into one range anyway.
      if(first>=0)writes.mark(first,last);
    }
    g.instanceCount=count;
    writes.publish();
  },dispose(){
    forest?.attachTreeline(null);
    if(!shared)silhouettes.dispose();
    shadow.dispose();g.dispose();material.dispose();
  }};
}
