// Fixed geographic addresses for the two planting charts in placement.js.
// The square at level zero encloses a full disc of projected radius 2R.
// Authoring and saves can name a location without loading the renderer.
export const radius=6371000;

export function checkCoordinates(lat,lon){
  if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180)
    throw new RangeError('Expected latitude within ±90° and longitude within ±180°');
}

export function planetCell({lat,lon},level){
  checkCoordinates(lat,lon);
  if(!Number.isInteger(level)||level<0||level>25)
    throw new RangeError('Expected a cell level between 0 and 25');
  // Avoid assigning a different owner because sin(π) or cos(π/2)
  // carries a signed rounding residue. The front chart owns the seam.
  const pole=Math.abs(lat)===90;
  const a=lat*(Math.PI/180),b=lon*(Math.PI/180);
  const front=pole||Math.abs(lon)<=90;
  const cos=pole?0:Math.cos(a);
  const scale=2*radius/(1+(Math.abs(lon)===90?0:Math.abs(cos*Math.cos(b))));
  const u=Math.abs(lon)===180?0:scale*cos*Math.sin(b),v=-scale*Math.sin(a);
  const step=2**(25-level);
  const column=Math.floor((u+2**24)/step),row=Math.floor((v+2**24)/step);
  const chart=front?'front':'back';
  return {chart,level,column,row,key:`nadir/1/${chart}/${level}/${column}/${row}`};
}
