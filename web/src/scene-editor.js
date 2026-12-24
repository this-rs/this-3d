import {validateSceneV2} from './scene-schema.js';
import {SCENE_PRIMITIVE_FIELDS as PRIMITIVE_FIELDS} from './scene-primitive-fields.js';
import {detached} from './detached.js';

const FIELDS = ['position', 'rotation', 'quaternion', 'scale'];
const MAX_HISTORY = 64;
const MAX_BATCH = 256;

function patchFields(value) {
  if (value === null || typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('scene edit: expected a plain transform patch');
  }
  const fields = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(fields)) {
    if ((key !== 'id' && !FIELDS.includes(key)) || !Object.hasOwn(fields[key], 'value')) {
      throw new TypeError('scene edit: unsupported transform field');
    }
  }
  if (!Object.hasOwn(fields, 'id') || !FIELDS.some(key => Object.hasOwn(fields, key))) {
    throw new TypeError('scene edit: expected a node ID and at least one transform field');
  }
  if (Object.hasOwn(fields, 'rotation') && Object.hasOwn(fields, 'quaternion')) {
    throw new TypeError('scene edit: choose rotation or quaternion, not both');
  }
  return fields;
}

function copyTransform(key, value) {
  if (value === null || (key === 'scale' && typeof value === 'number')) return value;
  const length = key === 'quaternion' ? 4 : 3;
  if (!Array.isArray(value) || value.length !== length) {
    throw new TypeError('scene edit: invalid ' + key);
  }
  const result = [];
  for (let i = 0; i < length; i++) {
    const field = Object.getOwnPropertyDescriptor(value, i);
    if (!field || typeof field.value !== 'number') throw new TypeError('scene edit: invalid ' + key);
    result.push(field.value);
  }
  return result;
}

function sameTransform(a, b) {
  return Object.is(a, b) ||
    (Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, i) => Object.is(value, b[i])));
}

function plainFields(value, description) {
  if (value === null || typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('scene edit: expected a plain ' + description);
  }
  const fields = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(fields).some(key => !Object.hasOwn(fields[key], 'value'))) {
    throw new TypeError('scene edit: ' + description + ' cannot use accessors');
  }
  return fields;
}

function readPrimitive(value) {
  const fields = plainFields(value, 'primitive');
  const kind = fields.kind?.value;
  if (typeof kind !== 'string' || !Object.hasOwn(PRIMITIVE_FIELDS, kind)) {
    throw new TypeError('scene edit: unsupported visual primitive');
  }
  const dimensions = PRIMITIVE_FIELDS[kind], primitive = {kind};
  for (const key of Reflect.ownKeys(fields)) {
    if (key === 'kind') continue;
    if (!dimensions.includes(key) || typeof fields[key].value !== 'number') {
      throw new TypeError('scene edit: unsupported primitive dimension');
    }
    primitive[key] = fields[key].value;
  }
  return primitive;
}

function topologyFields(value) {
  const fields = plainFields(value, 'topology operation');
  const kind = fields.kind?.value;
  const allowed = kind === 'addPrimitive'
    ? ['kind', 'id', 'primitive', 'position', 'parent', 'material']
    : kind === 'remove' ? ['kind', 'id'] : null;
  if (!allowed || Reflect.ownKeys(fields).some(key => !allowed.includes(key))) {
    throw new TypeError('scene edit: unsupported topology operation or field');
  }
  if (typeof fields.id?.value !== 'string') throw new TypeError('scene edit: expected a node ID');
  return fields;
}

