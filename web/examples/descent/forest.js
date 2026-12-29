import {districtSite,districtDistance} from './district-site.js';
import {plantWindGLSL,growingSun,plantLight,crownShadow} from './plant-light.js';
import {treeAirGLSL,treeAirUniforms} from './landscape-light.js';
import {daylightGLSL} from '../../src/daylight.js';
import {shootBatches} from './shoots.js';
import {shootModels} from './foliage.js';
import {twigAtlas,twigModels} from './twigs.js';
import {createTimber,formGLSL,formOf,treeForm} from './timber.js';
import {createGroundPlan,trunkFoot} from './ground-plan.js';
import {tonesGLSL} from './leaf-look.js';
import {impostorGLSL,impostorReadGLSL,halves} from './impostor.js';
import * as THREE from 'three';
import {createFoliageLight} from '../../src/foliage-light.js';
import {noise,radius,elevation} from './site.js';
import {channel,crossing,halfWidth,occupied,paved} from './basin.js';
import {climate,createPlacement,grade,woodStems} from './placement.js';
import {instanceWrites} from './meadow.js';
import {createAerialForest} from './aerial-forest.js';
import {growingSeason,niche,stemTraits,regionalClimate,grassEstablishment,treeEstablishment} from './ecology.js';

function sequence(seed) {
  return ()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
}

// Keep the authored clearing at the trailhead. Elsewhere the planting
// streams use the actual point on the sphere (including at ±180 degrees),
// while moisture and frost change gradually across neighbouring sites.
export function siteHabitat(seed,origin) {
  if(origin?.home||(!origin&&!seed))return null;
  const smooth=THREE.MathUtils.smoothstep;
  const [ex,ey,ez,x,y,z,sx,sy,sz]=origin?.basis??[1,0,0,0,1,0,0,0,1];
  if(origin){
    const dm=k=>Math.round(k*radius*10);
    seed=Math.imul(dm(x),73856093)^Math.imul(dm(y),19349663)^Math.imul(dm(z),83492791);
    seed=Math.imul(seed^(seed>>>16),2246822507)||1;
  }
  // Match the polar cap in biomeGLSL, then let sheltered montane
  // stands survive a little higher than the exposed tree line.
  const polar=(.32*x+.33*y-z)/Math.hypot(.32,.33,1);
  const thaw=1-smooth(polar,.63,.89);
  const u=origin?radius*(x+.41*y):seed*.01,v=origin?radius*(z-.37*y):seed*.013;
  const w=origin?radius*(y-.41*x+.37*z):seed*.027;
  const rain=noise(u/7800,v/7800);
  function moisture(east,south) {
    const a=u+east*(ex+.41*ey)+south*(sx+.41*sy);
    const b=v+east*(ez-.37*ey)+south*(sz-.37*sy);
    const c=w+east*(ey-.41*ex+.37*ez)+south*(sy-.41*sx+.37*sz);
    return THREE.MathUtils.clamp(.5+.13*rain+.29*noise(a/125,b/125)
      +.23*noise((b-.39*a+.6*c)/31,(a+.39*b-.85*c)/31),0,1);
  }
  function trees(h,wet) {
    return treeEstablishment(h,wet,thaw,regionalClimate(x,y,z,h,wet));
  }
  function climate(h,wet){
    return regionalClimate(x,y,z,h,wet);
  }
  function grass(h,c=climate(h,.5)) {
    return grassEstablishment(h,thaw,c);
  }
  const streets=y>0&&Math.hypot(radius*x+555,radius*z-355)<1500
    ? (east,south)=>paved(radius*x+ex*east+sx*south,radius*z+ez*east+sz*south) : null;
  return {seed,thaw,moisture,trees,grass,climate,streets,warmth:growingSeason(z,0)};
}

function map(pixels,size,format=THREE.RedFormat) {
  const t=new THREE.DataTexture(pixels,size,size,format);
  t.generateMipmaps=true;
  t.minFilter=THREE.LinearMipmapLinearFilter;
  t.magFilter=THREE.LinearFilter;
  t.needsUpdate=true;
  return t;
}

