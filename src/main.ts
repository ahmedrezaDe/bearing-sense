import "./style.css";
import { BEARINGS, defectFrequencies, validateGeometry, type BearingGeometry, type DefectFrequencies } from "./dsp/bearing";
import { simulateSignal, type FaultType } from "./dsp/signal";
import { diagnose, type Diagnosis } from "./dsp/diagnose";
import { floorPow2, type Spectrum } from "./dsp/fft";

const FS_SIM = 12000;
const N_SIM = 16384;

const COLORS = { bpfo: "var(--outer)", bpfi: "var(--inner)", ball: "var(--ball)", ftf: "var(--cage)" };

interface State {
  geometry: BearingGeometry;
  rpm: number;
  source: "sim" | "file";
  fault: FaultType;
  severity: number;
  noise: number;
  seed: number;
  band: [number, number];
  file: { name: string; samples: Float64Array; fs: number } | null;
}

const state: State = {
  geometry: { ...BEARINGS[0] },
  rpm: 1797,
  source: "sim",
  fault: "outer",
  severity: 0.4,
  noise: 0.3,
  seed: 1,
  band: [2000, 4000],
  file: null,
};

const FAULT_TEXT: Record<string, { title: string; body: string }> = {
  outer: {
    title: "Outer race defect",
    body: "Impacts repeat at the ball pass frequency of the outer race. The damage sits in the stationary ring, so every impact is about as strong as the last.",
  },
  inner: {
    title: "Inner race defect",
    body: "Impacts repeat at the ball pass frequency of the inner race. The damaged spot turns with the shaft and moves in and out of the load zone, so the peaks come with sidebands at shaft speed.",
  },
  ball: {
    title: "Rolling element defect",
    body: "A damaged ball strikes the inner and outer race once per spin each, so impacts repeat at twice the ball spin frequency, modulated by the cage.",
  },
  none: {
    title: "No clear bearing defect",
    body: "No defect frequency stands out above the noise in the envelope spectrum. If you expect damage, try another demodulation band.",
  },
};

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const f1 = (v: number) => v.toFixed(1);

