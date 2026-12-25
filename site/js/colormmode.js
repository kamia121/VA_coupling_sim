// Color M-mode. Time runs from left to right, depth from the mitral tips up
// toward the apex. The raster samples pixel centers, the calipers use CSS pixels.
import { MM } from './vpcore.js';
import { grainField } from './dopplerspec.js';
import { axes, ecgRow, palette } from './echoimage.js';

const unit = (v) => Math.max(0, Math.min(1, v));
const bell = (v) => 1 / (1 + v * v * (1 + 0.25 * v * v));

export function mmodeLayout(F, w, dpr = 1) {
  const narrow = w < 480, x0 = narrow ? 36 : 44, top = 10;
  const pw = w - x0 - (narrow ? 34 : 44), ph = Math.max(262, Math.round(w * 0.39));
  const width = Math.round(pw * dpr), height = Math.round(ph * dpr);
  // In a short RR, propagation can reach 4 cm after the next QRS.
  const tLo = narrow ? F.t0 - 0.125 : -0.045, tHi = F.T + 0.078;
  const span = tHi - tLo, pxPerCm = ph / (F.L + MM.laDepth);
  const px = (t) => x0 + pw * (t - tLo) / span, py = (x) => top + (F.L - x) * pxPerCm;
  const toData = (p) => ({ t: tLo + (p.x - x0) * span / pw, x: F.L - (p.y - top) / pxPerCm });
  const bar = { x: (x0 + pw + w) / 2, y: top + 35, length: 132 };
  return { w, h: top + ph + 72, bar, dpr, x0, top, pw, ph, width, height, tLo, span, pxPerCm, px, py, toData };
}

// Reflectors move with long-axis shortening and separate during mitral
// inflow. Sample the stretched speckle in the moving tissue coordinates.
function tissue(F, r, { width, height, dpr, tLo, span }) {
  const gray = new Uint8ClampedArray(width * height);
  const scale = height / (F.L + MM.laDepth), pad = Math.ceil(2 * scale);
  const grain = grainField(width, height + 2 * pad, dpr, 631, [[25, 2.4, 0.7], [7, 1.1, 0.72], [1.7, 0.8, 0.5]]);
  const slow = grainField(width, height + 2 * pad, dpr, 921, [[47, 12, 0.7], [12, 5, 0.46]]);
  const { Vlv, Qmv } = r.rec;
  const half = Math.round(0.01 / r.dt), peak = Math.max(...Qmv);
  const base = new Float32Array(width), open = new Float32Array(width);
  for (let i = 0; i < width; i++) {
    const t = tLo + (i + 0.5) * span / width, k = Math.floor(((t + F.T) % F.T) / r.dt);
    base[i] = 1.9 * (1 - Vlv[k] / r.lv.EDV);
    for (let h = -half; h <= half; h++) open[i] += Math.max(0, Qmv[(k + h + Qmv.length) % Qmv.length]);
    open[i] = Math.sqrt(open[i] / ((2 * half + 1) * peak));
  }
  for (let j = 0; j < height; j++) {
    const x = F.L - (j + 0.5) / scale, near = unit((x - F.L + 2.5) / 1.5);
    for (let i = 0, k = j * width; i < width; i++, k++) {
      const shift = base[i] * (1 - 1.18 * near), y = pad + j + shift * scale;
      const p = Math.floor(y) * width + i, f = y - Math.floor(y);
      const n = grain[p] + f * (grain[p + width] - grain[p]), m = slow[p];
      const a = F.L - x + shift + 0.105 * m, b = x - shift + 0.81 + 0.09 * m;
      const apex = 60 * bell(a / 0.62) + 65 * bell((a - 0.34) / 0.08) + 32 * bell((a - 0.82) / 0.18);
      const annulus = 46 * bell((b + 0.4) / 0.8) + 60 * bell((b + 0.44) / 0.07)
        + 99 * bell((b - 0.16 - 0.91 * open[i]) / 0.092) + 63 * bell((b + 0.48 * open[i]) / 0.1);
      gray[k] = 14 + 17 * n + 11 * m + (apex + annulus) * (0.92 + 0.8 * n + 0.38 * m);
    }
  }
  return gray;
}

