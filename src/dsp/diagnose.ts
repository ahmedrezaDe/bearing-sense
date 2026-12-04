import type { DefectFrequencies } from "./bearing";
import { amplitudeSpectrum, bandEnvelope, type Spectrum } from "./fft";

export type Verdict = "outer" | "inner" | "ball" | "none";

export interface Candidate {
  fault: Exclude<Verdict, "none">;
  label: string;
  frequency: number;
  /** Harmonic peaks found in the envelope spectrum, as multiples of the median level. */
  peaks: { harmonic: number; frequency: number; ratio: number }[];
  score: number;
}

export interface Diagnosis {
  verdict: Verdict;
  candidates: Candidate[];
  rawSpectrum: Spectrum;
  envelopeSpectrum: Spectrum;
  band: [number, number];
  /** Score above which a fault is reported. */
  threshold: number;
  /** Kurtosis of the time signal: about 3 for a healthy, Gaussian signal, much higher with impacts. */
  kurtosis: number;
}

export const THRESHOLD = 8;

export function kurtosis(x: ArrayLike<number>): number {
  const n = x.length;
  let m = 0;
  for (let i = 0; i < n; i++) m += x[i];
  m /= n;
  let m2 = 0, m4 = 0;
  for (let i = 0; i < n; i++) {
    const d = (x[i] - m) ** 2;
    m2 += d;
    m4 += d * d;
  }
  m2 /= n;
  m4 /= n;
  return m4 / (m2 * m2);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Peak amplitude in a window around a target frequency. */
function peakNear(spec: Spectrum, target: number, tolerance: number): { frequency: number; amp: number } {
  let best = { frequency: target, amp: 0 };
  const lo = Math.max(1, Math.floor((target - tolerance) / spec.df));
  const hi = Math.min(spec.amp.length - 1, Math.ceil((target + tolerance) / spec.df));
  for (let k = lo; k <= hi; k++) if (spec.amp[k] > best.amp) best = { frequency: spec.freq[k], amp: spec.amp[k] };
  return best;
}

/**
 * Envelope analysis: demodulate the band where impacts ring, then look for peaks at the
 * defect frequencies (and their 2nd and 3rd harmonics) in the spectrum of the envelope.
 */
export function diagnose(x: ArrayLike<number>, fs: number, f: DefectFrequencies, band: [number, number]): Diagnosis {
  const rawSpectrum = amplitudeSpectrum(x, fs);
  const env = bandEnvelope(x, fs, band[0], band[1]);
  const envelopeSpectrum = amplitudeSpectrum(env, fs);

  const maxF = Math.min(fs / 2, 4 * Math.max(f.bpfi, 2 * f.bsf) + 20);
  const inRange: number[] = [];
  for (let k = 1; k < envelopeSpectrum.amp.length && envelopeSpectrum.freq[k] <= maxF; k++)
    if (envelopeSpectrum.freq[k] > 2) inRange.push(envelopeSpectrum.amp[k]);
  const floor = Math.max(median(inRange), 1e-12);

  const defs: [Candidate["fault"], string, number][] = [
    ["outer", "Outer race (BPFO)", f.bpfo],
    ["inner", "Inner race (BPFI)", f.bpfi],
    ["ball", "Rolling element (2 × BSF)", 2 * f.bsf],
  ];
  const weights = [1, 0.5, 0.33];
  const candidates: Candidate[] = defs.map(([fault, label, frequency]) => {
    const peaks = [1, 2, 3].map((h) => {
      const tol = 0.02 * h * frequency + 2 * envelopeSpectrum.df;
      const p = peakNear(envelopeSpectrum, h * frequency, tol);
      return { harmonic: h, frequency: p.frequency, ratio: p.amp / floor };
    });
    const score = peaks.reduce((s, p, i) => s + weights[i] * p.ratio, 0) / weights.reduce((a, b) => a + b, 0);
    return { fault, label, frequency, peaks, score };
  });
  candidates.sort((a, b) => b.score - a.score);
  const verdict: Verdict = candidates[0].score >= THRESHOLD ? candidates[0].fault : "none";
  return { verdict, candidates, rawSpectrum, envelopeSpectrum, band, threshold: THRESHOLD, kurtosis: kurtosis(x) };
}
