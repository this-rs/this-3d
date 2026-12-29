// Fixed first-person lenses at walking endpoint. Pitch is an offset from
// route(1), yaw follows the same convention as the inertial walker.
const routes={
  roche:{x:.055,z:-4.43,pitch:-.53,sx:-1.58,sz:-4.85,heading:-Math.PI/2,ticks:92},
  sable:{x:-9.235,z:-32.51,pitch:-.51,sx:-7.56,sz:-32.81,heading:Math.PI/2,ticks:90},
  herbe:{x:3.1,z:-5.7,pitch:-.02,sx:1.25,sz:-6.335,heading:-Math.PI/2,ticks:96},
  terre:{x:1.09,z:-3.24,pitch:-.55,yaw:Math.PI/2,sx:.675,sz:-.12,heading:0,ticks:142},
};

export function stepRoute(site){
  if(!Object.hasOwn(routes,site))return;
  const {x,z,pitch,yaw=0,sx,sz,heading,ticks}=routes[site];
  const camera={x,z,pitch,yaw,grazing:true,footContact:false};
  const start={x:sx,z:sz,yaw:heading,heading,distance:0,elapsed:0,footContact:true};
  // Give the player time to brake under normal ground friction.
  const walkDuration=ticks/60,duration=(ticks+24)/60;
  const controls=t=>({forward:t<walkDuration-1e-8?1:0,run:false});
  return {camera,start,duration,walkDuration,controls};
}
