import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Sweep a battered stone profile along both gutters. Mortar sits below the
// chamfer. The two sides of each joint meet at the same recessed section.
function kerbs(){
 let seed=2175;
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const position=[],color=[],uv=[],indices=[];
 for(const side of [-1,1]){
   const edge=side>0?2.09:-5.42;
   function section(d,h,bevel,shade,first=false){
     const start=position.length/3;
     const points=[[0,-.005,.12],[0,h-bevel,.74],[bevel,h,1.05],[.167,h-.002,.81],[.18,.127,.21]];
     for(const [i,[x,y,tint]] of points.entries()){
       position.push(edge+side*x,y,-d);
       uv.push((x+y)*2.8,d*2.8);
       color.push(tint*shade,tint*shade,tint*shade);
       if(!first&&i){
         const a=start+i-1,b=a-points.length;
         if(side>0)indices.push(b,b+1,a,a,b+1,a+1);
         else indices.push(b,a,b+1,a,a+1,b+1);
       }
     }
   }
   section(0,.125,.017,.12,true);
   let start=0;
   // Stagger the joints, cutting a shorter block at each end.
   for(let i=1;i<=16;i++){
     const end=i===16?15:i-.5+.26*(random()-.5);
     const h=.135+.006*random(),tone=.65+.5*random();
     const a=.011+.009*random(),b=.012+.009*random();
     section(start+.009,h,a,.31*tone);
     section(start+.032,h,a,tone);
     section((start+end)/2,h+.002*random(),.012+.014*random(),tone);
     section(end-.032,h,b,tone);
     section(end-.009,h,b,.38*tone);
     section(end,.125,.017,.12);
     start=end;
   }
   // The distant joints project to less than one pixel.
   section(24,.137,.018,.85,true);
   section(96,.137,.018,.85);
 }
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute(position,3));
 geometry.setAttribute('color',new T.Float32BufferAttribute(color,3));
 geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
 geometry.setIndex(indices);
 const faces=geometry.toNonIndexed();
 faces.computeVertexNormals();
 // The same mineral grains modulate albedo, wet roughness and relief.
 const n=128,data=new Uint8Array(4*n*n);
 for(let i=0;i<data.length;i+=4){
   data.fill(34+221*random(),i,i+3);
   data[i+3]=255;
 }
 const map=new T.DataTexture(data,n,n);
 map.wrapS=map.wrapT=T.RepeatWrapping;
 map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter;
 map.generateMipmaps=true;map.anisotropy=4;map.needsUpdate=true;
 return new T.Mesh(faces,new T.MeshStandardMaterial({color:0x8b909b,vertexColors:true,
   map,bumpMap:map,bumpScale:.0026,roughnessMap:map,roughness:.45}));
}

