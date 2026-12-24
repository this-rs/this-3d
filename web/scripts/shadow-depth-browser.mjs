// Compare the depth-limit admission of the screen and ray paths on actual WebGL pixels.
// The two receivers just outside the depth box distinguish per-sample admission from centre admission.
import assert from 'node:assert/strict';
import {openStage} from './support/stage.mjs';
const cases=[
 {name:'lower-out',y:-14.01}, {name:'lower-edge',y:-14.001}, {name:'lower-in',y:-13.99},
 {name:'upper-flat',y:14.001,upper:true}, {name:'upper-tilt',y:14.001,upper:true,slope:.5},
 {name:'side-centre',x:1,y:0,side:true}, {name:'side-out',x:1.13,y:0,side:true}, {name:'side-in',x:.86,y:0,side:true},
 {name:'hard-lower-edge',y:-14.001,hard:true}
];
const size=9;
const material={id:'white',baseColor:[1,1,1],roughness:1};
function doc(c,block){const x=c.x??0,y=c.y,slope=c.slope??0,rotation=[0,0,Math.atan(slope)*180/Math.PI];
 const floor={id:'a-floor',material:'white',receivesShadow:true,position:[0,y-slope*x,0],rotation,primitive:{kind:'plane',width:4,depth:4}};
 const roof=c.upper?{id:'b-roof',material:'white',castsShadow:true,position:[-.0825,13.994,0],primitive:{kind:'box',width:.105,height:.01,depth:.3}}:
  {id:'b-roof',material:'white',castsShadow:true,position:[0,c.side?1:-13,0],primitive:{kind:'box',width:4,height:.1,depth:4}};
 return {version:'2',camera:{kind:'orthographic',position:[x,y+.5,0],target:[x,y,0],up:[0,0,-1],left:-.001,right:.001,bottom:-.001,top:.001,near:.01,far:2},materials:[material],nodes:block?[floor,roof]:[floor],lights:[{kind:'directional',direction:[0,-1,0],intensity:2,castsShadow:true,shadowExtent:1,shadow:c.hard?{mapSize:256}:{softness:16,mapSize:256}}]};
}
const center=p=>p.slice(3*Math.floor(size*size/2),3*Math.floor(size*size/2)+3);
const linear=val=>val/255<=.04045?val/255/12.92:((val/255+.055)/1.055)**2.4;
// Independent world-space ray and snapped-map witnesses for this simple floor and roof.
// Clamp only the admission coordinates; the shadow comparison still sees the map's texel centre.
function share(c,mapped=false){
 const extent=1, deep=14, places=c.hard?1:64, width=.125, golden=2.399963229728653, map=256;
 const y=c.y,x=c.x??0,slope=c.slope??0,normal=Math.sqrt(1+slope*slope);
 let blocked=0,wx=1,wy=0;
 for(let k=0;k<places;k++){
  const radius=c.hard?0:width*Math.sqrt((k+.5)/64),dx=radius*(mapped?wx:Math.cos(k*golden)),z=radius*(mapped?wy:Math.sin(k*golden));
  const rise=c.hard?0:radius/16+4e-6*2*deep,px=x+dx-(mapped?0:1e-8*slope/normal),py=y+slope*dx+rise+(mapped?0:1e-8/normal);
  const snap=a=>(Math.floor((a+extent)/(2*extent)*map)+.5)/map*2*extent-extent;
  const sx=mapped?snap(px):px,sz=mapped?snap(z):z,sy=mapped?y+slope*(sx-x)+rise:py;
  if(Math.abs(sx)<=extent&&Math.abs(sz)<=extent&&Math.abs(py)<=deep){
   const hits=c.upper?sx>=-.135&&sx<=-.03&&Math.abs(sz)<=.15&&sy<13.989:sy<(c.side?.95:-13.05);
   if(hits)blocked++;
  }
  [wx,wy]=[Math.fround(-.7373688781*wx-.6754902942*wy),Math.fround(.6754902942*wx-.7373688781*wy)];
 }
 return 1-blocked/places;
}
// Each returned sRGB byte represents a half-byte rounding interval. Test intersection
// of the predicted and observed linear-light intervals, rather than a widened error limit.
function checked(control,picture,wanted,tag){
 for(let i=0;i<3;i++){
  assert.ok(control[i]>80,`${tag}: no unshadowed receiver`);
  const range=a=>[linear(Math.max(0,a-.5)),linear(Math.min(255,a+.5))];
  const [lo,hi]=range(control[i]),[gotLo,gotHi]=range(picture[i]);
  assert.ok(gotHi>=lo*wanted&&gotLo<=hi*wanted,`${tag}: ${picture[i]} from ${control[i]}, expected share ${wanted}`);
 }
}
const stage=await openStage('blink');
try {
 const result=[];
 for(const c of cases){
  const a=doc(c,false),b=doc(c,true);
  const screen=await stage.call('mount',a,size,size,{light:'screen',samples:1}),shadow=await stage.call('mount',b,size,size,{light:'screen',samples:1});
  const trace0=await stage.call('trace',a,size,size,1),trace1=await stage.call('trace',b,size,size,1);
  const direct=share(c),mapped=share(c,true);
  const source=center(screen.pixels),shaded=center(shadow.pixels),raySource=center(trace0.pixels),rayShaded=center(trace1.pixels);
  checked(source,shaded,mapped,`${c.name}/screen`);checked(raySource,rayShaded,direct,`${c.name}/rays`);
  result.push({name:c.name,source,shaded,raySource,rayShaded,direct,mapped});
 }
 console.log(JSON.stringify({version:stage.version,three:await stage.call('three'),cases:result}));
 await stage.call('dispose');
} finally {await stage.close()}
