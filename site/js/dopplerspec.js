// Spectral Doppler. Geometry is in device pixels, one signed velocity (cm/s) per column.
function random(seed) {
  let s = (seed | 0) || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

// Interpolate bounded brightness to avoid the dark seams left by cancellation
// of coherent amplitudes. Mix short and long vertical grains in CSS pixels.
export function makeSpeckle(width, { height, dpr = 1, pulmonary = false, seed = 1 }) {
  return grainField(width, height, dpr, seed, [[pulmonary ? 1.5 : 1.8, 6.1, 0.72], [0.85, 2.1, 0.48]]);
}

export function grainField(width, height, dpr, seed, layers) {
  const out = new Float32Array(width * height);
  // A 2x canvas may need one extra row of knots. Keep the second layer's
  // seed independent of how many samples the first one consumes.
  function layer(dx, dy, weight, rand) {
    dx *= dpr; dy *= dpr;
    const n = Math.ceil(width / dx) + 1, row = new Float32Array(n);
    let a = new Float32Array(n), b = new Float32Array(n);
    const fill = (r) => { for (let i = 0; i < n; i++) r[i] = (2 * rand() - 1) * weight; };
    fill(a); fill(b);
    const col = new Int32Array(width), mix = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      col[x] = Math.floor(x / dx);
      const t = x / dx - col[x];
      mix[x] = t * t * (3 - 2 * t);
    }
    for (let y = 0, j = 0; y < height; y++) {
      while (y / dy >= j + 1) { const tmp = a; a = b; b = tmp; fill(b); j++; }
      const t = y / dy - j, f = t * t * (3 - 2 * t);
      for (let k = 0; k < n; k++) row[k] = a[k] + f * (b[k] - a[k]);
      for (let x = 0, i = y * width; x < width; x++) {
        const k = col[x];
        out[i + x] += row[k] + mix[x] * (row[k + 1] - row[k]);
      }
    }
  }
  layers.forEach(([dx, dy, weight], i) => layer(dx, dy, weight, random(seed ^ (i * 0x85ebca6b))));
  return out;
}

// Separate the stationary receiver noise and scan-line gain from moving signals.
const fields = new WeakMap();
function field(noise, width, { height, dpr = 1, baseline, pulmonary = false, seed = 1 }) {
  const old = fields.get(noise);
  if (old && old.baseline === baseline && old.seed === seed && old.pulmonary === pulmonary && old.dpr === dpr && old.line.length === width) return old;
  const bg = new Uint8ClampedArray(noise.length), line = new Float32Array(width), patch = new Float32Array(width);
  const rand = random(seed ^ 0x9e3779b9);
  let l = 0, p = 0;
  for (let x = 0; x < width; x++) {
    if (Math.floor(x / dpr) !== Math.floor((x - 1) / dpr)) {
      l = 2 * rand() - 1;
      p = 0.86 * p + 0.35 * (2 * rand() - 1);
    }
    line[x] = l; patch[x] = Math.max(-1, Math.min(1, p));
  }
  for (let y = 0; y < height; y++) {
    const floor = (pulmonary ? 0.40 : 0.52) - 0.24 / (1 + 20 * Math.abs(y - baseline) / height);
    for (let i = y * width; i < (y + 1) * width; i++) bg[i] = (noise[i] - floor) * 64;
  }
  const f = { bg, line, patch, baseline, seed, pulmonary, dpr };
  fields.set(noise, f);
  return f;
}

