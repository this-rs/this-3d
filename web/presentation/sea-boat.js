import * as THREE from 'three';
import {addPilot} from './sea-pilot.js';
import {hullSections} from './sea-hull.js';
import {environment,coastProjection} from './sea-sky.js';

// Fit the opaque fittings to a small local shadow map. This pass is
// independent of the host renderer's shadowMap and clear settings.
function localShadow(){
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,18.1);
  const depth=new THREE.DepthTexture(384,384);
  const target=new THREE.WebGLRenderTarget(384,384,{depthTexture:depth});
  const scene=new THREE.Scene(),casters=new THREE.Group();
  const material=new THREE.MeshBasicMaterial({side:THREE.DoubleSide,colorWrite:false});
  const centre=new THREE.Vector3(),projection=new THREE.Matrix4(),basis=new THREE.Matrix4();
  scene.add(casters);
  casters.matrixAutoUpdate=false;
  return {
    projection,depth,
    add(geometry){casters.add(new THREE.Mesh(geometry,material));},
    update(renderer,mesh,sun){
      mesh.updateWorldMatrix(true,false);
      casters.matrix.copy(mesh.matrixWorld);
      casters.matrixWorldNeedsUpdate=true;
      centre.set(0,.61,-.27).applyMatrix4(mesh.matrixWorld);
      camera.position.copy(centre).addScaledVector(sun,4.1);
      camera.lookAt(centre);
      camera.updateMatrixWorld();
      const m=basis.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld).elements;
      // Project the bounding box onto the two axes of the light's view.
      const span=i=>1.18*Math.abs(m[i])+1.22*Math.abs(m[4+i])+3.17*Math.abs(m[8+i]);
      camera.right=span(0);
      camera.left=-camera.right;
      camera.top=span(1);
      camera.bottom=-camera.top;
      camera.updateProjectionMatrix();
      projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      const previous=renderer.getRenderTarget();
      const face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel();
      try{
        renderer.setRenderTarget(target);
        if(!renderer.autoClear||!renderer.autoClearDepth)renderer.clearDepth();
        renderer.render(scene,camera);
      }finally{
        renderer.setRenderTarget(previous,face,level);
      }
    },
    dispose(){target.dispose();material.dispose();},
  };
}

// See the actual hull, motor and deck from below the mean waterline.
// Restrict the colour pass to the boat and keep the result in linear light.
function localReflection(high){
  const camera=new THREE.PerspectiveCamera(33,1,.1,30);
  const size=high?384:192;
  const target=new THREE.WebGLRenderTarget(size,size,{
    depthTexture:new THREE.DepthTexture(size,size)
  });
  const centre=new THREE.Vector3(),projection=new THREE.Matrix4(),clear=new THREE.Color();
  return {
    projection,texture:target.texture,depth:target.depthTexture,
    update(renderer,mesh,eye,uniforms){
      centre.copy(mesh.position);
      camera.position.copy(eye);
      camera.position.y=2*centre.y-eye.y;
      centre.y+=.69;
      camera.lookAt(centre);
      camera.updateMatrixWorld();
      projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      const previous=renderer.getRenderTarget(),alpha=renderer.getClearAlpha();
      const face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel();
      renderer.getClearColor(clear);
      try{
        uniforms.mirrored.value=true;
        renderer.setRenderTarget(target);
        renderer.setClearColor(0,0);
        if(!renderer.autoClear||!renderer.autoClearColor||!renderer.autoClearDepth)renderer.clear();
        renderer.render(mesh,camera);
      }finally{
        uniforms.mirrored.value=false;
        renderer.setClearColor(clear,alpha);
        renderer.setRenderTarget(previous,face,level);
      }
    },
    dispose(){target.dispose();},
  };
}

const vertexShader=/* glsl */`
  attribute vec2 finish;
  varying vec2 surface;
  varying vec3 local,point,unit,tint;
  void main(){
    surface=finish;
    tint=color;
    local=position;
    point=(modelMatrix*vec4(position,1.)).xyz;
    unit=mat3(modelMatrix)*normal;
    gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
  }`;

