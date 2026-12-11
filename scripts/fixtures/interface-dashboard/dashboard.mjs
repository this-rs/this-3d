// Disposable installed-package test consumer, not a Home Assistant integration.

const byId=id=>document.getElementById(id);
const canvas=byId('preview'), access=new AbortController();
const rooms=[
  {id:'amber',label:'Amber room',surface:'amber-room',lamp:'amber-light-marker',x:-1.45,color:'914f28'},
  {id:'blue',label:'Blue room',surface:'blue-room',lamp:'blue-light-marker',x:1.45,color:'35649b'},
];
const nodeOwner=new Map(rooms.flatMap(room=>[[room.surface,room],[room.lamp,room]]));
const readings=new Map([
  ['amber',{light:'off',sensor:{status:'current',value:21.3}}],
  ['blue',{light:'on',sensor:{status:'stale',value:19.8}}],
]);
const prototype={
  version:'2',camera:{kind:'orthographic',position:[0,0,6],target:[0,0,0],
    left:-3.3,right:3.3,top:1.4,bottom:-1.4},
  lights:[{kind:'ambient',intensity:3}],
  materials:rooms.flatMap(room=>[
    {id:room.surface,baseColor:room.color},{id:room.lamp,baseColor:'495264'},
  ]),
  nodes:rooms.flatMap(room=>[
    {id:room.surface,position:[room.x,0,0],material:room.surface,
      primitive:{kind:'box',width:2.5,height:1.6,depth:.12}},
    {id:room.lamp,position:[room.x+.65,.32,.26],material:room.lamp,
      primitive:{kind:'sphere',radius:.22}},
  ]),
};
let selected=rooms[0],view,observer,mounts=0,lastPick=null,renders=0,disposed=false,geometryDisposals=0;
const original=new Map();
const live=()=>{if(disposed)throw new Error('Dashboard disposed');};

function draw(){
  if(view){view.render();renders++;}
}
function select(room){
  selected=room;
  byId('selection').textContent='Selected: '+room.label;
  for(const entry of rooms)byId('select-'+entry.id).setAttribute('aria-pressed',String(entry===room));
}
function syncReading(room){
  const {light,sensor}=readings.get(room.id);
  byId(room.id+'-light').textContent=light==='unavailable'?'Unavailable':light==='on'?'On':'Off';
  byId(room.id+'-sensor').textContent=sensor.status==='unavailable'?'Unavailable':
    sensor.value.toFixed(1)+' °C ('+(sensor.status==='stale'?'stale, last reading':'current')+')';
  view?.objects.get(room.lamp).material.color.setHex(light==='on'?0xffd06a:light==='off'?0x495264:0xad6784);
}
for(const room of rooms){
  byId('select-'+room.id).addEventListener('click',()=>select(room),{signal:access.signal});
  syncReading(room);
}

if(document.createElement('canvas').getContext('webgl2')){
  const {mountSceneV2}=await import('@this-rs/3d/scene-v2');
  const {pickSceneObject}=await import('@this-rs/3d/three');
  canvas.hidden=false;
  view=mountSceneV2(canvas,prototype);
  mounts++;
  for(const [id,object] of view.objects){
    original.set(id,{object,geometry:object.geometry});
    object.geometry.addEventListener('dispose',()=>{geometryDisposals++;});
  }
  for(const room of rooms)syncReading(room);
  const resize=()=>{
    if(disposed)return;
    const rect=canvas.getBoundingClientRect();
    view.resize(rect.width,rect.height,Math.min(2,window.devicePixelRatio));
    draw();
  };
  canvas.addEventListener('pointerdown',event=>{
    const hit=pickSceneObject(view.camera,view.objects,{
      clientX:event.clientX,clientY:event.clientY,rect:canvas.getBoundingClientRect(),
    });
    if(!hit)return;
    const room=nodeOwner.get(hit.id);
    lastPick={nodeId:hit.id,roomId:room.id,trusted:event.isTrusted};
    select(room);
  },{signal:access.signal});
  observer=new ResizeObserver(resize);observer.observe(canvas);
  resize();
}else byId('fallback').hidden=false;

window.syntheticDashboard={
  update(id,{light,sensor}){
    live();
    const room=rooms.find(room=>room.id===id);
    if(!room||!['on','off','unavailable'].includes(light)||
      !sensor||!['current','stale','unavailable'].includes(sensor.status)||
      (sensor.status==='unavailable'?sensor.value!==undefined:!Number.isFinite(sensor.value)))
      throw new TypeError('Invalid synthetic reading');
    readings.set(id,{light,sensor:{...sensor}});
    syncReading(room);draw();
  },
  pointFor(id){
    live();
    const object=view.objects.get(id);
    const p=object.getWorldPosition(object.position.clone()).project(view.camera),rect=canvas.getBoundingClientRect();
    return {x:rect.left+(p.x+1)*rect.width/2,y:rect.top+(1-p.y)*rect.height/2};
  },
  markerPixel(id){
    live();
    draw();
    const p=this.pointFor(id),rect=canvas.getBoundingClientRect();
    const gl=canvas.getContext('webgl2'),pixel=new Uint8Array(4);
    gl.readPixels(Math.floor((p.x-rect.left)*canvas.width/rect.width),
      canvas.height-1-Math.floor((p.y-rect.top)*canvas.height/rect.height),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    return [...pixel];
  },
  inspect(){
    return {mounts,renders,disposed,selected:selected.id,lastPick,geometryDisposals,
      ids:[...original.keys()],unchanged:!disposed&&[...original].every(([id,o])=>
        view.objects.get(id)===o.object&&view.objects.get(id).geometry===o.geometry),
      liveObjects:view?.objects.size??0};
  },
  dispose(){
    if(disposed)return;
    disposed=true;access.abort();observer?.disconnect();view?.dispose();original.clear();
    canvas.hidden=true;
  },
};