// The fourth channel is independent of the three leaf masks. Bake
// relief once, including the dark joint and the raised lip on its lit
// side. Wrap both the distortion and the cells across the bark seam.
function bark(pixels,size){
  const rand=sequence(53141),grain=new Float32Array(256*256);
  for(let i=0;i<grain.length;i++)grain[i]=rand()-.5;
  function field(s,t,period,rows=period){
    const x=s*period,y=t*rows;
    const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
    const a=256*j,b=256*((j+1)%rows),l=i,r=(i+1)%period;
    return (grain[a+l]*(1-u)+grain[a+r]*u)*(1-v)+(grain[b+l]*(1-u)+grain[b+r]*u)*v;
  }
  // Distort a grid of elongated scales, then use the gap between
  // the two nearest centres to cut a short crack along their joint.
  const cols=42,rows=23,relief=new Float32Array(size*size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=x/size,v=y/size;
    const curl=field(u,v,8),flake=field(u,v,32),chip=field(u,v,128);
    const grainLine=field(u,v,128,64);
    const a=cols*u+1.34*curl+.51*flake+.23*chip;
    const b=rows*v+1.01*field(u,v,16)+.40*field(u,v,64)+.19*chip;
    const col=Math.floor(a),row=Math.floor(b);
    let first=4,next=4,tone=0;
    for(let i=col-1;i<=col+1;i++)for(let j=row-1;j<=row+1;j++){
      const k=(i+cols)%cols+cols*((j+rows)%rows);
      const dx=a-i-.5-.81*grain[k],dy=b-j-.5-.87*grain[k+1000];
      const d=dx*dx+dy*dy;
      if(d<first){next=first;first=d;tone=grain[k+2000];}
      else if(d<next)next=d;
    }
    const plate=THREE.MathUtils.smoothstep(next-first,.008,.18+.12*flake);
    relief[x+size*y]=.29+plate*(.25+.28*tone)+.24*curl+.14*flake+.17*chip
      +.31*grainLine+.26*(rand()-.5);
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const k=x+size*y;
    const lip=relief[(x+size-1)%size+size*y]-relief[(x+1)%size+size*((y+1)%size)];
    pixels[4*k+3]=255*THREE.MathUtils.clamp(relief[k]+.49*lip,.025,.97);
  }
}

// The relief of bark, in the fourth channel.
export function barkRelief() {
  const size=512,pixels=new Uint8Array(size*size*4);
  bark(pixels,size);
  const atlas=map(pixels,size,THREE.RGBAFormat);
  atlas.wrapS=atlas.wrapT=THREE.RepeatWrapping;
  atlas.anisotropy=2;
  return atlas;
}

// What the shade on the ground needs to know of the eighteen trees: how
// far up the crown starts, where it is widest and its half width there,
// all compared to the height. The test reads them again off the trees.
export const crowns=[
  [0.04,0.04,0.22],
  [0.29,0.48,0.16],
  [0.25,0.44,0.16],
  [0.29,0.4,0.14],
  [0.17,0.65,0.16],
  [0.5,0.6,0.11],
  [0.17,0.23,0.56],
  [0.29,0.48,0.34],
  [0.25,0.27,0.5],
  [0.46,0.56,0.46],
  [0.25,0.25,0.61],
  [0.58,0.65,0.36],
  [0.17,0.31,0.22],
  [0.29,0.31,0.23],
  [0.29,0.29,0.2],
  [0.38,0.4,0.14],
  [0.21,0.23,0.24],
  [0.63,0.65,0.14],
];
// And who wants to know where their feet are: how thick each of them is at
// its foot, and how tall. Read off the trees again by the same test.
export const feet=[
  [0.1022,5.574],
  [0.1439,10.618],
  [0.1745,12.315],
  [0.2306,18.812],
  [0.2672,19.908],
  [0.2027,19.928],
  [0.0689,5.45],
  [0.0863,10.08],
  [0.116,11.397],
  [0.2704,16.209],
  [0.3557,16.882],
  [0.202,16.992],
  [0.0771,5.388],
  [0.1128,9.619],
  [0.1353,10.848],
  [0.1846,16.606],
  [0.2281,17.424],
  [0.1609,17.165],
];
export function footOf(data,i=0){
  return trunkFoot(data,i,feet[formOf(data,i)]);
}
// The terrain receiver and the distant crowns share one visibility law.
// Near a walker restore all stems, even at the edge of the baked window.
// This also leaves the entire transfer from the treeline untouched.
export const nearby=120;
const reach=393,inner=180,horizon=570,edgeEnd=216;
// At .86 through the ramp even an opaque trunk has coverage .0534,
// safely below the .06 fragment cutoff. Reject its whole batch early.
const drawLimit=inner+.86*(horizon-inner);
export const forestWeightGLSL=/* glsl */`
float forestWeight(vec3 root){
  float d=distance(root,cameraPosition);
  float edge=smoothstep(210.,${reach}.,length(root.xz))*smoothstep(${nearby}.,${edgeEnd}.,d);
  return (1.-edge)*(1.-smoothstep(${inner}.,${horizon}.,d));
}
`;

