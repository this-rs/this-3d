import {twigTexture} from './wood.js';

// What stands on a twig. crates/flora grows the wood, to the last bud,
// and what comes out of it on the way: the leaves of a beech one on each
// side in turn, the side shoots of a spruce, the paired needles of a
// pine. Everything starts at a node of the stem, and is as large as it
// is for how far that node is from the end of the twig. A stretch of
// wood takes the part of the drawing that is as far from the end.
//
// 1200 texels make a metre, and the twig ends at `end`.
export const scale=1200,width=448,height=768,end=684;
// A twig is seen from above around `centre`. A spruce is as thick as it
// is long to the side: around `beside` there is the same one from there.
export const centre=160,beside=384;
// Family by family: how much further along the outer edge of a cut is
// than its middle, as steep as what stands there. A cut goes between
// two leaves and not through one. And how far they hang from level.
export const rise=[.72,.72,1.2],hang=[.30,.22,0];
// How much wider than its tuft of leaves the piece of the drawing is that
// a stretch takes. It shows more of it, and stretches nothing.
export const spread=[1.28,1,1.30];

// One picture for each family, whoever asks.
export function twigAtlas(library,wood){
  const texture=library?.twigs??twigTexture(wood);
  if(library)library.twigs=texture;
  return texture;
}
