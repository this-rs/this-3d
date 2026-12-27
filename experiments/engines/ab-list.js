export const variants = {
  main: () => import('../../web/src/virtual-geometry-main.js'),
  nolay: () => import('../../web/src/virtual-geometry-nolay.js'),
  early: () => import('../../web/src/virtual-geometry-early.js'),
  span: () => import('../../web/src/virtual-geometry-span.js'),
  both: () => import('../../web/src/virtual-geometry-both.js'),
};