// Intensities in row order. The live screens supply their own reusable buffers.
export function renderSpectrum(v, opts, noise = makeSpeckle(v.length, opts), out = new Uint8ClampedArray(noise.length)) {
  const { height, baseline, pxPerCm: px, dpr = 1, mode = 'pw', pulmonary = false, clicks = [] } = opts;
  const width = v.length, tdi = mode === 'tdi', { bg, line, patch } = field(noise, width, opts);
  const flash = new Float32Array(width), step = Math.max(1, Math.round(dpr));
  out.set(bg);
  for (const c of clicks) {
    for (let x = Math.max(0, Math.floor(c - 2 * dpr)); x < Math.min(width, c + 2 * dpr); x++) {
      flash[x] = Math.max(flash[x], 76 - 36 * ((x - c) / dpr) ** 2);
    }
  }

  let peak = 0;
  for (let x = 0; x < width; x++) {
    const speed = Math.abs(v[x]), sign = v[x] < 0 ? -1 : 1, len = speed * px;
    const l = line[x], p = patch[x];
    const span = Math.max(Math.abs(v[x] - (v[x - step] ?? v[x])), Math.abs(v[x] - (v[x + step] ?? v[x])));
    if (tdi) {
      // Slow tissue motion dwells in the same bins for longer. Keep the bright
      // core symmetric and let only the faint skirt trail toward the baseline.
      const center = baseline - v[x] * px;
      const slow = 1 / (1 + span * width / (220 * step)), moving = Math.min(1, speed / 2);
      const sigma = Math.max(0.75, px * (0.56 + 0.34 * slow * moving) * (1 + 0.24 * l + 0.27 * p), 0.41 * span * px);
      const power = 75 + moving * (84 + 68 * slow) + 24 * l + 41 * p;
      const minimum = 48 + 77 * Math.min(1, speed);
      const end = Math.min(height, Math.ceil(center + 5 * sigma));
      for (let y = Math.max(0, Math.floor(center - 5 * sigma)); y < end; y++) {
        const i = y * width + x, z = (y + 0.5 - center) / sigma, u = z * z;
        const core = Math.max(minimum, power + 99 * noise[i]) / (1 + u * (0.56 + 0.1 * u));
        const skirt = z * sign > 0 ? moving * (34 + 44 * noise[i] + 20 * l) * (1 - u / 25) : 0;
        out[i] = Math.max(bg[i], core, skirt);
      }
      continue;
    }

    if (!x || speed > Math.abs(v[x - 1]) || v[x] * v[x - 1] <= 0) peak = speed;
    const decay = peak ? 1 - speed / peak : 0;
    if (!pulmonary) {
      // Low-velocity wall motion on both sides of zero and brief valve clicks.
      // Neither should reach the PW edge threshold, even with the valve shut.
      const activity = Math.min(1, speed / 48) * (1 - decay * 0.7);
      const wall = (0.19 + activity) * (56 + 40 * l + 32 * p);
      const range = (flash[x] ? 32 : 12) * px;
      for (let y = Math.max(0, Math.floor(baseline - range)); y < Math.min(height, baseline + range); y++) {
        const i = y * width + x, d = Math.abs(y + 0.5 - baseline) / px;
        const clutter = (wall + 45 * noise[i]) * Math.max(0, 1 - d / 12);
        const click = flash[x] * (1 - d / 32) * (0.75 + noise[i]);
        out[i] = Math.min(78, Math.max(bg[i], clutter, click));
      }
    }
    if (!speed) continue;

    // Vary the edge by scan line. Half a pixel centers the last visible bin
    // on the input velocity. The outer shoulder falls below 90 at this edge.
    const edge = len + 0.5 + 1.45 * l * px;
    const fade = (pulmonary ? 4.5 : 4) * px * (1 + 0.36 * l + 0.45 * p);
    const modal = (1.6 + (pulmonary ? 0.14 : 0.05) * speed) * px;
    // A single phone pixel may span much of a rapid upstroke. Broaden
    // inward there so there are no holes between adjacent spectral lines.
    const tail = (pulmonary ? 0.33 : 0.082 + 0.25 * decay) * speed;
    const spread = (2.3 + tail + Math.min(12, 0.65 * span)) * px * (1 + 0.18 * l + 0.27 * p);
    const power = (pulmonary ? 108 + 39 * Math.min(1, speed / 23) : 201) + 30 * l + 44 * p;
    const start = Math.max(0, Math.floor(sign > 0 ? baseline - edge - fade : baseline));
    const end = Math.min(height, Math.ceil(sign > 0 ? baseline : baseline + edge + fade));
    for (let y = start; y < end; y++) {
      const i = y * width + x, dist = sign * (baseline - y - 0.5), d = edge - dist;
      // Compress the low end of the rim brightness so that a dim line
      // still has a measurable edge, even on a one-column AF peak.
      const grain = noise[i], level = power + (pulmonary ? 96 : 90) * grain;
      const hot = level >= 138 ? level : 98 + 40 / (1 + (138 - level) / 40);
      let band;
      if (d < 0) {
        const t = Math.max(0, 1 + d / fade);
        band = 90 * t * t * (1 + 1.5 * (1 - t) * grain);
      } else if (d < modal) {
        const t = 1 - d / modal;
        band = 90 + (hot - 90) * (1 - t * t);
      } else {
        const z = (d - modal) / spread;
        band = hot / (1 + z * z) + (pulmonary ? 20 : 32) * grain * Math.min(1, z);
        if (pulmonary) band *= Math.min(1, 0.55 + dist / (18 * px));
      }
      out[i] = Math.max(out[i], band);
    }
  }
  if (!tdi) {
    const gap = Math.max(dpr, 1.2 * px);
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

// Echo lab outflow and regurgitation. Positive speeds in m/s run down from zero.
// Keep the receiver noise, scan lines and wall echoes fixed when changing gain.
export function renderFlow(v, opts, noise, out) {
  const { baseline, height, dpr, px, cw, weak, clicks } = opts;
  const width = v.length, { bg, line, patch } = field(noise, width, opts);
  const step = Math.max(1, Math.round(dpr));
  out.set(bg);
  for (let x = 0; x < width; x++) {
    const l = line[x], p = patch[x], speed = v[x], len = speed * px;
    let flash = 0;
    for (const c of clicks) {
      const t = (x + 0.5 - c.at) / dpr;
      flash = Math.max(flash, c.power / (1 + 0.85 * t * t));
    }
    // The wall filter leaves a narrow notch at zero. Valve clicks are
    // bilateral and fainter than the envelope, even at aortic closure.
    const wall = (cw ? 57 : 25) + 18 * p + 24 * l;
    const range = (cw ? 14 : 10) * dpr, reach = flash > 4 ? 0.23 * (height - baseline) : range;
    for (let y = Math.max(0, Math.floor(baseline - reach)); y < Math.min(height, baseline + reach); y++) {
      const i = y * width + x, r = Math.abs(y + 0.5 - baseline), grain = noise[i];
      const clutter = (wall + 50 * grain) * Math.max(0, 1 - r / range);
      const click = flash * (1 - r / reach) * (1.5 + grain);
      out[i] = Math.min(82, Math.max(bg[i], clutter, click));
    }
    if (!speed) continue;
    const span = Math.max(Math.abs(speed - (v[x - step] ?? speed)), Math.abs(speed - (v[x + step] ?? speed)));
    const edge = len + 0.5 + (cw ? 0.025 : 0.012) * l * px;
    const fade = Math.max(1, 2.4 * dpr * (1 + 0.4 * l + 0.32 * p), Math.min(0.15, span) * px);
    const modal = Math.min(len * 0.28, (cw ? 0.08 : 0.012 + 0.022 * speed) * px);
    const spread = (0.016 + 0.047 * speed + 0.78 * span) * px * (1 + 0.19 * l + 0.25 * p);
    const power = (cw ? 155 : 214) + 32 * l + 42 * p;
    const gain = weak ? Math.max(0.05, 0.48 + 0.64 * p + 0.13 * l) : 1;
    // Soften the sides where the modeled jet starts or stops abruptly.
    const side = cw && (v[x - step] === 0 || v[x + step] === 0) ? 0.56 : 1;
    const end = Math.min(height, Math.ceil(baseline + edge + fade));
    for (let y = Math.floor(baseline); y < end; y++) {
      const i = y * width + x, r = y + 0.5 - baseline, d = edge - r, grain = noise[i];
      const hot = Math.max(115, power + 103 * grain);
      let band;
      // Place the visible shoulder at the model velocity. Feather outward
      // into noise, and broaden inward during rapid acceleration.
      if (d < 0) {
        const t = Math.max(0, 1 + d / fade);
        band = 90 * t * t * (1 + 1.4 * (1 - t) * grain);
      } else if (d < modal) {
        const t = 1 - d / modal;
        band = hot - (hot - 90) * t * t;
      } else if (cw) {
        const u = (d - modal) / (0.14 * len);
        band = Math.max(29, power - 61 + 99 * grain + 62 / (1 + u * u) + 20 * d / len);
      } else {
        const u = (d - modal) / spread;
        band = hot / (1 + u * u) + 29 * grain * Math.min(1, u);
      }
      if (weak) {
        // Intermittent dropout is worst at high velocity. Leave only wisps
        // of the true edge, without drawing a second, lower contour.
        band *= gain * (0.06 + 0.76 * Math.min(1, Math.max(0, (d / len - 0.12) * 3.8)));
      }
      out[i] = Math.max(out[i], side * band);
    }
  }
  for (let y = Math.floor(baseline - 2 * dpr); y < baseline + 2 * dpr; y++) {
    const f = Math.max(0, Math.min(1, Math.abs(y + 0.5 - baseline) / dpr - 1));
    for (let i = y * width; i < (y + 1) * width; i++) out[i] *= f;
  }
}
