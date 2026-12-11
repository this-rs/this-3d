export const ASSET_LIMITS: Readonly<Record<
  'bytes'|'jsonBytes'|'assets'|'catalogBytes'|'nodes'|'accessors'|'bufferViews'|'vertices'|
  'triangles'|'decodedBytes'|'images'|'imageSide'|'texturePixels'|'clips'|'animationKeys',number>>;
export type AssetLimits=Partial<Record<keyof typeof ASSET_LIMITS,number>>;
export type AssetStats={bytes:number;vertices:number;triangles:number;decodedBytes:number;texturePixels:number;clips:string[]};
export type AssetRecord={id:string;sha256:string;license:string;provenance:string;bytes:ArrayBuffer|Uint8Array};
export type AssetMetadata=Omit<AssetRecord,'bytes'>&AssetStats;
export type AssetCatalog={
  list(): {id:string;clips:string[]}[];
  metadata(id:string):AssetMetadata|undefined;
  read(id:string):ArrayBuffer;
};
export function inspectLocalGlb(input:ArrayBuffer|Uint8Array,limits?:AssetLimits):AssetStats;
export function createAssetCatalog(records:AssetRecord[],limits?:AssetLimits):Promise<AssetCatalog>;
