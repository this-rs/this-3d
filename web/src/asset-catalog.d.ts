export const ASSET_LIMITS: Readonly<Record<
  'bytes'|'jsonBytes'|'assets'|'catalogBytes'|'nodes'|'accessors'|'bufferViews'|'vertices'|
  'triangles'|'decodedBytes'|'images'|'imageSide'|'texturePixels'|'clips'|'animationKeys',number>>;
export type AssetLimits=Partial<Record<keyof typeof ASSET_LIMITS,number>>;
export type AssetStats={bytes:number;vertices:number;triangles:number;decodedBytes:number;texturePixels:number;clips:string[];
  /** Whether all that shows of it has texture coordinates, and colours of its vertices. */
  uvs:boolean;colors:boolean;
  /** Nothing of it moves by itself: it has no joint, no morph and no clip. */
  still:boolean};
export type AssetRecord={id:string;sha256:string;license:string;provenance:string;bytes:ArrayBuffer|Uint8Array};
export type AssetMetadata=Omit<AssetRecord,'bytes'>&AssetStats;
export type AssetCatalog={
  list(): {id:string;clips:string[]}[];
  metadata(id:string):AssetMetadata|undefined;
  read(id:string):ArrayBuffer;
};
export const POSITION_MORPH_PROFILE: 'three-position-morph';
export function assetCatalogProfile(catalog:AssetCatalog):typeof POSITION_MORPH_PROFILE|undefined;
/** Opt in to bounded named static POSITION deltas. Weight animation remains unsupported. */
export function inspectLocalGlb(input:ArrayBuffer|Uint8Array,limits?:AssetLimits,profile?:typeof POSITION_MORPH_PROFILE):AssetStats;
export function createAssetCatalog(records:AssetRecord[],limits?:AssetLimits,profile?:typeof POSITION_MORPH_PROFILE):Promise<AssetCatalog>;
