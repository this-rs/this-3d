import * as T from 'three';
import {daylightGLSL} from '../../src/daylight.js';
import {causticLight} from './caustics.js';
import {swimmerLightGLSL} from './swimmer-light.js';
import {createHands,handMotion} from './hands.js';
import {normalLoad} from './foot-loads.js';
import {athlete,athleteSurface,faceMotion} from './athlete.js';
import {tailor} from './hiker.js';
import {fitPortrait} from './portrait.js';
import {dyed,finish,garmentGLSL} from './hiker-surface.js';
import {lakeSurface,lakeOptics} from './wake-surface.js';

const {smoothstep:smooth,lerp:mix,clamp}=T.MathUtils;
const tau=2*Math.PI;
const skin=dyed(finish.skin,0xc68865), shell=dyed(finish.shell,0xcd6030), yoke=dyed(finish.shell,0xaa4324);
const pant=dyed(finish.canvas,0x5e5c4d), belt=dyed(finish.webbing,0x303433), piping=0xaf9e80, boot=dyed(finish.leather,0x634534);
const hip=.93,knee=.505,heel=.08,shoulder=1.392,elbow=1.11,wrist=.85,arm=.186;
const sides=[-1,1];
const soleLength=.175,crouchedHip=.64;

// Sample a rigid sole, not a horizontal strip of the same length.
// The ball moves back towards the heel as the foot tilts. Project it
// onto the local secant and iterate only on non-planar terrain.
function fitSole(contact,height,x,z,sx,sz){
  const rear=height(x,z);
  if(!Number.isFinite(rear))return false;
  let span=soleLength,slope=0;
  for(let i=0;i<3;i++){
    const front=height(x+span*sx,z+span*sz);
    if(!Number.isFinite(front))return false;
    slope=Math.atan2(rear-front,span);
    if(Math.abs(slope)>.94)return false;
    const projected=soleLength*Math.cos(slope);
    if(Math.abs(projected-span)<.00025)break;
    span=projected;
  }
  // The lateral axis is rotated before pitch in the YXZ foot frame.
  const u=x+span*.5*sx,v=z+span*.5*sz;
  const across=height(u+.05*sz,v-.05*sx)-height(u-.05*sz,v+.05*sx);
  contact.rear=rear;
  contact.slope=slope;
  contact.bank=Number.isFinite(across)?clamp(Math.atan(across*Math.cos(slope)/.10),-.79,.79):0;
  return true;
}

function grade(height,x,z,dx,dz){
  const rise=height(x+.26*dx,z+.26*dz)-height(x-.26*dx,z-.26*dz);
  return Number.isFinite(rise)?clamp(rise/.52,-1,1):0;
}

// Each row gives the directions of upper arm, forearm and palm. Local
// +Z is forward, +Y points up, X is mirrored for the opposite shoulder.
// Equal time samples deliberately spend more time on extension than on
// recovery. Cubic interpolation makes the wrist velocity continuous.
const crawlCycle=[
  [.25,.17,.95, -.12,-.14,.98, -.22,-.37,.93], // fingers enter first
  [.31,.04,.96, -.13,-.27,.96, -.17,-.55,.8],
  [.45,-.08,.88, -.17,-.65,.76, -.17,-.87,.52], // catch
  [.62,-.22,.75, -.39,-.91,.12, -.35,-.96,-.08],
  [.7,-.45,.31, -.52,-.81,-.28, -.39,-.84,-.35],
  [.58,-.38,-.54, -.46,-.72,-.55, -.37,-.67,-.64], // power
  [.36,-.16,-.88, -.21,-.57,-.8, -.2,-.53,-.82],
  [.29,.39,-.9, -.18,-.27,-.9, -.08,-.58,-.79],
  [.53,.84,-.38, .56,-.56,-.59, .25,-.68,-.58], // elbow leads
  [.59,.86,.08, .75,-.53,.26, .35,-.73,.45],
  [.51,.69,.55, .28,-.29,.89, -.08,-.59,.78],
  [.36,.34,.88, -.11,-.04,.98, -.16,-.45,.84],
];
// Under the surface the hands sweep out in unison and recover under
// the chest. They never have to clear a fictitious plane above the back.
const diveCycle=[
  [.21,.06,.98, -.49,.03,.87, -.36,.09,.92],
  [.25,.08,.97, -.5,.03,.86, -.34,.04,.94],
  [.57,.1,.79, .37,.04,.93, .57,-.11,.78],
  [.94,.11,.31, .49,-.38,.79, .56,-.58,.57],
  [.8,.07,-.56, .26,-.95,.19, .23,-.83,-.51],
  [.53,-.22,-.82, -.02,-.58,-.8, -.04,-.52,-.84],
  [.32,-.05,-.94, -.17,-.31,-.93, -.28,-.35,-.86],
  [.48,.04,-.86, -.39,-.86,-.3, -.51,-.82,.33],
  [.55,-.24,-.8, -.45,-.66,.61, -.52,-.2,.83],
  [.46,-.69,-.55, -.57,-.11,.81, -.36,.1,.92],
  [.28,-.71,.61, -.53,.38,.76, -.29,.45,.85],
  [.19,-.25,.95, -.49,.24,.84, -.36,.19,.91],
];
function sampleArm(out,cycle,t){
  const n=cycle.length,u=n*(t-Math.floor(t)),i=Math.floor(u)%n,a=u-Math.floor(u);
  const p=cycle[(i+n-1)%n],q=cycle[i],r=cycle[(i+1)%n],s=cycle[(i+2)%n];
  for(let j=0;j<9;j++){
    const d=r[j]-q[j],m=.5*(r[j]-p[j]),k=.5*(s[j]-q[j]);
    out[j]=q[j]+a*(m+a*(3*d-2*m-k+a*(m+k-2*d)));
  }
}

// Upright bind pose, facing local +Z, distances in metres. Only two
// neighbouring bones can affect a vertex. Seams on opposite sides of a
// joint share a falloff, while rigid details are bound to a single bone.
function outfit(wetsuit=false,close=false,portrait=false){
  if(wetsuit)return spineWeights(athlete(close));
  // Keep the full set of longitudinal stations and skin weights even
  // when the skeleton projects to only a few dozen pixels.
  const suit=tailor(close?1:.46);
  const regions=[];
  const bind=(id,other=id,centre=0,span=0)=>regions.push({end:suit.count,id,other,centre,span});
  trailTorso(suit,bind);
  const fit=fitPortrait(suit,close,portrait);
  headgear(suit,bind);
  for(const s of sides){
    const id=s<0?3:9,x=.094*s,ax=arm*s;
    trailLimbs(suit,bind,s,id,x,ax);
    hands(suit,bind,s,id,ax);
  }
  const g=rigOutfit(suit,regions);
  fit(g);
  return spineWeights(g);
}

function trailTorso({form,pad,cord,rod},bind){
  const low=[0,.904,0],high=[0,1.493,0];
  form([0,.824,0],[0,1.04,0],[[0,.106,.085],[.14,.167,.122],[.4,.189,.144,0,-.013],
    [.79,.177,.139],[1,.16,.118]],pant,20,.028);
  form(low,high,[[.14,.181,.14],[.216,.177,.136]],belt,20);
  pad([0,1.012,.133],.037,.019,.006,piping,.46,8);
  // Shallow lumbar pouch, compression straps and brass zip pull.
  pad([0,.997,-.134],.129,.052,.04,dyed(finish.canvas,0x354241),.61,12);
  cord([[-.115,1.015,-.158],[0,1.026,-.175],[.115,1.015,-.158]],.004,belt);
  rod([.069,1.02,-.17],[.084,.99,-.178],.004,piping);
  for(const s of sides){
    pad([s*.091,.996,-.163],.01,.05,.011,belt,.7,8);
    // Belt loops and a double row of topstitching follow the waistband.
    pad([s*.153,.99,-.073],.013,.044,.015,dyed(finish.canvas,0x514b3c),.74,8);
    cord([[s*.182,.958,0],[s*.145,.957,-.095],[s*.059,.951,-.143]],.0033,0x484639,6);
  }
  bind(0);
  form(low,high,[[.19,.168,.127],[.22,.18,.135],[.239,.184,.14],[.262,.168,.131],[.28,.173,.132],
    [.301,.162,.126],[.323,.168,.129],[.34,.165,.124],[.39,.152,.118],[.42,.156,.118],
    [.434,.154,.115],[.495,.167,.118],[.513,.164,.115],[.544,.17,.116],
    [.63,.177,.13],[.653,.183,.133],[.675,.184,.134],[.77,.194,.138],[.87,.211,.125],
    [.933,.183,.105],[1,.094,.079]],shell,32,.039);
  // Raglan shoulder panels and a close-fitting hydration vest.
  form(low,high,[[.75,.189,.132],[.827,.213,.139],[.88,.22,.128],[.943,.185,.109],
    [1,.098,.086]],yoke,20,.026);
  form([0,1.147,-.121],[0,1.477,-.095],[[0,.07,.019],[.09,.099,.042],[.36,.097,.063],
    [.68,.127,.069],[.895,.151,.057],[1,.125,.043]],dyed(finish.canvas,0x384849),16,.028,.65);
  pad([0,1.318,-.172],.082,.106,.019,dyed(finish.canvas,0x526160),.72,10);
  pad([0,1.389,-.192],.038,.006,.003,piping,.43,8);
  for(const s of sides){
    // Raglan stitching arcs around the shoulder rather than ending at a
    // horizontal seam across the chest. The lower side panel puckers
    // where it is caught by the belt.
    cord([[s*.064,1.485,-.069],[s*.135,1.443,-.093],[s*.161,1.373,-.092],
      [s*.18,1.314,-.05],[s*.167,1.249,-.033],[s*.153,1.156,-.023],
      [s*.159,1.107,-.041],[s*.181,1.044,-.026]],.0048,dyed(finish.shell,0x8e361f),7);
    cord([[s*.066,1.485,.069],[s*.131,1.443,.096],[s*.159,1.372,.095],
      [s*.172,1.285,.053]],.004,dyed(finish.shell,0x872d19),7);
    cord([[s*.094,1.374,-.142],[s*.14,1.462,-.081],[s*.132,1.483,.049],
      [s*.106,1.366,.122],[s*.09,1.255,.115],[s*.157,1.205,0],[s*.08,1.199,-.125]],.024,dyed(finish.webbing,0x373f3d),6);
    cord([[s*.102,1.397,-.163],[s*.074,1.27,-.184],[s*.047,1.19,-.165]],.007,belt);
    rod([s*.102,1.396,-.169],[s*.069,1.379,-.19],.004,piping);
    // Crossed hold-down elastics, piping and tabs on the running vest.
    cord([[s*.073,1.363,-.191],[-s*.064,1.312,-.197],[s*.066,1.246,-.189]],.0033,dyed(finish.webbing,0x252f30),5);
    rod([s*.081,1.361,-.187],[s*.081,1.248,-.186],.0035,0xa0987b,5);
    pad([s*.092,1.292,.136],.02,.024,.007,0x616565,.6,6);
  }
  rod([-.095,1.302,.137],[.095,1.302,.137],.009,belt,6);
  cord([[0,1.312,.139],[0,1.401,.129],[0,1.492,.084]],.005,belt);
  form([0,1.443,0],[0,1.554,0],[[0,.104,.097],[.3,.126,.118],[.43,.107,.099],
    [.59,.113,.108],[.78,.094,.096],[1,.091,.092]],dyed(finish.shell,0x844022),18,.054);
  // The head now includes its own neck, tucked inside the collar.
  cord([[0,1.46,.119],[0,1.483,.104],[0,1.509,.112],[0,1.55,.092]],.005,belt,6);
  pad([0,1.533,.101],.007,.012,.005,piping,.64,6);
  bind(1,0,1.08,.087);
}

function headgear({form,oval,cord,pad},bind){
  form([0,1.721,.019],[0,1.797,.022],[[0,.093,.113],[.2,.095,.115],[.64,.084,.098],
    [.92,.059,.068],[1,.015,.022]],dyed(finish.canvas,0x46534c),24,.009);
  // A down-curved, two-ply peak and embroidered crown.
  form([0,1.733,.084],[0,1.720,.215],[[0,.088,.007],[.4,.092,.006],[.76,.086,.005],
    [.95,.061,.005],[1,.033,.004]],dyed(finish.canvas,0x434d41),24,0,.8,.69);
  oval([0,1.796,.022],.015,.007,.015,dyed(finish.canvas,0x485345),10);
  pad([0,1.735,-.095],.047,.01,.004,boot,.55,8);
  pad([.024,1.735,-.1],.009,.008,.003,piping,.5,8);
  for(const s of sides){
    cord([[s*.062,1.726,.103],[s*.066,1.737,.104],[s*.059,1.769,.09],
      [s*.04,1.791,.072],[0,1.797,.022]],.0016,dyed(finish.webbing,0x283726),5);
    cord([[s*.067,1.722,-.062],[s*.068,1.738,-.063],[s*.061,1.768,-.048],
      [s*.039,1.791,-.025],[0,1.797,.022]],.0029,dyed(finish.webbing,0x2d372f),6);
    cord([[s*.0935,1.722,.013],[s*.095,1.737,.015],[s*.084,1.769,.017],
      [s*.058,1.791,.019],[0,1.797,.022]],.002,dyed(finish.webbing,0x283726),6);
  }
  bind(2);
}

