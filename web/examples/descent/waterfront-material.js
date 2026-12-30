import {surfaceDetailGLSL} from '../../presentation/surface-detail.js';
import {DataArrayTexture,RepeatWrapping,LinearFilter,LinearMipmapLinearFilter} from 'three';

// Terrain coordinates on the quays, metres along and across the grain on
// joinery. The two wooden layers share a cut but only the deck has seams.
export const timber=0,tile=1,lime=2,masonry=3,deck=4,gravel=5,glass=6,lettering=7,display=8;
const spans=[[2.4,1.6],[2.16,2.4],[3.6,3.6],[2.85,2.1],[2.4,1.6],[1.35,1.35]];
export {spans as waterfrontSpans};
const size=256,area=size*size;
const fract=x=>x-Math.floor(x);
const edge=x=>Math.abs(fract(x+.5)-.5);
const ease=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
const mix=(a,b,t)=>a+(b-a)*t;
function hash(x,y){
  let h=Math.imul(x,73856093)^Math.imul(y,19349663)^149391;
  h=Math.imul(h^(h>>>16),2246822507);
  h=Math.imul(h^(h>>>13),3266489909);
  return ((h^(h>>>16))>>>0)/2147483648-1;
}

// Wrap the lattice, including the derivative at the edge. All wavelengths
// are baked before filtering. The shader never hashes a subpixel tile.
function field(x,y,w,h=w){
  const u=fract(x)*w,v=fract(y)*h;
  const i=Math.floor(u),j=Math.floor(v),a=ease(u-i),b=ease(v-j);
  const r=(i+1)%w,t=(j+1)%h;
  return mix(mix(hash(i,j),hash(r,j),a),mix(hash(i,t),hash(r,t),a),b);
}

let master;
function bake(){
  const data=new Uint8ClampedArray(4*area*spans.length),height=new Float32Array(area);
  for(let layer=0;layer<spans.length;layer++){
    const [width,depth]=spans[layer];
    for(let j=0;j<size;j++)for(let i=0;i<size;i++){
      const index=i+j*size,pixel=4*(index+layer*area);
      const x=(i+.5)/size,y=(j+.5)/size;
      const cloud=field(x,y,5),chip=field(x,y,23),grain=field(x,y,76),grit=hash(i,j);
      let gain=1,relief=0,rough=.8;
      if(layer===timber||layer===deck){
        // Fibres bow around knots. A darker porous band marks latewood.
        const row=Math.floor(8*y),board=hash(row,41);
        const dx=edge(x+.34*board),dy=fract(8*y)-.5+.23*board;
        const knot=Math.exp(-430*dx*dx-24*dy*dy);
        const warp=y+.006*field(x,y,3,9)+.003*field(x,y,7,23)+.026*knot;
        const pore=field(x,warp,9,119),band=field(x,warp,3,54);
        const ring=Math.sin(6.2831853*(warp*67+.28*band));
        const cut=layer===deck?1-ease((edge(8*y)+.007*grain-.009)/.055):0;
        const split=ease((field(x,warp,7,89)-.60)*4);
        const plank=layer===deck?.14*board:0;
        gain=(.96+plank+.16*band+.16*pore+.13*ring+.07*grit-.31*knot-.38*split)*(1-.82*cut);
        relief=.0008*ring+.0011*pore-.002*split-.009*cut;
        rough=.61+.09*pore+.17*cut;
      }else if(layer===tile||layer===masonry){
        const roof=layer===tile;
        // Clay overlaps downslope in staggered courses. Stone joints
        // wander with the aggregate and the widths change from row to row.
        const v=8*y+(roof?.009:.074)*chip+.016*grain;
        const row=(Math.floor(v)+8)%8;
        const cols=roof?9:5+Math.round(hash(row,7));
        const u=x*cols+(roof?.5*(row%2):hash(row,4)+.09*chip+.024*grain);
        const tone=hash((Math.floor(u)+cols)%cols,row);
        const joint=1-ease(Math.min(edge(u)*(roof?15:16),edge(v)*(roof?9:11))-.14);
        if(roof){
          const roll=Math.cos(6.2831853*u),lap=fract(v);
          gain=.94+.15*tone+.08*chip+.06*grain+.05*grit-.09*roll+.13*lap-.39*joint;
          relief=.012*lap-.006*roll-.005*joint+.0007*grain;
          rough=.66+.09*tone+.13*joint;
        }else{
          gain=.98+.19*tone+.11*cloud+.12*chip+.13*grain+.09*grit-.47*joint;
          relief=.003*chip+.002*grain+.001*grit-.014*joint;
          rough=.83+.08*grain;
        }
      }else if(layer===lime){
        // Soft wash over a coarse cast with small exposed sand pockets.
        const pit=ease((grain+.35*grit-.57)*3);
        gain=.96+.11*cloud+.075*chip+.075*grain+.068*grit-.21*pit;
        relief=.003*cloud+.0018*chip+.0009*grit-.002*pit;
        rough=.86+.06*grit;
      }else{
        const pebble=ease((grain+.31*grit+.18*chip)*2);
        gain=.81+.18*chip+.21*grit+.34*pebble+.11*cloud;
        relief=.003*chip+.0017*grit+.006*pebble;
        rough=.88-.14*pebble;
      }
      height[index]=relief;
      data[pixel+2]=128*gain;
      data[pixel+3]=255*rough;
    }
    // Store slopes, not unit normals. Distant mips converge to a flat
    // surface with the average diffuse colour of this particular layer.
    for(let j=0;j<size;j++)for(let i=0;i<size;i++){
      const pixel=4*(i+j*size+layer*area);
      const dx=height[j*size+(i+1)%size]-height[j*size+(i+size-1)%size];
      const dy=height[i+size*((j+1)%size)]-height[i+size*((j+size-1)%size)];
      data[pixel]=128-64*size*dx/width;
      data[pixel+1]=128-64*size*dy/depth;
    }
  }
  return new Uint8Array(data.buffer);
}

