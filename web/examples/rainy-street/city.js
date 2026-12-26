import * as T from 'three';

// Metres, storefronts facing local +Z, street level 0.13 m.
// All instances of the same model and finish share one draw call.
export function city() {
  const root = new T.Group();
  root.name = 'Rue des Arcades';
  let state=507193;
  const rand=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  const pick=a=>a[Math.floor(rand()*a.length)];
  const cube=new T.BoxGeometry(), quad=new T.PlaneGeometry();
  const post=new T.CylinderGeometry(.5,.5,1,10);
  const ball=new T.SphereGeometry(.5,10,8);
  const bottle=new T.LatheGeometry([[.001,0],[.45,0],[.49,.018],[.49,.67],[.46,.72],[.24,.806],[.195,.86],[.195,.96],[.216,.97],[.216,1],[0,1]].map(([x,y])=>new T.Vector2(x,y)),10);
  const plain=(roughness=.85,metalness=0,extra={})=>new T.MeshStandardMaterial({roughness,metalness,...extra});
  const light=(k=1,map)=>new T.MeshBasicMaterial({color:new T.Color().setScalar(k),map:map||null});
  const masonry=plain(), painted=plain(.46,.22), metal=plain(.31,.67), wood=plain(.55,.02);
  const lamps=light(5.5), lightbox=light(2.4), dim=light(.26), foil=plain(.27,.38,{emissive:0x311603});
  const envGlass=plain(.26,.55,{envMapIntensity:.30});
  const batches=new Map(), origin=new T.Matrix4(), local=new T.Matrix4();
  const shift=new T.Vector3(), scale=new T.Vector3(), rot=new T.Quaternion(), euler=new T.Euler();
  function add(shape,mat,color,x,y,z,w,h,d=1,rx=0,ry=0,rz=0){
    const key=shape.id+':'+mat.id;
    let group=batches.get(key);
    if(!group)batches.set(key,group={shape,mat,items:[]});
    local.compose(shift.set(x,y,z),rot.setFromEuler(euler.set(rx,ry,rz)),scale.set(w,h,d));
    group.items.push([new T.Matrix4().multiplyMatrices(origin,local),new T.Color(color)]);
  }
  const box=(...args)=>add(cube,...args), panel=(...args)=>add(quad,...args);
  const texture=(w,h,draw)=>{
    const canvas=document.createElement('canvas');
    canvas.width=w;canvas.height=h;
    const c=canvas.getContext('2d'); draw(c,w,h);
    const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=4;
    return tex;
  };
  function rect(c,col,x,y,w,h){c.fillStyle=col;c.fillRect(x,y,w,h)}
  function gradient(c,x,y,x2,y2,cols){
    const g=c.createLinearGradient(x,y,x2,y2);
    cols.forEach((v,i)=>g.addColorStop(i/(cols.length-1),v));
    return g;
  }
  // Keep the material noise independent of the scene layout.
  let salt=177;
  const jitter=()=>((salt=Math.imul(salt,48271)>>>0)/4294967296);
  const paneTexture=texture(256,512,(c,w,h)=>{
    rect(c,gradient(c,0,0,w,0,['#928f81e0','#c7c5c483','#cccccca1','#ecececad','#cfcfcd9b','#615745b2']),0,0,w,h);
    for(let i=0;i<1900;i++){
      const x=w*jitter(),y=h*jitter();
      rect(c,'rgba(250,238,215,'+(.03+jitter()*.18)+')',x,y,jitter()*1.5,i%9===1?jitter()*41:2);
    }
    rect(c,gradient(c,0,0,0,h,['#9b79511e','#ffefcc02','#ddbe9600','#98714b69']),0,0,w,h);
  });
  const reflection=plain(.19,.62,{map:paneTexture,transparent:true,opacity:.32,depthWrite:false,envMapIntensity:2.7});
  const smoked=plain(.17,.56,{envMapIntensity:2.3,emissive:0xffffff,
    emissiveMap:texture(128,192,(c,w,h)=>{
      rect(c,gradient(c,0,0,w,0,['#2d1106','#080708','#1f1211','#110606','#602508','#1a0d05','#120c00','#3d1807']),0,0,w,h);
      for(const x of [6,21,62,81,122]){
        rect(c,gradient(c,0,0,0,h,['#ffc5701f','#ffd98c8a','#ffdca523','#c48b2500']),x,34,2,155);
      }
    })});
  const paper=light(.51,texture(128,96,(c,w,h)=>{
    rect(c,gradient(c,0,0,w,0,['#7b6250','#fffaf2','#cdc0aa','#706558','#ded8cc','#fff7ec','#7b6250']),0,0,w,h);
    for(const x of [0,64]){
      for(const y of [5,13,58,65,84,89])rect(c,'#30160f9d',x+8,y,48,3);
      c.fillStyle='#622617';c.beginPath();c.arc(x+32,36,13,0,Math.PI*2);c.fill();
    }
  }));
  // Interior back walls sit behind the real counters and door frames.
  const restaurant=light(1.05,texture(384,448,(c,w,h)=>{
    rect(c,gradient(c,0,0,0,h,['#150d07','#965a2d','#ba7138','#6a3616','#24120e','#1a0c09']),0,0,w,h);
    for(const y of [112,166,220,274]){
      rect(c,'#ffd57d',0,y,w,3);
      rect(c,'#2f1507',0,y+3,w,9);
      for(let x=6;x<376;x+=12+jitter()*6){
        const height=15+jitter()*15;
        const dark=jitter()>.36?'#31170d':'#3e2e15';
        rect(c,dark,x,y-height,9,height);
        rect(c,dark,x+3,y-height-9,3,9);
        rect(c,'#ffe9b284',x+1,y-height+6,7,8);
      }
    }
    for(let i=0;i<2;i++){
      const x=86+i*188,y=96;
      const glow=c.createRadialGradient(x,y,0,x,y,109);
      glow.addColorStop(0,'#fff6b8');glow.addColorStop(.26,'#ffcc6bb0');glow.addColorStop(1,'#ff781200');
      rect(c,glow,0,0,w,h);
    }
    // Dark oak mirror and the actual counter fixtures break up long shelves.
    c.fillStyle='#32190e';c.beginPath();c.ellipse(177,149,65,101,0,0,Math.PI*2);c.fill();
    c.strokeStyle='#bd8549';c.lineWidth=7;c.stroke();
    c.fillStyle=gradient(c,138,84,219,192,['#2d1f1b','#a17955','#594333','#342519']);
    c.beginPath();c.ellipse(177,149,57,92,0,0,Math.PI*2);c.fill();
    for(let i=0;i<5;i++){
      const x=136+17*i;
      rect(c,'#1c181883',x,99+4*Math.sin(i),4,99);
      rect(c,'#f3d9a85d',x+2,112+8*Math.sin(i),2,85);
    }
    for(const x of [25,317]) {
      rect(c,'#38241b',x,184,47,114);
      rect(c,'#b7a99a',x+3,192,42,37);
      for(let j=0;j<3;j++)rect(c,'#5b402c',x+9+j*10,232,4,22);
      rect(c,'#e1c08b',x+6,258,37,8);
      rect(c,'#b3905e',x+7,279,32,14);
    }
    for(const x of [95,256]){
      rect(c,'#69411e',x,240,7,59);rect(c,'#ebcc8d',x+1,242,2,56);
      rect(c,'#2f1e13',x-11,231,28,12);rect(c,'#bd8844',x-9,232,21,6);
      rect(c,'#edc683',x-7,294,19,5);
    }
    rect(c,gradient(c,0,0,w,0,['#220f08a4','#251f1200','#140f0300','#32160bae']),0,0,w,h);
    rect(c,'#25160e',0,304,w,144);
    rect(c,'#d49156',0,299,w,5);
    for(let x=0;x<w;x+=9)rect(c,'#72431c',x,307,3,140);
    for(let y=0;y<69;y+=7)rect(c,'#29170c9e',0,y,w,4);
  }));
  const shutters=light(.32,texture(160,512,(c,w,h)=>{
    rect(c,gradient(c,0,0,w,0,['#16191d','#827469','#454647','#514f49','#726350','#131417']),0,0,w,h);
    for(let i=0;i<h;i+=9){
      rect(c,'#100d0ae7',0,i,w,2);
      rect(c,'#d1b4976f',0,i+2,w,1);
    }
    rect(c,'#443424',0,504,w,8);
  }));
  // Spalled limestone and moulding shadows.
  const stone=plain(.85,0,{map:texture(512,512,c=>{
    rect(c,gradient(c,0,0,0,512,['#645f54','#bbb7b0','#eee9e2','#f4f3f1','#f2f0ed','#e1dfdc','#bab5b2']),0,0,512,512);
    for(let i=0;i<2400;i++){
      const a=rand()*.045;
      rect(c,'rgba(61,56,48,'+a+')',rand()*512,rand()*512,rand()*5+.2,rand()*100+1);
    }
    for(let i=0;i<6;i++) {
      const y=Math.floor(i*512/6);
      rect(c,'#49433555',0,y,512,2);rect(c,'#ffffff90',0,y+2,512,2);
      for(let x=i%2*65;x<511;x+=158) rect(c,'#45372942',x,y,1,85);
    }
    // Water marks below cornices. The concentrated stains follow the joints.
    for(let i=0;i<18;i++){
      const x=(i*173)%512,y=85*(i%4);
      const mark=gradient(c,x,y,x,y+47+i*3,['#37241545','#36251600']);
      rect(c,mark,x,y+3,4+i%6,99);
      rect(c,mark,x+12,y+4,1.5,91);
    }
    const p=c.getImageData(0,0,512,512),d=p.data;
    for(let i=0;i<d.length;i+=4){const n=rand()*27-14; d[i]+=n;d[i+1]+=n;d[i+2]+=n}
    c.putImageData(p,0,0);
  })});
  // Three bays form one repeating strip. The window reveals and drips are
  // baked into the stone at their true spacing instead of stretching courses
  // across a complete 14-metre block.
  const dressedStone=plain(.91,0,{map:texture(1152,592,(c,w,h)=>{
    rect(c,gradient(c,0,0,0,h,['#504840','#928a7b','#d5d1c6','#eeeae2','#f1efe7','#e8e4de','#bab2a6']),0,0,w,h);
    for(let i=0;i<9;i++){
      const y=i*66;
      for(let x=(i%2?34:-67);x<w;x+=192){
        rect(c,jitter()>.5?'#5c452812':'#efe2ad1a',x,y,191,65);
        rect(c,'#63513d6a',x,y,2,66);
        rect(c,'#fffce660',x+2,y,1,66);
      }
      rect(c,'#56402d66',0,y,w,2);
      rect(c,'#fef5d594',0,y+2,w,2);
    }
    for(const mid of [192,576,960]){
      // Local ambient shadow under the sill, projecting head and jambs.
      c.shadowColor='#211a13e0';c.shadowBlur=22;
      rect(c,'#665b53',mid-115,164,230,392);
      c.shadowBlur=0;
      rect(c,gradient(c,0,161,0,241,['#261e14a0','#332b1800']),mid-145,161,290,80);
      rect(c,gradient(c,0,553,0,588,['#291f18b0','#37261903']),mid-133,553,266,35);
      for(const side of [-1,1])for(let i=0;i<49;i++){
        const x=mid+side*(111+jitter()*42),y=162+jitter()*22;
        const tint=gradient(c,x,y,x,y+34+jitter()*297,['#291b1430','#4a321200']);
        rect(c,tint,x,y,jitter()*6,321);
      }
    }
    for(let i=0;i<6100;i++){
      const x=jitter()*w,y=jitter()*h;
      rect(c,'rgba(61,56,48,'+jitter()*.046+')',x,y,jitter()*5+.2,jitter()*100+1);
    }
    const p=c.getImageData(0,0,w,h),d=p.data;
    for(let i=0;i<d.length;i+=4){const n=jitter()*24-12;d[i]+=n;d[i+1]+=n;d[i+2]+=n}
    c.putImageData(p,0,0);
  })});
  dressedStone.map.wrapS=T.RepeatWrapping;
  dressedStone.map.repeat.x=2;
  const railing=plain(.45,.6,{alphaTest:.43,side:T.DoubleSide,map:texture(512,224,(c,w,h)=>{
    c.strokeStyle='#ffffff';c.lineWidth=5;
    for(let i=0;i<8;i++){
      const x=32+i*64;
      rect(c,'#fff',x-3,0,6,h);
      for(const s of [-1,1]){
        c.beginPath();c.moveTo(x,18);
        c.bezierCurveTo(x+65*s,60,x-15*s,135,x+17*s,198);
        c.bezierCurveTo(x+42*s,182,x+29*s,154,x+14*s,171);c.stroke();
        c.beginPath();c.arc(x+14*s,61,11,0,Math.PI*2);c.stroke();
      }
    }
    for(const y of [0,18,190,212])rect(c,'white',0,y,w,7);
  })});
  const windows=Array.from({length:5},(_,i)=>light(1,texture(128,256,(c,w,h)=>{
    rect(c,'#6e3f22',0,0,w,h);
    for(let j=0;j<14;j++)rect(c,pick(['#7c552e','#965e39','#704a38','#593622']),rand()*w,rand()*h,rand()*28,rand()*h);
    rect(c,gradient(c,0,0,0,h,['#f9c881bc','#f9b6798c','#84533164','#170c1292']),0,0,w,h);
    const blob=c.createRadialGradient(64,85,1,64,85,69);
    blob.addColorStop(0,'#ffdea4');blob.addColorStop(1,'#ffdfa300');
    rect(c,blob,0,0,w,h);
    for(let x=0;x<w;x+=2)if(i<2||Math.abs(x-60)>32)
      rect(c,'rgba(57,21,5,'+(.35+.25*Math.sin(x*.45))+')',x,0,3,h);
    if(i===2)for(let y=0;y<180;y+=7)rect(c,'#1b140dbf',0,y,w,4);
    if(i===3)rect(c,'#321a11',0,0,w,124);
    rect(c,gradient(c,0,0,w,0,['#220e08ac','#37200a16','#37200a09','#391b0f95']),0,0,w,h);
  })));
  // Apartment interiors share the window batch. Light falls towards the
  // window from a pendant in the room and catches the folds of a sheer.
  const apartment=[false,true].map(cool=>light(1,texture(240,416,(c,w,h)=>{
    const light=cool?'#99aec3':'#ffce87', wall=cool?'#384150':'#b67643';
    rect(c,gradient(c,0,0,0,h,['#2d2521',wall,wall,'#3b281b','#100f14']),0,0,w,h);
    rect(c,'#301910aa',0,79,w,8);
    rect(c,'#f3d9b786',0,72,w,7);
    const x=cool?168:83;
    const pool=c.createRadialGradient(x,146,5,x,146,131);
    pool.addColorStop(0,light);pool.addColorStop(.31,light+'bb');pool.addColorStop(1,light+'00');
    rect(c,pool,0,0,w,h);
    if(!cool){
      rect(c,'#542c15',x,0,3,121);
      c.fillStyle='#ffeed6';c.beginPath();c.ellipse(x,136,35,22,0,Math.PI,0);c.fill();
      rect(c,'#fffae7',x-31,136,62,7);
    }
    rect(c,'#211d19',145,171,76,88);rect(c,'#cd995d',149,175,68,80);
    rect(c,'#625453',155,183,56,64);
    rect(c,'#1c130e',120,296,128,120);
    for(let i=0;i<2;i++){
      const left=i===0?0:188;
      for(let j=0;j<52;j++){
        const end=(i===0?6:-4)*Math.sin(j*.14);
        rect(c,'rgba(61,42,19,'+(.47+.25*Math.sin(j*.33))+')',left+j,0,2,h);
        rect(c,'#e5b07a13',left+j+end,0,.9,h);
      }
    }
    rect(c,gradient(c,0,0,w,0,['#191013db','#3a2a1700','#26172c00','#201923c9']),0,0,w,h);
  })));
  const foliage=light(.28,texture(384,240,(c,w,h)=>{
    // Tapered stems, trailing leaves and a few spent flowers.
    for(let i=0;i<27;i++){
      const x=w*(.15+.7*jitter()),y=137,dx=(jitter()-.5)*122,dy=-30-93*jitter();
      c.strokeStyle='#31362c';c.lineWidth=2;
      c.beginPath();c.moveTo(x,y);c.quadraticCurveTo(x,y+dy,x+dx,y+dy*.64);c.stroke();
      for(let j=0;j<9;j++){
        c.fillStyle=['#192619','#415331','#65734a','#252b1b','#485d3c'][Math.floor(jitter()*5)];
        if(j===8&&i%3===0)c.fillStyle='#9e3930';
        c.beginPath();c.ellipse(x+dx+(jitter()-.5)*44,y+dy*.65+(jitter()-.5)*52,
          6+jitter()*9,5+jitter()*3,jitter()*3.14,0,Math.PI*2);c.fill();
      }
    }
    for(let i=0;i<68;i++){
      c.fillStyle=i%3?'#192819':'#47542f';
      c.beginPath();c.ellipse(39+i*4.48,127+Math.sin(i*.22)*28+jitter()*35,8,17,i*.37,0,Math.PI*2);c.fill();
    }
  }));
  foliage.alphaTest=.46;foliage.side=T.DoubleSide;
  const display=Array.from({length:3},(_,k)=>light(.87,texture(512,512,(c,w,h)=>{
    const pal=[['#572910','#ffbc65','#c16425'],['#372f29','#faddae','#ac7951'],['#202328','#a8c9da','#506578']][k];
    const bands=k===0?4:1;
    for(let i=0;i<bands;i++){
      const y=i*h/bands;
      rect(c,gradient(c,0,y,0,y+h/bands,[pal[0],pal[1],pal[1],pal[2],pal[0]]),0,y,w,h/bands);
    }
    for(let x=0;x<w;x+=40){
      rect(c,'#1005010e',x,0,3,h);
      for(let j=0;j<4;j++)rect(c,'#2d100420',x,rand()*h,30,rand()*70);
    }
    if(k===0)for(let row=0;row<4;row++){
      // Pool the light behind each row rather than illuminating the whole glass.
      for(let j=0;j<3;j++){
        const x=72+182*j+15*Math.cos(6*j+row),y=128*row+39;
        const lamp=c.createRadialGradient(x,y,0,x,y,93);
        lamp.addColorStop(0,'#fff5bccc');lamp.addColorStop(.58,'#ffb8604d');lamp.addColorStop(1,'#e4863e00');
        rect(c,lamp,0,row*128,w,125);
      }
    }
    rect(c,gradient(c,0,0,w,0,['#14090694','#14062312','#19110f00','#14062312','#14090694']),0,0,w,h);
  })));
  const fonts=['V I N S','B R A S S E R I E','GALERIE','HÔTEL  RÉGENCE','DELPHINE','CAFÉ DES ARTS','ATELIER  N° 7','PHARMACIE'];
  const colors=[0x302320,0x651e19,0x10232a,0x283335,0x303133,0x112f2c,0x3c3128,0x233d34];
  const sign=fonts.map((name,i)=>light(i===0?3.5:1.39,texture(i===0?420:768,96,(c,w,h)=>{
    const bg=['#171110','#38140d','#101922','#1f2420','#201e23','#15211c','#241b10','#14291d'][i];
    rect(c,bg,0,0,w,h);
    rect(c,'#8e7245',0,3,w,1);rect(c,'#8e7245',0,h-4,w,1);
    c.textAlign='center';c.textBaseline='middle';
    c.font=(i===0?'bold 86px ':'bold 51px ')+(i%3===0?'Georgia,serif':'Arial,sans-serif');
    c.fillStyle=i===7?'#6bd69a':i===2?'#c9e6ff':'#ffe6b6';
    c.shadowColor=c.fillStyle;c.shadowBlur=6;
    c.fillText(name,w/2,h/2+4,w-62);
  })));
  const ad=light(1.95,texture(256,422,(c,w,h)=>{
    rect(c,gradient(c,0,0,0,h,['#33496a','#96c0d8','#bfdde8','#4b7388','#182635']),0,0,w,h);
    for(let j=0;j<12;j++){
      c.fillStyle='rgba(15,35,66,.28)';c.beginPath();c.moveTo(rand()*w-110,370);
      c.lineTo(rand()*w,135+rand()*120);c.lineTo(w+100,370);c.fill();
    }
    c.fillStyle='#fffbec';c.textAlign='center';c.font='bold 34px Georgia,serif';c.fillText('ALPES',w/2,80);
    c.font='14px sans-serif';c.fillText('LES SOMMETS',w/2,102);c.fillText('HAUTE SAVOIE',w/2,391);
  }));
  // Pale stone entry and recessed doors beside the wine merchant.
  const limestone=plain(.78,0,{map:stone.map,emissive:0x493622,emissiveMap:stone.map});
  const lobby=light(.92,texture(384,448,(c,w,h)=>{
    rect(c,gradient(c,0,0,0,h,['#311708','#d59e5f','#c39365','#a77146','#3a1c0c']),0,0,w,h);
    for(let i=0;i<3;i++){
      const x=64+128*i;
      const halo=c.createRadialGradient(x,60,8,x,60,124);
      halo.addColorStop(0,'#fff8cd');halo.addColorStop(.24,'#ffe19dad');halo.addColorStop(1,'#ffb14e00');
      rect(c,halo,0,0,w,h);
    }
    for(let i=0;i<14;i++){
      rect(c,'#30180722',i*29,104,2,h);
      rect(c,'#fff2b41d',i*29+4,108,5,h);
    }
    rect(c,'#3a1f113c',0,323,w,4);rect(c,'#49251186',0,390,w,58);
  }));
  const ashlar=light(.235,texture(384,512,(c,w,h)=>{
    rect(c,gradient(c,0,0,w,h*.12,['#79614b','#d5b07d','#b59976','#a39790','#6f6761']),0,0,w,h);
    rect(c,gradient(c,0,0,0,h,['#2d2117c7','#4e341809','#3a2a1700','#34261942','#1c1919da']),0,0,w,h);
    for(let i=0;i<8;i++){
      const y=i*74;
      rect(c,'#472e2390',0,y,w,2);
      rect(c,'#ffe8c682',0,y+2,w,2);
      rect(c,'#5a443885',i%2===0?122:284,y,1.8,73);
      rect(c,'#4e372813',jitter()*w,y+4,96,69);
    }
    for(let i=0;i<1460;i++){
      const x=jitter()*w,y=jitter()*h;
      const tone=jitter()>.3?'#43331e08':'#fbe7be0a';
      rect(c,tone,x,y,jitter()*8,jitter()*71);
    }
    c.shadowBlur=34;c.shadowOffsetY=10;c.shadowColor='#221409d1';
    rect(c,'#623d22',84,115,53,45);
    rect(c,'#583f2b',119,229,37,77);
    c.shadowBlur=0;
    for(let i=0;i<370;i++){
      const x=356+jitter()*30,y=jitter()*h;
      rect(c,'#2a231c10',x,y,jitter()*17,jitter()*83);
    }
    const p=c.getImageData(0,0,w,h),d=p.data;
    for(let i=0;i<d.length;i+=4){const n=jitter()*38-18;d[i]+=n;d[i+1]+=n;d[i+2]+=n}
    c.putImageData(p,0,0);
  }));
  const plaque=light(.61,texture(196,156,(c,w,h)=>{
    rect(c,'#102340',0,0,w,h);
    c.lineWidth=4;c.strokeStyle='#e2d9c9';c.strokeRect(7,7,w-14,h-14);
    c.font='bold 112px Georgia,serif';c.textAlign='center';c.fillStyle='#efe8d9';c.fillText('24',w/2,115,147);
    for(const x of [17,w-17])for(const y of [17,h-17])rect(c,'#89775c',x-3,y-3,6,6);
  }));
  const slate=light(.53,texture(348,480,(c,w,h)=>{
    rect(c,gradient(c,0,0,w,h,['#262828','#121415','#26231f']),0,0,w,h);
    for(let i=0;i<850;i++)rect(c,'#bdb4a607',jitter()*w,jitter()*h,jitter()*70,2);
    c.textAlign='center';c.font='italic 49px Georgia,serif';c.fillStyle='#f9e4b7';
    c.fillText('La sélection',w/2,67,w-27);
    rect(c,'#fff2c7',27,87,w-54,2);
    for(const [i,name] of ['Sancerre','Saint-Émilion','Chablis'].entries()){
      c.fillStyle='#e0dbcc';c.font='italic 38px Georgia,serif';c.fillText(name,w/2,153+92*i);
      c.fillStyle='#cbac79';c.font='24px Georgia,serif';
      c.fillText(['Loire   /   2022','Bordeaux   /   2019','Bourgogne   /   2023'][i],w/2,186+92*i);
    }
    rect(c,'#fff2c7',90,403,w-180,2);
    c.font='19px sans-serif';c.fillText('C A V E   •   D É G U S T A T I O N',w/2,449,w-49);
  }));
  function portal(x,w,doors){
    box(limestone,0xd7b893,x,3.54,-.185,w,.99,.677);
    if(!doors){
      box(limestone,0xc6ac8a,x,1.52,-.185,w,3.04,.677);
      box(masonry,0x554539,x,.31,.16,w,.42,.092);
      panel(ashlar,0xffffff,x,1.78,.155,w,2.52);
      const at=x-w*.21;
      box(metal,0x17304c,at,2.36,.17,.335,.245,.031);
      panel(plaque,0xfffbea,at,2.36,.187,.326,.237);
      box(metal,0x544532,at+.154,1.73,.177,.223,.384,.047);
      box(metal,0xd4b679,at+.154,1.73,.201,.21,.367,.009);
      for(let j=0;j<7;j++){
        box(wood,0x32281b,at+.154,1.879-j*.011,.209,.129,.006,.003);
        box(metal,0x393834,at+.081+j*.024,1.608,.21,.012,.014,.006);
      }
      for(let j=0;j<3;j++)box(dim,0x9e977e,at+.136,1.773-j*.045,.209,.112,.029,.006);
      box(lightbox,0xb97238,at+.216,1.772,.209,.015,.013,.009);
      // The pavement sign is an A-frame. Its feet remain within the shop recess.
      const ax=x-w*.34;
      box(wood,0x5c3922,ax,.786,.424,.635,.87,.039,-.124);
      panel(slate,0xffffff,ax,.786,.446,.559,.794,1,-.124);
      for(const side of [-1,1]){
        const end=ax+.299*side;
        box(wood,0x70472c,end,.677,.436,.044,1.102,.045,-.124);
        box(wood,0x5a3820,end,.677,.313,.044,1.102,.045,.112);
        box(foil,0xb78549,end,.685,.368,.013,.014,.126);
      }
      return;
    }
    const span=w-.95;
    for(const s of [-1,1]){
      box(limestone,0xe2ceb3,x+s*(w*.5-.236),1.52,-.185,.477,3.04,.677);
      box(masonry,0x675341,x+s*(w*.5-.236),.31,.16,.47,.42,.092);
      box(metal,0x392217,x+s*span*.5,1.52,.012,.097,3.04,.324);
      box(foil,0xa37b45,x+s*.087,1.31,-.034,.022,.51,.034);
    }
    box(wood,0x432d1b,x,2.88,.006,span,.34,.29);
    panel(lobby,0xffffff,x,1.45,-.453,span+.11,2.69);
    panel(reflection,0xa59684,x,1.45,-.132,span,2.69);
    box(metal,0x31271e,x,1.46,-.101,.054,2.67,.074);
    box(wood,0x362517,x,.256,-.091,span,.26,.12);
    box(wood,0x382a1b,x,2.203,-.09,span,.043,.076);
    for(const dir of [-1,0,1]){
      const at=x+dir*span*.317;
      add(ball,lamps,0xffd38d,at,2.432,-.052,.216,.224,.216);
      add(post,metal,0x604432,at,2.63,-.052,.042,.216,.042);
    }
  }
  const hotel=light(1.7,texture(132,672,(c,w,h)=>{
    rect(c,'#1a1814',0,0,w,h);
    c.strokeStyle='#a7885d';c.lineWidth=3;c.strokeRect(5,5,w-10,h-10);
    c.font='85px Georgia,serif';c.textAlign='center';c.fillStyle='#ffdaa0';
    c.shadowColor='#ef9129';c.shadowBlur=15;
    Array.from('HÔTEL').forEach((a,i)=>c.fillText(a,w/2,112+i*119));
    c.font='17px sans-serif';c.fillText('★  ★  ★',w/2,638);
  }));
  function bladeSign(x,id,side){
    const face=Math.sign(side);
    const y=id===3?3.43:2.99;
    for(const h of [-.48,.48])box(metal,0x443832,x,y+h,.55,.067,.068,.994);
    if(id===3){
      box(metal,0x483e2f,x,y,1.05,.23,2.52,.535);
      panel(hotel,0xffffff,x+.119*face,y,1.05,.504,2.43,1,0,face*Math.PI*.5);
    }else{
      for(const [w,h] of [[.33,1.06],[1.06,.33]]){
        box(metal,0x283927,x,y,.862,.201,h,w);
        box(lightbox,0x50c18b,x+face*.108,y,.862,.023,h-.101,w-.101);
        box(dim,0x286347,x+face*.13,y,.862,.026,h-.185,w-.185);
      }
    }
  }
  function shop(x,w,id,close){
    if(id===8||id===9){portal(x,w,id===8);return}
    const frame=colors[id], wine=id===0, cafe=[1,3,5].includes(id), base=.15;
    const pane=wine?2:Math.max(2,Math.round(w/2.12));
    const dx=(w-.42)/pane;
    const grade=wine?0:cafe||id===4||id===6?1:2;
    box(wood,frame,x,.335,.06,w,.37,.31);
    box(wood,frame,x,3.54,.02,w,.74,.36);
    box(painted,0x161317,x,3.97,.11,w+.08,.105,.52);
    box(foil,0xa88753,x,3.92,.378,w+.03,.02,.025);
    const side=origin.elements[12],depth=origin.elements[14];
    if(depth===-31&&id===3)bladeSign(x-.86,id,side);
    if(depth===-45&&side<0&&id===7)bladeSign(x+.51,id,side);
    const open=wine||id===1||id===3||id===5||depth>-20;
    const signed=depth>-38||id===7&&depth===-45;
    if(signed)panel(sign[id],open?0xffffff:0x9a8d7e,x,wine?3.46:3.54,.215,Math.min(w-.14,wine?3.35:5.3),wine?.60:.68);
    if(wine){
      box(wood,0x211810,x,.181,.045,w,.111,.434);
      box(foil,0xb67c34,x,3.165,.173,w,.028,.117);
      box(foil,0xb67c34,x,3.884,.194,w,.018,.079);
    }
    for(let i=0;i<=pane;i++){
      const mid=x-w*.5+.21+dx*i;
      box(wood,frame,mid,1.79,.075,i===0||i===pane?.34:.084,3.32,.166);
      if(close)box(foil,0x705a3d,mid+.019,1.81,.17,.011,3.09,.025);
      if(i===pane)continue;
      const center=mid+dx/2, door=!wine&&i===Math.floor(pane/2);
      const b=door?base:.51;
      const tint=.89+.19*Math.sin(2.3*i+x*7+id+origin.elements[14]);
      const br=tint*(door?.66:wine?4.1:close?1.66:.84);
      const backing=!open&&i%2===0?shutters:cafe?(i%2===1&&id===3?lobby:restaurant):display[grade];
      panel(backing,new T.Color(br,br,br),center,(b+3.26)/2,wine?-.327:close?-.328:-.044,dx+.03,3.26-b);
      if(door){
        box(metal,0x9f8461,center+dx*.32,1.21,.19,.04,.68,.056);
        box(wood,frame,center,.26,.07,dx,.25,.19);
        box(wood,frame,center,2.48,.036,dx,.095,.15);
        box(wood,frame,center,.9,.025,dx,.04,.126);
        if(close){
          box(foil,0x7d5f32,center,2.44,.115,dx-.11,.012,.013);
          box(wood,frame,center,1.22,.075,.052,2.13,.124);
          box(dim,0xe6d5aa,center-.17,1.54,.144,.171,.229,.013);
          for(let k=0;k<4;k++)box(wood,frame,center-.17,1.61-k*.035,.156,.121,.011,.01);
        }
      }else if(wine&&close){
        for(let j=0;j<4;j++){
          const bottom=.52+j*.663;
          box(wood,0x4b3624,center,bottom,-.34,dx,.058,.64);
          box(wood,0x462e19,mid,bottom+.339,-.146,.074,.618,.328);
          box(foil,0x9c6a37,center,bottom+.01,-.015,dx,.025,.035);
          box(lightbox,0xffbb60,center,bottom+.623,-.237,dx-.11,.029,.045);
          box(dim,0xe2a156,center,bottom+.055,-.004,dx-.07,.012,.043);
          const n=5+Math.floor(rand()*3);
          for(let k=0;k<n;k++){
            const cx=mid+.15+(dx-.30)*k/(n-1)+rand()*.023;
            const h=.276+.119*rand(),ww=.082+.033*rand(),z=-.111-rand()*.087;
            const glass=pick([0x171513,0x172017,0x4c2012,0x222518,0x352509]);
            const label=pick([0xe3c892,0xffeed9,0xc39961,0x6a2a12]);
            const cap=pick([0x4a1411,0x946028,0x322522]);
            if((3*j+k+5*i)%13===0){
              box(wood,0x98622e,cx,bottom+.161,z,ww*1.32,.267,.16);
              box(dim,0xedc482,cx,bottom+.179,z+.083,ww,.093,.003);
              continue;
            }
            add(bottle,smoked,glass,cx,bottom+.037,z,ww,h,ww);
            add(post,paper,label,cx,bottom+h*.425,z,ww*1.04,h*.31,ww*1.04);
            add(post,foil,cap,cx,bottom+h*.956,z,ww*.445,.052,ww*.445);
            box(dim,0xffdda1,cx+ww*.25,bottom+.076+h*.458,z+ww*.418,.005,h*.13,.005);
            if((k+j)%3===1)box(dim,0xffe6c8,cx,bottom+.019,.015,.076,.045,.009);
            if((i*3+k+j)%4===1)add(bottle,smoked,0x693515,cx+.072,bottom+.038,z-.108,ww,.45,ww);
          }
        }
      } else if(cafe||id===4) {
        box(wood,0x442619,center,1.08,-.32,dx,.1,.49);
        box(wood,frame,center,2.68,.04,dx,.064,.17);
        const pendantHeight=2.34+.227*Math.sin(i+side+depth);
        if(cafe&&open){
          add(post,metal,0x272221,center,(3.2+pendantHeight)*.5,-.141,.014,3.2-pendantHeight,.014);
          add(ball,lamps,0xffc778,center,pendantHeight,-.141,.21,.206,.21);
          add(post,metal,0x644226,center,pendantHeight+.118,-.141,.09,.062,.09);
        }
        box(wood,0x4a322d,center,.71,-.35,dx,.68,.34);
        if(close)for(let j=0;j<4;j++){
          const px=center+(rand()-.5)*dx*.71;
          add(post,dim,0xf5c591,px,1.22,-.27,.092,.225,.092);
        }
      }else if(i===0&&close)panel(ad,0xffffff,center,1.74,-.034,Math.min(dx-.13,1.5),2.29);
      if(close)panel(reflection,0x82909e,center,(b+3.2)*.5,.098,dx-.055,3.2-b);
    }
    if(id===1||id===5||id===4){
      box(wood,frame,x,3.09,.69,w,.088,1.09,.36);
      box(wood,frame,x,2.79,1.2,w,.26,.062);
      box(dim,0xb38a5b,x,2.702,1.236,w,.025,.02);
      box(dim,0xffbd73,x,2.87,.98,w-.18,.032,.044);
    }
  }
  function block(cx,cz,angle,width,shops,detail=2) {
    origin.makeRotationY(angle).setPosition(cx,0,cz);
    const floors=detail===0?4:5, floorHeight=3.26+rand()*.28, height=4.3+floorHeight*floors;
    const base=pick([0xb89c7f,0x948677,0x9d816c,0x968e7c,0x91786a,0x787777]);
    const stucco=new T.Color(base), rim=stucco.clone().multiplyScalar(1.34);
    const back=stucco.clone().multiplyScalar(.69);
    const frames=pick([0x453731,0x423e37,0x524739,0x656053,0x231e21]);
    const n=Math.max(2,Math.round(width/(detail===0?3.07:2.28)));
    const step=width/n,win=1.16+rand()*.24;
    const balustrade=rand()<.52;
    const course=(y,h,d,col)=>box(masonry,col,0,y,d*.5-.045,width+.016,h,d);
    box(masonry,back,0,height*.5,-4.75,width-1.6,height,7.88);
    box(masonry,base,0,4.24,-.35,width,.58,1.);
    for(const s of [-1,1]){
      const x=s*(width-.44)*.5;
      box(stone,stucco,x,2.1,-.19,.47,4.,.84);
      box(masonry,back,x,.35,.19,.56,.45,.28);
      box(masonry,rim,x,3.98,.11,.63,.24,.31);
    }
    let from=-width/2+.427;
    const room=width-.854;
    for(const [id,p] of shops){
      shop(from+room*p*.5,room*p,id,detail===2);
      from+=room*p;
    }
    course(4.05,.12,.32,back);
    course(4.23,.13,.43,rim);
    course(4.31,.068,.51,stucco);
    course(4.39,.10,.29,back);
    for(let i=0;i<floors;i++){
      const level=4.46+floorHeight*i;
      const fh=floorHeight;
      const tall=fh-(i===0?1.00:1.26);
      // Neighbouring lots have different piano nobile heights. Their iron
      // balconies do not form one uninterrupted line the full length of the street.
      const primary=angle===0&&cx<0?1:cz===-45?1:0;
      const balcony=detail>0&&(i===primary||(i===3&&balustrade));
      const mid=level+.21+tall*.5;
      const deep=detail===2||detail===1&&i<2;
      const stained=stucco.clone().multiplyScalar(.73+.32*jitter());
      box(n===6?dressedStone:stone,stained,0,level+fh*.5,-.4,width,fh,.81);
      box(masonry,back,0,level+.08,.032,width,.063,.065);
      if(detail>0)box(masonry,rim,0,level+.17,.077,width,.095,.16);
      for(let j=0;j<n;j++){
        const x=-width*.5+step*(j+.5);
        const inside=rand();
        const mullion=inside<.18?0x351b0b:frames;
        const tint=inside<.18 ? (.15+.91*rand()**2) : (.22+.38*rand());
        const lit=inside<.18;
        let roomLight=lit?pick(windows):null;
        let levelLight=tint;
        const corner=cz===-24&&angle===0;
        if(corner&&cx<0&&j===4&&i===0){roomLight=apartment[0];levelLight=.58;}
        if(corner&&cx>0&&j===0&&i===0){roomLight=windows[1];levelLight=.42;}
        if(cz===-31&&angle!==0&&i===0&&j===1){roomLight=apartment[cx>0?0:1];levelLight=.52;}
        if(cz===-31&&angle!==0&&i===1&&j===3){roomLight=apartment[0];levelLight=.32;}
        if(cz===-45&&i===0&&j===1){roomLight=windows[2];levelLight=.38;}
        const glassTone=new T.Color(jitter()<.5?0x283241:0x443832).multiplyScalar(tint);
        panel(roomLight||envGlass,roomLight?new T.Color(levelLight,levelLight,levelLight):glassTone,
          x,mid,.016,win,tall);
        if(detail>0) {
          box(wood,mullion,x,mid,.046,.048,tall,.061);
          box(wood,mullion,x,mid+tall*.24,.046,win,.054,.061);
          box(masonry,rim,x,level+.2,.144,win+.34,.15,.34);
          box(masonry,back,x,mid+tall*.5+.09,.121,win+.36,.18,.26);
          box(masonry,rim,x,mid+tall*.5+.193,.143,win+.50,.09,.33);
          if(deep){
            for(const k of [-1,1]){
              box(masonry,rim,x+k*(win*.5+.061),mid,.077,.14,tall+.1,.197);
              box(wood,frames,x+k*(win*.5-.047),mid,.064,.076,tall,.084);
              box(masonry,back,x+k*win*.5,level+.084,.161,.148,.23,.227);
            }
            box(masonry,rim,x,mid+tall*.5+.116,.198,.26,.273,.17);
          }
          if(deep&&i<2){
            // Exterior persiennes, sometimes only one leaf left open. Their
            // silhouette stays independent of the window's illumination.
            const chance=jitter();
            if(chance<.33||corner&&j===5&&i===0){
              const partial=chance<.12||roomLight;
              const a=partial?.69:.06;
              const shutterWidth=win*.493;
              for(const side of [-1,1]){
                const fold=side<0?-a:a;
                const across=win*.5-shutterWidth*.5*Math.cos(a);
                const depth=.141+shutterWidth*.5*Math.sin(a);
                panel(shutters,partial?0x847765:0x706453,x+side*across,mid,depth,shutterWidth,tall,1,0,fold);
                box(wood,0x453e33,x+side*(win*.5-.02),mid,.136,.052,tall,.044);
              }
            }
            const garden=jitter()<.17||corner&&j===4&&i===0;
            if(garden){
              const vessel=balcony?.52:.243;
              const span=win*(.46+.33*jitter());
              const ax=x+(jitter()-.5)*.24;
              box(wood,0x634131,ax,level+.401,vessel,span,.209,.188);
              box(wood,0x935039,ax,level+.497,vessel,span+.036,.038,.212);
              panel(foliage,0xddd1bc,ax,level+.629,vessel+.105,span*1.35,.648);
            }
            if(balcony){
              box(masonry,back,x,level-.113,.209,.236,.319,.414);
              box(masonry,rim,x,level-.032,.442,.242,.20,.447);
            }
          }
          if(balcony){
            panel(railing,0x241e1b,x,level+.71,.692,step,.899);
            box(metal,0x24211e,x-step*.5,level+.686,.69,.038,.897,.039);
          }else if(deep){
            panel(railing,0x201e1c,x,level+.54,.343,win+.21,.58);
            box(metal,0x121412,x,level+.83,.343,win+.26,.035,.038);
          }
        }
      }
      if(balcony) {
        course(level+.139,.189,.79,base);
        box(metal,0x28251e,0,level+1.184,.69,width,.061,.071);
        box(metal,0x1e1f21,0,level+.295,.69,width,.048,.048);
      }
    }
    course(height,.29,.45,back);
    course(height+.16,.15,.67,rim);
    box(metal,0x252731,0,height+1.02,-.58,width,2.5,.34,-.53);
    // Downpipes, bronze fasteners and plinths.
    if(detail>0)for(const edge of [1,-1]){
      const x=edge*(width*.5-.135);
      add(post,metal,0x473d35,x,height*.5,.34,.098,height,.098);
      for(let y=.59;y<height;y+=2.06) add(post,metal,0x686563,x,y,.34,.126,.069,.126);
      add(post,metal,0x343338,x,.687,.34,.146,1.128,.146);
    }
  }
  for(const s of [-1,1]){
    const x=s<0?-9.5:5.45,angle=-s*Math.PI*.5;
    block(x,-8,angle,14,s>0?[[8,.243],[0,.264],[9,.176],[6,.317]]:[[2,.46],[1,.54]]);
    block(x,-31,angle,14,s>0?[[5,.52],[3,.48]]:[[4,.55],[5,.45]]);
    block(x,-45,angle,14,s>0?[[7,.46],[4,.54]]:[[1,.58],[7,.42]],1);
    for(let j=0;j<3;j++)block(x,-59-14*j,angle,14,[[pick([2,4,5,7]),.5],[pick([1,3,6]),.5]],0);
    // The street perpendicular to the main avenue continues out of frame.
    block(x+s*7,-24,0,14,s>0?[[3,.46],[1,.54]]:[[6,.4],[2,.6]]);
    block(x+s*21,-24,0,14,s>0?[[5,.4],[6,.6]]:[[7,.54],[1,.46]],1);
    block(x+s*7,-15,Math.PI,14,[[6,.5],[1,.5]],0);
  }
  block(-1.9,-96,0,19,[[2,.35],[4,.32],[5,.33]],0);
  for(const {shape,mat,items} of batches.values()){
    const mesh=new T.InstancedMesh(shape,mat,items.length);
    items.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,c);});
    mesh.computeBoundingSphere();
    root.add(mesh);
  }
  return root;
}
