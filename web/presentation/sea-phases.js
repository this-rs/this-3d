// Each repeat-wrapped texture layer has a different wavelength and direction.
// Transform the full displacement in double precision before dropping whole
// turns. The shader adds only the local point, using the same two basis vectors.
function periodic(name,layers,driftInTurns=false){
  const values=Object.values(layers);
  const shader='uniform vec2 '+name+'['+values.length+'];\n'+
    Object.keys(layers).map((layer,i)=>{
      const [a,b,c,d]=values[i];
      return `vec2 ${layer}(vec2 p){return mat2(${a},${b},${c},${d})*p+${name}[${i}];}`;
    }).join('\n');
  return {
    shader,
    create:()=>new Float32Array(2*values.length),
    update(out,x,z,driftX,driftZ){
      for(let i=0;i<values.length;i++){
        const [a,b,c,d,rate]=values[i];
        const du=driftInTurns?driftX:a*driftX+c*driftZ;
        const dv=driftInTurns?driftZ:b*driftX+d*driftZ;
        out[2*i]=(a*x+c*z-rate*du)%1;
        out[2*i+1]=(b*x+d*z-rate*dv)%1;
      }
    },
  };
}

// Columns of the UV matrix, then the share of the wind drift.
export const rippleFrame=periodic('ripplePhase',{
  longUV:[.099,0,0,.204,1],
  obliqueUV:[.83*.218,-.55*.414,.55*.218,.83*.414,.66],
  crosswindUV:[.8*.057,.6*.082,-.6*.057,.8*.082,.52],
  capillaryUV:[.97,0,0,.97,.29],
  fineUV:[1.18,.88,-.88,1.18,.24],
  eddyUV:[.054,0,0,.054,0],
});

// Foam uses material coordinates in the wind frame. Only the two large
// eddies drift in opposite directions, measured in whole atlas turns.
export const foamFrame=periodic('foamPhase',{
  coarseUV:[.084,0,0,.117,-1],
  reverseUV:[0,.077,.091,0,1],
  curlUV:[.26,0,0,.17,0],
  coreUV:[.176,0,0,.342,0],
  foldUV:[1.41*.24,.63*.353,-.63*.24,1.41*.353,0],
  frothUV:[.89,0,0,.89,0],
  beadsUV:[1.51,0,0,1.51,0],
},true);

export function updatePhases(state,time,wind){
  const {x,y:z}=state.bedOffset;
  state.gridShift.set((.5*x)%1,(.5*z)%1);
  const drift=time*Math.min(1.3,wind*.12);
  rippleFrame.update(state.ripplePhase,x,z,.24*drift,.73*drift);
  foamFrame.update(state.foamPhase,.913*x-.408*z,.408*x+.913*z,17*time/4096,-23*time/4096);
  // One launch cycle lasts .54 s. All three seed increments are integer
  // thousandths of a turn. The two water pulses have independent periods.
  const cycle=time/.54,tau=2*Math.PI;
  state.sprayClock.set(cycle%1,Math.floor(cycle)%1000,14.8*time%tau,23.1*time%tau);
}
