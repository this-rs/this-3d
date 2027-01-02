// Draws the organs of a plant, one over the other, in an array of texels
// that is `width` wide. `model` gets the same ones to build them.
//
// Each texel stores (encoded tangent normal XY, tissue, coverage).
// Premultiply ALL attributes by coverage for hardware mip filtering.
// Low tissue values are lignified stems, then veins, mature lamina
// and finally the pale new growth. Holes have no optical properties.
const tau=Math.PI*2;
const clamp=x=>Math.max(0,Math.min(1,x));

export function createBrush({data,width,height,rand,model}){
  function paint(x,y,a,s,t,m){
    if(x<2||x>=width-2||y<0||y>=height-2||a<=0)return;
    const k=4*(x+y*width),w=255*a;
    data[k]=data[k]*(1-a)+w*(.5+.5*s);
    data[k+1]=data[k+1]*(1-a)+w*(.5+.5*t);
    data[k+2]=data[k+2]*(1-a)+w*m;
    data[k+3]=data[k+3]*(1-a)+w;
  }
  // Rasterise transverse sections along the dominant axis. A fascicle
  // is two curved, tapered blades sharing a sheath and a growth age.
  // `foot`: how much of its tissue there is where it starts. `facing`: what
  // it leans to as part of something round, in the plane of the drawing.
  function shaft(x,y,a,l,w,end,curve,tissue,roll=0,foot=.86,facing=null){
    const c=Math.cos(a),s=Math.sin(a);
    const vertical=Math.abs(s)>Math.abs(c);
    const axis=vertical?s:c,cross=vertical?c:s;
    const u=vertical?y:x,v=vertical?x:y;
    const n=Math.ceil(Math.abs(l*axis)),sign=axis<0?-1:1;
    for(let i=0;i<=n;i++){
      const p=Math.round(u)+i*sign,t=clamp((p-u)/(l*axis));
      const centre=v+cross*l*t+(vertical?-curve:curve)*t*t/axis;
      const radius=w+(end-w)*t,r=(radius+.5)/Math.abs(axis);
      for(let j=Math.ceil(centre-r);j<=centre+r;j++){
        const d=(j-centre)*axis*(vertical?-1:1);
        const f=clamp(radius+.5-Math.abs(d));
        const ridge=.68*d/(radius+.4)+roll*(t-.35);
        const m=tissue*(foot+(1-foot)*t);
        if(facing){
          const nx=facing[0]-.35*s*ridge,ny=facing[1]+.35*c*ridge,k=1/Math.max(1,Math.hypot(nx,ny));
          paint(vertical?j:p,vertical?p:j,f,k*nx,k*ny,m);
        }
        else paint(vertical?j:p,vertical?p:j,f,-s*ridge,c*ridge,m);
      }
    }
  }
  function blade(x,y,a,l,r,slender,age){
    const c=Math.cos(a),s=Math.sin(a);
    const flex=(rand()-.5)*.49,lean=(rand()-.5)*1.44,roll=(rand()-.5)*1.08;
    const veins=6+Math.floor(rand()*3),fold=.22+.24*rand();
    model?.blade(x,y,a,l,r,age,veins,fold,flex,roll);
    const length=l*.84,petiole=l-length;
    shaft(x,y,a,petiole+.85,.95,.55,0,.17);
    x+=c*petiole;y+=s*petiole;
    const ex=x+c*length,ey=y+s*length;
    const left=Math.max(2,Math.floor(Math.min(x,ex)-r*1.35));
    const right=Math.min(width-3,Math.ceil(Math.max(x,ex)+r*1.35));
    const bot=Math.max(2,Math.floor(Math.min(y,ey)-r*1.35));
    const top=Math.min(height-3,Math.ceil(Math.max(y,ey)+r*1.35));
    for(let j=bot;j<=top;j++)for(let i=left;i<=right;i++){
      const t=((i-x)*c+(j-y)*s)/length;
      if(t<0||t>=1)continue;
      const d=(j-y)*c-(i-x)*s-r*flex*(4*t*(1-t));
      const h=Math.abs(d),side=d<0?-1:1;
      const phase=(t-.42*h/length+.035*side)*veins;
      const corrugation=Math.abs(phase-Math.round(phase));
      const scallop=Math.abs(3*phase-Math.round(3*phase));
      const profile=slender?4*t*(1-t):2.78*Math.sqrt(t)*(1-t)*(.93+.24*t);
      const reach=r*profile*(1-(slender?.026:.145)*corrugation-.07*scallop);
      const opacity=clamp(reach+.55-h);
      if(!opacity)continue;
      const mid=clamp(.65+.013*length*(1-t)-h);
      const vein=clamp(.88-corrugation*length/veins)*(.71-.32*t);
      const across=lean+roll*(t-.5)+side*(fold+.12*Math.sin(tau*phase)-.47*h/r);
      const along=.41*(t-.44)+flex*d/r;
      const inv=1/Math.sqrt(1+across*across+along*along);
      const pigment=(age+.13*t+.042*side+.072*(rand()-.5))*(1-.65*Math.max(mid,vein));
      paint(i,j,opacity,(c*along-s*across)*inv,(s*along+c*across)*inv,Math.max(.18,pigment));
    }
  }
  function shoot(x,y,angle,l,young,pine){
    const c=Math.cos(angle),s=Math.sin(angle);
    const pigment=.33+.2*rand()+(young?.28:0);
    model?.bud(x,y,angle,l,young,pigment);
    shaft(x,y,angle,l,1.3,.6,0,.09);
    const n=Math.round(l*(pine?.86:.91));
    for(let i=0;i<n;i++){
      const t=(i+rand()*.85)/n,side=i%2?1:-1;
      const bx=x+c*l*t,by=y+s*l*t;
      const spread=(pine?.93:1.28)*(1-(young?.51:.63)*t)*(young?.90:1);
      const a=angle+side*spread*(.46+.76*rand());
      const m=clamp(pigment+.105*t+.12*(rand()-.5)+(young?.16:0));
      if(pine){
        const len=(45+43*rand())*(1-.21*t),bend=(rand()-.5)*len*.27;
        const div=.047+.164*rand();
        for(const sign of [-1,1])shaft(bx,by,a+sign*div,len*(.84+.25*rand()),
          young?1.62:1.43,.41,bend+sign*len*.021,m,(rand()-.5)*.93);
      }else{
        // A projected whorl still has a broad, light end when the
        // individual radial needles become too small to resolve.
        const len=(16+19*rand())*(1-.20*t);
        shaft(bx,by,a,len,(young?1.61:1.18)+.78*rand(),young?1.13:.77,(rand()-.5)*len*.29,m,(rand()-.5)*.94);
      }
    }
  }
  return {shaft,blade,shoot};
}
