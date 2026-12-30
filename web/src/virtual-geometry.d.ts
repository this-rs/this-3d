/**
 * Surfaces of any number of triangles, drawn by WebGPU: a view draws the triangles that its pixels can show, whatever the surfaces
 * have. A surface is cut into clusters beforehand, by the crate `this-3d-clusters` or its command, and the same frame is drawn
 * natively by `this-3d-clusters-gpu`. See docs/virtual-geometry.md.
 */

/** What is asked of a `GPUDevice`, for those who have no types of WebGPU. */
export interface Device {createBuffer: unknown; createTexture: unknown; createShaderModule: unknown; createCommandEncoder: unknown; queue: object}
/** The same of a `GPUCommandEncoder`. */
export interface Encoder {beginRenderPass: unknown; beginComputePass: unknown; copyBufferToBuffer: unknown}
export type Triple = readonly [number, number, number];
export type Quadruple = readonly [number, number, number, number];

/** What a file of clusters says of itself. */
export interface Clusters {
  readonly words: Uint32Array;
  /** Of the surface that it was made from. */
  readonly triangles: number;
  readonly clusters: number;
  readonly levels: number;
  /** How many steps there are from the root of its tree to a cluster. */
  readonly depth: number;
  readonly bytes: number;
  /** How many matters its parts are made of: a thing has as many in the list of `make`, from its `matter` on. */
  readonly materials: number;
  /** Whether it has an inside: each edge is gone along as often one way as the other. */
  readonly closed: boolean;
  /** The ball and the box that hold it. */
  readonly center: number[];
  readonly radius: number;
  readonly half: number[];
  /** How many bones it hangs on, or 0 if it does not bend; and where what each of them carries is at rest, the middle of a box and half of it. */
  readonly bones: number;
  readonly boxes: Float32Array;
  /** The step of the grid that all its places are on, in metres. */
  readonly step: number;
}
/** Refuses, by a `TypeError` that says why, what is no file of clusters, is cut short, or is of another edition. */
export function readClusters(file: ArrayBuffer | ArrayBufferView): Clusters;

/** From where something is seen. */
export interface Look {
  eye: Triple;
  at: Triple;
  up?: Triple;
  /** Degrees from the bottom of the screen to its top (default 50). */
  fov?: number;
  /** Nothing nearer is drawn, in metres (default 0.05). What is far has no limit. */
  near?: number;
  /** How many pixels what is drawn may be off by (default 1). */
  error?: number;
}
export interface Seen {
  /** From the world to the screen, column by column: depth is `near` over how far ahead something is. */
  clip: number[];
  eye: number[];
  near: number;
  focal: number;
}
export function virtualView(look: Look, width: number, height: number): Seen;

/** Light as it is, and not as a screen is told of it. Where nothing is said of it, a fourth number is not read. */
export interface Lights {
  /**
   * Towards the sun, one long, and the tangent of half the angle that it is seen under: 0.00465 for ours, 0 for a point, whose shadow
   * has a sharp edge. And what falls from it on what faces it.
   */
  sun: Quadruple | number[];
  sunlight: Quadruple | number[];
  /** What comes from the sky and from the ground, and what is behind all (default `above`). */
  above: Quadruple | number[];
  below: Quadruple | number[];
  behind?: Quadruple | number[];
}
/**
 * What is behind all surfaces, what is between them and the eye, and how light becomes the colours of a screen: the `environment` of
 * a scene, with colours as triples of light as it is.
 */
