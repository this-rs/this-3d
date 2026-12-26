// Every vector, rotation, projection and shape that goes to the physics backend and comes back is an object in its memory, made and
// given back by hand, four hundred times in the tick of a small world. The glue of the backend also tells the garbage collector of
// each, in case someone forgets one: a fifth of a tick, and work for the collector afterwards. Nobody forgets one here
// (`backend-objects.test.mjs` counts them). So this module, which is evaluated right before the backend, hands it a registry that
// does not watch those four kinds, and physics.js puts the real one back before anything else of the page runs. What holds
// a whole world is watched as before: one that is dropped without being closed is still given back.
const Registry=globalThis.FinalizationRegistry;
const SMALL=/__wbg_raw(?:vector|rotation|pointprojection|shape)_free\b/;
const unwatched=Object.freeze({register(){},unregister(){}});
/** The registry of the page is its own again. */
export function watchAgain(){if(globalThis.FinalizationRegistry!==Registry)globalThis.FinalizationRegistry=Registry;}
if(Registry)try{
  globalThis.FinalizationRegistry=class{constructor(release){return SMALL.test(String(release))?unwatched:new Registry(release);}};
}catch{/* A host that froze its globals keeps the registry as it is: the backend is only slower. */}