const fragmentShader=environment+coastProjection+/* glsl */`
  varying vec3 local,point,unit,tint;
  varying vec2 surface;
  uniform vec3 water;
  uniform vec2 size;
  uniform mat4 lampProjection;
  uniform sampler2D lampDepth;
  uniform bool hasSky,hasShadow,mirrored;
  uniform float waterline;

  float exposureAt(vec3 pos){
    if(!hasShadow)return 1.;
    vec3 st=(lampProjection*vec4(pos,1.)).xyz*.5+.5;
    vec2 resolution=vec2(textureSize(lampDepth,0));
    vec2 texel=st.xy*resolution-.5;
    vec2 offset=fract(texel);
    // Predict the receiver's depth at each neighbouring texel. Without
    // this slope correction bright, tilted decks shadow themselves.
    vec3 receiver=vec3(texel,st.z);
    vec3 slope=cross(dFdx(receiver),dFdy(receiver));
    vec2 dz=clamp(-slope.xy*sign(slope.z)/max(1e-8,abs(slope.z)),vec2(-.008),vec2(.008));
    float visibility=0.;
    for(int y=-1;y<=2;y++)for(int x=-1;x<=2;x++){
      vec2 delta=vec2(x,y)-offset;
      vec2 weight=clamp(2.-abs(delta),0.,1.);
      float sampleZ=texelFetch(lampDepth,ivec2(floor(texel))+ivec2(x,y),0).r;
      visibility+=weight.x*weight.y*smoothstep(-.00018,.00018,sampleZ-st.z-dot(delta,dz)+.00018);
    }
    return visibility/9.;
  }
  vec3 radiance(vec3 r,float rough){
    vec3 sky=mix(haze,zenith,smoothstep(.0,.52,abs(r.y)));
    if(hasSky)sky=sceneAt(point,vec3(r.x,abs(r.y),r.z),1.+6.*rough).rgb;
    vec3 sea=water*1.1+sky*(.08+.7*pow(max(0.,1.+min(r.y,0.)),6.));
    return mix(sea,sky,smoothstep(-.06,.04,r.y));
  }
  void main(){
    vec3 v=normalize(cameraPosition-point);
    vec3 n=normalize(unit);
    if(dot(n,v)<0.)n=-n;
    float nv=clamp(dot(n,v),.0001,1.),nl=max(0.,dot(n,sun));
    float exposure=exposureAt(point+n*(.006-.004*nl));
    vec3 r=reflect(-v,n);
    float rough=surface.x;
    vec3 pigment=tint;
    // Narrow annual rings and long fibres run along the grain of the boards.
    if(surface.y>.5){
      float across=local.x+.006*sin(6.*local.z+local.x*36.)+.004*sin(3.*local.z+86.*local.x);
      float rings=sin(480.*across)+.5*sin(1320.*across+12.*local.z);
      pigment*=.93+.18*rings*(1.-smoothstep(.001,.009,fwidth(local.x)));
    }
    // Light bounces off timber and vinyl inside the recessed cockpit.
    float interior=(1.-smoothstep(.77,1.,abs(local.x)))*smoothstep(-2.87,-2.61,local.z)
                   *(1.-smoothstep(1.11,1.35,local.z))*(1.-smoothstep(.43,1.12,local.y));
    vec3 ambient=mix(water*.5+haze*.09,haze*.43+zenith*.15,.5+.5*n.y);
    ambient=mix(ambient,ambient*.58+vec3(.059,.034,.018),interior);
    vec3 reflection=radiance(r,rough);
    reflection*=1.-.6*interior;
    vec3 light=sunlight*exposure*nl;
    vec3 base=vec3(.039);
    #ifdef METAL
      base=pigment*.83;
      pigment*=.075;
      reflection=mix(reflection,vec3(dot(reflection,vec3(.22,.7,.08))),.54)*1.6;
    #endif
    vec3 fresnel=mix(base,vec3(1.),pow(1.-nv,5.)*(1.-.72*rough));
    vec3 halfVector=normalize(v+sun);
    float nh=clamp(dot(n,halfVector),0.,1.);
    float alpha2=pow(rough,4.);
    float denom=1.-nh*nh*(1.-alpha2);
    float distribution=alpha2/max(1e-6,denom*denom);
    vec3 direct=mix(base,vec3(1.),pow(1.-clamp(dot(v,halfVector),0.,1.),5.));
    vec3 spec=light*direct*distribution/max(.04,4.*nv*nl+rough*rough);
    vec3 diffuse=pigment*(ambient+light);
    vec3 colour=mix(diffuse,reflection,fresnel)+spec;
    // Occlusion at the transom, inside the engine well and under the
    // raised outboard cowling. Darken reflected light as well as pigment.
    float transom=smoothstep(.0,.11,local.z+3.09)*(1.-smoothstep(-2.8,-2.62,local.z));
    float recess=1.-smoothstep(.0,.12,abs(local.x)-.24);
    colour*=1.-.53*transom*recess*(1.-smoothstep(.33,.63,local.y));
    float opacity=1.;
    #ifdef GLASS
      opacity=clamp(.24+fresnel.r*.75,.25,.9);
      colour=(pigment*.16+reflection*fresnel+spec)/opacity;
    #endif
    if(mirrored){
      if(point.y<waterline)discard;
      gl_FragColor=vec4(colour,opacity);
      return;
    }
    gl_FragColor=vec4(display(colour,gl_FragCoord.xy/size),opacity);
    #include <colorspace_fragment>
  }`;

