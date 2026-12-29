import {smooth} from './planet-rings.js';

// Metres, measured along the vertical. The same anchored coordinate is
// used for every resolution. A parent samples only the bands it resolves.
// Fine material on the moving, 1/32 m contact grid is a separate residual.
export function groundRelief({basis,radius,noise,mixture}){
  // Project unit directions, not the camera or the displaced elevation.
  // Three oblique cuts through the Earth avoid a longitude/pole seam.
  function sample(x,z,y,up,step){
    if(y<=-.22)return 0;
    const d=(x*x+z*z)/(4*radius*radius),r=radius*(1-d),s=1/(1+d);
    const X=(x*basis[0]+r*basis[3]+z*basis[6])*s;
    const Y=(x*basis[1]+r*basis[4]+z*basis[7])*s;
    const Z=(x*basis[2]+r*basis[5]+z*basis[8])*s;
    const u=.8*X-.6*Z,v=.6*X+.8*Z,w=Y;
    const {rock,earth,grass,sand,snow}=mixture(x,z,y,up);
    const wet=smooth((y+.22)/.17);
    const roll=noise(.45*u+.16*w,.64*v-.27*w);
    const bend=noise(.94*v+.38*w,.73*w-.87*u+.35*roll);
    const a=u+.31*w+.19*roll,b=v-.42*w+.12*bend;
    let h=0;
    if(step>0){
      const large=smooth((1-step)/.75);
      const medium=smooth((.5-step)/.375);
      const small=smooth((.25-step)/.1875);
      const seam=noise(1.61*a+.32*b,1.42*b-.53*w);
      if(rock>0){
        // Jointed outcrops: a tilted bed with a steep exposed edge and
        // a second, transverse cut. Flat tops weather into angular lips.
        const layer=.54*v+.31*u+.27*w+.23*roll+.09*bend;
        const split=noise(2.24*b+.44*a,1.57*a-.78*w+.13*seam);
        const slip=layer-Math.floor(layer);
        const ledge=slip-smooth((slip-.68)/.32);
        const joint=1-smooth(Math.abs(split+.31*bend)/.33);
        h+=rock*(large*(.175*roll+.097*bend)+medium*(.24*ledge+.069*seam)
          +small*(.024-.068*joint+.038*split));
      }
      // Wind-packed snow bridges fine fractures, accumulating in long
      // sheltered banks. There are no synthetic footprints in this bed.
      if(snow>0)h+=snow*(large*.086*roll+medium*.052*noise(.51*a,1.38*b+.43*roll)
        +small*.026*noise(2.75*b+.71*bend,.86*a-.47*w));
      if(earth+grass>0){
        const root=noise(2.53*a-1.6*b,2.1*b+.66*w+.34*seam);
        h+=earth*(.025*large*roll+.018*medium*bend+.016*small*seam)
          +grass*(.054*large*roll+.037*medium*seam+.041*small*(smooth(.51+.84*root)-.5));
      }
      if(sand>0)h+=sand*(.018*large*roll+.012*medium*bend+.009*small*seam);
    }else{
      const grain=noise(6.13*a+2.7*b,5.3*b-3.1*w+.48*bend);
      const chips=noise(8.13*b-4.1*a,7.14*a-3.73*w+.22*grain);
      if(rock>0){
        const edge=noise(3.13*a-.71*b,4.35*b+.96*w+.11*chips);
        const slot=1-smooth(Math.abs(edge+.24*grain)/.38);
        h+=rock*(.032*grain+.015*chips+.013-.045*slot);
      }
      if(sand>0){
        // Uneven ripple trains with shorter lee faces. The ridge can
        // fork and die out in swash rather than repeating along a line.
        const phase=21.5*(v+.37*u-.29*w)+2.4*bend+1.35*roll+.63*grain;
        h+=sand*(.013*(.7+.3*roll)*(Math.sin(phase)+.23*Math.sin(2*phase+.61))
          +.003*chips)*(.38+.62*smooth((y+.05)/.24));
      }
      if(earth>0){
        const lump=smooth((grain+.23*chips+.22)/.87);
        h+=earth*(.027*(lump-.38)+.007*chips);
      }
      h+=grass*(.014*grain+.009*chips)
        +snow*(.007*grain+.003*chips+.01*noise(4.6*b+.49*roll,1.19*a-.39*w));
    }
    return wet*h;
  }
  return {maxStep:1,sample};
}
