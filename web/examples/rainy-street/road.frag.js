export default /* glsl */ `
varying vec3 world;
uniform sampler2D planar,planarDepth;
uniform mat4 projectionMatrix;
uniform sampler2D grain;
uniform vec2 size;
uniform float time;
uniform vec4 cars[8];
float sq(float x){return x*x;}
vec3 aggregate(vec2 p){return texture2D(grain,p/256.).rgb-.5;}
float hash(vec2 p){vec3 a=fract(vec3(p.xyx)*.1031);a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float beam(vec2 p,float width,float depth){return exp(-sq(p.x/width)-sq(p.y/depth));}
float edge(float d,float w,float aa){return 1.-smoothstep(w-aa,w+aa,abs(d));}

// Centres stay at least a wave radius from the edge of each cell. The two
// scales overlap, so a moving camera never reveals a clipped ring on a seam.
vec2 ring(vec2 p){
 vec2 cell=floor(p);
 float seed=hash(cell);
 // Change the impact point at every birth. Begin with zero amplitude
 // so neither the normal nor the reflected lamp jumps between impacts.
 float cycle=seed*4.+time*(1.9+seed*1.6);
 vec2 event=cell+floor(cycle)*vec2(13.71,7.23);
 vec2 d=fract(p)-.29-.42*vec2(hash(event+17.),hash(event-2.));
 float t=fract(cycle);
 float r=length(d),b=r-.247*t;
 float strength=exp(-1160.*b*b)*sin(b*105.)*(1.-t)*smoothstep(0.,.09,t);
 return d*inversesqrt(.00045+dot(d,d))*strength;
}
// Finite lamp reflected by a dielectric film. GGX with height-correlated
// Smith masking, including the incident cosine and inverse-square falloff.
// Both the microfacet lobe and the apparent lamp radius contribute to width.
float glint(vec3 lamp,vec3 v,vec3 n,float alpha){
 vec3 delta=lamp-world;
 float d2=max(dot(delta,delta),.04);
 vec3 l=delta*inversesqrt(d2),h=normalize(l+v);
 float nl=max(dot(n,l),0.),nv=max(dot(n,v),.001),nh=clamp(dot(n,h),0.,1.);
 float a2=alpha*alpha+.0049/d2;
 float D=a2/(3.141593*sq(1.-nh*nh*(1.-a2)));
 float V=.5/(nl*sqrt(a2+(1.-a2)*nv*nv)+nv*sqrt(a2+(1.-a2)*nl*nl));
 float F=.022+.978*pow(1.-clamp(dot(v,h),0.,1.),5.);
 return D*V*F*nl/d2;
}
void main(){
 vec2 p=world.xz; float x=p.x,z=p.y;
 bool sidewalk=world.y>.09;
 vec2 scr=gl_FragCoord.xy/size;
 vec2 footprint=fwidth(p);
 float px=max(footprint.x,footprint.y),aa=clamp(px*.45,.003,.035);
 float fine=1.-smoothstep(.006,.026,px);
 vec3 micro=aggregate(p*164.);
 vec3 grit=aggregate(p*38.);
 vec3 dents=aggregate(p*8.15);
 vec3 swell=aggregate(p*2.7);
 vec3 relief=aggregate(p*vec2(1.48,.81)+swell.rg*.18);
 float speck=micro.r*mix(.19,1.,fine);
 float coarse=grit.b*.65+dents.r*.35;
 float shadow=1.;
 float curb=min(abs(x-2.09),abs(x+5.42));
 float gutter=exp(-sq(curb*5.2));
 // A patched utility trench crossing the lane obliquely. The cut is
 // uneven and the bitumen at its edges stays darker than old aggregate.
 vec2 cut=vec2(x-.54,z+4.38+.152*(x-.54));
 float join=max(abs(cut.x)-1.47,abs(cut.y)-.266)
             +.048*dents.x+.017*grit.b+.009*speck;
 float repair=1.-smoothstep(-.02,.024,join);
 float seam=edge(join,.014+.012*dents.b,aa);
 // Broad depressions retain water; puddles have a distinct, broken lip.
 // Patches and the fall towards drains interrupt their contours.
 float channel=.225*beam(vec2(x-1.42,z+4.35),.47,1.56)
              +.22*beam(vec2(x+2.4,z+7.86),.92,1.39)
              +.189*beam(vec2(x-.12,z+3.44),.71,.78);
 float level=relief.b*.32+swell.b*.18+dents.b*.105+grit.r*.041
            +channel+.16*gutter-.095*repair+.024*seam;
 float pool=smoothstep(.094,.159,level);
 float wet=clamp(.26+.72*level+.52*pool,.08,.98);
 // Fine longitudinal tread scuffing and water displaced outwards by each
 // passing wheel. The dark swath fades as the film closes up again.
 float scuff=aggregate(vec2(82.*x,2.1*z)).g;
 float path=min(abs(abs(x-.34)-.853),abs(abs(x+3.24)-.853));
 float track=edge(path+.041*swell.x+.023*scuff,.119,.076);
 wet+=track*(.075+.09*scuff)*(1.-pool);
 for(int i=1;i<=3;i++){
   float after=cars[i].y-1.355-z;
   float wake=smoothstep(0.,.44,after)*exp(-max(0.,after)*.193);
   float e=abs(abs(x-cars[i].x)-.853)+.025*scuff+.012*grit.x;
   wet+=wake*(.087*edge(e-.151,.036,.034)-.225*edge(e,.105,.043));
 }
 wet=clamp(wet,.05,.996);
 float rough=.82-.67*wet+.08*coarse+.056*seam;
 float joint=0.,paver=0.;
 if(sidewalk){
   vec2 tile=vec2(1.48*x,z*2.);
   tile.x+=.5*mod(floor(tile.y),2.);
   paver=hash(floor(tile))-.5;
   vec2 gap=(.5-abs(fract(tile)-.5))/vec2(1.48,2.);
   joint=edge(min(gap.x,gap.y)+.004*grit.r,.006,aa);
   wet=clamp(.46+.22*paver+.11*swell.g+.16*level,.19,.78);
   rough=.67-.49*wet+.18*joint;
   shadow*=smoothstep(.04,.72,min(abs(x-5.45),abs(x+9.5)))*.56+.44;
 }else{
   shadow*=.62+.38*smoothstep(.012,.205,curb);
 }
 vec2 ripples=ring(p*1.92)+ring(p*3.1+48.7)*.69;
 float textureWeight=.13+.87*fine;
 vec2 slope=(micro.gb*.58*textureWeight+grit.rg*.55+dents.gb*.39)*rough
    +swell.xy*(.048+.21*rough)+ripples*(.108+.77*wet*wet)*textureWeight;
 vec2 uv=scr+vec2(.016,.089)*slope;
 vec3 viewDir=normalize(cameraPosition-world);
 if(sidewalk){
   // The reflected scene below this raised plane is displaced by 2h
   // relative to the road mirror. Reproject at the reflected object's
   // depth rather than translating all the storefronts by the kerb depth.
   vec4 delta=projectionMatrix*viewMatrix*vec4(0.,-2.*world.y,0.,0.);
   vec2 shiftUV=.5*(delta.xy-(2.*scr-1.)*delta.w);
   float estimate=gl_FragCoord.w;
   float z=texture2D(planarDepth,scr+shiftUV*estimate).r;
   float inverseZ=(2.*z-1.+projectionMatrix[2][2])/projectionMatrix[3][2];
   uv+=shiftUV*clamp(inverseZ,0.,estimate);
 }
 float spread=.0018+.196*rough*rough;
 float shift=.63*grit.b+.26*speck;
 vec3 refl=vec3(0.);
 float sum=0.;
 // The same HDR reflection is sharp in retained water and elongated
 // along the viewing direction on the rougher, exposed stones.
 for(int i=-5;i<=5;i++){
   float k=(float(i)+shift)/5.5;
   float w=exp(-3.2*k*k);
   vec2 r=uv+vec2(.102*spread*sin(k*33.+shift*8.),spread*k);
   refl+=textureLod(planar,r,rough*2.85+abs(k)*rough*1.97).rgb*w;
   sum+=w;
 }
 refl/=sum;
 float fresnel=.022+.978*pow(1.-clamp(viewDir.y,0.,1.),5.);
 vec3 illum=vec3(.010,.012,.017);
 illum+=vec3(.108,.065,.028)*beam(p-vec2(4.67,-10.52),2.3,3.1);
 illum+=vec3(.058,.034,.016)*beam(p-vec2(-8.60,-10.39),3.1,3.6);
 illum+=vec3(.064,.099,.156)*beam(p-vec2(-6.37,-12.05),2.3,1.65);
 illum+=vec3(.061,.047,.03)*beam(p-vec2(-1.63,-18.70),5.,5.);
 illum+=vec3(.026,.029,.035)*beam(p-vec2(.25,-5.7),2.6,3.8);
 vec3 shine=vec3(0.);
 vec3 normal=normalize(vec3(.24*slope.x,1.,.24*slope.y));
 float alpha=.042+.14*rough;
 for(int i=0;i<8;i++){
   vec2 at=cars[i].xy;
   vec2 f=cars[i].zw;
   vec2 q=vec2(dot(p-at,vec2(-f.y,f.x)),dot(p-at,f));
   vec2 gap=abs(q)-vec2(.66,1.71);
   float d=length(max(gap,vec2(0.)));
   float dark=smoothstep(.086,.755,d);
   vec2 tyre=abs(q)-vec2(.853,1.355);
   // The contact patch kills the glancing reflection at the rubber. Keep
   // the broader underbody penumbra brighter, with the wheel shadow
   // trailing slightly beyond the arch in the light from the windows.
   float patchShade=beam(tyre,.148,.247)+.61*beam(tyre-vec2(.05,.101),.212,.41);
   shadow*=(.097+.903*dark)*(1.-.966*min(1.,patchShade));
   if(i==6)continue;
   float ahead=max(.0,q.y-2.13);
   vec2 spot=vec2(abs(q.x)-.72,ahead-3.1);
   float fall=smoothstep(1.7,2.52,q.y)*beam(spot,.5+.28*ahead,5.);
   illum+=vec3(.066,.075,.09)*fall;
   // Only the oncoming lane and the lead car have unobstructed
   // sight lines to this stretch of asphalt. Suppress spill behind them.
   if(i<4&&!sidewalk){
     bool stop=i==0;
     float front=at.y+2.22;
     float reach=z-front;
     if(reach>0. && reach<23. && front<cameraPosition.z){
       float dx=stop?.75:.71;
       vec3 lamp=vec3(at.x,stop?.87:.69,front);
       float pair=glint(lamp+vec3(dx,0.,0.),viewDir,normal,alpha)
                 +glint(lamp-vec3(dx,0.,0.),viewDir,normal,alpha);
       vec3 power=stop?vec3(.89,.004,.001):vec3(1.37,1.58,1.93);
       shine+=power*pair*smoothstep(.01,.45,reach)*(1.-smoothstep(17.,23.,reach));
     }
     if(stop){
       illum+=vec3(.127,.004,.001)*beam(vec2(abs(x-at.x)-.68,reach-.26),.46,.63);
       // The two recessed plate lights throw a short cone behind the bumper.
       float lateral=abs(x-at.x)-.158;
       illum+=vec3(.11,.104,.09)*beam(vec2(lateral,reach-.32),.21,.37);
       if(reach>.03 && reach<4.){
         vec3 led=vec3(at.x,.681,at.y+2.215);
         float pair=glint(led+vec3(.158,0.,0.),viewDir,normal,alpha)
                   +glint(led-vec3(.158,0.,0.),viewDir,normal,alpha);
         shine+=vec3(.077,.071,.058)*pair*(1.-smoothstep(.73,3.,reach));
       }
     }
   }
 }
 float stripe=edge(x+1.51,.062,aa)*(1.-smoothstep(2.49,2.55,mod(-z+.84,4.5)));
 stripe=max(stripe,edge(x-1.89,.058,aa));
 if(z< -13.6 && z> -25.)stripe=0.;
 if(x> -5.38&&x<2.1){
   stripe=max(stripe,edge(z+12.65,.192,aa)*step(-1.49,x));
   if((z< -13.58&&z> -15.62)||(z< -23.8&&z> -25.6))stripe=max(stripe,edge(fract(1.18*x)-.5,.266,aa));
 }
 stripe*=smoothstep(-.35,.043,coarse+.16*speck)*(.9-.3*track);
 float graininess=1.+.52*speck+.31*coarse;
 float base=mix(.484+.14*swell.b-.089*repair-.053*track,2.48,stripe);
 if(sidewalk)base=(.4+.22*paver)*(1.-.72*joint);
 float specStrength=mix(.35,1.2,wet)*(.57+fresnel);
 if(!sidewalk){
   float seal=1.-.68*seam*(1.-pool);
   base*=seal;
   specStrength*=seal*(1.-.31*stripe*(1.-pool));
 }else specStrength*=1.-.81*joint;
 // Slotted drain inside a cast frame. Set the inset lower than the stripe.
 vec2 rim=abs(p-vec2(1.888,-3.96))-vec2(.168,.247);
 float drain=max(rim.x,rim.y);
 if(drain<.03){
   float slots=edge(fract((z+3.96)*16.+.5)-.5,.172,.074);
   float bars=max(slots,edge(x-1.888,.013,aa));
   float grate=mix(.064,.61,bars);
   float inset=1.-smoothstep(-.034,-.019,drain);
   float surface=mix(.37,grate,inset)+.21*edge(drain+.013,.003,aa);
   float cover=1.-smoothstep(-aa,aa,drain);
   base=mix(base,surface*.92,cover);
   specStrength=mix(specStrength,surface*.71,cover);
 }
 vec3 color=illum*base*graininess+refl*specStrength*(.98+rough*(.35*speck+.08*grit.g));
 // In deeper water the sharp planar image already carries the direct lamp.
 color+=shine*graininess*(.92-.56*pool)*(.87+.16*grit.g);
 color*=shadow;
 gl_FragColor=vec4(mix(color,vec3(.062,.059,.067),smoothstep(28.,107.,-z)*.39),1.);
}
`;