document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
  <header class="hero">
    <div class="wrap hero-grid">
      <div class="hero-text">
        <h1>Bearing Sense</h1>
        <p>Find a damaged rolling bearing from its vibration. Enter the bearing and shaft speed, then simulate a fault or upload a measurement, and envelope analysis shows which part of the bearing is failing.</p>
      </div>
      <div id="art" class="art" role="img" aria-label="Cross-section of the bearing, with the failing part highlighted"></div>
    </div>
  </header>

  <main class="wrap layout">
    <form class="inputs" id="form" novalidate>
      <fieldset>
        <legend>Bearing</legend>
        <label class="field">Preset
          <select id="preset">${BEARINGS.map((b, i) => `<option value="${i}">${b.name}</option>`).join("")}</select>
        </label>
        <div class="pair">
          <label class="field">Rolling elements<input type="number" id="n" min="3" step="1" /></label>
          <label class="field">Contact angle (°)<input type="number" id="angle" min="0" max="89" step="any" /></label>
          <label class="field">Ball diameter (mm)<input type="number" id="d" min="0" step="any" /></label>
          <label class="field">Pitch diameter (mm)<input type="number" id="D" min="0" step="any" /></label>
        </div>
        <label class="field">Shaft speed (rpm)<input type="number" id="rpm" min="1" step="any" /></label>
      </fieldset>

      <fieldset>
        <legend>Vibration signal</legend>
        <div class="seg" role="tablist">
          <button type="button" role="tab" data-source="sim">Simulate</button>
          <button type="button" role="tab" data-source="file">Upload a measurement</button>
        </div>
        <div id="sim-panel">
          <p class="field-label">Condition</p>
          <div class="faults">
            ${(["healthy", "outer", "inner", "ball"] as FaultType[])
              .map(
                (f) =>
                  `<label class="radio"><input type="radio" name="fault" value="${f}" />${
                    { healthy: "Healthy", outer: "Outer race", inner: "Inner race", ball: "Ball" }[f]
                  }</label>`,
              )
              .join("")}
          </div>
          <label class="field">Damage size <output id="sev-out"></output><input type="range" id="severity" min="0" max="1" step="0.01" /></label>
          <label class="field">Background noise <output id="noise-out"></output><input type="range" id="noise" min="0.05" max="1" step="0.01" /></label>
          <button type="button" id="reseed" class="quiet">New random signal</button>
          <p class="small">12 kHz sampling, 1.37 s, housing resonance at 3 kHz: the same setup as the Case Western Reserve University bearing test rig.</p>
        </div>
        <div id="file-panel" hidden>
          <label class="field">Signal file (.csv or .txt)
            <input type="file" id="file" accept=".csv,.txt,text/csv,text/plain" />
          </label>
          <label class="field">Sample rate (Hz)<input type="number" id="fs" min="1" step="any" value="12000" /></label>
          <p class="small">One value per line, or numbers in the first column. A header row is skipped. The file is read in your browser and not uploaded anywhere.</p>
          <p class="small" id="file-status"></p>
        </div>
      </fieldset>

      <fieldset>
        <legend>Demodulation band</legend>
        <div class="pair">
          <label class="field">From (Hz)<input type="number" id="band-lo" min="0" step="any" /></label>
          <label class="field">To (Hz)<input type="number" id="band-hi" min="0" step="any" /></label>
        </div>
        <p class="small">Pick the band where the impacts ring: usually a resonance well above the shaft tones, visible as a raised hump in the spectrum.</p>
      </fieldset>
    </form>

    <section class="out" aria-live="polite">
      <div id="freqs"></div>
      <div id="verdict"></div>
      <figure><figcaption>Envelope spectrum <span>1×, 2× and 3× of each defect frequency marked</span><span class="keys"><span style="color:var(--outer)">BPFO</span><span style="color:var(--inner)">BPFI</span><span style="color:var(--ball)">2 × BSF</span></span></figcaption><div id="env"></div></figure>
      <figure><figcaption>Time signal <span>first 0.2 s</span></figcaption><div id="wave"></div></figure>
      <figure><figcaption>Spectrum <span>demodulation band shaded</span></figcaption><div id="raw"></div></figure>
      <div id="scores"></div>
    </section>
  </main>

  <footer class="wrap foot">
    <p>Defect frequencies use the standard kinematic formulas and assume no slip; real peaks sit up to 1–2% lower.
    The CWRU bearing geometries come from the <a href="https://engineering.case.edu/bearingdatacenter">Case Western Reserve University Bearing Data Center</a>.
    Built by <a href="https://github.com/ahmedrezaDe">ahmedrezaDe</a>. <a href="https://github.com/ahmedrezaDe/bearing-sense">Source on GitHub</a>.</p>
  </footer>
