import * as THREE from 'three';

// Each outcrop is a footprint in the horizontal plane. The coordinates are
// bearing, range (metres), height above sea level (metres), two radii in
// bearing/log-range, shear, and the degree of cliff erosion. Both the eye and
// the water sample the same range layers around the centre of the bay.
const outcrops=[
  [-.78,398,41,.262,.256,.66,.37],
  [-.723,272,18,.24,.13,.61,.92],
  [-.52,309,14,.034,.15,.4,.68],
  [-.482,296,11,.026,.067,-.24,.84],
  [-.5,215,5.6,.108,.103,.58,.47],
  [-.53,205,4.7,.04,.05,-.05,.89],
  [-.437,257,4,.015,.022,.24,.72],
  [-.39,342,17,.018,.024,.1,.97],
  [-.367,343,23,.011,.033,.51,.73],
  [-.41,360,7,.01,.027,-.47,.73],
  [-.35,319,10,.021,.047,.09,.58],
  [-.322,296,3.8,.022,.025,.13,.61],
  [-.256,454,13,.013,.028,.53,.78],
  [-.223,463,5,.029,.03,.28,.67],
  [-.191,442,5,.008,.02,.61,.89],
  [-.166,492,8,.029,.02,.28,.44],
  [-.134,484,7,.017,.019,.28,.81],
  [-.91,980,145,.435,.39,.61,.12],
  [-.635,830,107,.298,.36,-.57,.29],
  [-.456,895,63,.179,.24,.64,.59],
  [-.351,798,41,.108,.166,-.33,.24],
  [-.24,776,15,.062,.07,.45,.83],
  [-.21,734,5,.048,.048,.87,.21],
  [-.657,2200,319,.403,.48,.48,.14],
  [-.385,1730,175,.22,.266,-.77,.08],
  [-.242,2140,95,.131,.177,-.78,.10],
  [-.893,4250,720,.44,.38,-.46,.06],
  [-.552,5030,825,.315,.32,.6,.03],
  [-.433,3720,790,.237,.317,-.97,.0],
  [-.272,4080,583,.127,.259,.75,.03],
  [-.277,3990,636,.123,.164,-.85,.02],
  [-.165,4850,484,.146,.234,.33,.04],
  [-.122,5080,395,.113,.163,.63,.03],
  [-.081,6110,200,.131,.21,.71,.13],
  [-.144,6530,187,.088,.178,.72,.01],
  [.392,5780,128,.125,.25,-.28,.05],
  [.318,6930,77,.041,.19,.41,.13],
  [.747,795,39,.235,.17,-.41,.63],
  [.62,594,16,.129,.19,-.54,.7],
  [.478,712,7,.034,.046,-.66,.56],
  [.44,673,19,.011,.036,.65,.86],
  [.416,690,4,.008,.032,.31,.26],
  [.494,733,7,.039,.096,.48,.02],
  [.534,1550,58,.076,.13,-.41,.27],
  [.868,2200,235,.308,.21,.77,.1],
  [.64,1490,92,.143,.17,.33,.07],
  [.623,4300,241,.218,.24,-.56,.10],
  [.972,6790,1192,.376,.39,.66,.04],
  [.79,6150,870,.246,.21,-.57,.03],
];

// Keep a separate horizon at each range. A near islet can hide a cliff
// from the waterline and reveal it to an observer on a higher deck.
const width=3072,rows=1490;
const da=2.8/width,dr=.003;
export const coastBands=[
  {start:150,end:530,seed:295,step:3},
  {start:530,end:1450,seed:800,step:10},
  {start:1450,end:11000,seed:3900,step:24},
];
export const bandHeight=320,gutter=16;
const height=bandHeight-2*gutter,dy=.30/height;
const atlasHeight=bandHeight*coastBands.length;
const radius=r=>150*Math.exp(r*dr);
const angle=x=>(x+.5)*da-1.4;

