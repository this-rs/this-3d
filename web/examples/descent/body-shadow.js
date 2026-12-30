// Project each joint once into the sun's footprint at the water plane.
// Segments crossing the interface have one endpoint in each medium.
export function createBodyShadow(sun){
  const slopeHeight=Math.max(.015,sun.y);
  const k=1/Math.sqrt(1.333**2-1+sun.y**2);
  const buffer=new Float32Array(14*3),footprint=new Float32Array(4);
  // Orthogonal coordinates on the solar disc and distance towards the
  // source. A circular joint casts an ellipse on the snow at low sun.
  const horizontal=Math.hypot(sun.x,sun.z);
  const a=horizontal?sun.x/horizontal:1,b=horizontal?sun.z/horizontal:0;
  const frame=new Float32Array([b,-a*sun.y,sun.x,0,horizontal,sun.y,-a,-b*sun.y,sun.z]);
  const centre=new Float32Array(4),joints=new Float32Array(21*4);
  const bounds=new Float32Array(4),soles=new Float32Array(12);
  const uniforms={solarFrame:{value:frame},walkerOrigin:{value:centre},walkerJoints:{value:joints},
    walkerBounds:{value:bounds},soleEnds:{value:soles},
    bodyLight:{value:buffer},bodyBounds:{value:footprint},beamSlope:{value:new Float32Array([
    sun.x/slopeHeight,sun.z/slopeHeight,sun.x*k,sun.z*k])}};
  function joint(i,p,r,dx=0,dy=0,dz=0){
    const x=p.x-centre[0]+dx,y=p.y-centre[1]+dy,z=p.z-centre[2]+dz;
    const u=b*x-a*z,v=horizontal*y-sun.y*(a*x+b*z);
    joints[4*i]=u;
    joints[4*i+1]=v;
    joints[4*i+2]=x*sun.x+y*sun.y+z*sun.z;
    joints[4*i+3]=r;
    bounds[0]=Math.min(bounds[0],u-r);
    bounds[1]=Math.min(bounds[1],v-r);
    bounds[2]=Math.max(bounds[2],u+r);
    bounds[3]=Math.max(bounds[3],v+r);
  }
  function update(points,feet,wetsuit=false){
    footprint[0]=footprint[1]=Infinity;
    footprint[2]=footprint[3]=-Infinity;
    for(let i=0;i<14;i++){
      const {x,y,z}=points[i],t=y*(y>0?1/slopeHeight:k);
      buffer[3*i]=x-t*sun.x;
      buffer[3*i+1]=z-t*sun.z;
      buffer[3*i+2]=y;
      // The largest capsule radius is .21 m. At the interface the
      // penumbra grows convexly with source height, so the two endpoint
      // boxes enclose a whole segment. Use the actual uploaded floats
      // and guard rounding when projecting a distant high-altitude site.
      const u=buffer[3*i],v=buffer[3*i+1],h=buffer[3*i+2];
      const guard=.001+.000002*Math.max(Math.abs(u),Math.abs(v),Math.abs(h));
      const pad=.21+.027+.058*Math.max(0,h)+guard;
      footprint[0]=Math.min(footprint[0],u-pad);
      footprint[1]=Math.min(footprint[1],v-pad);
      footprint[2]=Math.max(footprint[2],u+pad);
      footprint[3]=Math.max(footprint[3],v+pad);
    }
    centre[3]=0;
    if(!feet||Math.max(points[2].y,points[3].y)<0)return;
    const pelvis=points[8],chest=points[7],crown=points[13],mouth=points[4];
    centre[0]=pelvis.x;centre[1]=pelvis.y;centre[2]=pelvis.z;centre[3]=1;
    bounds.fill(0);
    // Interpolate the spine and carry the shoulder direction to both
    // hip sockets. The legs must stay separate during a long stride.
    const dx=points[5].x-points[6].x,dz=points[5].z-points[6].z;
    const coat=wetsuit?.88:1;
    joint(0,pelvis,.161*coat);
    joint(1,pelvis,.142*coat,.43*(chest.x-pelvis.x),.43*(chest.y-pelvis.y),.43*(chest.z-pelvis.z));
    joint(2,chest,.166*coat);
    joint(3,chest,.074,.43*(crown.x-chest.x),.44*(crown.y-chest.y),.43*(crown.z-chest.z));
    joint(4,crown,.084,.33*(mouth.x-crown.x),-.193,.33*(mouth.z-crown.z));
    joint(5,crown,.098,0,-.088,0);
    if(wetsuit)joints.copyWithin(24,20,24);
    else joint(6,crown,.039,1.47*(mouth.x-crown.x),-.093,1.47*(mouth.z-crown.z));
    for(let i=0;i<2;i++){
      const sign=i?-1:1;
      joint(7+i,points[5+i],.083*coat);
      joint(9+i,points[9+i],.054);
      joint(11+i,points[i],.039);
      joint(13+i,pelvis,.103*coat,sign*.25*dx,0,sign*.25*dz);
      joint(15+i,points[11+i],.074*coat);
      // Fluid probes start on local +X, soles on the wearer's right (-X).
      const {heel,ball}=feet[1-i],toe=points[2+i];
      // The toe probe sits 71 mm above the sole, 150 mm along its
      // 175 mm axis. Recover the boot's up vector even on toe-off.
      const nx=toe.x-(heel.x+6*ball.x)/7;
      const ny=toe.y-(heel.y+6*ball.y)/7;
      const nz=toe.z-(heel.z+6*ball.z)/7;
      joint(17+i,heel,.061*coat,nx,ny,nz);
      joint(19+i,ball,.051*coat,.64*nx,.64*ny,.64*nz);
      const j=6*i;
      soles[j]=heel.x-centre[0];soles[j+1]=heel.y-centre[1];soles[j+2]=heel.z-centre[2];
      soles[j+3]=ball.x-centre[0];soles[j+4]=ball.y-centre[1];soles[j+5]=ball.z-centre[2];
    }
  }
  return {uniforms,update};
}