`;

function syncInputs() {
  const g = state.geometry;
  ($<HTMLInputElement>("#n")).value = String(g.n);
  ($<HTMLInputElement>("#angle")).value = String(g.contactAngle);
  ($<HTMLInputElement>("#d")).value = String(+g.ballDiameter.toFixed(3));
  ($<HTMLInputElement>("#D")).value = String(+g.pitchDiameter.toFixed(3));
  ($<HTMLInputElement>("#rpm")).value = String(state.rpm);
  ($<HTMLInputElement>("#severity")).value = String(state.severity);
  ($<HTMLInputElement>("#noise")).value = String(state.noise);
  ($<HTMLInputElement>("#band-lo")).value = String(state.band[0]);
  ($<HTMLInputElement>("#band-hi")).value = String(state.band[1]);
  document.querySelectorAll<HTMLInputElement>('input[name="fault"]').forEach((r) => (r.checked = r.value === state.fault));
  document.querySelectorAll<HTMLButtonElement>("[data-source]").forEach((b) =>
    b.setAttribute("aria-selected", String(b.dataset.source === state.source)),
  );
  $("#sim-panel").hidden = state.source !== "sim";
  $("#file-panel").hidden = state.source !== "file";
}

function readInputs() {
  const num = (id: string) => parseFloat(($<HTMLInputElement>(id)).value);
  state.geometry = {
    ...state.geometry,
    n: num("#n"),
    contactAngle: num("#angle"),
    ballDiameter: num("#d"),
    pitchDiameter: num("#D"),
  };
  state.rpm = num("#rpm");
  state.severity = num("#severity");
  state.noise = num("#noise");
  state.band = [num("#band-lo"), num("#band-hi")];
  state.fault = (document.querySelector<HTMLInputElement>('input[name="fault"]:checked')?.value ?? "outer") as FaultType;
}

/* ---------- charts ---------- */

interface Cursor {
  f: number;
  color: string;
  label: string;
}

function svgLine(xs: ArrayLike<number>, ys: ArrayLike<number>, x: (v: number) => number, y: (v: number) => number, from: number, to: number) {
  const count = to - from;
  const px = 900;
  const step = Math.max(1, Math.floor(count / px));
  let d = "";
  if (step === 1) {
    for (let i = from; i < to; i++) d += `${i === from ? "M" : "L"}${x(xs[i]).toFixed(1)},${y(ys[i]).toFixed(1)}`;
  } else {
    // min/max per pixel column keeps narrow peaks visible
    for (let i = from; i < to; i += step) {
      let lo = Infinity, hi = -Infinity;
      for (let k = i; k < Math.min(i + step, to); k++) {
        lo = Math.min(lo, ys[k]);
        hi = Math.max(hi, ys[k]);
      }
      const xx = x(xs[i]).toFixed(1);
      d += `${i === from ? "M" : "L"}${xx},${y(hi).toFixed(1)}L${xx},${y(lo).toFixed(1)}`;
    }
  }
  return d;
}

function ticks(lo: number, hi: number, count: number) {
  const span = hi - lo || 1;
  const raw = span / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const s = ([1, 2, 5, 10].find((m) => m * p >= raw) ?? 10) * p;
  const out: number[] = [];
  for (let v = Math.ceil(lo / s) * s; v <= hi + 1e-9; v += s) out.push(+v.toPrecision(8));
  return out;
}

function plot(
  el: HTMLElement,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  opts: { xMax: number; xMin?: number; unit: string; yMin?: number; shade?: [number, number]; cursors?: Cursor[]; height?: number },
) {
  const W = Math.max(300, el.clientWidth), H = opts.height ?? 200;
  const pad = { l: 46, r: 10, t: 8, b: 24 };
  const xMin = opts.xMin ?? 0;
  let from = 0;
  while (from < xs.length && xs[from] < xMin) from++;
  let to = from;
  while (to < xs.length && xs[to] <= opts.xMax) to++;
  let yMax = -Infinity, yMinData = Infinity;
  for (let i = from; i < to; i++) {
    yMax = Math.max(yMax, ys[i]);
    yMinData = Math.min(yMinData, ys[i]);
  }
  const yMin = opts.yMin ?? yMinData;
  const span = yMax - yMin || 1;
  const yTop = yMax + span * 0.06;
  const x = (v: number) => pad.l + ((v - xMin) / (opts.xMax - xMin)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + ((yTop - v) / (yTop - yMin)) * (H - pad.t - pad.b);
  const xt = ticks(xMin, opts.xMax, Math.max(3, Math.floor(W / 110)));
  const yt = ticks(yMin, yTop, 3);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">`;
  if (opts.shade) s += `<rect class="shade" x="${x(opts.shade[0])}" y="${pad.t}" width="${Math.max(0, x(opts.shade[1]) - x(opts.shade[0]))}" height="${H - pad.t - pad.b}"/>`;
  s += yt.map((v) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}"/><text class="tick ty" x="${pad.l - 6}" y="${y(v) + 4}">${+v.toPrecision(3)}</text>`).join("");
  s += xt.map((v) => `<text class="tick tx" x="${x(v)}" y="${H - 6}"${x(v) > W - 40 ? ' style="text-anchor:end"' : ""}>${+v.toPrecision(4)}${opts.unit}</text>`).join("");
  for (const c of opts.cursors ?? []) {
    if (c.f < xMin || c.f > opts.xMax) continue;
    s += `<line x1="${x(c.f)}" x2="${x(c.f)}" y1="${pad.t}" y2="${H - pad.b}" stroke="${c.color}" class="cursor"/>`;
    if (c.label) s += `<text class="clabel" x="${x(c.f)}" y="${pad.t - 7}" fill="${c.color}">${c.label}</text>`;
  }
  s += `<path class="trace" d="${svgLine(xs, ys, x, y, from, to)}"/></svg>`;
  el.innerHTML = s;
}


