import type { DefectFrequencies } from "./bearing";

export type FaultType = "healthy" | "outer" | "inner" | "ball";

export interface SignalSettings {
  fault: FaultType;
  /** Impact amplitude relative to the noise, 0–1. */
  severity: number;
  /** Standard deviation of the background noise (g). */
  noise: number;
  fs: number;
  length: number;
  /** Structural resonance excited by each impact (Hz). */
  resonance: number;
  seed: number;
}

/** Small deterministic PRNG (mulberry32), so a simulated signal can be reproduced. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    const u = Math.max(uniform(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * uniform());
  };
  return { uniform, normal };
}

/** Impact rate and the frequency that modulates impact strength, for each fault type. */
export function faultRates(f: DefectFrequencies, fault: FaultType): { rate: number; modulation: number | null } | null {
  switch (fault) {
    case "outer":
      return { rate: f.bpfo, modulation: null }; // stationary defect, always in the load zone
    case "inner":
      return { rate: f.bpfi, modulation: f.shaft }; // defect rotates in and out of the load zone
    case "ball":
      return { rate: 2 * f.bsf, modulation: f.ftf }; // strikes both races, carried round by the cage
    default:
      return null;
  }
}

/**
 * Synthetic accelerometer signal: shaft imbalance and misalignment tones, white noise,
 * and for a damaged bearing a train of impacts, each ringing the housing resonance
 * and decaying. Impact spacing jitters by ~1% to mimic rolling-element slip.
 */
export function simulateSignal(f: DefectFrequencies, s: SignalSettings): Float64Array {
  const x = new Float64Array(s.length);
  const r = rng(s.seed);
  for (let i = 0; i < s.length; i++) {
    const t = i / s.fs;
    x[i] =
      0.25 * Math.sin(2 * Math.PI * f.shaft * t) +
      0.08 * Math.sin(2 * Math.PI * 2 * f.shaft * t + 0.7) +
      s.noise * r.normal();
  }
  const fr = faultRates(f, s.fault);
  if (!fr || s.severity <= 0) return x;

  const amp = 4 * s.severity;
  const decay = 1 / 0.0015; // 1.5 ms ring-down
  const ringSamples = Math.ceil((6 / decay) * s.fs);
  let t0 = r.uniform() / fr.rate;
  const duration = s.length / s.fs;
  while (t0 < duration) {
    const mod = fr.modulation === null ? 1 : 0.6 + 0.4 * Math.cos(2 * Math.PI * fr.modulation * t0);
    const a = amp * mod * (0.85 + 0.3 * r.uniform());
    const start = Math.ceil(t0 * s.fs);
    for (let k = 0; k < ringSamples && start + k < s.length; k++) {
      const dt = (start + k) / s.fs - t0;
      x[start + k] += a * Math.exp(-decay * dt) * Math.sin(2 * Math.PI * s.resonance * dt);
    }
    t0 += (1 / fr.rate) * (1 + 0.01 * r.normal());
  }
  return x;
}
