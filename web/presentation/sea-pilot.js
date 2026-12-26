// Adult seated at the starboard helm, facing +Z. Work in metres and
// append directly to the boat's existing vertex batches, including shadows.
export function addPilot({soft,trim,pad,pipe,grid,strip}){
  const helm=-.438,navy=0x203958,denim=0x253448,skin=0xbb7a55;
  const braid=0x192331,vest=0xe77c25,chrome=0xb9c6c7,cap=0xb6b8ad,hair=0x38241e;
  const turn=2*Math.PI;
  // Horizontal oval sections [height, fore/aft centre, half width, half depth, light].
  function shape(tint,x,rings,sides=12){
    grid(soft,tint,sides,rings.length-1,(i,j)=>{
      const [y,z,w,d,a=1]=rings[j],angle=i*turn/sides;
      return [x+w*Math.sin(angle),y,z+d*Math.cos(angle),a];
    },true);
  }
  // Sweep along a bone. Sideways radii are measured almost parallel
  // to the beam, so the profile can flatten under the pilot's weight.
  function limb(tint,a,b,rings,sides=9){
    const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
    const h=Math.hypot(dy,dz),length=Math.hypot(dx,h);
    grid(soft,tint,sides,rings.length-1,(i,j)=>{
      const [t,w,d=w,shade=1]=rings[j];
      const u=w*Math.cos(i*turn/sides),v=d*Math.sin(i*turn/sides);
      return [a[0]+dx*t+u*h/length,
        a[1]+dy*t+(v*dz-u*dx*dy/length)/h,
        a[2]+dz*t-(v*dy+u*dx*dz/length)/h,shade];
    },true);
  }

  // Lean into the wheel, with a tucked waist and wider shoulder blades.
  shape(navy,helm,[
    [.708,-.642,0,0],[.782,-.64,.183,.126,.41],[.869,-.642,.174,.122,.69],
    [.95,-.62,.16,.124],[1.13,-.58,.185,.126],[1.209,-.55,.194,.126],
    [1.254,-.543,.198,.113],[1.299,-.534,.124,.085],[1.32,-.53,0,0],
  ]);
  // Padded flotation vest with a raised yoke, bound seams and shoulder tabs.
  const jacket=[
    [.914,-.627,0,0],[.938,-.624,.168,.135,.48],[.986,-.614,.171,.144,.78],
    [1.12,-.579,.19,.151,.91],[1.192,-.55,.189,.15],
    [1.255,-.55,.176,.143],[1.303,-.54,.148,.116],[1.321,-.54,.098,.091],
    [1.325,-.535,0,0,.62],
  ];
  shape(vest,helm,jacket,20);
  // Cut the webbing from the same pattern as the jacket.
  function ribbon(colour,side,face,width,offset,first,angles){
    strip(soft,colour,angles.length-1,(i,j)=>{
      const [y,z,w,d]=jacket[first+i];
      const a=angles[i]+(j-.5)*width/w;
      return [helm+side*(w+offset)*Math.sin(a),y,z+face*(d+offset)*Math.cos(a)];
    });
  }
  ribbon(braid,1,1,.018,.005,1,[0,0,0,0,0,0]);
  ribbon(0xae4d1d,1,-1,.008,.004,3,[0,0,0,0]);
  shape(braid,helm,[
    [1.078,-.592,0,0],[1.083,-.591,.189,.151,.71],[1.123,-.578,.194,.154],
    [1.128,-.577,0,0],
  ],16);
  shape(navy,helm,[
    [1.277,-.536,0,0],[1.316,-.54,.111,.095],[1.348,-.534,.09,.08],
    [1.349,-.534,0,0,.53],
  ]);
  for(const s of [-1,1]){
    const x=helm+s*.109;
    // Bent legs, rubber soles and low deck shoes.
    const knee=[helm+s*.138,.681,-.223],ankle=[helm+s*.13,.26,-.175];
    limb(denim,[x,.785,-.644],knee,[
      [-.23,0],[0,.091,.092,.58],[.46,.081,.09,.8],[.87,.063,.071],
      [1,.061,.064],[1.11,.042,.041],[1.15,0],
    ]);
    limb(denim,knee,ankle,[
      [-.1,0],[0,.061],[.25,.066],[.5,.056],[.9,.043],[1.09,.048],[1.11,0],
    ]);
    pad(soft,braid,ankle[0],.22,-.1,.105,.093,.27,.046);
    pad(soft,0x939488,ankle[0],.187,-.1,.107,.026,.275,.023);
    for(const face of [-1,1]){
      ribbon(braid,s,face,.046,.006,2,[.24,.39,.61,.77,.9]);
      ribbon(0xdedbc3,s,face,.044,.009,4,[.61,.77]);
    }
    strip(soft,braid,6,(i,j)=>{
      const t=i/3-1,a=.9+(j-.5)*.046/.148;
      return [helm+s*.154*Math.sin(a),1.303+(.022-.007*j)*(1-t*t),-.54+t*.122*Math.cos(a)];
    });
    // The hands rest on the upper quarter of the raked wheel.
    const shoulder=[helm+s*.192,1.213,-.537];
    const elbow=[helm+s*.235,.972,-.315];
    const grip=[helm+s*.128,.905,-.021];
    limb(skin,shoulder,elbow,[[0,0],[.17,.063],[.58,.054,.056],[.91,.042],[1,.041],[1.12,0]]);
    limb(navy,shoulder,elbow,[
      [-.24,0],[-.16,.057],[0,.078,.09],[.24,.075,.082],[.48,.065,.067,.75],
      [.52,.067,.072],[.59,.066,.071],[.6,0],
    ],12);
    limb(skin,elbow,grip,[
      [-.1,0],[0,.041],[.22,.05,.046],[.49,.039,.037],[.78,.029,.026],[.96,0],
    ]);
    limb(skin,elbow,grip,[
      [.77,0],[.8,.028,.026],[.89,.038,.03],[.99,.043,.033],
      [1.064,.038,.027],[1.11,0],
    ]);
    pipe(soft,skin,[grip[0]-.028*s,.91,-.054],[grip[0]-.035*s,.929,-.017],.014);
    if(s===1){
      limb(braid,elbow,grip,[[.731,0],[.74,.033],[.801,.033],[.807,0]]);
      pad(trim,chrome,grip[0]+.03,.957,-.103,.035,.01,.037,.006);
    }
  }
  shape(skin,helm,[
    [1.29,-.536,0,0],[1.33,-.536,.066,.065,.66],[1.38,-.528,.054,.062,.77],
    [1.435,-.512,.062,.064],[1.48,-.51,0,0],
  ]);
  shape(skin,helm,[
    [1.373,-.439,0,0],[1.38,-.452,.033,.042,.65],
    [1.407,-.477,.059,.069,.86],[1.446,-.492,.071,.089],
    [1.49,-.501,.077,.096],[1.528,-.501,.078,.099,.75],[1.584,-.503,0,0],
  ],16);
  shape(skin,helm,[
    [1.438,-.405,0,0],[1.449,-.402,.015,.017],
    [1.472,-.406,.01,.011],[1.493,-.416,0,0],
  ],8);
  shape(hair,helm,[
    [1.392,-.562,0,0],[1.41,-.556,.051,.035],[1.466,-.541,.073,.06],
    [1.53,-.534,.076,.067],[1.582,-.527,0,0],
  ]);
  for(const s of [-1,1]){
    shape(skin,helm+s*.076,[
      [1.437,-.511,0,0],[1.447,-.513,.01,.012],[1.476,-.519,.013,.017],
      [1.49,-.517,0,0],
    ],8);
    pipe(soft,braid,[helm+s*.081,1.485,-.521],[helm+s*.064,1.48,-.414],.005,6);
    pad(soft,0x1c2a31,helm+s*.035,1.478,-.409,.067,.041,.018,.009,.11);
  }
  pipe(soft,braid,[helm-.01,1.485,-.402],[helm+.01,1.485,-.402],.003,6);
  // Cotton cap with a bent visor and rear adjustment strap.
  shape(cap,helm,[
    [1.499,-.506,0,0],[1.505,-.506,.086,.108,.62],
    [1.523,-.506,.088,.109,.91],[1.566,-.504,.078,.099],
    [1.59,-.507,.056,.073],[1.603,-.505,.03,.042],[1.607,-.505,0,0],
  ],18);
  strip(soft,cap,16,(i,j)=>{
    const a=i/8-1;
    return [helm+a*.085,1.527-.022*a*a-.009*j,-.461+(.044+j*.079)*Math.sqrt(1-a*a*.98)];
  });
  pad(soft,0x545e60,helm,1.519,-.613,.078,.017,.007,.003);
  pad(trim,chrome,helm+.024,1.519,-.617,.014,.017,.005,.002);
  pipe(soft,0x939789,[helm,1.603,-.505],[helm,1.611,-.505],.009);
}
