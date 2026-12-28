import {pelletFieldGLSL} from './hail-light.js';
import {airScattering,bulkAir} from './hail-lens.js';

const materials=['rock','ice','soil','sand','snow','vegetation','water'];
const clamp=x=>Math.max(0,Math.min(1,x));

// World units are incident radii. Keep all ballistic calculations in
// SI until projection, using the same clock and azimuths as the section.
export function impactPose({body,hit,time,material,progress,wetness=0}){
  const radius=body.diameter/2;
  const depth=hit.indentation+hit.compression;
  const duration=2*depth/body.speed;
  const phase=progress===undefined?clamp(time/Math.max(1e-8,duration)):clamp((progress-.2)/.1);
  const load=phase*(2-phase),t=Math.max(0,time-duration);
  const water=material==='water',liquid=!body.ice;
  const separation=clamp(t/Math.min(.006,body.diameter/Math.max(.01,hit.rebound+hit.fragmentSpeed)));
  const ice=Math.cbrt(Math.max(0,1-3*hit.waterMass/(4000*Math.PI*radius**3)));
  const core=liquid?1:1+separation*(ice*Math.cbrt(1-hit.fracture)-1);
  const compression=hit.compression*load*(1-clamp(t/Math.max(1e-8,duration)))/body.diameter;
  const indentation=load*hit.indentation/radius;
  const rise=v=>Math.max(0,v*t-4.905*t*t)/radius;
  const fall=Math.max(0,-time)*body.speed/radius;
  const sink=water?Math.min(4,Math.log1p(body.speed*t/radius)):0;
  const collapse=liquid&&!water?clamp(body.speed*t/(2*radius)):0;
  const aspect=(1-compression)*(1-.91*collapse);
  const pieces=new Float32Array(28);
  const height=core*aspect+fall+rise(hit.rebound)-indentation-sink;
  pieces.set([0,height,0,core]);
  let across=0,top=Math.max(1.9,height*.9208+core),bottom=-1.;
  for(let i=0;i<hit.fragments;i++){
    const angle=7.3+i*2.399963,lift=.53+.26*Math.sin(2.1*angle);
    const v=hit.fragmentSpeed*lift;
    const run=hit.fragmentSpeed*Math.sqrt(1-lift*lift)*Math.min(t,2*v/9.81)/radius;
    const size=ice*Math.cbrt(hit.fracture/hit.fragments)*separation;
    const x=run*Math.cos(angle),y=size+rise(v),z=-run*Math.sin(angle);
    pieces.set([x,y,z,size],4*(i+1));
    across=Math.max(across,Math.abs(x)+size);
    top=Math.max(top,.9208*y-.39*z+size);
    bottom=Math.min(bottom,.9208*y-.39*z-size);
  }
  if(water&&t>.0016){
    // Six representative jets shed from the lip, damped as the
    // cavity closes. Their scale follows the incident kinetic energy.
    const u=t-.0016;
    for(let i=0;i<6;i++){
      const a=i*2.399963;
      const run=1.18+.055*body.speed*u/radius;
      const y=.52+(.104+.021*Math.cos(a*4))*body.speed*u/radius-4.905*u*u/radius;
      const r=(.083+.033*Math.sin(a*2))*clamp(1150*u);
      pieces.set([run*Math.cos(a),y,run*Math.sin(a),r],4*(i+1));
      top=Math.max(top,.9208*y-.39*run*Math.sin(a)+r);
      across=Math.max(across,run+r);
    }
  }
  const film=liquid?1:clamp(18*body.water/(body.ice+body.water))*(1-.84*separation);
  const width=Math.max(6.1,2.02*(top-bottom),2.4*across);
  const focus=.5*(top+bottom)+.12;
  return {pieces,aspect,indentation,width,focus,film,radius,liquid,load,t,wetness:clamp(wetness)};
}

const vertex=`#version 300 es
void main(){
  gl_Position=vec4(vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.,0.,1.);
}`;