/** An in-memory authoring document. Never mutates a live scene or simulation. */
export function createSceneEditor(source, {assetCatalog, historyLimit = 32} = {}) {
  if (!Number.isInteger(historyLimit) || historyLimit < 1 || historyLimit > MAX_HISTORY) {
    throw new RangeError('scene edit: historyLimit must be an integer from 1 to 64');
  }
  const validation = {assetCatalog};
  let current = detached(source, 'scene');
  validateSceneV2(current, validation);
  const past = [], future = [];
  let revision = 0;

  function check(expectedRevision) {
    if (expectedRevision !== revision) throw new RangeError('scene edit: stale revision');
  }
  function nextRevision() {
    if (revision === Number.MAX_SAFE_INTEGER) throw new RangeError('scene edit: revision exhausted');
    return revision + 1;
  }
  function remember(stack, state) {
    stack.push(state);
    if (stack.length > historyLimit) stack.shift();
  }

  function publish(expectedRevision, candidate) {
    validateSceneV2(candidate, validation);
    check(expectedRevision);
    const next = nextRevision();
    remember(past, current);
    current = candidate;
    future.length = 0;
    return revision = next;
  }

  return Object.freeze({
    get revision() {return revision;},
    get canUndo() {return past.length > 0;},
    get canRedo() {return future.length > 0;},
    snapshot() {return structuredClone(current);},
    apply(expectedRevision, patches) {
      check(expectedRevision);
      if (!Array.isArray(patches) || patches.length < 1 || patches.length > MAX_BATCH) {
        throw new TypeError('scene edit: expected 1 to 256 patches');
      }
      const index = new Map(current.nodes.map((node, i) => [node.id, i]));
      const nodes = current.nodes.slice();
      const seen = new Set();
      let changed = false;
      for (let i = 0; i < patches.length; i++) {
        const fields = patchFields(Object.getOwnPropertyDescriptor(patches, i)?.value);
        const id = fields.id.value;
        const slot = index.get(id);
        if (slot === undefined) throw new TypeError('scene edit: unknown node ID');
        if (seen.has(slot)) throw new TypeError('scene edit: duplicate node in batch');
        seen.add(slot);
        const before = current.nodes[slot];
        const node = {...before};
        for (const key of FIELDS) {
          if (!Object.hasOwn(fields, key)) continue;
          const value = copyTransform(key, fields[key].value);
          if (value === null) delete node[key];
          else {
            node[key] = value;
            if (key === 'rotation') delete node.quaternion;
            if (key === 'quaternion') delete node.rotation;
          }
        }
        if (FIELDS.some(key => !sameTransform(node[key], before[key]))) {
          nodes[slot] = node;
          changed = true;
        }
      }
      // A host must pass data, not a proxy that re-enters the editor.
      // Reject any outer transaction whose revision changed during inspection.
      check(expectedRevision);
      if (!changed) return revision;
      return publish(expectedRevision, {...current, nodes});
    },
    applyTopology(expectedRevision, operations) {
      check(expectedRevision);
      if (!Array.isArray(operations) || operations.length < 1 || operations.length > MAX_BATCH) {
        throw new TypeError('scene edit: expected 1 to 256 topology operations');
      }
      const initial = new Map(current.nodes.map(node => [node.id, node]));
      const seen = new Set(), removed = new Set(), added = [];
      for (let i = 0; i < operations.length; i++) {
        const fields = topologyFields(Object.getOwnPropertyDescriptor(operations, i)?.value);
        const id = fields.id.value;
        if (seen.has(id)) throw new TypeError('scene edit: duplicate node in topology batch');
        seen.add(id);
        if (fields.kind.value === 'remove') {
          const node = initial.get(id);
          if (!node) throw new TypeError('scene edit: unknown node ID');
          if (!node.primitive || !Object.hasOwn(PRIMITIVE_FIELDS, node.primitive.kind)) {
            throw new TypeError('scene edit: only visual primitives can be removed');
          }
          removed.add(id);
        } else {
          if (initial.has(id)) throw new TypeError('scene edit: node ID already exists');
          const node = {id, primitive: readPrimitive(fields.primitive?.value)};
          if (Object.hasOwn(fields, 'position')) {
            const position = copyTransform('position', fields.position.value);
            if (position === null) throw new TypeError('scene edit: invalid position');
            node.position = position;
          }
          for (const key of ['parent', 'material']) if (Object.hasOwn(fields, key)) {
            if (typeof fields[key].value !== 'string') throw new TypeError('scene edit: invalid ' + key);
            node[key] = fields[key].value;
          }
          added.push(node);
        }
      }
      check(expectedRevision);
      const nodes = [...current.nodes.filter(node => !removed.has(node.id)), ...added];
      for (const node of nodes) {
        if (removed.has(node.parent)) throw new TypeError('scene edit: surviving child references removed parent ' + node.parent);
      }
      return publish(expectedRevision, {...current, nodes});
    },
    undo(expectedRevision) {
      check(expectedRevision);
      if (!past.length) return revision;
      const next = nextRevision();
      remember(future, current);
      current = past.pop();
      return revision = next;
    },
    redo(expectedRevision) {
      check(expectedRevision);
      if (!future.length) return revision;
      const next = nextRevision();
      remember(past, current);
      current = future.pop();
      return revision = next;
    },
  });
}
