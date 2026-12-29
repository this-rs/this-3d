// Reproduce with the exact source checkout 3787fb05964c809042b84772f3d542a8a9a66387
// (npm ci --ignore-scripts in its web/). This only reads the actual
// waterfrontLots() output; it never edits the active city producer.
// node waterfront-parcels.mjs /path/to/that/checkout/web
//
// The existing wall is a filled box; there are no physical apertures yet.
// The proposed rough-opening boundaries below preserve the existing bay centres,
// pitch, passage span and frame widths from arcades.js. They are candidate
// measured apertures, NOT measurements of the old decorative door clearance.
// The wall/slab thicknesses are explicit candidate authoring inputs.
// Upper floors have no supplied front-aperture schedule in this first contract.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const web = process.argv[2];
if (!web) throw Error('Pass the exact waterfront web checkout');
const { waterfrontLots } = await import(pathToFileURL(resolve(web, 'examples/descent/waterfront.js')));
const lots = waterfrontLots();
const mm = x => Math.round(x * 1000);
const wall_mm = 200, slab_mm = 180, top_ceiling_mm = 180;

function plan(lot) {
  const { w, d, face, angle, floors, eave, frontage } = lot;
  const [width, depth] = [mm(w * 2), mm(d * 2)];
  const point = (x, z) => lot.point(face * (x - w), z - d);
  const corners = [[0, 0], [w * 2, 0], [w * 2, d * 2], [0, d * 2]].map(([x, z]) => point(x, z));
  // The actual source uses street(x,y,z) => p(face*x,y,-d-z).
  // Convert its X into millimetres from the same frontage corner.
  const sourceX = x => mm(x + w);
  const apertures = frontage.openings.flatMap((shop, s) => {
    if (shop.type === 8) {
      // arcades.js: jamb centre = ±(span/2 - .066), width .127, lintel y=2.04.
      const inset = .066 + .127 / 2;
      return [{ source_id: 'section-' + s + '-passage', kind: 'door',
        along_mm: [sourceX(shop.x - shop.span / 2 + inset), sourceX(shop.x + shop.span / 2 - inset)],
        y_mm: [0, 2040] }];
    }
    const left = shop.x - shop.span / 2 + .21;
    return shop.bays.map((bay, i) => {
      // arcades.js: exterior side members .34 m, interior .084 m.
      const lo = left + i * shop.pitch + (i === 0 ? .34 : .084) / 2;
      const hi = left + (i + 1) * shop.pitch - (i + 1 === shop.bays.length ? .34 : .084) / 2;
      if (Math.abs((left + (i + .5) * shop.pitch) - bay.x) > 1e-10) throw Error('source bay centre mismatch');
      return { source_id: 'section-' + s + '-bay-' + i, kind: bay.door ? 'door' : 'window',
        along_mm: [sourceX(lo), sourceX(hi)], y_mm: [bay.door ? 0 : 450, 2120] };
    });
  });
  const floor_elevations = Array.from({ length: floors + 1 }, (_, i) => mm(eave * i / floors));
  return {
    edition: 'parcel-interior/1',
    parcel_id: lot.id,
    size_mm: [width, depth],
    wall_mm, slab_mm, top_ceiling_mm,
    frame: { origin_m: point(0, 0),
      x: [face * Math.sin(angle), face * Math.cos(angle)],
      z: [face * Math.cos(angle), -face * Math.sin(angle)] },
    corners_m: corners,
    levels: Array.from({ length: floors }, (_, i) => ({
      key: i, elevation_mm: floor_elevations[i],
      clear_height_mm: floor_elevations[i + 1] - floor_elevations[i] - (i + 1 < floors ? slab_mm : top_ceiling_mm),
      front_apertures: i === 0 ? apertures : [],
      fixtures: [],
    })),
    // Keep source values for independent audit of frontage centres and chart.
    source: { id: lot.id, w, d, floors, eave, angle, face, bank: lot.side,
      corners: lot.corners, frontage },
  };
}

const plans = lots.filter(lot => lot.frontage).map(plan);
console.log(JSON.stringify({
  source_commit: '3787fb05964c809042b84772f3d542a8a9a66387',
  accepted_lots: lots.length,
  parcels: plans,
}, null, 2));