const fragment=`#version 300 es
precision highp float;
precision highp int;
uniform vec2 size;
uniform vec4 pieces[7];
uniform int material;
uniform float span,focus,aspect,indent,age,roughness,film,wetness,fracture,metres;
uniform bool liquid;
out vec4 colour;
${pelletFieldGLSL}
const vec3 light=vec3(-.633,.737,-.237);
const vec3 view=vec3(0.,-.390,-.9208);
const vec3 seed=vec3(1.47,6.26,3.54);
const vec3 up=vec3(0.,1.,0.);
float sat(float v){return clamp(v,0.,1.);}
float sq(float v){return v*v;}
float hash(vec2 p){
  vec3 a=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
float noise2(vec2 p){
  vec2 i=floor(p),u=fract(p);
  u=u*u*(3.-2.*u);
  return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);
}
vec3 sky(vec3 r){
  float horizon=smoothstep(-.19,.25,r.y);
  vec3 dome=mix(vec3(.022,.035,.041),vec3(.29,.50,.66),horizon);
  dome+=vec3(.85,.96,1.)*pow(max(0.,dot(r,light)),12.);
  dome+=vec3(6.,5.3,4.)*pow(max(0.,dot(r,light)),170.);
  return dome+vec3(.58,.8,.99)*pow(max(0.,dot(r,vec3(.90,.3,-.31))),21.);
}
float fresnel(float c,float index){
  float f=sq((index-1.)/(index+1.));
  return f+(1.-f)*pow(1.-sat(c),5.);
}
float blade(vec2 p){
  return fract(.71*p.x+.27*p.y+.09*sin(1.4*p.y)+.03*sin(5.*p.x))-.5;
}
float imprint(vec2 p){
  if(material==6){
    float r=length(p);
    float t=age*1000.;
    float wave=.085*sin(4.8*r-.43*t)*exp(-sq((r-1.-.067*t)/1.1));
    float theta=atan(p.y,p.x);
    float lip=1.11+.074*t+.06*sin(5.*theta);
    float fingers=.5+.5*sin(11.*theta+1.35*sin(5.*theta));
    return smoothstep(0.,2.8,t)*(wave+exp(-.102*t)*
      (exp(-sq((r-lip)/.26))*(.75+.76*fingers)-.65*exp(-r*r)));
  }
  float r=length(p);
  float hole=1.-smoothstep(.42,1.34,r);
  return indent*(.088*exp(-sq((r-1.23)/.25))-hole);
}
float textureHeight(vec2 p){
  if(material==6)return imprint(p)+.027*noise2(1.6*p);
  float grain=noise2(13.7*p)-.5;
  float clump=noise2(4.5*p+.21*grain)-.5;
  float broad=noise2(1.43*p+.27*clump)-.5;
  float h=.061*grain+.12*clump+.23*broad;
  if(material==1)h*=.058;
  if(material==2)h*=1.6;
  if(material==3)h=.095*grain+.048*clump+.034*broad;
  if(material==4)h*=.72;
  if(material==5){
    float x=abs(blade(p));
    h=.09*clump+.13*broad+.16*cos(6.28*x)+.07*exp(-sq(x/.035));
  }
  return h*smoothstep(.15,1.18,length(p))+imprint(p);
}
vec3 substrate(vec2 p,float h,float blur,out vec3 n){
  float e=max(.008,span/size.x);
  n=normalize(vec3(h-textureHeight(p+vec2(e,0)),e,h-textureHeight(p+vec2(0,e))));
  vec2 q=p*metres*1000.;
  float flake=noise2(3.2*q),fine=noise2(q*10.);
  float chips=noise2(q*.97+.21*flake),broad=noise2(q*.34+.32*chips);
  float dust=hash(floor(q*22.));
  float vein=abs(noise2(q*.25+.28*chips)-.48);
  float fissure=1.-smoothstep(.001,.018,vein);
  vec3 base=vec3(.118,.136,.152)*(.22+1.5*chips+.55*broad);
  float polish=.11;
  if(material==0)base+=vec3(.18,.15,.13)*fissure;
  if(material==1){
    base=mix(vec3(.026,.087,.118),vec3(.28,.55,.72),broad*broad+.31*fissure);
    polish=.92;
  }
  if(material==2)base=mix(vec3(.031,.014,.006),vec3(.218,.098,.039),chips*broad*1.6);
  if(material==3)base=mix(vec3(.22,.122,.043),vec3(.76,.54,.25),flake*chips+.27);
  if(material==4)base=mix(vec3(.43,.58,.72),vec3(.97,.99,1.),.68*flake+.23*fine);
  if(material==5){
    float leaf=abs(blade(p));
    float lines=cos(88.*leaf+.8*chips);
    float vein=exp(-sq(leaf/.018));
    base=mix(vec3(.012,.036,.006),vec3(.185,.397,.052),sat(.18+.41*chips+.08*lines+.58*vein-.48*leaf));
    polish=.61;
  }
  if(material==6){base=vec3(.007,.082,.116);polish=1.;}
  float micro=material==6?0.:(1.-smoothstep(.035,.18,e))*(1.-blur);
  base*=1.+micro*(.62*(fine-.5)+.33*(dust-.5));
  n=normalize(mix(n,up,.84*blur));
  base*=1.-.4*wetness;
  vec3 lit=base*(vec3(.32,.44,.60)+max(0.,dot(n,light))*vec3(1.18,1.04,.93));
  vec3 r=reflect(view,n);
  float f=fresnel(-dot(view,n),1.33);
  lit=mix(lit,sky(r),min(1.,f*mix(polish,1.,wetness)));
  lit+=pow(max(0.,dot(r,light)),54.)*vec3(.84,.9,.95)*(.13+.72*polish);
  if(material==6){
    // A capillary wall has air on its far side. Refraction through
    // both surfaces brings the sky back into the thinning upper lip.
    vec3 inward=refract(view,n,1./1.333);
    float lip=smoothstep(.04,.77,h);
    vec3 wall=normalize(mix(n,reflect(-n,inward),.26+.73*lip));
    vec3 outgoing=refract(inward,wall,1.333);
    float open=smoothstep(-.44,.05,outgoing.y);
    vec3 water=mix(vec3(.019,.114,.163),sky(outgoing),open*(.19+.65*lip));
    float tir=1.-step(.5,dot(outgoing,outgoing));
    lit=mix(water,sky(r),max(tir,f));
    float gloss=pow(max(0.,dot(r,light)),42.);
    lit+=vec3(.39,.66,.82)*(.24*lip+.28*pow(1.-sat(-dot(n,view)),2.)+.82*gloss);
  }
  float shadow=1.;
  for(int i=0;i<7;i++){
    vec4 b=pieces[i];
    if(b.w<.001)continue;
    vec3 dp=b.xyz-vec3(p.x,h,p.y);
    float height=max(0.,dp.y);
    float dist=length(dp-light*max(0.,dot(dp,light)));
    float penumbra=.07*b.w+.47*height;
    float shade=1.-smoothstep(.78*b.w-penumbra,b.w+penumbra,dist);
    float occlusion=exp(-dot(dp.xz,dp.xz)/sq(b.w*1.22));
    shadow*=1.-.66*shade/(1.+.037*sq(height/b.w));
    shadow*=1.-.7*occlusion*exp(-1.6*max(0.,height/b.w-.72));
  }
  vec3 tint=material==6?vec3(.024,.14,.196):base*.68;
  return mix(lit,tint,blur)*shadow;
}
mat3 turn(float a){
  float c=cos(a),s=sin(a);
  return mat3(c,s,0.,-s,c,0.,0.,0.,1.);
}
float stone(vec3 p,bool chip,float relief){
  if(liquid||(material==6&&chip))return length(p)-1.;
  vec3 q=p*.744;
  float d=pelletField(q,seed,relief,.79)/.744;
  if(chip)d=max(d,max(abs(p.x-.35*p.y)-.74,abs(p.z+.51*p.y)-.86));
  return d;
}
vec3 iceLight(vec3 p,mat3 basis,vec3 stretch,float radius,bool chip,float relief,vec3 bed){
  float e=clamp(span/size.x/radius,.004,.046);
  vec2 b=vec2(e,0.);
  vec3 n=normalize(vec3(stone(p+b.xyy,chip,relief)-stone(p-b.xyy,chip,relief),
    stone(p+b.yxy,chip,relief)-stone(p-b.yxy,chip,relief),
    stone(p+b.yyx,chip,relief)-stone(p-b.yyx,chip,relief)));
  float frost=frostNoise(12.*p+seed),grit=frostNoise(58.*p+seed);
  vec3 normal=normalize(basis*n/stretch);
  normal=normalize(normal-view*max(0.,dot(normal,view)+.018));
  float index=mix(1.31,1.333,film);
  vec3 path=refract(view,normal,1./index);
  vec3 through=transpose(basis)*(path/stretch);
  float lo=0.,hi=2.8/length(through);
  for(int i=0;i<8;i++){
    float q=.5*(lo+hi);
    if(stone(p+q*through,chip,relief)<0.)lo=q;
    else hi=q;
  }
  vec3 back=normalize(basis*(p+hi*through)/stretch);
  vec3 outputRay=refract(path,-back,index);
  vec3 behind=mix(bed,sky(outputRay),smoothstep(-.43,.12,outputRay.y));
  if(dot(outputRay,outputRay)<.5)behind=sky(reflect(path,back))*.6;
  float air=0.,bubbles=0.;
  for(int i=0;i<8;i++){
    vec3 q=p+through*((float(i)+.5)*hi/8.);
    float phi=airAt(length(q)+.14*(frostNoise(5.*q)-.5));
    air+=phi*(.28+1.44*frostNoise(9.*q-seed));
    if(i<3&&phi>.014){
      vec3 cell=q*(radius*metres/.00046);
      float key=hash(floor(cell.xy)+floor(cell.z)*11.);
      vec3 delta=fract(cell)-.25-.5*fract(key*vec3(33.81,91.17,128.37));
      vec3 lateral=delta-normalize(through)*dot(delta,normalize(through));
      float lens=length(lateral);
      float ring=1.-smoothstep(.0,.074,abs(lens-(.06+.115*key)));
      bubbles+=ring*sat(dot(lateral,transpose(basis)*light)*8.+.39)*key/(1.+float(i));
    }
  }
  float scatter=(liquid||(material==6&&chip))?0.:1.-exp(-hi*radius*metres*${airScattering}*air/8.);
  float lightness=.43+.39*normal.y+.35*max(0.,dot(normal,light));
  vec3 milky=vec3(.78,.89,.97)*lightness*(.74+.28*frost+.28*grit);
  vec3 r=reflect(view,normal);
  float f=fresnel(-dot(normal,view),index);
  vec3 radiance=mix(mix(behind,milky,scatter),sky(r),f);
  radiance+=vec3(.96,.99,1.)*(.46*bubbles+(.39+.76*film)*pow(max(0.,dot(r,light)),68.));
  radiance+=vec3(.18,.24,.31)*pow(1.-sat(-dot(view,normal)),3.);
  radiance*=mix(.48,1.,smoothstep(-1.,-.14,p.y));
  if(!chip&&fracture>0.){
    float fault=abs(p.x+.34*p.y+.18*p.z+.19*(frostNoise(6.*p)-.5));
    radiance*=1.-fracture*(1.-smoothstep(.004,.023,fault))*.62;
  }
  return radiance;
}
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*size)/size.x;
  vec3 origin=vec3(uv.x,uv.y*.9208,-uv.y*.390)*span+vec3(0.,focus/.9208,0.);
  float t=origin.y/.39;
  for(int i=0;i<5;i++){
    vec3 q=origin+t*view;
    t+=clamp((q.y-textureHeight(q.xz))/.39,-.56,.56)*.71;
  }
  // Bracket the first foreground crossing of the steep crown or
  // indentation. A single tangent-plane correction would see through it.
  float extent=material==6?3.3:1.9;
  if((indent>.09||(material==6&&age>0.))&&abs(origin.x)<extent){
    float start=max((origin.z-extent)/.9208,(origin.y-2.1)/.39);
    float end=min((origin.z+extent)/.9208,(origin.y+2.3)/.39);
    float increment=(end-start)/44.;
    if(end>start&&t>=start-.12){
      float a=start;
      for(int i=1;i<=44;i++){
        float b=start+float(i)*increment;
        vec3 q=origin+b*view;
        if(q.y<=imprint(q.xz)){
          for(int j=0;j<5;j++){
            float mid=.5*(a+b);
            vec3 g=origin+mid*view;
            if(g.y>imprint(g.xz))a=mid;
            else b=mid;
          }
          t=mix(t,b,1.-smoothstep(extent-.72,extent,length((origin+b*view).xz)));
          break;
        }
        a=b;
      }
    }
  }
  vec3 ground=origin+t*view;
  float blur=smoothstep(.065,.48,abs(ground.z/span));
  vec3 normal;
  vec3 bed=substrate(ground.xz,textureHeight(ground.xz),blur,normal);
  vec3 mist=vec3(.025,.055,.073)+vec3(.078,.132,.178)*smoothstep(.0,.4,uv.y);
  mist+=.029*noise2(9.*uv);
  bed=mix(bed,mist,smoothstep(.19,.71,-ground.z/span));
  bed=mix(bed,bed*.4+vec3(.019,.024,.026),smoothstep(.17,.65,ground.z/span));
  vec3 rgb=bed;
  float nearest=t;
  for(int i=0;i<7;i++){
    vec4 ball=pieces[i];
    if(ball.w<=.0001)continue;
    bool chip=i>0;
    vec3 stretch=chip?vec3(1.):vec3(inversesqrt(aspect),aspect,inversesqrt(aspect));
    mat3 basis=turn(chip?float(i)*1.76+age*(1.+float(i))*7.:.28+min(age,.23)*6.);
    vec3 o=transpose(basis)*((origin-ball.xyz)/stretch)/ball.w;
    vec3 d=transpose(basis)*(view/stretch);
    float speed=length(d);
    d/=speed;
    float centre=-dot(o,d);
    float h=1.37*1.37-dot(o+centre*d,o+centre*d);
    if(h<=0.)continue;
    float z=centre-sqrt(h),end=centre+sqrt(h);
    float relief=(.47+.53*roughness)*(1.-.46*film);
    float gap=1.;
    for(int k=0;k<34;k++){
      gap=stone(o+z*d,chip,relief);
      if(gap<.002||z>end)break;
      z+=.58*gap;
    }
    float distanceRay=z*ball.w/speed;
    if(gap>.008||distanceRay>=nearest+(material==6?2.45:0.))continue;
    vec3 c=iceLight(o+z*d,basis,stretch,ball.w,chip,relief,bed);
    if(!chip)c*=mix(.53,1.,smoothstep(.0,.6,(origin+distanceRay*view).y+indent));
    if(material==6){
      float depth=max(0.,distanceRay-t);
      float open=smoothstep(.04,.48,-dot(view,normal));
      c=mix(bed,c,exp(-1.85*depth)*mix(1.,open,smoothstep(.0,.19,depth)));
    }
    nearest=distanceRay;
    rgb=c;
  }
  // Tone-map the brightest reflected light before display encoding.
  rgb*=1.-.43*dot(uv,uv);
  rgb=rgb*(1.+rgb*.16)/(1.+rgb*.57);
  colour=vec4(pow(max(vec3(0.),rgb),vec3(1./2.2)),1.);
}`;

