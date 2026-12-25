// Echo display and grayscale imaging shared by the two labs.
import { grainField, makeSpeckle, renderSpectrum } from './dopplerspec.js';
import { ecgWave } from './ecgwave.js';

// A shallow S curve keeps the noise floor dark and rolls off the highlights.
// Pack the warm midtones once, in the native byte order of ImageData.
export const palette = new Uint32Array(256);
const rgba = new Uint8ClampedArray(palette.buffer);
for (let i = 0; i < 256; i++) {
  const t = i / 255, mid = 4 * t * (1 - t), gray = 3 + 251 * t + 26 * mid * (t - 0.5);
  rgba.set([gray + 7 * mid, gray + 2 * mid, gray - 6 * mid, 255], 4 * i);
}

// putImageData ignores the transform. Reuse the device-pixel buffer and the
// same scatterers for each canvas, including the 1x slide and the small panels.
export function imageLayer(g, width, height) {
  const image = g.createImageData(width, height);
  return { image, gray: new Uint8ClampedArray(width * height), pixels: new Uint32Array(image.data.buffer) };
}
export function paint(g, layer, x, y, dpr, refresh = true) {
  const { gray, pixels } = layer;
  if (refresh) for (let i = 0; i < gray.length; i++) pixels[i] = palette[gray[i]];
  g.putImageData(layer.image, Math.round(x * dpr), Math.round(y * dpr));
}

const layers = new WeakMap();
export function spectrum({ g, dpr, x0, top, bottom }, yb, pxPerCm, v, options) {
  const width = v.length, height = Math.round((bottom - top) * dpr);
  if (width < 1 || height < 1) return;
  const opts = { ...options, height, dpr, baseline: (yb - top) * dpr, pxPerCm: pxPerCm * dpr };
  let layer = layers.get(g.canvas);
  if (!layer || layer.image.width !== width || layer.image.height !== height || layer.dpr !== dpr) {
    layer = { ...imageLayer(g, width, height), dpr, noise: makeSpeckle(width, opts) };
    layers.set(g.canvas, layer);
  }
  renderSpectrum(v, opts, layer.noise, layer.gray);
  paint(g, layer, x0, top, dpr);
}
export function zeroLine(g, x, w, y, dpr) {
  const h = Math.max(1, Math.round(0.7 * dpr));
  g.fillStyle = '#737B74'; g.fillRect(x, Math.round(y * dpr - h / 2) / dpr, w, h / dpr);
}
export function axes({ g, x0, pw, dpr }, yb, pxPerCm, lo, hi, step, label, T) {
  zeroLine(g, x0, pw, yb, dpr);
  g.font = '11px system-ui'; g.textAlign = 'right'; g.beginPath();
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    const y = Math.round((yb - v * pxPerCm) * dpr) / dpr;
    g.fillStyle = '#A4ABA1'; g.fillText(String(v), x0 - 6, y + 4);
    g.fillStyle = '#818B82'; g.fillRect(x0 - 3, y, 3, 1);
    if (!v) continue;
    for (let k = 1; k < 2 * T; k++) g.rect(Math.round(x0 + k * pw / (2 * T)), y, 1, 1);
  }
  // Apply all dots together without punching dark holes in bright waves.
  g.globalCompositeOperation = 'lighten'; g.fillStyle = '#40453F'; g.fill();
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#A4ABA1'; g.textAlign = 'left'; g.fillText(label, 6, 14);
}
// Keep the shared P and T waves. Draw Q, R and S (time, height, width) at 1 ms steps, so the complex stays
// smooth on a wide screen and complete when a short RR spans a few dozen pixels.
const QRS = Array.from({ length: 53 }, (_, k) => [k / 1000, [[0.008, -2, 0.003], [0.02, 14, 0.0042], [0.034, -4.5, 0.005]]
  .reduce((a, [t, h, w]) => a + h * Math.exp(-0.5 * ((k / 1000 - t) / w) ** 2), 0)]);
export function ecgRow(g, x0, pw, y, s, T, pr = 0.16) {
  g.beginPath(); g.lineJoin = 'round';
  let beat = 0;
  for (let i = 0; i < s.v.length; i++) {
    const x = x0 + i * pw / s.v.length;
    if (i === s.beatStarts[beat]) {
      const onset = x - s.ph[i] * pw / T;
      if (beat) g.lineTo(onset, y); else g.moveTo(onset, y);
      for (const [t, amp] of QRS) g.lineTo(onset + t * pw / T, y - amp);
      beat++;
    }
    if (s.ph[i] > 0.052) g.lineTo(x, y - ecgWave(s.ph[i], s.Ts[i], pr));
  }
  g.strokeStyle = '#63E882'; g.lineWidth = 3; g.globalAlpha = 0.11; g.stroke();
  g.strokeStyle = '#84ED97'; g.lineWidth = 1.05; g.globalAlpha = 1; g.stroke();
  g.fillStyle = '#525953';    // 100 ms ticks, longer every half second
  for (let k = 0; k < 10 * T; k++) g.fillRect(Math.round(x0 + k * pw / (10 * T)), y + 9, 1, k % 5 ? 2 : 4);
}

