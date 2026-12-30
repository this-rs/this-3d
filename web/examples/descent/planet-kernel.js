// One immutable, allocation-free instance per realm (including each
// terrain or raster worker). Embedded bytes also work over file://.
export let planetKernel;

export function loadPlanet(bytes){
  const module=new WebAssembly.Module(bytes);
  const api=new WebAssembly.Instance(module,{env:{sin:Math.sin,sqrt:Math.sqrt}}).exports;
  if(api.planet_abi?.()!==1||['planet_sample','planet_height','planet_elevation'].some(name=>typeof api[name]!=='function'))
    throw new TypeError('Unsupported planetary kernel');
  return api;
}

if(typeof __NADIR_RUST_PLANET__!=='undefined'&&__NADIR_RUST_PLANET__&&typeof WebAssembly!=='undefined'){
  try{
    planetKernel=loadPlanet(Uint8Array.from(atob(__NADIR_RUST_PLANET__),ch=>ch.charCodeAt(0)));
  }catch(error){
    // A browser may implement WASM but disallow it under its script CSP.
    console.warn('Nadir · relief JavaScript',error);
  }
}

// A source checkout may serve the module built by wasm/build.sh --planet.
// Standalone players and node consumers never fetch anything.
let loading;
export async function preparePlanet(){
  if(planetKernel||typeof __NADIR_RUST_PLANET__!=='undefined'||typeof WebAssembly==='undefined'||
    !/^https?:$/.test(globalThis.location?.protocol))return;
  loading??=(async()=>{
    try{
      const response=await fetch(new URL('../../build/planet.wasm',globalThis.location.href));
      if(response.ok)planetKernel=loadPlanet(new Uint8Array(await response.arrayBuffer()));
    }catch(error){console.warn('Nadir · relief JavaScript',error);}
  })();
  await loading;
}

// Orbit omits drowned tributaries, the last erosional folds and the
// walking-scale grain. Query the actual shore profile where those can
// change a wet/dry decision, including the two-chart transition.
export function currentBed(sample){
  return (x,y,z)=>{
    const h=sample(x,y,z,'orbit');
    return (Math.abs(y)<.16||(h>=-200&&h<450))?sample(x,y,z,false):h;
  };
}
