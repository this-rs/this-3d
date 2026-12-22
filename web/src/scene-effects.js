import {
  AdditiveBlending,BackSide,BoxGeometry,BufferAttribute,BufferGeometry,CanvasTexture,Color,DoubleSide,Group,
  Matrix4,Mesh,NormalBlending,PlaneGeometry,Points,Quaternion,ShaderMaterial,SRGBColorSpace,Vector3,Vector4,
} from 'three';
import {allocateParticleQuota,normalizeParticles,fillParticles,parseColor,rand,TrailHistory} from './scene-effects-sim.js';

// Renders the root `effects` list of a scene v2 document. Everything is
// procedural (no textures to fetch, no new dependency). State is a pure
// function of (document, time), so `update(t)` is deterministic.
const toColor=v=>{const [r,g,b]=parseColor(v);return new Color().setRGB(r,g,b,SRGBColorSpace)};
const blendOf=b=>b==='additive'?AdditiveBlending:NormalBlending;
const GLSL_NOISE=`
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vnoise(p);p*=2.03;a*=.5;}return s;}`;
// Shape mask in [0,1] for a unit quad coordinate q in [-1,1]^2. kind: 0 disc 1 star 2 smoke 3 ring 4 cross 5 arrow 6 splat 7 soft
const GLSL_SHAPE=GLSL_NOISE+`
float shape(int kind,vec2 q,float seed){
  float r=length(q);
  if(kind==0)return 1.-smoothstep(.85,1.,r);
  if(kind==1){float a=atan(q.y,q.x);float rr=.35+.65*pow(abs(cos(a*2.5)),2.);return 1.-smoothstep(rr*.9,rr,r);}
  if(kind==2){float n=fbm(q*2.5+seed*7.);return smoothstep(1.,.2,r+.45*(n-.5)*2.)*smoothstep(1.,.6,r);}
  if(kind==3)return smoothstep(.55,.7,r)*(1.-smoothstep(.85,1.,r));
  if(kind==4){float w=.18;return max(1.-smoothstep(w,w*1.4,abs(q.x)),1.-smoothstep(w,w*1.4,abs(q.y)))*step(r,1.);}
  if(kind==5){float tri=step(abs(q.x),(.9-q.y)*.5)*step(0.,q.y+.1)*step(q.y,.9);float stem=step(abs(q.x),.14)*step(-.9,q.y)*step(q.y,.0);return max(tri,stem);}
  if(kind==6){float n=fbm(q*3.+seed*13.);return 1.-smoothstep(.55,.95,r+.5*(n-.5));}
  return pow(1.-smoothstep(0.,1.,r),1.5);
}`;
const KIND={disc:0,star:1,smoke:2,ring:3,cross:4,arrow:5,splat:6,soft:7};

function particles(spec,{sim=normalizeParticles(spec)}){
  const s=sim,n=s.count;
  const pos=new Float32Array(3*n),col=new Float32Array(4*n),size=new Float32Array(n);
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(pos,3).setUsage(35048));
  g.setAttribute('aColor',new BufferAttribute(col,4).setUsage(35048));
  g.setAttribute('aSize',new BufferAttribute(size,1).setUsage(35048));
  const uploads=[g.attributes.position,g.attributes.aColor,g.attributes.aSize];
  const m=new ShaderMaterial({transparent:true,depthWrite:false,blending:blendOf(s.blend),
    uniforms:{uScale:{value:500},uKind:{value:KIND[s.sprite]},uSeed:{value:(s.seed%1024)/1024}},
    vertexShader:`attribute vec4 aColor;attribute float aSize;uniform float uScale;varying vec4 vC;
      void main(){vC=aColor;vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;
      gl_PointSize=aSize*uScale/(projectionMatrix[3][3]>.5?1.:max(-mv.z,1e-3));}`,
    fragmentShader:GLSL_SHAPE+`uniform int uKind;uniform float uSeed;varying vec4 vC;
      void main(){float m=shape(uKind,gl_PointCoord*2.-1.,uSeed+vC.r);float a=m*vC.a;if(a<.003)discard;
      gl_FragColor=vec4(vC.rgb,a);}`});
  const o=new Points(g,m);o.frustumCulled=false;g.setDrawRange(0,0);
  return {object:o,geometries:[g],materials:[m],
    update(t,ctx){
      m.uniforms.uScale.value=ctx.pointScale;
      const live=fillParticles(s,t,pos,col,size);
      g.setDrawRange(0,live);
      if(live===0)return;
      // The simulator writes a packed live prefix. No draw reads its unused tail.
      for(const attribute of uploads){
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0,live*attribute.itemSize);
        attribute.needsUpdate=true;
      }
    }};
}

