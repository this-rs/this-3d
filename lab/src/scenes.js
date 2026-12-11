// Toutes les coordonnées sont en mètres (Y vers le haut). Les positions de
// départ des acteurs sont celles des pieds, les positions de boîtes leur centre.
const rig = (id, x, z, goalX, goalY, goalZ, options = {}) => ({
  id, label: 'Pilote', color: '#62e4ed', position: [x, 0, z], radius: .28,
  goal: {position: [goalX, goalY, goalZ], radius: .30}, ...options,
});
const box = (id, position, halfExtents, rotation) => ({
  id, position, halfExtents, ...(rotation ? {rotation} : {}),
});
const angle = Math.atan2(.60, 2.8);
const rampThickness = .07;
const ramp = box('rampe',
  [2.4 + Math.sin(angle) * rampThickness, .30 - Math.cos(angle) * rampThickness, 0],
  [Math.hypot(2.8, .60) / 2, rampThickness, 1.10],
  [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)]);

export const SCENES = [
  {
    id: 'repere', title: 'Aller au repère',
    description: 'Rejoignez le repère au sol. Un terrain plat permet de prendre en main le pilotage.',
    maxSteps: 1800,
    actors: [rig('pilote', -3.4, 1.7, 3.4, 0, -1.7)],
    obstacles: [],
  },
  {
    id: 'contourner-u', title: 'Contourner le U',
    description: 'Sortez par le côté ouvert, puis contournez les parois pour rejoindre le repère au dos du U.',
    maxSteps: 2700,
    actors: [rig('pilote', 0, 0, -3.5, 0, 0, {
      waypoints: [[2.85, 0, 0], [2.85, 0, -2.45], [-2.65, 0, -2.45]],
    })],
    obstacles: [
      box('fond', [-1.6, .6, 0], [.18, .6, 1.80]),
      box('branche-nord', [.30, .6, -1.62], [1.73, .6, .18]),
      box('branche-sud', [.30, .6, 1.62], [1.73, .6, .18]),
    ],
  },
  {
    id: 'relief', title: 'Relief',
    description: 'Franchissez les marches de 0,10 m puis 0,20 m et montez la rampe jusqu’au repère sur le plateau.',
    maxSteps: 2400,
    actors: [rig('pilote', -4.2, 0, 4.65, .60, 0, {
      goal: {position: [4.65, .60, 0], radius: .30, verticalTolerance: .15},
    })],
    obstacles: [
      box('marche-10', [-2.65, .05, 0], [.45, .05, 1.10]),
      box('marche-20', [-.95, .10, 0], [.45, .10, 1.10]),
      ramp,
      box('plateau', [4.65, .30, 0], [.85, .30, 1.10]),
    ],
  },
  {
    id: 'passage-partage', title: 'Passage partagé',
    description: 'Quatre acteurs se croisent dans un couloir de 1,80 m. Gardez votre côté et rejoignez le repère opposé.',
    maxSteps: 2700,
    actors: [
      rig('pilote', -4.2, -.41, 5.7, 0, -.41),
      rig('ambre', -5.7, -.41, 4.2, 0, -.41, {label: 'Ambre', color: '#ffbe6e'}),
      rig('corail', 4.2, .41, -5.7, 0, .41, {label: 'Corail', color: '#ff8291'}),
      rig('jade', 5.7, .41, -4.2, 0, .41, {label: 'Jade', color: '#b7eb8f'}),
    ],
    obstacles: [
      box('paroi-nord', [0, .5, -1.05], [3.7, .5, .15]),
      box('paroi-sud', [0, .5, 1.05], [3.7, .5, .15]),
    ],
  },
];