// Beyond the grown trees, one picture of each: see impostor.js.
const standVertex=boxes=>treeAirGLSL+plantWindGLSL+/* glsl */`
  attribute vec4 root,shape,trait,crown;
  uniform vec3 light;
  uniform vec4 plantDay;
  ${forestWeightGLSL}
  ${formGLSL}
  ${impostorGLSL.replace('HALVES',halves(boxes))}
  varying vec2 st;
  varying vec3 sunA,sunB,tone;
  varying vec4 seen;
  varying vec3 transmittance,scatter;
  varying float opacity,beyond,family,forward;
  void main(){
    family=floor(.5+.5*trait.w);
    float tint=trait.w-2.*family,form=treeForm(family,root.w,tint);
    opacity=shape.w*forestWeight(root.xyz);
    if(opacity<.0599){gl_Position=vec4(0.,0.,2.,1.);return;}
    vec3 eye=cameraPosition-root.xyz;
    float dist=length(eye);
    vec2 toward=eye.xz*inversesqrt(max(.0001,dot(eye.xz,eye.xz)));
    // The same turn as the grown tree has.
    vec2 e=vec2(dot(shape.xy,toward),dot(vec2(-shape.y,shape.x),toward));
    vec3 s=vec3(dot(shape.xy,light.xz),light.y,dot(vec2(-shape.y,shape.x),light.xz));
    seen=picture(form,e);
    sunA=sunFrom(seen.x,s);sunB=sunFrom(seen.y,s);
    seen.z=smoothstep(.25,.75,seen.z);
    // Seen from above it leans back, so that it stays as tall.
    float lean=.62*asin(clamp(eye.y/max(dist,1.),0.,1.));
    float y=position.y*1.06-.04;
    vec3 up=vec3(-sin(lean)*toward.x,cos(lean),-sin(lean)*toward.y);
    vec3 p=root.xyz+root.w*(vec3(toward.y,0.,-toward.x)*position.x*half18[int(form)]*sqrt(trait.x)+up*y+vec3(trait.y,0.,trait.z)*y);
    st=vec2(.5+.5*position.x,position.y);
    beyond=mix(mix(crown.x,crown.y,smoothstep(.09,.49,y)),crown.z,smoothstep(.49,.91,y));
    tone=vec3(shape.z,tint,fract(root.w*31.7));
    p.xz+=stemBend(root,p);
    vec3 sight=p-cameraPosition;
    float far=max(.001,length(sight));
    landscapeTransport(sight/far,far,transmittance,scatter);
    forward=max(0.,-dot(eye,light)/max(dist,1.));
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  }`;
const standFragment=daylightGLSL+/* glsl */`
  uniform vec4 plantDay;
  ${impostorReadGLSL}
  ${tonesGLSL}
  varying vec2 st;
  varying vec3 sunA,sunB,tone;
  varying vec4 seen;
  varying vec3 transmittance,scatter;
  varying float opacity,beyond,family,forward;
  void main(){
    vec4 v=mix(readPicture(seen.w,seen.x,st,sunA),readPicture(seen.w,seen.y,st,sunB),seen.z);
    // Filter the projected needle area before the alpha-to-coverage test.
    // Preserve fractional conifer fringes instead of eroding each mip.
    float cover=isBeech(family)?smoothstep(.10,.80,v.w):v.w*(2.-v.w);
    if(cover*opacity<.06)discard;
    v.xyz/=v.w;
    vec3 front,back,dark,pale;
    leafTones(family,.5,tone,front,back);
    woodTones(family,st.y,dark,pale);
    front=mix(front,.5*(dark+pale),v.z);
    float lit=v.x*beyond*plantDay.w,sky=v.y*(.55+.45*beyond);
    // Facing the sun one sees what gets through the leaves.
    vec3 leaf=mix(front+.25*back,back*(1.2+3.*forward*forward*forward),smoothstep(.25,.85,forward));
    vec3 c=mix(leaf,front,v.z)*sunny*lit+front*blue*sky*.85
      +front*vec3(.62,1.,.30)*(.30*lit+.10*sky)*(1.-v.z);
    float alpha=opacity*cover;
    vec3 hash=fract(floor(gl_FragCoord.xyx)*vec3(.1031,.1030,.0973));
    hash+=dot(hash,hash.yzx+33.33);
    alpha+=(fract((hash.x+hash.y)*hash.z)-.5)*2.*min(.29,min(alpha,1.-alpha));
    // Leaves and bark are shown in display RGB. Decode the surface only:
    // the light of the air between is independent of what covers it.
    vec3 surface=sRGBTransferEOTF(vec4(plantDay.rgb*shown(c),1.)).rgb;
    gl_FragColor=vec4(dayDisplay(surface*transmittance+scatter),alpha);
  }`;

const stride=16;
// Alpha-to-coverage can choose the same samples in both draws. Keep
// their shared opaque core solid at the midpoint without changing the
// endpoints or activating any extra trees at the edge of either ramp.
function lodCoverage(t){
  // Keep the original entry slope through the .0599 batch threshold.
  // Spread the remaining coverage uniformly up to the shared midpoint.
  return Math.min(1,1.47*t+.59*Math.max(0,t-.05));
}