function relief(){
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
  // Rasterise the intersecting headlands on a logarithmic polar grid.
  // Storing height divided by range makes projection a horizon sweep.
  const h=new Float32Array(rows*width);
  for(const [az,range,peak,w,d,shear,cliff] of outcrops){
    const r0=Math.log(range/150)/dr;
    const edge=1.28*w;
    for(let x=Math.max(0,Math.floor((az-edge+1.4)/da));x<width&&angle(x)<az+edge;x++){
      const dx=(angle(x)-az)/w;
      const mid=r0+shear*dx*d/dr;
      const last=Math.min(rows-1,mid+1.3*d/dr);
      for(let r=Math.max(1,Math.floor(mid-1.3*d/dr));r<last;r++){
        const dz=(r-mid)*dr/d;
        const q=dx*dx+dz*dz;
        if(q>1.55)continue;
        // Basalt shelves with a crumbling lip, softer inland summits.
        const mantle=1-Math.sqrt(q+.021);
        const rock=1-q*q*q;
        const value=peak/range*(.135+mantle+(rock-mantle)*cliff);
        const i=x+r*width;
        h[i]=Math.max(h[i],value);
      }
    }
  }
  for(let r=1;r<rows-1;r++){
    const z=r*dr;
    const inv=150/radius(r);
    for(let x=1,i=r*width+1;x<width-1;x++,i++){
      const m=h[i];
      if(!m)continue;
      // Warp the watershed before carving progressively finer gullies.
      const a=angle(x),u=a+.016*noise(13*a,7*z);
      const v=z+.022*noise(8*a,13*z);
      const fold=noise(13*u+3*v,8*v);
      const drainage=Math.abs(noise(29*u+6*v,16*v+fold*.74));
      const ridge=Math.abs(noise(61*u-15*v+drainage*.84,24*v+fold));
      const fault=noise(157*u+26*v,56*v+ridge);
      const scree=noise(250*a+37*z,131*z+drainage);
      const grit=noise(690*a,330*z);
      const cut=.23*fold-.245*drainage-.104*ridge+.035*fault+.013*scree+.008*grit;
      h[i]=m-.002+Math.min(.122,m+.005)*cut-inv*.015;
    }
  }
  return h;
}

// Estimate diffuse sky visibility from the elevation of terrain around
// the hit. Work in a local tangent plane, at three logarithmic distances.
function openness(h,i,x,r){
  let horizon=0;
  for(let d=1;d<=16;d*=4){
    const u=d*4,k=d*width;
    if(x<u||x+u>=width||r<d||r+d>=rows)break;
    const v=h[i];
    const elevation=(Math.max(0,h[i-u]-v)+Math.max(0,h[i+u]-v))/(u*da)+
      (Math.max(0,h[i-k]-v)+Math.max(0,h[i+k]-v))/(d*dr);
    horizon+=elevation/(4+elevation);
  }
  return 1-horizon/3;
}