// Acquire once per patient and screen size. Velocity, color priority and
// variance are independent of the Nyquist setting.
export function sampleMmode(F, r, plot) {
  const { width, height, dpr, tLo, span } = plot, gray = tissue(F, r, plot);
  const velocity = new Float32Array(gray.length), power = new Uint8ClampedArray(gray.length);
  const variance = new Uint8ClampedArray(gray.length);
  const seed = Math.round(1000 * F.L);
  const plume = grainField(width, height, dpr, seed ^ 2327, [[14, 35, 0.85], [5, 14, 0.57]]);
  const gates = grainField(width, height, dpr, seed ^ 541, [[7, 5, 0.75], [3.2, 2.7, 0.72]]);
  const fine = grainField(width, height, dpr, seed ^ 1977, [[3.2, 1.7, 0.82], [1.2, 1, 0.56]]);
  const { Qao } = r.rec, peak = Math.max(...Qao), { E, L } = F;
  const start = Qao.findIndex((q) => q > 0) * r.dt, duration = F.t0 - start;
  const tPeak = F.sFirst(0.98 * E), onset = F.sFirst(0.25 * E), hasA = r.params.aKick > 0;
  const dilated = unit((L - 8.7) / 1.9), dt = span / width;
  for (let j = 0; j < height; j++) {
    const x = L - (j + 0.5) * (L + MM.laDepth) / height, depth = Math.max(0, x);
    const lag = depth / F.c, g = F.g(depth);
    // Protect the upstroke through the highest selectable Nyquist limit.
    const end = F.sFirst(Math.min(0.98, 0.71 / g) * E) + lag;
    const measured = unit((MM.span + 1.25 - depth) / 1.2);
    const jet = (x / L - 0.52) / 0.34;
    const center = start + duration * (0.44 - 0.16 * jet);
    const wall = Math.min((x + 1.42) / 0.92, (L - x - 0.32) / 0.74);
    for (let i = 0, k = j * width; i < width; i++, k++) {
      const t = tLo + (i + 0.5) * dt, a = plume[k], b = gates[k], n = fine[k];
      if (t < F.t0) {
        // Away from the apex during ejection. The inflow beam sees only
        // part of the outflow, with intermittent loss of the signal.
        if (t < 0) continue;
        const flow = Qao[Math.floor(t / r.dt)] / peak;
        const q = flow * unit(1.15 - jet * jet - ((t - center) / (0.31 * duration)) ** 2 + 0.48 * a + 0.29 * b);
        if (q <= 0) continue;
        velocity[k] = -E * Math.min(0.245, 0.18 * Math.sqrt(q) * (1 + 0.29 * a + 0.13 * b));
        power[k] = 255 * unit(0.19 + q * 2.5) * unit(3 * q + 0.52 * (a + b)) * (0.8 + 0.25 * a + 0.2 * b + 0.15 * n);
        continue;
      }
      const front = measured * unit(1 - (t - end - 0.005) / 0.034);
      const jitter = (1 - front) * (0.011 * a + 0.004 * b) + 0.0014 * b + 0.0007 * n;
      const s = t + jitter, sA = s - depth / MM.cA, grain = 0.55 * a + 0.54 * b + 0.28 * n;
      let v = F.at(x, s);
      // In fused filling the faster A front can overtake E. Resolve the
      // early component of the same field while measuring its upstroke.
      // In AF, tA is just the final sample of the record.
      if (x > 0 && sA >= F.tA && sA < F.T && s - lag < F.tA) {
        v += (hasA ? front : 1) * (F.at(0, s - lag) * g - v);
      }
      // A steep upstroke can cross the lowest limit in one phone pixel.
      // Retain a short red shoulder from the adjacent sample without
      // advancing any aliased velocity.
      if (s < onset + lag && s > onset + lag - 0.024) {
        const next = s + Math.max(0.005, 0.009 + 0.008 * grain);
        v = Math.max(v, Math.min(0.24 * E, 0.44 * F.at(x, next)));
      }
      v *= 1 + (1 - front) * (0.15 * a + 0.094 * b + 0.03 * n);
      // Color priority falls as the early column disperses. Keep the
      // atrial column when it arrives, even if E and A overlap.
      const atrial = hasA && sA >= F.tA && F.at(0, sA) > 0;
      const age = t - lag - tPeak;
      const coherent = atrial ? 1 : unit(1.44 - age / 0.056 + 0.74 * grain);
      // A weaker, slower return of color behind E, strongest in a long LV.
      // Never add velocities or allow this signal to alias.
      const late = s - 0.068 - 1.23 * lag;
      const wake = late < F.tA && x > 0 ? F.at(0, late) * unit((x - 0.6) / 2.7)
        * (0.2 + 0.08 * dilated) * unit(1.17 + 0.91 * a + 0.36 * b)
        * bell((late - tPeak) / 0.07) * (1 - front) : 0;
      const tail = wake > v * coherent;
      if (tail) v = Math.min(0.28 * E, wake);
      if (v <= 0) continue;
      const strength = v / E;
      const mask = tail ? unit((strength - 0.05 + 0.08 * grain) * 9) * (0.76 + 0.2 * dilated)
        : unit((strength - 0.105 + 0.12 * grain) * 15) * coherent;
      const gain = unit(0.83 + 0.53 * grain - gray[k] / 235);
      velocity[k] = v;
      const leading = unit(12 * strength + 0.8 * grain) * (0.81 + 0.38 * grain);
      power[k] = 255 * unit(wall + 0.27 * grain) * (front * leading + (1 - front) * mask * gain);
      variance[k] = 220 * (1 - front) * unit((0.78 * n + 0.62 * b - 0.62) * 3.3) * unit(strength + bell(x / 1.1));
    }
  }
  return { gray, velocity, power, variance, width, dpr };
}

