# Embed Nadir

Give the container a width and height. Serve the package tree with its
example assets and import map intact, or set `url` to a standalone copy
of the [Nadir player](../web/examples/descent/README.md).

```js
import {createExplorer} from '@this-rs/3d/explorer';

const world = createExplorer(document.querySelector('#planet'), {
  lat: 46.5, lon: 7.9, view: 'orbit', title: 'Alpine terrain'
});
world.navigate({view: 'ground'});
```

By default the player opens at 0° north, 0° east in orbit. Latitude and
longitude are degrees in [−90, 90] and [−180, 180]. Positive values point
north and east. A relative `url` resolves against the host document.

`navigate` changes the URL fragment in the same `world.frame`. Missing
fields keep their last requested values. Commands issued before the frame
loads are combined into one destination. Call `world.destroy()` to remove
that frame and its player.