export interface Environment {
  /** A slope of colours from the horizon up and down, or the light of the sun scattered by the air. Default: `behind`, everywhere. */
  sky?: {mode: 'gradient'; zenith: Triple; horizon: Triple; ground?: Triple}
    | {mode: 'procedural'; sunDirection: Triple; sunIntensity?: number; turbidity?: number} | null;
  fog?: {mode: 'none'} | {mode: 'linear'; color: Triple; near: number; far: number} | {mode: 'exp2'; color: Triple; density: number} | null;
  /**
   * How much brighter light is before it is shown (default 1), by which curve (default `none`, which leaves it as it is). A `photograph` is
   * taken: the lens is opened and white is told by what there is to be seen, lamps spill over a little, and `exposure` is how much brighter
   * than that it is to be.
   */
  exposure?: number;
  toneMapping?: 'none' | 'linear' | 'reinhard' | 'aces' | 'neutral' | 'agx' | 'photograph' | 'photograph-hdr';
}
export interface View extends Seen, Lights {
  /** Default: `{toneMapping: 'photograph'}`. */
  environment?: Environment;
  /** `clip` of the frame before. Default: that of the last `draw`. */
  before?: number[];
  /**
   * Whether the picture is told from many frames, each of which looks at another place within a pixel (default false): edges are
   * smooth, and what is smaller than a pixel stays where it is.
   */
  steady?: boolean;
  /**
   * Whether light goes on from what it falls on (default false): from the sun, the lamps, the sky and what shines by itself, as many
   * times as it does, through the world around the eye, for which `rooms.near` has to have room. The first view that asks for it is
   * the one that has its programs made and its buffers held; room alone compiles and holds nothing.
   */
  bounced?: boolean;
  /**
   * Whether smooth surfaces (roughness below 0.25) show what is around them, in sight or not, where light goes on (default false). A surface
   * that a picture lies on has none yet, and what moves shows in them some frames late.
   */
  reflections?: boolean;
  /**
   * Whether nothing is left to chance or to later frames (default false): every pixel looks for the shadow of each lamp, and says which pages of
   * pictures it looks at. For whoever takes a picture of it.
   */
  whole?: boolean;
  /** Whether the frame before looked at another place altogether (default false): nothing that was seen in it is of use. */
  cut?: boolean;
  /** Whether what the frame before hid is looked at last, behind what is drawn (default true). The picture is the same without. */
  fast?: boolean;
  /** Whether triangles that no pixel can show are left out (default true). The picture is the same without. */
  fine?: boolean;
  /** Whether what stands in the way of the sun casts a shadow (default true). */
  shadow?: boolean;
  /** 0 light, 1 clusters, 2 triangles, 3 normals, 4 what falls from all around, whatever it falls on. */
  show?: 0 | 1 | 2 | 3 | 4;
}

export interface Thing {
  /** Which of the surfaces it is. */
  surface: number;
  /** The first three rows of its matrix: a turn and a scale that is the same all ways, and in the fourth of each where it is. */
  rows: ArrayLike<number>;
  /** The same in the frame before. Default: where this thing stood in the last encoded frame. */
  before?: ArrayLike<number>;
  /** The scale of `rows` (default 1). */
  scale?: number;
  /** Where its matters begin in the list of `make` (default 0). */
  matter?: number;
  /**
   * If its surface bends: where each of its bones carries what is at rest, the first three rows of a matrix for each, one after the other, along
   * the axes of the surface (`carriedBy`). Without them all of it stays at rest. Where they were is known, as it is of `rows`.
   */
  bones?: ArrayLike<number>;
}
/**
 * The `bones` of a thing: `nodes` are the matrices of where its bones are, column after column, and `offsets` those that lead from the surface at rest
 * to each of them, in the order of the file (the command that cuts a GLB into clusters tells both, as `bones`). Written to `out`, if it is given.
 */
export function carriedBy(nodes: ArrayLike<ArrayLike<number>>, offsets: ReadonlyArray<ArrayLike<number>>, out?: Float32Array): Float32Array;
/**
 * As the material of a scene; and with a `picture`, one of those that the drawing was made with by its number, that says by how much of its
 * colour, its roughness and its metal there is at a place, which way the surface leans there and how much light from all around gets to it.
 * With an `emissive` less than nothing it is seen to shine by as much and lights nothing, for lamps tell its light.
 */
export interface Matter {
  baseColor?: Triple;
  roughness?: number;
  metallic?: number;
  ior?: number;
  emissive?: Triple;
  picture?: number | null;
  /** Mineral grain. Cell size in local units (0.001–1000), relief from 0 to 1 (default 0.5).
   * Set world to use metres across adjacent static meshes. */
  stone?: {size: number; relief?: number; world?: boolean} | null;
}