function trailLimbs({form,rod,cord,pad},bind,s,id,x,ax){
  // A continuous trouser leg. Rings span the bending knee, including
  // two close compression folds under the kneecap and a tapered calf.
  // Coordinates in this profile are metres above the standing sole.
  form([x,0,0],[x,1,0],[[.075,.051,.056],[.129,.056,.063],[.152,.061,.069],
    [.17,.063,.068],[.182,.058,.063],[.204,.066,.071],[.222,.06,.066],[.26,.058,.068,0,-.008],
    [.316,.063,.075,0,-.012],[.356,.067,.078,0,-.014],[.391,.065,.076,0,-.007],
    [.428,.061,.069],[.448,.064,.071],[.459,.061,.066],[.477,.07,.08],[.492,.071,.081],
    [.505,.071,.078],[.52,.07,.077],[.538,.074,.082],[.549,.079,.084],[.568,.072,.077],
    [.587,.075,.079],[.602,.072,.079],[.63,.081,.087],[.7,.087,.102],[.77,.091,.109],
    [.823,.096,.117],[.862,.093,.113],[.878,.1,.118],[.915,.095,.113],[.966,.091,.106],
    [.989,.079,.092]],pant,24,.039);
  bind(id+1,id,knee,.072);
  pad([x+s*.083,.744,.01],.015,.084,.07,pant,.71,10);
  pad([x+s*.09,.804,.01],.015,.023,.074,dyed(finish.canvas,0x363936),.58,10);
  for(const sign of sides){
    cord([[x+s*.099,.79,.01+sign*.057],[x+s*.1,.69,.01+sign*.06],
      [x+s*.09,.666,.01+sign*.045]],.0033,dyed(finish.webbing,0x3f4035),6);
    pad([x+s*.106,.798,.01+sign*.038],.003,.007,.008,0x938569,.79,7);
  }
  cord([[x+s*.094,.862,-.023],[x+s*.086,.761,-.042],[x+s*.078,.661,-.041],
    [x+s*.069,.587,-.037]],.004,dyed(finish.webbing,0x464339),6);
  bind(id,0,hip,.075);
  form([x,.443,.047],[x,.573,.052],[[0,.039,.024],[.27,.058,.031],[.59,.061,.035],
    [.95,.05,.024],[1,.041,.018]],dyed(finish.canvas,0x43443a),16,0,.7);
  cord([[x+s*.063,.439,0],[x+s*.066,.361,-.011],[x+s*.061,.309,-.004],
    [x+s*.057,.251,-.011],[x+s*.061,.17,-.014]],.003,dyed(finish.canvas,0x43443a),6);
  bind(id+1,id,knee,.072);
  const bottom=[x,0,0],top=[x,.152,0];
  form(bottom,top,[[.036,.052,.118,s*.008,.06],[.08,.059,.137,s*.009,.062],
    [.205,.06,.142,s*.009,.062]],dyed(finish.rubber,0x20201f),20,0,.68);
  form(bottom,top,[[.205,.06,.143,s*.009,.061],[.28,.059,.141,s*.009,.061]],dyed(finish.rubber,0x85745a),12,0,.65);
  form(bottom,top,[[.272,.059,.138,s*.009,.059],[.39,.058,.134,s*.008,.058],
    [.47,.057,.127,s*.007,.052],[.56,.054,.097,s*.006,.026],[.72,.052,.084,0,.014],
    [.86,.056,.069],[1.01,.061,.067]],boot,20,.017,.73);
  form(bottom,top,[[.91,.061,.071],[1.045,.066,.073]],belt,12);
  pad([x,.093,-.064],.011,.052,.007,0x353838,.53,6);
  // Hiking tread with a cut-out instep, paired lugs and lateral piping.
  for(const sign of sides){
    for(let i=0;i<7;i++){
      const z=-.049+i*.0375;
      if(i===2)continue;
      pad([x+.008*s+.029*sign,.005,z],i===6?.015:.021,.006,.011,
        i===3?dyed(finish.rubber,0x997149):dyed(finish.rubber,0x45443f),.57,7);
    }
    cord([[x+.047*sign,.087,-.048],[x+.054*sign,.069,.012],
      [x+.057*sign+s*.008,.074,.088],[x+.046*sign+s*.007,.069,.145]],.004,dyed(finish.leather,0x967353),6);
  }
  for(let i=0;i<4;i++){
    const z=.135-.021*i,h=.081+.014*i;
    for(const sign of sides)
      cord([[x-sign*.034,h-.014,z+.01],[x,h,z+.004],[x+sign*.034,h+.008,z-.013]],.003,piping);
  }
  bind(id+2);
  // Loose technical sleeves end above the elbow. Exposed arms, wrists
  // and fingers keep individual silhouettes through the swim recovery.
  const d=[ax,shoulder,0],e=[ax,elbow,0],f=[ax,wrist,0];
  // Continuous forearm, elbow and upper arm. Offset the ulna and
  // triceps toward the back and the biceps toward the palm.
  form([ax,0,0],[ax,1,0],[[.834,.026,.032],[.859,.029,.034],[.881,.028,.034],
    [.916,.03,.037],[.958,.036,.042,0,.003],[1.009,.044,.048,0,.002],
    [1.046,.048,.052,.003*s],[1.074,.044,.048,.004*s,-.003],
    [1.09,.041,.045,0,-.006],[1.103,.044,.046,0,-.007],[1.11,.043,.045,0,-.006],
    [1.125,.042,.044,0,-.002],[1.139,.043,.048],[1.163,.049,.054,0,.002],
    [1.205,.054,.063,0,.008],[1.249,.055,.068],[1.29,.061,.062]],skin,22,0,.96,.58);
  bind(id+4,id+3,elbow,.061);
  form(e,d,[[.24,.06,.073],[.31,.068,.078],[.37,.064,.071],[.48,.073,.082],
    [.545,.069,.076],[.68,.073,.082],[.79,.075,.09],[.89,.083,.091,-s*.007],
    [1,.082,.093,-s*.014],[1.117,.076,.085,-s*.022],[1.204,.068,.076,-s*.042],
    [1.31,.039,.043,-s*.083]],shell,22,.046);
  form(e,d,[[.21,.061,.073],[.24,.069,.077],[.26,.069,.077],[.307,.065,.074]],yoke,20,.038);
  cord([[ax+s*.065,1.176,-.019],[ax+s*.071,1.233,-.03],[ax+s*.071,1.314,-.037],
    [ax+s*.065,1.374,-.049],[ax+s*.042,1.424,-.072]],.0038,dyed(finish.shell,0x9b4427),7);
  pad([ax+s*.075,1.31,-.004],.006,.032,.029,dyed(finish.leather,0x654a3e),.74,12);
  rod([ax+s*.082,1.306,-.022],[ax+s*.082,1.306,.014],.004,piping,6);
  bind(id+3,1,shoulder+.038,.073);
  if(s<0){
    form(f,e,[[.068,.036,.041],[.16,.035,.041]],belt,12);
    pad([ax-.034,.879,0],.006,.019,.018,0x384546,.82,8,.27);
  }
  bind(id+4,id+3,elbow,.054);
}

function hands({form,cord},bind,s,id,ax){
  const f=[ax,wrist,0];
  form([ax,.759,0],f,[[0,.018,.036],[.18,.023,.045],[.58,.027,.044],[1.1,.029,.035]],skin,12);
  for(let i=0;i<4;i++){
    const z=.031-i*.021,t=.69+.007*(i-1)**2;
    form([ax,.773,z],[ax-s*.024,t,z+.006- i*.004],[[0,.011],[.39,.011,.01,-s*.005],
      [.76,.009],[.96,.008],[1,.004]],skin,6);
  }
  cord([[ax-s*.012,.822,.025],[ax-s*.027,.795,.057],[ax-s*.039,.754,.06]],.013,skin,8);
  bind(id+5,id+4,wrist,.03);
}

// Shared torso falloff on both costumes. We only repartition vertices
// previously assigned to the pelvis/chest pair, keeping limb weights.
function spineWeights(g){
  const {rig,position}=g.attributes;
  for(let i=0;i<rig.count;i++){
    const y=position.getY(i);
    if(y<.975||y>1.33||rig.getX(i)>1||rig.getY(i)>1)continue;
    if(y<1.09)rig.setXYZ(i,0,15,smooth(y,.975,1.09));
    else if(y<1.215)rig.setXYZ(i,15,16,smooth(y,1.09,1.215));
    else rig.setXYZ(i,16,1,smooth(y,1.215,1.33));
  }
  // Assign cloth samples in bind space. A knee rotation cannot drag
  // a waterline from the trouser cuff all the way up to the hip.
  // Samples 17..25 are the additional segment centres from runoff.
  const layer=new T.BufferAttribute(new Float32Array(rig.count*3),3);
  for(let i=0;i<rig.count;i++){
    const bone=rig.getZ(i)>.5?rig.getY(i):rig.getX(i),y=position.getY(i);
    const side=bone<9?1:0;
    let low,mid,high,t;
    if((bone>=3&&bone<=5)||(bone>=9&&bone<=11)){
      const kneeBone=side?4:10;
      if(y<knee){
        low=kneeBone+1;mid=17+side;high=kneeBone;t=(y-.071)/(knee-.071);
      }else{
        low=kneeBone;mid=19+side;high=0;t=(y-knee)/(hip-knee);
      }
    }else if((bone>=6&&bone<=8)||(bone>=12&&bone<=14)){
      const elbowBone=side?7:13;
      if(y<elbow){
        low=elbowBone+1;mid=21+side;high=elbowBone;t=(y-.715)/(elbow-.715);
      }else{
        low=elbowBone;mid=23+side;high=elbowBone-1;t=(y-elbow)/(shoulder-elbow);
      }
    }else if(bone!==2){
      low=0;mid=25;high=1;t=(y-hip)/(1.313-hip);
    }else{
      layer.setXYZ(i,2,2,0);
      continue;
    }
    if(t<.5)layer.setXYZ(i,low,mid,smooth(t,0,.5));
    else layer.setXYZ(i,mid,high,smooth(t,.5,1));
  }
  g.setAttribute('filmRig',layer);
  return g;
}

function rigOutfit(suit,regions){
  const g=suit.finish(),pos=g.attributes.position;
  const rig=new Float32Array(pos.count*3);
  let i=0;
  for(const {end,id,other,centre,span} of regions)for(;i<end;i++){
    rig[i*3]=id;
    rig[i*3+1]=other;
    rig[i*3+2]=span?smooth(pos.getY(i),centre-span,centre+span):0;
    // Above the knee the same continuous leg blends from thigh to pelvis.
    if((id===4||id===10)&&pos.getY(i)>hip-.075){
      rig[i*3]=other;
      rig[i*3+1]=0;
      rig[i*3+2]=smooth(pos.getY(i),hip-.075,hip+.075);
    }
    if(id===1)rig[i*3+2]=1-rig[i*3+2];
  }
  g.setAttribute('panel',new T.BufferAttribute(new Float32Array(pos.count),1));
  g.setAttribute('rig',new T.BufferAttribute(rig,3));
  g.setAttribute('digits',new T.BufferAttribute(new Float32Array(pos.count*3),3));
  g.boundingSphere.set(new T.Vector3(0,1,0),1.55);
  return g;
}

