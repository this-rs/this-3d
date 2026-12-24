export interface RectangularBeam {
  spanM: number;
  widthM: number;
  /** Depth of the section in the bending plane. */
  heightM: number;
  densityKgM3: number;
}
export interface PointLoad {
  /** Distance in metres from the left support, including either support. */
  positionM: number;
  /** Downward force in newtons, nonnegative. */
  forceN: number;
}
export interface BeamSection {
  shearLeftN: number;
  shearRightN: number;
  momentNm: number;
  /** Downward displacement in metres. */
  deflectionM: number;
  /** Derivative of downward displacement with distance (m/m). */
  slope: number;
}
export interface BeamResponse {
  leftReactionN: number;
  rightReactionN: number;
  peakShearN: number;
  peakShearStressPa: number;
  peakMomentNm: number;
  peakMomentAtM: number;
  peakBendingStressPa: number;
  peakDeflectionM: number;
  peakDeflectionAtM: number;
}
/** Simply supported elastic beam under self-weight and downward point loads. */
export function beamResponse(beam: RectangularBeam, loads: readonly PointLoad[], youngPa: number): BeamResponse;
/** The two shear limits, moment, displacement and slope at the requested section. */
export function beamSection(beam: RectangularBeam, loads: readonly PointLoad[], youngPa: number, xM: number): BeamSection;
