# Bearing Sense

**Find a damaged rolling bearing from its vibration, in the browser.** Enter the bearing geometry and shaft speed, then simulate a fault or upload a real accelerometer recording. Envelope analysis shows which part of the bearing is failing: the outer race, the inner race or a rolling element.

**Live app:** [bearing-sense-xi.vercel.app](https://bearing-sense-xi.vercel.app)

## The problem

Rolling bearings are among the most common causes of machine breakdowns, in motors, pumps, gearboxes, wind turbines and rail axles. A small spall on a race makes the rolling elements strike it at a fixed rate set by the bearing's geometry. Those impacts are weak and buried in noise in a normal spectrum, but each one rings a structural resonance. Demodulating that resonance (envelope analysis) brings the repetition rate back out, and the rate tells you where the damage is.

I built this to understand the method properly and to make it something you can see and play with, instead of formulas on paper.

## What it does

- **Defect frequencies** (FTF, BPFO, BPFI, BSF) from the number of rolling elements, ball and pitch diameters, contact angle and shaft speed, with presets for the two bearings of the Case Western Reserve University test rig
- **Signal simulator**: shaft tones, noise and, for a damaged bearing, an impact train that rings a 3 kHz resonance with realistic ~1% slip, load-zone modulation for inner-race faults and cage modulation for ball faults. Damage size and noise level are adjustable, and every signal is reproducible from its seed
- **Upload a measurement**: a CSV or text file of samples plus the sample rate. The file is read in the browser and never uploaded
- **Envelope analysis**: band-pass and Hilbert transform in the frequency domain, then the spectrum of the envelope with the 1st–3rd harmonics of each defect frequency marked
- **Automatic verdict**: each candidate fault is scored by how far its harmonic peaks rise above the median level of the envelope spectrum; the signal's kurtosis is shown as a second, independent sign of impacts
- Time signal and raw spectrum, with the demodulation band shaded, so you can pick the band by eye

## The maths

| Quantity | Formula (d = ball diameter, D = pitch diameter, n = elements, φ = contact angle, fr = shaft frequency) |
|---|---|
| FTF (cage) | fr/2 · (1 − d/D · cos φ) |
| BPFO (outer race) | n · fr/2 · (1 − d/D · cos φ) |
| BPFI (inner race) | n · fr/2 · (1 + d/D · cos φ) |
| BSF (ball spin) | D · fr / (2d) · (1 − (d/D · cos φ)²) |

A ball defect strikes both races once per spin, so it shows at 2 × BSF.

## Tests

17 unit tests:

- the defect frequencies reproduce the published CWRU multiples for the SKF 6205-2RS drive-end bearing (BPFI 5.4152, BPFO 3.5848, FTF 0.3983, BSF 2.3567 × shaft speed), and BPFO + BPFI = n × shaft speed
- the FFT round-trips, and recovers a sine's exact frequency and amplitude
- the envelope recovers the modulation frequency and depth of an amplitude-modulated carrier
- the diagnosis identifies outer-race, inner-race and ball faults, and reports no fault for a healthy bearing, each across 5 random signals
- kurtosis stays near 3 for a healthy signal and rises well above it with impacts

With the default settings, healthy signals score at most 2.6 and faulty ones between 8.5 (small damage) and 46, against a detection threshold of 8.

```bash
npm install
npm test        # run the tests
npm run dev     # start locally
npm run build   # type-check and build
```

## Tech

TypeScript, Vite and Vitest. No signal-processing or chart libraries: the radix-2 FFT, Hilbert envelope and SVG plots are written from scratch.

```
src/
  dsp/bearing.ts     geometry, defect frequencies, presets
  dsp/fft.ts         FFT, amplitude spectrum, band envelope
  dsp/signal.ts      seeded vibration-signal simulator
  dsp/diagnose.ts    envelope analysis, scoring, kurtosis
  dsp/dsp.test.ts    tests
  main.ts            interface and charts
```

## Limitations

- The kinematic formulas assume no slip; real peaks sit up to 1–2% lower, which the ±2% search window allows for.
- The verdict looks at one demodulation band you choose. Choosing it automatically (e.g. with a kurtogram) is a natural next step.
- Variable-speed recordings need order tracking first, which is not included.

## Licence

MIT
