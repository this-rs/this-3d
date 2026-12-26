// A top light entering the highest water surface. Approximate the light
// landing on the floor, ignoring additional air gaps below overturning waves.
// Accumulate energy, not colours. This never changes the physics grid.
export function floorFocus(n, size = 160) {
  const heights = new Float32Array(n*n);
  const energy = new Float32Array(size*size);
  const map = new Uint8Array(size*size);
  const rays = 3*size;
  const eta = 1/1.333;

  function height(x,z) {
    x = Math.max(0, Math.min(n-1,x));
    z = Math.max(0, Math.min(n-1,z));
    const i = Math.floor(x), k = Math.floor(z);
    const a = i + k*n, b = Math.min(i+1,n-1) + k*n;
    const c = Math.min(k+1,n-1)*n-k*n;
    return (heights[a]*(i+1-x)+heights[b]*(x-i))*(k+1-z)
         + (heights[a+c]*(i+1-x)+heights[b+c]*(x-i))*(z-k);
  }

  return function focus(field) {
    for (let k=0;k<n;k++) for (let i=0;i<n;i++) {
      let j=n-1;
      const base = k*n*n+i;
      while (j>=0 && field[base+n*j]<128) j--;
      const f = j<0 ? 0 : field[base+n*j];
      const next = j===n-1 ? 0 : field[base+n*(j+1)];
      heights[i+n*k] = j<0 ? 0 : j+.5+(f-127.5)/(f-next);
    }
    energy.fill(0);
    for(let v=0;v<rays;v++) for(let u=0;u<rays;u++) {
      const x = (u+.5)*n/rays-.5, z = (v+.5)*n/rays-.5;
      const dx = (height(x+.5,z)-height(x-.5,z));
      const dz = (height(x,z+.5)-height(x,z-.5));
      const cosine = 1/Math.sqrt(1+dx*dx+dz*dz);
      const bend = cosine*(Math.sqrt(1-eta*eta*(1-cosine*cosine))-eta*cosine);
      const travel = height(x,z)*bend/(eta+bend);
      const a = (x+.5+travel*dx)*size/n-.5, b = (z+.5+travel*dz)*size/n-.5;
      const i = Math.floor(a), k = Math.floor(b);
      if (i<0 || k<0 || i>=size-1 || k>=size-1) continue;
      const q = i+k*size, h = a-i, t = b-k;
      energy[q] += (1-h)*(1-t);
      energy[q+1] += h*(1-t);
      energy[q+size] += (1-h)*t;
      energy[q+size+1] += h*t;
    }
    // A flat sheet gives nine rays per texel. Keep headroom for focusing.
    for (let i=0;i<map.length;i++) map[i] = Math.min(255,Math.round(energy[i]*4));
    return map;
  };
}
