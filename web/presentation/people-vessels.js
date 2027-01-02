// Compatibility only for assets without a generated field.
// Surface landmarks on the People lead in bind pose, in millimetres.
// Each path follows a superficial vein. The fourth coordinate is visibility
// after attenuation by the tissue above it. Wide supports account for the
// spacing of body vertices and the diffusion of light through skin.
const bands=new Map();
let limb=true;
const band=y=>Math.floor(y/25);
function path(radius,...points){
  for(let i=1;i<points.length;i++){
    const [x,y,z,a]=points[i-1],[u,v,w,b]=points[i];
    const dx=u-x,dy=v-y,dz=w-z;
    const segment={limb,x,y,z,a,dx,dy,dz,da:b-a,
      invLength2:1/(dx*dx+dy*dy+dz*dz),invRadius2:1/(radius*radius)};
    for(let k=band(Math.min(y,v)-radius);k<=band(Math.max(y,v)+radius);k++){
      if(!bands.has(k))bands.set(k,[]);
      bands.get(k).push(segment);
    }
  }
}

// Dorsal metacarpal network, radial side of the wrist, cephalic vein.
const wrist=[240,857,22,.86],forearm=[218,963,-5,.74];
path(10,[211,729,40,0],[227,760,47,.64],[234,811,42,.73],wrist,
  [229,886,21,.78],[223,925,11,.64],forearm);
path(13,forearm,[207,997,-4,.59],[205,1033,-13,.72],[185,1080,-25,.49],
  [175,1110,-29,.32],[168,1170,-22,.38],[159,1240,-24,.24],
  [170,1300,-16,.28],[154,1350,8,.21],[136,1390,20,0]);
path(9,[216,737,0,0],[237,772,7,.6],[241,801,18,.84],wrist);
path(8,[204,733,60,0],[221,779,57,.58],[234,811,42,.73]);
path(9,[241,801,18,.84],[232,832,-6,.43],[225,866,-17,.25],[211,905,-33,0]);

// Inner wrist, median antebrachial and cubital branches.
const elbow=[172,1045,-14,.56];
path(11,[199,823,57,0],[210,866,34,.5],[203,904,18,.75],[191,945,5,.64],
  [190,975,2,.48],[182,1006,-3,.58],elbow,[154,1086,-30,.36],[134,1140,-32,0]);
path(10,elbow,[186,1019,-4,.49],[207,997,-4,.59]);
path(12,[230,880,-15,0],[214,940,-40,.38],[188,1001,-68,.44],
  [177,1067,-88,.24],[150,1110,-92,0]);

limb=false;
// Ankle above the shoe. The rest of the lower leg is covered by leggings.
path(9,[87,74,-26,0],[81,96,-18,.57],[85,119,-10,.46],[89,151,-21,.12]);
path(8,[85,119,-10,.46],[106,112,6,.35],[126,97,0,0]);

// Abdominal wall, clavicle, external jugular and nape.
path(16,[97,1080,78,0],[83,1134,79,.24],[75,1174,72,.28],[86,1220,66,0]);
path(13,[75,1174,72,.28],[58,1156,88,.17],[32,1124,112,0]);
const neck=[41,1493,16,.39];
path(14,[145,1364,18,0],[95,1403,42,.23],[60,1433,41,.32],[38,1461,26,.36],neck);
path(10,neck,[44,1523,17,.32],[47,1555,12,.24],[58,1597,5,0]);
path(12,[60,1433,41,.32],[34,1413,55,.18],[16,1380,82,0]);
path(15,[128,1375,-81,0],[88,1430,-99,.16],[57,1470,-94,.23],[35,1520,-70,0]);

path(9,[48,1586,-13,0],[62,1611,-21,.16],[66,1651,-29,.2],[58,1680,-41,.13],[42,1728,-41,0]);
// Temporal, forehead and faint lateral orbital tributaries.
const temple=[67,1650,48,.26];
path(7,[66,1592,17,0],[66,1620,34,.17],temple,[65,1674,51,.23],[51,1712,58,0]);
path(6,temple,[58,1669,74,.19],[43,1685,87,.17],[29,1714,86,0]);
path(5,[61,1625,71,0],[52,1621,84,.14],[38,1618,95,.1],[26,1615,102,0]);

function spot(x,y,z,r){
  const f=Math.max(0,1-(x*x+y*y+z*z)/(r*r));
  return f*f;
}