/* ---------- the bearing, drawn from the entered geometry ---------- */

let introDone = false;

function annulus(r1: number, r2: number) {
  const ring = (r: number, sweep: number) => `M${r},0A${r},${r} 0 1 ${sweep} ${-r},0A${r},${r} 0 1 ${sweep} ${r},0Z`;
  return `${ring(r2, 0)}${ring(r1, 1)}`;
}

function drawBearing(g: BearingGeometry, verdict: string) {
  const Rp = g.pitchDiameter / 2;
  const rb = g.ballDiameter / 2;
  const t = 0.6 * g.ballDiameter; // race thickness
  const rOutOut = Rp + rb + t;
  const k = 156 / rOutOut;
  const outerIn = (Rp + rb) * k;
  const outerOut = rOutOut * k;
  const innerOut = (Rp - rb) * k;
  const innerIn = (Rp - rb - t) * k;
  const n = Math.max(3, Math.round(g.n));
  const br = rb * k;
  const label = g.name.split(" (")[0].toUpperCase();
  const textR = (outerIn + outerOut) / 2;
  const fs = Math.max(9, Math.min(15, (outerOut - outerIn) * 0.46));

  const balls = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const bad = verdict === "ball" && i === 0;
    return `<circle class="ball${bad ? " bad" : ""}" cx="${(Rp * k * Math.cos(a)).toFixed(2)}" cy="${(Rp * k * Math.sin(a)).toFixed(2)}" r="${br.toFixed(2)}"/>`;
  }).join("");

  // a small spall mark where the fault sits
  const spall = (r: number, deg: number) => {
    const a = (deg * Math.PI) / 180;
    return `<circle class="spall" cx="${(r * Math.cos(a)).toFixed(1)}" cy="${(r * Math.sin(a)).toFixed(1)}" r="5"/>`;
  };
  const mark =
    verdict === "outer" ? spall((outerIn + outerOut) / 2, -42) : verdict === "inner" ? spall((innerIn + innerOut) / 2, 128) : "";

  document.querySelector("#art")!.innerHTML = `<svg viewBox="-180 -180 360 360" aria-hidden="true">
    <defs>
      <linearGradient id="steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4f6f7"/><stop offset=".5" stop-color="#c6ced2"/><stop offset="1" stop-color="#e7ebed"/></linearGradient>
      <linearGradient id="ballsteel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#aab4ba"/></linearGradient>
      <path id="ringtext" d="M${-textR},0A${textR},${textR} 0 1 1 ${textR},0A${textR},${textR} 0 1 1 ${-textR},0" />
    </defs>
    <path class="race${verdict === "outer" ? " bad" : ""}" fill-rule="evenodd" d="${annulus(outerIn, outerOut)}"/>
    <path class="race${verdict === "inner" ? " bad" : ""}" fill-rule="evenodd" d="${annulus(innerIn, innerOut)}"/>
    <g class="turn${introDone ? "" : " go"}">
      <circle class="cage" r="${(Rp * k).toFixed(2)}"/>
      ${balls}
    </g>
    <text class="stamp" font-size="${fs.toFixed(1)}"><textPath href="#ringtext" startOffset="25%" text-anchor="middle">${label}</textPath></text>
    ${mark}
  </svg>`;
  introDone = true;
}

/* ---------- render ---------- */

