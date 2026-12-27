export const variants = {
  main: () => import('../../web/src/virtual-geometry-main.js'),
  square: () => import('../../web/src/virtual-geometry-circ.js'),
  spread: () => import('../../web/src/virtual-geometry-spread.js'),
  cheap: () => import('../../web/src/virtual-geometry-cheap.js'),
  both: () => import('../../web/src/virtual-geometry-both.js'),
};
