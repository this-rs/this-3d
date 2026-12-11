export const scene = {
  version:'2', title:'This 3D · dropping crystal',
  camera:{kind:'perspective',position:[4,3.8,6],target:[0,.9,0],fov:42},
  lights:[{kind:'ambient',color:'#9ab8e7',intensity:1.75},{kind:'directional',color:'#fff1d2',intensity:2.5,direction:[-3,-5,-3]}],
  textures:[{id:'floor-grid',kind:'procedural',procedural:{type:'checker',scale:12,colorA:'#283752',colorB:'#354969'}}],
  materials:[{id:'floor',baseColorTexture:'floor-grid',roughness:.88,doubleSided:true},
    {id:'crystal',baseColor:'#f09351',metallic:.15,roughness:.32}],
  nodes:[
    {id:'ground',material:'floor',mesh:{positions:[-3,0,-3,3,0,-3,3,0,3,-3,0,3],
      uvs:[0,0,1,0,1,1,0,1],indices:[0,2,1,0,3,2]}},
    {id:'crystal',material:'crystal',position:[0,2.4,0],rotation:[0,20,0],mesh:{
      positions:[0,.53,0,-.48,0,0,0,0,-.48,.48,0,0,0,0,.48,0,-.53,0],
      indices:[0,2,1,0,3,2,0,4,3,0,1,4,5,1,2,5,2,3,5,3,4,5,4,1],winding:'cw'}},
  ],
};
