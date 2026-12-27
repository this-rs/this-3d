export const variants = {
  main: () => import('../../web/src/virtual-geometry-main.js'),
  noskin: () => import('../../web/src/virtual-geometry-noskin.js'),
  nofill: () => import('../../web/src/virtual-geometry-nofill.js'),
  notris: () => import('../../web/src/virtual-geometry-notris.js'),
  idle: () => import('../../web/src/virtual-geometry-idle.js'),
};