// 5.6 m open launch. Metres, +Z forward. Keep one indexed mesh per finish,
// so handrails, deck seams and fittings need no individual draw calls.
export function createBoat(ocean,high=true){
  const mesh=new THREE.Group();
  mesh.name='Launch';
  const shadow=localShadow(),mirror=localReflection(high);
  const uniforms={
    mirrored:{value:false},waterline:ocean?.waterline??{value:0},
    sun:ocean?.sun??{value:new THREE.Vector3(-.2,.5,1).normalize()},
    sunlight:ocean?.sunlight??{value:new THREE.Vector3(.91,.85,.77)},
    haze:ocean?.haze??{value:new THREE.Vector3(.62,.75,.91)},
    zenith:ocean?.zenith??{value:new THREE.Vector3(.038,.164,.46)},
    water:ocean?.water??{value:new THREE.Vector3(.005,.085,.12)},
    size:ocean?.size??{value:new THREE.Vector2(1000,610)},
    coast:ocean?.coast??{value:null},coastLight:ocean?.coastLight??{value:null},
    coastOffset:ocean?.coastOffset??{value:new THREE.Vector2()},
    panorama:ocean?.panorama??{value:null},hasSky:{value:Boolean(ocean?.panorama)},
    lampDepth:{value:null},lampProjection:{value:shadow.projection},hasShadow:{value:false},
  };
  const white=0xf5ebd7,navy=0x103554,ink=0x0d1822,rubber=0x1b2530;
  const brass=0xeaa15d,silver=0xe2e1dc,teak=0xca8b52,leather=0xdc9153;
  function batch(roughness,defines={}){
    const material=new THREE.ShaderMaterial({
      uniforms,defines,vertexShader,fragmentShader,vertexColors:true,
      side:THREE.DoubleSide,toneMapped:false,
      transparent:!!defines.GLASS,depthWrite:!defines.GLASS,forceSinglePass:true,
    });
    return {material,roughness,position:[],color:[],finish:[],index:[]};
  }
  const gel=batch(.24),trim=batch(.18,{METAL:1}),soft=batch(.69),glass=batch(.12,{GLASS:1});
  const colour=new THREE.Color();
  // Last coordinate is a baked contact/occlusion multiplier.
  function vertex(group,[x,y,z,a=1]){
    group.position.push(x,y,z);
    group.color.push(colour.r*a,colour.g*a,colour.b*a);
    group.finish.push(group.roughness,group.wood?1:0);
  }
  function grid(group,tint,u,v,point,closed=false){
    colour.setHex(tint);
    group.wood=tint===teak||tint===0xaf7856;
    // Closed sections use one centre vertex on either end cap. The
    // perimeter wraps at the seam, sharing both its position and normal.
    let previous;
    for(let j=0;j<=v;j++){
      const row=group.position.length/3;
      const count=closed?(j===0||j===v?1:u):u+1;
      for(let i=0;i<count;i++)vertex(group,point(i,j));
      if(j)for(let i=0;i<u;i++){
        const next=closed?(i+1)%u:i+1;
        if(closed&&j===1)group.index.push(previous,row+next,row+i);
        else if(closed&&j===v)group.index.push(previous+i,previous+next,row);
        else group.index.push(previous+i,previous+next,row+next,previous+i,row+next,row+i);
      }
      previous=row;
    }
  }
  function strip(group,tint,n,point){grid(group,tint,n,1,point);}
  // Round-ended sections with different widths let the cowl, cushions
  // and coamings share a bevelled, linearly swept profile.
  function loft(group,tint,x,y,z,rings,radius,tilt=0){
    const c=Math.cos(tilt),s=Math.sin(tilt);
    const steps=radius<.026?2:4;
    grid(group,tint,4*steps,rings.length-1,(i,j)=>{
      const [h,w,d,light=1,dz=0]=rings[j];
      const corner=Math.floor(i/steps),a=(corner+(i%steps)/(steps-1))*Math.PI/2;
      const r=Math.min(w*.99,d*.99,radius);
      const u=(corner===0||corner===3?1:-1)*(w-r)+r*Math.cos(a);
      const v=(corner<2?1:-1)*(d-r)+r*Math.sin(a)+dz;
      return [x+u,y+c*h-s*v,z+s*h+c*v,light];
    },true);
  }
  function pad(group,tint,x,y,z,width,height,depth,r=.024,tilt=0){
    const w=width/2,h=height/2,d=depth/2,b=Math.min(h*.68,r*.51,d*.56,w*.56);
    loft(group,tint,x,y,z,[
      [-h,0,0,.4],[-h,w-b,d-b,.53],[-h+b,w,d,.72],[h-b,w,d],
      [h,w-b,d-b],[h,0,0],
    ],r,tilt);
  }
  function pipe(group,tint,a,b,radius,n=8){
    const along=new THREE.Vector3().subVectors(new THREE.Vector3(...b),new THREE.Vector3(...a)).normalize();
    const u=new THREE.Vector3(0,1,0);
    if(Math.abs(along.y)>.97)u.set(1,0,0);
    u.cross(along).normalize();
    const v=new THREE.Vector3().crossVectors(along,u);
    grid(group,tint,n,3,(i,j)=>{
      const theta=2*Math.PI*i/n,c=Math.cos(theta),s=Math.sin(theta);
      const p=j<2?a:b,r=j===0||j===3?0:radius;
      const ny=c*u.y+s*v.y;
      return [p[0]+r*(c*u.x+s*v.x),p[1]+r*ny,p[2]+r*(c*u.z+s*v.z)];
    },true);
  }
  const rail=(a,b,r=.014)=>pipe(trim,silver,a,b,r);
  function line(points,r=.014){
    for(let i=1;i<points.length;i++)rail(points[i-1],points[i],r);
  }
  // Hull stations from the transom to the stem. Coordinate triples give
  // half beam, sheer height and keel height. Align strakes along the skin.
  const stations=[
    [-2.8,.9,.625,-.36],[-2.63,.949,.615,-.385],[-2.26,.98,.609,-.425],
    [-1.57,1.016,.604,-.46],[-.81,1.035,.614,-.48],[0,1.03,.638,-.49],
    [.53,1.005,.671,-.475],[.96,.955,.705,-.438],[1.36,.866,.746,-.38],
    [1.73,.737,.789,-.289],[2.05,.575,.832,-.177],[2.3,.414,.861,-.039],
    [2.52,.251,.887,.148],[2.68,.125,.905,.399],[2.8,.022,.92,.72],
  ];
  // Subdivide where the bow turns up. A Catmull-Rom midpoint preserves
  // all original deck stations and the alignment of the fittings.
  const sides=[-1,1],frames=stations.slice(0,8);
  for(let i=8;i<stations.length-1;i++){
    const [a,b,c,d=c]=stations.slice(i-1,i+3);
    frames.push(b,b.map((v,k)=>(9*(v+c[k])-a[k]-d[k])/16));
  }
  frames.push(stations.at(-1));
  const last=frames.length-1;
  // Each chine has a hard edge. Lighter topsides shade the inset navy panel.
  const hull=[
    [0,0,navy,.42],[.73,.196,navy,.54],[.89,.23,white,.6],[.94,.26,navy,.57],
    [.936,.291,navy,.69],[.956,.354,white,.7],[.958,.38,navy,.78],[.989,.735,brass,.97],
    [.991,.754,white,1],[.998,.841,white,1],[1,.894,ink,.65],
    [1.012,.925,silver,.72],[1.012,.942,rubber,.91],[1,.96,white,.82],[.984,1,white,1],
  ];
  const sections=ocean?hullSections(frames,hull):null;
  function skin(i,sign,row){
    const [z,w,h,k]=frames[i],[beam,t,,light]=row;
    return [sign*w*beam,k+(h-k)*t,z,light];
  }
  for(let j=0;j<hull.length-1;j++){
    const tint=hull[j][2],group=tint===silver?trim:gel;
    for(const sign of sides)strip(group,tint,last,(i,t)=>skin(i,sign,hull[j+t]));
    for(const i of [0,last]){
      if(j===0){
        // The hull pinches to a single vertex at the keel.
        const k=group.position.length/3;
        colour.setHex(tint);
        vertex(group,skin(i,0,hull[0]));
        vertex(group,skin(i,1,hull[1]));
        vertex(group,skin(i,-1,hull[1]));
        group.index.push(k,k+1,k+2);
      }else strip(group,tint,1,(s,t)=>skin(i,s*2-1,hull[j+t]));
    }
  }
  for(const s of sides){
    strip(gel,white,last,(i,t)=>{
      const [z,w,h]=frames[i];
      return [s*(t ? Math.max(0,.98*w-.13) : .984*w),h,z,t ? .85 : 1];
    });
    strip(soft,white,8,(i,t)=>{
      const [z,w,h]=stations[i];
      return [s*(.98*w-.13),t ? h : .15,z,t ? .64 : .23];
    });
    strip(gel,white,last-8,(i,t)=>{
      const [z,w,h]=frames[i+8];
      return [s*t*Math.max(0,.98*w-.13),h+.025*(1-t),z];
    });
  }
  // Recessed planked sole with darker caulking near the side walls.
  strip(soft,ink,8,(i,t)=>[stations[i][1]*.92*(2*t-1),.163,stations[i][0]]);
  for(let i=-9;i<=9;i++)strip(soft,i%3===0?0xaf7856:teak,32,(j,t)=>{
    const k=Math.min(7,Math.floor(j/4)),u=j/4-k;
    const z=THREE.MathUtils.lerp(stations[k][0],stations[k+1][0],u);
    const w=THREE.MathUtils.lerp(stations[k][1],stations[k+1][1],u);
    const x=(i+t*.96-.48)*.09*w;
    const pedestal=(Math.abs(x)-.432)**2+(z+.649)**2;
    const clearance=Math.min(.87*w-Math.abs(x),z+1.75,1.13-z,Math.max(.17-Math.abs(x),.19-z));
    const shade=(.24+.76*THREE.MathUtils.smoothstep(clearance,0,.32))*(1-.74*Math.exp(-pedestal/.132));
    return [x,.171,z,shade];
  });
  // Padded bow locker and contrasting upholstery inserts.
  for(const s of sides){
    strip(soft,ink,8,(i,t)=>{
      const [z,w,h]=frames[8+i];
      return [s*(.017+t*(w-.224)),h+.033,z,.58];
    });
    strip(soft,white,8,(i,t)=>{
      const [z,w,h]=frames[8+i];
      return [s*(.021+t*(w-.235)),h+.05,z,t ? .89 : 1];
    });
    strip(soft,leather,8,(i,t)=>{
      const [z,w,h]=frames[8+i];
      const inset=Math.min(.1,(w-.235)*.55);
      return [s*(w-.214-inset*(1-.49*t)),h+.054,z];
    });
    line([7,8,9,10,11,12,13,14].map(i=>{
      const [z,w,h]=stations[i];
      return [s*.92*w,h+.19,z];
    }));
    for(const i of [7,9,11,13]){
      const [z,w,h]=stations[i];
      rail([s*.91*w,h,z],[s*.92*w,h+.19,z],.011);
      pad(trim,silver,s*.91*w,h+.009,z,.053,.019,.084);
    }
  }
  rail([-.022,1.11,2.8],[.022,1.11,2.8]);
  pad(trim,silver,0,.956,2.64,.111,.063,.151);
  // Port (+X looking forward along +Z) and starboard lenses.
  for(const s of sides)pad(gel,s>0?0xdd2b21:0x00b469,s*.045,.964,2.64,.033,.036,.089,.014);
  // Stern coaming, bathing steps and folding boarding ladder.
  pad(gel,white,0,.405,-2.681,1.72,.468,.237,.06);
  for(const s of sides){
    pad(gel,white,s*.625,.257,-2.936,.538,.101,.402,.074);
    for(let k=0;k<5;k++)pad(soft,teak,s*(.432+.095*k),.31,-2.94,.09,.017,.32,.017);
    for(const x of [.417,.822]){
      rail([s*x,.073,-2.795],[s*x,.215,-3.082],.019);
      pad(trim,silver,s*x,.088,-2.812,.084,.093,.027,.014);
    }
    pad(trim,silver,s*.628,.646,-2.666,.075,.016,.185);
    line([[s*.628,.651,-2.707],[s*.628,.68,-2.707],[s*.628,.68,-2.625],[s*.628,.651,-2.625]],.012);
  }
  // Fold the ladder onto the swim platform while underway.
  for(const x of [.517,.75])line([[x,.34,-2.88],[x,.34,-3.137],[x,.39,-3.137],[x,.39,-2.84]],.017);
  for(const z of [-3.089,-2.889])rail([.517,.39,z],[.75,.39,z],.024);
  // Upholstered stern seats, side pockets and grab handles.
  pad(gel,white,0,.328,-2.082,1.61,.3,.666,.058);
  pad(soft,rubber,0,.481,-2.094,1.62,.041,.641,.042);
  for(const x of [-.526,0,.526]){
    pad(soft,white,x,.554,-2.082,.515,.14,.578,.055);
    pad(soft,white,x,.693,-2.394,.523,.415,.164,.062,-.14);
    pad(soft,leather,x,.741,-2.314,.431,.223,.043,.018,-.14);
    strip(soft,leather,12,(i,j)=>{
      const u=i/6-1,h=.815-.032*u*u+(j-.5)*(.075-.047*u*u);
      return [x+.214*u,h,-2.482-.141*(h-.69),.76+.24*j];
    });
  }
  // Rescue ring on the aft rail. A second torus follows the slack in
  // the grab line, with four bindings and two retaining hooks.
  const safety=0xff650c;
  function lifering(angle,section,radius,tube){
    const r=radius+tube*Math.cos(section);
    return [-.504+r*Math.cos(angle),.891+r*Math.sin(angle),
      -2.583+.031*Math.sin(angle)+tube*Math.sin(section)];
  }
  for(let k=0;k<4;k++){
    const a=k*Math.PI/2+.24;
    grid(soft,safety,12,10,(i,j)=>lifering(a+i*Math.PI/24,j*Math.PI/5,.205,.048));
    grid(soft,white,4,10,(i,j)=>lifering(a+.077*(i-2),j*Math.PI/5,.205,.05));
    grid(soft,white,14,6,(i,j)=>{
      const theta=i*Math.PI/28;
      return lifering(a+theta,j*Math.PI/3,.256+.02*Math.sin(2*theta),.005);
    });
  }
  for(const x of [-.665,-.343])line([[x,.631,-2.55],[x,.721,-2.55],[x,.721,-2.639],[x,.778,-2.639]],.012);
  for(const s of sides){
    pad(soft,white,s*.857,.535,-.793,.09,.184,2.32,.04);
    pad(soft,leather,s*.816,.539,-.79,.018,.062,2.179,.008);
    line([[s*.946,.614,-1.89],[s*.949,.727,-1.822],[s*.971,.73,-1.217],[s*.972,.611,-1.172]]);
    for(const i of [2,6,9]){
      const [z,w,h]=stations[i],x=s*(w-.075);
      rail([x,h,z],[x,h+.044,z],.025);
      rail([x,h+.044,z-.096],[x,h+.044,z+.096],.016);
    }
    // Suspended vinyl fender, capped ends and lanyard.
    const x=s*1.042;
    pipe(soft,ink,[s*.908,.665,-2.26],[x,.557,-2.26],.009,5);
    loft(soft,white,x,.36,-2.26,[
      [-.194,0,0,.47],[-.167,.052,.052,.73],[-.126,.067,.067,.85],[.126,.067,.067],
      [.167,.052,.052],[.194,0,0],
    ],.075);
    for(const y of [.196,.525])pipe(soft,navy,[x,y-.017,-2.26],[x,y+.017,-2.26],.061,10);
    // Pedestal bucket seats.
    const cx=s*.432;
    pipe(soft,ink,[cx,.177,-.649],[cx,.192,-.649],.196,14);
    pipe(trim,silver,[cx,.185,-.649],[cx,.53,-.649],.061,12);
    pad(soft,navy,cx,.528,-.638,.556,.071,.524,.105);
    pad(soft,white,cx,.611,-.611,.58,.161,.526,.104);
    pad(soft,white,cx,.825,-.897,.579,.598,.17,.078,-.16);
    pad(soft,leather,cx,.818,-.818,.455,.379,.046,.023,-.16);
    pad(soft,leather,cx,1.033,-.999,.508,.139,.081,.036,-.16);
    // The map pockets sag slightly in the middle and sit flush at the edge.
    function pocket(u,h){
      return [cx+.21*u,h,-.991-.16*(h-.825)-.027*(1.-u*u),.47+.48*(h-.67)/.16];
    }
    strip(soft,navy,14,(i,j)=>{
      const u=i/7-1;
      return pocket(u,j ? .833-.048*(1-u*u) : .664+.026*u*u);
    });
    strip(soft,leather,14,(i,j)=>{
      const u=i/7-1;
      return pocket(u,.833-.048*(1-u*u)+j*.014);
    });
    for(const j of sides)pad(soft,white,cx+j*.242,.709,-.687,.112,.166,.389,.05,.13);
    line([[cx-.166,.87,-.997],[cx-.145,.865,-1.04],[cx+.145,.865,-1.04],[cx+.166,.87,-.997]],.012);
  }
  // Moulded consoles with centre walk-through and wrap-around windscreen.
  pad(gel,white,0,.462,1.233,1.494,.583,.275,.055);
  pad(gel,white,0,.754,1.165,1.423,.099,.23,.043);
  pad(gel,navy,0,.84,1.154,1.173,.132,.061,.027);
  for(const s of sides){
    pad(gel,white,s*.505,.503,.624,.631,.668,.908,.105);
    pad(soft,ink,s*.505,.826,.645,.656,.134,.987,.081);
    pad(soft,navy,s*.505,.888,.616,.639,.069,.94,.06);
    const base=[[0,.907,1.156],[s*.46,.907,1.117],[s*.726,.881,.958],[s*.863,.779,.603],[s*.939,.637,-.162]];
    const top=[[0,1.306,.746],[s*.424,1.304,.709],[s*.678,1.279,.551],[s*.826,1.204,.33],[s*.939,.687,-.162]];
    strip(glass,0x468099,4,(i,t)=>t?top[i]:base[i]);
    line(base,.019);line(top,.018);
    rail(base[1],top[1],.012);rail(base[3],top[3],.019);
    pad(trim,silver,s*.84,.681,.073,.117,.11,.152,.025);
    pad(trim,silver,s*.835,.755,.073,.142,.059,.175,.023);
  }
  // Throttle, navigation display and instruments.
  pad(soft,rubber,-.432,.948,.344,.373,.201,.117,.052,.29);
  pad(gel,0x39657a,-.432,.958,.288,.308,.136,.013,.006,.29);
  for(const s of sides)pad(gel,0xb8eceb,-.432+s*.119,.954,.276,.017,.067,.006,.003,.29);
  pad(gel,0xaec385,-.452,.972,.284,.138,.025,.007,.002,.29);
  for(const x of [-.61,-.277]){
    pipe(trim,silver,[x,.807,.168],[x,.807,.14],.053,18);
    pipe(gel,ink,[x,.807,.142],[x,.807,.13],.046,18);
    rail([x,.807,.127],[x+(x<-.4 ? .017 : -.024),.834,.127],.004);
  }
  rail([-.742,.86,.216],[-.742,.981,.156],.016);
  pad(soft,ink,-.742,.982,.153,.088,.085,.076,.035);
  pad(soft,rubber,.505,.554,.165,.457,.279,.019,.019);
  pad(gel,white,.505,.554,.153,.44,.26,.021,.012);
  pad(trim,silver,.505,.624,.136,.092,.03,.036);
  const axle=[-.438,.805,-.063];
  pipe(soft,ink,[-.438,.68,.193],axle,.047,12);
  function wheel(i,j){
    const theta=i*Math.PI/12,phi=j*Math.PI/4;
    const r=.168+.016*Math.cos(phi),y=r*Math.cos(theta),z=.016*Math.sin(phi);
    return [axle[0]+r*Math.sin(theta),axle[1]+.921*y-.389*z,axle[2]+.389*y+.921*z];
  }
  grid(soft,ink,24,8,wheel);
  for(const i of [4,12,20])rail(axle,wheel(i,4),.012);
  rail(axle,[-.438,.819,-.097],.045);
  // Outboard, articulated mounting bracket, intake vents and lower leg.
  pad(soft,ink,0,.364,-2.86,.544,.471,.18,.043);
  for(const s of sides){
    pipe(gel,rubber,[s*.173,.146,-2.914],[s*.173,.374,-3.118],.059,10);
    pipe(trim,silver,[s*.173,.146,-2.914],[s*.173,.238,-2.99],.064,10);
  }
  loft(gel,rubber,0,0,-3.047,[
    [-.478,0,0],[-.445,.061,.16],[-.11,.102,.164],[.135,.121,.189],
    [.226,.182,.234],[.343,.215,.257],[.356,0,0],
  ],.088);
  pad(gel,ink,0,-.362,-3.087,.442,.043,.543,.056);
  loft(gel,0x162638,0,.563,-3.032,[
    [-.328,0,0,.45],[-.294,.211,.242,.55],[-.254,.247,.3,.78],[-.082,.262,.315,.9],
    [.141,.269,.304],[.223,.232,.262,1,.047],[.262,.157,.194,1,.055],[.267,0,0,1,.055],
  ],.123);
  pad(soft,rubber,0,.343,-3.033,.519,.031,.629,.114);
  for(const s of sides){
    pad(gel,brass,s*.264,.577,-3.026,.018,.037,.382,.008,-.15);
    pad(trim,silver,s*.267,.62,-3.03,.015,.015,.377,.006,-.15);
  }
  pad(soft,ink,0,.634,-3.345,.294,.099,.022,.011);
  for(let i=0;i<4;i++)pad(gel,0x445462,0,.597+i*.024,-3.362,.272,.009,.018,.004);
  // Slanted 90 decal on the motor cover, viewed from the stern (-Z).
  const decal=(x,y)=>[x-.26*(y-.49),y,-3.349+.06*(y-.49)];
  for(const s of sides)strip(gel,white,24,(i,j)=>{
    const a=2*Math.PI*i/24;
    return decal(s*.049+(.04-.017*j)*Math.cos(a),
      (s>0 ? .514 : .493)+((s>0 ? .037 : .058)-.017*j)*Math.sin(a));
  });
  strip(gel,white,12,(i,j)=>{
    const t=i/12,r=.078-.017*j;
    return decal(.087-r*Math.cos(1.33*t),.511-r*Math.sin(1.33*t));
  });
  pad(gel,brass,0,.402,-3.345,.228,.009,.009,.004);
  addPilot({soft,trim,pad,pipe,grid,strip});
  for(const group of [gel,soft,trim,glass]){
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(group.position,3));
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(group.color,3));
    geometry.setAttribute('finish',new THREE.Float32BufferAttribute(group.finish,2));
    geometry.setIndex(group.index);
    geometry.computeVertexNormals();
    mesh.add(new THREE.Mesh(geometry,group.material));
    if(group!==glass)shadow.add(geometry);
  }
  let disposed=false;
  function update(renderer,eye){
    if(!ocean)renderer.getDrawingBufferSize(uniforms.size.value);
    shadow.update(renderer,mesh,uniforms.sun.value);
    uniforms.lampDepth.value=shadow.depth;
    uniforms.hasShadow.value=true;
    if(eye)mirror.update(renderer,mesh,eye,uniforms);
  }
  return {mesh,shadow,mirror,sections,update,dispose(){
    if(disposed)return;
    disposed=true;
    shadow.dispose();
    mirror.dispose();
    sections?.dispose();
    for(const part of mesh.children){part.geometry.dispose();part.material.dispose();}
  }};
}
