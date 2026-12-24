import * as THREE from 'three';

// Horizon profiles in azimuth and elevation, radians. Near sea stacks
// partially occlude increasingly distant headlands on both sides of the bay.
const ridges=[
  [.05,[-.82,0,-.7,.062,-.62,.085,-.588,.076,-.561,.079,-.529,.039,-.497,.029,-.486,.006,-.461,0]],
  [.067,[-.433,0,-.423,.022,-.411,.026,-.407,.044,-.401,.048,-.393,.04,-.388,.023,-.366,.013,-.356,0]],
  [.08,[-.347,0,-.34,.009,-.321,.005,-.315,0]],
  [.16,[-1.42,0,-1.15,.135,-.976,.063,-.85,.127,-.724,.094,-.608,.137,-.575,.115,-.51,.118,
    -.462,.086,-.413,.076,-.381,.044,-.34,.052,-.311,.038,-.271,.036,-.268,.012,-.232,.008,-.218,0]],
  [.23,[.544,0,.573,.008,.593,.027,.628,.034,.672,.058,.724,.043,.762,.049,.842,.011,.856,0]],
  [.36,[-1.34,0,-.96,.205,-.775,.125,-.669,.163,-.515,.102,-.454,.14,-.38,.115,
    -.356,.125,-.321,.09,-.274,.082,-.228,.051,-.184,.047,-.154,.019,-.128,0]],
  [.57,[-1.56,0,-1.19,.15,-.866,.197,-.672,.113,-.608,.146,-.56,.171,-.526,.161,
    -.469,.216,-.44,.184,-.424,.193,-.395,.169,-.379,.175,-.324,.129,-.279,.146,-.215,.086,
    -.176,.093,-.126,.052,-.097,.04,-.079,.015,-.039,0]],
  [.64,[.428,0,.47,.015,.511,.014,.544,.037,.571,.029,.608,.047,.73,.079,.799,.062,
    .897,.097,1.05,.056,1.18,.065,1.29,.033,1.6,0]],
];

function profile(points,x){
  if(x<=points[0]||x>=points[points.length-2])return 0;
  let i=2;
  while(x>points[i])i+=2;
  const t=(x-points[i-2])/(points[i]-points[i-2]);
  return points[i-1]+t*(points[i+1]-points[i-1]);
}

