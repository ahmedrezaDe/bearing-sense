/** Rolling-element bearing geometry and its characteristic defect frequencies. */

export interface BearingGeometry {
  name: string;
  /** Number of rolling elements. */
  n: number;
  /** Rolling-element (ball) diameter, mm. */
  ballDiameter: number;
  /** Pitch diameter, mm. */
  pitchDiameter: number;
  /** Contact angle, degrees. */
  contactAngle: number;
}

export interface DefectFrequencies {
  /** Shaft rotation frequency, Hz. */
  shaft: number;
  /** Fundamental train (cage) frequency. */
  ftf: number;
  /** Ball pass frequency, outer race. */
  bpfo: number;
  /** Ball pass frequency, inner race. */
  bpfi: number;
  /** Ball spin frequency. A ball defect strikes both races, so it often shows at 2 × BSF. */
  bsf: number;
}

/**
 * Classic kinematic formulas, assuming no slip:
 *   FTF  = fr/2 · (1 − d/D·cos φ)
 *   BPFO = n·fr/2 · (1 − d/D·cos φ)
 *   BPFI = n·fr/2 · (1 + d/D·cos φ)
 *   BSF  = D·fr/(2d) · (1 − (d/D·cos φ)²)
 */
export function defectFrequencies(g: BearingGeometry, rpm: number): DefectFrequencies {
  const fr = rpm / 60;
  const ratio = (g.ballDiameter / g.pitchDiameter) * Math.cos((g.contactAngle * Math.PI) / 180);
  return {
    shaft: fr,
    ftf: (fr / 2) * (1 - ratio),
    bpfo: ((g.n * fr) / 2) * (1 - ratio),
    bpfi: ((g.n * fr) / 2) * (1 + ratio),
    bsf: ((g.pitchDiameter * fr) / (2 * g.ballDiameter)) * (1 - ratio * ratio),
  };
}

const INCH = 25.4;

export const BEARINGS: BearingGeometry[] = [
  // Drive-end bearing of the Case Western Reserve University test rig.
  { name: "SKF 6205-2RS (CWRU drive end)", n: 9, ballDiameter: 0.3126 * INCH, pitchDiameter: 1.537 * INCH, contactAngle: 0 },
  // Fan-end bearing of the same rig.
  { name: "SKF 6203-2RS (CWRU fan end)", n: 8, ballDiameter: 0.2656 * INCH, pitchDiameter: 1.122 * INCH, contactAngle: 0 },
  { name: "Custom", n: 9, ballDiameter: 8, pitchDiameter: 40, contactAngle: 0 },
];

export function validateGeometry(g: BearingGeometry): string[] {
  const e: string[] = [];
  if (!(g.n >= 3 && Number.isInteger(g.n))) e.push("The number of rolling elements must be a whole number of at least 3.");
  if (!(g.ballDiameter > 0)) e.push("Ball diameter must be greater than 0.");
  if (!(g.pitchDiameter > g.ballDiameter)) e.push("Pitch diameter must be larger than the ball diameter.");
  if (!(g.contactAngle >= 0 && g.contactAngle < 90)) e.push("Contact angle must be between 0° and 90°.");
  return e;
}