// M-mode. Sample the long, fine echoes in tissue coordinates so that they
// follow the annulus even on the steep early diastolic limb.
const profile = new Float32Array(2401);
for (let i = 0; i < profile.length; i++) {
  const mm = (i - 1200) / 20;
  const echo = (depth, width) => 1 / (1 + ((mm - depth) / width) ** 2);
  profile[i] = 59 * echo(-10, 2.7) + 48 * echo(-13, 0.6) + 32 * echo(-6.7, 0.68)
    + 54 * echo(-2.4, 0.55) + 91 * echo(3.2, 0.9) + 33 * echo(5.4, 0.52) + 36 * echo(7.3, 1.6);
}
export function mModeNoise(width, { height, dpr }) {
  // Pad the resting field for up to 30 mm of travel in the 60 mm view.
  return grainField(width, Math.ceil(height * 1.5) + 1, dpr, 2851, [[12, 2.7, 0.56], [4, 1.1, 0.65], [1.3, 0.8, 0.32]]);
}
export function renderMMode(d, { height, px }, noise, out) {
  const width = d.length, row = (y) => width * Math.round(y * px);
  const a = row(1), b = row(2), c = row(3);
  for (let x = 0; x < width; x++) {
    const center = height * 0.62 - d[x] * px;
    const dy = d[x] * px, offset = Math.floor(dy), f = dy - offset;
    const ripple = noise[x] * 0.7 + noise[a + x] * 0.22;
    const sigma = 0.63 + 0.17 * noise[b + x];
    const power = 241 + 30 * noise[c + x];
    for (let y = 0, i = x; y < height; y++, i += width) {
      const j = i + offset * width, grain = noise[j] + f * (noise[j + width] - noise[j]);
      const mm = (y + 0.5 - center) / px, z = mm / sigma;
      const line = (power + 30 * grain) / (1 + z * z * (0.6 + 0.055 * z * z));
      const rel = mm + ripple + d[x] * (mm < 0 ? -0.1 : 0.038);
      const tissue = profile[Math.round(1200 + 20 * rel)] * (1 + 0.99 * grain) * (0.8 + 0.5 * y / height);
      out[i] = Math.max(0, 3 + noise[i] * 11, line, Math.min(172, tissue));
    }
  }
}

// Apical sector. Build one field of scatterers in heart coordinates, with
// the septum at x = 0. The cine resamples this field, never the last frame.
const SIDE = 680, TV = 190, MV = 204;
const textures = new Map();
function myocardium() {
  const map = new Uint8ClampedArray(SIDE * SIDE);
  // Overlapping soft reflectors along quadratic arcs. Broad muscle, narrow
  // interfaces, and a few trabeculae give different scales of backscatter.
  function arc(power, radius, x0, y0, cx, cy, x1, y1) {
    const n = Math.ceil(Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy));
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      const x = SIDE / 2 + 2 * (u * u * x0 + 2 * t * u * cx + t * t * x1);
      const y = 2 * (u * u * y0 + 2 * t * u * cy + t * t * y1);
      spot(map, SIDE, x, y, 2 * radius, 2 * radius, power);
    }
  }
  // RV free wall, septum, LV apex and lateral wall.
  arc(84, 13, -5, 69, -104, 114, -91, TV);
  arc(126, 4, -5, 78, -90, 115, -84, TV);
  arc(111, 4, -28, 76, -112, 122, -101, 180);
  arc(108, 14, 3, 54, -6, 126, 1, 204);
  arc(143, 4, -4, 74, -14, 130, -8, TV);
  arc(126, 4, 15, 56, 2, 106, 10, 202);
  arc(103, 22, 3, 65, 27, 14, 77, 99);
  arc(88, 19, 77, 99, 111, 154, 96, 204);
  arc(135, 5, 13, 64, 36, 35, 68, 108);
  arc(114, 6, 68, 108, 94, 145, 85, 203);
  arc(140, 5, 49, 48, 128, 112, 111, 195);
  // Irregular endocardium and papillary muscles.
  arc(92, 8, -63, 125, -52, 113, -42, 123);
  arc(64, 4, -68, 133, -37, 118, -14, 104);
  arc(94, 6, -23, 88, -14, 100, -18, 132);
  arc(95, 8, -79, 153, -69, 135, -69, 161);
  arc(82, 6, -77, 162, -72, 156, -63, 166);
  arc(86, 11, 77, 132, 62, 143, 65, 158);
  arc(92, 7, 14, 112, 25, 134, 22, 140);
  // Atrial walls and the two pairs of hinge points.
  arc(49, 14, -91, TV, -149, 252, -74, 279);
  arc(76, 7, -88, TV, -145, 252, -74, 279);
  arc(94, 6, -78, 277, -40, 296, 0, 267);
  arc(73, 6, 0, 204, -7, 242, 0, 267);
  arc(82, 8, 0, 267, 51, 312, 96, 266);
  arc(64, 12, 96, 266, 121, 243, 96, 204);
  arc(73, 7, 96, 266, 116, 243, 96, 204);
  arc(43, 16, -117, 197, -151, 251, -109, 268);
  arc(52, 12, -72, 293, -12, 323, 42, 305);
  arc(63, 8, 119, 131, 143, 161, 117, 208);
  arc(44, 14, -40, 70, -123, 125, -119, 181);
  arc(116, 8, 5, 202, 12, 205, 18, 204);
  arc(172, 7, -94, TV, -90, TV - 3, -82, TV);
  arc(160, 7, -10, TV, 0, 191, 2, 201);
  arc(163, 6, 84, 202, 89, 207, 97, 204);
  const grain = grainField(SIDE, SIDE, 2, 719, [[10, 6, 0.49], [3.4, 1.6, 0.73], [1.3, 0.8, 0.52]]);
  // Slightly uneven interfaces and anisotropic speckle move together.
  const warp = grainField(SIDE, SIDE, 2, 611, [[12, 9, 4.6], [2.7, 2, 1.4]]);
  const texture = new Uint8ClampedArray(map.length);
  for (let i = 0; i < map.length; i++) {
    const j = i + Math.round(warp[i]) + SIDE * Math.round(warp[map.length - i - 1]);
    texture[i] = map[j] * Math.max(0.05, 0.93 + 1.08 * grain[i]);
  }
  return texture;
}

