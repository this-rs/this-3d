import type {BufferGeometry,Camera,Group,Matrix4,Object3D,Scene,Texture,WebGLRenderTarget,WebGLRenderer} from 'three';
import type {TrailHistory} from './scene-effects-sim.js';
import type {SceneSky} from './scene-schema.js';
import type {EffectLimits,SceneEffect} from './scene-effects-schema.js';
type Triple=readonly number[];
type WaterDaylight=Record<'sun'|'moonDirection'|'solarTint'|'lunarTint'|'skyTint',{value:import('three').Vector3}>
  &Record<'moonlight'|'moonTransmission'|'solarEclipse'|'dayObscuration'|'nadirEyeAltitude'|'clearance'|'showerBase'|'showerStrength',{value:number}>
  &{showers:{value:Float32Array}};
type WaterSample={height:number; verticalVelocity:number; currentX:number; currentZ:number; driftX:number; driftZ:number; normal:[number,number,number];
  /** Additional liquid intervals over the carrier, ascending. Air between them is excluded. */
  layers?:{bottom:number;top:number;vx:number;vy:number;vz:number}[]};
/** Shared Nadir mesh samples and borrowed textures for the displaced water passes. */
type WaterSurf={
  params:Triple;axis:Triple;span:number;height:number;field:Texture;
  coast?:{width:number;length:number}|null;bed?:Texture;response?:Texture;
  vertex(i:number,j:number,x:number,z:number,time:number):{
    wave:number;vertical:number;slopeX:number;slopeZ:number;
    currentX:number;currentZ:number;driftX:number;driftZ:number;
  };
};
/** Light of three numbers and the share of it that is seen; `adds` where that hides nothing. */
type Shown={mark:number;seed:number;light:Triple;share:number;adds:boolean};
/** What each effect is at a moment, in metres of the world: what a ray goes through. A matrix is that of its own frame. */
export type EffectLayers={
  square(at:Triple,half:readonly [number,number],shown:Shown):void;
  laid(frame:Matrix4,half:readonly [number,number],shown:Shown):void;
  piece(corners:readonly [Triple,Triple,Triple],shares:Triple,shown:{light:Triple;adds:boolean}):void;
  sea(frame:Matrix4,sea:{size:readonly [number,number];segments:number;waves:readonly Triple[];color:Triple;deep:Triple;sky:Triple;horizon:Triple;depth:number;opacity:number;foam:number;tall:number}):void;
  mist(frame:Matrix4,mist:{half:Triple;light:Triple;color:Triple;dense:number;noise:number;shafts:number;seed:number}):void;
  rim(shell:Object3D,rim:{color:Triple;strength:number;power:number}):void;
};
export type SceneEffects={
  object:Group;objects:ReadonlyMap<string,Object3D>;
  /** Particles each enabled emitter asked for and was given; absent when the scene declares no limit. */
  quota?:readonly {id:string;requested:number;granted:number}[];
  /** Advances every enabled effect to `time` seconds. For a single view, cullWater omits offscreen cells from large grids until the next update. */
  update(time:number,camera:Camera,options?:{viewportHeight?:number;cullWater?:boolean}):void;
  /** Whether one of them has to know how far what it is drawn over is, and whether any of them showed at the last `update`. */
  readonly misty:boolean;readonly shows:boolean;
  /** Update reflected sky in linear RGB. Explicit skyColor and horizonColor still take precedence. */
  setWaterSky(zenith:Triple,horizon:Triple):void;
  /** Optional linear RGB upper hemisphere for moving water lighting.
   * U = atan2(x, -z) / (2π) + ½, V = elevation / (π / 2).
   * Optional daylight cells supply the same direct beams as the landscape.
   * The caller owns the cells and texture. Pass null to return to the sky colours. */
  setWaterEnvironment(texture:Texture|null,illumination?:WaterDaylight):void;
  /** Three water passes only. Unit world direction towards the light,
   * linear RGB glint radiance and diffuse gain on water and foam.
   * Pass null to restore the authored response. */
  setWaterLight(direction:Triple,radiance:Triple,diffuse?:number):void;
  setWaterLight(direction:null):void;
  /** Borrow a local RGBA field of optical slopes, height and entrained air. */
  setWaterWake(id:string,texture:import('three').DataTexture|null,x?:number,z?:number,span?:number):void;
  /** Background displacement (m) and its velocity (m/s) in the water chart. */
  setWaterFlow(id:string,field:((seconds:number)=>{offsetX:number;offsetZ:number;currentX:number;currentZ:number})|null,packets?:boolean,surf?:WaterSurf):void;
  /** Sample the last updated water mesh in the effect's local frame, in metres and seconds.
   * Height above the local plane, vertical speed and interpolated unit shading normal.
   * Null before update, after disposal, outside the rectangle or for a missing/hidden water. */
  sampleWater(id:string,x:number,z:number):WaterSample|null;
  /** Sample currently visible water at absolute seconds, even before the first update.
   * Leaves the rendered frame unchanged. Non-finite times return null. */
  sampleWaterAt(id:string,x:number,z:number,seconds:number):WaterSample|null;
  /** Before a picture that goes into that target, whose depth is of floats: mist ends at the surfaces that stand in it, and what is under water is seen through it. */
  ready(renderer:WebGLRenderer,target:WebGLRenderTarget):void;
  /** Says what each that shows is, as of the last `update`, in the order of the document. Letters are a picture that only a page has. */
  layers(put:EffectLayers):void;
  /** The kinds of those, the moment of the last `update` and who looked then, the objects that draw them here, and the shells of the rims: each in the object that it is around, and of its shape. */
  readonly kinds:ReadonlySet<SceneEffect['kind']>;readonly moment:number;readonly eye:Camera|null;readonly traced:readonly Object3D[];readonly shells:readonly {handle:Object3D;host:Object3D;geometry:BufferGeometry}[];
  /** Has the rims of a node, by its visual, go round what it is drawn by now. */
  rehost(visual:Object3D):void;
  /** Has each trail keep where its node was in this map, by its ID, for as long as the map is. */
  remember(places:Map<string,TrailHistory>):void;
  dispose():void;
};
export function createSceneEffects(effects:readonly SceneEffect[],objects:ReadonlyMap<string,Object3D>,scene:Scene,limits?:Partial<EffectLimits>,sky?:SceneSky):SceneEffects;
