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
    const spread = (pulmonary ? 0.16 + 0.18 * decay : 0.055 + 0.24 * decay) * len + pxPerCm;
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
export function annulusTrace(b, e, normalSV) {
  const { Qao, Qmv, aAct, t } = b.rec, n = t.length, dt = b.dt;
  const qa = Math.max(1, ...Qao);
  const eMax = Math.max(1, ...Qmv.map((q, i) => (aAct[i] < 0.02 ? q : 0)));
  const aMax = Math.max(1, ...Qmv.map((q, i) => (aAct[i] >= 0.02 ? q : 0)));
  const sp = 9 * Math.sqrt(b.lv.fwdSV / normalSV);     // s′ with the volume ejected
  const lag = Math.round(Math.max(0, TDI.lagPerMs * (e.tauMs - 36)) / 1000 / dt);
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = Math.max(0, i - lag);
    v[i] = (Qao[i] > 0 ? sp * Qao[i] / qa : 0)
      - (aAct[j] < 0.02 ? e.ep * Qmv[j] / eMax : (e.ap || 0) * Qmv[j] / aMax);
  }
  // isovolumic deflections: one biphasic pair as the aortic valve opens and one as it closes
  const biphasic = (i0, amp) => {
    const m = Math.round(TDI.isoDur / dt);
    for (let k = 0; k < m; k++) { const i = i0 + k; if (i >= 0 && i < n) v[i] += amp * Math.sin(2 * Math.PI * k / m); }
  };
  let iAVO = -1, iAVC = -1;
  for (let i = 0; i < n; i++) { if (iAVO < 0 && Qao[i] > 0) iAVO = i; if (Qao[i] > 0) iAVC = i; }
  if (iAVO > 0) biphasic(iAVO - Math.round(TDI.isoDur / dt), TDI.isoV);
  if (iAVC > 0) biphasic(iAVC, -TDI.isoV);
  return v;
}
