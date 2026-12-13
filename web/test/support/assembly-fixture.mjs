export const definition={
  format:'this.assembly/1',id:'beacon',revision:2,
  materials:[{id:'metal',baseColor:'#445566'},{id:'signal',baseColor:'#12cd90'}],
  nodes:[
    {id:'base',material:'metal',position:[0,.5,0],primitive:{kind:'box',width:1,height:1,depth:1}},
    {id:'lamp',parent:'base',material:'signal',position:[0,.72,0],primitive:{kind:'sphere',radius:.22}},
  ],
  fixedColliders:['base'],
};
export const worldSource={format:'this.world/1',scene:{version:'2',nodes:[]}};
export const instances=[
  {name:'west',assembly:{id:'beacon',revision:2},placement:[-2,0,0],colors:[{material:'signal',baseColor:'#f49117'}]},
  {name:'east',assembly:{id:'beacon',revision:2},placement:[2,0,0]},
];
