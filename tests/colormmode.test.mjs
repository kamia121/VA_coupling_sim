// Read the first red-to-blue transition after aortic closure from RGBA alone.
import assert from 'node:assert/strict';
import { PATIENTS, VOLS, icuState, bedState, mmodeField, contour, measuredVp, fitSlope, MM } from '../site/js/vpcore.js';
import { mmodeLayout, sampleMmode, renderMmode, wavesFused, nyquistScale } from '../site/js/colormmode.js';

function trace(rgba, p, t0) {
  const { width, height, pw, ph, x0, top, px, py, toData } = p;
  const start = Math.ceil((px(t0) - x0) * width / pw), points = [];
  for (let d = 0; d <= 10 * MM.span; d++) {
    const j = Math.floor((py(d / 10) - top) * height / ph);
    let red = -Infinity;
    for (let i = start; i < width; i++) {
      const k = 4 * (j * width + i), color = rgba[k] - rgba[k + 2];
      if (color > 25) red = i;
      if (color < -25) {
        if (i - red <= 2) {
          const { t, x } = toData({ x: x0 + i * pw / width, y: top + (j + 0.5) * ph / height });
          points.push([t, x]);
        }
        break;
      }
    }
  }
  return points;
}

// Between closure and mitral opening, both walls should remain visible in
// warm gray against the dark pool. Check the displayed colors, not the mask.
function echoes(rgba, p, t0, label) {
  const { width, height, tLo, span } = p;
  let blue = 0, red = 0, apex = 0, base = 0, pool = 0, samples = 0;
  const end = Math.floor((t0 - tLo) * width / span);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < end + 0.03 * width / span; i++) {
      const k = 4 * (j * width + i), r = rgba[k], g = rgba[k + 1], b = rgba[k + 2];
      if (i < end) {
        if (b - r > 40) blue++;
        if (r - b > 40) red++;
      } else if (i > end) {
        assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 14, label + ' gray tissue');
        if (j < height * 0.15 && r > 80) apex++;
        if (j > height * 0.74 && r > 80) base++;
        if (j > height * 0.3 && j < height * 0.6) { pool += r; samples++; }
      }
    }
  }
  assert.ok(!red && blue > 0.005 * end * height && blue < 0.5 * end * height, label + ' patchy blue ejection');
  assert.ok(apex && base && pool / samples < 30, label + ' walls and blood pool');
}

let worst = 0, count = 0;
for (const { id } of PATIENTS) for (const af of [false, true]) {
  const s = icuState(id, { af }), r = s.sol.r, F = mmodeField(r, s.Vp);
  for (const [w, dpr] of [[300, 1], [300, 2], [760, 1], [760, 2]]) {
    const p = mmodeLayout(F, w, dpr), scan = sampleMmode(F, r, p);
    const label = `${id} ${af ? 'AF' : 'sinus'} ${w}px @${dpr}x`;
    const original = renderMmode(scan, F.E / 2);
    echoes(original, p, F.t0, label);
    const out = new Uint8ClampedArray(original.length);
    for (const share of [0.3, 0.5, 0.7]) {
      const N = F.E * share, ref = contour(F, N), where = label + ' at ' + share;
      if (ref.at(-1)[1] < MM.span - 1e-6) continue;
      const pts = trace(renderMmode(scan, N, out), p, F.t0);
      assert.equal(pts.length, ref.length, where + ' visible edge at each depth');
      assert.ok(pts.every(([t], i) => Math.abs(t - ref[i][0]) < 0.005), where + ' position within 5 ms');
      const error = Math.abs(fitSlope(pts) / measuredVp(F, N) - 1);
      assert.ok(error <= 0.06, where + ' relative slope error ' + error);
      worst = Math.max(worst, error); count++;
    }
    renderMmode(scan, F.E / 2, out);
    assert.ok(Buffer.from(out.buffer).equals(Buffer.from(original.buffer)), label + ' changing the limit back');
    if (w === 300) {
      renderMmode(sampleMmode(F, r, p), F.E / 2, out);
      assert.ok(Buffer.from(out.buffer).equals(Buffer.from(original.buffer)), label + ' deterministic acquisition');
    }
  }
}
// Slow relaxation at 87/min: E and A fuse as found and separate at 60/min. The other patients keep two waves.
for (const { id, params } of PATIENTS) {
  const fused = (s) => wavesFused(mmodeField(s.sol.r, s.Vp)), s = icuState(id);
  assert.equal(fused(s), id === 'vasoTau', id + ' fused E and A waves');
  if (id === 'vasoTau') {
    assert.equal(Math.round(60 / mmodeField(s.sol.r, s.Vp).T), 87, 'heart rate in the caption');
    assert.ok(!fused(bedState({ ...params, hr: 60, gHR: 0 })), 'separate waves at 60/min');
  }
}
// The Nyquist limit scales to E, or to the peak of the whole wave where the readout finds one wave.
let single = 0;
for (const { id } of PATIENTS) for (const ino of [false, true]) for (const vol of VOLS) {
  const s = icuState(id, { vol, ino }), F = mmodeField(s.sol.r, s.Vp), scale = nyquistScale(F, s.e.merged), at = `${id} ${ino} ${vol}`;
  if (!s.e.merged) { assert.equal(scale, F.E, at + ' scales to E'); continue; }
  single++;
  assert.ok(Math.abs(scale / Math.max(s.e.E, s.e.A) - 1) < 0.01, at + ' scales to the peak of the wave');
  assert.ok(wavesFused(F), at + ' carries the fusion caption');
}
assert.ok(single > 0, 'a state with one wave is covered');
assert.ok(count > 0);
console.log(`${count} slopes, largest error ${(100 * worst).toFixed(2)}%`);