// Space for nearby crowns streamed from the distant treeline. The
// islands of the lake have up to 75 in one cell of 32 metres.
export const treelineBudget=6144;
function batch(capacity,material) {
  const geometry=new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([-1,0,0,1,0,0,-1,1,0,1,1,0],3));
  geometry.setIndex([0,1,2,2,1,3]);
  const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(stride*capacity),stride,1);
  buffer.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('root',new THREE.InterleavedBufferAttribute(buffer,4,0));
  geometry.setAttribute('shape',new THREE.InterleavedBufferAttribute(buffer,4,4));
  geometry.setAttribute('trait',new THREE.InterleavedBufferAttribute(buffer,4,8));
  geometry.setAttribute('crown',new THREE.InterleavedBufferAttribute(buffer,4,12));
  const mesh=new THREE.Mesh(geometry,material);
  mesh.frustumCulled=false;
  const previous=new Array(capacity),writes=instanceWrites(buffer);
  let count=0;
  return {mesh,add(id,source,offset,opacity){
    // The shader caps cover at one. Skip a whole tree only when even
    // its solid trunk falls below the .06 discard, with a rounding guard.
    if(opacity<.0599||count>=capacity)return;
    // Moving the eye within a visibility cell often leaves the whole
    // batch intact. Only the LOD transition can change a tree's record.
    const size=count*stride;
    if(previous[count]!==id) {
      previous[count]=id;
      for(let j=0;j<stride;j++)buffer.array[size+j]=source[offset+j];
      buffer.array[size+7]=opacity;
      writes.mark(size,size+stride);
    }else if(buffer.array[size+7]!==Math.fround(opacity)) {
      buffer.array[size+7]=opacity;
      writes.mark(size+7,size+8);
    }
    count++;
  },finish(){
    geometry.instanceCount=count;
    mesh.visible=count>0;
    writes.publish();
    count=0;
  }};
}

// Sample shadows cast by neighbouring crowns at three heights. The bias
// puts receivers at the sunny edge of their own crown. Drop the light
// sweep after writing the results into the immutable instance records.
function bakeCrowns(cells,sun) {
  const canopy=createFoliageLight(sun,{texel:.65});
  for(const cell of cells.values())for(const data of cell.trees) {
    const [x,y,z,h]=data,width=data[8],top=h*(1-.5*data[15]);
    canopy.receiver(x,y+.09*top,z,.21*h);
    canopy.receiver(x,y+.49*top,z,.13*h);
    canopy.receiver(x,y+.91*top,z,.035*h);
    const family=Math.round(.5*data[11]),w=width*h;
    if(family===1){
      canopy.cast(x,y+.39*top,z,.151*w,1.2);
      canopy.cast(x,y+.55*top,z,.205*w,1.4);
      canopy.cast(x,y+.72*top,z,.212*w,1.4);
      canopy.cast(x,y+.86*top,z,.139*w,1.1);
    }else if(family===2){
      canopy.cast(x,y+.52*top,z,.148*w,.87);
      canopy.cast(x,y+.69*top,z,.158*w,1.);
      canopy.cast(x,y+.85*top,z,.105*w,.84);
    }else{
      canopy.cast(x,y+.31*top,z,.204*w,1.52);
      canopy.cast(x,y+.52*top,z,.157*w,1.36);
      canopy.cast(x,y+.72*top,z,.117*w,1.27);
      canopy.cast(x,y+.86*top,z,.074*w,1.12);
    }
  }
  const light=canopy.bake();
  let probe=0;
  for(const cell of cells.values())for(const data of cell.trees)
    for(let i=0;i<3;i++)data[12+i]=light[probe++];
}

// Project a porous crown rather than a solid cone touching the ground.
// The contact core and each whorl have distinct widths. Use the same
// envelope and tilt as the tree without consuming its planting stream.
function penumbra(shade,cx,cz,r,depth){
  const inv=1/(r*r);
  const x0=Math.max(0,Math.floor(cx-r)),x1=Math.min(1023,Math.floor(cx+r));
  const z0=Math.max(0,Math.floor(cz-r)),z1=Math.min(1023,Math.floor(cz+r));
  for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
    const f=((i+.5-cx)**2+(j+.5-cz)**2)*inv;
    if(f<1){
      const k=j*1024+i;
      shade[k]=Math.min(shade[k],255-depth*(1-f));
    }
  }
}