export function createImpactLens(canvas){
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false});
  if(!gl)return null;
  const program=gl.createProgram();
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
    console.warn(gl.getProgramInfoLog(program),gl.getAttachedShaders(program).map(s=>gl.getShaderInfoLog(s)));
    gl.deleteProgram(program);
    return null;
  }
  const uniforms={};
  for(let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++){
    const name=gl.getActiveUniform(program,i).name.replace(/\[0\]$/,'');
    uniforms[name]=gl.getUniformLocation(program,name);
  }
  function draw(state){
    const ratio=Math.min(1.65,window.devicePixelRatio||1);
    const width=Math.min(960,Math.round((canvas.clientWidth||550)*ratio));
    const height=Math.round(width*(canvas.clientHeight&&canvas.clientWidth?canvas.clientHeight/canvas.clientWidth:360/550));
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    gl.viewport(0,0,width,height);
    gl.useProgram(program);
    const pose=impactPose(state);
    const {body,material,hit}=state;
    const {pieces,aspect,indentation,load,t,radius,liquid,film,wetness}=pose;
    gl.uniform2f(uniforms.size,width,height);
    gl.uniform4fv(uniforms.pieces,pieces);
    gl.uniform1fv(uniforms.airProfile,body.porosity??new Float32Array(12).fill(bulkAir(body)));
    gl.uniform1i(uniforms.material,materials.indexOf(material));
    gl.uniform1i(uniforms.liquid,+liquid);
    const fracture=hit.fragments?clamp((load-.83)/.17)*(1-clamp(t/.003)):0;
    const values={aspect,indent:indentation,span:pose.width,focus:pose.focus,age:t,
      roughness:body.roughness,film,wetness,fracture,metres:radius};
    for(const key in values)if(uniforms[key]!=null)gl.uniform1f(uniforms[key],values[key]);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  draw.dispose=()=>gl.deleteProgram(program);
  return draw;
}
