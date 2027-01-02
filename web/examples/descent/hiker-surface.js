import {surfaceDetailGLSL} from '../../presentation/surface-detail.js';
// A finish belongs to the piece of equipment, independently of its dye.
// Zero leaves smooth hardware and lenses alone. The other two signed
// bytes carry coordinates across a sewn panel, with zero at its centre.
export const finish=Object.freeze({smooth:0,shell:1,canvas:2,webbing:3,leather:4,skin:5,hair:6,rubber:7,foam:8});
export const dyed=(kind,colour)=>({kind,colour});

export const garmentGLSL=/* glsl */`
${surfaceDetailGLSL}
varying vec3 swatch;

// Metres in the undeformed garment. Derivatives are taken before any
// material branch, including at the boundary of the swimming cap.
float threadBand(float phase){
  return cos(phase)*(1.-smoothstep(.72,2.85,fwidth(phase)));
}
float yarn(vec3 p,vec3 dx,vec3 dy,vec3 rate,float phase){
  float span=abs(dot(rate,dx))+abs(dot(rate,dy));
  return cos(dot(p,rate)+phase)*(1.-smoothstep(.80,2.85,span));
}
vec4 fibreHash(vec4 id){
  vec4 q=fract(id*.1031);
  q*=q+33.33;
  return fract(q*(q+q));
}
float fibreNoise(vec3 p,float pixel,float scale){
  float span=pixel/scale;
  if(span>=1.)return 0.;
  vec3 q=p/scale,t=fract(q);
  t=t*t*(3.-2.*t);
  vec4 cell=dot(floor(q),vec3(1.,53.,157.))+vec4(0.,1.,53.,54.);
  vec4 v=mix(fibreHash(cell),fibreHash(cell+157.),t.z);
  vec2 u=mix(v.xz,v.yw,t.x);
  return (mix(u.x,u.y,t.y)-.5)*(1.-smoothstep(.32,1.,span));
}

// Return the relief in metres. The caller pulls this height through
// the posed triangles together with any folds and water on the surface.
float dressSurface(vec3 p,float kind,float film,inout vec4 dye){
  SurfacePixel cloth=surfacePixel(p);
  vec3 dx=cloth.dx,dy=cloth.dy;
  float pixel=cloth.span;
  vec2 uv=swatch.yz/127.,rim=fwidth(uv);
  float visible=detailWeight(pixel,width_seam);
  if(kind<.5||visible<=0.)return 0.;
  vec4 original=dye;
  float dry=1.-.72*clamp(film,0.,1.);
  float large=fibreNoise(p,pixel,.055),height=0.,grain=0.;
  if(kind<${finish.leather}.){
    bool pack=kind==${finish.canvas}.;
    bool belt=kind==${finish.webbing}.;
    float bias=large*3.;
    // Ripstop reinforcement in both directions. The webbing has closely
    // spaced transverse ribs, the shell a much finer diagonal twill.
    float pitch=pack?372.:belt?851.:527.;
    vec3 warp=vec3(1.,.049,.61)*pitch,weft=vec3(-.052,1.,-.37)*pitch;
    float across=yarn(p,dx,dy,warp,bias),along=yarn(p,dx,dy,weft,bias);
    float ribs=belt?along:(
      .37*(across+along)+.13*(yarn(p,dx,dy,2.*warp,2.*bias)+yarn(p,dx,dy,2.*weft,2.*bias)));
    float threads=yarn(p,dx,dy,pack?vec3(1260.,-991.,542.):vec3(1825.,1161.,-837.),bias);
    float tuck=yarn(p,dx,dy,vec3(71.,128.,-62.),4.*bias);
    grain=fibreNoise(p,pixel,.008);
    float edge=max(abs(uv.x),abs(uv.y));
    // Bound pockets have a recessed border, raised piping and a row of
    // stitches. Narrow seams disappear before the panel itself does.
    float binding=0.,sew=0.;
    if(edge>.55){
      float aa=max(.008,max(rim.x,rim.y));
      float hem=1.-smoothstep(.08,.27,aa);
      binding=hem*((1.-smoothstep(.035,.06+aa,abs(edge-.93)))-
        .8*(1.-smoothstep(.022,.035+aa,abs(edge-.83))));
      float loop=yarn(p,dx,dy,vec3(874.,874.,0.),0.);
      sew=hem*(1.-smoothstep(.009,.017+aa,abs(edge-.86)))*(.62+.38*loop);
    }
    float loose=belt?.10:pack?.39:1.;
    dye.rgb*=1.+.14*large+.11*grain+.052*tuck*loose+dry*((pack?.152:.092)*ribs+.07*threads)+.17*binding;
    dye.rgb=mix(dye.rgb,dye.rgb*1.35+vec3(.11,.10,.073),.72*sew);
    dye.a+=.034*grain-.045*sew;
    height=.00063*tuck*loose+.00075*binding+.00038*sew+
      dry*(.00014*grain+.00019*ribs+.000048*threads);
  }else if(kind==${finish.leather}.){
    // Compression creases in worn hide expose paler grain on the lips.
    float bend=yarn(p,dx,dy,vec3(78.,342.,-109.),large*6.);
    grain=fibreNoise(p,pixel,.0036);
    float crease=max(0.,-bend-.37);
    dye.rgb*=1.+.29*large+.19*grain-.32*crease;
    dye.a+=.10*grain-.11*crease-.07;
    height=.00025*grain-.00066*crease;
  }else if(kind==${finish.skin}.){
    float flush=fibreNoise(p,pixel,.014);
    grain=fibreNoise(p,pixel,.0017);
    dye.rgb*=1.+vec3(.096,.02,-.026)*flush+.092*grain;
    dye.a+=.049*grain;
    height=.00006*grain;
    // On the People head the first spare channel is beard, brow and
    // scalp coverage. Use the same filter as for the garment fibres.
    if(uv.x>0.){
      float strand=fibreNoise(p+vec3(0.,0.,.39),pixel,.00095);
      dye.rgb*=1.+uv.x*(.37*grain+.55*strand);
      dye.a+=.17*uv.x;
      height+=uv.x*(.00009*grain+.00017*strand);
    }
  }else if(kind==${finish.hair}.){
    float lock=yarn(p,dx,dy,vec3(690.,-79.,465.),large*8.);
    grain=fibreNoise(p,pixel,.003);
    dye.rgb*=1.+.26*large+.21*lock+.25*grain;
    height=.00018*lock+.00012*grain;
  }else{
    // Fine closed-cell foam and moulded soles retain a matt finish.
    grain=fibreNoise(p,pixel,.0028);
    dye.rgb*=1.+.08*large+.14*grain;
    dye.a+=.062*grain;
    height=.00009*grain;
  }
  dye.a=clamp(dye.a,.18,.95);
  dye=mix(original,dye,visible);
  return visible*dry*height;
}
`;
