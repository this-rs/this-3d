import * as T from 'three';
import {tailor} from './hiker.js';
import {dyed,finish} from './hiker-surface.js';
import {distant,detailed} from './swimmer-mesh.js';

// Rest-space hinge just in front of the ear. Skinning then carries the
// jaw with the head, independently of the direction of the stroke.
export const faceMotion=/* glsl */`
vec3 moveFace(vec3 p,vec2 breathing){
  if(p.y<1.515 || p.y>1.645 || p.z<.025)return p;
  float x=abs(p.x),y=p.y,z=p.z;
  float inhale=breathing.x,effort=breathing.y;
  float gape=.016*effort+(.033+.056*effort)*inhale;
  float jaw=smoothstep(.025,.107,z)*smoothstep(1.515,1.541,y)
    *(1.-smoothstep(1.581,1.595,y));
  float s=sin(gape*jaw),c=cos(gape*jaw);
  vec2 pivot=vec2(1.612,.037);
  p.yz=pivot+mat2(c,s,-s,c)*(p.yz-pivot);
  float mouth=(1.-smoothstep(.013,.032,x))*smoothstep(.113,.131,z)
    *(1.-smoothstep(.005,.019,abs(y-1.586)));
  p.x*=1.-mouth*.095*inhale;
  p.z+=mouth*(.0016*inhale-.00065*effort);
  // The cheek hollows during inhalation. The masseter stands out as
  // the jaw firms up at the end of the breath.
  float cheek=(1.-smoothstep(.004,.029,abs(y-1.608)))
    *smoothstep(.027,.051,x)*(1.-smoothstep(.062,.079,x))*smoothstep(.025,.067,z);
  p.x+=sign(p.x)*cheek*(.0017*effort*(1.-inhale)-.0024*inhale);
  p.z-=.0015*cheek*inhale;
  return p;
}`;

function goggles(close){
  const {form,rod,cord,finish:geometry}=tailor(close?1:.55);
  const rubber=dyed(finish.rubber,0x142027);
  cord([[-.013,1.659,.141],[-.006,1.663,.143],[.006,1.663,.143],
    [.013,1.659,.141]],.0026,rubber,7);
  for(const s of [-1,1]){
    // Keep every ring on one canted axis. Switching frames at the
    // lens used to turn its major radius through ninety degrees.
    const axis=z=>[s*(.033+.282*(z-.125)),1.657+.09*(z-.125),z];
    form(axis(.114),axis(.136),[[0,.033,.021],[.2,.032,.02],[.52,.029,.017],
      [.87,.0305,.0187],[1,.0298,.018]],rubber,20,0,.82,.39);
    form(axis(.1354),axis(.1368),[[0,.0297,.0179],[1,.0291,.0175]],0x799396,20,0,.82,.26);
    // Tangent-continuous dome for the moving sky reflection.
    form(axis(.1364),axis(.143),[[0,.0278,.0166],[.39,.0243,.0146],
      [.73,.0182,.011],[.94,.009,.0054],[1,.001,.0006]],0x103246,24,0,.9,.125);
    cord([[s*.062,1.658,.125],[s*.071,1.661,.098],[s*.075,1.669,.067]],.0038,rubber,6);
    for(const d of [0,.018]){
      cord([[s*.075,1.669,.067],[s*.081,1.681+d*.38,.026],
        [s*.083,1.68+d,-.012],[s*.068,1.668+d,-.049],
        [s*.039,1.659+d,-.079],[0,1.658+d,-.09]],.00255,rubber,5);
    }
    rod([s*.075,1.663,.071],[s*.075,1.675,.071],.0036,0x768388,6,.35);
  }
  return geometry();
}