export function props(){
 const g=new T.Group(),buckets=new Map();
 const matte=(color,metalness=.1,roughness=.66)=>new T.MeshStandardMaterial({color,roughness,metalness});
 const iron=matte(0x27282b,.66,.29),zinc=matte(0x8c9393,.6,.35),enamel=matte(0x141814,.45,.43);
 function put(shape,m,x,y,z,yaw=0,rx=0){
   shape.rotateX(rx);shape.rotateY(yaw);shape.translate(x,y,z);
   if(!buckets.has(m))buckets.set(m,[]);
   buckets.get(m).push(shape.index?shape.toNonIndexed():shape);
 }
 function box(w,h,d,m,...p){put(new T.BoxGeometry(w,h,d),m,...p)}
 function rod(r,h,m,x,y,z,r2=r){put(new T.CylinderGeometry(r,r2,h,14),m,x,y,z)}
 function lens(r,m,x,y,z){put(new T.CircleGeometry(r,28),m,x,y,z)}
 function line(pts,r,m){
   const curve=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p)));
   put(new T.TubeGeometry(curve,Math.max(3,pts.length*5),r,6),m,0,0,0);
 }
 function lit(hex,k=1){return new T.MeshBasicMaterial({color:new T.Color(hex).multiplyScalar(k)})}
 function label(w,h,draw,intensity=1){
   const c=document.createElement('canvas');c.width=w;c.height=h;
   draw(c.getContext('2d'));const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;
   map.anisotropy=4;return new T.MeshBasicMaterial({map,color:new T.Color().setScalar(intensity)});
 }
 const red=label(256,256,c=>{
   const lens=c.createRadialGradient(117,109,4,128,128,127);
   lens.addColorStop(0,'#ff3c28');lens.addColorStop(.24,'#ff2110');
   lens.addColorStop(.7,'#e20901');lens.addColorStop(.91,'#b00900');lens.addColorStop(1,'#620900');
   c.fillStyle=lens;c.fillRect(0,0,256,256);
   c.fillStyle='#ff40202a';
   for(let y=4;y<256;y+=10)for(let x=y%20===4?4:9;x<256;x+=10){
     c.beginPath();c.arc(x,y,3.8,0,Math.PI*2);c.fill();
   }
   c.strokeStyle='#ffb68f61';c.lineWidth=4;c.beginPath();c.arc(128,128,106,3.6,4.62);c.stroke();
 },13);
 const amber=matte(0x643516,.24,.31),green=matte(0x0e5134,.24,.31),white=lit(0xfcf1da,.75);
 const sodium=lit(0xffad59,4.7);
 // Soft occlusion on the wet paving, centred at each object's footprint.
 const shade=label(96,96,c=>{
   const falloff=c.createRadialGradient(48,48,1,48,48,48);
   falloff.addColorStop(0,'#000000d6');
   falloff.addColorStop(.31,'#00000080');
   falloff.addColorStop(1,'#00000000');
   c.fillStyle=falloff;c.fillRect(0,0,96,96);
 });
 shade.transparent=true;shade.depthWrite=false;
 const contact=(x,z,w,d,a=0)=>put(new T.PlaneGeometry(w,d),shade,x,.132,z,a,-Math.PI/2);
 function signal(x,z,y=3.57){
   contact(x,z,.93,.87);
   rod(.054,y+.18,iron,x,(y+.18)/2,z);
   rod(.086,.76,iron,x,.43,z);
   rod(.112,.13,iron,x,.17,z);
   // Aim the hoods into the controlled lane so their rims don't eclipse the lenses.
   const yaw=Math.atan2(-x,-z),dx=Math.sin(yaw),dz=Math.cos(yaw);
   box(.47,1.14,.244,enamel,x,y-.34,z,yaw);
   for(let i=0;i<3;i++){
     const h=y-i*.34;
     put(new T.CylinderGeometry(.156,.158,.096,24),iron,x+.144*dx,h,z+.144*dz,yaw,Math.PI/2);
     // The dark lenses pick up a moving reflection as the camera turns.
     const face=i===0?new T.CircleGeometry(.13,28):
       new T.SphereGeometry(1,16,4,0,Math.PI*2,0,Math.PI/2).scale(.13,.025,.13).rotateX(Math.PI/2);
     put(face,[red,amber,green][i],x+.196*dx,h,z+.196*dz,yaw);
     put(new T.CylinderGeometry(.156,.155,.174,19,1,true,-Math.PI*.57,Math.PI*1.14),enamel,x+.27*dx,h,z+.27*dz,yaw,-Math.PI/2);
   }
   box(.105,.205,.135,iron,x,1.2,z+.045);
   lens(.024,red,x,1.23,z+.118);
 }
 signal(2.49,-13.6,3.55);signal(-5.78,-14.5,2.44);signal(2.5,-50,3.53);
 const disk=label(256,256,c=>{
   c.fillStyle='#eee';c.fillRect(0,0,256,256);c.fillStyle='#c83028';c.beginPath();c.arc(128,128,124,0,7);c.fill();
   c.fillStyle='#155693';c.beginPath();c.arc(128,128,98,0,7);c.fill();
   c.strokeStyle='#c82b22';c.lineWidth=22;c.beginPath();c.moveTo(48,48);c.lineTo(208,208);c.moveTo(208,48);c.lineTo(48,208);c.stroke();
 },.23);
 const plate=label(384,132,c=>{
   c.fillStyle='#eeeae5';c.fillRect(0,0,384,132);c.fillStyle='#181b1c';c.font='bold 54px sans-serif';c.textAlign='center';c.fillText('7 h – 19 h',192,60);c.font='bold 32px sans-serif';c.fillText('SAUF LIVRAISONS',192,106)
 },.22);
 rod(.034,3.35,zinc,2.77,1.7,-8.7);
 lens(.315,disk,2.77,3.23,-8.65);
 put(new T.PlaneGeometry(.61,.21),plate,2.77,2.779,-8.65);
 for(const side of [2.4,-5.75])for(const z of [-4.6,-7.2,-10.51,-12.62,-14.78,-24.24,-26.9,-29.4,-32.1,-34.85,-37.4]){
   if(z===-12.62&&side>0)continue;
   contact(side,z,.42,.54);
   rod(.048,.89,iron,side,.568,z,.068);rod(.09,.084,iron,side,.163,z);
   rod(.062,.041,zinc,side,.934,z);
   put(new T.SphereGeometry(.062,12,8),iron,side,1.015,z);
 }
 // Opaline pendants and the six frosted panes of each wall lantern share
 // one HDR batch. Ring radiance falls towards the retaining collars. The
 // prismatic ribs and pane edges attenuate light before the lens pass.
 const opal=new T.MeshBasicMaterial({vertexColors:true});
 function lathe(points,sides,material,x,y,z,tint){
   const shape=new T.LatheGeometry(points.map(([r,h])=>new T.Vector2(r,h)),sides);
   if(tint){
     const colors=[],hue=new T.Color(tint);
     for(let i=0;i<=sides;i++){
       const rib=sides===6||i%2===0?1:.84;
       for(const [,,power] of points){
         const lum=power*rib;
         colors.push(hue.r*lum,hue.g*lum,hue.b*lum);
       }
     }
     shape.setAttribute('color',new T.Float32BufferAttribute(colors,3));
   }
   put(shape,material,x,y,z);
 }
 for(let i=0;i<7;i++){
   const z=-18.7-12.5*i,x=-1.63+.32*Math.sin(i*2),y=5.81;
   // Over the intersection the stays reach the four actual building
   // corners. The remaining pendants hang from a single cross-street span.
   for(const anchor of i?[z]:[-14.8,-24.2]){
     line([[-9.55,7.83,anchor],[x,6.37,z],[5.49,7.89,anchor]],.016,enamel);
   }
   rod(.034,.32,enamel,x,6.23,z);
   // The fittings project to less than a pixel past the first block.
   if(i<2){
     rod(.066,.065,enamel,x,6.346,z);
     rod(.061,.039,iron,x,y-.171,z,.037);
   }
   const detail=i<2?20:8;
   lathe([[.26,.105],[.369,.119],[.37,.153],[.24,.19],[.128,.261],[.062,.282],[.052,.32]],detail,enamel,x,y,z);
   lathe([[.003,-.161,3.8],[.157,-.13,13.1],[.23,-.074,8.2],[.259,-.011,3.4],
     [.265,.078,1.15],[.259,.109,.23]],detail,opal,x,y,z,i===1||i===4?0xffad59:0xffd8a6);
 }
 function lantern(x,y,z,anchor,tint){
   const reach=anchor-x;
   if(z< -20){
     box(Math.abs(reach),.051,.051,iron,x+.5*reach,y+.36,z);
   }else{
     // The curved bracket is fixed below the shop sign.
     box(.065,.237,.141,iron,anchor,y+.039,z);
     line([[anchor,y+.092,z],[x+.66*reach,y+.382,z],[x+.16*reach,y+.478,z],[x,y+.337,z]],.024,iron);
     if(Math.abs(reach)>.6){
       line([[anchor,y-.034,z],[x+.69*reach,y+.076,z],[x+.66*reach,y+.382,z]],.017,iron);
       rod(.049,.074,zinc,x,y+.384,z,.035);
     }
   }
   lathe([[.165,.201],[.226,.216],[.226,.243],[.18,.244],[.056,.335],[.039,.365]],6,enamel,x,y,z);
   lathe([[.106,-.204,.12],[.125,-.099,.85],[.141,-.024,4.78],[.151,.019,12.4],
     [.157,.058,5.9],[.175,.135,1.18],[.185,.206,.21]],6,opal,x,y,z,tint);
   lathe([[.022,-.323],[.039,-.299],[.041,-.279],[.132,-.229],[.134,-.196],[.099,-.186]],6,enamel,x,y,z);
   if(z< -20)return;
   // Incline the glazing bars with the glass. Vertical rods would sink
   // into the upper half of the diffuser and float outside the foot.
   for(let i=0;i<6;i++){
     const a=i*Math.PI/3;
     const bar=new T.CylinderGeometry(.013,.01,.427,5,1,true).rotateX(.19);
     put(bar,iron,x+.148*Math.sin(a),y,z+.148*Math.cos(a),a);
   }
 }
 lantern(4.67,2.96,-10.52,5.332,0xffc787);
 for(const x of [-9.09,5.04])for(const z of [-13.97,-7.05,-24.55,-31.6,-37.4,-42.7]){
   if(x<0&&z===-37.4||x>0&&z>-31)continue;
   lantern(x,2.75,z,x+Math.sign(x)*.39,x<0?0xfff0d7:z===-31.6?0xffad59:0xffe6bc);
 }
 const panel=label(480,760,c=>{
   const gr=c.createLinearGradient(0,0,270,760);gr.addColorStop(0,'#1b385d');gr.addColorStop(.67,'#75b2e2');gr.addColorStop(1,'#edc3ad');c.fillStyle=gr;c.fillRect(0,0,480,760);
   c.fillStyle='#fff9ea';c.textAlign='center';c.font='24px sans-serif';c.fillText('M U S É E   D E S   A R T S',240,70);
   c.font='98px Georgia';c.fillText('NUITS',240,190);c.fillText('D’ÉTÉ',240,284);
   c.beginPath();c.arc(274,435,92,0,7);c.fill();
   for(let i=0;i<5;i++){c.fillStyle=['#7b84a0','#546d88','#314668','#233b51','#121b2c'][i];c.beginPath();for(let x=0;x<=480;x++)c.lineTo(x,470+42*i+38*Math.sin(x/110+i*1.89)+15*Math.sin(x/52+i));c.lineTo(480,760);c.lineTo(0,760);c.fill()}
   c.fillStyle='#fff';c.font='26px sans-serif';c.fillText('EXPOSITION   ·   14 JUIN – 06 SEPT.',240,722);
 },1.42);
 const alternate=label(400,630,c=>{
   c.fillStyle='#871d14';c.fillRect(0,0,400,630);c.fillStyle='#ffd696';c.font='46px Georgia';c.fillText('OPÉRA',32,55);
   c.font='124px Georgia';c.fillText('MAI',18,184);c.fillRect(27,198,325,5);
   for(let i=0;i<32;i++){c.fillStyle=i%2?'#661619':'#eab883';c.beginPath();c.arc(310,556,345-i*10,3.14,6.28);c.fill()}
   c.fillStyle='#fff9dc';c.font='24px sans-serif';c.fillText('DU 04 AU 24 MAI',20,598);
 },1.15);
 const bus=label(320,530,c=>{
   c.fillStyle='#1c5452';c.fillRect(0,0,320,530);
   c.fillStyle='#fbefe4';c.fillRect(13,80,294,430);
   c.font='bold 33px sans-serif';c.fillText('59   Pont-Neuf',18,54);
   c.fillStyle='#276499';c.fillRect(31,96,7,379);
   for(let i=0;i<13;i++){
     c.fillStyle='#252d32';c.fillRect(62,107+i*28,49+27*(i%4),7);
     c.fillStyle='#338fab';c.fillRect(27,102+i*28,15,15);
   }
 },.74);
 for(const [x,z,m,w,h] of [[-6.57,-13.42,panel,1.214,1.904],[-6.33,-25.5,alternate,1.15,1.74],[3.3,-27.1,bus,.655,1.034]]){
   const mid=1.47;
   contact(x,z,.53,.42);
   box(w+.104,h+.124,.168,iron,x,mid,z);
   rod(.074,mid-h*.5,iron,x,(mid-h*.5)/2,z);
   put(new T.PlaneGeometry(w,h),m,x,mid,z+.088);
   box(w+.18,.042,.25,zinc,x,mid+h*.5+.076,z);
   box(w*.86,.018,.14,white,x,mid-h*.5-.062,z);
 }
 // A commuter bicycle leaning against the parking sign.
 const leather=matte(0x623b25,.04,.45),tyre=matte(0x131516,.035,.43);
 const teal=matte(0x327677,.36,.25);
 function bicycle(x,z,yaw){
   const cs=Math.cos(yaw),sn=Math.sin(yaw);
   const at=(u,v,d=0)=>[x+cs*u+sn*d,.13+v,z-sn*u+cs*d];
   function bar(a,b,r,mat=iron){
     const from=new T.Vector3(...at(...a)),to=new T.Vector3(...at(...b));
     const axis=to.clone().sub(from);
     const body=new T.CylinderGeometry(r,r,axis.length(),6);
     body.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),axis.normalize()));
     put(body,mat,...from.lerp(to,.5).toArray());
   }
   const crank=[-.08,.288],seat=[-.218,.758],head=[.343,.723];
   contact(x,z,2.02,.52,yaw);
   contact(x-.07,z+.13,1.79,.57,yaw-.15);
   for(const u of [-.54,.54]){
     const [wx,wy,wz]=at(u,.346);
     contact(wx,wz,.72,.36,yaw);
     put(new T.TorusGeometry(.322,.024,6,36),tyre,wx,wy,wz,yaw);
     put(new T.TorusGeometry(.297,.009,5,36),zinc,wx,wy,wz,yaw);
     const guard=new T.TorusGeometry(.361,.014,5,28,1.78).rotateZ(u<0?.65:.78);
     put(guard,iron,wx,wy,wz,yaw);
     bar([u,.346,-.057],[u,.346,.057],.027,zinc);
     for(let k=0;k<14;k++){
       const a=Math.PI*k/14,dx=.295*Math.cos(a),dy=.295*Math.sin(a);
       bar([u-dx,.346-dy],[u+dx,.346+dy],.0023,zinc);
     }
     for(const side of [-.052,.052]){
       const hub=[u,.346,side];
       if(u<0){bar(hub,seat,.013,teal);bar(hub,crank,.013,teal);}
       else bar(hub,head,.016,teal);
     }
   }
   bar(crank,seat,.023,teal);bar(crank,head,.025,teal);
   bar(seat,[.32,.803],.018,teal);bar([.35,.695],[.311,.834],.024,teal);
   bar(seat,[-.25,.875],.015,zinc);
   put(new T.SphereGeometry(1,12,6).scale(.133,.041,.065),leather,...at(-.23,.89),yaw);
   bar([.311,.834],[.29,.99],.018,zinc);
   bar([.29,.99,-.237],[.29,.99,.237],.014,zinc);
   for(const s of [-1,1]){
     bar([.29,.99,s*.23],[.176,1.008,s*.25],.021,tyre);
     bar([-.08,.288,s*.055],[.062*s-.08,.288+s*.148,s*.055],.013,zinc);
     box(.072,.025,.095,enamel,...at(.062*s-.08,.288+s*.148,s*.091),yaw);
   }
   put(new T.TorusGeometry(.094,.012,6,20),enamel,...at(-.08,.288,.047),yaw);
   for(const s of [-1,1])bar([-.54,.346+s*.026,.047],[-.08,.288+s*.092,.047],.006,iron);
   // Luggage rack, kickstand and the lock looped around the street sign.
   for(const s of [-1,1]){
     bar([-.54,.349,s*.054],[-.66,.768,s*.078],.009,iron);
     bar([-.781,.768,s*.078],[-.35,.768,s*.078],.012,iron);
     bar([-.35,.768,s*.078],[-.22,.701,0],.011,zinc);
   }
   for(let i=0;i<6;i++)bar([-.771+.08*i,.768,-.08],[-.771+.08*i,.768,.08],.008,zinc);
   bar([-.132,.318,0],[-.266,.004,.161],.012,tyre);
   line([at(-.218,.71,.019),[2.71,.78,-8.71],[2.79,.79,-8.76],at(-.237,.748,.038)],.015,tyre);
   line([at(.262,.981,.18),at(.445,.87,.19),at(.391,.716,.047)],.005,tyre);
   box(.043,.047,.03,white,...at(.416,.72,.025),yaw);
   box(.018,.054,.047,lit(0xb52713,.85),...at(-.31,.815,.025),yaw);
 }
 bicycle(2.94,-8.48,-.59);
 // Small bar tables and stacked stools live under the brasserie canopy.
 const oak=matte(0x91603b,.08,.42);
 function table(x,z){
   contact(x,z,1.12,1.11);
   rod(.242,.032,iron,x,.151,z);
   rod(.059,.693,iron,x,.512,z);
   rod(.346,.046,oak,x,.868,z);
   rod(.348,.014,zinc,x,.88,z);
   rod(.065,.092,iron,x+.078,.93,z+.09);
   rod(.054,.084,sodium,x+.078,1.006,z+.09);
   for(const s of [-1,1]){
     const a=x+s*.13,b=z+s*.536;
     contact(a,b,.71,.67);
     for(const p of [-1,1])for(const q of [-1,1]){
       rod(.014,.443,iron,a+.123*p,.355,b+.115*q);
     }
     rod(.202,.049,oak,a,.594,b);
     line([[a-.138,.58,b+.125*s],[a-.126,.89,b+.175*s],[a,.936,b+.20*s],[a+.126,.89,b+.175*s],[a+.138,.58,b+.125*s]],.016,iron);
     box(.268,.093,.027,oak,a,.816,b+s*.17);
   }
 }
 table(-8.66,-11.25);table(-8.57,-13.11);
 table(4.53,-26.92);table(4.55,-29.05);
 g.add(kerbs());
 for(const [mat,parts] of buckets){g.add(new T.Mesh(mergeGeometries(parts),mat));parts.forEach(p=>p.dispose())}
 return g;
}