function decal(spec){
  const [w,h]=spec.size,n=new Vector3(...(spec.normal??[0,1,0])).normalize();
  const g=new PlaneGeometry(w,h);
  const m=new ShaderMaterial({transparent:true,depthWrite:false,blending:blendOf(spec.blend??'normal'),side:DoubleSide,
    polygonOffset:true,polygonOffsetFactor:-4,polygonOffsetUnits:-4,
    uniforms:{uColor:{value:toColor(spec.color??'#ffffff')},uOpacity:{value:spec.opacity??1},
      uKind:{value:KIND[spec.pattern??'soft']},uSeed:{value:(spec.seed??0)%1024/1024}},
    vertexShader:'varying vec2 vQ;void main(){vQ=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:GLSL_SHAPE+`uniform vec3 uColor;uniform float uOpacity;uniform int uKind;uniform float uSeed;varying vec2 vQ;
      void main(){float a=shape(uKind,vQ,uSeed)*uOpacity;if(a<.003)discard;gl_FragColor=vec4(uColor,a);}`});
  const o=new Mesh(g,m);
  o.quaternion.setFromUnitVectors(new Vector3(0,0,1),n);
  o.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0,0,1),(spec.rotation??0)*Math.PI/180));
  o.position.fromArray(spec.position??[0,0,0]).addScaledVector(n,.003);
  return {object:o,geometries:[g],materials:[m]};
}

function textTexture(text,color){
  if(typeof document==='undefined')return null;
  const c=document.createElement('canvas');c.width=512;c.height=128;
  const x=c.getContext('2d');if(!x)return null;
  x.font='bold 64px sans-serif';x.textAlign='center';x.textBaseline='middle';
  x.fillStyle='#'+color.getHexString(SRGBColorSpace);x.fillText(text,256,64,500);
  const t=new CanvasTexture(c);t.colorSpace=SRGBColorSpace;return t;
}
function billboard(spec){
  const textual=spec.text!==undefined,s=spec.size??1,col=toColor(spec.color??'#ffffff');
  const tex=textual?textTexture(spec.text,col):null;
  const g=new PlaneGeometry(textual?4:1,1);
  const m=new ShaderMaterial({transparent:true,depthWrite:false,blending:blendOf(spec.blend??'normal'),
    uniforms:{uColor:{value:col},uOpacity:{value:spec.opacity??1},uMap:{value:tex},uKind:{value:KIND[spec.icon??'disc']},
      uScale:{value:s}},
    vertexShader:`uniform float uScale;varying vec2 vQ;varying vec2 vUv;void main(){vUv=uv;vQ=uv*2.-1.;
      vec3 sc=vec3(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz),1.);
      vec4 mv=modelViewMatrix*vec4(0.,0.,0.,1.);mv.xy+=position.xy*sc.xy*uScale;gl_Position=projectionMatrix*mv;}`,
    fragmentShader:GLSL_SHAPE+`uniform vec3 uColor;uniform float uOpacity;uniform int uKind;uniform sampler2D uMap;varying vec2 vQ;varying vec2 vUv;
      void main(){float a=${tex?'texture2D(uMap,vUv).a':'shape(uKind,vQ,0.)'}*uOpacity;if(a<.003)discard;gl_FragColor=vec4(uColor,a);}`});
  const o=new Mesh(g,m);o.position.fromArray(spec.position??[0,0,0]);o.frustumCulled=false;
  return {object:o,geometries:[g],materials:[m],textures:tex?[tex]:[]};
}

function trail(spec,ctx){
  const n=spec.segments??32,hist=new TrailHistory(n,spec.duration??1);
  const pos=new Float32Array(6*n),alpha=new Float32Array(2*n),idx=[];
  for(let i=0;i<n-1;i++)idx.push(2*i,2*i+1,2*i+2,2*i+1,2*i+3,2*i+2);
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(pos,3).setUsage(35048));
  g.setAttribute('aAlpha',new BufferAttribute(alpha,1).setUsage(35048));
  g.setIndex(idx);g.setDrawRange(0,0);
  const m=new ShaderMaterial({transparent:true,depthWrite:false,side:DoubleSide,blending:blendOf(spec.blend??'additive'),
    uniforms:{uColor:{value:toColor(spec.color??'#ffffff')},uOpacity:{value:spec.opacity??1}},
    vertexShader:'attribute float aAlpha;varying float vA;void main(){vA=aAlpha;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}',
    fragmentShader:'uniform vec3 uColor;uniform float uOpacity;varying float vA;void main(){gl_FragColor=vec4(uColor,vA*uOpacity);}'});
  const o=new Mesh(g,m);o.frustumCulled=false;o.matrixAutoUpdate=false;
  const p=new Vector3(),dir=new Vector3(),view=new Vector3(),side=new Vector3(),w=(spec.width??.1)/2;
  return {object:o,world:true,geometries:[g],materials:[m],history:hist,
    update(t,c){
      c.target.getWorldPosition(p);hist.push(t,p.x,p.y,p.z);
      const pts=hist.points;
      if(pts.length<2){g.setDrawRange(0,0);return;}
      for(let i=0;i<pts.length;i++){
        const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)];
        dir.set(b.x-a.x,b.y-a.y,b.z-a.z);
        view.set(c.camera.position.x-pts[i].x,c.camera.position.y-pts[i].y,c.camera.position.z-pts[i].z);
        side.crossVectors(dir,view);
        side.length()>1e-9?side.normalize():side.set(0,1,0);
        const life=1-(t-pts[i].t)/hist.duration,taper=Math.max(0,Math.min(1,life));
        const ww=w*taper;
        pos.set([pts[i].x-side.x*ww,pts[i].y-side.y*ww,pts[i].z-side.z*ww,pts[i].x+side.x*ww,pts[i].y+side.y*ww,pts[i].z+side.z*ww],6*i);
        alpha[2*i]=alpha[2*i+1]=taper;
      }
      g.setDrawRange(0,6*(pts.length-1));
      g.attributes.position.needsUpdate=g.attributes.aAlpha.needsUpdate=true;
    }};
}

function water(spec){
  const [w,d]=spec.size??[20,20],seg=spec.segments??64,seed=spec.seed??0;
  const g=new PlaneGeometry(w,d,seg,seg).rotateX(-Math.PI/2);
  const len=spec.waveLength??4,wind=(spec.windDirection??0)*Math.PI/180;
  // Three fixed wave trains, spread around the wind direction by the seed.
  const waves=[0,1,2].map(i=>{
    const a=wind+(rand(seed,i,1)-.5)*1.2,k=2*Math.PI/(len*(1-.28*i));
    return {x:Math.cos(a)*k,z:Math.sin(a)*k,amp:(spec.waveHeight??.2)*(1-.3*i)/(1+i),phase:rand(seed,i,2)*Math.PI*2};
  });
  const wv=waves.map(q=>[q.x,q.z,q.amp,q.phase]);
  const m=new ShaderMaterial({transparent:true,depthWrite:false,
    uniforms:{uTime:{value:0},uSpeed:{value:spec.waveSpeed??1},uColor:{value:toColor(spec.color??'#1e6f8f')},uAbs:{value:toColor(spec.absorptionColor??'#0a3a4a')},
      uSky:{value:toColor(spec.skyColor??'#8fb8e8')},uHorizon:{value:toColor(spec.horizonColor??'#dbe9f5')},
      uWaves:{value:wv.map(q=>new Vector4(...q))},uDepth:{value:spec.depth??2},uOpacity:{value:spec.opacity??.85},uFoam:{value:spec.foam??.4},uHeight:{value:spec.waveHeight??.2}},
    vertexShader:`uniform float uTime;uniform float uSpeed;uniform vec4 uWaves[3];varying vec3 vN;varying vec3 vW;varying float vH;
    void main(){vec3 p=position;float h=0.;vec2 gr=vec2(0.);
      for(int i=0;i<3;i++){vec4 q=uWaves[i];float ph=dot(q.xy,p.xz)+uTime*uSpeed*sqrt(9.81*length(q.xy))+q.w;
        h+=q.z*sin(ph);gr+=q.z*cos(ph)*q.xy;}
      p.y+=h;vH=h;vN=normalize(mat3(modelMatrix)*vec3(-gr.x,1.,-gr.y));
      vec4 wp=modelMatrix*vec4(p,1.);vW=wp.xyz;gl_Position=projectionMatrix*viewMatrix*wp;}`,
    fragmentShader:GLSL_NOISE+`uniform vec3 uColor,uAbs,uSky,uHorizon;uniform float uDepth,uOpacity,uFoam,uHeight,uTime;
    varying vec3 vN;varying vec3 vW;varying float vH;
    void main(){vec3 n=normalize(vN),v=normalize(cameraPosition-vW);float c=max(dot(n,v),.02);
      vec3 r=reflect(-v,n);vec3 sky=mix(uHorizon,uSky,clamp(r.y,0.,1.));
      float f=.02+.98*pow(1.-c,5.);
      // Beer-Lambert through a slab of uDepth metres; colour channels attenuate towards uAbs.
      float path=uDepth/c;vec3 T=exp(-(vec3(1.)-uAbs)*path*.35);
      vec3 body=mix(uAbs,uColor,T);
      float crest=smoothstep(.55,1.,vH/max(uHeight,1e-4)*.5+.5);
      float foam=uFoam*crest*smoothstep(.35,.7,fbm(vW.xz*3.+uTime*.2));
      vec3 col=mix(body,sky,f)+vec3(foam);
      float a=clamp(mix(uOpacity*(1.-.6*T.g),1.,f)+foam,0.,1.);
      gl_FragColor=vec4(col,a);}`});
  const o=new Mesh(g,m);o.position.fromArray(spec.position??[0,0,0]);o.frustumCulled=false;
  return {object:o,geometries:[g],materials:[m],update(t){m.uniforms.uTime.value=t;}};
}

function volume(spec){
  const [sx,sy,sz]=spec.size??[4,4,4],g=new BoxGeometry(sx,sy,sz);
  const l=new Vector3(...(spec.lightDirection??[0,-1,0])).normalize();
  const m=new ShaderMaterial({transparent:true,depthWrite:false,side:BackSide,
    uniforms:{uColor:{value:toColor(spec.color??'#ffffff')},uDensity:{value:spec.density??.5},uNoise:{value:spec.noise??.5},
      uShafts:{value:spec.shafts??0},uLight:{value:l},uHalf:{value:new Vector3(sx,sy,sz).multiplyScalar(.5)},
      uInv:{value:new Matrix4()},uTime:{value:0},uSeed:{value:(spec.seed??0)%1024}},
    vertexShader:'varying vec3 vL;void main(){vL=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:GLSL_NOISE+`uniform vec3 uColor,uHalf,uLight;uniform float uDensity,uNoise,uShafts,uTime,uSeed;uniform mat4 uInv;varying vec3 vL;
      void main(){vec3 ro=(uInv*vec4(cameraPosition,1.)).xyz;vec3 rd=vL-ro;float L=length(rd);rd/=L;
        vec3 inv=1./rd,t0=(-uHalf-ro)*inv,t1=(uHalf-ro)*inv;vec3 tn=min(t0,t1),tf=max(t0,t1);
        float a=max(max(max(tn.x,tn.y),tn.z),0.),b=min(min(tf.x,tf.y),tf.z);if(b<=a)discard;
        float sum=0.;float dt=(b-a)/24.;
        float fw=pow(max(dot(rd,-uLight),0.),3.);
        for(int i=0;i<24;i++){vec3 p=ro+rd*(a+(float(i)+.5)*dt);
          float n=1.+uNoise*(fbm(p.xz*.8+p.y*.3+uSeed+uTime*.05)*2.-1.);
          float sh=1.+uShafts*3.*fw*vnoise(vec2(dot(p,cross(uLight,vec3(0,0,1)))*2.5,dot(p,cross(uLight,vec3(1,0,0)))*2.5));
          sum+=max(n,0.)*sh*uDensity*dt;}
        float al=1.-exp(-sum);gl_FragColor=vec4(uColor,al);}`});
  const o=new Mesh(g,m);o.position.fromArray(spec.position??[0,0,0]);o.frustumCulled=false;
  const inv=new Matrix4();
  return {object:o,geometries:[g],materials:[m],update(t){
    o.updateWorldMatrix(true,false);m.uniforms.uInv.value.copy(inv.copy(o.matrixWorld).invert());m.uniforms.uTime.value=t;}};
}

function glow(spec,ctx){
  let src=null;ctx.target.traverse(c=>{if(!src&&c.isMesh)src=c;});
  if(!src)return null;
  const m=new ShaderMaterial({transparent:true,depthWrite:false,blending:AdditiveBlending,
    uniforms:{uColor:{value:toColor(spec.color??'#66ccff')},uI:{value:spec.intensity??1},uP:{value:spec.power??2}},
    vertexShader:'varying vec3 vN;varying vec3 vV;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=-mv.xyz;gl_Position=projectionMatrix*mv;}',
    fragmentShader:'uniform vec3 uColor;uniform float uI,uP;varying vec3 vN;varying vec3 vV;void main(){float f=pow(1.-abs(dot(normalize(vN),normalize(vV))),uP)*uI;gl_FragColor=vec4(uColor*f,clamp(f,0.,1.));}'});
  const o=new Mesh(src.geometry,m);o.scale.setScalar(spec.scale??1.08);o.raycast=()=>{};
  return {object:o,geometries:[],materials:[m],host:src};
}

const BUILD={particles,decals:decal,billboards:billboard,trails:trail,water,volume,glow};

/**
 * Builds every effect of `effects` under `scene`/`objects` (node visuals by ID).
 * `update(time,camera,{viewportHeight})` advances to an explicit time in seconds.
 * With `maxParticles`, the enabled emitters share that many: by priority, then
 * by ID; one that gets less emits more slowly, one that gets nothing is empty.
 */
export function createSceneEffects(effects,objects,scene,{maxParticles}={}){
  const emitters=effects.filter(e=>e.kind==='particles'&&e.enabled!==false).map(e=>({id:e.id,sim:normalizeParticles(e),priority:e.priority}));
  const shares=maxParticles===undefined?undefined:new Map(allocateParticleQuota(emitters,{maxParticles}).map(row=>[row.id,row]));
  const root=new Group();root.name='effects';scene.add(root);
  const items=[],byId=new Map();let disposed=false;
  for(const spec of effects){
    const target=spec.attach?objects.get(spec.attach):undefined;
    const item=BUILD[spec.kind](spec,{target,sim:shares?.get(spec.id)?.sim});
    if(!item)continue;
    item.spec=spec;item.target=target;
    item.object.name=spec.id;item.object.visible=spec.enabled!==false;
    const host=item.host??(!item.world&&target?target:root);
    host.add(item.object);
    items.push(item);byId.set(spec.id,item.object);
  }
  const pointScale=(camera,h)=>camera.isOrthographicCamera?h/(camera.top-camera.bottom)*camera.zoom:h*.5*camera.projectionMatrix.elements[5];
  return {object:root,objects:byId,
    // What each emitter asked for and was given; absent when the scene declares no limit.
    ...(shares?{quota:[...shares.values()].map(({id,requested,granted})=>({id,requested,granted}))}:{}),
    update(time,camera,{viewportHeight=720}={}){
      if(disposed)return;
      for(const it of items){
        if(!it.object.visible||!it.update)continue;
        it.update(time,{camera,target:it.target,pointScale:pointScale(camera,viewportHeight)});
      }
    },
    dispose(){
      if(disposed)return;disposed=true;
      for(const it of items){
        it.object.removeFromParent();
        for(const x of [...it.geometries,...it.materials,...(it.textures??[])])x.dispose();
      }
      root.removeFromParent();items.length=0;byId.clear();
    }};
}
