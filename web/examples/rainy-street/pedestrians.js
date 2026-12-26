import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const tau=2*Math.PI;
const ease=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)};
const up=new T.Vector3(0,1,0);

// Sections run from hem to collar. Vary pleats along the garment to break
// the silhouette without changing the joint lengths or the planted feet.
function garment(sections,pleat=.03,n=16){
  const pos=[],indices=[];
  for(const [j,[y,w,d,z=0]] of sections.entries()){
    for(let i=0;i<n;i++){
      const a=i*tau/n, fold=1+pleat*(Math.sin(5*a+3*y)+.64*Math.cos(8*a-y));
      pos.push(w*Math.sin(a)*fold,y,z+d*Math.cos(a)*fold);
      if(j){
        const p=(j-1)*n+i,q=(j-1)*n+(i+1)%n;
        indices.push(p,q,p+n,q,q+n,p+n);
      }
    }
  }
  const last=n*(sections.length-1);
  for(let i=1;i<n-1;i++)indices.push(0,i+1,i,last,last+i,last+i+1);
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setIndex(indices);g.computeVertexNormals();
  return g;
}

function rod(a,b,r){
  const p=new T.Vector3(...a),d=new T.Vector3(...b).sub(p);
  const length=d.length();
  const tube=new T.CylinderGeometry(r,r,length,6);
  tube.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,d.normalize()));
  p.addScaledVector(d,.5*length);
  return tube.translate(p.x,p.y,p.z);
}
function oval(x,y,z,a,b,c){
  return new T.SphereGeometry(1,12,8).scale(a,b,c).translate(x,y,z);
}

function tint(geo,hex,amount=1){
  const col=new T.Color(hex).multiplyScalar(amount),count=geo.attributes.position.count;
  const data=new Float32Array(count*3);
  for(let i=0;i<count;i++)col.toArray(data,3*i);
  geo.setAttribute('color',new T.BufferAttribute(data,3));
  geo.deleteAttribute('uv');
  return geo;
}

function canopy(color){
  const panels=[],ribs=8;
  // Stretched gores, each with a common seam at both supporting ribs.
  function point(panel,u,t){
    const a=panel*tau/ribs,b=(panel+1)*tau/ribs;
    const bulge=4*u*(1-u);
    const r=.566*t*(1+.024*bulge*t);
    return [r*((1-u)*Math.sin(a)+u*Math.sin(b)),
      -.228*t*t-.043*t**5+.028*t*bulge,
      r*((1-u)*Math.cos(a)+u*Math.cos(b))];
  }
  for(let panel=0;panel<ribs;panel++){
    const g=new T.PlaneGeometry(1,1,8,7);
    const {position,uv}=g.attributes;
    for(let i=0;i<uv.count;i++)position.setXYZ(i,...point(panel,uv.getX(i),uv.getY(i)));
    g.computeVertexNormals();
    panels.push(tint(g,color,.86+.13*Math.cos(panel*3.1)));
    for(let k=0;k<8;k++){
      panels.push(tint(rod(point(panel,k/8,1),point(panel,(k+1)/8,1),.0025),0x6a5651));
    }
    const tip=point(panel,0,1);
    panels.push(tint(oval(...tip,.006,.008,.006),0xada597));
    panels.push(tint(rod([0,-.294,0],point(panel,0,.49),.0027),0x312f30));
    for(let k=0;k<7;k++){
      panels.push(tint(rod(point(panel,0,k/7),point(panel,0,(k+1)/7),.003),0x241d21));
    }
  }
  panels.push(tint(rod([0,-.875,0],[0,.027,0],.007),0x4a4645));
  panels.push(tint(rod([0,-.878,0],[0,-.739,0],.016),0x2d2320));
  panels.push(tint(oval(0,.018,0,.015,.022,.015),0x1d1b1b));
  return new T.Mesh(mergeGeometries(panels),
    new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.36,metalness:.06}));
}

