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
import { planWaterfrontParcel } from '../../../../web/src/parcel-source.js';

const plans = lots.filter(lot => lot.frontage).map(planWaterfrontParcel);
console.log(JSON.stringify({
  source_commit: '3787fb05964c809042b84772f3d542a8a9a66387',
  accepted_lots: lots.length,
  parcels: plans,
}, null, 2));