const vertexShader=/* glsl */`
uniform float blink;
uniform bool submergedView;
uniform int waterPass;
attribute vec3 rig;
attribute float panel;
uniform vec4 rotations[17];
vec4 product(vec4 a,vec4 b){
  return vec4(a.w*b.xyz+b.w*a.xyz+cross(a.xyz,b.xyz),a.w*b.w-dot(a.xyz,b.xyz));
}
vec3 rotateJoint(vec4 q,vec3 p){
  return p+2.*cross(q.xyz,cross(q.xyz,p)+q.w*p);
}
uniform vec2 breathing;
uniform vec3 sun;
${faceMotion}
${handMotion}
attribute vec4 tint;
attribute vec3 materialTag;
varying vec3 swatch;
uniform mat4 joints[17];
attribute vec3 filmRig;
uniform vec3 moisture[17],sections[9];
uniform float transport[26];
vec4 filmAt(int id){
  if(id<17)return vec4(moisture[id],transport[id]);
  return vec4(sections[id-17],transport[id]);
}
varying vec4 damp;
varying vec3 restN,fall;
${lakeSurface}
varying vec3 world,up,local;
varying vec2 surfaceXZ;
varying vec4 fabric;
varying float pattern;
// Angular extent of another moving body segment from this vertex.
// The first channel filters the penumbra, the second is the fraction
// of the diffuse hemisphere left visible. Evaluate per vertex rather
// than adding a shadow map and another pass through the skinned mesh.
vec2 limbVisibility(vec3 p,vec3 n,vec3 centre,float radius){
  vec3 d=centre-p;
  float facing=max(0.,dot(d,n)),distance2=max(radius*radius,dot(d,d));
  float along=max(0.,dot(d,sun));
  float offset=max(0.,distance2-along*along)/(radius*radius);
  float shadow=(1.-smoothstep(.42,1.8,offset))*smoothstep(0.,radius,facing);
  float obscured=clamp(facing*inversesqrt(distance2),0.,1.)*(radius*radius/distance2);
  return vec2(1.-.84*shadow,1.-.86*obscured);
}
void main(){
  vec3 moved=panel>.5?moveFace(position,breathing):position;
  vec3 bindNormal=normal;
  if(panel>.5)moveDigits(moved,bindNormal);
  else moved+=blink*digits;
  mat4 a=joints[int(rig.x)],b=joints[int(rig.y)];
  mat4 skin=modelMatrix*(a*(1.-rig.z)+b*rig.z);
  world=(skin*vec4(moved,1.)).xyz;
  up=mat3(skin)*bindNormal;
  // Dual-quaternion skinning about the first bone's origin. Blending
  // matrices alone collapses the shoulder during overhead recovery.
  vec3 down=-vec3(skin[0].y,skin[1].y,skin[2].y);
  if(panel>.5 && rig.z>0.){
    vec4 u=rotations[int(rig.x)],v=rotations[int(rig.y)];
    if(dot(u,v)<0.)v=-v;
    vec4 q=mix(u,v,rig.z);
    vec4 d=product(vec4(b[3].xyz-a[3].xyz,0.),v);
    vec3 translation=a[3].xyz+rig.z*product(d,vec4(-q.xyz,q.w)).xyz/dot(q,q);
    q=normalize(q);
    world=(modelMatrix*vec4(rotateJoint(q,moved)+translation,1.)).xyz;
    up=mat3(modelMatrix)*rotateJoint(q,bindNormal);
    down=rotateJoint(vec4(-q.xyz,q.w),-vec3(modelMatrix[0].y,modelMatrix[1].y,modelMatrix[2].y));
  }
  restN=normal;
  fall=down-normal*dot(normal,down);
  fabric=tint;
  swatch=materialTag;
  if(panel>.5){
    // Both joint orders occur in the mesh. Measure how far the lower
    // link closes toward the upper one on the inside of a bend.
    float strain=0.;
    if(rig.z>0. && max(rig.x,rig.y)<15.){
      vec3 shift=mat3(modelMatrix)*((b-a)*vec4(moved,1.)).xyz;
      float squeeze=dot(shift,mat3(skin)[1])*sign(rig.y-rig.x);
      strain=smoothstep(.002,.047,squeeze)*smoothstep(0.,.26,rig.z);
    }
    vec3 n=normalize(up);
    vec2 exposure=vec2(1.);
    if(position.y>1.){
      vec3 skull=(modelMatrix*joints[2]*vec4(0.,1.667,.018,1.)).xyz;
      vec3 left=(modelMatrix*joints[6]*vec4(-.186,1.273,0.,1.)).xyz;
      vec3 right=(modelMatrix*joints[12]*vec4(.186,1.273,0.,1.)).xyz;
      exposure*=limbVisibility(world,n,skull,.102);
      exposure*=limbVisibility(world,n,left,.083);
      exposure*=limbVisibility(world,n,right,.083);
    }else{
      vec3 left=(modelMatrix*joints[3]*vec4(-.094,.767,0.,1.)).xyz;
      vec3 right=(modelMatrix*joints[9]*vec4(.094,.767,0.,1.)).xyz;
      exposure*=limbVisibility(world,n,left,.092);
      exposure*=limbVisibility(world,n,right,.092);
    }
    vec3 chest=(modelMatrix*joints[1]*vec4(0.,1.318,0.,1.)).xyz;
    exposure*=limbVisibility(world,n,chest,.159);
    fabric=vec4(strain,exposure,tint.r);
  }
  pattern=panel;
  damp=mix(filmAt(int(filmRig.x)),filmAt(int(filmRig.y)),filmRig.z);
  local=position;
  vec3 apparent=world;
  surfaceXZ=world.xz;
  if(waterPass==1){
    // Anchor the reference to the swimmer's local water level. At an oblique angle
    // the wave above the body can be a different crest from the one
    // the ray crosses. Resolve both inclination and height at exit.
    float depth=oceanDatum-world.y;
    vec3 eye=normalize(cameraPosition-world);
    apparent.y+=depth*(1.-eye.y*inversesqrt(.777+eye.y*eye.y));
  }else if(waterPass==0 && !submergedView && !mirrorEye && (world.y<.20||oceanParams.x>0.) && wakeChart.z>0.){
    // Estimate where the ray emerges using Snell's law on a flat lake.
    // Near the contact line keep the exact local height under the limb.
    vec3 eye=normalize(cameraPosition-world);
    float level=oceanParams.x>0.?lakeSample(world.xz).z:0.;
    float reach=max(0.,level-world.y)*inversesqrt(.777+eye.y*eye.y);
    surfaceXZ+=eye.xz*reach*smoothstep(.02,.12,reach);
    vec3 wave=lakeSample(surfaceXZ).xyz;
    float depth=max(0.,wave.z-world.y);
    // Project the in-water segment back onto the air ray. Resolve the
    // local normal at the crossing, damping steep folds at long range
    // where adjacent vertices can sample opposite sides of a ripple.
    vec3 normalWater=normalize(vec3(wave.x,1.+5.*depth,wave.y));
    vec3 inWater=-refract(-eye,normalWater,1./1.333);
    apparent+=depth*(inWater-eye/1.333)/max(.4,inWater.y);
  }
  gl_Position=projectionMatrix*viewMatrix*vec4(apparent,1.);
}`;