// A small joint palette keeps the body, shoes, hair and bag in one draw.
// Local +Z points along the stride and the bind pose has all joints at zero.
function walker({coat,cap,scale,x,z,direction,speed,period,offset}){
  const figure=new T.Group(),bones=[],pieces=[];
  figure.scale.setScalar(scale);
  const joint=()=>{const j=new T.Bone();bones.push(j);return j};
  function add(j,geo,col){
    tint(geo,col);
    const count=geo.attributes.position.count;
    const id=bones.indexOf(j),ids=new Uint16Array(count*4),weights=new Float32Array(count*4);
    for(let i=0;i<count;i++){ids[4*i]=id;weights[4*i]=1;}
    geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(ids,4));
    geo.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
    pieces.push(geo);
  }
  const torso=joint(),head=joint(),sleeve=joint();
  const wool=0x262026,hair=0x291f1d,skin=0x795044,pants=0x1e2026,leather=0x261a17;
  add(torso,garment([[-.211,.222,.17,-.014],[-.186,.226,.173,-.012],[-.06,.212,.142],
    [.088,.184,.128],[.17,.169,.119],[.26,.158,.11],[.36,.18,.127,.013],
    [.474,.205,.117],[.51,.187,.109],[.542,.12,.083]]),coat);
  add(torso,garment([[.17,.18,.124],[.21,.17,.12]],.012),0x242123);
  add(torso,garment([[.49,.136,.105],[.525,.145,.131],[.59,.117,.123],[.606,.113,.11]],.066),wool);
  // Folded hood at the back and a leather cross-body satchel.
  add(torso,oval(0,.43,-.096,.163,.119,.066),coat);
  add(torso,rod([-.14,.51,-.08],[.19,.018,-.161],.012),leather);
  add(torso,oval(.18,.005,-.107,.11,.14,.088),leather);
  add(torso,new T.BoxGeometry(.196,.19,.1).translate(.183,.004,-.126),0x392722);
  add(torso,new T.BoxGeometry(.202,.112,.014).translate(.183,.04,-.179),0x4d3025);
  add(torso,new T.BoxGeometry(.033,.025,.012).translate(.183,-.011,-.19),0xa48d62);
  add(head,oval(0,.08,.019,.082,.118,.098),skin);
  add(head,oval(0,.12,-.011,.095,.113,.108),hair);
  add(head,oval(0,.064,-.074,.089,.092,.057),hair);
  add(head,oval(.019,.007,-.1,.059,.054,.047),hair);
  add(head,oval(0,.079,.114,.017,.024,.021),skin);
  add(sleeve,garment([[-.64,.045,.04,.109],[-.575,.056,.055,.091],[-.39,.068,.071,.036],
    [-.284,.074,.08],[-.225,.07,.07],[-.055,.084,.093],[.012,.077,.081],[.046,.048,.062]]),coat);
  add(sleeve,oval(0,-.667,.117,.036,.078,.042),wool);
  add(torso,rod([-.199,.46,0],[-.221,.218,.088],.078),coat);
  add(torso,oval(-.199,.46,0,.078,.081,.09),coat);
  add(torso,oval(-.221,.218,.088,.083,.073,.075),coat);
  add(torso,rod([-.221,.218,.088],[-.161,.313,.244],.065),coat);
  add(torso,oval(-.148,.327,.256,.052,.059,.043),wool);

  // The footprint shadows share one soft, unlit material. The horizontal
  // surface is 2 mm above the pavement to avoid coplanar depth fighting.
  const shade=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 v;void main(){float q=max(0.,1.-dot(v,v));gl_FragColor=vec4(.001,.001,.001,.83*q*q);}`
  });
  const shadow=new T.PlaneGeometry(1,1).rotateX(-Math.PI/2);
  function contact(a,b){
    const mesh=new T.Mesh(shadow,shade);
    mesh.scale.set(a,1,b);mesh.position.y=.002/scale;figure.add(mesh);
    return mesh;
  }
  contact(1.13,1.54);
  const legs=[-1,1].map(side=>{
    const thigh=joint(),shin=joint(),foot=joint(),mark=contact(.318,.57);
    add(thigh,garment([[-.46,.056,.059],[-.427,.069,.069],[-.31,.071,.082],[-.13,.084,.105],[.016,.093,.092]],.034,12),pants);
    add(shin,garment([[-.417,.058,.053],[-.361,.063,.056],[-.32,.058,.055],
      [-.194,.069,.073,-.015],[-.115,.067,.078,-.01],[-.03,.065,.066],[.02,.062,.059]],.032,12),pants);
    add(foot,garment([[-.08,.058,.128,.057],[-.057,.06,.134,.057],
      [-.026,.061,.126,.055],[.01,.058,.084,.014],[.099,.059,.062]],.012,12),leather);
    add(foot,garment([[-.08,.06,.135,.057],[-.059,.064,.136,.057]],0,12),0x100e10);
    return {side,thigh,shin,foot,mark};
  });
  const body=new T.SkinnedMesh(mergeGeometries(pieces),new T.MeshStandardMaterial({vertexColors:true,roughness:.83}));
  body.add(...bones);
  body.bind(new T.Skeleton(bones));
  body.frustumCulled=false;
  const umbrella=canopy(cap);
  figure.add(body,umbrella);

  const handle=new T.Vector3(-.15,.332,.251),shaft=new T.Vector3();
  const path=d=>direction<0?-.29*ease((d-2.85)/3.93):0;
  function update(t){
    const cycle=t/period+offset,phase=tau*cycle;
    const distance=t*speed;
    // Leave room for the bicycle before passing the post at the corner.
    const dodge=path(distance);
    figure.position.set(x+dodge,.13,z+direction*distance);
    figure.rotation.y=direction<0?Math.PI:0;
    const rise=.904-.021*Math.cos((cycle-.077)*2*tau);
    const sway=.024*Math.sin(phase-.2),twist=.072*Math.cos(phase);
    torso.position.set(sway,rise,0);
    torso.rotation.set(.113,twist,-.022*Math.cos(phase),'YXZ');
    head.position.set(sway,rise+.53,.083);
    head.rotation.set(.17,.18*Math.sin(t*.89)+.42*twist,.048);
    sleeve.position.set(.196+sway,rise+.457,.048-.196*twist);
    sleeve.rotation.set(-.249*Math.cos(phase-.34),0,.136);
    umbrella.rotation.set(-.19+.016*Math.sin(phase),.045*Math.sin(t),-.108+.027*Math.sin(phase),'ZXY');
    umbrella.position.copy(handle).applyQuaternion(torso.quaternion).add(torso.position);
    umbrella.position.add(shaft.set(0,.793,0).applyQuaternion(umbrella.quaternion));

    // Place each footprint on the path at mid-stance and interpolate
    // between successive anchors only while the foot is in swing.
    const stride=period*speed;
    for(const {side,thigh,shin,foot,mark} of legs){
      const p=(cycle+(side===1?.5:0))%1;
      const swing=Math.max(0,(p-.599)/.401);
      const base=distance+(.2995-p)*stride;
      const lateral=T.MathUtils.lerp(path(base),path(base+stride),ease(swing));
      const footX=side*.084+direction*(lateral-dodge)/scale;
      const roll=.479*Math.sin(Math.PI*ease((p-.427)/.407))
        -.16*(1-ease(p/.141)+ease((p-.821)/.179));
      const lift=.076*Math.sin(swing*Math.PI)**2;
      // Roll about the heel at touchdown and the toe at release.
      const pivot=roll>0?.192:-.078;
      const ankle=.08*Math.cos(roll)+pivot*Math.sin(roll)+lift;
      const forward=(.2995-p+ease(swing))*stride/scale
        +pivot*(1-Math.cos(roll))+.08*Math.sin(roll);
      const hipX=side*.095+sway;
      const dx=footX-hipX,dy=rise-ankle;
      const lean=Math.atan2(dx,dy);
      // Analytic knee bend for two equal-length leg segments.
      const bend=Math.acos(Math.min(1,Math.hypot(dx,dy,forward)/.882));
      const thighAngle=-Math.atan2(forward,Math.hypot(dx,dy))-bend;
      thigh.position.set(hipX,rise,0);
      thigh.rotation.set(thighAngle,0,lean,'ZXY');
      shin.position.set(0,-.441,0).applyQuaternion(thigh.quaternion).add(thigh.position);
      shin.rotation.set(thighAngle+2*bend,0,lean,'ZXY');
      foot.position.set(footX,ankle,forward);foot.rotation.x=roll;
      mark.position.x=footX;mark.position.z=forward+.05;
      mark.scale.x=.318+lift;
    }
  }
  return {figure,update};
}

export function pedestrians(){
  const root=new T.Group();
  root.name='Pedestrians';
  const people=[
    walker({coat:0x423e3e,cap:0x82333a,scale:.993,x:4.096,z:-6.91,direction:-1,speed:.874,period:1.168,offset:.46}),
    walker({coat:0x60615b,cap:0x253346,scale:1.056,x:-7.659,z:-35.3,direction:1,speed:1.177,period:1.066,offset:.08})
  ];
  for(const p of people)root.add(p.figure);
  function update(t){for(const p of people)p.update(t)}
  update(0);
  return {root,update};
}