// Grow stands on moderate slopes before lighting the atlas. Draw from
// far to near and test each branch against the actual rock face.
function plantCoast(h,data,layer,boundaries){
  let seed=50181;
  const random=()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  for(let r=boundaries[1]-1;r>1;r--){
    const metres=radius(r),band=Number(r>=boundaries[0]);
    const {start,end}=coastBands[band];
    const range=Math.round(1+254*(metres-start)/(end-start));
    const base=band*bandHeight+gutter;
    // Candidates per log-polar cell scale with its footprint in m².
    const chance=metres*metres*da*dr/17;
    for(let x=2,i=r*width+2;x<width-2;x++,i++){
      const ground=h[i]*metres;
      if(ground<2.8||random()>chance)continue;
      const dz=(h[i+width]-h[i-width])/(2*dr)+h[i];
      const dx=(h[i+2]-h[i-2])/(4*da);
      if(dx*dx+dz*dz>1.45)continue;
      const grove=.51+.26*Math.sin(x*.038+r*.03)+.23*Math.sin(x*.014-r*.086)+.18*Math.cos(x*.087-r*.11);
      if(random()>grove)continue;
      const length=(4.3+8.8*random())*Math.min(1.,.18+.068*ground);
      const crown=length*(.154+.115*random())/(metres*da);
      const stem=Math.atan(h[i])/dy;
      const tip=Math.atan(h[i]+length/metres)/dy;
      const lean=(random()-.6)*crown*.61;
      const green=.63+.37*random();
      const exposure=.54+.43*random();
      const shade=data[layer+4*(x+width*(base+Math.floor(stem)))];
      for(let y=Math.floor(stem);y<Math.min(height,tip);y++){
        const u=(y+.5-stem)/(tip-stem);
        const widthAt=u<.12?.35:Math.max(.4,crown*Math.pow(1.-u,.72)*(.58+.54*random()));
        const axis=x+lean*u;
        for(let j=Math.max(1,Math.ceil(axis-widthAt));j<=Math.min(width-2,axis+widthAt);j++){
          const pixel=4*(j+(base+y)*width);
          if(data[pixel+3]&&data[layer+pixel+3]<range)continue;
          const side=(j-axis)/widthAt;
          if(Math.abs(side)>.58&&random()<.33)continue;
          const vertical=.21+.44*random();
          const nx=(.73*side+.31*(random()-.5))*Math.sqrt(1.-vertical*vertical);
          data[pixel]=128+127*nx;
          data[pixel+1]=255*vertical;
          data[pixel+2]=255*green;
          data[pixel+3]=255;
          data[layer+pixel]=shade*(1.-.52*u);
          data[layer+pixel+1]=255*exposure*(.37+.63*u);
          data[layer+pixel+2]=255*Math.sqrt(metres/11000);
          data[layer+pixel+3]=range;
        }
      }
    }
  }
}

// The colour atlas has real depth jumps at occlusions. Iterating those
// depths can send adjacent frames to opposite sides of a cliff. Limit
// the gradient of *inverse* range, which controls angular displacement.
// Store this smaller field in the upper alpha channel of the same texture.
export const depthBlock=8;
function packParallax(data,offset,{start,end,step}){
  const w=width/depthBlock,h=height/depthBlock;
  const lo=new Float32Array(w*h),hi=new Float32Array(w*h);
  const inverse=Float32Array.from({length:256},(_,code)=>{
    const range=start+(end-start)*(code-1)/254;
    return 254*(1/range-1/end)/(1/start-1/end);
  });
  for(let y=0;y<height;y++){
    const row=Math.floor(y/depthBlock)*w;
    for(let x=0;x<width;x++){
      lo[row+Math.floor(x/depthBlock)]+=inverse[data[offset+4*(x+y*width)+3]];
    }
  }
  // Propagate the tightest upper and lower bounds from both directions.
  function constrain(i,j){
    lo[i]=Math.min(lo[i],lo[j]+step);
    hi[i]=Math.max(hi[i],hi[j]-step);
  }
  for(let i=0;i<lo.length;i++){
    lo[i]/=depthBlock*depthBlock;
    hi[i]=lo[i];
    if(i%w)constrain(i,i-1);
    if(i>=w)constrain(i,i-w);
  }
  for(let i=lo.length-1;i>=0;i--){
    if((i+1)%w)constrain(i,i+1);
    if(i+w<lo.length)constrain(i,i+w);
    data[offset+4*(i%w+Math.floor(i/w)*width)+3]=1+.5*(lo[i]+hi[i]);
  }
}

