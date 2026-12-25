import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PI=Math.PI, turn=PI*2, V=T.Vector3;
const metal=(color,metalness=.5,roughness=.3)=>new T.MeshStandardMaterial({color,metalness,roughness});
const signal=(r,g,b)=>new T.MeshBasicMaterial({color:new T.Color(r,g,b)});
const unit=new T.BoxGeometry();
const wheelCache=new Map();
const plates=new Map();

// A shared 58 cm patch, in object space so the water follows the panel.
// Finite differences of a tileable height field give the clear coat normal.
// Mipmaps let unresolved beads blend into the varnish at street distances.
let coatTexture;
function wetCoat(){
  if(coatTexture)return coatTexture;
  const n=256,field=new Float32Array(n*n),data=new Uint8Array(n*n*4);
  let seed=81257;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const at=(x,y)=>(x&255)+n*(y&255);
  function bead(x,y,w,h,height){
    for(let b=Math.floor(y-h);b<=y+h;b++)for(let a=Math.floor(x-w);a<=x+w;a++){
      const delta=1-((x-a)/w)**2-((y-b)/h)**2;
      if(delta>0)field[at(a,b)]+=delta*delta*height;
    }
  }
  for(let i=0;i<2300;i++){
    const r=.52+1.62*random()**4;
    bead(random()*n,random()*n,r,r*(1+.37*random()),r*.59);
  }
  for(let i=0;i<17;i++){
    const x=random()*n,y=random()*n,length=11+50*random();
    for(let j=0;j<length;j++)bead(x+1.5*Math.sin(.11*j),y+j,1.9,1.65,.095*(1-j/length));
    bead(x,y,2,2.9,1.28);
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const dx=field[at(x-1,y)]-field[at(x+1,y)];
    const dy=field[at(x,y-1)]-field[at(x,y+1)];
    const k=127/Math.hypot(dx,dy,1),i=at(x,y)*4;
    data[i]=128+k*dx;data[i+1]=128+k*dy;data[i+2]=128+k;data[i+3]=255;
  }
  const tex=new T.DataTexture(data,n,n);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearMipmapLinearFilter;
  tex.generateMipmaps=true;tex.needsUpdate=true;
  return coatTexture=tex;
}

// A second, non-repeating UV set runs across the entire tailgate. Tyre
// deposits collect below the sill and in the wake of each rear wheel.
// Vertical drainage washes some of the fine film off the clear coat.
let film;
function roadFilm(){
  if(film)return film;
  const width=768,height=384;
  const base=new Uint8Array(width*height*4),finish=new Uint8Array(base.length);
  let state=7833;
  const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  const grid=Float32Array.from({length:128*128},random);
  const at=(x,y)=>grid[(x&127)+((y&127)<<7)];
  const mix=(a,b,t)=>a+(b-a)*t;
  function noise(x,y){
    const a=Math.floor(x),b=Math.floor(y);
    return mix(mix(at(a,b),at(a+1,b),x-a),mix(at(a,b+1),at(a+1,b+1),x-a),y-b);
  }
  for(let j=0;j<height;j++)for(let i=0;i<width;i++){
    const p=(j*width+i)*4,x=i/width*2-1,y=j/height;
    const wash=noise(i*.51+.72*noise(i*.03,j*.033),j*.018);
    const dust=.56*noise(i*.012,j*.03)+.23*noise(i*.048,j*.096)+.21*random();
    const k=(Math.abs(x)-.77)/.22;
    const plume=.48+.68*Math.exp(-k*k);
    const fall=Math.min(1,Math.max(0,(.94+.14*dust-y)*1.62));
    const mist=plume*fall*(dust+.46*(wash-.47));
    const fleck=random()<mist*.147?random()*.68:0;
    const f=Math.min(1,Math.max(0,mist-.05+fleck));
    // Linear base-colour multiplier. Dirt raises dark paint towards warm grey.
    base[p]=138+115*f;base[p+1]=138+84*f;base[p+2]=138+41*f;base[p+3]=255;
    finish[p]=255-149*f;finish[p+1]=51+190*f;finish[p+2]=255;finish[p+3]=255;
  }
  function map(data){
    const tex=new T.DataTexture(data,width,height);
    tex.channel=1;
    tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearMipmapLinearFilter;
    tex.generateMipmaps=true;tex.needsUpdate=true;
    return tex;
  }
  return film={base:map(base),finish:map(finish)};
}