// Filter the same tissue before minifying it. Otherwise individual bright
// grains blink in and out on a phone as they cross the pixel grid.
function tissueAt(side) {
  if (!textures.has(side)) {
    if (side === SIDE) textures.set(side, myocardium());
    else {
      const full = tissueAt(2 * side), half = new Uint8ClampedArray(side * side);
      for (let y = 0; y < side; y++) {
        for (let x = 0, k = y * 4 * side; x < side; x++, k += 2) {
          half[y * side + x] = (full[k] + full[k + 1] + full[k + 2 * side] + full[k + 2 * side + 1]) / 4;
        }
      }
      textures.set(side, half);
    }
  }
  return textures.get(side);
}

function spot(out, width, x, y, rx, ry, power) {
  const x0 = Math.max(0, Math.floor(x - rx)), x1 = Math.min(width, x + rx);
  const y0 = Math.max(0, Math.floor(y - ry)), y1 = Math.min(out.length / width, y + ry);
  for (let j = y0; j < y1; j++) {
    const a = 1 - ((j - y) / ry) ** 2;
    for (let k = x0; k < x1; k++) {
      const f = a - ((k - x) / rx) ** 2;
      if (f > 0) out[j * width + k] = Math.max(out[j * width + k], power * f * f);
    }
  }
}

export function makeSector(w, h, dpr) {
  const width = Math.round(w * 0.68 * dpr), height = Math.round((h - 40) * dpr);
  const sx = width / 520, sy = height / 340, floor = new Uint8ClampedArray(width * height);
  const gain = new Float32Array(floor.length);
  const noise = grainField(width, height, dpr, 1519, [[5.1, 2.1, 0.9], [1.5, 0.85, 0.55]]);
  const beams = grainField(1024, 1, 1, 7743, [[29, 1, 0.6], [5, 1, 0.4]]);
  for (let y = 0; y < height; y++) {
    const v = y / sy;
    for (let x = 0; x < width; x++) {
      const u = (x - width / 2) / sx, r = Math.sqrt(v * v + u * u), i = y * width + x;
      const mask = Math.min(1, (340 - r) / 10, (1.15 * v - Math.abs(u)) / 10);
      if (mask <= 0) continue;
      const beam = beams[Math.floor(512 + 430 * u / v)];
      gain[i] = mask * (1 + 0.26 * beam);
      const near = Math.max(0, 1 - r / 80), far = Math.max(0, (r - 276) / 64);
      floor[i] = gain[i] * ((13 + 20 * noise[i] + 6 * beam) * (1 + 3.4 * near + 0.9 * far)
        + near * (20 + 9 * Math.sin(0.68 * r)));
    }
  }
  const side = sx < 0.7 ? SIDE / 4 : sx < 1.35 ? SIDE / 2 : SIDE;
  return { width, height, sx: sx * 1.12, sy: sy * 1.075, floor, gain, side, tissue: tissueAt(side) };
}