// The bar and the scan use the same signed velocity map. Reserve yellow
// and cyan for the fastest samples just either side of the wrap.
const colors = new Uint8ClampedArray(3 * 513);
for (let i = -256; i <= 256; i++) {
  const f = Math.abs(i) / 256, hot = unit((f - 0.855) / 0.145);
  const level = 72 + 198 * f;
  colors.set(i >= 0 ? [level, 198 * hot, 0] : [0, 180 * hot, level], 3 * (256 + i));
}

// Row-major RGBA. Reuse the displayed ImageData when only the scale changes.
export function renderMmode({ gray, velocity, power, variance, width, dpr = 1 }, N, out = new Uint8ClampedArray(4 * gray.length)) {
  const pixels = new Uint32Array(out.buffer, out.byteOffset, gray.length);
  power ??= new Uint8Array(gray.length).fill(255);
  variance ??= new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) {
    pixels[i] = palette[gray[i]];
    if (!power[i]) continue;
    const v = velocity[i] / N, f = v - 2 * Math.floor((v + 1) / 2);
    const k = 3 * (256 + Math.round(256 * f)), o = i * 4;
    const alpha = power[i] / 255 * Math.min(1, Math.abs(f) * 10);
    out[o] += alpha * (colors[k] - out[o]);
    out[o + 1] += alpha * (colors[k + 1] + variance[i] - out[o + 1]);
    out[o + 2] += alpha * (colors[k + 2] - out[o + 2]);
  }
  // A sample covers several device pixels. Blend after wrapping so a
  // boundary averages colors without creating spurious low velocities.
  if (!width) return out;
  const mix = Math.min(0.15, 0.07 * dpr), row = width * 4;
  for (let j = width; j < pixels.length - width; j += width) {
    for (let i = j + 1; i < j + width - 1; i++) {
      if (!power[i]) continue;
      for (let k = i * 4; k < i * 4 + 3; k++) {
        out[k] += mix * (out[k - 4] + out[k + 4] + out[k - row] + out[k + row] - 4 * out[k]);
      }
    }
  }
  return out;
}

