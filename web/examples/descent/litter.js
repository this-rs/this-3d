import {undergrowthGLSL} from './sun-map.js';
import * as THREE from 'three';

// What lies and comes up under the trees, leaf by leaf: the beech leaves
// of last autumn, and seedlings with this year's. All of them are the
// leaves that crates/flora has solved (see wood.js), as large as they
// are on a tree. They stand where the meadow has put a tuft of either.
const turn=2*Math.PI;
const generator=seed=>()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const lying=13,up=5;

// `middle`: where one is in its tuft, by the size of that. `away`: from
// there, in metres. `sheet`: where on its picture. `trait`: which picture
// (−1 is wood), its tint, whether it is of a seedling, and how it dries.
function leaves(){
  const rand=generator(88301),middle=[],away=[],sheet=[],trait=[],normal=[],index=[];
  function leaf(at,frame,{long,wide,shape,kind,tint,seedling}){
    const first=trait.length/4,[side,along,over]=frame,grid=[];
    for(let j=0;j<3;j++)for(let i=0;i<3;i++){
      const x=i-1,t=j/2,[a,b,c]=shape(x,t);
      grid.push(new THREE.Vector3().addScaledVector(side,a*wide).addScaledVector(along,b*long).addScaledVector(over,c*long));
      sheet.push(.5+.5*x,t);
      middle.push(...at);
      trait.push(kind,tint,seedling,rand());
    }
    // What lies there touches the ground, and does not go into it.
    const low=seedling?0:Math.min(...grid.map(p=>p.y))-.002;
    const u=new THREE.Vector3(),v=new THREE.Vector3();
    grid.forEach((p,k)=>{
      const i=k%3,j=Math.floor(k/3);
      u.subVectors(grid[3*j+Math.min(2,i+1)],grid[3*j+Math.max(0,i-1)]);
      v.subVectors(grid[3*Math.min(2,j+1)+i],grid[3*Math.max(0,j-1)+i]);
      normal.push(...u.cross(v).normalize().toArray());
      away.push(p.x,p.y-low,p.z);
    });
    for(const k of [0,1,3,4])index.push(first+k,first+k+1,first+k+3,first+k+1,first+k+4,first+k+3);
  }
  const frame=(turnBy,pitch,roll)=>{
    const m=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch,turnBy,roll,'YXZ')),side=new THREE.Vector3(),over=new THREE.Vector3(),along=new THREE.Vector3();
    m.extractBasis(side,over,along);
    return [side,along,over];
  };
  for(let i=0;i<lying;i++){
    const a=i*2.39996+rand(),r=.41*Math.sqrt((i+.5)/lying),long=.062+.030*rand();
    // It has dried from above: its edges come up, and so does its tip, and
    // one half more than the other.
    const roll=.10+.34*rand()**2,curl=.03+.30*rand()**2,skew=.5*(rand()-.5);
    leaf([r*Math.sin(a),0,r*Math.cos(a)],frame(turn*rand(),.5*(rand()-.5),rand()<.4?Math.PI+.5*(rand()-.5):.5*(rand()-.5)),{
      long,wide:.31*long,kind:i%2,tint:rand(),seedling:0,
      shape:(x,t)=>[x*(1-.5*roll),t-.5,roll*.5*Math.abs(x)*(1+skew*x)+curl*(2*t-1)**2]});
  }
  // A seedling in its second year: a stem, and its leaves level around it.
  const tall=.15;
  for(let i=0;i<up;i++){
    const a=.6+i*2.75+.4*rand(),y=tall*(.62+.38*i/(up-1)),long=.050+.022*rand();
    const [side,along,over]=frame(a,.10+.22*rand(),.24*(rand()-.5));
    leaf([0,0,0],[side,along,over],{long,wide:.33*long,kind:i%2,tint:rand(),seedling:1,
      shape:(x,t)=>[x,t+.12,(y+.02*Math.sin(7*i))/long+.16*Math.abs(x)*.33-.20*t*t]});
  }
  const first=trait.length/4;
  for(const y of [-.03,.5*tall,tall])for(const [x,z] of [[-1,-.6],[1,-.6],[0,1.1]]){
    const r=.0016*(1.25-.5*y/tall);
    middle.push(0,0,0);away.push(r*x+.012*Math.sin(9*y),y,r*z);sheet.push(.5,.5);trait.push(-1,.5,1,0);
    normal.push(...new THREE.Vector3(x,.1,z).normalize().toArray());
  }
  for(let j=0;j<2;j++)for(let i=0;i<3;i++){
    const a=first+3*j+i,b=first+3*j+(i+1)%3;
    index.push(a,b,a+3,b,b+3,a+3);
  }
  const g=new THREE.InstancedBufferGeometry();
  for(const [name,data,size] of [['position',away,3],['middle',middle,3],['sheet',sheet,2],['trait',trait,4],['normal',normal,3]])
    g.setAttribute(name,new THREE.Float32BufferAttribute(data,size));
  g.setIndex(index);
  return g;
}

