// Display-referred shoulder. Apply one scale to all three channels
// before quantisation, retaining the colour and slope of sunlit snow.
// Unit slope up to 174, continuous derivative, asymptote at 254.
export function highlight(peak){
  if(peak<=174)return 1;
  const d=peak-174;
  return (174+80*d/(80+d))/peak;
}
