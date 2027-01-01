import type {CollisionGroups, FixedConvexShape, QuaternionArray, RigidShape, Vec3Array} from './index.js';
import type {WorldBodyMode, WorldDocument} from './world.js';
import type {SceneAssetNode} from './scene-schema.js';

export const ASSET_LIMITS: Readonly<Record<
  'bytes'|'jsonBytes'|'assets'|'catalogBytes'|'nodes'|'accessors'|'bufferViews'|'vertices'|
  'triangles'|'decodedBytes'|'images'|'imageSide'|'texturePixels'|'clips'|'animationKeys',number>>;
export type AssetLimits=Partial<Record<keyof typeof ASSET_LIMITS,number>>;
export type AssetStats={bytes:number;vertices:number;triangles:number;decodedBytes:number;texturePixels:number;clips:string[];
  /** Whether all that shows of it has texture coordinates, and colours of its vertices. */
  uvs:boolean;colors:boolean;
  /** Nothing of it moves by itself: it has no joint, no morph and no clip. */
  still:boolean;
  /** The box around all that shows of it at rest, in metres, in its own frame: where its nodes and its bones put it. */
  bounds:{min:Vec3Array;max:Vec3Array};
  /** Its clips, in the order of `clips`: how long, on how many channels, and whether each ends where it began. */
  motions:AssetMotion[];
  /** How many bones carry it. */
  joints:number};
export type AssetMotion={name:string;seconds:number;channels:number;closes:boolean};
/** What stands for an asset from `from` metres on: another one of the same catalogue, lighter than the one before. */
export type AssetLodDescriptor={levels:{asset:string;from:number}[];hysteresis:number};
/**
 * What who approves an asset says of it. `collider` touches others in its place, in its own frame, and never follows the
 * picture; `lod` has one to seven levels, `hysteresis` half a metre unless it is said.
 */
export type AssetRecord={id:string;sha256:string;license:string;provenance:string;bytes:ArrayBuffer|Uint8Array;
  collider?:RigidShape|FixedConvexShape;lod?:Pick<AssetLodDescriptor,'levels'>&Partial<AssetLodDescriptor>};
export type AssetMetadata=Omit<AssetRecord,'bytes'|'lod'>&AssetStats&{lod?:AssetLodDescriptor};
export type AssetCatalog={
  list(): {id:string;clips:string[]}[];
  metadata(id:string):AssetMetadata|undefined;
  read(id:string):ArrayBuffer;
};
export const POSITION_MORPH_PROFILE: 'three-position-morph';
/** Opt-in for bounded static source assemblies: known unused declarations only, at most 512 materials. No extension payloads or required extensions. */
export const MEASURED_STATIC_PROFILE: 'measured-static-native';
export function assetCatalogProfile(catalog:AssetCatalog):typeof POSITION_MORPH_PROFILE|typeof MEASURED_STATIC_PROFILE|undefined;
/** Default core GLB, bounded named POSITION deltas, or the explicit measured static source profile. */
export function inspectLocalGlb(input:ArrayBuffer|Uint8Array,limits?:AssetLimits,profile?:typeof POSITION_MORPH_PROFILE|typeof MEASURED_STATIC_PROFILE):AssetStats;
export function createAssetCatalog(records:AssetRecord[],limits?:AssetLimits,profile?:typeof POSITION_MORPH_PROFILE|typeof MEASURED_STATIC_PROFILE):Promise<AssetCatalog>;
/** What an author says of an asset that is placed in a world: which, where, and how it goes. Its solid is the one that was approved with it. */
export type AssetPlace={id:string;asset:string;position?:Vec3Array;rotation?:QuaternionArray;material?:string};
export type PlacedMatter={density?:number;friction?:number;restitution?:number;collisionGroups?:CollisionGroups};
/** The node that shows it, for `scene.nodes`, and the body that touches others for it, for `simulation.bodies`. Refused when it was approved without a collider. */
export function placeAsset(catalog:AssetCatalog,place:AssetPlace&PlacedMatter&{mode:'dynamic';velocity?:Vec3Array}):PlacedAsset;
export function placeAsset(catalog:AssetCatalog,place:AssetPlace&PlacedMatter&{mode?:Exclude<WorldBodyMode,'dynamic'>}):PlacedAsset;
/** Seen, and touched by nobody. */
export function placeAsset(catalog:AssetCatalog,place:AssetPlace&{mode:'none'}):{node:SceneAssetNode;body?:undefined};
export type PlacedAsset={node:SceneAssetNode;body:NonNullable<NonNullable<WorldDocument['simulation']>['bodies']>[number]};
/** What to show of an asset, by distance: itself from nought, then what stands for it. `createAssetLod` takes the same distances. */
export function assetLevels(catalog:AssetCatalog,id:string):{levels:{asset:string;from:number;triangles:number}[];hysteresis:number};