// Build a fixed-view relief map once, then shade it in the same angular
// coordinates for both sky and water. Pack two normal components, exposed
// rock albedo and atmospheric distance. Alpha 255 denotes open sky.
export function createCoast(){
  const width=4096, height=448;
  const data=new Uint8ClampedArray(width*height*4);
  const relief=new Float32Array(width*height);
  const azimuth=new Float64Array(width);
  const step=.30/height;
  let seed=414884;
  const field=Float32Array.from({length:65536},()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/2147483648-1;
  });
  function noise(x,y){
    const i=Math.floor(x),j=Math.floor(y);
    let u=x-i,v=y-j;
    u=u*u*(3-2*u);v=v*v*(3-2*v);
    const a=i&255,b=(i+1)&255,c=(j&255)<<8,d=((j+1)&255)<<8;
    return (1-v)*((1-u)*field[c+a]+u*field[c+b])+v*((1-u)*field[d+a]+u*field[d+b]);
  }
  for(let x=0;x<width;x++){
    // Allocate extra samples near the forward axis, which covers most of
    // the visible cliffs. The inverse projection lives in applyCoast().
    const angle=Math.tan(((x+.5)/width-.5)*2*Math.atan(1.8*Math.PI))/1.8;
    azimuth[x]=angle;
    let first=0;
    for(const [distance,points] of ridges){
      const offset=distance*364;
      const h=profile(points,angle+.002*noise(angle*192,offset));
      if(h<=0)continue;
      const summit=h+Math.min(h,.062)*(
        .14*noise(angle*41,offset)+.077*noise(angle*91,offset)+
        .037*noise(angle*210,offset)+.022*noise(angle*513,offset)+.012*noise(angle*1100,offset));
      const last=Math.min(height,Math.floor((summit+.018)/step+.5));
      for(let y=first;y<last;y++){
        const i=x+y*width, j=i*4;
        const el=(y+.5)*step-.018;
        // Steep, vertically fractured basalt gives way to folded upland
        // slopes. Break up the columns with tilted strata and smaller talus.
        const a=angle+.22*el+.004*noise(angle*35,el*51+offset);
        const b=el-.1*angle+.002*noise(a*69,el*76);
        const large=noise(19*a,offset+17*b);
        const valley=Math.abs(noise(48*a+large*.51,offset+27*b));
        const fault=Math.abs(noise(111*a+large*.69,offset+51*b));
        const grain=noise(267*a,offset+210*b);
        const scree=noise(640*a,offset+540*b);
        const terrace=noise(69*a,offset+480*b);
        relief[i]=el*(.31+distance*2.7)+.033*large+.022*valley+.007*fault+
          .00092*grain+.00034*scree+.00027*terrace;
        data[j+2]=139+58*terrace+25*grain+31*scree-75*valley-24*fault;
        data[j+3]=255*(distance+.014*large+.021*valley);
      }
      first=Math.max(first,last);
    }
    for(let i=x+width*first;i<width*height;i+=width)data[4*i+3]=255;
  }
  // Estimate the front-facing normal in local tangent/up/view coordinates.
  // Never take a finite difference across two unrelated silhouettes.
  for(let x=1;x<width-1;x++){
    const dx=azimuth[x+1]-azimuth[x-1];
    for(let i=x;i<width*height&&data[i*4+3]<255;i+=width){
      const j=i*4,d=data[j+3];
      const l=Math.abs(data[j-1]-d)<4?relief[i-1]:relief[i];
      const r=Math.abs(data[j+7]-d)<4?relief[i+1]:relief[i];
      const b=i>=width&&Math.abs(data[j-4*width+3]-d)<4?relief[i-width]:relief[i];
      const t=Math.abs(data[j+4*width+3]-d)<4?relief[i+width]:relief[i];
      const nx=(r-l)/dx,ny=(t-b)/(2*step),s=127/Math.sqrt(1+nx*nx+ny*ny);
      data[j]=128+s*nx;
      data[j+1]=128+s*ny;
    }
  }
  const texture=new THREE.DataTexture(new Uint8Array(data.buffer),width,height);
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return {texture,dispose(){texture.dispose();}};
}

export const coastShader=/* glsl */`
uniform sampler2D coast;
vec3 applyCoast(vec3 ray,vec3 sky,vec3 sunDir,vec3 sunColor,vec3 haze){
  if(ray.y<-.018||ray.y>.28)return sky;
  float az=atan(ray.x,-ray.z);
  vec2 uv=vec2(.5+atan(1.8*az)/(2.*atan(1.8*3.14159265)),(asin(ray.y)+.018)/.30);
  vec4 rock=textureLod(coast,uv,0.);
  if(rock.a>=.9999)return sky;
  vec2 slope=(rock.rg*255.-128.)/127.;
  vec3 n=vec3(cos(az),0.,sin(az))*slope.x+vec3(0.,slope.y,0.)
      -ray*sqrt(max(.0,1.-dot(slope,slope)));
  float light=max(0.,dot(n,sunDir));
  float up=clamp(slope.y,0.,1.);
  float albedo=.29+.89*rock.b;
  vec3 ambient=vec3(.12,.17,.24)*(.33+.67*up)*haze;
  vec3 diffuse=sunColor*light*vec3(.225,.18,.135);
  float dry=smoothstep(.0,.012,ray.y);
  vec3 cliff=albedo*(ambient+diffuse)*(.64+.36*dry);
  float density=rock.a*(1.9+1.5*exp(-max(0.,ray.y)*24.));
  vec3 mist=haze*mix(vec3(.74,.82,.97),vec3(.95,.91,.9),exp(-max(0.,ray.y)*14.));
  vec3 distant=mix(cliff,mist,1.-exp(-density));
  return mix(distant,sky,smoothstep(.68,1.,rock.a));
}
`;
