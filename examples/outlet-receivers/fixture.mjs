export function fixture() {
  const nx = 6, nz = 4;
  return {
    stepSeconds:0.004,
    basin:{
      nx, nz, dx:0.2, dz:0.3, gravity:9, boundary:'reflecting', allowDry:true,
      depth:Array(nx*nz).fill(0.6),
      outlets:[
        {side:'+x', index:1, crest:0.15, coefficient:0.75},
        {side:'-z', index:2, crest:0.10, coefficient:0.60},
      ],
    },
    vessels:[
      {side:'+x', index:1, area:0.40, initialDepth:0.12, capacityDepth:0.50},
      {side:'-z', index:2, area:0.70, initialDepth:0.22, capacityDepth:0.60},
    ],
  };
}