// Start the ECG ruler 500 ms before closure, then clip to the visible
// window. Its 100 ms ticks line up with the time labels at either width.
export function mmodeFrame(g, p, F, af) {
  const { w, h, dpr, top, x0, pw, ph, px, py, pxPerCm, tLo, span } = p;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#111412'; g.fillRect(0, 0, w, h);
  axes({ g, x0, pw, dpr }, py(0), pxPerCm, -MM.laDepth, F.L, 2, '', span);
  g.textAlign = 'center';
  g.save(); g.translate(12, top + ph / 2); g.rotate(-Math.PI / 2);
  g.fillText('Distance from the mitral tips toward the apex, cm', 0, 0, ph);
  g.restore();
  const start = F.t0 - 0.5, duration = tLo + span - start, n = Math.ceil(pw * dpr * duration / span);
  const phs = new Float64Array(n), beatStarts = [];
  for (let i = 0; i < n; i++) {
    const t = start + i * duration / n;
    phs[i] = (t + F.T) % F.T;
    if (i && phs[i] < phs[i - 1]) beatStarts.push(i);
  }
  const s = { v: phs, ph: phs, Ts: new Float64Array(n).fill(F.T), beatStarts };
  g.save(); g.beginPath(); g.rect(x0, top + ph, pw, 45); g.clip();
  ecgRow(g, px(start), pw * duration / span, top + ph + 23, s, duration, af ? 0 : 0.16);
  g.restore();
  const step = pw / span < 290 ? 200 : 100;
  for (let ms = -400; ms <= 1000; ms += step) {
    const x = px(F.t0 + ms / 1000);
    if (x >= x0 && x <= x0 + pw) g.fillText(String(ms).replace('-', '−'), x, h - 22);
  }
  g.fillText('Time from aortic valve closure, ms', x0 + pw / 2, h - 4);

  const { x, y, length } = p.bar;
  const rows = Math.round(length * dpr);
  for (let i = 0; i < rows; i++) {
    const k = 3 * Math.round(512 * (1 - i / (rows - 1)));
    g.fillStyle = `rgb(${colors[k]},${colors[k + 1]},${colors[k + 2]})`;
    g.fillRect(x - 6, (Math.round(y * dpr) + i) / dpr, 12, 1 / dpr);
  }
  g.fillStyle = '#A4ABA1'; g.fillRect(x - 8, y + length / 2, 16, 1);
  g.fillText('cm/s', x, y - 21);
}

export function nyquistLabels(g, { bar: { x, y, length } }, N) {
  g.fillStyle = '#111412';
  g.fillRect(x - 16, y - 17, 32, 16);
  g.fillRect(x - 16, y + length + 2, 32, 17);
  g.fillStyle = '#A4ABA1'; g.font = '11px system-ui'; g.textAlign = 'center';
  g.fillText('+' + Math.round(N), x, y - 6);
  g.fillText('−' + Math.round(N), x, y + length + 14);
}

// Atrial contraction starts while mitral velocity is still within 5% of E, so no separate early wave remains.
export const wavesFused = (F) => F.U(F.tA) >= 0.95 * F.E;

// Velocity whose share sets the Nyquist limit, cm/s: E, or the peak of the whole wave when E and A form one wave
// (merged in the readout). F.E is then only the velocity at the start of atrial contraction.
export function nyquistScale(F, merged) {
  if (!merged) return F.E;
  let peak = 0;
  for (let t = F.t0; t < F.T; t += 0.001) peak = Math.max(peak, F.U(t));
  return peak;
}
