// Shared with the pictures that stand for the same trees further away.
export const tonesGLSL=/* glsl */`
  // Reflectances and light are linear; the scene is authored in display
  // values, so the last step is that of a camera.
  vec3 shown(vec3 c){
    c=pow(c/(1.+.20*c),vec3(1./2.2));
    return mix(c,c*c*(3.-2.*c),.55);
  }
  const vec3 sunny=vec3(4.1,3.8,3.2),blue=vec3(.98,1.06,1.18);
  // What a leaf sends back, and what it lets through.
  void leafTones(float family,float young,vec3 tone,out vec3 front,out vec3 back){
    if(family==1.){front=mix(vec3(.034,.052,.013),vec3(.066,.090,.018),young);back=vec3(.072,.100,.008);}
    else if(family==2.){front=mix(vec3(.034,.046,.022),vec3(.064,.074,.028),young);back=vec3(.020,.026,.005);}
    else{front=mix(vec3(.020,.031,.015),vec3(.040,.053,.021),young);back=vec3(.012,.017,.004);}
    front*=(.82+.36*tone.x+vec3(.10,.0,-.05)*tone.y)*mix(vec3(.80,.90,.95),vec3(1.24,1.10,.95),tone.z);
  }
  // A pine sheds the bark of its upper stem, and is orange there.
  void woodTones(float family,float up,out vec3 dark,out vec3 pale){
    dark=family==1.?vec3(.045,.043,.037):vec3(.042,.032,.025);
    pale=family==1.?vec3(.135,.128,.108):vec3(.118,.092,.070);
    if(family==2.)pale=mix(pale,vec3(.27,.135,.066),smoothstep(.30,.62,up));
  }
`;

// The look of one leaf, on a card or cut out near the eye.
export const leafShadeGLSL=/* glsl */`
  // sunlit: the share of the sun that gets there. lit: that of its
  // crown, and of the sky. gloss: how far its wax can be resolved.
  vec3 leafShade(float family,float young,float wood,vec3 tone,vec3 n,vec3 eye,vec3 light,float day,float sunlit,vec2 lit,float gloss){
    vec3 back,front;
    leafTones(family,young,tone,front,back);
    front=mix(front,vec3(.11,.08,.055),wood);
    back*=1.-wood;
    float nl=dot(n,light)*day,direct=max(0.,nl),behind=max(0.,-nl);
    float forward=pow(max(0.,-dot(eye,light)),4.);
    vec3 h=normalize(eye+light);
    float shine=pow(max(0.,dot(n,h)),28.)*gloss*.056;
    // Light that has gone from leaf to leaf is green.
    return front*(sunny*direct*sunlit+blue*lit.y*(.7+.3*n.y)+vec3(.62,1.,.30)*(.30*lit.x*day+.10*lit.y))
      +back*(sunny*behind*(.75+1.6*forward)*sunlit+blue*lit.y*.45)
      +sunny*shine*direct*sunlit;
  }
`;
