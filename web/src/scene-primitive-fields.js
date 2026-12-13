// Canonical SceneV2 visual primitive vocabulary. Dimensions are local metres.
export const SCENE_PRIMITIVE_FIELDS = Object.freeze({
  box: Object.freeze(['width','height','depth']),
  sphere: Object.freeze(['radius']),
  cylinder: Object.freeze(['radius','height']),
  capsule: Object.freeze(['radius','halfHeight']),
  plane: Object.freeze(['width','depth']),
  quad: Object.freeze(['width','height']),
  arrow: Object.freeze(['length','radius']),
});
