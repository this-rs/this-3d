// Intervals between browser animation callbacks, never solver steps or
// frames encoded per second. Sorting is confined to the end of playback.
const rounded=n=>Math.round(n*100)/100;
export function summarize(intervals) {
  const sorted=[...intervals].sort((a,b)=>a-b), n=sorted.length;
  if(!n)return {frames:0,p95MS:null};
  const ms=sorted.reduce((a,b)=>a+b,0);
  return {frames:n,fps:rounded(1000*n/ms),
    medianMS:rounded((sorted[(n-1)>>1]+sorted[n>>1])/2),
    p95MS:rounded(sorted[Math.ceil(.95*n)-1]),maxMS:rounded(sorted.at(-1)),
    over33_3MS:sorted.filter(t=>t>33.3+1e-6).length};
}
