// Presentation only: move the mounted roots of static visual assets from one
// approved catalog revision to another, between two ticks, with one undo.
// It never receives a World: colliders, poses, receipts and checkpoints
// cannot be reached from here.
import {disposeAssetRoots} from '../src/asset-scene-resources.js';
import {isAssetCatalog} from '../src/asset-catalog.js';
import {detached} from '../src/detached.js';
import {replaceAsset, validateSceneV2} from '../src/scene-v2.js';

function need(ok, message) {
  if (!ok) throw new TypeError('asset revisions: ' + message);
}
const tickOf = (tick, last) => {
  need(Number.isInteger(tick) && tick >= 0, 'tick must be a non-negative integer');
  need(tick >= last, 'tick ' + tick + ' is before the last swap at tick ' + last);
  return tick;
};
const budgetOf = (value, name) => {
  need(value === undefined || (Number.isInteger(value) && value >= 0), name + ' budget must be a non-negative integer');
  return value ?? Infinity;
};

/**
 * `built` is the result of `buildSceneV2WithAssets(scene, {assetCatalog})`
 * for this same `scene` and catalog.
 */
export function createAssetRevisions(built, scene, {assetCatalog, load, budget = {}} = {}) {
  // It is read again for each revision, and whoever wrote it may go on writing in it.
  scene = detached(scene, 'scene');
  need(built?.assets instanceof Map && built?.objects instanceof Map, 'expected a scene built with assets');
  need(typeof assetCatalog?.metadata === 'function', 'expected the catalog the scene was built with');
  need(budget !== null && typeof budget === 'object', 'invalid budget');
  const maxTriangles = budgetOf(budget.triangles, 'triangle'), maxVertices = budgetOf(budget.vertices, 'vertex');
  const decode = load ?? (async (catalog, id) => (await import('../src/asset-three.js')).loadAssetGlb(catalog, id));
  // Which nodes show which asset, in authored order.
  const users = new Map(), clear = new Set((scene?.materials ?? []).filter(({transmission}) => transmission > 0).map(({id}) => id));
  for (const node of scene?.nodes ?? []) {
    if (node.asset === undefined) continue;
    need(built.assets.has(node.id) && built.objects.has(node.id), 'node ' + node.id + ' is not mounted in this scene');
    // The light that goes through a body is followed from the sides that it had at the mount.
    need(!clear.has(node.material), 'node ' + node.id + ' lets light through: mount its scene again');
    if (!users.has(node.asset)) users.set(node.asset, []);
    users.get(node.asset).push(node.id);
  }
  const mounted = new Map();
  for (const id of users.keys()) {
    const metadata = assetCatalog.metadata(id);
    need(metadata, 'catalog lacks asset ' + id);
    mounted.set(id, metadata.sha256);
  }
  const log = [];
  let staged, previous, staging = false, disposed = false, lastTick = 0, epoch = 0;

  const release = roots => { if (roots.length) disposeAssetRoots(roots); };
  const rootsOf = changes => changes.flatMap(change => [...change.roots.values()]);
  const publicChange = ({asset, from, to, nodes}) => ({asset, from, to, nodes: [...nodes]});
  // One synchronous pass: no frame can see half of a revision.
  function swap(changes, kind, tick) {
    const replaced = changes.map(change => {
      const roots = new Map(change.nodes.map(node => [node, replaceAsset(built.assets, node, change.roots.get(node))]));
      mounted.set(change.asset, change.to);
      return {asset: change.asset, from: change.to, to: change.from, nodes: change.nodes, roots};
    });
    lastTick = tick;
    epoch++;
    const record = {tick, kind, changes: changes.map(publicChange)};
    log.push(record);
    return {replaced, record: structuredClone(record)};
  }

  return {
    /** The revision mounted for each asset in use, and the nodes showing it. */
    current() {
      return [...users].map(([asset, nodes]) => ({asset, sha256: mounted.get(asset), nodes: [...nodes]}));
    },
    /**
     * Decode the revisions of `nextCatalog` that differ from the mounted ones,
     * off the render path. Nothing becomes visible. Replaces an earlier stage.
     */
    async stage(nextCatalog, {signal} = {}) {
      need(!disposed, 'disposed');
      need(!staging, 'a stage is already in progress');
      need(typeof nextCatalog?.metadata === 'function', 'expected an approved catalog');
      signal?.throwIfAborted();
      const changes = [], unchanged = [], cost = {triangles: 0, vertices: 0};
      for (const [asset, nodes] of users) {
        const metadata = nextCatalog.metadata(asset);
        need(metadata, 'revision catalog lacks asset ' + asset);
        if (metadata.sha256 === mounted.get(asset)) { unchanged.push(asset); continue; }
        need(!metadata.clips.length && nodes.every(node => !built.assets.get(node).clips.length),
          'animated asset ' + asset + ' is not replaced by this view');
        const triangles = metadata.triangles * nodes.length, vertices = metadata.vertices * nodes.length;
        cost.triangles += triangles;
        cost.vertices += vertices;
        changes.push({asset, from: mounted.get(asset), to: metadata.sha256, nodes: [...nodes], triangles, vertices, roots: new Map()});
      }
      // Refused on declared metadata alone, before any decode.
      need(cost.triangles <= maxTriangles, 'staged revisions need ' + cost.triangles + ' triangles, budget is ' + maxTriangles);
      need(cost.vertices <= maxVertices, 'staged revisions need ' + cost.vertices + ' vertices, budget is ' + maxVertices);
      // And a document that would be refused with it: a material that it has no coordinates for, or a scene too large.
      if (changes.length && isAssetCatalog(nextCatalog)) validateSceneV2(scene, {assetCatalog: nextCatalog});
      if (staged) { release(rootsOf(staged.changes)); staged = undefined; }
      const started = epoch;
      staging = true;
      try {
        for (const change of changes) for (const node of change.nodes) {
          const {scene: root} = await decode(nextCatalog, change.asset);
          change.roots.set(node, root);
          signal?.throwIfAborted();
          need(!disposed && epoch === started, 'the mounted revisions changed while staging');
        }
      } catch (error) {
        release(rootsOf(changes));
        throw error;
      } finally {
        staging = false;
      }
      if (changes.length) staged = {changes};
      return {changes: changes.map(change => ({...publicChange(change), triangles: change.triangles, vertices: change.vertices})),
        unchanged, cost};
    },
    /** Drop a staged revision that was never shown. */
    discard() {
      if (!staged) return false;
      release(rootsOf(staged.changes));
      staged = undefined;
      return true;
    },
    /** Show the staged revisions. Call between two world steps with the tick just committed. */
    commit(tick) {
      need(!disposed, 'disposed');
      need(staged, 'nothing staged');
      tickOf(tick, lastTick);
      const {changes} = staged;
      staged = undefined;
      // The generation before the one being replaced can no longer be restored.
      if (previous) release(rootsOf(previous));
      const {replaced, record} = swap(changes, 'commit', tick);
      previous = replaced;
      return record;
    },
    /** Put back the revisions shown before the last commit; their roots were kept, nothing is decoded. Drops a pending stage. */
    undo(tick) {
      need(!disposed, 'disposed');
      need(previous, 'nothing to undo');
      tickOf(tick, lastTick);
      const restore = previous;
      previous = undefined;
      if (staged) { release(rootsOf(staged.changes)); staged = undefined; }
      const {replaced, record} = swap(restore, 'undo', tick);
      release(rootsOf(replaced));
      return record;
    },
    /** Give up the undo and free the roots it kept. */
    release() {
      if (!previous) return false;
      release(rootsOf(previous));
      previous = undefined;
      return true;
    },
    history() { return structuredClone(log); },
    /** Frees staged and kept roots. The mounted ones stay owned by the built scene. */
    dispose() {
      if (disposed) return;
      disposed = true;
      if (staged) release(rootsOf(staged.changes));
      if (previous) release(rootsOf(previous));
      staged = previous = undefined;
    },
  };
}