function castCrown(shade,tree,sun,{inverse,strength}){
  const [x,,z,h,cos,sin,,,width,dx,dz,code]=tree,top=h*(1-.5*tree[15]);
  const family=Math.round(.5*code),tint=code-2*family;
  const [base,belly,half]=crowns[treeForm(family,h,tint)];
  const u=h*dx-top*sun.x*inverse,v=h*dz-top*sun.z*inverse;
  const breadth=.72*half*h*Math.sqrt(width),tiers=Math.max(4,Math.ceil(.61*top));
  // The metre-scale map carries only the broad occlusion. Contact
  // under the collar is resolved in the grove's fine shadow map.
  penumbra(shade,512+x,512+z,.57+.046*h,87);
  if(!strength)return;
  // Only the narrow stem projects across the opening below the skirt.
  for(let s=.35/top;s<base;s+=.35/top)
    penumbra(shade,512+x+s*u,512+z+s*v,.65+.016*h,45*strength);
  let a=cos,b=sin;
  for(let j=0;j<tiers;j++){
    const t=(j+.37)/tiers,s=base+(1-base)*t;
    // Rounded below where it is widest, and a cone or a dome above.
    const size=breadth*(s<belly?.45+.55*(s-base)/Math.max(.01,belly-base):((1-s)/(1-belly))**(family===0?.9:.55));
    const cx=512+x+s*u,cz=512+z+s*v;
    // Alternate long and short arms around a golden-angle spiral.
    // The projected sun direction stays fixed for every limb.
    penumbra(shade,cx,cz,.73+.76*size,((family===2?83:125)-48*t)*strength);
    if(family===1)penumbra(shade,cx-.72*size*a,cz-.72*size*b,.56+.52*size,(93-29*t)*strength);
    penumbra(shade,cx+.84*size*a,cz+.84*size*b,.56+.52*size,(89-35*t)*strength);
    const previous=a;
    a=-.73737*a-.67549*b;
    b=.67549*previous-.73737*b;
  }
}

