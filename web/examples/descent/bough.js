// One dry bark albedo and one relief curve for the wood of the thickets.
export const barkGLSL=/* glsl */`
  vec3 woodLight(float incidence,float access){
    return mix(vec3(.177,.159,.144),vec3(.46,.371,.282),max(0.,incidence)*access);
  }
  // Thin twigs sit inside their own spray. Keep the same hue and
  // attenuate skylight under the needles in both representations.
  vec3 twigLight(float incidence,float access){
    return woodLight(incidence,access)*(.62+.26*incidence);
  }
  float barkRelief(float grain){return .105+2.10*grain;}
`;