function freqTable(f: DefectFrequencies) {
  const rows: [string, string, number, string][] = [
    ["Shaft", "running speed", f.shaft, "var(--ink-soft)"],
    ["FTF", "cage", f.ftf, COLORS.ftf],
    ["BPFO", "outer race", f.bpfo, COLORS.bpfo],
    ["BPFI", "inner race", f.bpfi, COLORS.bpfi],
    ["BSF", "ball spin", f.bsf, COLORS.ball],
  ];
  return `<div class="freqs">${rows
    .map(
      ([k, sub, v, c]) => `<div style="--c:${c}"><span class="fk">${k}</span><span class="fs">${sub}</span><b>${f1(v)} Hz</b><small>${(v / f.shaft).toFixed(3)} × shaft</small></div>`,
    )
    .join("")}</div>`;
}

function verdictCard(d: Diagnosis, f: DefectFrequencies) {
  const text = FAULT_TEXT[d.verdict];
  const top = d.candidates[0];
  const color = d.verdict === "outer" ? COLORS.bpfo : d.verdict === "inner" ? COLORS.bpfi : d.verdict === "ball" ? COLORS.ball : "var(--ok)";
  const evidence =
    d.verdict === "none"
      ? `Strongest candidate: ${top.label.toLowerCase()}, ${top.score.toFixed(1)} times the noise floor (a fault is reported above ${d.threshold}).`
      : `Peak at ${f1(top.peaks[0].frequency)} Hz (expected ${f1(top.frequency)} Hz), ${top.peaks[0].ratio.toFixed(0)} times the noise floor, with harmonics at ${top.peaks
          .slice(1)
          .map((p) => `${f1(p.frequency)} Hz`)
          .join(" and ")}.`;
  return `<div class="verdict" style="--c:${color}">
    <p class="v-title">${text.title}</p>
    <p class="v-evidence">${evidence}</p>
    <p class="v-body">${text.body}</p>
    <p class="v-kurt">Kurtosis of the signal: <b>${d.kurtosis.toFixed(1)}</b> ${d.kurtosis > 4 ? "(impulsive: something is striking)" : "(close to 3, as for random noise)"}. Shaft speed ${f1(f.shaft)} Hz.</p>
  </div>`;
}

function scoreTable(d: Diagnosis) {
  return `<table><caption>How each fault scores</caption>
    <thead><tr><th scope="col">Candidate</th><th scope="col">Expected</th><th scope="col">1×</th><th scope="col">2×</th><th scope="col">3×</th><th scope="col">Score</th></tr></thead>
    <tbody>${d.candidates
      .map(
        (c) => `<tr><th scope="row">${c.label}</th><td>${f1(c.frequency)} Hz</td>${c.peaks
          .map((p) => `<td>${p.ratio.toFixed(1)}×</td>`)
          .join("")}<td><b>${c.score.toFixed(1)}</b></td></tr>`,
      )
      .join("")}</tbody></table>
    <p class="small">Each cell is the highest peak within ±2% of that harmonic, as a multiple of the median level of the envelope spectrum. The score weights the 1st, 2nd and 3rd harmonics 1, ½ and ⅓.</p>`;
}

function error(msg: string) {
  $("#verdict").innerHTML = `<div class="verdict err"><p class="v-title">Can't analyse yet</p><p class="v-body">${msg}</p></div>`;
  for (const id of ["#env", "#wave", "#raw", "#scores"]) $(id).innerHTML = "";
}

