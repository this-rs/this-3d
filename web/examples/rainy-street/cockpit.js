import * as T from 'three';

// Each panel is laid out in camera calibration pixels. Depth and curvature
// are in metres. The luminance textures model local lighting and backlights.
const TAU=Math.PI*2;
const focal=360/Math.tan(24*Math.PI/180);
function paint(w,h,draw,density=2){
  const c=document.createElement('canvas');
  c.width=w*density;c.height=h*density;
  const g=c.getContext('2d'); g.scale(density,density);
  const fill=(color,x=0,y=0,width=w,height=h,r=0)=>{
    g.fillStyle=color;
    if(!r)g.fillRect(x,y,width,height);
    else {g.beginPath();g.roundRect(x,y,width,height,r);g.fill()}
  };
  const grad=(x,y,X,Y,...colors)=>{
    const l=g.createLinearGradient(x,y,X,Y);
    colors.forEach((v,i)=>l.addColorStop(i/(colors.length-1),v));return l;
  };
  const glow=(x,y,rx,ry,c)=>{
    g.save();g.translate(x,y);g.scale(rx,ry);
    const l=g.createRadialGradient(0,0,0,0,0,1);
    l.addColorStop(0,c);l.addColorStop(1,'#00000000');
    fill(l,-1,-1,2,2);g.restore();
  };
  const text=(s,x,y,px,c='#d1eaff',font='Arial',align='center')=>{
    g.textBaseline='middle';g.font=px+'px '+font;g.textAlign=align;
    g.fillStyle=c;g.fillText(s,x,y)
  };
  const line=(x,y,X,Y,color,width=1)=>{
    g.beginPath();g.moveTo(x,y);g.lineTo(X,Y);g.strokeStyle=color;g.lineWidth=width;g.stroke()
  };
  const ring=(x,y,r,c,width=1,start=0,end=TAU)=>{
    g.beginPath();g.arc(x,y,r,start,end);g.strokeStyle=c;g.lineWidth=width;g.stroke()
  };
  draw({g,fill,grad,glow,text,line,ring});
  const tex=new T.CanvasTexture(c);
  tex.colorSpace=T.SRGBColorSpace;
  tex.anisotropy=4;return tex;
}

function cluster(){
  return paint(480,240,({g,grad,glow,line,text,ring,fill})=>{
    g.beginPath();g.roundRect(0,0,480,215,73);g.clip();fill('#08070a');glow(290,35,205,151,'#242229');
    fill(grad(0,0,0,57,'#30211d','#161112','#08070a'),0,0,480,200,62);
    fill(grad(0,8,0,20,'#0e0c0e','#020204','#141113'),10,9,460,199,60);
    fill('#08080a',23,20,434,182,55);
    function dial(cx,cy,tacho) {
      g.save();g.translate(cx,cy);
      const n=tacho?8:12;
      const a=i=>Math.PI*.78+1.44*Math.PI*i/n;
      for(let r=81;r>=76;r--)ring(0,0,r,grad(-72,-80,80,80,'#141014','#3e3a37','#151116','#110e0d','#272225'),1);
      const disc=g.createRadialGradient(0,0,16,0,0,76);
      disc.addColorStop(0,'#1a181e');disc.addColorStop(.79,'#101117');disc.addColorStop(.99,'#050508');
      g.fillStyle=disc;g.beginPath();g.arc(0,0,76,0,TAU);g.fill();
      if(tacho)ring(0,0,70,'#c73d17',2.1,a(6.42),a(8.06));
      else ring(0,0,72,'#435161',.75,a(0),a(12));
      const divisions=tacho?5:4;
      for(let i=0;i<=n*divisions;i++){
        const f=i/divisions,b=a(f),x=Math.cos(b),y=Math.sin(b);
        const major=!(i%divisions);
        const len=major?8:i%2?3.5:5;
        const col=tacho&&f>=6.5?'#ff6432':major?'#c5deff':'#b2c2d8';
        line((70-len)*x,(70-len)*y,70*x,70*y,col,major?1.35:.85);
        if(major)text(String(f*(tacho?1:20)),52*x,52*y,tacho?11:10,'#e5f1ff','Arial');
      }
      text(tacho?'1/min':'km/h',0,-30,8,'#b1c9f5');
      if(tacho)text('×1000',0,-22,7,'#b1c9f5');
      g.save();g.rotate(a(0));glow(26,0,34,8,'#c632174a');
      g.fillStyle='#ff3721';g.beginPath();g.moveTo(-14,-2.1);g.lineTo(61,-.65);g.lineTo(61,.65);g.lineTo(-14,2.1);g.fill();line(3,0,60,0,'#ffa1a0',.77);g.restore();
      fill(grad(0,-10,0,9,'#292125','#09070a'),-10,-10,20,20,10);
      ring(0,0,9,'#221b19');
      g.translate(0,41);
      for(let j=0;j<=10;j++){
        const ang=Math.PI*(1.12+.076*j);
        line(18*Math.cos(ang),18*Math.sin(ang),(j%5?21:24)*Math.cos(ang),(j%5?21:24)*Math.sin(ang),j===10&&tacho?'#ff441d':'#94adce');
      }
      line(0,0,tacho?0:8,-19,'#ff4718',1.4);text(tacho?'90°':'½',0,-29,6);
      g.restore();
    }
    dial(114,110,true);dial(366,110,false);
    fill(grad(0,80,0,152,'#272b44','#171c29','#202838'),197,82,86,54,2);
    text('❄  4,0 °C',218,89,8);text('22:47',265,89,9);
    line(199,95,281,95,'#8399b9',.7); line(199,124,281,124,'#8399b9',.7);
    text('A',240,110,15,'#c3d6ed'); ring(240,110,10,'#a5bbd9',1.7,-.5,TAU-.95);
    text('312,4',215,130,7.3);text('48 213 km',258,130,7.3);
    ring(239,74,4,'#16a177',1.1,-1.7,1.7);
    line(238,70,238,78,'#1f9a76');for(let i=-1;i<=1;i++)line(231,75+i*2,237,73+i*2,'#208367');
    glow(236,74,14,9,'#00863c26');
    glow(347,58,112,23,'#54638513');glow(90,135,180,52,'#0a0a15a0');
  },3)
}