export const bodyShadow=/* glsl */`
uniform vec4 actor,beamSlope,bodyBounds;
uniform vec3 bodyLight[14];
#if defined(TREAD) || defined(FOOT) || defined(RIDGE) || defined(LITTORAL)
uniform mat3 solarFrame;
uniform vec4 walkerOrigin,walkerBounds,walkerJoints[21];
uniform vec3 soleEnds[4];
// Signed distance in penumbra widths. Clip against the light ray so
// a boot on the far side of a ridge cannot darken the uphill receiver.
float limbEdge(vec3 p,vec4 start,vec4 end){
  vec4 axis=end-start;
  float t=clamp(dot(p.xy-start.xy,axis.xy)/max(.000001,dot(axis.xy,axis.xy)),0.,1.);
  vec4 q=start+t*axis;
  vec3 d=q.xyz-p;
  float width=.008+.0068*max(0.,d.z);
  return (length(vec3(d.xy,min(0.,d.z)))-q.w)/width;
}
float walkerShadow(vec3 local,vec4 bounds,vec4 joints[21],vec3 soles[4]){
  vec3 p=solarFrame*local;
  if(any(lessThan(p.xy,bounds.xy-.12))||any(greaterThan(p.xy,bounds.zw+.12)))return 0.;
  // One indexed traversal of the spine, shoulder line and limbs. Avoid
  // expanding a capsule intersection per bone in the shore fragment.
  const ivec2 links[17]=ivec2[17](
    ivec2(0,1),ivec2(1,2),ivec2(2,3),ivec2(3,4),ivec2(4,5),ivec2(5,6),ivec2(7,8),
    ivec2(7,9),ivec2(9,11),ivec2(13,15),ivec2(15,17),ivec2(17,19),
    ivec2(8,10),ivec2(10,12),ivec2(14,16),ivec2(16,18),ivec2(18,20));
  float edge=1.;
  for(int i=0;i<17;i++){
    edge=min(edge,limbEdge(p,joints[links[i].x],joints[links[i].y]));
    if(edge<=-1.)break; // full umbra, smoothstep is already saturated
  }
  float contact=1.;
  for(int i=0;i<2;i++){
    vec3 heel=soles[2*i],foot=soles[2*i+1]-heel;
    float t=clamp(dot(local-heel,foot)/max(.0001,dot(foot,foot)),0.,1.);
    contact=min(contact,length(local-heel-t*foot));
  }
  // One silhouette and one solar attenuation across all the joints.
  // Ambient occlusion stays at the actual sole as the heel lifts.
  float mask=.76*(1.-smoothstep(-1.,1.,edge));
  return mix(mask,.98,1.-smoothstep(.032,.122,contact));
}
#endif
float segmentShade(vec3 p,int i,int j,float radius){
  vec3 start=bodyLight[i],axis=bodyLight[j]-start;
  float t=clamp(dot(p.xy-start.xy,axis.xy)/max(.00001,dot(axis.xy,axis.xy)),0.,1.);
  vec3 v=start+axis*t-p;
  float penumbra=.027+.058*max(v.z,0.)+.047*max(-p.z,0.);
  return smoothstep(-radius,0.,v.z)*(1.-smoothstep(radius*.55,radius+penumbra,length(v.xy)))
    *radius/(radius+.58*penumbra);
}
// A refracted bed hit is at or below the reference plane. Do not
// inline the entire articulated walker a second time in the water path.
float waterShadow(vec2 position,float h){
  if(actor.w<.5||distance(position,actor.xy)>7.)return 0.;
  vec3 p=vec3(position-h*(h<0.?beamSlope.zw:beamSlope.xy),h);
  // Below the interface both penumbra terms can grow with depth.
  // Reject only beyond their combined reach, in refracted coordinates.
  float pad=(.058+.047)*max(-h,0.);
  if(any(lessThan(p.xy,bodyBounds.xy-pad))||any(greaterThan(p.xy,bodyBounds.zw+pad)))return 0.;
  // Both the exposed shore and the refracted lake bed call this
  // function. Keep one call site for all ten submerged capsules.
  const ivec2 links[10]=ivec2[10](
    ivec2(8,7),ivec2(7,13),ivec2(5,9),ivec2(9,0),ivec2(8,11),ivec2(11,2),
    ivec2(6,10),ivec2(10,1),ivec2(8,12),ivec2(12,3));
  const float radii[10]=float[10](.21,.13,.079,.058,.108,.078,.079,.058,.108,.078);
  float mask=0.;
  for(int i=0;i<10;i++)
    mask=max(mask,segmentShade(p,links[i].x,links[i].y,radii[i]));
  return mask;
}
float swimmerShadow(vec2 position,float h){
  #if defined(TREAD) || defined(FOOT) || defined(RIDGE) || defined(LITTORAL)
    if(h>0. && walkerOrigin.w>.5){
      if(actor.w<.5||distance(position,actor.xy)>7.)return 0.;
      return walkerShadow(vec3(position.x,h,position.y)-walkerOrigin.xyz,walkerBounds,walkerJoints,soleEnds);
    }
  #endif
  return waterShadow(position,h);
}
`;
