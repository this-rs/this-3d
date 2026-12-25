// Presentation only: move the mounted roots of visual assets from one approved
// catalog revision to another, between two ticks, with one undo. One that has
// bones, shapes or clips goes on as it was: its animator plays on the other one.
// It never receives a World: colliders, poses, receipts and checkpoints
// cannot be reached from here.
import {disposeAssetRoots} from '../src/asset-scene-resources.js';
import {isAssetCatalog} from '../src/asset-catalog.js';
import {motionOf, requireSameMotion} from '../src/asset-motion.js';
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

const moves = ({clips, joints, still}) => clips.length > 0 || joints > 0 || still === false;
/** Has an asset stand as another of the same bones does: these, what its clips move, and what each of its shapes weighs. */
function stand(from, to, clips) {
  const named = root => { const found = new Map(); root.traverse(node => { if (node !== root && node.name) found.set(node.name, found.has(node.name) ? null : node); }); return found; };
  const mine = named(from), theirs = named(to), moving = new Set(clips.flatMap(({tracks}) => tracks.map(({name}) => name.slice(0, name.lastIndexOf('.')))));
  for (const [name, node] of mine) if (node?.isBone) moving.add(name);
  for (const name of [...moving]) for (let node = mine.get(name)?.parent; node && node !== from; node = node.parent) moving.add(node.name);
  for (const name of moving) {
    const node = mine.get(name), other = theirs.get(name);
    if (node && other) { other.position.copy(node.position); other.quaternion.copy(node.quaternion); other.scale.copy(node.scale); }
  }
  const weighed = new Map();
  from.traverse(({name, morphTargetDictionary: shapes, morphTargetInfluences: weights}) => { if (shapes) for (const [shape, at] of Object.entries(shapes)) for (const key of [name + '.' + shape, '.' + shape]) if (!weighed.has(key)) weighed.set(key, weights[at]); });
  to.traverse(({name, morphTargetDictionary: shapes, morphTargetInfluences: weights}) => { if (shapes) for (const [shape, at] of Object.entries(shapes)) weights[at] = weighed.get(name + '.' + shape) ?? weighed.get('.' + shape) ?? weights[at]; });
}

/**
 * `built` is the result of `buildSceneV2WithAssets(scene, {assetCatalog})`
 * for this same `scene` and catalog. `animators` says who moves each node
 * whose asset has bones, shapes or clips: `{node: animator}`, what
 * `createAssetAnimator`, `createGraphAnimator` or `bindPose` gave for it, or
 * `null` where nobody does.
 */
export function createAssetRevisions(built, scene, {assetCatalog, load, budget = {}, animators = {}} = {}) {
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
  const mounted = new Map(), sources = new Map();
  for (const id of users.keys()) {
    const metadata = assetCatalog.metadata(id);
    need(metadata, 'catalog lacks asset ' + id);
    mounted.set(id, metadata.sha256);
    sources.set(id, assetCatalog);
  }
  need(animators !== null && typeof animators === 'object', 'animators go by the ids of their nodes');
  const movers = new Map(animators instanceof Map ? animators : Object.entries(animators));
  for (const [node, animator] of movers) {
    need([...users.values()].some(nodes => nodes.includes(node)), 'node ' + node + ' shows no asset, and has an animator');
    need(animator === null || (typeof animator?.prepare === 'function' && typeof animator?.moveTo === 'function'), 'the animator of ' + node + ' cannot play on another root');
  }
  const log = [];
  let staged, previous, staging = false, disposed = false, lastTick = 0, epoch = 0;

  const release = roots => { if (roots.length) disposeAssetRoots(roots); };
  const rootsOf = changes => changes.flatMap(change => [...change.roots.values()]);
  const publicChange = ({asset, from, to, nodes}) => ({asset, from, to, nodes: [...nodes]});
  // One synchronous pass: no frame can see half of a revision.
  function swap(changes, kind, tick) {
    const replaced = changes.map(change => {
      const back = {asset: change.asset, from: change.to, to: change.from, nodes: change.nodes, moving: change.moving, source: sources.get(change.asset), roots: new Map(), clips: new Map(), prepared: new Map()};
      for (const node of change.nodes) {
        const {root: shown, clips} = built.assets.get(node), root = change.roots.get(node), prepared = change.prepared.get(node);
        // It stands as the one that it replaces does at this moment, whoever put that there; then its clips go on from there.
        if (change.moving) stand(shown, root, clips);
        back.roots.set(node, replaceAsset(built.assets, node, root, change.clips.get(node)));
        back.clips.set(node, clips);
        if (prepared) back.prepared.set(node, movers.get(node).moveTo(prepared));
      }
      mounted.set(change.asset, change.to);
      sources.set(change.asset, change.source);
      return back;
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
        const moving = moves(metadata) || moves(sources.get(asset).metadata(asset)) || nodes.some(node => built.assets.get(node).clips.length > 0);
        if (moving) {
          for (const node of nodes) need(movers.has(node), 'animated asset ' + asset + ': say in animators who moves node ' + node + ', or null where nobody does');
          // By what the two files say, before either is decoded: nobody sees a figure that takes another pose.
          requireSameMotion(motionOf(sources.get(asset).read(asset)), motionOf(nextCatalog.read(asset)));
        }
        const triangles = metadata.triangles * nodes.length, vertices = metadata.vertices * nodes.length;
        cost.triangles += triangles;
        cost.vertices += vertices;
        changes.push({asset, from: mounted.get(asset), to: metadata.sha256, nodes: [...nodes], triangles, vertices, moving, source: nextCatalog, roots: new Map(), clips: new Map(), prepared: new Map()});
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
          const {scene: root, animations: clips = []} = await decode(nextCatalog, change.asset);
          change.roots.set(node, root);
          change.clips.set(node, clips);
          signal?.throwIfAborted();
          need(!disposed && epoch === started, 'the mounted revisions changed while staging');
          if (movers.get(node)) change.prepared.set(node, movers.get(node).prepare(root, clips));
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