function consolePanel(){
  return paint(295,238,({g,fill,grad,glow,line,ring,text})=>{
    fill(grad(0,0,295,0,'#0e0c0c','#1c1919','#090709','#0c0a0c','#151212','#100d0b'),1,11,293,225,20);
    fill('#040405',3,95,289,135,9);
    fill(grad(0,137,0,171,'#161315','#090809','#050405'),10,131,275,45,6);
    for(let i=0;i<5;i++){
      const y=137+i*6;
      line(17,y,277,y,'#282528',.85);line(17,y+1,277,y+1,'#100d10',1.5)
    }
    for (const x of [49,111,182,244]) {
      fill('#0d0b0c',x,134,5,36);fill(grad(0,150,0,157,'#494546','#161518','#080709'),x-9,150,22,6,2)
    }
    fill('#171417',143,134,6,36);
    fill(grad(0,172,0,209,'#1d191b','#0d0c0e','#070608'),12,175,270,29,6);
    const labels=['⌂','♫','⌕','△','♢','☼','‹‹'];
    for(let j=0;j<7;j++){
      const x=38+j*36.5;
      if(j)line(x-18,178,x-18,201,'#070507',1);
      text(labels[j],x,189,j===3?15:10,j===3?'#b84744':'#717481');
    }
    for(const x of [53,241]){
      fill(grad(x-28,0,x+28,0,'#141416','#494044','#171718','#282426'),x-28,211,56,56,28);
      ring(x,239,24,'#060508',3);ring(x,239,20,'#53505a',1);
    }
    fill(grad(45,0,242,135,'#272220','#151215','#030305','#292021'),39,0,217,134,11);
    fill('#09090c',41,2,213,131,9);
    fill(grad(75,7,179,128,'#252b41','#22283b','#1d2334','#282d3e'),49,9,197,115,3);
    glow(72,29,86,96,'#7185a22e');
    line(66,10,66,120,'#383d51',.65);
    ['▦','◇','♫','⌕','⌂','⚙'].forEach((s,i)=>text(s,57,20+18*i,8,i===0?'#dab87b':'#758199'));
    text('FM',78,19,7,'#8894b0');text('4,0°C',214,19,7,'#97a3ba');text('22:47',234,19,7,'#bac8dd');
    text('93,7',102,48,29,'#929fbb');text('MHz',146,55,9,'#818fa8');
    for(let i=0;i<5;i++) fill('#91a1bb',222+i*3,50-i*2.35,1.7,3+i*2.35);
    for(let i=0;i<43;i++)line(75+i*3.85,84,75+i*3.85,84-(i%5===0?8:4),'#515b77',.6);
    fill('#bd9557',111,71,1,16);line(72,94,241,94,'#475069',.5);
    g.strokeStyle='#bc8a45';g.lineWidth=.8;g.strokeRect(100,96,26,22);
    ['90,7','93,7','96,1','98,9','101,4','106,6'].forEach((s,i)=>text(s,85+28*i,108,7.8,i===1?'#e7b961':'#929cb7'));
    fill(grad(60,0,104,121,'#e1deea08','#dddcdd00','#b6c4ee03'),49,9,197,115,3);
  },3)
}
export function cockpit(mirrorTexture){
  const root=new T.Group();
  const lights={car:{value:0},blink:{value:1},rearView:{value:mirrorTexture},yaw:{value:0}};
  let id=1;
  function sheet(texture,coords,nx=1,ny=1,finish=0){
    const geometry=new T.PlaneGeometry(1,1,nx,ny);
    const uv=geometry.attributes.uv,P=geometry.attributes.position;
    for(let i=0;i<uv.count;i++){
      const [x,y,z]=coords(uv.getX(i),1-uv.getY(i));
      P.setXYZ(i,(x-640)*z/focal,(360-y)*z/focal,-z);
    }
    const mat=new T.ShaderMaterial({
      uniforms:{tex:{value:texture},finish:{value:finish},...lights},
      side:T.DoubleSide,
      vertexShader:`
      varying vec2 v;
      void main(){
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        v=uv;
      }`,
      fragmentShader:`
      uniform sampler2D tex,rearView;
      uniform float yaw;
      uniform float car,blink,finish;
      varying vec2 v;
      float hash(vec2 p){
        vec3 p3=fract(vec3(p.xyx)*.1031);
        p3+=dot(p3,p3.yzx+33.33);
        return fract((p3.x+p3.y)*p3.z);
      }
      void main(){
        vec4 c=texture2D(tex,v);
        if(c.a<.45)discard;
        float noise=hash(gl_FragCoord.xy)-.5;
        float grain=finish>.5?.14:.03;
        c.rgb*=1.+grain*noise;
        if(finish>0.){
          float rim=1.-smoothstep(.0,.25,1.-v.y);
          float side=pow(1.-v.x,2.);
          c.rgb+=car*vec3(.69,.75,.9)*(.08+side+rim*.27)*(.0022+.19*c.r);
        }
        if(finish>1.5){
          vec2 uv=vec2(1.-v.x+yaw*.063,v.y-.056);
          // The rear glass is visible between the two headrests.
          float x=(v.x-.518)/.253;
          float y=(v.y-.652)/.27;
          float windowMask=1.-smoothstep(.88,1.,pow(abs(x),6.)+pow(abs(y),6.));
          vec3 street=textureLod(rearView,uv,1.17).rgb;
          vec3 glow=textureLod(rearView,uv,3.54).rgb;
          c.rgb+=windowMask*(street*.164+glow*.052)*vec3(.69,.86,.97);
        }
        if(finish<-.5)c.rgb*=.023+.977*blink;
        gl_FragColor=vec4(c.rgb,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
    });
    const m=new T.Mesh(geometry,mat);
    m.renderOrder=id++;
    root.add(m);
    return m;
  }
  const dash=paint(1360,300,({g,fill,grad,line,glow,ring,text})=>{
    fill(grad(0,0,0,153,'#050405','#0e0a0a','#211915','#1a1514','#181313','#0a0809'));
    glow(1130,64,588,122,'#6d503129');
    glow(513,51,242,65,'#8a161619');
    fill(grad(0,125,0,155,'#100d0f','#09070a','#070608','#0d0a0b'),0,126,1360,220);
    line(0,132,1360,132,'#2d2420',.85);
    for(let i=0;i<1360;i+=6)line(i,138,i+2.7,138,'#29211c',.84);
    glow(774,175,97,76,'#48382e22');
    ring(765,184,17,'#171313',3);ring(765,184,13,'#242327',1);
    fill('#100e11',753,172,24,24,12);
    text('START',765,181,4.2,'#696168');text('STOP',765,187,4.2,'#696168');
    glow(962,92,203,158,'#080810cf');glow(434,135,423,134,'#09060aaf');
  },1.5);
  sheet(dash,(u,v)=>{const a=(u-.56)**2;return [1360*u-40,444+163*a+325*v,.946+.16*a-.18*v]},90,10,1);
  // Bulged binnacle, soft rollover along the padded upper edge.
  const pad=paint(555,203,({fill,grad,glow,line})=>{
    fill(grad(0,0,0,33,'#171010','#2c201c','#100f10','#0b0a0c','#050407'),0,0,555,220,10);
    glow(330,3,121,15,'#82191843');line(14,9,541,9,'#171110');
    glow(344,8,152,4,'#58363131');
  });
  sheet(pad,(u,v)=>[161+553*u-12*v,502+145*Math.pow(Math.abs((u-.5)*2),5.1)+214*v,.753-.019*Math.sin(v*3)],100,6,1);
  sheet(cluster(),(u,v)=>[215+480*u,513+240*v+45*Math.pow(Math.abs((u-.5)*2),7),.723-.019*v],20,12);
  const indicator=paint(20,14,({g,fill,glow})=>{
    fill('#12c68a',0,5,12,4);g.fillStyle='#22eb96';g.beginPath();g.moveTo(10,0);g.lineTo(19,7);g.lineTo(10,14);g.fill();
    glow(9,7,10,7,'#4ef98453');
  },3);
  sheet(indicator,(u,v)=>[480+13*u,582+9*v,.68],1,1,-1);
  sheet(consolePanel(),(u,v)=>[761+287*u+6*v,505+231*v-6*u,.715+.033*u-.033*v],12,12);
  // Windscreen pillar, rubber glazing seal, fabric trim and door frame.
  const pillar=paint(310,828,({fill,grad,line,glow})=>{
    fill(grad(0,0,310,0,'#050409','#0c0a0e','#100e11','#0d0b0c','#0c090b'));
    fill(grad(264,0,310,0,'#0d0a0d','#0d0a0b','#0e0b0d','#171214','#060507','#090608'),264,0,46,850);
    glow(132,691,181,171,'#050407ec');line(294,0,294,800,'#151215',1.8);
    glow(142,615,146,115,'#45333112');
  });
  sheet(pillar,(u,v)=>[28+339*v-325*(1-u),810*v-23,.419+.17*u-.068*v],10,10,1);
  const rear=paint(390,100,({g,fill,grad,glow,line})=>{
    fill(grad(0,38,0,89,'#131216','#030304','#070608'),60,20,209,77,26);
    fill(grad(0,55,0,74,'#141116','#0a0a0b','#020203'),0,0,390,77,24);
    fill(grad(0,0,200,69,'#0f1014','#0a090e','#13131b','#0a0a0f'),7,0,376,68,17);
    fill(grad(234,20,245,65,'#101016','#22212b','#14151a'),81,0,236,48,20);


    fill('#09080e',38,10,100,49,21);fill('#09090e',266,24,76,41,20);
    line(20,69,361,69,'#29201c',.8);
    glow(364,58,27,19,'#94b2ec10');
    fill('#080609',144,76,48,16,6);
  });
  sheet(rear,(u,v)=>[841+382*u+7*v,-23+101*v-13*u,.535+.064*u],10,10,2);
  const rim=paint(954,53,({g,glow,grad,fill,line})=>{
    fill(grad(0,0,0,53,'#0e0c0d','#1b1615','#171315','#0d0b0d','#0c0a0c','#080608','#0c0a0c','#09080a'));
    glow(500,6,176,10,'#c51f26b5');glow(567,9,112,6,'#ed4e3470');
    glow(201,4,125,21,'#49507739');glow(794,9,154,9,'#d1a17425');
    glow(463,8,285,1.9,'#f0897537');glow(636,2,292,2,'#bfa58821');
    line(0,46,960,46,'#060508',1);
    for(let x=0;x<954;x+=6)line(x,47,x+3.1,45,'#241919',.95);
    for(const x of [214,737]) {line(x-1,0,x,53,'#080609',1.6);line(x+1,0,x+2,53,'#271d1b',.85)}
  });
  // Near half of the padded steering-wheel rim.
  sheet(rim,(u,v)=>{
    const a=3.1*(u-.5),b=(.5-v)*Math.PI,r=278+23*Math.sin(b);
    return [445+r*Math.sin(a),829-r*Math.cos(a),.454-.036*Math.cos(b)+.083*Math.cos(a)];
  },165,23,1);
  // Padded centre of the steering wheel.
  const hub=paint(460,152,({fill,grad,glow,line})=>{
    fill(grad(0,0,0,80,'#181312','#100e0e','#0d0b0e','#050508'),0,0,460,152,23);
    fill('#0f0d10',101,0,258,150,31);glow(240,2,98,21,'#40352d38');
    for(let k=0;k<8;k++)line(54+43*k,24,76+43*k,24,'#1b1715');
  });
  sheet(hub,(u,v)=>[216+460*u,728+147*v+56*(u-.5)**2,.393-.03*v],48,6,1);
  function update(t,pan) {
    lights.yaw.value=pan;
    lights.blink.value=.5+.5*Math.tanh(17*Math.sin(t*7.26+.54));
    lights.car.value=Math.exp(-((t-2.67)**2)/.124)+Math.exp(-((t-6.37)**2)/.18);
  }
  return {root,update};
}
