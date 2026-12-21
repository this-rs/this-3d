export function hash32(a:number,b?:number,c?:number):number;
export function rand(seed:number,k:number,channel:number):number;
export function parseColor(v:string|readonly number[]):[number,number,number];
export function sampleCurve(curve:readonly number[],u:number):number;
export type ParticleSim=Readonly<Record<string,any>>&{count:number;rate:number;lifetime:number};
export function normalizeParticles(spec:object):ParticleSim;
export type ParticleState={x:number;y:number;z:number;age:number;life:number;k:number;phase:number};
/** Stateless: state of slot `j` at time `t`; false when the slot is empty. */
export function particleAt(sim:ParticleSim,j:number,t:number,out:ParticleState):boolean;
/** Writes live particles packed first into the buffers; returns their count. */
export function fillParticles(sim:ParticleSim,t:number,pos:Float32Array,color:Float32Array,size:Float32Array):number;
/**
 * Share one particle budget: highest priority first, then by identifier. A reduced emitter emits
 * more slowly, so never more than `maxParticles` are alive in total, at any time.
 */
export function allocateParticleQuota(emitters:readonly {id:string;sim:ParticleSim;priority?:number}[],options:{maxParticles:number}):
  {id:string;requested:number;granted:number;sim:ParticleSim}[];
export class TrailHistory{constructor(segments:number,duration:number);points:{t:number;x:number;y:number;z:number}[];push(t:number,x:number,y:number,z:number):void}