// Signed normal curvature, estimated on the one-ring in the fitted
// mesh. Only small concavities (ears, lips, spaces between fingers)
// retain local occlusion. Larger contacts are posed in the shader.
// Scale by squared edge length to keep curvature in inverse metres
// at both decimation levels. The athlete has no baked colour, so the
// unused red channel carries the result without another attribute.
function shadeCreases({attributes:{position,normal,tint},index},count){
  const p=position.array,n=normal.array,ids=index.array;
  const valence=new Uint8Array(count);
  for(let i=0;i<ids.length;i+=3){
    if(ids[i]>=count)break; // goggles
    for(let k=0;k<3;k++){
      const a=ids[i+k],s=3*a,t=3*ids[i+(k+1)%3];
      const x=p[t]-p[s],y=p[t+1]-p[s+1],z=p[t+2]-p[s+2];
      tint.array[4*a]+=(x*n[s]+y*n[s+1]+z*n[s+2])/(.000004+x*x+y*y+z*z);
      valence[a]++;
    }
  }
  for(let i=0;i<count;i++)tint.array[4*i]=T.MathUtils.smoothstep(tint.array[4*i]/valence[i],3,34);
}

// u16 count, 13 bytes/vertex (signed tenths of a millimetre, two
// joint IDs, second joint weight, sleeve mask, two finger links and blend), then u16 triangles.
// Decode only on first use of each LOD. Eyewear shares the head bone.
export function athlete(close){
  const data=atob(close?detailed:distant);
  const bytes=new Uint8Array(data.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=data.charCodeAt(i);
  const buf=new DataView(bytes.buffer),count=buf.getUint16(0,true);
  const gear=goggles(close),n=count+gear.attributes.position.count;
  const digits=new Float32Array(3*n);
  const position=new Float32Array(3*n),rig=new Float32Array(3*n);
  const tint=new Float32Array(4*n),panel=new Float32Array(n);
  for(let i=0,j=2;i<count;i++,j+=13){
    for(let k=0;k<3;k++)position[3*i+k]=buf.getInt16(j+2*k,true)*.0001;
    rig[3*i]=bytes[j+6];
    rig[3*i+1]=bytes[j+7];
    rig[3*i+2]=bytes[j+8]/255;
    // The fitted hands lie next to the thighs in bind space. A stray
    // torso weight at each thumb base would interpolate neoprene across
    // the palm. The hand joints identify the arm panel unambiguously.
    const hand=rig[3*i]===8||rig[3*i]===14;
    panel[i]=hand?2:1+bytes[j+9]/255;
    digits[3*i]=bytes[j+10];
    digits[3*i+1]=bytes[j+11];
    digits[3*i+2]=bytes[j+12]/255;
  }
  for(let i=count;i<n;i++)rig[3*i]=rig[3*i+1]=2;
  position.set(gear.attributes.position.array,count*3);
  tint.set(gear.attributes.tint.array,count*4);
  const surface=new Int8Array(3*n);
  surface.set(gear.attributes.materialTag.array,count*3);
  const start=2+13*count,m=(bytes.length-start)/2;
  const index=new Uint16Array(m+gear.index.count);
  for(let i=0;i<m;i++)index[i]=buf.getUint16(start+2*i,true);
  for(let i=0;i<gear.index.count;i++)index[m+i]=count+gear.index.array[i];
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(position,3));
  g.setAttribute('digits',new T.BufferAttribute(digits,3));
  g.setAttribute('rig',new T.BufferAttribute(rig,3));
  g.setAttribute('materialTag',new T.BufferAttribute(surface,3));
  g.setAttribute('tint',new T.BufferAttribute(tint,4));
  g.setAttribute('panel',new T.BufferAttribute(panel,1));
  g.setIndex(new T.BufferAttribute(index,1));
  g.computeVertexNormals();
  shadeCreases(g,count);
  g.boundingSphere=new T.Sphere(new T.Vector3(0,1,0),1.55);
  return g;
}

