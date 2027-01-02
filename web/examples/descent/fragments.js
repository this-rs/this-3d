import {Vector3} from 'three';
import {createPlacement,randomStream} from './placement.js';
import {crownShadow} from './plant-light.js';
import {groundMix} from './ground-form.js';
import {paved,bridgehead} from './basin.js';
import {noise} from './site.js';

const tau=Math.PI*2;
export const fragmentLimit=576;

// Two irregular rings closed at both poles. The same indexed shell
// fits wind-broken chips, soil crumbs and the smoother lake shingle.
const shells=new Map();
export function fragmentShell(n){
  if(!shells.has(n)){
    const shell=[];
    for(let i=0;i<n;i++){
      const j=(i+1)%n;
      shell.push(2*n,j,i, i,j,i+n, j,j+n,i+n, 2*n+1,i+n,j+n);
    }
    shells.set(n,shell);
  }
  return shells.get(n);
}
export function shellNormals(points,normals,shell,a,b){
  for(const n of normals)n.set(0,0,0);
  for(let k=0;k<shell.length;k+=3){
    const i=shell[k],j=shell[k+1],l=shell[k+2];
    a.subVectors(points[j],points[i]).cross(b.subVectors(points[l],points[i]));
    normals[i].add(a);normals[j].add(a);normals[l].add(a);
  }
}
const shell=fragmentShell(5);

export function scatterFragments(map,origin,height,detail,sun,shade,plan,vertex,index){
  const {strength,inverse}=crownShadow(sun);
  const points=Array.from({length:12},()=>new Vector3());
  const normals=points.map(()=>new Vector3()),a=new Vector3(),b=new Vector3();
  const slope=new Float32Array(3);
  let count=0;

  function piece(point,radius,angle,random){
    const {x,z,u,v,sign}=point;
    if(sign>0&&(paved(u,v)||bridgehead(u,v,sign)))return;
    if(plan.gap(x,z)<radius)return;
    const bed=height(x,z,slope);
    if(!(bed>.19))return;
    const length=Math.hypot(slope[0],slope[1],slope[2]);
    const up=length?Math.max(0,slope[1]/length):1;
    const nx=length?slope[0]/length:0,nz=length?slope[2]/length:0;
    const mix=map.atLake?groundMix(null,u,v,bed,up):groundMix(origin,x,z,bed,up);
    if(mix.sand>.24||mix.snow>.12)return;
    const soil=mix.earth+.085*mix.grass;
    if(random()>=1.3*mix.rock+.84*soil)return;
    const y=detail===height?bed:detail(x,z);
    if(!(y>.19))return;
    // A little fine gravel survives on bare earth. Only exposed rock
    // sheds the large elongated splinters.
    const earth=random()*(mix.rock+soil)>=mix.rock+.18*mix.earth;
    const r=radius*(earth?.66:.43+.57*mix.rock);
    const thin=earth?.64+.32*random():.31+.46*random();
    const rise=r*(earth?.29+.24*random():.28+.45*random());
    // Nearby exposed flakes tend to share the same ledge.
    if(!earth&&up<.82)angle=Math.atan2(-nx,nz)+.56*noise(.57*u,.57*v)+.86*(random()-.5);
    const c=Math.cos(angle),s=Math.sin(angle),depth=.009+.29*r;
    const lip=earth?.46+.18*random():.61+.16*random();
    for(let i=0;i<5;i++){
      const t=tau*(i+.22*random())/5,span=r*(.76+.35*random());
      const along=span*Math.cos(t),across=thin*span*Math.sin(t);
      const dx=c*along-s*across,dz=s*along+c*across;
      // Project tangent metres onto xz before fitting the rim. Without
      // this foreshortening a chip on a steep face stretches downslope.
      const tilt=(nx*dx+nz*dz)/(1+up);
      const px=x+dx-nx*tilt,pz=z+dz-nz*tilt;
      const surface=detail(px,pz),low=detail===height?surface:Math.min(height(px,pz),surface);
      if(!(low>.12))return;
      points[i+5].set(px,low-depth,pz);
      points[i].set(x+(px-x)*lip,y+(surface-y)*lip+rise*(.35+.49*random()),z+(pz-z)*lip);
    }
    points[10].set(x,y+rise,z);
    points[11].set(x,Math.min(y,bed)-2*depth,z);

    shellNormals(points,normals,shell,a,b);
    const anchor=[x,y,z],gain=(.74+.44*random())*shade.light(x,z);
    const ochre=random(),tone=earth?[.91+.14*ochre,.74+.09*ochre,.56+.07*ochre]:[.93+.18*ochre,.96,1.06-.22*ochre];
    let base;
    for(let i=0;i<12;i++){
      const n=normals[i].normalize();
      const exposure=i===10?1:i<5?.89:.48;
      const light=gain*exposure*(.23+.11*n.y+.37*strength*Math.max(0,n.dot(sun)));
      const id=vertex(points[i],n,anchor,tone.map(v=>v*light),Number(earth));
      if(!i)base=id;
    }
    for(const i of shell)index.push(base+i);
    // Attenuate sub-texel contacts on the existing 24 texels/m chart.
    const contact=!earth&&r<.095?0:Math.min(1,24*r*Math.sqrt(thin));
    shade.stamp(x,z,r,.36*contact);
    if(strength)shade.stamp(x-.7*rise*inverse*sun.x,z-.7*rise*inverse*sun.z,.84*r,.31*strength*contact);
    count++;
  }

  // At the inlet keep the whole scatter in its original chart when
  // changing landing sites, as for the larger stones. Elsewhere use the
  // same planetary seed cells as the trees, with independent priorities.
  const source=map.atLake?createPlacement():map,groups=[];
  // Sample the narrow dirt path more densely before thinning by cover.
  source.woods(map.atLake?.4:.66,15,738193,(p,random,seed)=>{
    const patch=noise(.51*p.u+.24*p.v,.51*p.v-.24*p.u);
    const density=Math.min(1,(15-Math.hypot(p.x,p.z))/10)**2;
    if(random()<density*(.66+.48*patch))groups.push({p,seed});
  });
  // Bound the worst case without favouring the first rows of a disc.
  groups.sort((a,b)=>a.seed-b.seed);
  for(const {p,seed} of groups){
    const random=randomStream(seed^0x56decd81);
    const size=.034+.094*random()**3,axis=tau*random(),n=1+Math.floor(4*random()**2);
    for(let i=0;i<n;i++){
      if(count>=fragmentLimit)return;
      const t=axis+2.6*(random()-.5),d=i?size*(1.4+4.1*random())/p.k:0;
      const q=map.project(p.u+d*Math.cos(t),p.v+d*Math.sin(t),p.sign);
      const radius=i?size*(.32+.43*random()):size;
      piece(q,radius,q.turn+axis+1.6*(random()-.5),randomStream(seed+Math.imul(i,952217)));
    }
  }
}
