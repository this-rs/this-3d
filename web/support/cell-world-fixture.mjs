// A strip of streamed ground cells and a walker, shared by the cell tests and
// the browser witness. Not part of the published API.
export const SIZE=4, COLUMNS=8, ROWS=3;
export const bodyOf=([i,j])=>`cell-${i}-${j}`;
export const cells=()=>{
  const out=[];
  for(let i=0;i<COLUMNS;i++)for(let j=0;j<ROWS;j++)out.push([i,j]);
  return out;
};
/** Every cell is a fixed box, 0.5 m thick, whose top is at y = 1; none is in the world until it is published. */
export const worldSource=()=>({format:'this.world/1',scene:{version:'2',nodes:[
  ...cells().map(cell=>({id:bodyOf(cell),position:[cell[0]*SIZE,.75,cell[1]*SIZE],primitive:{kind:'box',width:SIZE,height:.5,depth:SIZE}})),
  {id:'walker',position:[4,1,4],primitive:{kind:'sphere',radius:.3}}]},
  simulation:{actors:[{id:'walker',speed:3}],bodies:cells().map(cell=>({id:bodyOf(cell),mode:'fixed',activation:'streamed',shape:{kind:'box',halfExtents:[SIZE/2,.25,SIZE/2]}}))}});
// East along the middle row, back west before the cells ahead have arrived, east again, a weave, then home.
// It stays inside columns 1 to 6, so every cell it asks for exists.
export const route=tick=>tick<150?[1,0]:tick<190?[-1,0]:tick<400?[1,0]:tick<470?[.6,.5]:tick<540?[.6,-.5]:tick<900?[-1,0]:[0,0];
export const TICKS=960;
