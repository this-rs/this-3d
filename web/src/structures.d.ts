export const G: number;
/** rho in kg/m³; strengths in MPa; E in GPa. */
export interface Material { rho?: number; flexion?: number; compression?: number; E?: number; shear?: number }
export type BeamSize = readonly [span: number, width: number, height: number];
export function beamCheck(material: Material, size: BeamSize, load?: number): {ok: boolean; stress: number; strength: number};
export function columnCheck(material: Material, size: readonly [side: number, height: number], load: number): {ok: boolean; force: number; limit: number; mode: 'crushing' | 'buckling'};
export function shearCheck(material: Material, size: BeamSize, load?: number): {ok: boolean; force: number; stress: number; strength: number};
export function pinShearCheck(material: Material, diameter: number, force: number, planes?: 1 | 2): {ok: boolean; stress: number; strength: number};