// Ease the leaflets through opening and closure over a short interval of
// model inflow. Keep each reflector at the same fraction along the leaflet.
function opening(q, i, dt) {
  if (q[i] <= 0) return 0;
  const n = Math.round(0.022 / dt);
  let open = 0;
  for (let k = -n; k <= n; k++) if (q[(i + k + q.length) % q.length] > 0) open++;
  return Math.max(0, (open - n - 1) / n);
}
// Bilinear sampling keeps a wall moving continuously through subpixel steps.
function tissueRow(s, out, y, z, center, rv, lv) {
  const { width, sx, tissue, side, gain, floor } = s, scale = side / 340;
  const row = Math.floor(scale * z), f = scale * z - row;
  const atrium = Math.min(1, Math.max(0, (z - MV) / 72));
  const dxR = 1 / (sx * (rv + (1 - rv) * atrium)), dxL = 1 / (sx * (lv + (1 - lv) * atrium));
  const a = Math.max(0, Math.ceil(center - 168 / dxR)), b = Math.min(width, center + 168 / dxL);
  const depth = ((z - 185) / 78) ** 4;
  for (let x = a; x < b; x++) {
    const j = y * width + x;
    if (!gain[j]) continue;
    const u = (x - center) * (x < center ? dxR : dxL);
    const tex = side / 2 + u * scale, col = Math.floor(tex), mix = tex - col;
    const k = row * side + col;
    const p = tissue[k] + mix * (tissue[k + 1] - tissue[k]);
    const q = tissue[k + side] + mix * (tissue[k + side + 1] - tissue[k + side]);
    const echo = (p + f * (q - p)) * gain[j];
    const pool = Math.max(0.24, Math.min(1, (Math.abs(u) - 70) / 30 + depth));
    out[j] = Math.max(echo, floor[j] * pool);
  }
}

export function renderSector(s, r, i, out) {
  const { width, height, sx, sy, floor } = s;
  const { Vrv, Vlv, Qtv, Qmv } = r.rec;
  const rv = Math.cbrt(Vrv[i] / 130), lv = Math.cbrt(Vlv[i] / 140);
  const hinge = 72 + (MV - 72) * rv, mid = width / 2;
  const axis = (z) => mid + (140 - z) * 0.115 * sx * rv;
  out.set(floor);
  for (let y = 0; y < height; y++) {
    // Shortening brings the base toward the probe. Stretch the atrial
    // segment from the moving annulus to the far wall at a fixed depth.
    const v = y / sy, z = v < hinge ? 72 + (v - 72) / rv : MV + (v - hinge) * (290 - MV) / (290 - hinge);
    if (z < 1 || z >= 338) continue;
    tissueRow(s, out, y, z, axis(z), rv, lv);
  }
  function valve(span, base, open) {
    for (const lateral of [true, false]) {
      const start = lateral ? 88 : 7, reach = lateral ? -1 : 1;
      const tip = (span > 0 ? 57 : 49) + (lateral ? 18 : -22) * open;
      const lift = (span > 0 ? 8 : 5) + (lateral ? 23 : 37) * open;
      for (let k = 0; k <= 64; k++) {
        const t = k / 64, bend = 4 * t * (1 - t);
        const u = start + t * (tip - start) + reach * open * bend * 4;
        const v = base - lift * t + ((lateral ? 2 : 5) - 7 * open) * bend;
        const x = axis(v) + span * sx * u, y = (hinge + (v - MV) * rv) * sy;
        const power = 118 + 41 * Math.sin(0.21 * k + start) + 38 * Math.cos(0.74 * k);
        spot(out, width, x, y, 8 * sx, 5 * sy, power * 0.38);
        // Scatterers on the leaflet itself, including its thinner free edge.
        for (let j = 0; j < 5; j++) {
          const a = (start + k * 5 + j) ** 2 * 0.73, thickness = 1 - 0.32 * t;
          spot(out, width, x + 3 * sx * thickness * Math.sin(a), y + 3 * sy * thickness * Math.cos(a * 0.3),
            3.4 * sx, 2 * sy, power * (0.85 + 0.54 * Math.sin(a * 0.7)));
        }
        if (k < 40) {
          const h = k / 40, chord = tip + h * ((lateral ? 69 : 19) - tip) + 1.4 * Math.cos(k * 1.7);
          const z = base - lift + h * (141 - base + lift);
          spot(out, width, axis(z) + span * sx * chord, (hinge + (z - MV) * rv) * sy, 2.7 * sx, 1.8 * sy, power * 0.24);
        }
      }
    }
  }
  valve(-rv, TV, opening(Qtv, i, r.dt));
  valve(lv, MV, opening(Qmv, i, r.dt));
}
