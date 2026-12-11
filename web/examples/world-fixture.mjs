const mesh={positions:[0,0,0,.3,0,0,0,.3,0],indices:[0,1,2]};
const node=(id,position)=>({id,position,mesh});
export const lab={
  format:'this.world/1',seed:42,
  scene:{version:'2',title:'Two observers, one wall',
    nodes:[node('alpha',[-2,0,0]),node('beta',[2,0,0]),node('wall',[0,1,0]),node('target',[-3,.4,0]),node('platform',[0,.2,4])]},
  simulation:{
    actors:[{id:'alpha',speed:2,sight:8,spawnJitter:.08},{id:'beta',speed:2,sight:8}],
    bodies:[
      {id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[.2,1,1.3]}},
      {id:'target',mode:'fixed',shape:{kind:'sphere',radius:.18}},
      {id:'platform',mode:'kinematic',shape:{kind:'box',halfExtents:[.4,.2,.4]}},
    ],
    paths:[{id:'platform',keys:[{tick:0,position:[0,.2,4]},{tick:120,position:[3,.2,4]}]}],
  },
};
