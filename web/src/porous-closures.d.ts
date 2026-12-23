/** How a material holds a liquid, by the share S of its pores that is full, and how much of its permeability is left. Suctions in Pa. */
export type PorousClosure =
  /** suction = entry · S^(−1/λ); left: S^(3 + 2/λ), or S^power. Full below the threshold `entry`. */
  | {kind: 'brooks-corey'; entry: number; lambda: number; power?: number}
  /** S = (1 + (x/suction)^n)^(−m), m = 1 − 1/n; left: S^connectivity (1 − (1 − S^(1/m))^m)², Mualem's. */
  | {kind: 'van-genuchten'; suction: number; n: number; connectivity?: number}
  /** S = e^(−x/suction), and as much of the permeability: the one that makes the equation linear. */
  | {kind: 'gardner'; suction: number}
  /** S = 1/(1 + (x/suction)^β), left: 1/(1 + (x/conduction)^γ). */
  | {kind: 'haverkamp'; suction: number; beta: number; conduction: number; gamma: number};
