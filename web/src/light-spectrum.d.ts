type Tint=[number,number,number];
/** Relative linear sRGB colours at sea level, normalised by the brightest channel. */
export function lightSpectrum(sky:{sun:readonly number[],moon:readonly number[]}):{
  solarTint:Tint; lunarTint:Tint; skyTint:Tint;
};
/** Direct photopic transmission relative to zenith. Input is sine of elevation. */
export function lunarExtinction(up:number):number;
/** Relative linear sRGB at the top of the atmosphere for B−V in [−0.5, 4]. */
export function stellarColor(bv:number):Tint;