function render() {
  readInputs();
  $("#sev-out").textContent = state.severity === 0 ? "none" : `${Math.round(state.severity * 100)}%`;
  $("#noise-out").textContent = `${state.noise.toFixed(2)} g`;

  const geomErrors = validateGeometry(state.geometry);
  if (!(state.rpm > 0)) geomErrors.push("Shaft speed must be greater than 0.");
  if (geomErrors.length) {
    $("#freqs").innerHTML = "";
    return error(geomErrors.join(" "));
  }
  const f = defectFrequencies(state.geometry, state.rpm);
  $("#freqs").innerHTML = freqTable(f);
  drawBearing(state.geometry, "none");

  let x: Float64Array, fs: number;
  if (state.source === "sim") {
    fs = FS_SIM;
    x = simulateSignal(f, {
      fault: state.fault, severity: state.severity, noise: state.noise, fs, length: N_SIM, resonance: 3000, seed: state.seed,
    });
  } else {
    if (!state.file) return error("Choose a signal file to analyse.");
    fs = state.file.fs;
    x = state.file.samples;
  }
  const [lo, hi] = state.band;
  if (!(lo >= 0 && hi > lo && hi <= fs / 2)) return error(`The demodulation band must run from a lower to a higher frequency, at most ${fs / 2} Hz (half the sample rate).`);
  if (4 * f.bpfi > fs / 2) return error("The shaft is too fast for this sample rate: the defect harmonics would lie above half the sample rate.");

  const d = diagnose(x, fs, f, state.band);
  drawBearing(state.geometry, d.verdict);
  $("#verdict").innerHTML = verdictCard(d, f);
  $("#scores").innerHTML = scoreTable(d);

  const envMax = Math.min(fs / 2, Math.ceil((3.4 * Math.max(f.bpfi, 2 * f.bsf)) / 50) * 50);
  const cursors: Cursor[] = [];
  for (const [freq, color] of [
    [f.bpfo, COLORS.bpfo],
    [f.bpfi, COLORS.bpfi],
    [2 * f.bsf, COLORS.ball],
  ] as const) {
    for (let h = 1; h <= 3; h++) cursors.push({ f: h * freq, color, label: "" });
  }
  plot($("#env"), d.envelopeSpectrum.freq, d.envelopeSpectrum.amp, { xMax: envMax, xMin: 0, unit: " Hz", yMin: 0, cursors, height: 240 });

  const tAxis = Float64Array.from({ length: x.length }, (_, i) => i / fs);
  plot($("#wave"), tAxis, x, { xMax: Math.min(0.2, x.length / fs), unit: " s", height: 170 });
  const raw: Spectrum = d.rawSpectrum;
  plot($("#raw"), raw.freq, raw.amp, { xMax: fs / 2, unit: " Hz", yMin: 0, shade: state.band, height: 170 });
}

/* ---------- file input ---------- */

function parseSignal(text: string): number[] {
  const values: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const first = line.trim().split(/[,;\t ]+/)[0];
    if (!first) continue;
    const v = Number(first);
    if (Number.isFinite(v)) values.push(v);
  }
  return values;
}

$<HTMLInputElement>("#file").addEventListener("change", async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const values = parseSignal(await file.text());
  const fs = parseFloat($<HTMLInputElement>("#fs").value);
  if (values.length < 1024) {
    state.file = null;
    $("#file-status").textContent = `Found ${values.length} numbers in ${file.name}; at least 1024 are needed.`;
  } else {
    const n = Math.min(floorPow2(values.length), 2 ** 18);
    state.file = { name: file.name, samples: Float64Array.from(values.slice(0, n)), fs };
    $("#file-status").textContent = `Using the first ${n.toLocaleString("en-GB")} of ${values.length.toLocaleString("en-GB")} samples from ${file.name} (${(n / fs).toFixed(2)} s).`;
  }
  render();
});
$<HTMLInputElement>("#fs").addEventListener("input", (e) => {
  const fs = parseFloat((e.target as HTMLInputElement).value);
  if (state.file && fs > 0) state.file.fs = fs;
  render();
});

/* ---------- wiring ---------- */

$<HTMLSelectElement>("#preset").addEventListener("change", (e) => {
  state.geometry = { ...BEARINGS[+(e.target as HTMLSelectElement).value] };
  syncInputs();
  render();
});
document.querySelectorAll<HTMLButtonElement>("[data-source]").forEach((b) =>
  b.addEventListener("click", () => {
    state.source = b.dataset.source as State["source"];
    syncInputs();
    render();
  }),
);
$("#reseed").addEventListener("click", () => {
  state.seed += 1;
  render();
});
$("#form").addEventListener("input", (e) => {
  const id = (e.target as HTMLElement).id;
  if (id === "file" || id === "fs" || id === "preset") return;
  if (["n", "angle", "d", "D"].includes(id)) $<HTMLSelectElement>("#preset").value = String(BEARINGS.length - 1);
  render();
});
let t = 0;
window.addEventListener("resize", () => {
  clearTimeout(t);
  t = window.setTimeout(render, 150);
});

syncInputs();
render();