/** Where the pages of a picture are among its own: level after level from the finest, each row after row; and last the one that all small levels share. */
export interface Shelf {
  /** Across and down, each a power of two. */
  readonly size: readonly [number, number];
  readonly sides: readonly number[];
  /** How many levels there are down to a single texel, and how many of them have pages of their own. */
  readonly levels: number;
  readonly large: number;
  readonly pages: readonly {readonly level: number; readonly at: readonly [number, number]}[];
}
/** Refuses, by a `TypeError`, sides that are no powers of two up to 32,768. */
export function shelfOf(size: readonly [number, number]): Shelf;
export interface Picture extends Shelf {
  /** What there is beyond its sides, across and down. */
  readonly beyond: readonly ('again' | 'mirrored' | 'last')[];
  /** Which of all pages is its first one: those of each picture follow those of the one before. */
  readonly first: number;
  /** Red, green and blue of it on the whole, as a screen is told of them, and how much of a metal it is, each up to 255: what is seen of it before any page has come. */
  readonly mean: readonly number[];
}
/**
 * Pictures that lie on surfaces, of any size and as many as one likes, told by pages: only those are asked for that somebody looks at. A
 * page is its bytes as `docs/virtual-geometry.md` has them, which the graphics processor opens by itself.
 */
export interface Pictures {
  readonly pictures: readonly Picture[];
  page(which: number): Promise<Uint8Array> | Uint8Array;
  /**
   * If it can: calls back those pages that were asked for and that nobody has begun to read, but for those of which `stays` says that they are still of
   * use. With `anew`, one has just turned to another place: what is on its way and of no use there may be called back too. It returns which ones; what
   * was promised of these never comes, and they may be asked for again.
   */
  forget?(stays: (which: number) => boolean, anew?: boolean): number[];
}
/**
 * Pictures out of a file that the command `clusters` wrote: at an address, of which only the parts are read that are looked at, if whoever
 * has it gives parts; as a `Blob` or as its bytes; or by whoever gives the part of it from one byte up to another. Refuses, by a
 * `TypeError` that says why, what is no file of pictures, is cut short, or is of another edition. Of a list of files the pictures of the
 * second come after those of the first, and so on.
 */
export type PictureFile = string | URL | Blob | ArrayBuffer | ArrayBufferView | ((from: number, to: number) => Promise<ArrayBuffer>);
export function openPictures(from: PictureFile | readonly PictureFile[]): Promise<Pictures>;

/**
 * What shines besides the sun, named as in a scene: a point, or, with a `direction`, a cone. Colours are light as it is, which
 * `intensity` makes so many times as strong.
 */
export interface Lamp {
  position: Triple;
  color?: Triple;
  intensity?: number;
  /** From where on there is nothing of it (default 0: it goes on for ever). How it fades until there goes by `decay` (default 2). */
  distance?: number;
  decay?: number;
  /** Which way it shines, half the angle that it shines in, in degrees (default 45), and in how much of that it fades (default 0). */
  direction?: Triple;
  angle?: number;
  penumbra?: number;
  /** Half as wide as what shines (default 0): the edges of its shadow are as soft. */
  radius?: number;
  castsShadow?: boolean;
}

/** How many of each there is room for in a frame. What there is no room for is not drawn, and `tell` names it. */
export interface Rooms {
  nodes?: number; clusters?: number; visible?: number; triangles?: number;
  /** Pages of the shadow, of 128 KB each (default 1,024, and 2,048 at the most). */
  pages?: number;
  /** Smaller atlas while no lamps are present. Defaults to pages. Both budgets must be positive integers and sunPages <= pages. */
  sunPages?: number;
  /** How many of these something that moves may be laid over in a frame, for 64 KB more each, from when anything moves first (default 768). */
  moving?: number;
  /** Vertices that bones carry, of all clusters that are drawn in a frame, 32 bytes each (default 1,048,576; and 0 if no surface bends). */
  borne?: number;
  /** Clusters that stand in the light of the pages that a frame draws. */
  casts?: number;
  /** Lamps, by thirty-twos (default 256, and 576 at the most). */
  lamps?: number;
  /**
   * Clusters around the eye, seen or not, that light meets on its way from one surface to another, 2.5 KB each (default 0, and 32,768 at
   * the most). Where there are more, that world is told more coarsely.
   */
  near?: number;
  /**
   * Pages of pictures that hang at once, by forty-nines, and 6,223 at the most. With `pictures` there are 1,470 if the device has the feature
   * `texture-compression-bc`, by which one takes 67 KB; and otherwise 490 of 177 KB. Where more are looked at, all are looked at more coarsely.
   */
  leaves?: number;
}

