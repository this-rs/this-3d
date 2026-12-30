import {BufferGeometry,Color,DataTexture,DoubleSide,Float32BufferAttribute,Group,InstancedMesh,
  LinearFilter,LinearMipmapLinearFilter,Matrix4,MeshStandardMaterial} from 'three';
import {bakeForest,standIndex} from './forest.js';
import {growingSun} from './plant-light.js';
import {slopesAround} from './treeline.js';
import {each,formOf} from './timber.js';
import {width,height} from './game-growth.js';

// The three projections of each grown tree have a common scale and
// origin. Cross them in the frame of the actual trunk, including its
// lean. The overhead view retains the crown when looking down a ridge.
function pictures(text){
  const bytes=atob(text),views=[];
  let at=0;
  while(at<bytes.length){
    const half=bytes.charCodeAt(at++)/256,planes=[];
    for(const n of [height,height,width]){
      const pixels=new Uint8Array(width*n);
      for(let i=0;i<pixels.length;){
        const code=bytes.charCodeAt(at++),end=i+1+(code>>4);
        pixels.fill(code&15,i,end);
        i=end;
      }
      planes.push(pixels);
    }
    views.push({half,planes});
  }
  return views;
}

function treeMesh({half,planes},family,count){
  const pad=4,w=3*(width+2*pad),h=height+2*pad;
  const rgba=new Uint8Array(4*w*h),position=[],uv=[],colours=[],indices=[];
  const leaf=[[.048,.096,.033],[.078,.115,.033],[.070,.101,.042]][family];
  const bark=family===1?[.105,.107,.081]:[.121,.083,.051];
  let top=0,mass=0;
  for(let side=0;side<3;side++){
    const left=side*(width+2*pad)+pad,pixels=planes[side],n=pixels.length/width;
    for(let i=0;i<pixels.length;i++){
      const shade=pixels[i],y=Math.floor(i/width),x=i%width;
      const k=4*((y+pad)*w+left+x);
      const tint=shade===1?bark:leaf,gain=shade>1 ? .39+.121*(shade-2):1;
      for(let j=0;j<3;j++)rgba[k+j]=Math.round(255*gain*tint[j]);
      rgba[k+3]=shade?255:0;
      if(side<2&&shade>1){top+=1.06*(y+.5)/n-.04;mass++;}
    }
    const a=position.length/3;
    for(const y of [0,1])for(const x of [0,1]){
      const u=(2*x-1)*half,v=1.06*y-.04;
      if(side===0)position.push(u,v,0);
      if(side===1)position.push(0,v,-u);
      if(side===2)position.push(u,top/Math.max(1,mass),half*(2*y-1));
      uv.push((left+width*(side===1?1-x:x))/w,(pad+n*y)/h);
      const light=side===2?1:.64+.43*y;
      colours.push(light,light,light);
    }
    if(side===2)indices.push(a,a+2,a+1,a+1,a+2,a+3);
    else indices.push(a,a+1,a+2,a+1,a+3,a+2);
  }
  const map=new DataTexture(rgba,w,h);
  map.magFilter=LinearFilter;map.minFilter=LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(position,3));
  g.setAttribute('uv',new Float32BufferAttribute(uv,2));
  g.setAttribute('color',new Float32BufferAttribute(colours,3));
  g.setIndex(indices);g.computeVertexNormals();
  const material=new MeshStandardMaterial({map,vertexColors:true,side:DoubleSide,
    roughness:1,alphaTest:.27,fog:false});
  // A projection seen edge-on has no coverage. Shade the crown around
  // its stem, not the three projection planes facing different lights.
  material.onBeforeCompile=shader=>{
    const varying='varying vec3 crown;\n';
    shader.vertexShader=varying+shader.vertexShader.replace('#include <project_vertex>',`
      #include <project_vertex>
      vec3 branch=vec3(position.x,.44*(position.y-.28),position.z);
      crown=normalize(mat3(modelViewMatrix)*mat3(instanceMatrix)*branch);`);
    shader.fragmentShader=varying+shader.fragmentShader
      .replace('#include <alphatest_fragment>',`
        float coverage=abs(dot(normalize(vNormal),normalize(vViewPosition)));
        diffuseColor.a*=smoothstep(.31,.67,coverage);
        #include <alphatest_fragment>`)
      .replace('#include <normal_fragment_begin>',`
        #include <normal_fragment_begin>
        normal=normalize(crown+.67*normalize(vViewPosition));`);
  };
  const trees=new InstancedMesh(g,material,count);
  trees.raycast=()=>{};
  return trees;
}