export function bakeForest(height,sun,origin) {
  const mapSite=createPlacement(origin);
  const projection=crownShadow(sun);
  const aerial=origin?createAerialForest(sun):null;
  const rand=sequence(457421),traits=sequence(93356),shade=new Uint8Array(1024*1024).fill(255);
  const cells=new Map(),lakeRoots=new Map(),obstacles=[],plan=createGroundPlan();
  const growth=sequence(717161);
  function register(x,z,h,data){
    const key=Math.floor(x/32)+64*Math.floor(z/32);
    let cell=cells.get(key);
    if(!cell)cells.set(key,cell={trees:[]});
    cell.trees.push(data);
    const foot=footOf(data);
    plan.add(x,z,foot.reach,foot.side);
    obstacles.push(x,z,foot.walk);
    castCrown(shade,data,sun,projection);
  }
  function plant(point,y,stand,{family,h},random,form,age,lake,habitat){
    const {x,z,turn,u,v}=point;
    const {vigor,tropical,aridity}=habitat;
    const a=turn+random()*Math.PI;
    const gap=lake ? .5+.3*Math.cos(.26*u+.17*v)+.2*Math.sin(.11*u-.39*v):1-stand;
    const low=THREE.MathUtils.smoothstep(.57*gap+.43*age(),.43,.81);
    const spread=lake?1:habitat.spread;
    const width=Math.min(1.25,spread*(.79+.46*form())*(1.-.19*low)*(family===1?1.14:family===2?1.03:.95));
    const gain=(.76+.33*random())*(1.-.14*low)*(.87+.25*vigor);
    const dx=.086*(form()-.5),dz=.084*(form()-.5);
    const tint=THREE.MathUtils.clamp(.62*(stand-.5)+.78*(form()-.5)
      +.32*aridity-.28*tropical,-.74,.74);
    if(!lake&&x*x+z*z>reach*reach){
      aerial.stamp(x,z,h,width,low,tint,family,vigor);
      return;
    }
    // Consume every trait before fitting the immutable stem to the
    // currently drawn triangle. Its height must never drive the stream.
    y=height(x,z);
    if(!Number.isFinite(y))return;
    const c=Math.cos(turn),s=Math.sin(turn);
    const data=new Float32Array([x,y,z,h,Math.cos(a),Math.sin(a),gain,1,
      width,dx*c-dz*s,dx*s+dz*c,tint+2*family,1,1,1,low]);
    // Reject overlapping roots after sampling all traits, so a rejected
    // sapling does not perturb the rest of the seeded forest.
    if(lake){
      if(occupied(u,v,point.sign))return;
      if(origin?.home&&districtSite&&districtDistance(x,z)<.35*h+1)return;
      const i=Math.floor(u),j=Math.floor(v),key=i+j*1024;
      for(let m=i-1;m<=i+1;m++)for(let n=j-1;n<=j+1;n++){
        const neighbours=lakeRoots.get(m+n*1024);
        if(neighbours)for(const q of neighbours)
          if((u-q.u)**2+(v-q.v)**2<(.026*(h+q.h))**2)return;
      }
      if(!lakeRoots.has(key))lakeRoots.set(key,[]);
      lakeRoots.get(key).push({u,v,h});
      if(x*x+z*z>600*600)return;
    }
    if(!plan.takes(footOf(data)))return;
    aerial?.stamp(x,z,h,width,low,tint,family,vigor);
    register(x,z,h,data);
  }
  // The original trailhead stand is a geographic landmark too. Replay
  // its seed stream in the lake chart, even after landing beside it.
  if(!origin||(origin.basis[4]>0&&Math.hypot(origin.basis[3],origin.basis[5])*radius<1080)){
    function lakeTree(u,v){
      const y=origin?elevation(u,v):height(u,v);
      if(y<1.4||y>185||Math.abs(u)<17+Math.abs(v)*.16)return;
      const stand=.5+.3*Math.sin(u*.087-v*.097)+.2*Math.cos(u*.033+v*.073);
      const p=mapSite.project(u,v);
      const habitat=niche(p,{y,wet:stand,trees:1,grass:1},grade(p,y));
      plant(p,y,stand,stemTraits(p,y,stand,1,habitat,rand(),true),rand,traits,growth,true,habitat);
    }
    for(let n=0;n<183;n++) {
      const x=(rand()-.5)*840,z=rand()*480-147;
      for(let i=0;i<39;i++)lakeTree(x+(rand()-.5)*54,z+(rand()-.5)*42);
    }
    // Small outlying stands break up the bare hillside either side of the
    // clearing. Keep the trail and the view across the water open.
    for(const [x,z,r] of [[-43,3,14],[-39,32,12],[37,52,10],[-31,73,11]]) {
      for(let i=0;i<24;i++)lakeTree(x+r*(2*rand()-1),z+r*(2*rand()-1));
    }
    // The historic stand leaves a widening fan aligned with the path.
    // Let woodland reclaim dry ground in irregular cohorts beyond the
    // trail end. Keep the existing roots and their random streams intact.
    const regen=sequence(3972751);
    for(let i=0;i<3200;i++){
      const v=34+324*regen(),u=(2*regen()-1)*(17+.16*v);
      const verge=9+11*noise(.028*v-5,13)+7*noise(.051*v,8);
      const margin=THREE.MathUtils.smoothstep(v,44,114);
      if(Math.abs(u)<verge*(1-margin))continue;
      const y=origin?elevation(u,v):height(u,v);
      if(!(y>4&&y<185))continue;
      const point=mapSite.project(u,v);
      const terrain=grade(point,y,3);
      const fold=noise(.026*u+.014*v,.029*v-.022*u);
      const pocket=noise(.071*u+.27*fold,.057*v-.32*fold);
      const wet=THREE.MathUtils.clamp(.56+.36*fold+.21*pocket-.19*terrain.slope,0,1);
      const habitat=niche(point,{y,wet,trees:1,grass:1},terrain);
      const patch=THREE.MathUtils.smoothstep(wet,.36,.73);
      if(regen()>=margin*(.08+.91*patch)*(.29+.71*habitat.cover))continue;
      const size=.16+.72*patch+.12*regen();
      plant(point,y,wet,stemTraits(point,y,wet,size,habitat,regen(),true),regen,regen,regen,true,habitat);
    }
  }
  // Riparian recruits follow the damp, recently exposed bench. Test
  // geography before projecting so the same clumps persist on both banks.
  if(origin&&origin.basis[4]>0&&Math.hypot(radius*origin.basis[3]+555,radius*origin.basis[5]-355)<1400){
    for(const side of [-1,1]){
      const bank=sequence(489046+side);
      for(let v=110;v<730;v+=3+6*bank()){
        const distance=halfWidth(v)+2+5*bank();
        const u=channel(v)+side*distance;
        const wet=.74+.25*noise(u/24,v/35);
        if(occupied(u,v,1)||Math.abs(v-crossing)<9||bank()>wet)continue;
        const y=elevation(u,v);
        if(y<.75||y>6)continue;
        const p=mapSite.project(u,v),terrain=grade(p,y,2);
        if(terrain.slope>.55)continue;
        const habitat=niche(p,{y,trees:1,grass:1,wet},terrain);
        if(bank()<.32+.68*habitat.cover)plant(p,y,wet,stemTraits(p,y,wet,wet,habitat,bank(),true),bank,bank,bank,true,habitat);
      }
    }
  }
  if(origin)for(const stem of woodStems(visit=>mapSite.woods(5.6,900,84188,visit))){
    const {point,y,wet,rand,habitat}=stem;
    plant(point,y,wet,stem,rand,rand,rand,false,habitat);
  }
  // Street broadleaves join the same stand before lighting, packing,
  // collision indexing and branch clearance. Keep the survey's curb height.
  if(origin?.home&&districtSite){
    const variation=sequence(57137);
    for(const tree of districtSite.trees){
      const x=districtSite.x+tree.x,z=districtSite.z+tree.z;
      const y=districtSite.y+tree.y,h=8.2*tree.scale;
      const tint=.42*(variation()-.5),a=tree.yaw;
      aerial.stamp(x,z,h,1.18,0,tint,1,1);
      register(x,z,h,new Float32Array([x,y,z,h,Math.cos(a),Math.sin(a),.92+.13*variation(),1,
        1.18,0,0,2+tint,1,1,1,0]));
    }
  }
  bakeCrowns(cells,growingSun);
  // One backing store for all tree records. Avoid transferring a
  // separate typed array and bounding sphere for each individual tree.
  const packed=new Float32Array(obstacles.length/3*stride);
  const runs=new Uint32Array(cells.size),boxes=new Float64Array(6*cells.size);
  const bounds=new THREE.Box3(),point=new THREE.Vector3();
  let k=0,b=0;
  for(const cell of cells.values()){
    bounds.makeEmpty();
    for(const data of cell.trees){
      const [x,y,z,h]=data;
      bounds.expandByPoint(point.set(x-.42*h,y-.17*h,z-.42*h));
      bounds.expandByPoint(point.set(x+.42*h,y+1.01*h,z+.42*h));
      packed.set(data,k);
      k+=stride;
    }
    bounds.min.toArray(boxes,6*b);
    bounds.max.toArray(boxes,6*b+3);
    runs[b++]=k;
  }
  return {packed,runs,boxes,shade,growth:growingSun,aerial:aerial?.data,obstacles:new Float64Array(obstacles)};
}