function plate(index,color) {
  // Both ends of a car share a plate. Keep a stable registration when
  // reconstructing the same fleet, including repeated body styles.
  const alphabet='ABCDEFGHJKLMNPQRSTVWXYZ';
  const code=Math.imul(color,1664525)>>>0;
  const pair=n=>alphabet[n%23]+alphabet[Math.floor(n/23)%23];
  const id=index?pair(code)+'-'+(100+(code>>>8)%900)+'-'+pair(code>>>17):'GS-724-VM';
  if(plates.has(id))return plates.get(id);
  const c=document.createElement('canvas');c.width=640;c.height=138;
  const g=c.getContext('2d');
  g.fillStyle='#cecabb';g.fillRect(0,0,640,138);
  g.fillStyle='#063984';g.fillRect(0,0,57,138);g.fillRect(583,0,57,138);
  g.fillStyle='#f8c127';
  for(let i=0;i<12;i++){
    const a=turn*i/12;
    g.beginPath();g.arc(28+17*Math.cos(a),31+17*Math.sin(a),2.6,0,turn);g.fill();
  }
  g.textAlign='center';g.fillStyle='white';g.font='bold 41px sans-serif';g.fillText('F',28,114);g.fillText('75',612,114);
  g.font='28px serif';g.fillText('✣',612,50);
  // Narrow stamped characters with a lip below each stroke, lit by
  // two bulbs above the registration number and shaded by its frame.
  g.font='bold 113px sans-serif';
  let x=68;
  for(const char of id){
    const pitch=char==='-'?32:63;
    g.fillStyle='#f9f8e3';g.fillText(char,x+pitch/2,112,pitch-8);
    g.fillStyle='#171718';g.fillText(char,x+pitch/2,110,pitch-8);
    x+=pitch;
  }
  g.strokeStyle='#4a473b';g.lineWidth=3;g.strokeRect(2,2,636,134);
  g.fillStyle='#665f57';g.fillRect(64,65,6,6);g.fillRect(569,65,6,6);
  g.globalCompositeOperation='multiply';
  const field=g.createLinearGradient(0,0,0,138);
  field.addColorStop(0,'#2b2824');field.addColorStop(.21,'#c7c5bf');field.addColorStop(1,'#968c78');
  g.fillStyle=field;g.fillRect(0,0,640,138);
  g.globalCompositeOperation='screen';
  if(index===0)for(const centre of [126,512]){
    const bulb=g.createRadialGradient(centre,8,0,centre,8,147);
    bulb.addColorStop(0,'#fff6dfe8');bulb.addColorStop(.41,'#fffade6f');bulb.addColorStop(1,'#fffae000');
    g.fillStyle=bulb;g.fillRect(0,0,640,138);
  }
  const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;
  tex.anisotropy=4;
  const mat=new T.MeshBasicMaterial({map:tex,color:new T.Color(.89,.82,.71)});
  plates.set(id,mat);
  return mat;
}

