import { describe, expect, it } from "vitest";
import { BEARINGS, defectFrequencies, validateGeometry } from "./bearing";
import { amplitudeSpectrum, bandEnvelope, fft } from "./fft";
import { simulateSignal, type FaultType } from "./signal";
import { diagnose, kurtosis } from "./diagnose";

describe("defect frequencies", () => {
  // Published CWRU multiples of shaft speed for the drive-end SKF 6205-2RS:
  // BPFI 5.4152, BPFO 3.5848, FTF 0.39828, BSF 2.3567.
  const f = defectFrequencies(BEARINGS[0], 60); // 1 Hz shaft, so values are multiples
  it("matches BPFO", () => expect(f.bpfo).toBeCloseTo(3.5848, 3));
  it("matches BPFI", () => expect(f.bpfi).toBeCloseTo(5.4152, 3));
  it("matches FTF", () => expect(f.ftf).toBeCloseTo(0.3983, 3));
  it("matches BSF", () => expect(f.bsf).toBeCloseTo(2.3567, 3));
  it("BPFO + BPFI = n × shaft speed", () => expect(f.bpfo + f.bpfi).toBeCloseTo(9, 10));
  it("scales linearly with speed", () =>
    expect(defectFrequencies(BEARINGS[0], 1797).bpfo).toBeCloseTo((3.5848 * 1797) / 60, 1));
  it("rejects impossible geometry", () => {
    expect(validateGeometry({ ...BEARINGS[2], pitchDiameter: 5 })).not.toHaveLength(0);
    expect(validateGeometry({ ...BEARINGS[2], n: 2.5 })).not.toHaveLength(0);
    expect(validateGeometry(BEARINGS[0])).toHaveLength(0);
  });
});

describe("FFT", () => {
  it("round-trips through the inverse transform", () => {
    const n = 64;
    const re = Float64Array.from({ length: n }, (_, i) => Math.sin(i) + 0.3 * i);
    const orig = Float64Array.from(re);
    const im = new Float64Array(n);
    fft(re, im);
    fft(re, im, true);
    for (let i = 0; i < n; i++) expect(re[i]).toBeCloseTo(orig[i], 9);
  });

  it("finds a sine at its frequency with its amplitude", () => {
    const fs = 1024, n = 4096, f0 = 100, a = 2.5; // f0 falls exactly on a bin
    const x = Float64Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f0 * i) / fs));
    const s = amplitudeSpectrum(x, fs);
    let k = 0;
    for (let i = 1; i < s.amp.length; i++) if (s.amp[i] > s.amp[k]) k = i;
    expect(s.freq[k]).toBeCloseTo(f0, 6);
    expect(s.amp[k]).toBeCloseTo(a, 6);
  });

  it("refuses lengths that are not a power of two", () => {
    expect(() => fft(new Float64Array(100), new Float64Array(100))).toThrow();
  });
});

describe("envelope", () => {
  it("recovers the modulation frequency of an amplitude-modulated carrier", () => {
    const fs = 12000, n = 16384, fm = 47;
    const x = Float64Array.from({ length: n }, (_, i) => {
      const t = i / fs;
      return (1 + 0.5 * Math.cos(2 * Math.PI * fm * t)) * Math.sin(2 * Math.PI * 3000 * t);
    });
    const s = amplitudeSpectrum(bandEnvelope(x, fs, 2000, 4000), fs);
    let k = 1;
    for (let i = 2; i < s.amp.length; i++) if (s.amp[i] > s.amp[k]) k = i;
    expect(Math.abs(s.freq[k] - fm)).toBeLessThan(s.df);
    expect(s.amp[k]).toBeCloseTo(0.5, 1);
  });
});

describe("diagnosis of simulated signals", () => {
  const f = defectFrequencies(BEARINGS[0], 1797);
  const settings = (fault: FaultType, seed: number) => ({
    fault, severity: 0.5, noise: 0.3, fs: 12000, length: 16384, resonance: 3000, seed,
  });
  const band: [number, number] = [2000, 4000];

  for (const fault of ["outer", "inner", "ball"] as const) {
    it(`identifies a ${fault} fault across 5 random signals`, () => {
      for (let seed = 1; seed <= 5; seed++) {
        const d = diagnose(simulateSignal(f, settings(fault, seed)), 12000, f, band);
        expect(d.verdict, `seed ${seed}`).toBe(fault);
      }
    });
  }

  it("reports no fault for a healthy bearing across 5 random signals", () => {
    for (let seed = 1; seed <= 5; seed++) {
      expect(diagnose(simulateSignal(f, settings("healthy", seed)), 12000, f, band).verdict).toBe("none");
    }
  });

  it("is reproducible for the same seed", () => {
    const a = simulateSignal(f, settings("outer", 7));
    const b = simulateSignal(f, settings("outer", 7));
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it("shows high kurtosis with impacts and about 3 without", () => {
    expect(kurtosis(simulateSignal(f, settings("healthy", 3)))).toBeLessThan(3.5);
    expect(kurtosis(simulateSignal(f, settings("outer", 3)))).toBeGreaterThan(5);
  });
});