const fragmentShader=daylightGLSL+garmentGLSL+causticLight+athleteSurface+/* glsl */`
${lakeSurface}
uniform sampler2D field;
${lakeOptics}
uniform float oceanLevel;
uniform bool submergedView;
uniform int waterPass;
varying vec4 damp;
varying vec3 restN,fall;
varying vec3 world,up,local;
varying vec2 surfaceXZ;
varying vec4 fabric;
varying float pattern;
vec3 filmSeed(vec2 id){
  vec3 r=fract(id.xyx*vec3(.1031,.11369,.13787));
  r+=dot(r,r.yzx+19.19);
  return fract((r.xxy+r.yzz)*r.zyx);
}
// Anchors stay on the garment as the limb turns. Return the bead,
// wetted trace and two components of the convex surface slope. Direct
// slopes avoid a shared 2x2 derivative across a subpixel highlight.
vec4 rivulets(vec2 p,vec2 gravity,float aa,float weight,float discharge){
  if(weight<.003)return vec4(0.);
  const mat2 turn=mat2(.8571673,.5150381,-.5150381,.8571673);
  p=turn*p;
  vec4 water=vec4(0.);
  // Only a few drops pin to the weave. Unresolved beads contribute
  // to the broad wet lobe, never to the slope of a neighbouring pixel.
  if(aa<.0028){
    vec2 tiny=p*52.;
    vec3 pin=filmSeed(floor(tiny));
    vec2 offset=fract(tiny)-.5-.68*(pin.xy-.5);
    float radius=.028+.070*pin.y;
    float width=radius+aa*39.;
    vec2 u=offset/width;
    float bead=(1.-smoothstep(.0,1.,dot(u,u)))*radius/width;
    bead*=smoothstep(.58,.98,pin.z)*(1.-smoothstep(.00048,.0028,aa));
    water=bead*vec4(.78,0.,.62*(u*turn));
  }
  float slope=length(gravity);
  if(slope<.08||discharge<.005)return weight*water;
  vec2 downhill=turn*gravity/slope;
  vec2 across=vec2(-downhill.y,downhill.x);
  // A 62 mm spacing, rotated and jittered. Four overlapping supports
  // let a head cross cell edges. Their 0.70 radius plus 0.28 maximum
  // offset per axis never reaches an omitted anchor.
  p*=16.;
  vec2 cell=floor(p),uv=fract(p);
  float filterRadius=aa*16.;
  float drive=discharge*smoothstep(.08,.51,slope);
  for(int i=0;i<4;i++){
    vec2 corner=vec2(float(i%2),float(i/2));
    vec3 seed=filmSeed(cell+corner);
    vec2 d=uv-corner-.56*(seed.xy-.5);
    float r2=dot(d,d);
    if(r2>=.49)continue;
    float along=dot(d,downhill);
    float acrossPath=dot(d,across);
    // A small wandering centreline in the cloth, independent of time.
    acrossPath+=along*(seed.x-.5)*.23+.028*sin(8.7*along+6.28*seed.y);
    // damp.w integrates actual coating volumes leaving this patch.
    // Motion approaches zero as the film thins, even on a swinging arm.
    float phase=fract(damp.w*(.51+.46*seed.y)+seed.z);
    float front=1.15*phase-.56;
    float behind=front-along;
    float fade=smoothstep(.0,.12,phase)*(1.-smoothstep(.83,1.,phase))
      *(1.-smoothstep(.31,.49,r2));
    // Only preferential paths collect enough water for a large
    // drop. Other anchors stay short and thin even in a full film.
    float feed=smoothstep(.15,.83,seed.x);
    fade*=.37+.63*feed;
    float reach=.19+.83*seed.x;
    float tail=1.-smoothstep(.02,reach,behind);
    float radius=(.011+.023*seed.z+.006*feed)*(.36+.64*tail);
    float bulb=1.-smoothstep(.005,.052+.062*seed.y,abs(behind));
    radius*=1.+1.24*bulb;
    float dist=length(vec2(acrossPath,min(0.,behind)*.73));
    float width=radius+filterRadius;
    float shape=1.-smoothstep(.0,width,dist);
    float ridge=drive*fade*shape*sqrt(radius/width)*tail;
    float trace=1.-smoothstep(.0,2.1*radius+filterRadius,dist);
    water.y=max(water.y,drive*fade*trace*(1.-smoothstep(.04,reach+.32,behind)));
    // Elongated stem, rounded advancing front. The filter broadens
    // the profile and reduces the slope in proportion to coverage.
    float bead=ridge*(.68+.37*bulb);
    if(bead>water.x){
      vec2 outward=across*acrossPath-downhill*min(0.,behind)*.53;
      water.x=bead;
      water.zw=(outward*turn)*(2.45*bead/width);
    }
  }
  return weight*water;
}
${swimmerLightGLSL}
vec3 suitLight(vec3 base,vec3 n,vec3 view,float roughness,vec3 vis,vec3 wave,float depth){
  bool sea=oceanParams.x>0.;
  vec3 entry=normalize(vec3(wave.x,1.+(sea?.32:12.)*depth,wave.y));
  // The lake caustic chart is projected onto its shallow bed. It is
  // not a light source in the open ocean or above the local waterline.
  float focus=sea?1.:mix(1.,focusedSun(vec3(world.x,-depth,world.z)),.58);
  return immersedLight(base,n,view,roughness,vis,entry,depth,focus);
}
void main(){
  bool mirrorPass=mirrorEye && !submergedView;
  // Classify each limb at its real position, independently of the
  // displaced point where the camera ray leaves the water.
  vec4 wave=(world.y<.20||oceanParams.x>0.) && wakeChart.z>0.?lakeSample(world.xz):vec4(0.);
  float contact=world.y-wave.z;
  if((mirrorPass||waterPass==2)&&contact<0.)discard;
  if((waterPass==1||submergedView)&&contact>.004)discard;
  vec3 n=normalize(up),eye=normalize(cameraPosition-world);
  vec3 vis=dayVisibility(world.xz);
  vec3 skyFill=dayFill(sun.y);
  vec3 waterLight=mix(vec3(.26,.39,.61)*vis.g,vec3(1.),vis.r);
  // Fabric bunches at the boot, bent knee, belt and sleeve. Break
  // coherence across the two legs and taper the folds into flat panels.
  vec3 q=local*vec3(37.,28.,41.);
  float tension=sin(q.x+.73*q.y+q.z)+.68*sin(1.37*q.x-.54*q.y-1.6*q.z);
  float grain=threadBand(dot(local,vec3(-53.,96.,38.))+1.5*tension);
  float flex=min(min(abs(local.y-.19),abs(local.y-.51)),
                 min(abs(local.y-.92),abs(local.y-1.18)));
  float fold=local.y*119.+tension*2.35+q.x+grain*.42;
  float ridge=threadBand(fold)*(1.-smoothstep(.01,.132,flex));
  float aa=clamp(.53*length(fwidth(local)),.0004,.012);
  float relief=0.,bare=0.;
  vec4 cloth=fabric;
  if(pattern>.5){
    cloth=surfaceKit(local,pattern-1.,aa,fabric.r,relief,bare);
    vis.rg*=fabric.gb;
  }
  // A fitted suit has skin, silicone and foam in one continuous surface.
  float kind=floor(swatch.x+.5);
  if(pattern>.5)kind=bare>.5?${finish.skin}.:local.y>1.515?${finish.rubber}.:${finish.foam}.;
  else if(kind==${finish.skin}.)bare=1.;
  float clothPanel=step(.5,kind)*(1.-step(${finish.leather}.,kind));
  // Free water changes the specular lobe. Absorbed water darkens
  // fibres for much longer, without keeping the same polished surface.
  // Dry exposed ridges before the recessed weave. The contrast is
  // strongest halfway through drying and disappears at either end.
  float seam=.32*grain-.31*ridge+.23*sin(dot(local,vec3(19.,34.,-27.)));
  float soaked=damp.y*(1.+seam*(1.-damp.y))*(1.-bare);
  float flow=damp.z,wet=damp.x;
  // A receding film breaks up first on the exposed ridges. Vary
  // adhesion on garment scales, independently of the fine weave.
  float mobile=pattern>.5?sqrt(max(wet,0.)):wet;
  float retention=0.;
  float neoprene=step(.5,pattern)*(1.-bare)*(1.-smoothstep(1.48,1.53,local.y));
  if(neoprene>0. && mobile>.002){
    vec2 folds=sin(vec2(dot(local,vec3(37.,18.,-25.)),dot(local,vec3(-53.,21.,46.)))+1.6*seam);
    retention=neoprene*(.56*folds.x+.47*folds.y-.34*ridge);
    mobile=clamp(mobile+.72*retention*mobile*(1.-mobile),0.,1.);
  }
  float sheen=mobile+(1.-mobile)*soaked*(pattern>.5?.57:.14);
  vec2 filmCover=vec2(0.);
  vec3 filmSlope=vec3(0.);
  if(contact>.003 && mobile>.002 && aa<.007){
    vec3 weights=pow(abs(restN),vec3(6.));
    weights/=max(.0001,dot(weights,vec3(1.)));
    float discharge=sqrt(flow)*(1.36-.36*flow);
    vec4 x=rivulets(local.zy,fall.zy,aa,weights.x,discharge);
    vec4 y=rivulets(local.xz,fall.xz,aa,weights.y,discharge);
    vec4 z=rivulets(local.xy,fall.xy,aa,weights.z,discharge);
    float amount=smoothstep(.003,.033,contact)*(1.-smoothstep(.003,.007,aa))
      *smoothstep(.002,.25,mobile)*clamp(.86+.32*retention,.35,1.);
    filmCover=amount*(x.xy+y.xy+z.xy);
    filmSlope=amount*vec3(y.z+z.z,x.w+z.w,x.z+y.w);
  }
  float bead=filmCover.x,trace=filmCover.y;
  sheen=mix(sheen,1.,trace);
  relief+=dressSurface(local,kind,sheen,cloth);
  // Pull the film, fabric and fold slopes through the articulated surface.
  vec3 dx=dFdx(world),dy=dFdy(world);
  vec3 a=cross(dy,n),b=cross(n,dx);
  float det=dot(dx,a);
  vec3 gradient=(dFdx(relief)-dot(dFdx(local),filmSlope))*a+
    (dFdy(relief)-dot(dFdy(local),filmSlope))*b;
  gradient*=sign(det)/max(abs(det),1.e-7);
  n=normalize(n-gradient*inversesqrt(1.+3.*neoprene*dot(gradient,gradient)));
  float darkening=mix(pattern>.5?.17:.27,.065,bare);
  vec3 base=cloth.rgb*(1.+clothPanel*(.014*grain+.047*ridge)-darkening*wet*(1.-.6*soaked)-.49*soaked);
  if(pattern>.5){
    base*=1.+.026*grain-.053*retention*mobile;
    // Skin in contact with a sunlit lake receives a cool, broad fill
    // in the lower hemisphere. Preserve the warmth of the inner palm.
    base+=bare*vec3(.012,.017,.016)*smoothstep(-.8,.9,-n.y);
    // The brow shelters the eyes, water bounces a cooler light upward.
    base+=max(0.,-n.y)*vec3(.001,.004,.004);
  }
  float occlusion=.56+.44*smoothstep(.02,.13,min(abs(local.y-1.519),abs(local.y-.995)));
  if(pattern>.5)occlusion=1.-.49*fabric.a;
  // Occlusion between the thighs and beneath the cap brim and pack.
  occlusion*=1.-.33*(1.-smoothstep(.015,.078,abs(local.x)))*smoothstep(.45,.91,local.y)*(1.-smoothstep(.94,1.04,local.y));
  if(pattern<.5){
    occlusion*=1.-.4*smoothstep(1.59,1.68,local.y)*(1.-smoothstep(1.69,1.71,local.y))*smoothstep(.02,.11,local.z);
    occlusion*=1.-.38*(1.-smoothstep(.1,.18,abs(local.x)))*smoothstep(1.08,1.24,local.y)
      *(1.-smoothstep(1.38,1.49,local.y))*smoothstep(-.17,-.136,local.z)*(1.-smoothstep(-.136,-.04,local.z));
  }else{
    // Soft contact shadows below the chin and between arm and chest.
    float chin=1.-smoothstep(.007,.081,abs(local.y-1.534));
    float inner=1.-smoothstep(.018,.083,abs(abs(local.x)-.144));
    occlusion*=1.-.62*chin*smoothstep(-.01,.066,local.z);
    occlusion*=1.-.41*inner*smoothstep(1.05,1.3,local.y)*(1.-smoothstep(1.3,1.39,local.y));
  }
  vis.g*=occlusion;
  vis.r*=mix(.45,1.,occlusion);
  if(waterPass==1||submergedView){
    float depth=max(0.,-contact);
    vec3 view=waterPass==1?-refract(-eye,vec3(0.,1.,0.),1./1.333):eye;
    vec3 lit=suitLight(base,n,view,cloth.a,vis,wave.xyz,depth);
    if(waterPass==1){
      gl_FragColor=vec4(lit,(oceanParams.x>0.?1.2:.25)+oceanDatum-world.y);
      return;
    }
    float reach=length(cameraPosition-world);
    float eyeDepth=abs(cameraPosition.y-oceanLevel);
    if(mirrorEye){
      // The underside pass removes its virtual foreground and replaces
      // it with the real surface-to-eye path. Match that inverse exactly.
      float front=min(10.,reach*eyeDepth/max(.001,eyeDepth+depth));
      vec3 exitLight=swimmerPath(lit,waterLight,depth,0.,reach-front,0.);
      vec3 background=skyFill*vec3(.008,.102,.124);
      gl_FragColor=vec4(mix(background,exitLight,exp(-vec3(.26,.095,.071)*front)),1.);
    }else{
      vec3 colour=swimmerPath(lit,waterLight,depth,eyeDepth,reach,0.);
      gl_FragColor=vec4(dayDisplay(colour),1.);
    }
    return;
  }
  // A continuous film narrows the lobe but the foam backing keeps
  // part of the neoprene visibly rough. Do not polish it like plastic.
  float rough=cloth.a*(1.-.36*sheen-.25*bead-.11*soaked);
  if(pattern>.5)rough=cloth.a*(1.-(.29+.165*bare-.155*neoprene)*sheen-.15*bead
    +.032*grain-.042*retention*mobile);
  // A narrow transparent rivulet reflects the sky on top of the
  // diffuse, dark neoprene even after the leading bead has passed.
  rough=mix(rough,.29,.54*trace);
  vec3 radiance=dayCoated(base*(1.-.14*trace),n,eye,rough,vis,.44+.32*sheen);
  if(bare>.5){
    // Only the diffuse lobe wraps around the terminator. Red light
    // travels further through a fingertip or ear than blue light.
    float cosine=dot(sun,n);
    vec3 radius=vec3(.305,.247,.192);
    vec3 wrap=max(vec3(0.),(cosine+radius)/(1.+radius))-max(0.,cosine);
    float thin=max(1.-smoothstep(.11,.18,local.y),
      max(step(1.9,pattern),smoothstep(.065,.092,abs(local.x))*step(1.6,local.y)));
    radiance+=base*dayBeam*vis.r*(.51*wrap+thin*max(0.,-cosine)*vec3(.036,.016,.009));
    // Broad light reflected from the water enters the underside of
    // the chin, cheek and fingers in the shade of the moving arm.
    float fill=smoothstep(-.8,.84,-n.y)*(1.-smoothstep(.18,1.01,contact));
    radiance+=base*skyFill*vec3(.095,.186,.216)*fill*occlusion;
  }
  float edge=1.-clamp(dot(n,eye),0.,1.);
  radiance+=dayBeam*(.066*vis.r*edge*edge*edge*max(0.,dot(n,sun)));
  // Smooth wet material picks up the sky, including on the dark side of
  // the shoulders. The edge response is strongest on the glasses.
  vec3 reflected=reflect(-eye,n);
  vec3 sky=daySky(reflected);
  radiance+=min(sky,vec3(1.6))*smoothstep(-.17,.54,reflected.y)*
    dayFresnel(1.-edge,.032)*(.38*sheen+.68*(1.-smoothstep(.23,.41,cloth.a)));
  // A convex bead only glints where the meniscus reflects the sky.
  // Its opposing side picks up the darker, green lake below the bank.
  vec3 wetEnvironment=mix(skyFill*vec3(.018,.075,.069),min(sky,vec3(2.)),
    smoothstep(-.075,.18,reflected.y));
  // Even a front-facing pixel covers the steep shoulders of a
  // millimetre-scale water lens. Integrate their glancing reflection
  // separately from the nearly flat surrounding garment. The narrow
  // head catches the sky while the recessed trail stays darker.
  float curve=clamp(1.81*bead+.18*trace,0.,1.);
  float horizon=smoothstep(-.54,.48,reflected.y);
  vec3 arc=skyFill*mix(vec3(.045,.126,.136),vec3(.58,.73,.92),horizon);
  float meniscus=dayFresnel(1.-edge,.0204)*min(1.,.89*bead+.43*trace);
  radiance=mix(radiance,arc,vis.g*curve*(.037+.113*curve));
  radiance=mix(radiance,wetEnvironment,meniscus*vis.g);
  if(pattern<.5 && cloth.a<.2){
    // The small mirrored lenses turn with the head. Below the
    // horizon they see the moving lake. Above it they pick up the
    // actual reflected bank when it is on screen.
    vec3 lensSky=min(sky,vec3(2.));
    if(waterPass==2&&!mirrorPass&&reflected.y>0.)
      lensSky=reflectedBank(reflected);
    vec3 lake=skyFill*vec3(.014,.092,.098)*(.55+.45*max(0.,dot(n,sun)));
    float horizon=smoothstep(-.032,.04,reflected.y);
    vec3 lens=mix(lake,lensSky,horizon);
    float coat=dayFresnel(1.-edge,.18);
    radiance=mix(radiance*.54,lens*vec3(.71,.91,1.),coat);
  }
  if(pattern>.5){
    float gloss=sheen*max(bare,1.-smoothstep(.53,.62,cloth.a));
    float fresnel=dayFresnel(1.-edge,.034);
    vec3 lake=skyFill*vec3(.036,.126,.135);
    vec3 environment=mix(lake,min(sky,vec3(2.)),smoothstep(-.065,.16,reflected.y));
    radiance+=gloss*fresnel*environment*.91;
  }
  if(!mirrorEye && (world.y<.20||oceanParams.x>0.) && wakeChart.z>0.) {
    float film=dayFresnel(max(0.,eye.y),.0204);
    if(waterPass==0 && contact<0.){
      float depth=max(0.,-contact);
      float immersed=smoothstep(0.,.006+1.5*aa,depth);
      // Trace the same screen ray as the surrounding lake. The apparent
      // vertex position has already moved under refraction, so the bare
      // vector from the unrefracted body cannot match across its silhouette.
      vec2 ndc=2.*gl_FragCoord.xy/size-1.;
      vec3 ray=normalize(vec3(ndc.x/projectionMatrix[0][0],ndc.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix));
      vec2 p=oceanParams.x>0.?surfaceXZ:cameraPosition.xz+ray.xz*(cameraPosition.y/max(.01,-ray.y));
      mat2 dp;
      vec4 wake;
      float broken;
      vec3 waterNormal=waterFacet(p,ray,dp,wake,broken);
      eye=-ray;
      float facing=max(0.,dot(eye,waterNormal));
      film=dayFresnel(facing,.0204);
      vec3 view=-refract(-eye,waterNormal,1./1.333);
      // The short wake can tilt both rays at contact. Deeper down the
      // solar entry and viewing exit cease to share the same facet.
      vec3 lit=suitLight(base,n,view,cloth.a,vis,wave.xyz,depth);
      float exitDepth=max(0.,wake.z-world.y);
      float path=exitDepth/max(.36,view.y);
      vec3 transmitted=swimmerPath(lit,waterLight,exitDepth,0.,path,clamp(wake.a,0.,1.));
      vec3 r=reflect(ray,waterNormal);
      r.y=max(r.y,-.35*ray.y);
      r=normalize(r);
      vec3 reflectedSky=reflectedBank(r);
      transmitted+=bubbleLight(wake.a,facing,vis.r);
      transmitted+=dayBeam*pow(max(0.,dot(r,sun)),1650.)*vis.r;
      vec3 water=mix(transmitted,reflectedSky,film);
      if(inspectWaves)water=mix(water,waveDisplay(p),.63);
      radiance=mix(radiance,water,immersed);
    }
    // A wet meniscus climbs the suit. Air riding over the submerged
    // side should remain visible even as the arm passes beneath it.
    float rim=1.-smoothstep(.0008,.003+.48*aa,abs(contact-.003));
    radiance=mix(radiance,skyFill*vec3(.62,.78,.81),rim*(.052+.12*film+.087*wave.a));
  }
  gl_FragColor=vec4(mirrorEye?radiance:dayDisplay(radiance),1.);
}`;