export interface Told {
  nodes: number;
  clusters: number;
  late: {nodes: number; clusters: number};
  /** Clusters, and triangles, that were drawn: at once, and once it was seen that what had hidden them no longer does. */
  visible: [number, number];
  triangles: [number, number];
  /**
   * Pages of the shadow that were drawn, and how many clusters stood in their light; those that wait for another frame, which
   * has room for them: until then a coarser one is looked at, if there is any; and by how many levels the shadow of the sun is coarser than
   * it should be, and those of the lamps are, for there is no room for more pages.
   */
  shadow: {pages: number; clusters: number; waiting: number; coarser: {sun: number; lamps: number}};
  /** How many clusters around the eye light met on its way, when they were told last. */
  near: number;
  /**
   * Pages of pictures that hang, and that are on their way; and how many of those that a frame looked at, the last one that is known of,
   * did not hang: something coarser was looked at instead. `coarser` is how many times as coarsely as they should be all of them are looked
   * at, for want of room (`rooms.leaves`): 1 is as finely as that.
   */
  pictures: {hanging: number; waiting: number; lacking: number; coarser: number};
  /** Which of `rooms` was too small. Such a frame lacks something. */
  short: Exclude<keyof Rooms, 'lamps' | 'sunPages'>[];
}

export interface VirtualGeometry {
  /** To be awaited before the first `draw`: the programs are made ready, but for those light goes on by, which come with the first view that asks for it. */
  ready(): Promise<void>;
  /**
   * In pixels of the screen. To be called before the first `draw`. Of each side of it, `share` is drawn (default 1): the rest is told
   * by the frames before, if a view is `steady`.
   */
  resize(width: number, height: number, share?: number): void;
  stand(things: readonly Thing[]): void;
  make(matters: readonly Matter[]): void;
  /**
   * Tells all the lamps there are. One is known by its place in the list: what does not move keeps its shadow.
   * If sunPages differs from pages, switching between an empty and nonempty list replaces the shadow atlas.
   * Submit any previous frame before switching. Await its completion first to avoid overlapping allocations.
   */
  shine(lamps: readonly Lamp[]): void;
  /** Writes a frame into `encoder`, that ends on `screen`, a `GPUTextureView`. `times` gives the `timestampWrites` of a pass by its name. */
  draw(encoder: Encoder, view: View, screen: object, times?: ((pass: string) => object | null) | null): void;
  /** Pages of pictures that could not be read, and why: something coarser stays in their place. */
  readonly lost: readonly (readonly [number, string])[];
  /** What the last frame counted. It waits for the frame. */
  tell(): Promise<Told>;
  readonly passes: string[];
  /** Carries out the first so many passes of a frame and no more, for who measures what each of them takes. Default: all. */
  only(many?: number): void;
  /** The buffers and textures of a frame, for whoever looks into them. */
  readonly buffers: Record<string, object>;
  readonly textures: Record<string, object> | null;
  readonly first: Record<string, number>;
  dispose(): void;
}
export interface VirtualGeometryOptions {
  /** Files of clusters. */
  surfaces: readonly (ArrayBuffer | ArrayBufferView)[];
  /** Of the screen that is drawn on. */
  format: string;
  rooms?: Rooms;
  /** What may lie on them (default none). `ready` begins to read them. */
  pictures?: Pictures | null;
}
export function createVirtualGeometry(device: Device, options: VirtualGeometryOptions): VirtualGeometry;