export function createCoast(){
  // Lower half stores two normal components, foliage and coverage. The second
  // half stores shadow slope, sky visibility, sqrt of range for shading
  // and a higher precision layer-local range for parallax.
  const h=relief(),layer=4*width*atlasHeight,data=new Uint8ClampedArray(layer*2);
  // Search for terrain that blocks the sunlight along the actual horizontal
  // sun bearing. Record the highest obstruction slope for all elevations.
  // Log-range makes the offsets of the shadow samples independent of range.
  const boundaries=coastBands.map(({end})=>Math.ceil(Math.log(end/150)/dr));
  const offsets=new Int32Array(32),scale=new Float64Array(32),inv=new Float64Array(32);
  for(let x=1;x<width-1;x++){
    let first=0,count=0,band=0;
    const dx=Math.sin(.26-angle(x)),dz=Math.cos(.26-angle(x));
    for(let s=.0028;s<.87;s*=1.33){
      const f=Math.sqrt(1+2*s*dz+s*s);
      const nx=Math.round(x+Math.atan2(s*dx,1+s*dz)/da);
      if(nx<0||nx>=width)break;
      offsets[count]=Math.round(Math.log(f)/dr)*width+nx-x;
      scale[count]=f;
      inv[count]=1/s;
      count++;
    }
    for(let r=1,i=x+width;r<rows-1;r++,i+=width){
      if(r>=boundaries[band]){
        if(band+1===coastBands.length)break;
        band++;
        first=0;
      }
      if(h[i]<(first+.5)*dy)continue;
      const last=Math.min(height,Math.floor(Math.atan(h[i])/dy+.5));
      if(first>=last)continue;
      const range=radius(r);
      const {start,end}=coastBands[band];
      const localRange=1+254*(range-start)/(end-start);
      const opennessHere=openness(h,i,x,r);
      // A wall that spans several image rows must not reuse one normal.
      // Interpolate its angular tangent along the incoming polygon edge.
      const cut=band>0&&r===boundaries[band-1];
      const prev=cut?0:h[i-width],rise=h[i]-prev;
      const x0=(h[i-width-1]-h[i-width+1])/(2*da);
      const x1=(h[i-1]-h[i+1])/(2*da);
      const nz=rise/dr+h[i];
      let shade=-.1;
      for(let k=0;k<count;k++){
        const j=i+offsets[k];
        if(j>=h.length||j<0)break;
        shade=Math.max(shade,(h[j]*scale[k]-h[i])*inv[k]);
      }
      for(let y=first;y<last;y++){
        const j=4*(x+(band*bandHeight+gutter+y)*width);
        const t=(Math.tan((y+.5)*dy)-prev)/rise;
        const nx=x0+t*(x1-x0);
        const normal=127/Math.sqrt(1+nx*nx+nz*nz);
        data[j]=128+normal*nx;
        data[j+1]=normal*2;
        data[j+3]=255;
        data[layer+j]=255*(shade+.12);
        data[layer+j+1]=255*opennessHere;
        data[layer+j+2]=255*Math.sqrt(range/11000);
        data[layer+j+3]=localRange;
      }
      first=last;
    }
  }
  plantCoast(h,data,layer,boundaries);
  // Extend only parallax depth above the skyline. A ray from a high
  // camera can clear the initial cylinder and still hit a more distant
  // face. Its first lookup must find the range of that ridge. Coverage
  // and the premultiplied shading channels stay zero outside the rocks.
  for(let band=0;band<coastBands.length;band++){
    const start=layer+4*(band*bandHeight+gutter)*width;
    // Fill empty bearings from either side at the waterline. A boat
    // approaching an isolated rock can see its edge move across columns
    // that were originally open sea.
    let last=-1;
    for(let x=0;x<=width;x++){
      const index=start+4*x+3;
      if(x<width&&!data[index])continue;
      const left=last<0?data[index]:data[start+4*last+3];
      const right=x===width?left:data[index];
      for(let j=last+1;j<x;j++){
        data[start+4*j+3]=left+(right-left)*(j-last)/(x-last);
      }
      last=x;
    }
    for(let row=1;row<height;row++){
      const offset=start+4*width*row;
      for(let j=offset+3;j<offset+4*width;j+=4){
        if(!data[j])data[j]=data[j-4*width];
      }
    }
    packParallax(data,start,coastBands[band]);
  }
  const texture=new THREE.DataTexture(new Uint8Array(data.buffer),width,atlasHeight*2);
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return {texture,dispose(){texture.dispose();}};
}