// Build absolute bind-to-pose matrices once per frame. The GPU deforms
// the same indexed geometry in the direct view and the lake's reflection.
export function createAvatar({sun,light,height,wardrobe}){
  // Only the immutable bind pose is common to sites on one renderer.
  // Never reuse joint, moisture or contact state between actors.
  const outfits=wardrobe??[];
  outfits[0]??=outfit();
  // Keep the original shoulder, limb and contact indices stable. Each
  // segment begins at its own bind-space pivot (metres above the sole).
  const vertebrae=[0,15,16,1],pivots=[hip,1.025,1.158,1.274];
  const joints=Array.from({length:17},()=>new T.Matrix4());
  const rotations=joints.map(()=>new T.Quaternion());
  const moisture=new Float32Array(joints.length*3),anchors=[8,7,4,8,12,3,6,10,1,8,11,2,5,9,0];
  const sections=new Float32Array(9*3),transport=new Float32Array(26);
  const fingers=createHands(),breathing=new T.Vector2();
  const uniforms={...fingers.uniforms,blink:{value:0},breathing:{value:breathing},sun:{value:sun},...light.uniforms,joints:{value:joints},rotations:{value:rotations},
    submergedView:{value:false},waterPass:{value:0},moisture:{value:moisture},sections:{value:sections},transport:{value:transport}};
  const material=new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,name:'Nadir · explorer'});
  const mesh=new T.Mesh(outfits[0],material);
  mesh.name='Explorer';
  const pivot=new T.Vector3(),p=new T.Vector3(),q=new T.Vector3();
  const down=new T.Vector3(0,-1,0),dir=new T.Vector3();
  const euler=new T.Euler(),rotation=new T.Quaternion(),offset=new T.Vector3();
  function connect(id,x,y,point){
    const m=joints[id].makeRotationFromQuaternion(rotation);
    m.setPosition(offset.set(-x,-y,0).applyQuaternion(rotation).add(point));
  }
  function turn(id,x,y,point,pitch,yaw=0,roll=0){
    rotation.setFromEuler(euler.set(pitch,yaw,roll,'YXZ'));
    connect(id,x,y,point);
  }
  // Bounded joint velocities keep a change from underwater recovery to
  // crawl from snapping a forearm through an almost opposite direction.
  // Remember directions BEFORE solver pitch and roll, in the body frame.
  const axes=Array.from({length:6},()=>new T.Vector3());
  // Distal pressure is measured in world space. Filter it there so a
  // turn cannot rotate the previous impulse along with the swimmer.
  const pressure=Array.from({length:4},()=>new T.Vector3());
  const yielding=new T.Vector3(),untilt=new T.Quaternion();
  function localLoad(member,sn,cs,tilted){
    const {x,y,z}=pressure[member];
    yielding.set(cs*x-sn*z,y,sn*x+cs*z);
    if(tilted)yielding.applyQuaternion(untilt);
    return yielding;
  }
  const turnAxis=new T.Quaternion(),bendPalm=new T.Quaternion(),chestInverse=new T.Quaternion();
  function aim(id,x,y,point,dx,dy,dz,dt,pronation=0){
    const index=id<9?id-6:id-9,axis=axes[index];
    dir.set(dx,dy,dz).normalize();
    const palm=y===wrist;
    // The wrist gives first, the forearm next. Keep the final wrist
    // constraint and velocity bounds independent of water pressure.
    if(yielding.lengthSq()>0)dir.addScaledVector(yielding,palm?1:y===elbow?.65:.23).normalize();
    if(dt>=0){
      // Short arc blend. At normal walking speeds the arm follows the
      // target directly, with more lag towards the end of the chain.
      const speed=(palm?10:12)+3*smooth(pace,4.6,6.4);
      const angle=Math.acos(clamp(axis.dot(dir),-1,1));
      if(angle>speed*dt){
        turnAxis.setFromUnitVectors(axis,dir);
        axis.applyQuaternion(turnAxis.slerp(identity,1-speed*dt/angle));
      }else axis.copy(dir);
    }else axis.copy(dir);
    if(palm){
      // Transport the forearm frame into the hand instead of orienting
      // the fingers independently. Keep the knuckles in line on the
      // power stroke and allow a soft trailing wrist on recovery.
      bendPalm.setFromUnitVectors(axes[index-1],axis);
      // Preserve anatomical wrist flexion even when the recovering
      // forearm has been lifted against a downward wave-induced roll.
      const bend=2*Math.acos(Math.min(1,bendPalm.w));
      bendPalm.slerp(identity,1-Math.min(.54,.44/Math.max(.001,bend)));
      rotation.premultiply(bendPalm);
    }else rotation.setFromUnitVectors(down,axis);
    if(y===shoulder){
      // Remove part of the twist in the rib cage frame. Resolve the
      // half-turn towards the same side throughout the overhead arc,
      // so crossing vertical cannot flip the seam at the deltoid.
      const local=turnAxis.copy(chestInverse).multiply(rotation);
      const side=Math.sign(x);
      pronation*=-side*1.14*Math.atan2(Math.max(0,side*local.y),Math.max(.03,local.w));
    }
    if(pronation)rotation.multiply(localRoll.setFromAxisAngle(longAxis,pronation));
    connect(id,x,y,point);
  }
  // Hands, toes, mouth, shoulders, sternum, pelvis, elbows, knees and
  // crown. Pairs use the same anatomical order as the wake contacts.
  const points=Array.from({length:14},()=>({x:0,y:0,z:0}));
  const contacts=points.slice(0,4),mouth=points[4],eyes=new T.Vector3();
  const tips=Array.from({length:10},()=>new T.Vector3());
  // The bind pose faces +Z, so local -X is the wearer's right.
  // Keep the sole probes independent of the 14 fluid/collision points.
  const soles=sides.map(s=>({side:-s,heel:{},ball:{}}));
  const contact={};
  const orient=new T.Matrix4(),localRoll=new T.Quaternion(),identity=new T.Quaternion(),longAxis=new T.Vector3(0,1,0);
  const armMotion=new Float32Array(9),under=new Float32Array(9);
  // Express gravity in the frame preceding the solver's pitch and roll.
  // Change only the elevation of the free segment: the upper arm still
  // leads, and neither bone can stretch to reach a high target.
  const up=new T.Vector3(),blade=new T.Vector3(),ankleTarget=new T.Vector3();
  function clearWater(i,s,anchor,span,floor,amount){
    if(!amount)return;
    const axis=dir.set(s*armMotion[i],armMotion[i+1],armMotion[i+2]).normalize();
    const vertical=axis.dot(up);
    const bottom=clamp((floor-anchor)/span,-.96,.955);
    if(vertical>=bottom||vertical<-.9999)return;
    const y=mix(vertical,bottom,amount);
    axis.addScaledVector(up,-vertical).setLength(Math.sqrt(1-y*y)).addScaledVector(up,y);
    armMotion[i]=s*axis.x;
    armMotion[i+1]=axis.y;
    armMotion[i+2]=axis.z;
  }
  // Both links are 425 mm. The target is an ankle in the untilted
  // skeleton, whether set by a planted sole or a blocked kick.
  function placeLeg(id,lx,target,thigh=0,shin=0,thighRoll=0,shinRoll=0,blend=0){
    p.set(lx,hip,0).applyMatrix4(joints[0]);
    const dz=target.z-p.z,dy=p.y-target.y;
    const open=Math.asin(clamp((target.x-p.x)/(hip-heel),-1,1));
    const span=(hip-heel)*Math.cos(open);
    const bend=Math.acos(clamp(Math.hypot(dy,dz)/span,0,1)),a=-Math.atan2(dz,dy);
    turn(id,lx,hip,p,mix(a-bend,thigh,blend),0,mix(open,thighRoll,blend));
    q.set(lx,knee,0).applyMatrix4(joints[id]);
    turn(id+1,lx,knee,q,mix(a+bend,shin,blend),0,mix(open,shinRoll,blend));
    p.set(lx,heel,0).applyMatrix4(joints[id+1]);
  }
  // Angular impulse around the joint supporting the struck segment.
  // Keep the response in world axes when the player turns. The pelvis
  // translation and horizontal momentum belong to the walker.
  const recoil=[
    [[15,16,1,2,6,7,8,12,13,14],0,1.025,13],
    [[12,13,14],arm,shoulder,17],[[6,7,8],-arm,shoulder,17],
    [[9,10,11],.094,hip,21],[[3,4,5],-.094,hip,21],
  ].map(([bones,x,y,frequency])=>({bones,x,y,frequency,
    angle:new T.Vector3(),rate:new T.Vector3()}));
  const contactJoint=[1,2,3,4,0,0,0,0,0,1,2,3,4,0];
  const impulse=new T.Vector3(),lever=new T.Vector3();
  let acting=false;
  function impact(member,jx,jy,jz){
    if(!points[member]||!Number.isFinite(jx+jy+jz))return;
    const id=contactJoint[member];
    impulse.set(jx,jy,jz);
    function kick(index,anchor,inverseInertia){
      const response=recoil[index];
      lever.subVectors(points[member],points[anchor]).cross(impulse);
      response.rate.addScaledVector(lever,inverseInertia).clampLength(0,index===0?2.3:index>2?2.8:7);
      if(response.rate.lengthSq()>1e-6)acting=true;
    }
    if(id)kick(id,id===1?5:id===2?6:8,id<=2?1.9:.33);
    // Transfer only a small fraction of a hand or foot blow to the trunk.
    kick(0,member===8?7:8,id?.027:.18);
  }
  function recover(dt,sn,cs){
    acting=false;
    for(const {bones,x,y,frequency,angle,rate} of recoil){
      // Exact critically damped spring, including a long idle frame.
      const e=Math.exp(-frequency*dt);
      offset.copy(rate).addScaledVector(angle,frequency);
      angle.addScaledVector(offset,dt).multiplyScalar(e).clampLength(0,.28);
      rate.addScaledVector(offset,-frequency*dt).multiplyScalar(e);
      if(angle.lengthSq()+rate.lengthSq()*.003<1e-8){
        angle.setScalar(0);rate.setScalar(0);
        continue;
      }
      acting=true;
      const theta=angle.length();
      if(theta<1e-7)continue;
      dir.set(cs*angle.x-sn*angle.z,angle.y,sn*angle.x+cs*angle.z).multiplyScalar(1/theta);
      p.set(x,y,0).applyMatrix4(joints[bones[0]]);
      orient.makeRotationAxis(dir,theta);
      orient.setPosition(offset.copy(p).applyMatrix4(orient).negate().add(p));
      for(const bone of bones)joints[bone].premultiply(orient);
    }
  }
  let phase=0,previous=0,lastTime,pace=0,extension=0,verticalTravel=0,dive=0,emerge=0,neckLift=0;
  let stoppedAt,supportFoot,previousYaw,settling=false;
  function reset(){
    lastTime=undefined;
    phase=previous=pace=extension=verticalTravel=dive=emerge=neckLift=0;
    moisture.fill(0);
    transport.fill(0);
    sections.fill(0);
    for(const {rate,angle} of recoil){rate.setScalar(0);angle.setScalar(0);}
    acting=false;
    stoppedAt=supportFoot=undefined;
    settling=false;
    for(const sole of soles)sole.fixed=sole.swinging=false;
  }
  // The actual camera distance is known only after the pose is solved.
  // Choosing a cached mesh must not advance contacts or gait a second time.
  function selectOutfit({wetsuit=false,close=false,portrait=false}){
    const model=portrait&&!wetsuit?4:(close||portrait?2:0)+(wetsuit?1:0);
    mesh.geometry=outfits[model]??=outfit(wetsuit,close||portrait,portrait);
  }
  function update({x,z,yaw,elapsed,distance,speed,swim:immersion,base,dive:targetDive=0,pitch=0,roll=0,wetsuit=false,velocity=0,close=false,portrait=false,
    depth=0,thrust=0,support=1-immersion,emerge:surfacing=0,grounded,relativeVelocity=velocity,surfaceHeight=0},surfaceAt,reactions){
    selectOutfit({wetsuit,close,portrait});
    const phaseBlink=(elapsed+.42*Math.sin(.63*elapsed))%3.8;
    uniforms.blink.value=smooth(phaseBlink,2.1,2.168)*(1-smooth(phaseBlink,2.18,2.294));
    mesh.rotation.y=yaw+Math.PI;
    mesh.position.set(x,base,z);
    const sn=Math.sin(mesh.rotation.y),cs=Math.cos(mesh.rotation.y);
    // Let the shoulders and hands settle into place at starts and stops.
    const dt=elapsed-lastTime;
    const continuous=dt>=0&&dt<.5&&distance>=previous;
    // Buoyancy starts well before push-off. Keep the wading gait and
    // the same world-space foot locks as the pressure recorder until
    // the walker reaches swimming depth. Use the actual gap to release
    // the kick gradually when a wave floats the walker off the bed.
    const gap=!grounded&&depth<1.56&&depth>0&&immersion>0?base-height(x,z):0;
    const pushOff=Math.max(smooth(depth,1.3,1.56),smooth(gap,0,.24));
    const swim=depth>0?immersion*pushOff:immersion;
    const response=continuous?1-Math.exp(-dt*12):1;
    for(const force of pressure)force.multiplyScalar(1-response);
    if(reactions&&continuous)for(const {member,fx,fy,fz} of reactions){
      if(member===undefined)continue;
      // Stations report force ON the water. Limit compliance even when
      // a fast hand slaps the surface or a foot hits a steep wave.
      dir.set(-fx,-fy,-fz).multiplyScalar(member<2?.004:.0025).clampLength(0,.17);
      pressure[member].addScaledVector(dir,response);
    }
    // At low refresh rates the interpolated controller speed can still
    // be positive for twelve physics ticks after travel has stopped.
    const gaitSpeed=continuous&&dt>1e-8&&swim===0?(distance-previous)/dt:speed;
    pace=continuous?mix(pace,gaitSpeed,1-Math.exp(-dt*13)):speed;
    dive=continuous?mix(dive,targetDive,1-Math.exp(-dt*5)):targetDive;
    // Positive heave also occurs every time the swimmer rides a crest.
    // Only brace out of a pull after actual immersion, otherwise each
    // upward bob interrupts the recovery and drags the hand back down.
    const braceRise=surfacing*mix(1,smooth(dive,.025,.22),smooth(pace,.18,1.15));
    emerge=continuous?mix(emerge,braceRise,1-Math.exp(-dt*4.5)):braceRise;
    lastTime=elapsed;
    // Treading to crawl lifts both legs. Limit that rotation so an
    // ordinary push-off cannot drive the head into an accidental dive.
    const requested=smooth(pace,0,1.15);
    // A dive command can accelerate the tuck but cannot bypass its
    // rate limit. Otherwise a mid-push dive teleports the feet aft.
    const extensionRate=thrust>0?1.6:1.05;
    const limited=continuous?clamp(requested,extension-dt*1.6,extension+dt*extensionRate):requested;
    extension=mix(requested,limited,smooth(swim,.15,.86));
    const move=extension,run=smooth(pace,1.8,4.4);
    // Integrate actual travel so the stride doesn't jump when changing
    // speed. During stance the foot moves backwards exactly as far as
    // the body advances, independently of refresh rate.
    // Load the feet as the bed comes into reach. Short steps, longer
    // double support and a little knee flexion absorb the transfer.
    const wade=smooth(depth,.06,.93)*(1-swim);
    const jog=4*run*(1-run);
    // Both feet share load briefly in a walk. At speed the shorter
    // support leaves a true flight phase between consecutive contacts.
    // Measure the hillside over a wider baseline than a pressure mark.
    // Take shorter uphill/downhill steps and narrow the lateral stagger
    // across a bank. Keep the same duty cycle and integrate actual travel.
    const forwardGrade=swim<1?grade(height,x,z,sn,cs):0;
    const crossGrade=swim<1?grade(height,x,z,cs,-sn):0;
    const steep=smooth(Math.hypot(forwardGrade,crossGrade),.18,.88)*(1-swim);
    const climb=steep*forwardGrade,descent=Math.max(0,-climb);
    const turnAngle=continuous?Math.abs(Math.atan2(Math.sin(yaw-previousYaw),Math.cos(yaw-previousYaw))):0;
    previousYaw=yaw;
    // Let the feet step through a tight turn. A fixed world bearing
    // cannot follow the body through more than a quarter-turn.
    // Above a run, both step length and turnover increase. In deep water
    // and on abrupt grades there is little room to drive off the toes.
    const sprint=smooth(pace,4.35,6.4)*(1-swim)*(1-wade)*(1-steep);
    const drive=run*(1-swim)*(1-wade)*(1-steep);
    const contactLength=mix(.818-.065*smooth(pace,4.6,6.4)*sprint,.614,wade);
    const curve=turnAngle>1e-6&&distance>previous&&swim===0?
      1.57*(distance-previous)/(contactLength*turnAngle):1;
    const shortening=clamp(curve,.12,1-steep*(.18+.23*smooth(Math.abs(forwardGrade),.12,.84)));
    const extraStride=.36*clamp(pace-4.6,0,1.8)*smooth(pace,4.6,4.9);
    const levelStride=mix(mix(1.47,2.88,run)+extraStride*(1-swim)*(1-steep),1.04,wade);
    const stride=levelStride*shortening;
    const stance=contactLength/levelStride;
    // Interpolate the actual contact distance, not its fraction of a
    // varying stride. The latter overextends the knee at a jogging pace.
    const landing=mix(mix(.343,.326,run)-.082*drive-.049*sprint,.307,wade)*shortening+.067*climb;
    if(distance<previous){phase=0;previous=0;}
    const stopped=gaitSpeed<.045&&swim===0;
    // Pivot briefly on the ball, then take a recovery step before a
    // stationary turn leaves the feet crossed under the pelvis.
    const inside=f=>f.side*((f.wx-x)*cs-(f.wz-z)*sn)>-.025;
    const crossed=continuous&&stopped&&elapsed-stoppedAt>=.51&&soles.some(inside);
    const stopping=continuous&&stopped&&(stoppedAt===undefined||crossed);
    const starting=continuous&&!stopped&&stoppedAt!==undefined&&swim===0;
    if(stopping){
      // Brake over the loaded leg, then finish the airborne step.
      // A widely trailing support foot takes one short recovery step.
      const score=f=>(f.fixed?0:1)+(inside(f)?.4:0)+Math.abs(f.travel);
      supportFoot=score(soles[0])<score(soles[1])?soles[0]:soles[1];
      stoppedAt=elapsed;
    }else if(starting){
      const planted=soles[0].travel>soles[1].travel?soles[0]:soles[1];
      const supportPhase=clamp((landing-planted.travel)/stride,.097,.23);
      phase=supportPhase+(planted===soles[0]?.5:0);
    }
    if(!stopped)stoppedAt=undefined;
    else if(!continuous){stoppedAt=elapsed-1;supportFoot=undefined;}
    const brake=stopped?elapsed-stoppedAt:0;
    settling=swim===0&&(!stopped||brake<.51);
    phase=(phase+(distance-previous)/stride)%1;
    previous=distance;
    const cycle=tau*phase,wave=Math.cos(cycle),weight=Math.sin(cycle+.49*run);
    const breath=Math.sin(elapsed*1.93);
    // At zero forward speed a vertical dive still needs a pull and kick.
    // Integrate through stops to avoid resetting the limb phase mid-stroke.
    if(!continuous||elapsed===0)verticalTravel=0;
    else verticalTravel+=Math.min(.1,dt)*dive*(1-move)*(.54+.72*Math.abs(relativeVelocity));
    // Never scale accumulated travel by a pose blend. That would replay
    // every previous kick backwards on the way out of a long dive.
    const travel=distance+verticalTravel,stroke=tau*travel/2.39,scull=elapsed*3.13;
    const crawl=move*swim*(1-dive)*(1-emerge),land=move*(1-swim),rest=(1-move)*(1-swim);
    const glide=(move+(1-move)*dive)*(1-.26*emerge);
    const lean=mix(.076+.052*move+.095*run+.092*wade+.13*steep*forwardGrade,
      mix(.22+1.092*move,1.48+.034*Math.cos(scull)*(1-move),dive)*(1-.22*emerge),swim);
    // The solver supplies the actual bobbing and pitch. Keep the centre
    // of the chest at a similar height as the spine turns horizontal.
    const spine=hip+mix(.49*(1-Math.cos(lean)),.414,dive*(1-emerge))*swim;
    // Peak compression follows mid-support. Carry the last filtered load
    // into the hip abductor response without changing an anchored footprint.
    const compression=Math.cos(2*cycle-1.42+.29*sprint);
    const supportSide=continuous?clamp((soles[1].load-soles[0].load)*.48,-1,1):0;
    const shift=drive*land*(.83*weight+.17*supportSide);
    // Flex before a steep step instead of dropping the pelvis in the
    // last few frames, when the downhill leg is already at full reach.
    const braceHeight=.025*steep+.095*Math.abs(climb);
    const rise=land*(mix(-.014-.069*wave*wave,-.066+.019*sprint-(.044-.009*sprint)*compression,run)-.015*jog-braceHeight)
      -.039*wade*(1-.5*support);
    const tread=swim*(1-move)*(1-dive);
    const divePhase=tau*travel/2.95;
    // Let the ribs open before the face turns. On the following length
    // of the reach it is the supporting arm that keeps the head up.
    const inhale=smooth(Math.cos(stroke*.5-2.13),.788,.989)*crawl;
    const ribs=smooth(Math.cos(stroke*.5-2.02),.716,.995)*crawl;
    const kickPhase=3*stroke+.96+.12*Math.sin(stroke)+.14*ribs;
    const submerged=swim*dive,undulation=submerged*(1-.4*emerge);
    const uncoil=swim*(.105*emerge+.044*dive*clamp(relativeVelocity,-1,1));
    const transfer=4*wade*support*(1-support);
    const weightShift=.043*weight*land+(.046+.014*breath)*rest+.038*tread*Math.sin(scull);
    pivot.set((.034-.014*run)*weight*land+.004*shift+.041*rest*(1-steep)+.032*crawl*Math.sin(stroke)+.014*transfer*weight*move,
      spine+rise-.022*rest+.0035*breath,0);
    // The reach travels down the spine to the hips, while the alternating
    // kick rolls the pelvis first. Each link starts exactly where its
    // parent ends, even when the solver has pitched the whole body.
    let twist=0;
    for(let i=0;i<vertebrae.length;i++){
      const t=i/3,lag=1-t,at=pivots[i];
      const flex=undulation*mix(.098,.042,t)*Math.cos(divePhase-2.12*lag)
        +uncoil*(.86-1.6*t)+.011*breath*rest*t
        -ribs*t*(.071+.042*t)+.023*crawl*t*Math.cos(2*stroke-.35);
      // The hips bring the swinging leg through first. The shoulders
      // counter-rotate a little later and absorb the loading impulse.
      const brace=transfer*(.038+.024*move*Math.cos(2*cycle-.42))*(1.15-t)
        +land*t*(.014+.032*run)*Math.cos(2*cycle-.95-.62*t);
      // The waist resists the lateral pull at the shoulder. Bend in the
      // horizontal plane first and let the pelvis follow the rib cage.
      const side=mix(-(.114+.046*drive+.026*sprint)*Math.cos(cycle+.18*drive)*land+.088*rest,
        (.14+.064*run)*Math.cos(cycle-.31)*land-.14*rest,t)
        +(.052-.142*t)*crawl*Math.sin(stroke-.63*lag)+.047*ribs*t;
      const balance=weightShift*(.45+.55*t)+lag*(.042*shift+.024*drive*land*supportSide)+transfer*move*weight*(.021-.046*t)
        +steep*crossGrade*(.22-.26*t)
        -.067*land*t*Math.sin(cycle-.18);
      // The torso rolls into the extension. The hip follows the
      // thorax and absorbs the faster oscillation of the legs.
      twist=-.535*crawl*(.39+.61*t)*Math.sin(stroke+.32-.66*lag)
        +crawl*lag*.043*Math.sin(kickPhase+.28-.56*t)
        +ribs*.112*t
        +undulation*(.072*t*Math.sin(divePhase+.29-.93*lag)-.092*lag*Math.sin(kickPhase+.48-.67*t));
      if(i)p.set(0,at,0).applyMatrix4(joints[vertebrae[i-1]]);
      // Separate pelvic pitch from the trunk lean. The lumbar links
      // absorb anterior tilt on landing and unwind as the hip extends.
      const tilt=drive*land*lag*(-.065+.034*Math.cos(2*cycle-.46))+.055*sprint*land*t;
      rotation.setFromEuler(euler.set(lean+flex+brace+tilt,side,balance,'YXZ'));
      rotation.multiply(localRoll.setFromAxisAngle(longAxis,twist));
      connect(vertebrae[i],0,at,i?p:pivot);
    }
    // Work in world space while the sole is bearing weight. The ankle
    // is a joint 80 mm above the heel, not the centre of rotation on
    // the ground. The first pivot is the heel, the last is the ball.
    const legReach=.848-.006*steep;
    const pad=wetsuit?.0048:0;
    let lower=0,loading=0;
    for(const sole of soles){
      const s=-sole.side,lx=.094*s;
      const t=(phase+(s<0?.5:0))%1;
      const step=mix(move,smooth(pace,0,.49),wade);
      const strike=1-mix(.048,.019,run)*(1-.36*wade);
      // Deceleration lengthens stance on the next step. Moving the
      // take-off of this step would overextend the trailing knee or
      // send an airborne foot back towards its previous print.
      const sameStep=continuous&&!starting&&!stopped&&swim===0&&t>=sole.phase;
      const release=sameStep?Math.min(stance,sole.stance):stance;
      sole.phase=t;
      const swing=clamp((t-release)/(strike-release),0,1);
      const lift=Math.sin(swing*Math.PI);
      // Flex rapidly after toe-off, then brake the forward reach. The
      // re-timed swing still has zero world velocity at both contacts.
      const swingPath=u=>smooth(u,0,1)+(2.4*drive+1.6*sprint)*(u*(1-u))**2*(.5-u);
      const forward=landing+stride*(swingPath(swing)-t);
      const outward=s*(.09+.13*rest);
      const lateral=lx*(1.44-.65*move+.27*wade-.23*steep*(1-move));
      const offset=s*(wetsuit?0:.008);
      const fx=lateral+offset*Math.cos(outward);
      const fz=forward-.11*s*(1-step)-offset*Math.sin(outward);
      let wx=x+cs*fx+sn*fz,wz=z+cs*fz-sn*fx,heading=yaw+outward;
      const pushStart=(mix(.37,.2,run)-.088*jog)*Math.min(1,release/.284)*(release/stance);
      let push=step*(.49+.15*run+.20*drive+.05*sprint-.23*wade)*(1-.59*descent)*smooth(t,pushStart,release)
        *(1-smooth(swing,0,.52));
      // Dorsiflex before landing. The heel comes to rest first, then
      // the sole rotates down while its world-space bearing stays fixed.
      const strikeAngle=.183*(1-.46*run)*smooth(swing,.53,.9)*(1-smooth(t,strike,1));
      let pitchDelta=push+step*((1-.48*descent)*lift*((.39+.65*run)*(1-1.14*swing)-.14*wade
        +.28*run*lift)-strikeAngle);
      let clearance=step*lift*(.126+.24*run*(1-.75*steep)+.065*wade)*(1.23-.5*swing);
      // Fold the shin early while the thigh is still behind the hip.
      clearance+=(.104*drive+.047*sprint)*smooth(swing,0,.24)*(1-smooth(swing,.26,.56));
      let fixed=(t<release||t>=strike)&&swim===0;
      sole.progress=t/release;
      sole.stance=release;
      sole.run=run;
      sole.motion=step;
      sole.swim=swim;
      sole.resting=false;
      let sampleX=wx,sampleZ=wz,transfer=1;
      if(stopping||(!fixed&&sole.fixed&&continuous)){
        sole.fromX=sole.wx;sole.fromZ=sole.wz;sole.fromYaw=sole.heading;
        sole.fromPitch=sole.pitchDelta;sole.fromLift=sole.lift;
        sole.fromPush=sole.push;
        sole.fromRear=sole.rear;sole.fromSlope=sole.slope;sole.fromBank=sole.bank;
        sole.delay=sole===supportFoot&&sole.fixed?.24:0;
        sole.recover=crossed||!sole.fixed||sole!==supportFoot||Math.abs(sole.travel)>.252-.135*steep;
        sole.swinging=!stopping;
        sole.takeoff=starting?swing:0;
        sole.transfer=0;
      }
      if(stopped){
        const delay=sole.delay??0;
        const u=smooth(brake,delay,delay+.235);
        const moveFoot=sole.recover&&brake<.51;
        const across=lx*(1.44-.23*steep)+offset*Math.cos(.22);
        const stagger=supportFoot&&sole!==supportFoot?(supportFoot.travel>0?-.11:.11):-.11*s;
        const along=stagger*(1-.67*steep)-offset*Math.sin(.22*s);
        wx=x+cs*across+sn*along;wz=z+cs*along-sn*across;
        sampleX=wx;sampleZ=wz;
        heading=yaw+.22*s;
        fixed=!moveFoot||u===1||(u===0&&sole.fixed);
        clearance=push=pitchDelta=0;
        if(brake<.51){
          const blend=moveFoot?u:0;
          transfer=blend;
          wx=mix(sole.fromX,wx,blend);wz=mix(sole.fromZ,wz,blend);
          heading=sole.fromYaw+blend*Math.atan2(Math.sin(heading-sole.fromYaw),Math.cos(heading-sole.fromYaw));
          const release=1-smooth(brake,0,.19);
          clearance=sole.fromLift*release+.066*Math.sin(Math.PI*blend);
          push=sole.fromPush*release;
          pitchDelta=sole.fromPitch*release;
        }
        sole.resting=fixed&&(!moveFoot||u===1);
        sole.progress=sole.resting?.5:1;
      }else if(!fixed&&sole.swinging&&swim===0){
        // Launch from the actual support point. Sample the intended
        // landing ahead, never the rapidly passing lugs in the old print.
        const target=landing+stride*(1-t)-offset*Math.sin(outward);
        sampleX=x+cs*fx+sn*target;sampleZ=z+cs*target-sn*fx;
        // Advance the remaining fraction of the swing from the last
        // solved position. A shorter target after braking must not pull
        // the airborne foot back towards the old print behind the hips.
        transfer=Math.max(sole.transfer,swingPath(clamp((swing-sole.takeoff)/(1-sole.takeoff),0,1)));
        const advance=(transfer-sole.transfer)/Math.max(1e-8,1-sole.transfer);
        wx=mix(sole.wx,sampleX,advance);
        wz=mix(sole.wz,sampleZ,advance);
        sole.transfer=transfer;
        heading=sole.fromYaw+transfer*Math.atan2(Math.sin(heading-sole.fromYaw),Math.cos(heading-sole.fromYaw));
      }else sole.swinging=false;
      let hold=fixed&&sole.fixed&&continuous;
      sole.sameSupport=hold;
      if(hold){
        // Turning through a tight corner twists a planted ankle if it
        // follows the pelvis indefinitely. Pivot around the loaded ball
        // once the leg reaches its comfortable range of external rotation.
        const change=Math.atan2(Math.sin(yaw-sole.heading),Math.cos(yaw-sole.heading));
        heading=sole.heading+change-clamp(change,-.48,.48);
        const arm=soleLength*Math.cos(sole.slope);
        wx=sole.wx+arm*(Math.sin(heading)-Math.sin(sole.heading));
        wz=sole.wz+arm*(Math.cos(heading)-Math.cos(sole.heading));
        const pivot=.16*step*smooth(Math.abs(change),.28,.53);
        push+=pivot;pitchDelta+=pivot;
        sampleX=wx;sampleZ=wz;transfer=1;
      }
      const yawFoot=Math.atan2(Math.sin(heading-yaw),Math.cos(heading-yaw));
      const sx=-Math.sin(heading),sz=-Math.cos(heading);
      let rear=base,slope=0,bank=0;
      if(swim<1){
        // A step aimed across a ledge must find a bearing on the near
        // side. Never invent a floor by clamping the sampled altitude.
        let found=false;
        const anchorX=x+cs*lx*.7-soleLength*sx,anchorZ=z-sn*lx*.7-soleLength*sz;
        for(let attempt=0;attempt<4;attempt++){
          if(fitSole(contact,height,sampleX,sampleZ,sx,sz)&&(!fixed||contact.rear-base<.42)&&
            (!fixed||Math.hypot(sampleX-x,sampleZ-z,base+crouchedHip-heel-contact.rear)<legReach)){
            ({rear,slope,bank}=contact);
            found=true;
            break;
          }
          if(attempt===3)break;
          hold=sole.sameSupport=false;
          const dx=(anchorX-sampleX)/(3-attempt),dz=(anchorZ-sampleZ)/(3-attempt);
          sampleX+=dx;sampleZ+=dz;
          wx+=transfer*dx;wz+=transfer*dz;
        }
        if(!found){
          fixed=sole.resting=sole.sameSupport=false;
          sole.progress=1;
        }
      }
      sole.fixed=fixed;sole.wx=wx;sole.wz=wz;sole.heading=heading;
      sole.lift=clearance;sole.push=push;sole.pitchDelta=pitchDelta;
      // Follow compression over several solver ticks. Sampling the
      // deep heel mark as a slope in one frame would whip the ankle.
      if(hold){
        const response=turnAngle>1e-6?1:1-Math.exp(-dt*24);
        rear=mix(sole.rear,rear,response);
        slope=mix(sole.slope,slope,response);bank=mix(sole.bank,bank,response);
      }else if(transfer<1){
        rear=mix(sole.fromRear,rear,transfer);
        slope=mix(sole.fromSlope,slope,transfer);bank=mix(sole.fromBank,bank,transfer);
      }
      sole.rear=rear;sole.slope=slope;sole.bank=bank;
      const print=.062*Math.cos(slope);
      sole.printX=wx+print*sx;sole.printZ=wz+print*sz;
      const ankle=slope+pitchDelta;
      // Invert the boot's actual heel offset in the rotated foot frame.
      // Bare metatarsal pads sit just under five mm above the bind plane.
      const above=(heel-pad)*Math.cos(bank)-offset*Math.sin(bank);
      const across=offset*Math.cos(bank)+(heel-pad)*Math.sin(bank);
      const heelShift=soleLength*(Math.cos(slope)-Math.cos(slope+push));
      const heelRise=soleLength*(Math.sin(slope+push)-Math.sin(slope));
      const rollZ=heelShift+above*Math.sin(ankle);
      const rollY=heelRise+above*Math.cos(ankle);
      const right=(wx-x)*cs-(wz-z)*sn;
      sole.travel=(wx-x)*sn+(wz-z)*cs;
      sole.x=right+rollZ*Math.sin(yawFoot)-across*Math.cos(yawFoot);
      sole.z=sole.travel+rollZ*Math.cos(yawFoot)+across*Math.sin(yawFoot);
      sole.y=rear-base+rollY+clearance;
      sole.angle=ankle;sole.yaw=yawFoot;
      // Compress on the same stance pulse as the footprint. Let it
      // decay through toe-off and the short flight phase of a run.
      const load=fixed&&!stopped&&sole.progress<1?normalLoad(sole)*step*support:0;
      sole.load=continuous?mix(sole.load,load,1-Math.exp(-dt*23)):load;
      loading+=sole.load;
      if(swim===0){
        // The chord joining liftoff to landing can cut through a crest.
        // Clear it with the moving toe and heel, not just the ankle.
        if(!fixed){
          const toeShift=heelShift+soleLength*Math.cos(ankle);
          const heelFloor=height(wx+sx*heelShift,wz+sz*heelShift);
          const toeFloor=height(wx+sx*toeShift,wz+sz*toeShift)+soleLength*Math.sin(ankle);
          const obstacle=Math.max(heelFloor,toeFloor)-rear-heelRise-clearance;
          if(Number.isFinite(obstacle)&&obstacle>0)sole.y+=obstacle;
        }
        p.set(lx,hip,0).applyMatrix4(joints[0]);
        const reach=legReach**2-(sole.x-p.x)**2-(sole.z-p.z)**2;
        const extension=Math.sqrt(Math.max(0,reach));
        // A swinging foot over a drop retracts instead of pulling the
        // load-bearing leg and torso into the void below the next step.
        if(!fixed)sole.y=Math.max(sole.y,crouchedHip+.11*(1-steep)+p.y-pivot.y-extension);
        lower=Math.min(lower,extension+sole.y-p.y);
      }
    }
    // A downward step or a deep impression needs the whole pelvis
    // to yield. Leave a small knee bend instead of stretching a bone.
    lower-=.006*loading;
    if(lower<0)for(const id of vertebrae)joints[id].elements[13]+=lower;
    chestInverse.copy(rotation).invert();
    p.set(0,1.489,.021).applyMatrix4(joints[1]);
    // Rotate around the hips. The mouth probe and the final bone
    // transforms must use exactly the same solver frame.
    const tilted=swim&&(roll||pitch);
    if(tilted){
      orient.makeRotationFromEuler(euler.set(-swim*pitch,0,swim*roll));
      untilt.setFromRotationMatrix(orient).invert();
      orient.setPosition(offset.copy(pivot).applyMatrix4(orient).negate().add(pivot));
      const m=orient.elements;
      up.set(m[1],m[5],m[9]);
    }else up.set(0,1,0);
    // Measure the airway and hand recovery above the local waterline.
    // A passing crest can be several metres above mean sea level.
    const level=base-surfaceHeight+pivot.y-up.dot(pivot);
    // Keep eyes down along the lane. Inhale on the rising shoulder,
    // turning the face sideways before the arm passes the ear.
    // Stabilise the gaze as the chest pitches over the support leg.
    const gaze=.03+.062*run+.13*wade+.016*land*Math.cos(2*cycle-.36);
    breathing.set(Math.max(inhale,.67*emerge,.23*(1+breath)*(1-dive)),Math.max(move,dive,wade));
    // Extend the neck when the chest settles after a breath. This
    // is an angular response at the atlas, never a translated head.
    const liftChin=(.32*crawl+.15*inhale)*smooth(-(level+up.dot(p)),.126,.238);
    const headLead=.082*submerged*Math.cos(divePhase+.31)-.56*uncoil;
    rotation.setFromEuler(euler.set(gaze+.61*crawl-.90*inhale-liftChin+(1.07*submerged+headLead)*(1-.65*emerge),
      .185*rest+(.085-.053*land)*Math.sin(elapsed*.88)+1.08*inhale-.022*wave*land,
      .21*twist+.26*inhale-.012*weight*land,'YXZ'));
    // A bow wave may still cover the lips while the trunk rides in a
    // trough. Probe the actual mouth, damp out ripples and keep the
    // correction within ten degrees of the unassisted neck rotation.
    let targetLift=0;
    q.set(0,1.604-1.51,.133).applyQuaternion(rotation);
    if(inhale&&surfaceAt){
      offset.copy(p).add(q);
      if(tilted)offset.applyMatrix4(orient);
      const wave=surfaceAt(x+cs*offset.x+sn*offset.z,z+cs*offset.z-sn*offset.x);
      const gap=base+offset.y-wave;
      if(Number.isFinite(gap))targetLift=.174*inhale*(1-smooth(gap,-.008,.038));
    }
    neckLift=continuous?mix(neckLift,targetLift,1-Math.exp(-dt*12)):targetLift;
    if(neckLift>1e-5&&dir.crossVectors(q,up).lengthSq()>1e-8)
      rotation.premultiply(turnAxis.setFromAxisAngle(dir.normalize(),neckLift));
    connect(2,0,1.51,p);
    // Let the recovering arms accelerate through the pull and spend
    // longer reaching out together. Leave room for both thumbs to clear.
    sampleArm(under,diveCycle,(divePhase-.19*Math.sin(divePhase))/tau);
    const streamline=smooth(Math.cos(divePhase+.22),.35,.96);
    under[1]-=.17*streamline;
    under[3]+=.145*streamline;
    under[6]+=.12*streamline;

    // When the feet take weight or the head breaks the surface, open
    // the elbows and press palms out and down to balance the torso.
    // This also routes opposing recovery directions around the ribs.
    const brace=clamp(.81*wade+2.6*swim*(1-swim)+(.64*emerge+.84*dive*(1-dive))*swim,0,1);
    const armStep=continuous?dt:-1;
    function armAxis(i,walk,tread,balance){
      const stroke=mix(armMotion[i],under[i],dive);
      return mix(mix(walk,mix(tread,stroke,glide),swim),balance,brace);
    }
    function obstruction(bone,lx,along){
      q.set(lx,pad,along).applyMatrix4(joints[bone]);
      if(tilted)q.applyMatrix4(orient);
      return height(x+cs*q.x+sn*q.z,z+cs*q.z-sn*q.x)-base-q.y;
    }
    for(const s of sides){
      const id=s<0?3:9,lx=.094*s,ax=arm*s;
      const sole=soles[s<0?0:1];
      const sweep=scull+(s<0?Math.PI:0);
      const angle=kickPhase+.046*s;
      const kick=s*Math.sin(angle);
      // The hip starts the downbeat. Water holds the shank back as
      // the knee folds, then the knee extends into a trailing ankle.
      const kneeLag=smooth(-s*Math.cos(angle-.18),-.54,.94);
      // One stronger downbeat anchors the opposite reach. Let the
      // following two kicks narrow as the trunk unwinds after a breath.
      const drive=s*Math.cos(stroke-.46)*crawl;
      const flutter=(.17+.024*drive)*kick+.014*s*Math.sin(2*angle+.38);
      const thigh=mix(-.42+.29*Math.sin(sweep),1.525-.084*dive+flutter
        +.08*undulation*Math.cos(divePhase-2.72)-.08*emerge,glide);
      const shin=thigh+mix(.76+.23*Math.sin(sweep-.77),.071+.209*kneeLag
        +.025*undulation*Math.cos(divePhase-3.12)+.07*emerge,glide);
      const fan=.22+.095*Math.cos(sweep),float=swim*(1-support);
      const trail=.044*crawl*Math.sin(stroke-.62)+.038*ribs;
      placeLeg(id,lx,sole,thigh,shin,s*mix(fan,.032,glide)+trail,s*mix(.15,.009,glide)+.56*trail,float);
      const ankle=sole.angle,yawFoot=sole.yaw;
      const trailAngle=shin+.82+.33*glide+.117*s*Math.sin(angle-.91);
      const fin=localLoad(s>0?2:3,sn,cs,tilted);
      // Resolve pressure along the tangent of the toe's arc. A planted
      // ankle still obeys the bed normal, even in a strong current.
      const give=-fin.y*Math.cos(trailAngle)-fin.z*Math.sin(trailAngle);
      turn(id+2,lx,heel,p,mix(ankle,trailAngle+give,float),
        yawFoot+.092*s*crawl*(1-kneeLag),sole.bank*(1-float)+.094*s*crawl*Math.sin(angle-1.42));
      // The arc between walking and kicking can cut into a submerged
      // bank even if both poses clear it. Test the final rolled foot,
      // then flex the knee, keeping both bone lengths and ankle angle.
      if(swim>0&&swim<1){
        const padX=lx+s*(wetsuit?0:.008);
        const lift=Math.max(obstruction(id+2,padX,0),obstruction(id+2,padX,soleLength));
        if(lift>0&&Number.isFinite(lift)){
          ankleTarget.copy(p).addScaledVector(up,lift);
          placeLeg(id,lx,ankleTarget);
          rotation.setFromRotationMatrix(joints[id+2]);
          connect(id+2,lx,heel,p);
        }
      }
      // Contralateral arm swing becomes a high-elbow front crawl.
      // Directions, rather than wrapped angles, allow a smooth entry
      // and exit midway through a full revolution of the shoulder.
      // Open the downhill arm for balance on a traverse. On a descent
      // both forearms come forward to check a stumble.
      const reachOut=steep*(.15-.22*s*crossGrade)+.15*descent;
      const swing=s*Math.cos(cycle-.15+.14*sprint)*move*(.46+.37*run+.112*sprint)+.059+(.068+.118*run)*move
        +(.09*s+.096+.032*breath)*rest-.16*descent;
      const flex=swing-.24-.32*move-.82*run-.16*sprint-(.24+.12*s)*rest
        +s*move*(.18+.042*run)*Math.cos(cycle-.58)-.23*Math.abs(climb)-.055*sole.load;
      const armPhase=travel/2.39+(s<0?.505:0),progress=armPhase-Math.floor(armPhase);
      // Hold the far hand out while the head turns, then drive past
      // the planted palm. The retiming vanishes at both ends of the
      // cycle so the next entry is continuous, even on a missed breath.
      const supportArm=s<0?ribs:0;
      const load=smooth(progress,.015,.143)*(1-smooth(progress,.196,.39));
      const at=progress-load*(.013+.033*supportArm);
      sampleArm(armMotion,crawlCycle,at);
      const high=smooth(at,.48,.673)*(1-smooth(at,.824,.984));
      const catchWater=smooth(at,.045,.18)*(1-smooth(at,.265,.415));
      const reach=Math.cos(tau*(at-.022));
      // Elbow-led recovery keeps the wrist under the elbow and
      // thumb ahead of the fingertips. Rotate the fingertips down
      // for an early vertical forearm before the power stroke.
      const lay=smooth(at,.75,.853)*(1-smooth(at,.93,.997));
      // At sprint pace the wrist would otherwise lag behind the
      // quicker turnover and the elbow would strike the water first.
      const spear=lay*smooth(pace,1.42,2.04);
      const fold=smooth(at,.618,.71)*(1-smooth(at,.747,.831));
      armMotion[0]+=.16*high+.04*lay+.059*catchWater-.324*fold;
      armMotion[1]+=.083*catchWater+.076*fold;
      armMotion[3]+=.12*lay-.225*high-.056*fold-.124*catchWater;
      armMotion[5]+=.141*fold;
      armMotion[6]-=.125*high+.202*fold;
      armMotion[7]+=.105*high+.79*lay-.091*fold-.21*spear;
      armMotion[4]-=.135*catchWater+.133*spear;
      armMotion[8]-=.18*catchWater;
      const paddle=scull+.25*s;
      // Scull on the spot, then transition to an alternating overarm
      // recovery or a simultaneous underwater pull as depth increases.
      const press=Math.sin(paddle);
      const palm=localLoad(s>0?0:1,sn,cs,tilted);
      if(wetsuit){
        const recovery=mix(smooth(armMotion[1],.01,.71),smooth(-under[2],.22,.93),dive);
        const swingCurl=.62+.24*run+.095*Math.sin(phase*tau+s*1.52);
        const spread=mix(.52+.23*wade,.19+.41*recovery+.096*catchWater*crawl,swim);
        const cup=mix(swingCurl-.35*wade,.105+.36*recovery+.084*catchWater*crawl+.068*press,swim);
        fingers.pose(s,cup+.7*palm.length(),spread);
      }
      // Rotate the forearm and palm together: thumb inward and palm
      // down at extension, then the palm faces aft on the catch.
      const flatten=smooth(at,.72,.876)*(1-smooth(at,.915,1));
      const palmTurn=1.21+(.13*catchWater-.42*high+.45*flatten)*(1-dive);
      const pronation=-s*(swim*mix(.83+.27*press,palmTurn,glide)+.42*wade);
      // Glide the scapula around the ribs. The forward reach and
      // retraction are in the rolling chest frame, so the shoulder
      // root used by skin, pressure and collision stays identical.
      blade.set(s*(.012*high-.009*reach),.012+.036*reach+.017*load*supportArm,-.035*high-.009*reach);
      p.set(ax,shoulder,0).addScaledVector(blade,crawl).applyMatrix4(joints[1]);
      // Allow for the thickness of the hand and the crests coming
      // off the shoulder. Release each height constraint in sequence
      // before entry, leaving the planted arm free under the surface.
      const sweepHigh=smooth(at,.613,.68)*(1-smooth(at,.765,.832));
      const recoverElbow=smooth(at,.502,.661)*(1-smooth(at,.75,.969));
      clearWater(0,s,level+up.dot(p),shoulder-elbow,.235+.027*sweepHigh,recoverElbow*crawl);
      aim(id+3,ax,shoulder,p,s*armAxis(0,.16+.017*breath+.05*rest*s+reachOut,.71+.09*Math.cos(paddle),.62),
        armAxis(1,-Math.cos(swing),-.53+.095*press,-.71+.1*press),
        armAxis(2,-Math.sin(swing),.34+.23*press,.16-.24*s*wave*move),armStep,swim);
      q.set(ax,elbow,0).applyMatrix4(joints[id+3]);
      const recoverWrist=smooth(at,.60,.675)*(1-smooth(at,.789,.906));
      clearWater(3,s,level+up.dot(q),elbow-wrist,.156+.041*sweepHigh+.006*lay,recoverWrist*crawl);
      aim(id+4,ax,elbow,q,s*armAxis(3,-.025-.067*rest*s-.098*move*(1-s*wave)+.72*reachOut,-.08+.53*Math.cos(paddle),.25+.24*Math.cos(paddle)),
        armAxis(4,-Math.cos(flex),-.09+.21*press,-.39+.18*press),
        armAxis(5,-Math.sin(flex),.81,.85),armStep,.62*pronation);
      p.set(ax,wrist,0).applyMatrix4(joints[id+4]);
      aim(id+5,ax,wrist,p,s*armAxis(6,-.065,.72*Math.cos(paddle-.55),.11+.17*press),
        armAxis(7,-Math.cos(flex+.09),-.15,-.64+.13*press),
        armAxis(8,-Math.sin(flex+.09),.77,.74),armStep,.38*pronation);
    }
    if(tilted)for(const m of joints)m.premultiply(orient);
    if(acting)recover(Number.isFinite(dt)?Math.max(0,dt):0,sn,cs);
    if(wetsuit)for(let i=0;i<joints.length;i++)rotations[i].setFromRotationMatrix(joints[i]);
    // Reuse the same matrices as the skinning shader for the fingertips
    // and toe boxes. No renderer or matrixWorld update is required.
    function locate(point,bone,lx,ly,lz){
      p.set(lx,ly,lz).applyMatrix4(joints[bone]);
      point.x=x+cs*p.x+sn*p.z;
      point.y=base+p.y;
      point.z=z+cs*p.z-sn*p.x;
    }
    locate(contacts[0],14,arm-.016,.715,0);
    locate(contacts[1],8,-arm+.016,.715,0);
    // The local inward palm normal is signed X in the bind pose.
    // Provide the same pronation to the solver that the user sees.
    for(let i=0;i<2;i++){
      const e=joints[i?8:14].elements,side=i?1:-1,hand=contacts[i];
      hand.nx=side*(cs*e[0]+sn*e[2]);
      hand.ny=side*e[1];
      hand.nz=side*(cs*e[2]-sn*e[0]);
    }
    if(wetsuit)for(let i=0;i<tips.length;i++){
      const v=fingers.tips[i];
      locate(tips[i],i<5?14:8,v.x,v.y,v.z);
    }
    locate(contacts[2],11,.094,.071,.15);
    locate(contacts[3],5,-.094,.071,.15);
    for(const sole of soles){
      const bone=sole.side>0?5:11,lx=-sole.side*(wetsuit?.094:.102);
      locate(sole.heel,bone,lx,pad,0);
      locate(sole.ball,bone,lx,pad,soleLength);
    }
    locate(mouth,2,0,1.604,.133);
    // The optical centre sits behind the goggles, on the same head
    // joint as the mouth. It is not an additional pressure station.
    locate(eyes,2,0,1.659,.129);
    locate(points[5],12,arm,shoulder,0);
    locate(points[6],6,-arm,shoulder,0);
    locate(points[7],1,0,1.313,0);
    locate(points[8],0,0,hip,0);
    locate(points[9],13,arm,elbow,0);
    locate(points[10],7,-arm,elbow,0);
    locate(points[11],10,.094,knee,0);
    locate(points[12],4,-.094,knee,0);
    locate(points[13],2,0,1.785,.021);
  }
  function applyFilm(layers,outflow){
    if(outflow){
      for(let i=0;i<anchors.length;i++)transport[i]=outflow[anchors[i]];
      transport[2]=.5*(transport[2]+outflow[13]);
      for(let i=0;i<9;i++)transport[17+i]=outflow[14+i];
    }else transport.fill(0);
    if(layers.length>=23*3){
      for(let i=0;i<sections.length;i++)sections[i]=layers[42+i];
    }else sections.fill(0);
    for(let i=0;i<anchors.length;i++)for(let c=0;c<3;c++){
      const v=layers[3*anchors[i]+c];
      moisture[3*i+c]=i===2?.5*(v+layers[39+c]):v;
    }
    // Two new links share the pelvis and sternum runoff samples. Keep
    // the same 14 fluid contacts and interpolate at each link's centre.
    for(let i=1;i<=2;i++){
      const t=(.5*(pivots[i]+pivots[i+1])-hip)/(1.313-hip);
      transport[vertebrae[i]]=mix(transport[0],transport[1],t);
      for(let c=0;c<3;c++)moisture[3*vertebrae[i]+c]=mix(moisture[c],moisture[3+c],t);
    }
  }
  return {mesh,contacts,mouth,eyes,points,tips,soles,update,selectOutfit,reset,applyFilm,impact,get settling(){return settling;},get acting(){return acting;},dispose(){
    if(!wardrobe)outfits.forEach(g=>g.dispose());
    material.dispose();
  }};
}
