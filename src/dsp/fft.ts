/** In-place iterative radix-2 FFT. `re` and `im` must have a power-of-two length. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n & (n - 1)) throw new Error("FFT length must be a power of two");
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n);
}

export interface Spectrum {
  freq: Float64Array;
  /** Single-sided amplitude: a sine of amplitude A shows as A at its frequency. */
  amp: Float64Array;
  df: number;
}

/** Single-sided amplitude spectrum with a Hann window (amplitude-corrected). */
export function amplitudeSpectrum(x: ArrayLike<number>, fs: number): Spectrum {
  const n = x.length;
  const re = new Float64Array(n), im = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n;
  for (let i = 0; i < n; i++) re[i] = (x[i] - mean) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  fft(re, im);
  const half = n / 2;
  const freq = new Float64Array(half), amp = new Float64Array(half);
  const gain = 2 / (n * 0.5); // single-sided × Hann coherent gain correction
  for (let k = 0; k < half; k++) {
    freq[k] = (k * fs) / n;
    amp[k] = Math.hypot(re[k], im[k]) * gain;
  }
  return { freq, amp, df: fs / n };
}

/**
 * Envelope of the signal inside a frequency band: band-pass in the frequency domain,
 * build the analytic signal (Hilbert transform) and take its magnitude.
 */
export function bandEnvelope(x: ArrayLike<number>, fs: number, fLow: number, fHigh: number): Float64Array {
  const n = x.length;
  const re = Float64Array.from(x as ArrayLike<number>), im = new Float64Array(n);
  fft(re, im);
  for (let k = 0; k < n; k++) {
    const f = ((k <= n / 2 ? k : k - n) * fs) / n;
    if (f >= fLow && f <= fHigh) {
      re[k] *= 2;
      im[k] *= 2;
    } else {
      re[k] = 0;
      im[k] = 0;
    }
  }
  fft(re, im, true);
  const env = new Float64Array(n);
  for (let i = 0; i < n; i++) env[i] = Math.hypot(re[i], im[i]);
  return env;
}

/** Largest power of two not above n. */
export function floorPow2(n: number): number {
  return 2 ** Math.floor(Math.log2(n));
}