export function waterfrontMaterial(){
  master??=bake();
  const texture=new DataArrayTexture(master,size,size,spans.length);
  texture.wrapS=texture.wrapT=RepeatWrapping;
  texture.generateMipmaps=true;
  texture.minFilter=LinearMipmapLinearFilter;
  texture.magFilter=LinearFilter;
  texture.anisotropy=8;
  texture.needsUpdate=true;
  return texture;
}

export const finishGLSL=/* glsl */`
${surfaceDetailGLSL}
uniform highp sampler2DArray cladding;
uniform sampler2D shopSheet;
const vec2 period[6]=vec2[6](${spans.map(([u,v])=>'vec2('+u+','+v+')').join(',')});
vec3 finishSurface(vec3 site,vec3 finish,vec3 base,vec3 n,vec3 view,vec3 vis){
  int kind=int(floor(finish.z+.5));
  vec2 du=dFdx(finish.xy),dv=dFdy(finish.xy);
  SurfacePixel wall=surfacePixel(site);
  vec3 px=wall.dx,py=wall.dy;
  if(kind==${lettering}||kind==${display}){
    vec3 dye=textureGrad(shopSheet,finish.xy,du,dv).rgb;
    float dusk=1.-smoothstep(-.04,.25,sun.y);
    if(kind==${lettering})return daySurface(dye,n,view,.47,vis)+dye*(.11+.78*dusk);
    vec3 reflected=reflect(-view,n);
    float fresnel=dayFresnel(dot(view,n),.047);
    return dye*(.33+.36*dusk)*(1.-fresnel)+dayHorizon(reflected)*fresnel;
  }
  if(kind==${glass}){
    vec3 reflected=reflect(-view,n);
    float sky=smoothstep(-.16,.19,reflected.y);
    float fresnel=dayFresnel(dot(view,n),.055);
    return daySurface(base,n,view,.31,vis)+dayHorizon(reflected)*fresnel*(.32+.68*sky);
  }
  vec2 scale=period[kind],q=finish.xy/scale;
  vec4 cut=textureGrad(cladding,vec3(q,float(kind)),du/scale,dv/scale);
  // A second cut through the render supplies pores below the scale of
  // a board or brick. Rotate the cut to keep it off the joint lattice.
  vec2 micro=finish.yx*vec2(1.7,-1.7);
  float pores=detailWeight(wall.span,width_pore);
  const vec3 mean=vec3(128./255.,128./255.,.48);
  vec3 fine=mean;
  if(pores>0.)fine=mix(mean,textureGrad(cladding,vec3(micro,float(${lime})),
                 du.yx*vec2(1.7,-1.7),dv.yx*vec2(1.7,-1.7)).rgb,pores);
  vec2 slope=(cut.rg*255.-128.)/128.+vec2(-1.,1.)*(fine.gr*255.-128.)/200.;
  // The derivatives carry the orientation through each face, including
  // the mirrored camera and the two sides of the overhanging eaves.
  vec3 right=cross(py,n),up=cross(n,px);
  vec3 t=right*du.x+up*dv.x,b=right*du.y+up*dv.y;
  float orient=sign(dot(right,px));
  float strength=orient*inversesqrt(max(1.e-14,max(dot(t,t),dot(b,b))));
  vec3 detail=normalize(n+(t*slope.x+b*slope.y)*strength);
  float tone=cut.b*(255./128.)*(.76+.5*fine.b);
  vec3 dye=base*tone;
  if(kind==${deck}){
    // Worn traffic band, two rows of iron fixings near the ends.
    float across=abs(finish.x);
    vec2 delta=vec2(across-1.42,abs(fract(finish.y*5.)-.5)*.2);
    float width=max(length(du),length(dv));
    float nail=(1.-smoothstep(.007,.017+width,length(delta)))*detailWeight(width,width_nail);
    dye=mix(dye,vec3(.033,.029,.026),nail);
    dye*=1.-.24*smoothstep(1.15,1.78,across);
  }
  return daySurface(dye,detail,view,cut.a,vis);
}`;