// Keep one site's resolved forest for repeated starts. Neither the
// authored level's size nor the camera enters the ecological simulation.
const reach=760;
let previous,projections;
function roots(site){
  const key=[site.lat,site.lon,site.generation].join(',');
  if(previous?.key===key)return previous;
  const {packed}=bakeForest(site.height,growingSun,site);
  const slopes=slopesAround(growingSun,site,site.height,packed,reach);
  const data=new Float32Array(packed.length+slopes.length);
  data.set(packed);data.set(slopes,packed.length);
  return previous={key,...standIndex(data)};
}

// Reproject feet onto the exact triangles shown by this level. Use the
// native stand index, since stitched rings are not sorted by distance.
function project(site,geometry,edge,views){
  const chosen=new Set(),out=[];
  let index;
  const p=geometry.attributes.position.array,h=geometry.attributes.altitude.array;
  const indices=geometry.index.array;
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    const x=p[3*a],z=p[3*a+2];
    if(Math.max(h[a],h[b],h[c])<1.4)continue;
    const bx=p[3*b]-x,bz=p[3*b+2]-z,cx=p[3*c]-x,cz=p[3*c+2]-z;
    const r=Math.max(Math.abs(bx),Math.abs(bz),Math.abs(cx),Math.abs(cz));
    const area=bx*cz-bz*cx;
    if(!area||Math.max(Math.abs(x),Math.abs(z))>reach+r)continue;
    // Underwater regions need no forest bake.
    index??=roots(site);
    index.find(x,z,r,(data,k)=>{
      if(chosen.has(k))return;
      const X=data[k],Z=data[k+2],dx=X-x,dz=Z-z;
      const s=(dx*cz-dz*cx)/area,t=(dz*bx-dx*bz)/area,u=1-s-t;
      if(s<0||t<0||u<0||h[a]*u+h[b]*s+h[c]*t<1.4)return;
      const form=formOf(data,k),size=data[k+3],wide=Math.sqrt(data[k+8])*size;
      const radius=views[form].half*wide;
      if(Math.max(Math.abs(X),Math.abs(Z))<edge+radius+2)return;
      const y=p[3*a+1]*u+p[3*b+1]*s+p[3*c+1]*t;
      chosen.add(k);
      out.push({data,k,form,size,wide,y});
    });
  }
  return out;
}

export function gameForest(site,geometry,extent){
  const group=new Group(),edge=Math.max(16,extent);
  group.name='Nadir · forêt';
  const result={group,dispose(){
    group.removeFromParent();
    for(const trees of group.children){
      trees.dispose();trees.geometry.dispose();trees.material.map.dispose();trees.material.dispose();
    }
    group.clear();
  }};
  if(typeof __NADIR_GROWTH__==='undefined'||!__NADIR_GROWTH__||edge>=reach)return result;
  const views=projections??=pictures(__NADIR_GROWTH__),byForm=views.map(()=>[]);
  const records=project(site,geometry,edge,views);
  // Thin only over budget, retaining the native distribution on all slopes.
  const count=Math.min(13333,records.length);
  for(let i=0;i<count;i++){
    const tree=records[Math.floor(i*records.length/count)];
    byForm[tree.form].push(tree);
  }
  const matrix=new Matrix4(),colour=new Color();
  for(const [form,stand] of byForm.entries()){
    if(!stand.length)continue;
    const family=Math.floor(form/each),trees=treeMesh(views[form],family,stand.length);
    for(const [i,{data:d,k,size,wide,y}] of stand.entries()){
      // Same basis, width, tilt and tint as the detailed timber shader.
      const c=d[k+4]*wide,s=d[k+5]*wide,tint=d[k+11]-2*family;
      matrix.set(c,d[k+9]*size,-s,d[k], 0,size,0,y, s,d[k+10]*size,c,d[k+2], 0,0,0,1);
      trees.setMatrixAt(i,matrix);
      colour.setRGB(1+.36*tint,1,1-.28*tint).multiplyScalar(d[k+6]);
      trees.setColorAt(i,colour);
    }
    group.add(trees);
  }
  return result;
}