const vertex=/* glsl */`
  attribute vec4 foot,axis,tone,trait;
  attribute vec3 middle;
  attribute vec2 sheet;
  attribute float lodWeight;
  uniform vec3 sunlight;
  uniform vec4 plantDay;
  varying vec3 facing,ray,skylight;
  varying vec2 st;
  varying vec4 which;
  varying float beam;
  ${undergrowthGLSL}
  void main(){
    // 3: what has fallen. 4 and 5: what comes up in the shade.
    bool seedling=trait.z>.5;
    float tile=floor(tone.a);
    if(seedling?tile<4.||tile>5.:tile!=3.){gl_Position=vec4(0.,0.,2.,1.);return;}
    vec3 root=foot.xyz,delta=root-cameraPosition;
    float growth=1.-smoothstep(10.,35.,dot(delta,delta)*lodWeight);
    mat2 plane=mat2(axis.x,axis.y,-axis.y,axis.x);
    vec3 p=middle*axis.w+position*(seedling?.55+.6*axis.w:.82+.3*fract(trait.y*7.+axis.x));
    p*=growth;
    p.xz=plane*p.xz;
    p.y+=dot(vec2(axis.z,foot.w),p.xz)-.004*(1.-growth);
    vec3 world=root+p;
    facing=normal;
    facing.xz=plane*facing.xz;
    float sun=undergrowth(root);
    skylight=vec3(dot(tone.rgb,vec3(.34,.42,.24)))*(.55+.45*sun);
    beam=sun*plantDay.w;
    st=sheet;which=trait;which.w=fract(trait.w+axis.y*3.7);
    ray=world-cameraPosition;
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
  }`;
const fragment=/* glsl */`
  uniform highp sampler2DArray leaf;
  uniform vec3 sunlight;
  uniform vec4 plantDay;
  varying vec3 facing,ray,skylight;
  varying vec2 st;
  varying vec4 which;
  varying float beam;
  void main(){
    vec3 n=normalize(facing),eye=-normalize(ray),c;
    if(which.x<-.5)c=vec3(.40,.31,.21)*(.6+.5*n.y);
    else{
      vec4 field=texture(leaf,vec3(st,floor(which.x+.5)));
      float cover=clamp((field.a-.5)/max(.02,fwidth(field.a))+.5,0.,1.);
      if(cover<.5)discard;
      vec3 dx=dFdx(ray),dy=dFdy(ray);
      vec2 du=dFdx(st),dv=dFdy(st),tilt=(field.xy*2.-1.)*(which.z>.5?1.:1.35);
      float hand=du.x*dv.y-dv.x*du.y<0.?-1.:1.;
      vec3 across=(dx*dv.y-dy*du.y)*hand,along=(dy*du.x-dx*dv.x)*hand;
      across*=inversesqrt(max(1e-20,dot(across,across)));along*=inversesqrt(max(1e-20,dot(along,along)));
      vec3 seen=dot(n,eye)<0.?-n:n;
      vec3 look=normalize(n*sqrt(max(.04,1.-dot(tilt,tilt)))+across*tilt.x+along*tilt.y);
      if(dot(look,seen)<0.)look=-look;
      float rib=field.b,h=which.w;
      float lit=max(0.,dot(look,sunlight)),through=max(0.,-dot(look,sunlight));
      if(which.z>.5){
        vec3 green=mix(vec3(.30,.42,.15),vec3(.43,.52,.19),which.y);
        c=green*(1.+.16*rib)*(.50+.24*look.y+.62*lit*beam)+vec3(.30,.38,.06)*through*beam;
      }else{
        // Copper when it is dry, and dark brown where it has lain for long.
        vec3 dry=mix(vec3(.55,.355,.205),vec3(.67,.53,.37),smoothstep(.35,1.,h));
        vec3 wet=vec3(.31,.215,.15);
        c=mix(dry,wet,smoothstep(.62,.12,which.y));
        c*=1.-.22*smoothstep(.55,.2,field.a)+.13*rib-.10*sin(31.*st.y+9.*h)*sin(23.*st.x+17.*h);
        c=c*(.40+.26*look.y+.66*lit*beam)+c*vec3(.55,.32,.12)*through*beam;
      }
    }
    gl_FragColor=vec4(plantDay.rgb*c*skylight*1.25,1.);
  }`;

// `buffer`: the tufts of the meadow, as its own band draws them.
export function createLitter(geometry,{sunlight,plantDay,leaf,shadows}){
  const g=leaves();
  for(const name of ['foot','axis','tone','lodWeight'])g.setAttribute(name,geometry.attributes[name]);
  const material=new THREE.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,side:THREE.DoubleSide,
    defines:shadows?{CANOPY:1}:{},uniforms:{sunlight:{value:sunlight},plantDay,leaf:{value:leaf},...shadows}});
  const mesh=new THREE.Mesh(g,material);
  mesh.frustumCulled=mesh.visible=false;
  return mesh;
}