export function standIndex(packed){
  // The trees that stand around a place, whichever stand they are of.
  let squares,treesOfSlopes;
  const planted=[];
  const square=(x,z)=>Math.floor(x/8)+4096*Math.floor(z/8);
  function find(x,z,r,visit){
    if(!squares){
      squares=new Map();
      const put=(data,i)=>{
        const key=square(data[i],data[i+2]);
        if(!squares.has(key))squares.set(key,[]);
        squares.get(key).push([data,i]);
      };
      for(let i=0;i<packed.length;i+=stride)put(packed,i);
      for(const tree of planted)put(tree,0);
    }
    for(let a=x-r;a<x+r+8;a+=8)for(let b=z-r;b<z+r+8;b+=8)
      for(const [data,i] of squares.get(square(a,b))??[])visit(data,i);
    treesOfSlopes?.(x,z,r,data=>visit(data,0));
  }
  function attachGrove(stand){
    squares=null;
    for(let i=0;i<stand.length;i+=stride)planted.push(stand.subarray(i,i+stride));
  }
  return {find,planted,attachGrove,attachSlopes(query){treesOfSlopes=query;}};
}

export function createForest(height,sun,seed=0,origin,baked,library,{trees,impostors},sunMap,air) {
  const habitat=siteHabitat(seed,origin);
  const {packed,runs,boxes,shade,aerial,growth=sun,obstacles:discs}=baked??bakeForest(height,sun,origin);
  const obstacles=new Array(discs.length/3);
  for(let i=0;i<obstacles.length;i++)
    obstacles[i]={x:discs[i*3],z:discs[i*3+1],radius:discs[i*3+2]};
  const bounds=new THREE.Box3(),bound=new THREE.Sphere();
  const shadow=map(shade,1024),atlas=library?.atlas??barkRelief();
  if(library)library.atlas=atlas;
  const foliar=twigAtlas(library);
  const pictures=impostors.texture;
  const stand=new THREE.ShaderMaterial({defines:{STAND:1},
    uniforms:{...treeAirUniforms(sun,air),pictures:{value:pictures},light:{value:sun},plantDay:plantLight(sun)},
    side:THREE.DoubleSide,alphaToCoverage:true,vertexShader:standVertex(impostors.boxes),fragmentShader:standFragment});
  const far=batch(obstacles.length+treelineBudget,stand);
  const mesh=new THREE.Group();
  mesh.add(far.mesh);
  const {find,planted,attachGrove,attachSlopes}=standIndex(packed);
  const mine=new THREE.Group(),leaves=shootBatches(mine,sun,twigModels(),{grown:sunMap?.uniforms??{}});
  const timber=createTimber(trees,{sun,air,foliar,bark:atlas,shadows:sunMap?.uniforms,near:{shootLook:leaves.look,detailLimit:leaves.limit},around:height&&{height,find}});
  timber.group.add(mine);
  sunMap?.scene.add(timber.shades);
  // The thickets of the grove have their own.
  const shoots=shootBatches(timber.group,sun,shootModels());
  const frustum=new THREE.Frustum(),clip=new THREE.Matrix4();
  let roof=-Infinity;
  for(let i=4;i<boxes.length;i+=6)roof=Math.max(roof,boxes[i]);
  let localTrees;
  // How much of a wood is around, from 0 to 1.
  function closed(x,z){
    let sum=0,many=0;
    for(let j=-14;j<=14;j+=2)for(let i=-14;i<=14;i+=2)if(i*i+j*j<=196){
      const u=Math.round(512+x+i),v=Math.round(512+z+j);
      sum+=u<0||v<0||u>1023||v>1023?255:shade[u+1024*v];
      many++;
    }
    return Math.min(1,2.5*(1-sum/many/255));
  }
  return {mesh,shadow,closed,shoots,leaves,timber,roots:packed,aerial,atlas,pictures:impostors,obstacles,habitat,origin,height,attachTreeline(query,find){localTrees=query;attachSlopes(find);},
    // Every tree whose shadow can fall where the map looks, also behind
    // the eye. `camera` looks from the sun.
    cast(camera,reach){
      const view=camera.matrixWorldInverse;
      function near(data,i){
        const h=data[i+3],p=bound.center.set(data[i],data[i+1]+.5*h,data[i+2]).applyMatrix4(view);
        if(Math.abs(p.x)>=reach+.5*h||Math.abs(p.y)>=reach+.6*h)return;
        // A caster must lie on a ray from the receiver sphere towards
        // the sun. Beyond its centre, count depth behind it as well.
        const behind=Math.min(0,p.z+camera.far*.5);
        timber.cast(data===packed?i:data,data,i,Math.hypot(p.x,p.y,behind),reach);
      }
      clip.multiplyMatrices(camera.projectionMatrix,view);
      frustum.setFromProjectionMatrix(clip);
      for(let b=0;b<runs.length;b++){
        bounds.min.fromArray(boxes,b*6);
        bounds.max.fromArray(boxes,b*6+3);
        if(!frustum.intersectsBox(bounds))continue;
        for(let i=b?runs[b-1]:0;i<runs[b];i+=stride)near(packed,i);
      }
      for(const tree of planted)near(tree,0);
      timber.castEnd();
    },
    // The trees of the grove around the landing, in the same records.
    attachGrove,
    // Messages carry stable record offsets. Rows in the GPU texture are
    // assigned only on first use, in the same order as a synchronous draw.
    primeCuts(entries){
      for(const [offset,bits] of entries)
        timber.prime(offset<0?planted[-offset-1]:offset,bits);
    },
    update(clearance,camera,cull=true,observer=null,grove) {
    const limit=cull?drawLimit:horizon;
    const resident=camera?camera.position.y-roof<limit:clearance<horizon;
    // The highest root in treeline.planetStand is below 777 m. No
    // promoted tree, frustum update or cell lookup is needed in orbit.
    const promote=camera&&localTrees&&camera.position.y<777+nearby;
    if(!resident&&!promote&&!grove){
      if(far.mesh.visible)far.finish();
      mesh.visible=timber.group.visible=false;
      return;
    }
    if(camera&&cull){
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    shoots.begin(camera);
    leaves.begin(camera);
    // Keep roots in the transferred buffer. A single scratch sphere
    // replaces one Vector3, Sphere and subarray per loaded tree.
    function show(data,i,alpha) {
      const h=data[i+3];
      const center=bound.center.set(data[i],data[i+1],data[i+2]);
      // Fading stays on the GPU so moving the eye does not rewrite
      // the whole visible stand. Only cull a completely invisible root.
      if(camera){
        const range=camera.position.distanceToSquared(center);
        if(range>=limit*limit)return;
        if(cull&&range>=edgeEnd*edgeEnd&&center.x*center.x+center.z*center.z>=reach*reach)return;
      }
      center.y+=.41*h;
      bound.radius=.74*h;
      if(camera&&cull&&!frustum.intersectsSphere(bound))return;
      const d2=camera?camera.position.distanceToSquared(center):Infinity;
      // The grown tree up to where a picture of it has as many pixels.
      const scale=observer&&d2>40*40&&d2<230*230
        ? observer.detail(center.x,center.y,center.z,bound.radius) : 1;
      const away=Math.sqrt(d2)/scale,full=1-THREE.MathUtils.smoothstep(away,64,84);
      // A resident tree has a unique offset. Promoted distant trees
      // have separate persistent records and therefore a stable id too.
      const id=data===packed?i:data;
      const stands=full>0&&timber.add(id,data,i,away,alpha*lodCoverage(full),camera?.position,
        camera&&cull?frustum:null,camera?.projectionMatrix.elements[5]);
      if(camera&&d2<(.62*h+5)**2)timber.reach(id,data,i,camera.position,leaves);
      if(full<1||!stands)far.add(id,data,i,stands?alpha*lodCoverage(1-full):alpha);
    }
    if(resident)for(let b=0;b<runs.length;b++) {
      if(camera&&cull){
        bounds.min.fromArray(boxes,b*6);
        bounds.max.fromArray(boxes,b*6+3);
        if(!frustum.intersectsBox(bounds)||bounds.distanceToPoint(camera.position)>=drawLimit)continue;
      }
      for(let i=b?runs[b-1]:0;i<runs[b];i+=stride)show(packed,i,1);
    }
    if(resident)for(const tree of planted)show(tree,0,1);
    if(promote)localTrees(camera.position,show);
    timber.finish();
    far.finish();
    if(camera&&grove)grove(camera.position,shoots);
    shoots.finish();
    leaves.finish();
    mesh.visible=far.mesh.visible;
  },dispose(){
    far.mesh.geometry.dispose();
    shoots.dispose();
    leaves.dispose();
    timber.dispose();
    stand.dispose();
    if(!library){atlas.dispose();foliar.dispose();}
    shadow.dispose();
  }};
}