// Warm capillary beds are most apparent over the malar region, nose,
// ears, knuckles and joints. Keep this field continuous across materials.
function perfusion(x,y,z){
  if(y>1540)return .48*spot(x-41,y-1605,z-92,45)+.43*spot(x,y-1610,z-121,24)
    +.54*spot(x-79,y-1617,z-6,36)+.24*spot(x,y-1578,z-114,29);
  if(y<200)return .28*spot(x-102,y-106,z+25,59);
  return .42*spot(x-211,y-766,z-23,77)+.31*spot(x-184,y-709,z-25,58)
    +.33*spot(x-165,y-1096,z+88,64)+.12*spot(x-30,y-1385,z-67,104);
}

// Bake once before skinning. Position-only sampling keeps UV splits welded.
// Return interleaved vein absorption and diffuse blood supply, both in [0,1].
export function skinVessels(geometry,region,profile){
  const p=geometry.attributes.position;
  const data=new Float32Array(p.count*2);
  if(region!=='body'&&region!=='face'&&region!=='head')return data;
  // A single warp for all connected segments, with a different phase
  // on either side. The reference mesh is fitted by skinLandmarks.
  const key=profile?Math.imul(profile.seed,0x9e3779b1):0;
  const gain=profile?Math.min(1.18,(1.13+.21*(profile.age-40)/55-.27*profile.skin)*
    Math.exp(-.03*profile.fatMm)*(.85+.15*profile.blood)):1;
  for(let i=0;i<p.count;i++){
    const sx=1000*p.getX(i),x=Math.abs(sx),y=1000*p.getY(i),z=1000*p.getZ(i);
    // Offset each side independently while preserving branch junctions.
    const phase=profile?((sx>0?key>>>16:key&65535)+1)*.00009587:0;
    const shift=profile?Math.min(x/30,1)*(y>1540?2.3:4.7):0;
    const u=x+2.2*Math.sin(.066*y+.033*sx+.046*z+phase)+shift*Math.sin(.027*y+phase);
    const w=z+1.9*Math.sin(.036*y-.05*sx+.02*z-phase)+shift*Math.sin(.021*x-.014*y+phase);
    const segments=profile?.surface?null:bands.get(band(y));
    let vein=0;
    if(segments)for(const s of segments){
      if(s.limb&&profile?.atlas)continue;
      const a=u-s.x,b=y-s.y,c=w-s.z;
      const t=Math.min(1,Math.max(0,(a*s.dx+b*s.dy+c*s.dz)*s.invLength2));
      const d=a-t*s.dx,e=b-t*s.dy,f=c-t*s.dz;
      const falloff=1-(d*d+e*e+f*f)*s.invRadius2;
      if(falloff>0)vein=Math.max(vein,(s.a+t*s.da)*falloff*falloff);
    }
    const tone=Math.sin(.093*sx+.125*y+.056*z)*Math.sin(.19*z-.048*y+.12*sx);
    data[2*i]=Math.min(1,gain*vein*(.9+.1*tone));
    data[2*i+1]=Math.min(1,.17+.092*tone+.12*vein+perfusion(x,y,z));
  }
  return data;
}

// Keep the two activation channels in the same attribute. Fingers and
// forearms respond to grip, upper arms to elbow torque. Weighting by bone
// prevents the gripping hand from making the ipsilateral leg flush.
export function vascularWeights(mesh,position,profile){
  const base=skinVessels({attributes:{position}},mesh.material.name,profile);
  const out=new Float32Array(4*position.count);
  const {skinIndex,skinWeight}=mesh.geometry.attributes;
  const bones=mesh.skeleton?.bones;
  const groups=bones?.map(({name})=>{
    if(/^(Left|Right)Hand/.test(name))return [1,0];
    if(/^(Left|Right)ForeArm/.test(name))return [.74,.26];
    if(/^(Left|Right)(Arm|ElbowArc)/.test(name))return [.09,.91];
    return null;
  });
  const rig=profile?.surface&&groups&&skinIndex&&skinWeight;
  for(let i=0;i<position.count;i++){
    out[4*i]=base[2*i];
    out[4*i+1]=base[2*i+1];
    if(!rig)continue;
    for(let k=0;k<4;k++){
      const group=groups[skinIndex.getComponent(i,k)];
      if(!group)continue;
      const weight=skinWeight.getComponent(i,k);
      out[4*i+2]+=weight*group[0];
      out[4*i+3]+=weight*group[1];
    }
  }
  return out;
}