export const coastShader=/* glsl */`
uniform sampler2D coast;
vec4 shadeCoast(vec2 uv,vec3 ray,vec3 sky,vec3 sunDir,vec3 sunColor,vec3 mistColour){
  float az=atan(ray.x,-ray.z);
  vec4 rock=textureLod(coast,uv,0.);
  if(rock.a<.001)return vec4(0.);
  vec3 slopes=rock.rgb/rock.a;
  vec3 sampleInfo=textureLod(coast,uv+vec2(0.,.5),0.).rgb/rock.a;
  vec3 tangent=vec3(cos(az),0.,sin(az));
  vec3 front=vec3(-sin(az),0.,cos(az));
  // Only front-facing slopes appear in a horizon sweep.
  vec2 slopeXY=vec2(slopes.x*2.-1.,slopes.y);
  vec3 n=normalize(tangent*slopeXY.x+vec3(0.,slopeXY.y,0.)+front*sqrt(max(0.,1.-dot(slopeXY,slopeXY))));
  float relief=sampleInfo.x-.12;
  float openness=sampleInfo.y;
  float rangeMetres=11000.*sampleInfo.z*sampleInfo.z;
  float altitude=rangeMetres*ray.y/length(ray.xz);
  // Distorted strata run through the local cliff faces. Water bands and
  // the change from grassland to high exposed rock follow world height.
  vec3 p=vec3(az,asin(ray.y),sampleInfo.z);
  p.xy+=vec2(dot(p.yz,vec2(.12,.48)),dot(p.xz,vec2(.09,.55)));
  float fractures=textureLod(vapour,p*vec3(13.71,7.8,5.63),0.).r;
  float mottling=textureLod(vapour,p*vec3(53.,47.,3.)+fractures*.38,0.).r;
  float strata=textureLod(vapour,p*vec3(17.,48.,5.)+vec3(.06,fractures*.28+mottling*.21,.03),0.).r;
  float dry=smoothstep(.15,2.4,altitude+.9*fractures);
  float grass=smoothstep(.38,.93,n.y+.48*(mottling-.5))*dry*(1.-smoothstep(195.,585.,altitude));
  vec3 stone=mix(vec3(.145,.141,.15),vec3(.356,.294,.252),smoothstep(.21,.76,strata));
  vec3 leaves=mix(vec3(.05,.061,.036),vec3(.133,.169,.087),fractures);
  vec3 albedo=mix(stone,leaves,grass)*(.57+.81*mottling)*(.41+.59*dry);
  // Persistent snow collects on sheltered high benches, while steep
  // exposed rock and the warmer lower slopes remain bare.
  float snowline=515.+103.*(fractures-.5)+78.*(strata-.5);
  float snow=smoothstep(snowline,snowline+96.,altitude)*smoothstep(.31,.82,n.y+.31*(mottling-.5));
  albedo=mix(albedo,vec3(.72,.79,.87)*(.8+.24*strata),snow);
  float slope=sunDir.y/length(sunDir.xz);
  float shadow=smoothstep(relief-.022,relief+.022,slope);
  float light=shadow*max(0.,dot(n,sunDir));
  float dusk=1.-smoothstep(.085,.29,sunDir.y);
  vec3 fogLight=mix(vec3(.26,.33,.41),vec3(.189,.136,.142),dusk)*clamp(length(sunColor),.45,1.);
  vec3 ambient=mix(fogLight,mistColour,.112)*(.31+.5*n.y)*(.23+.77*openness)*vec3(.69,.85,1.13);
  vec3 cliff=albedo*(ambient+sunColor*light*1.14);
  vec3 needles=mix(vec3(.026,.046,.023),vec3(.178,.222,.081),mottling)*slopes.z;
  vec3 canopy=needles*(ambient+sunColor*(.089*shadow+1.63*light)*openness);
  cliff=mix(cliff,canopy,smoothstep(.04,.53,slopes.z));
  // Integrate an exponentially decreasing aerosol concentration along
  // the camera-to-surface path. A zero multiplier gives unobscured rock.
  float z=max(.001,altitude/178.);
  float density=rangeMetres*(.000058+.000139*(1.-exp(-z))/z)*atmosphereStrength;
  float low=exp(-altitude/125.);
  vec3 mist=mix(fogLight,min(mistColour,sky),.14+.42*low)*mix(vec3(.50,.64,.78),vec3(.94,.94,.9),low);
  vec3 colour=mix(cliff,mist,1.-exp(-density));
  // Premultiply the encoded radiance before filtering the coastline.
  return vec4(colour/(1.+colour),1.)*rock.a;
}
`;
