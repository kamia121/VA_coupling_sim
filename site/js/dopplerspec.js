// Spectral Doppler. Geometry is in device pixels, one signed velocity (cm/s) per column.
// Work in log power: a product of signal power and speckle becomes a sum on the 46 dB display.
const LOG = 255 * 10 / (46 * Math.LN10);

function random(seed) {
  let s = (seed | 0) || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

// Interpolate the two Gaussian components of the echo, then square and add. Normalizing
// the interpolation weights keeps mean power constant between knots. Power is exponential
// even there. The spacing of the knots sets the grain in CSS pixels at every screen density.
export function makeSpeckle(width, { height, dpr = 1, pulmonary = false, seed = 1 }) {
  const dx = (pulmonary ? 1.4 : 1.8) * dpr, dy = 1.08 * dpr, rand = random(seed);
  const n = Math.ceil(width / dx) + 2, out = new Float32Array(width * height);
  const p = new Float32Array(2 * n);
  let a = new Float32Array(2 * n), b = new Float32Array(2 * n), c = new Float32Array(2 * n);
  function row(r) {
    for (let i = 0; i < r.length; i += 2) {
      let u, v, s;
      do { u = 2 * rand() - 1; v = 2 * rand() - 1; s = u * u + v * v; } while (s >= 1 || !s);
      const k = Math.sqrt(-Math.log(s) / s);     // variance 1/2 per component
      r[i] = u * k; r[i + 1] = v * k;
    }
  }
  // Quadratic B-splines avoid straight seams through the speckle.
  function weights(t) {
    const l = 0.5 * (1 - t) ** 2, r = 0.5 * t * t, m = 1 - l - r;
    const k = 1 / Math.sqrt(l * l + m * m + r * r);
    return [l * k, m * k, r * k];
  }
  const wx = Array.from({ length: width }, (_, x) => weights(x / dx % 1));
  row(b); row(c);
  let last = -1;
  for (let y = 0; y < height; y++) {
    const j = Math.floor(y / dy), [l, m, r] = weights(y / dy - j);
    while (last < j) { const tmp = a; a = b; b = c; c = tmp; row(c); last++; }
    for (let k = 0; k < p.length; k++) p[k] = a[k] * l + b[k] * m + c[k] * r;
    for (let x = 0; x < width; x++) {
      const i = 2 * Math.floor(x / dx), w = wx[x];
      const u = p[i] * w[0] + p[i + 2] * w[1] + p[i + 4] * w[2];
      const v = p[i + 1] * w[0] + p[i + 3] * w[1] + p[i + 5] * w[2];
      out[y * width + x] = LOG * Math.log(u * u + v * v + 1e-9);
    }
  }
  return out;
}

// Return black-to-white intensities in row order. Only the power distribution changes
// across beats. Neither speckle nor spectral broadening moves the input velocities.
export function renderSpectrum(v, opts, noise = makeSpeckle(v.length, opts)) {
  const { height, baseline, pxPerCm, dpr = 1, mode = 'pw', pulmonary = false, seed = 1, beatStarts = [], clicks = [] } = opts;
  const width = v.length, tdi = mode === 'tdi', rand = random(seed ^ 0x9e3779b9);
  const out = new Uint8ClampedArray(width * height), floor = pulmonary ? -5 : -11;
  for (let i = 0; i < out.length; i++) out[i] = floor + noise[i];

  const flash = new Float32Array(width);
  for (const c of clicks) {
    for (let x = Math.max(0, Math.floor(c - 2 * dpr)); x < Math.min(width, c + 2 * dpr); x++) {
      flash[x] = Math.max(0, 76 - 36 * ((x - c) / dpr) ** 2);
    }
  }
  let peak = 0, beat = 0, gain = 0, flutter = 0;
  for (let x = 0; x < width; x++) {
    if (!x || beatStarts[beat] === x) {
      gain = 20 * (rand() - 0.5);
      if (beatStarts[beat] === x) beat++;
    }
    if (Math.floor(x / dpr) !== Math.floor((x - 1) / dpr)) flutter += (2 * rand() - 1 - flutter) * 0.26;
    const speed = Math.abs(v[x]), len = speed * pxPerCm, center = baseline - v[x] * pxPerCm;
    if (tdi) {
      // A fast isovolumic deflection can cross several bins in one pixel on a phone.
      // Widen both shoulders equally there, keeping the center at the sampled velocity.
      const span = Math.max(Math.abs(v[x] - (v[x - 1] ?? v[x])), Math.abs(v[x] - (v[x + 1] ?? v[x])));
      const sigma = Math.hypot(0.26 + 0.012 * speed, 0.14 * Math.min(4, span)) * pxPerCm * (1 + 0.5 * flutter);
      const power = 98 + 132 * Math.min(1, speed / 1.8) + gain + 30 * flutter;
      const end = Math.min(height, Math.ceil(center + 7 * sigma));
      for (let y = Math.max(0, Math.floor(center - 7 * sigma)); y < end; y++) {
        const i = y * width + x, z = Math.abs(y + 0.5 - center) / sigma;
        out[i] = Math.max(floor, power - 12 * z * z / (1 + 0.14 * z)) + noise[i];
      }
      continue;
    }

    // The modal velocity is just inside the measured edge. The low-velocity tail
    // widens as flow decelerates, leaving a darker window on the accelerating limb.
    if (!x || speed > Math.abs(v[x - 1]) || v[x] * v[x - 1] <= 0) peak = speed;
    if (!speed && !flash[x]) continue;
    const decay = peak ? 1 - speed / peak : 0;
    const spread = (pulmonary ? 0.16 + 0.18 * decay : 0.05 + 0.04 * decay) * len + pxPerCm;
    const tail = spread * (1 + 0.45 * flutter);
    const modal = 1.2 * dpr + 0.8 * pxPerCm + 0.045 * len;
    const power = (pulmonary ? 182 : 216) + gain + 32 * flutter;
    const extent = Math.max(len + modal, flash[x] ? 55 * pxPerCm : 0);
    const sign = v[x] < 0 ? -1 : 1;
    const start = Math.max(0, Math.floor(sign > 0 ? baseline - extent : baseline));
    const end = Math.min(height, Math.ceil(sign > 0 ? baseline : baseline + extent));
    for (let y = start; y < end; y++) {
      const i = y * width + x, dist = sign * (baseline - y - 0.5), d = len - dist - modal;
      // The steep outer shoulder crosses mid-gray at exactly the model envelope.
      const band = d < 0 ? power - (power - 115) * (d / modal) ** 2 : power - 2 * LOG * Math.log1p((d / tail) ** 2);
      const click = flash[x] ? Math.min(78, flash[x] - 1.5 * dist / pxPerCm + noise[i]) : 0;
      out[i] = Math.max(click, Math.max(floor, speed ? band : floor) + noise[i]);
    }
  }
  // The PW wall filter attenuates both signal and background on either side of zero.
  if (!tdi) {
    const gap = Math.max(dpr, 1.3 * pxPerCm);
    for (let y = Math.max(0, Math.floor(baseline - 2 * gap)); y < Math.min(height, baseline + 2 * gap); y++) {
      const f = Math.min(1, Math.max(0, Math.abs(y + 0.5 - baseline) / gap - 1));
      for (let i = y * width; i < (y + 1) * width; i++) out[i] *= f;
    }
  }
  return out;
}

// Keep the adjacent records for filling that straddles the first or last QRS.
export function dopplerSweep({ r, beats: run }) {
  const af = run.length > 1, beats = af ? run.slice(1, 6) : [r, r];
  const T = beats.reduce((a, b) => a + b.T, 0);
  return { beats, T, prev: af ? run[0] : r, next: af ? run[6] : r, target: af ? markerBeat(beats) : null };
}

// Mark one filling wave and the ejection it supplies, the same pair on all panels. In AF a short
// cycle truncates filling and the next beat barely ejects, so favor a tall E wave and the forward
// stroke volume of the beat after it.
function markerBeat(beats) {
  let best = null;
  for (let j = 0; j < beats.length - 1; j++) {
    const b = beats[j], { Qao, Qmv, t } = b.rec, avc = Qao.findLastIndex((q) => q > 0);
    const mvo = Qmv.findIndex((q, i) => i > avc && t[i] > b.tEs && q > 0);
    const score = mvo < 0 ? 0 : Math.max(...Qmv.slice(mvo)) * Math.max(0, beats[j + 1].lv.fwdSV);
    if (score > (best?.score ?? 0)) best = { j, mvo, score };
  }
  return best;
}

// Restrict systolic peaks to ejection so neither an isovolumic deflection
// nor the preceding D wave can win. Follow filling across a short RR to closure.
export function afPeaks({ beats, target }, s, mode, e) {
  let iS = -1, iD = -1;
  if (!target) return { iS, iD };
  const { j, mvo } = target, b = beats[j], next = beats[j + 1];
  const mid = s.beatStarts[j + 1], end = s.beatStarts[j + 2] ?? s.v.length;
  const lag = mode === 'tdi' ? fillingLag(e, b.dt) : 0, sign = mode === 'tdi' ? -1 : 1;
  const tail = carryLength(next) + lag;
  for (let x = s.beatStarts[j]; x < end; x++) {
    const i = Math.floor(s.ph[x] / b.dt), late = x >= mid;
    if (late && mode !== 'mv' && next.rec.Qao[i] > 0 && s.v[x] > (iS < 0 ? 0 : s.v[iS])) iS = x;
    if ((late ? i < tail : i >= mvo + lag) && sign * s.v[x] > (iD < 0 ? 0 : sign * s.v[iD])) iD = x;
  }
  return { iS, iD };
}

// Sample the existing model records at the sweep times, without smoothing.
export function sampleSweep(sw, n, fn) {
  // fn(beat, index) -> value; returns n samples over the sweep plus ECG phase info
  const out = new Array(n), ph = new Array(n), Ts = new Array(n);
  const beatStarts = [];
  let t0 = 0, k = 0;
  for (const b of sw.beats) {
    beatStarts.push(k);
    const m = b.rec.t.length, end = t0 + b.T;
    for (; k < n && (k / n) * sw.T < end; k++) {
      const t = (k / n) * sw.T - t0, i = Math.min(m - 1, Math.floor(t / b.dt));
      out[k] = fn(b, i); ph[k] = t; Ts[k] = b.T;
    }
    // A short RR can end on the upstroke. Keep the final sample if it is the
    // extremum in that last pixel, without averaging it across the next QRS.
    const last = fn(b, m - 1);
    if (k > beatStarts.at(-1) && Math.abs(last) > Math.abs(out[k - 1])) out[k - 1] = last;
    t0 = end;
  }
  for (; k < n; k++) { out[k] = out[k - 1]; ph[k] = ph[k - 1]; Ts[k] = Ts[k - 1]; }
  return { v: out, ph, Ts, beatStarts };
}

// Pulmonary venous velocity for the display. In AF the QRS often interrupts filling. The model's ideal
// mitral valve then shuts within a few milliseconds, and the step in LA pressure puts a spike narrower
// than a Doppler analysis window on the venous trace. Average it over a finite closure, only around the
// QRS and only in AF, so S, D and the sinus trace keep the model velocities.
const CLOSURE = { sigma: 0.010, before: 0.015, after: 0.030, fade: 0.015 };
export function venousTraces({ beats, prev, next }, area) {
  if (beats[0] === beats[1]) return new Map([[beats[0], Array.from(beats[0].rec.Qla, (q) => q / area)]]);
  const all = [prev, ...beats, next], flow = all.flatMap((b) => [...b.rec.Qla]), out = new Map();
  let start = prev.rec.Qla.length;
  for (const b of beats) {
    const n = b.rec.Qla.length, half = Math.round(3 * CLOSURE.sigma / b.dt);
    const kernel = Array.from({ length: 2 * half + 1 }, (_, k) => Math.exp(-0.5 * ((k - half) * b.dt / CLOSURE.sigma) ** 2));
    const sum = kernel.reduce((x, y) => x + y, 0);
    out.set(b, Array.from(b.rec.Qla, (q, i) => {
      const past = i * b.dt - CLOSURE.after, ahead = (n - i) * b.dt - CLOSURE.before;
      const w = Math.min(1, Math.max(0, 1 - Math.min(past, ahead) / CLOSURE.fade));
      if (!w) return q / area;
      const mean = kernel.reduce((m, k, j) => m + k * flow[start + i + j - half], 0) / sum;
      return (q + w * (mean - q)) / area;
    }));
    start += n;
  }
  return out;
}

// Only the first opening and final closure of filling give clicks. Ignore pauses
// between E and A. In AF the end of filling can fall beyond the next QRS.
export function mitralClicks({ beats, T }, n) {
  const clicks = [];
  let start = 0;
  for (const b of beats) {
    const q = b.rec.Qmv, at = (i) => (start + i * b.dt) * n / T;
    const open = q.findIndex((v, i) => v > 0 && b.rec.t[i] > b.tEs);
    if (q[0] > 0) {
      const close = q.findIndex((v) => v <= 0);
      if (close >= 0) clicks.push(at(close));
    }
    if (open >= 0) {
      clicks.push(at(open));
      const close = q.findLastIndex((v) => v > 0) + 1;
      if (close < q.length) clicks.push(at(close));
    }
    start += b.T;
  }
  return clicks;
}

// Lateral annular tissue Doppler. The annulus is carried by long-axis shortening and lengthening, so the
// velocity follows the rate of change of LV volume: toward the apex while the ventricle ejects (s′, above
// the baseline) and back toward the atrium while it fills (e′ and a′, below it). The e′ amplitude comes
// from the model of annular velocity in diastcore.js (relaxation and lengthening load) and a′ from the
// volume the atrium moves. Two features the flow waveform cannot give are drawn on top. The onset of e′
// lags the onset of mitral inflow, by an interval that lengthens as relaxation slows (Rivas-Gotz 2003);
// the lag here is scaled from τ and is illustrative. Each isovolumic period carries a short biphasic
// deflection as the walls change shape at constant volume, which is why the recording crosses the baseline
// twice between s′ and e′ rather than running flat.
const TDI = { lagPerMs: 0.5, isoV: 3.2, isoDur: 0.055 };
function fillingLag(e, dt) {
  return Math.round(Math.max(0, TDI.lagPerMs * (e.tauMs - 36)) / 1000 / dt);
}
function carryLength(b) {
  let i = 0;
  while (b.rec.Qmv[i] > 0) i++;
  return i;
}
// Scale one filling period, from mitral closure to the next closure. In AF the
// peak can fall past the QRS and should not set the scale of the following E wave.
function fillingScale(b, next, e) {
  let early = 1, late = 1;
  const include = ({ Qmv, aAct }, from, to) => {
    for (let i = from; i < to; i++) {
      if (aAct[i] < 0.02) early = Math.max(early, Qmv[i]);
      else late = Math.max(late, Qmv[i]);
    }
  };
  include(b.rec, carryLength(b), b.rec.t.length);
  include(next.rec, 0, carryLength(next));
  return { early: e.ep / early, late: (e.ap || 0) / late };
}
export function annulusTrace(b, e, normalSV, prev = b, next = b) {
  const { Qao, t } = b.rec, n = t.length, dt = b.dt;
  const qa = Math.max(1, ...Qao);
  const scale = fillingScale(b, next, e), carry = fillingScale(prev, b, e);
  const sp = 9 * Math.sqrt(b.lv.fwdSV / normalSV);     // s′ with the volume ejected
  const lag = fillingLag(e, dt), end = lag + carryLength(b);
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const src = i < lag ? prev.rec : b.rec, j = i - lag + (i < lag ? src.t.length : 0);
    const k = i < end ? carry : scale;
    v[i] = (Qao[i] > 0 ? sp * Qao[i] / qa : 0) - src.Qmv[j] * (src.aAct[j] < 0.02 ? k.early : k.late);
  }
  // Fit the biphasic pair between QRS and ejection. Fade the deflection as
  // filling approaches its amplitude so the two velocities cannot stack.
  const biphasic = (i0, m, amp) => {
    for (let k = 0; k < m; k++) {
      const i = i0 + k, weight = Math.max(0, 1 + Math.min(0, v[i]) / TDI.isoV);
      v[i] += weight * amp * Math.sin(2 * Math.PI * k / m);
    }
  };
  const dur = Math.round(TDI.isoDur / dt);
  let iAVO = -1, iAVC = -1;
  for (let i = 0; i < n; i++) { if (iAVO < 0 && Qao[i] > 0) iAVO = i; if (Qao[i] > 0) iAVC = i; }
  if (iAVO > 0) biphasic(Math.max(0, iAVO - dur), Math.min(iAVO, dur), TDI.isoV);
  if (iAVC > 0) biphasic(iAVC, Math.min(n - iAVC, dur), -TDI.isoV);
  return v;
}

export function annulusTraces({ beats, prev, next }, e, normalSV) {
  const traces = new Map();
  beats.forEach((b, j) => {
    if (!traces.has(b)) traces.set(b, annulusTrace(b, e, normalSV, beats[j - 1] ?? prev, beats[j + 1] ?? next));
  });
  return traces;
}
