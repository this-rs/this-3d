// Shared with the pictures that stand for the same trees further away.
export const tonesGLSL=/* glsl */`
  // Reflectances and light are linear; the scene is authored in display
  // values, so the last step is that of a camera.
  vec3 shown(vec3 c){
    c=pow(c/(1.+.20*c),vec3(1./2.2));
    return mix(c,c*c*(3.-2.*c),.55);
  }
  const vec3 sunny=vec3(4.1,3.8,3.2),blue=vec3(.98,1.06,1.18);
  // What a varying brings is not always the whole number it was.
  bool isBeech(float family){return abs(family-1.)<.5;}
  // What a leaf sends back, and what it lets through.
  void leafTones(float family,float young,vec3 tone,out vec3 front,out vec3 back){
    if(isBeech(family)){front=mix(vec3(.031,.046,.015),vec3(.054,.072,.020),young);back=vec3(.046,.070,.014);}
    else{
      // The soft needles on the current year's shoot carry less pigment
      // and less wax. Older needles stay dark even beside a flushing tip.
      float flush=young*young*young*(.46+.54*smoothstep(.15,.80,tone.z));
      if(family>1.5){
        front=mix(vec3(.033,.050,.022),vec3(.074,.097,.034),flush);
        back=mix(vec3(.017,.025,.005),vec3(.038,.062,.010),flush);
      }else{
        front=mix(vec3(.019,.037,.014),vec3(.064,.102,.026),flush);
        back=mix(vec3(.011,.018,.004),vec3(.047,.077,.012),flush);
      }
    }
    front*=(.82+.36*tone.x+vec3(.10,.0,-.05)*tone.y)*mix(vec3(.80,.90,.95),vec3(1.24,1.10,.95),tone.z);
  }
  // How dark it is between the needles of a shoot, by what is written there.
  float needleDepth(float family,float tissue,float wood){
    return isBeech(family)?1.:mix(mix(.42,1.20,smoothstep(.17,.47,tissue)),1.,wood);
  }
  // Bark that has just come to light, and what the weather and lichens
  // have made of the old. A pine sheds that of its upper stem, and is
  // orange there.
  void woodTones(float family,float up,out vec3 fresh,out vec3 old){
    fresh=isBeech(family)?vec3(.050,.053,.042):vec3(.105,.056,.034);
    old=isBeech(family)?vec3(.126,.129,.111):vec3(.135,.118,.100);
    if(family>1.5){
      float high=smoothstep(.26,.58,up);
      fresh=mix(vec3(.205,.092,.044),vec3(.30,.135,.055),high);
      old=mix(vec3(.128,.102,.084),vec3(.235,.125,.062),high);
    }
  }
`;

// What has come down from the trees, for its tone: wet and dark, then
// copper, then dry and pale; and moss, `kind` 2. The same as in crates/flora/src/litter.rs.
export const fallenGLSL=/* glsl */`
  vec3 fallenColour(float kind,float tone){
    if(kind>1.5)return tone<.5?mix(vec3(.014,.017,.007),vec3(.062,.088,.018),2.*tone):mix(vec3(.062,.088,.018),vec3(.175,.205,.045),2.*tone-1.);
    vec3 wet=mix(vec3(.040,.030,.022),vec3(.038,.028,.021),kind);
    vec3 copper=mix(vec3(.180,.112,.062),vec3(.165,.100,.058),kind);
    vec3 dry=mix(vec3(.375,.278,.180),vec3(.300,.205,.125),kind);
    return tone<.5?mix(wet,copper,2.*tone):mix(copper,dry,2.*tone-1.);
  }
`;

// The look of one leaf, on a card or cut out near the eye.
export const leafShadeGLSL=/* glsl */`
  // sunlit: the share of the sun that gets there. lit: that of its
  // crown, and of the sky. gloss: how far its wax can be resolved.
  vec3 leafShade(float family,float young,float wood,vec3 tone,vec3 n,vec3 eye,vec3 light,float day,float sunlit,vec2 lit,float gloss){
    vec3 back,front;
    leafTones(family,young,tone,front,back);
    // The young wood of a conifer is of a warm ochre.
    front=mix(front,isBeech(family)?vec3(.11,.08,.055):vec3(.118,.070,.036),wood);
    back*=1.-wood;
    float nl=dot(n,light)*day,direct=max(0.,nl),behind=max(0.,-nl);
    float forward=pow(max(0.,-dot(eye,light)),4.);
    vec3 h=eye+light;
    h*=inversesqrt(max(1.e-7,dot(h,h)));
    float shine=pow(max(0.,dot(n,h)),28.)*gloss*.056;
    // A needle has a lit rim even when its centre faces across the
    // beam. Redistribute a little of the incident light around the ridge.
    float wrap=isBeech(family)?0.:(1.-wood)*(.12+.12*young);
    direct=mix(direct,.34*day,wrap);
    behind=mix(behind,.34*day,wrap);
    // Light that has gone from leaf to leaf is green, and needles are dark.
    float kin=isBeech(family)?1.:.60;
    // The sky is on both of its sides, and one of them is seen through it.
    return front*(sunny*direct*sunlit+blue*lit.y*(.56+.44*n.y)+vec3(.62,1.,.30)*kin*(.36*lit.x*day+.44*lit.y))
      +back*(sunny*behind*(.80+.80*forward)*sunlit+blue*lit.y*(.85-.75*n.y))
      +sunny*shine*direct*sunlit;
  }
`;