// Cover lenses are curved patches. Three optical groups share one material,
// with a UV offset identifying the stop lamp, third brake light or headlamp.
function optics(style,add){
  const brake={value:1};
  const cover=new T.ShaderMaterial({
    side:T.DoubleSide, uniforms:{brake,variant:{value:style}},
    vertexShader:`
      varying vec2 st;
      varying vec3 gaze;
      void main(){
        st=uv;
        vec4 mv=modelViewMatrix*vec4(position,1.);
        gaze=-mv.xyz;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:`
      varying vec2 st;
      varying vec3 gaze;
      uniform float brake,variant;
      float sq(float x){return x*x;}
      float emitter(vec2 p,vec2 size){vec2 q=p/size;return exp(-dot(q,q));}
      // Smooth the fine reflector prisms when their pitch becomes subpixel.
      float facets(float z){
        return .5+.5*cos(z)*(1.-smoothstep(1.,4.4,fwidth(z)));
      }
      void main(){
        float u=mod(st.x,2.);
        float v=st.y;
        vec2 p=vec2(u,v);
        float edge=min(min(u,1.-u),min(v,1.-v));
        float angle=normalize(gaze).x;
        float flutes=facets(143.*u+4.3*sin(5.*v));
        float ribs=facets(54.*v+3.1*u);
        vec3 c=vec3(.014,.007,.006);
        if(st.x<1.5){
          // The two chambers have different reflectors and an unlit
          // separation at the tailgate shut line. Preserve radiance in HDR.
          vec2 major=p-vec2(.683+.024*angle,.535);
          vec2 minor=p-vec2(.229,.472);
          float broad=emitter(major,vec2(.089,.255));
          float hot=emitter(major-vec2(.014,.04),vec2(.059,.133));
          // A light guide around a recessed, darker inner reflector.
          // Keep the centre open as the contour tapers towards the plate.
          vec2 inner=minor*vec2(3.13,1.);
          float rim=length(inner);
          float guide=exp(-sq((rim-.239)/.075));
          float bounce=.22*emitter(inner,vec2(.28))+guide*(.94+.49*inner.x);
          bounce*=.28+.72*smoothstep(-.28,-.06,inner.y-inner.x*.86);
          float groove=exp(-sq((v-.32+.05*sin(u*7.))/.069));
          float glass=.64+.24*flutes+.29*ribs;
          float lens=1.-.96*exp(-sq((u-.429)/.018));
          c+=vec3(.058,.002,.001)*glass;
          c+=vec3(4.19,.006,.003)*bounce*(.41+.34*flutes+.33*ribs);
          c+=vec3(.411,.001,.0005)*groove*emitter(minor,vec2(.206,.31));
          c+=vec3(1.,.006,.0025)*glass*(.127+.842*brake)*(7.7*broad+2.4*hot);
          c+=vec3(21.,1.16,.71)*hot*(.61+.39*flutes)*brake;
          c+=vec3(.64,.008,.001)*brake*emitter(vec2(u-.744,v-.52-.19*(u-.65)),vec2(.203,.113));
          // Tangential grooves in the reflector bowl catch the filament.
          float rings=length(major*vec2(2.94,1.));
          float edgeLight=exp(-sq((rings-.352)/.034));
          c+=brake*vec3(2.94,.014,.003)*edgeLight*(.31+ribs);
          float aperture=1.-smoothstep(.341,.488,min(rings,length(minor*vec2(3.14,1.))));
          c*=.23+.77*aperture;
          c*=lens*smoothstep(0.,.077,edge);
          c+=vec3(.32,.23,.17)*emitter(vec2(u-.826,v-.91+.16*sq(u-.8)),vec2(.084,.019));
        }else if(st.x<3.5){
          float prism=facets(119.38*u);
          float stripe=exp(-sq((v-.56)/.318))*(.55+.45*prism);
          float bar=exp(-sq((v-.67)/.145));
          c+=brake*vec3(14.9,.093,.044)*(stripe+.16*bar)*smoothstep(.0,.069,edge);
        }else{
          bool warm=variant>1.5;
          vec2 axis=p-vec2(.467,.49);
          float guide=exp(-sq((v-.28-.36*u-.2*sq(u-.46))/.089))*smoothstep(0.,.12,edge);
          float bulb=emitter(axis,warm?vec2(.165,.318):vec2(.198,.20));
          float secondary=emitter(p-vec2(.197,.504),vec2(.072,.161));
          float optic=emitter(axis-vec2(.011,.026),vec2(.076,.124));
          vec3 beam=warm?vec3(1.,.84,.646):vec3(.719,.857,1.);
          c+=beam*(bulb*7.3+18.*optic+1.9*secondary)*(1.-.287*flutes);
          c+=beam*(.95+1.08*flutes)*guide;
          // A separate reflector behind the outer part of the clear cover.
          vec2 corner=p-vec2(.839,.52);
          float rim=length(corner*vec2(3.2,1.));
          c+=beam*1.6*exp(-sq((rim-.247)/.035))*(.43+.57*ribs);
          c+=vec3(2.31,.72,.097)*emitter(corner,vec2(.037,.214))*(.54+.46*flutes);
          c*=smoothstep(0.,.07,edge);
        }
        gl_FragColor=vec4(c,1.);
      }
    `
  });
  function patch(id,shape){
    const lens=new T.PlaneGeometry(1,1,style?12:22,style?3:6);
    const {position,uv}=lens.attributes;
    for(let i=0;i<position.count;i++){
      const u=uv.getX(i),v=uv.getY(i);
      position.setXYZ(i,...shape(u,v));
      uv.setX(i,u+id*2);
    }
    lens.computeVertexNormals();
    add(lens,cover);
  }
  return {patch,brake};
}

// Accumulate pieces in model space, then issue one draw per finish.
function parts(parent,traffic=false){
  const pool=new Map();
  function add(geo,mat,x=0,y=0,z=0,sx=1,sy=1,sz=1,rx=0,ry=0,rz=0){
    // Only the coat projection below needs independent UVs per triangle.
    // Keep shared vertices for wheels, trim and lamps. Each merged batch
    // must use a consistent index format, including the rounded boxes.
    const g=mat.clearcoatNormalMap&&geo.index?geo.toNonIndexed():geo.clone();
    if(!mat.clearcoatNormalMap&&!g.index)g.setIndex(Array.from({length:g.attributes.position.count},(_,i)=>i));
    if(!g.attributes.uv)g.setAttribute('uv',new T.BufferAttribute(new Float32Array(2*g.attributes.position.count),2));
    g.scale(sx,sy,sz);g.rotateX(rx);g.rotateY(ry);g.rotateZ(rz);g.translate(x,y,z);
    if(mat.clearcoatNormalMap){
      // Project each triangle onto its dominant plane in car coordinates.
      // UV scale stays constant across the hood, side glass and trim pieces.
      const {normal,position,uv}=g.attributes;
      const filmUV=mat.clearcoatRoughnessMap?new T.BufferAttribute(new Float32Array(2*position.count),2):null;
      for(let i=0;i<position.count;i+=3){
        const nx=Math.abs(normal.getX(i)),ny=Math.abs(normal.getY(i)),nz=Math.abs(normal.getZ(i));
        const up=ny>Math.max(nx,nz),side=!up&&nx>nz;
        for(let v=i;v<i+3;v++){
          const x=position.getX(v),y=position.getY(v),z=position.getZ(v);
          uv.setXY(v,(side?z:x)/.58,(up?z:y)/.58);
          filmUV?.setXY(v,.5+(side?z*.216:x*.5),y);
        }
      }
      if(filmUV)g.setAttribute('uv1',filmUV);
    }
    if(!pool.has(mat))pool.set(mat,[]);
    pool.get(mat).push(g);
  }
  function box(mat,x,y,z,w,h,d,r=0,rx=0,ry=0,rz=0){
    if(!r||(traffic&&r<.032))add(unit,mat,x,y,z,w,h,d,rx,ry,rz);
    else add(new RoundedBoxGeometry(w,h,d,1,r),mat,x,y,z,1,1,1,rx,ry,rz);
  }
  function pipe(mat,r,...pts){
    const p=pts.map(a=>new V(...a));
    add(new T.TubeGeometry(new T.CatmullRomCurve3(p),Math.max(3,pts.length*(traffic?1:2)),r,traffic?3:5,false),mat);
  }
  function finish(){
    for(const [m,batch] of pool) {
      const mesh=new T.Mesh(mergeGeometries(batch),m);
      parent.add(mesh);
    }
    pool.clear();
  }
  return {box,pipe,add,finish};
}

// Sweep a slightly dished spoke from hub to rim. The two bevels turn into
// the light as the wheel rotates instead of flashing the whole face at once.
function spoke(sweep){
  const vertices=[],indices=[];
  for(const [r,x,offset,width] of [[.042,.118,0,.026],[.116,.132,sweep*.24,.016],[.224,.12,sweep,.013]]){
    const row=vertices.length/3;
    for(const t of [-1,-.6,.6,1]){
      const bevel=Math.abs(t)===1?.018:0;
      vertices.push(x-bevel,r,offset+t*width);
    }
    if(row)for(let j=row;j<row+3;j++)indices.push(j-4,j,j+1,j-4,j+1,j-3);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geo.setIndex(indices);geo.computeVertexNormals();
  return geo;
}

function wheel(style) {
  if(wheelCache.has(style))return wheelCache.get(style).clone();
  const group=new T.Group();
  const {add,finish}=parts(group);
  const tire=metal(0x1d1d1f,.04,.47),rim=metal(0xbab9b6,.69,.27);
  // Radius and outboard offset in metres. Close the inner face to keep
  // reflections of street lights from leaking through the wheel at road level.
  // The barrel, rolled lip and bead meet just below the tyre's widest point.
  const sides=style?20:26;
  const profile=(m,...points)=>add(new T.LatheGeometry(
    points.map(([r,x])=>new T.Vector2(r,x)),sides),m,0,0,0,1,1,1,0,0,-PI/2);
  add(new T.CircleGeometry(.325,sides),tire,-.096,0,0,1,1,1,0,-PI/2);
  profile(tire,[.325,-.096],[.325,.072],[.317,.097],[.294,.112],
    [.265,.115],[.256,.11],[.245,.114],[.227,.104]);
  profile(rim,[.236,.107],[.232,.119],[.225,.121],[.219,.116],[.215,.1]);
  profile(rim,[.064,.098],[.062,.116],[.055,.122],[.03,.122],[.027,.118]);
  const inset=new T.CircleGeometry(1,10);
  add(inset,tire,.12,0,0,.029,.029,.029,0,PI/2);
  const blade=spoke(style===1?.021:.032);
  const pair=style===1?blade:spoke(-.032);
  for(let k=0;k<5;k++){
    const a=turn*k/5;
    add(inset,tire,.123,.043*Math.cos(a),.043*Math.sin(a),.009,.009,.009,0,PI/2);
    add(blade,rim,0,0,0,1,1,1,a+.18);
    add(pair,rim,0,0,0,1,1,1,a+(style===1?.18+PI/5:-.18));
  }
  finish();wheelCache.set(style,group);return group.clone();
}

// Stack gently barrelled horizontal sections. The two radii at the corners
// leave a broad, nearly flat rear panel with a sharp return at each quarter.
function skin(rings,mat,add,capped=true,hatch=false){
  const xyz=[],idx=[];
  let stride;
  for(const [y,w,nose,tail,rx=.188,rz=.24] of rings){
    const first=xyz.length;
    for(const [sx,sz] of [[1,1],[1,-1],[-1,-1],[-1,1]]){
      const ext=sz>0?tail:nose;
      const bow=sz>0?.021:.048;
      for(let j=0;j<=7;j++){
        const angle=(sx*sz>0?j:7-j)*PI/14;
        xyz.push(sx*(w-rx+rx*Math.sin(angle)),y,ext-sz*(rz*(1-Math.cos(angle))+bow));
      }
      if(sx*sz>0){
        for(let i=1;i<6;i++)xyz.push(sx*(w+.010*Math.sin(i*PI/6)),y,tail-rz-.021-(tail-nose-2*rz-.069)*i/6);
      }else{
        const n=hatch&&sz>0?14:5;
        for(let i=1;i<2*n;i++){
          const u=1-i/n,x=sx*(w-rx)*u;
          let z=ext-sz*bow*u*u;
          if(hatch&&sz>0){
            // Stamped sides of the plate recess. Fine longitudinal changes
            // in the slope break up the reflection of the following lamps.
            const half=.43-.45*(y-.52);
            const valley=1-T.MathUtils.smoothstep(Math.abs(x),half-.109,half+.077);
            const cut=T.MathUtils.smoothstep(y,.506,.568)*(1-T.MathUtils.smoothstep(y,.656,.741));
            z-=.033*cut*valley;
            z+=.018*cut*(1-valley)*(1-Math.abs(u));
          }
          xyz.push(x,y,z);
        }
      }
    }
    stride=(xyz.length-first)/3;
  }
  for(let j=0;j<rings.length-1;j++){
    for(let i=0;i<stride;i++){
      const a=i+j*stride,b=j*stride+(i+1)%stride;
      idx.push(a,b,a+stride,b,b+stride,a+stride);
    }
  }
  // Separate end caps to prevent their long triangles biasing quarter-panel normals.
  if(capped){
    const base=xyz.length/3,top=base+stride;
    xyz.push(...xyz.slice(0,3*stride),...xyz.slice(-3*stride));
    for(let i=1;i<stride-1;i++)idx.push(top,top+i,top+i+1,base,base+i+1,base+i);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geo.setIndex(idx);geo.computeVertexNormals();add(geo,mat);
}

export function car({color=0x34343b,style=0,parked=false}={}){
  style=Math.abs(style|0)%3;
  const root=new T.Group(), wheels=[];
  const {box,add,pipe,finish}=parts(root,style!==0);
  const deposits=roadFilm();
  const paint=new T.MeshPhysicalMaterial({color,map:deposits.base,metalness:.52,roughness:.224,
    clearcoat:1,clearcoatMap:deposits.finish,clearcoatRoughnessMap:deposits.finish,clearcoatRoughness:style?.395:.478,
    clearcoatNormalMap:wetCoat(),clearcoatNormalScale:new T.Vector2(.225,.225)});
  paint.color.multiplyScalar(255/138);
  const rubber=metal(0x0d0e11,.1,.79), black=metal(0x181821,.4,.29), chrome=metal(0xadaba3,.88,.22);
  const red=metal(0x760511,.4,.2), mirror=style?black:metal(0x282534,.8,.128);
  // The far pane attenuates the street behind the car, while occupants are
  // seen through just the near pane. Three draws the inside of the shell first.
  const glass=new T.MeshPhysicalMaterial({color:0x1a232a,metalness:.34,roughness:.167,clearcoat:1,clearcoatRoughness:.098,
    clearcoatNormalMap:wetCoat(),clearcoatNormalScale:new T.Vector2(.8,.8),transparent:true,opacity:style?.62:.7,side:T.DoubleSide});
  const {patch,brake:brakeLevel}=optics(style,add);
  const drl=style===2?signal(1.96,1.74,1.32):signal(1.75,2.,2.34);

  const roof=style===1?1.383:style===2?1.572:1.473;
  const back=style===1?1.02:style===2?1.868:1.62;
  const base=style===1?1.66:2.144;
  const front=style===1?-.324:style===2?-.567:-.442;
  skin([[.163,.826,-2.047,2.053],[.177,.876,-2.116,2.13],[.274,.91,-2.194,2.207],[.322,.924,-2.2,2.217]],rubber,add);
  const shoulder=style===1?.256:style===2?.158:.213;
  const hood=style===1?.034:style===2?-.023:0;
  skin([
    [.293,.91,-2.189,2.184],[.347,.923,-2.206,2.211],[.412,.933,-2.23,2.238],
    [.458,.934,-2.231,2.242],[.49,.929,-2.221,2.232],[.53,.925,-2.204,2.204],
    [.566,.924,-2.198,2.197],[.625,.93,-2.199,2.196],[.691,.934,-2.196,2.196],
    [.735,.933,-2.173,2.21,shoulder],[.766,.935,-2.13,2.22,shoulder],
    [.794,.938,-2.018,2.221,shoulder],[.83,.938,-1.827+hood,2.215,shoulder],
    [.867,.933,-1.624+hood,2.205,shoulder],[.921,.917,-1.326+hood,2.193,shoulder],
    [.962,.896,-1.181,2.18,shoulder],[.99,.875,-1.121,2.169,shoulder],
    [1.012,.849,-1.073,2.153,shoulder]
  ],paint,add,true,!style);
  skin([[1.011,.854,-1.089,base],[1.035,.85,-1.035,base-.009]],black,add,false);
  skin([[1.033,.848,-1.035,base-.01,.215,.228],
    [1.033+(roof-1.101)*.49,.811,(front-1.035)*.5-.033,(base+back)*.5+.026,.21,.205],
    [roof-.122,.768,front-.084,back+.067,.159,.197],
    [roof-.068,.743,front,back,.18,.196]],glass,add,false);
  skin([[roof-.072,.746,front-.014,back+.036],[roof-.043,.73,front+.02,back+.02],[roof-.012,.692,front+.128,back-.08],[roof,.58,front+.36,back-.28]],paint,add);
  box(rubber,0,1.,.35,1.52,.083,2.38,.029);
  box(rubber,0,1.082,.019,.24,.051,.172,.02);
  box(rubber,0,1.015,base-.21,1.38,.068,.333,.032);
  // The wheel and driver are behind the windscreen. The roof and pillars
  // occlude them as the incoming saloon passes the driver's side window.
  box(black,0,1.028,-.761,1.42,.112,.44,.046,.071);
  add(new T.TorusGeometry(.164,.019,5,16),rubber,-.388,1.037,-.516,1,1,1,-.38);
  pipe(black,.037,[-.388,1.026,-.49],[-.388,.992,-.62],[-.388,.961,-.741]);
  box(black,0,roof-.136,front+.062,.205,.053,.032,.011);
  pipe(black,.009,[0,roof-.125,front+.04],[0,roof-.087,front+.068],[0,roof-.023,front+.095]);
  if(!parked){
    const skinTone=metal(style===2?0x685041:0x775944,.02,.89);
    const x=-.388+(style===2?.014:-.008),y=1.171+.39*(roof-1.383),z=-.194;
    const head=new T.SphereGeometry(1,12,8);
    add(head,skinTone,x,y,z,.096,.125,.116,-.098,.089);
    add(head,rubber,x,y+.035,z+.031,.103,.108,.107,-.048,.126);
    add(head,rubber,x,y-.162,z+.013,.232,.129,.125);
    add(head,skinTone,x,y-.102,z+.018,.062,.086,.073);
    for(const s of [-1,1]){
      pipe(rubber,.057,[x+s*.173,y-.137,z+.045],[x+s*.205,.965,-.314],[x+s*.127,1.056,-.471]);
      add(head,skinTone,x+s*.134,1.089,-.489,.034,.054,.041);
    }
    pipe(black,.017,[x-.26,y-.015,z+.097],[x-.099,y-.122,z-.099],[x+.075,.977,z-.099]);
  }
  // Spoiler, antenna and high-mounted brake lamp.
  // The roof return tapers over the upper corners of the rear glass.
  skin([[roof-.05,.702,back-.126,back+.091,.132,.066],
    [roof-.032,.725,back-.156,back+.107,.142,.077],
    [roof-.013,.696,back-.193,back+.082,.166,.081],
    [roof+.002,.544,back-.186,back+.04,.193,.068]],paint,add);
  box(black,0,roof-.038,back+.085,.558,.062,.066,.023);
  patch(1,(u,v)=>[
    (u-.5)*(.509-.018*v),roof-.057+.043*v-.018*(u-.5)**2,
    back+.125-.031*(u-.5)**2+.006*Math.sin(v*PI)
  ]);
  box(paint,0,roof+.026,back-.46,.074,.058,.156,.025,-.18);
  if(!style){
    const tailEdge=h=>base-.01-(base-.01-back)*(h-1.033)/(roof-.068-1.033);
    for(let j=1;j<=7;j++){
      const y=1.038+j*(roof-1.114)/8,z=tailEdge(y);
      box(rubber,0,y,z-.018,1.192,.002,.003);
    }
    pipe(rubber,.014,[.064,1.05,base],[.21,1.062,base],[.385,1.067,base-.013]);
    pipe(black,.012,[.213,1.066,base-.013],[.398,1.068,base-.019],[.597,1.073,base-.049]);
    pipe(chrome,.003,[.224,1.083,base-.014],[.403,1.084,base-.021],[.595,1.09,base-.051]);
  }
  const plateZ=style?2.231:2.194;
  box(black,0,.607,plateZ-.018,.571,.135,.034,.014);
  add(new T.PlaneGeometry(.516,.108),plate(style,color),0,.607,plateZ);
  box(chrome,0,.705,2.208,.596,.014,.032,.006);
  if(!style){
    box(black,0,.689,2.199,.586,.018,.034,.009);
    // Reversing camera under the overhang and a protective polymer lip.
    box(rubber,.052,.681,2.209,.033,.02,.024,.008,.3);
    pipe(rubber,.007,[-.608,.496,2.217],[-.323,.493,2.231],[.064,.492,2.235],[.597,.496,2.217]);
    for(const x of [-.744,-.376,.376,.744]){
      const z=2.241-.045*x*x;
      add(new T.TorusGeometry(.012,.002,4,12),rubber,x,.438,z,1,1,1,0,x*.112);
      add(new T.CircleGeometry(.0106,12),black,x,.438,z+.001,1,1,1,0,x*.112);
    }
  }
  const lamp=style?drl:signal(1.38,1.24,.993);
  for(const s of [-1,1])box(lamp,s*.158,.681,2.215,.042,.005,.009,.002,.43);
  // Narrow losange emblem, boot release and luggage hatch outline.
  function emblem(z,y){
    const fg=z>0?1:-1;
    box(black,0,y,z,.097,.068,.018,.024);
    pipe(chrome,.004,[-.049,y+.017,z+.012*fg],[0,y+.029,z+.012*fg],[.049,y+.017,z+.012*fg],
      [.029,y-.019,z+.012*fg],[0,y-.026,z+.012*fg],[-.029,y-.019,z+.012*fg],[-.049,y+.017,z+.012*fg]);
    pipe(chrome,.004,[-.026,y+.01,z+.013*fg],[-.013,y-.009,z+.013*fg],[.029,y+.009,z+.013*fg]);
  }
  emblem(2.222,.847);emblem(-2.256,.66);
  pipe(rubber,.0055,[-.663,.511,2.201],[0,.503,2.238],[.663,.511,2.201]);
  box(black,0,.292,2.191,1.533,.134,.068,.031);
  box(chrome,0,.369,2.229,1.407,.012,.016,.005);
  box(black,0,.637,-2.197,style===1?.902:1.051,.235,.093,.061);
  box(black,0,.411,-2.21,1.286,.106,.074,.026);
  if(style===1){
    for(let j=-11;j<=11;j++)box(chrome,j*.036,.64,-2.244,.006,.178-.022*(j/11)**2,.007);
    pipe(chrome,.009,[-.428,.714,-2.231],[-.278,.746,-2.244],[0,.753,-2.245],[.278,.746,-2.244],[.428,.714,-2.231]);
  }else{
    for(let j=0;j<5;j++)box(chrome,0,.548+j*.041,-2.245,.963,j===4?.013:.006,.01);
  }
  box(black,0,.495,-2.253,.568,.139,.028,.012);
  add(new T.PlaneGeometry(.52,.11),plate(style,color),0,.49,-2.27,1,1,1,0,PI);
  const cylinder=new T.CylinderGeometry(1,1,1,style?12:24,1);
  for(const s of [-1,1]) {
    const sx=s*.388;
    // Seats and headrests seen through the tinted hatch glass.
    for(const z of [-.04,1.083]){
      box(rubber,sx,1.017,z,.557,.232,.194,.079,-.18);
      box(black,sx,1.178,z+.033,.295,.185,.127,.05,-.13);
      for(const i of [-1,1])box(chrome,sx+i*.075,1.114,z,.015,.096,.014);
    }
    pipe(paint,.051,[s*.775,1.025,-.998],[s*.734,roof-.23,front-.202],[s*.66,roof-.072,front+.037]);
    pipe(black,.056,[s*.851,1.008,.19],[s*.815,roof-.242,.16],[s*.719,roof-.061,.17]);
    if(style!==1)pipe(black,.036,[s*.849,1.008,1.046],[s*.808,roof-.188,1.078],[s*.735,roof-.059,1.1]);
    pipe(paint,.092,[s*.777,1.005,base-.17],[s*.736,roof-.24,back+(style===1?.161:-.032)],[s*.659,roof-.081,back-.087]);
    pipe(paint,.055,[s*.775,1.018,base-.1],[s*.705,roof-.24,back+(style===1?.219:.061)],[s*.648,roof-.062,back+.005]);
    pipe(chrome,.012,[s*.81,1.014,-.973],[s*.867,1.024,-.75],[s*.862,1.022,.615],[s*.845,1.019,base-.168]);
    if(style!==1)pipe(black,.017,[s*.61,roof-.025,front+.139],[s*.604,roof+.027,front+.443],[s*.604,roof+.028,back-.399],[s*.61,roof,back-.1]);
    // Mirror housing, repeater, sculpted door seams and latches.
    pipe(black,.035,[s*.857,1.04,-.873],[s*.945,1.048,-.871],[s*1.03,1.087,-.846]);
    box(black,s*1.005,1.099,-.86,.224,.128,.169,.058,.024,s*.21);
    box(paint,s*1.005,1.122,-.886,.235,.093,.132,.04,.031,s*.21);
    box(mirror,s*1.006,1.109,-.784,.178,.085,.023,.011,.05,s*.25);
    for(const z of [-.961,.191,1.288]){
      const foot=z>1?.97:z;
      pipe(rubber,.005,[s*.863,1.002,z],[s*.944,.854,z],[s*.944,.687,z],[s*.942,.487,foot],[s*.928,.351,foot-.013]);
    }
    for(const z of [-.035,1.04]){
      box(black,s*.944,.87,z,.026,.045,.168,.012);
      box(chrome,s*.959,.871,z+.014,.013,.024,.164,.006);
    }
    box(chrome,s*.94,.351,.044,.014,.017,1.91,.006);
    box(black,s*.943,.291,.045,.018,.036,2.067,.008);
    // Wheels run in individual hubs with a dark inner arch.
    for(const z of [-1.355,1.355]){
      add(cylinder,rubber,s*.917,.325,z,.365,.063,.365,0,0,PI/2);
      const arc=[];
      for(let j=0;j<=16;j++){
        const th=(j/16-.5)*3.76;
        arc.push([s*.943,.325+.366*Math.cos(th),z+.366*Math.sin(th)]);
      }
      pipe(style===2?black:paint,.018,...arc);
      const pivot=new T.Group();
      pivot.position.set(s*.853,.325,z);
      const w=wheel(style);
      w.rotation.y=s<0?PI:0;pivot.add(w);root.add(pivot);wheels.push(pivot);
    }
    // Taper the housings toward the shut line and wrap over the rear wing.
    box(black,s*.653,.861,2.174,.482,.176,.063,.042,0,s*.081);
    box(red,s*.662,.861,2.184,.455,.153,.045,.026,0,s*.095);
    box(red,s*.893,.875,2.033,.056,.117,.244,.025,0,-s*.235);
    patch(0,(u,v)=>{
      const w=2*v-1,wrap=Math.max(0,u-.738)/.262;
      return [s*(.426+.488*u+.012*(1-u)*w*w),
        .848+.027*u+w*(.056+.028*Math.sin(PI*u)-.007*wrap),
        2.239-.041*u*u-.008*w*w-.089*wrap*wrap];
    });
    pipe(rubber,.004,[s*.646,.98,2.167],[s*.638,.91,2.211],[s*.638,.839,2.209],
      [s*.64,.7,2.191],[s*.655,.597,2.188],[s*.601,.515,2.214]);
    if(!style){
      // Lower shoulder crease, following the angled number-plate recess.
      pipe(black,.005,[s*.243,.543,2.206],[s*.392,.539,2.209],[s*.571,.528,2.196]);
      pipe(chrome,.003,[s*.292,.551,2.207],[s*.412,.547,2.206],[s*.53,.54,2.195]);
    }
    box(red,s*.765,.397,2.202,.169,.046,.054,.018,0,s*.24);
    box(chrome,s*.609,.253,2.215,.185,.073,.067,.028);
    box(rubber,s*.609,.253,2.232,.155,.05,.058,.021);
    // The lower saloon has a swept light guide, the estate a wider
    // projector with a warm reflector and a separate position lamp.
    const slope=style===1?.153:.044;
    box(black,s*.691,.692,-2.14,.443,.136,.128,.045,-.116,-s*.245,s*slope);
    box(mirror,s*.701,.704,-2.167,.375,.104,.082,.033,0,-s*.25,s*slope);
    patch(2,(u,v)=>{
      const w=2*v-1;
      return [s*(.521+.408*u+.016*w*w*(.56-u)),
        .686+slope*.38*(u-.432)+w*(.044+.023*Math.sin(u*PI)),
        -2.251+.091*u*u+.005*w*w];
    });
    if(style===1)pipe(chrome,.006,[s*.18,.987,-1.156],[s*.34,.881,-1.614],[s*.492,.806,-1.983],[s*.557,.766,-2.105]);
    box(rubber,s*.768,.425,-2.177,.204,.123,.068,.025,0,-s*.244);
    box(drl,s*.77,.419,-2.207,.106,.017,.024,.007,0,-s*.244);
  }
  finish();
  function update(distance=0,brake=true){
    for(const hub of wheels)hub.rotation.x=-distance/.325;
    brakeLevel.value=brake?1:0;
  }
  update();return {root,update};
}