// Bound in rest space: the zip, panels and goggle tan line follow the
// skin across joints. Distances and filter widths below are in metres.
export const athleteSurface=/* glsl */`
uniform vec2 breathing;
float band(float x,float halfWidth,float aa){
  return 1.-smoothstep(halfWidth-aa,halfWidth+aa,abs(x));
}
// In the fitted rest pose, the palm faces inward and the thumb nail
// faces forward. One local chart per finger follows the phalanx skinning
// without requiring another texture, a UV seam or a second draw.
vec4 handSkin(float x,float y,float z,float aa){
  float detail=1.-smoothstep(.002,.006,aa);
  float palm=1.-smoothstep(.171,.203,x+.23*z);
  float crease=0.,nail=0.,joint=0.;
  if(y<.756 || (z>.039 && x<.157)){
    vec3 plate,knuckles;
    if(z>.039 && x<.157){
      plate=vec3(.121,.762,.058);
      knuckles=vec3(.811,.802,.778);
    }else if(z>.014){
      plate=vec3(.163,.680,.027);
      knuckles=vec3(.740,.714,.692);
    }else if(z>-.014){
      plate=vec3(.176,.665,-.004);
      knuckles=vec3(.738,.704,.678);
    }else if(z>-.037){
      plate=vec3(.189,.675,-.030);
      knuckles=vec3(.743,.714,.690);
    }else{
      plate=vec3(.193,.711,-.047);
      knuckles=vec3(.752,.733,.719);
    }
    vec3 d=vec3(x,y,z)-plate;
    if(plate.z>.05)d=d.zyx;
    // The soft pad wraps around the tip. Leave a narrow cuticle and
    // reduce roughness only on the outward face of the nail.
    float r=length(d*vec3(1.42,.66,1.09));
    nail=band(r,.0049,aa+.0005)*detail;
    float pad=1.-smoothstep(.003,.019,abs(d.y));
    palm=mix(palm,1.-smoothstep(-.012,-.003,d.x),pad);
    vec3 delta=abs(knuckles-y);
    float bend=min(delta.y,delta.z);
    joint=band(min(delta.x,bend),.004,.003+aa);
    crease=band(bend,.00085,.00065+aa)*(.4+.6*palm)
      +.47*pad*band(r-.0056,.00065,.0006+aa);
  }else{
    // Two oblique flexion creases and the fold around the thumb pad.
    float arch=y-.774+.28*z+6.*z*z;
    float thenar=z-.006-8.*(y-.798)*(y-.798);
    crease=palm*(band(arch,.0008,.001+aa)+.76*band(thenar,.001,.0014+aa)*band(y-.8,.023,.009));
    joint=band(y-.749,.006,.007+aa)*(1.-palm);
  }
  vec3 skin=mix(vec3(.343,.178,.113),vec3(.46,.252,.189),palm);
  skin=mix(skin,vec3(.411,.177,.125),.57*joint);
  skin*=1.-.24*detail*crease-.17*smoothstep(.837,.858,y);
  return vec4(mix(skin,vec3(.53,.274,.211),nail),.57+.046*palm-.21*nail);
}
// Measurements from the fitted mesh in bind space. Each pad, nail
// and the shallow fold behind the heel follows the foot rotation.
vec4 footSkin(float x,float y,float z,float aa){
  float heel=band(z+.025,.031,.023);
  float sole=1.-smoothstep(.007,.021,y);
  float toes=smoothstep(.112,.165,z);
  float ball=band(z-.115,.025,.023);
  float pad=max(heel,max(ball,toes));
  float achilles=band(x-.096,.007,.008)*smoothstep(.052,.079,y)*(1.-smoothstep(-.046,-.036,z));
  float crease=band(y-.069+.21*z,.002,.003+aa)*smoothstep(.021,.051,z);
  vec3 skin=mix(vec3(.347,.174,.122),vec3(.498,.278,.201),sole);
  skin=mix(skin,vec3(.441,.182,.146),pad*(.25+.32*sole));
  skin*=1.+.09*achilles-.17*crease-.22*smoothstep(.087,.103,y);
  float nail=0.;
  if(z>.143&&y>.014){
    vec3 plate=x<.082?vec3(.070,.188,.007):x<.100?vec3(.092,.188,.005):
      x<.116?vec3(.107,.181,.0045):x<.129?vec3(.121,.168,.004):vec3(.136,.157,.0035);
    nail=band(length((vec2(x,z)-plate.xy)*vec2(1.,.86)),plate.z,aa+.0008)
      *smoothstep(.014,.02,y)*(1.-smoothstep(.002,.006,aa));
  }
  return vec4(mix(skin,vec3(.58,.305,.216),nail),.57+.045*sole-.17*nail);
}
vec4 surfaceKit(vec3 p,float sleeve,float aa,float compression,out float relief,out float skinWeight){
  float x=abs(p.x),y=p.y,z=p.z;
  vec3 ink=vec3(.009,.013,.018),slate=vec3(.031,.052,.059);
  vec3 orange=vec3(.69,.111,.022),silver=vec3(.58,.66,.63);
  relief=0.;
  skinWeight=1.;
  if(y<.103)return footSkin(x,y,z,aa);
  if(sleeve>.9 && y<.858)return handSkin(x,y,z,aa);
  if(y>1.515){
    // The hem rises above the ears and rolls back down at the nape.
    float temple=smoothstep(.052,.078,x)*band(z-.021,.026,.033);
    float cap=y-1.648-.384*z-.026*temple;
    if(cap>0.){
      // Silicone gathers at the rolled hem and behind the ear. The
      // tension of the strap pulls two converging folds toward the nape.
      skinWeight=0.;
      float tuck=cap-.041-.19*z+.086*p.x+.003*sin(61.*p.x);
      float fold=band(tuck,.003,.004+aa)-.62*band(tuck+.008,.002,.004+aa);
      fold+=.69*band(tuck-.015-.12*z,.002,.004+aa);
      fold*=1.-smoothstep(-.048,.052,z);
      float gather=band(cap-.012,.009,.012)*sin(367.*cap+2.8*sin(84.*p.x+47.*z));
      float hem=band(cap-.003,.002,.001+aa);
      float weld=band(p.x-.003*z,.0014,.0012+aa);
      float line=x-.037-.177*z+.83*z*z;
      float panel=band(line,.006,aa);
      float piping=band(line-.013,.0022,.0007+aa);
      relief=(.0016*fold+.00085*gather+.001*hem+.00075*weld)*(1.-smoothstep(.003,.008,aa));
      vec3 c=mix(vec3(.85,.164,.027),vec3(.012,.036,.043),panel);
      c=mix(c,silver,piping);
      c*=1.+.105*gather-.29*hem-.17*weld-.109*fold;
      return vec4(c,.421+.031*fold+.027*gather);
    }

    // Filter the fine hairs in rest space so they fade at the far LOD.
    vec3 cell=fract(floor(p*vec3(617.,472.,591.))*vec3(.1031,.11369,.13787));
    cell+=dot(cell,cell.yzx+19.19);
    float fine=1.-smoothstep(.0006,.0023,aa);
    float pore=(fract((cell.x+cell.y)*cell.z)-.5)*fine;
    // Small variations in blood supply stay in bind space. Their scale
    // is larger than the pores, so a change of viewing distance doesn't
    // turn the whole cheek into a uniformly coloured patch.
    float flush=sin(173.*p.x+85.*z)*sin(108.*y-94.*z+sin(227.*z));
    float speck=sin(357.*p.x+83.*y)*sin(256.*z+215.*y);
    float mottling=(.034*flush+.026*speck)*(1.-smoothstep(.002,.006,aa));
    float ear=smoothstep(.077,.086,x)*band(z-.011,.02,.009)*band(y-1.641,.031,.009);
    float cheek=band(x-.042,.017,.013)*band(y-1.624,.012,.014)*smoothstep(.082,.109,z);
    float nose=band(x,.016,.005)*band(y-1.619,.011,.008)*smoothstep(.132,.145,z);
    vec3 skin=vec3(.405,.194,.121)*(1.+.125*pore)+mottling*vec3(.29,-.16,-.18);
    // Thin, vascular areas retain some warmth even on the shaded side.
    float helix=ear*band(length(vec2(z-.011,(y-1.643)*.55))-.014,.0025,.002+aa);
    skin=mix(skin,vec3(.515,.156,.101),.53*ear+.48*nose+cheek*(.18+.24*breathing.y));
    skin+=vec3(.077,.023,.009)*(helix+.55*nose+.33*cheek);
    // Keep the sideburn behind the ear. Short beard coverage follows the
    // actual mandibular edge rather than a horizontal band on the face.
    float hair=(1.-smoothstep(.015,.039,z))*smoothstep(1.572,1.618,y)*(1.-ear);
    float beard=smoothstep(.028,.102,z+.64*x)*smoothstep(1.537,1.564,y)
      *(1.-smoothstep(1.558,1.584,y-.64*x));
    float moustache=band(y-1.601+.31*x,.004,.004)*band(x,.022,.005)*smoothstep(.121,.135,z);
    float stubble=max(beard,.72*moustache);
    float whisker=smoothstep(.04,.44,pore)*fine;
    skin=mix(skin,vec3(.044,.026,.021),max(.86*hair,stubble*(.40+.44*whisker+.27*mottling)));
    // Eyecup and strap pressure under the cheekbone and over the ear.
    float rim=length(vec2(x-.035,(y-1.657)*1.59));
    float seal=band(rim-.031,.004,.006+aa)*smoothstep(.083,.12,z);
    float strap=temple*band(y-1.68+.21*z,.005,.005+aa);
    skin*=1.-.34*seal-.30*strap-.23*ear*(1.-helix);
    float socket=band(y-1.656,.019,.009)*smoothstep(.061,.108,z);
    float fold=band(x-.017+.39*(y-1.616),.0014,aa+.002)*band(y-1.602,.011,.01);
    float philtrum=band(x,.0025,aa+.0016)*band(y-1.605,.004,.003)*smoothstep(.13,.14,z);
    skin*=1.-.22*socket-.16*fold*smoothstep(.102,.123,z)-.23*band(cap,.002,.003+aa)-.13*philtrum;

    // Anatomical landmarks on the fitted head. The lip seal is at
    // 1.586 m. The darker inner surface is exposed as the jaw opens.
    float front=smoothstep(.107,.12,z);
    float nostril=length(vec2(x-.009,(y-1.615+.1*x)*1.6));
    skin*=1.-.77*band(nostril,.0035,aa+.001)*smoothstep(.132,.142,z);
    float mouth=y-1.586-.0012*smoothstep(.004,.02,x);
    float width=1.-smoothstep(.006,.026,x);
    float lips=front*band(x,.024,.003+aa)*band(mouth-.001,.0016+.0078*width,.001+aa);
    skin=mix(skin,mix(vec3(.413,.128,.096),vec3(.254,.063,.045),
      smoothstep(-.003,.004,mouth)),.81*lips);
    float gape=.0007+(.0011+.0016*breathing.y)*breathing.x;
    float part=front*band(x,.021,.003+aa)*band(mouth,gape*(.3+.7*width),aa+.00045);
    skin=mix(skin,vec3(.032,.009,.006),part);
    float lobe=band(mouth+.003,.003,.003+aa)*lips;
    float chin=front*band(x,.016,.009)*band(y-1.573,.002,.003+aa);
    skin*=1.-.18*chin-.15*fold*front;
    relief=.00024*pore+.00021*stubble*whisker-.00054*seal-.00031*strap
      +.0007*lobe-.00036*fold*front-.00055*chin+.00065*helix;
    return vec4(skin,.526+.086*stubble-.114*lips-.065*nose-.039*cheek+.046*pore);
  }
  skinWeight=0.;
  float seam=x-.107-.029*sin(8.*y-2.)-.01*sin(14.*y);
  float inset=y-1.579+1.178*x;
  float hem=y-1.116+.64*z;
  float collar=band(y-1.508,.028,aa);
  float side=smoothstep(-aa,aa,seam);
  vec3 c=mix(ink,slate,side);
  sleeve=smoothstep(.34,.42,sleeve);
  c=mix(c,ink,sleeve*.5);
  c=mix(c,vec3(.015,.033,.047),band(y-.496,.081,.013));
  // A raglan insert continues onto the upper arm. Its edge turns
  // under the deltoid instead of following the triangulated bone mask.
  float arm=smoothstep(1.275,1.351,y);
  float insetEdge=inset+.13*z-.016*sin(19.*z+7.*y);
  float raglan=smoothstep(-aa,aa,insetEdge);
  float underarm=smoothstep(.15,.19,x);
  float shoulder=mix(sleeve*underarm,raglan,arm);
  float orangePanel=shoulder*smoothstep(-aa,aa,hem);
  c=mix(c,orange,orangePanel);
  float trim=z+.031+.014*sin(22.*y);
  c=mix(c,slate,.97*sleeve*(1.-smoothstep(-aa,aa,trim)));
  c=mix(c,ink,sleeve*band(trim,.004,aa));
  float stripe=band(hem-.058,.007,aa)+band(hem-.081,.004,aa);
  c=mix(c,silver,sleeve*min(1.,stripe));
  float flatlock=mix(band(seam,.002,aa),band(trim+.006,.0016,aa),sleeve);
  c=mix(c,vec3(.13,.16,.17),flatlock*.53);
  float zip=step(z,0.)*smoothstep(1.03,1.05,y);
  c=mix(c,ink,zip*band(x,.009,aa));
  float teeth=zip*band(x,.0025,aa);
  c=mix(c,vec3(.108,.118,.123),teeth);
  float cuff=max(collar,max(band(y-.867,.021,aa)*sleeve,1.-smoothstep(.117,.12,y)));
  c=mix(c,ink,cuff);
  float neck=y-1.496+.12*z-.27*x;
  float seal=(1.-sleeve)*smoothstep(-aa,aa,neck)*smoothstep(1.47,1.49,y);
  float neckEdge=band(neck,.0023,aa)*smoothstep(1.47,1.49,y);
  c=mix(c,vec3(.019,.024,.027),seal);
  float binding=arm*band(insetEdge,.0038,.001+aa);
  float piping=arm*band(insetEdge+.007,.0012,.0007+aa);
  c=mix(c,vec3(.013,.018,.022),binding);
  c=mix(c,vec3(.203,.214,.205),.57*piping);
  // Raised tape, stitches and a compressed trough. Filter out the
  // individual loops once their spacing falls below the pixel footprint.
  float stitch=sin(1220.*y+545.*z)*(1.-smoothstep(.0009,.0026,aa));
  c*=1.+binding*.29*stitch-.18*neckEdge;
  c=mix(c,orange,band(y-.122,.003,aa));
  // Two overlapping gussets cross the scapulae. The zip, collar
  // and flatlock stitches have a finite profile under grazing light.
  float back=(1.-sleeve)*(1.-smoothstep(-.065,-.029,z));
  float cut=y-1.239-.68*x+.127*z;
  float yoke=back*band(cut,.049,.004+aa);
  c=mix(c,vec3(.026,.036,.041),yoke*(1.-band(x,.01,aa)));
  float welt=back*band(abs(cut)-.05,.0015,aa+.001);
  float edge=max(welt,max(flatlock,band(cuff-.5,.24,.14)));
  float crease=1.-smoothstep(.019,.065,abs(y-mix(.505,1.11,sleeve)));
  // The blend of each joint's two rest-to-pose displacements gives
  // signed compression. Wrinkles collapse smoothly on the outer side.
  float w=181.*y+42.*x+33.*z+2.2*sin(39.*p.x-18.*z);
  float fold=sin(w)*(.51+.49*sin(.52*w+15.*z));
  float strain=compression*(.59+.41*crease);
  // The foam facing bunches between the hip and the lower ribs and
  // on the inside of a flexing elbow. The seams constrain each fold.
  float waist=(1.-sleeve)*band(y-1.026,.082,.062);
  float elbow=sleeve*band(y-1.102,.045,.053);
  float slack=(waist+.72*elbow)*(.34+.66*compression)*(1.-.69*edge);
  float bias=sin(23.*p.x+15.*z+2.7*sin(12.*y));
  float bend=151.*y+4.4*bias+19.*z+1.6*sin(dot(p,vec3(57.,21.,-26.)));
  float gather=sin(bend)*(.5+.5*sin(.42*bend-11.*x))+.25*sin(2.2*bend-8.*z);
  float chest=(1.-sleeve)*smoothstep(.038,.085,z)*band(y-1.319+.28*x,.042,.044);
  float tension=(1.-sleeve)*band(x-.129,.032,.029)*band(y-1.285,.054,.056);
  float tuck=tension*sin(y*142.+x*91.-z*54.+1.7*bias);
  relief=(.0011*edge+.0019*teeth+.0024*strain*fold+.0032*slack*gather
      +.0015*tuck+.0014*chest+.0015*neckEdge+.0013*seal
      +binding*(.0011+.00042*stitch)-.00064*piping)
    *(1.-smoothstep(.003,.01,aa));
  c*=1.-.19*edge-.076*strain*fold-.21*slack*max(0.,-gather);
  return vec4(c,.598+.053*yoke-.017*shoulder-.071*teeth);
}`;
