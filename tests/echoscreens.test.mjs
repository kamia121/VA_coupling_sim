// Read the recording like a learner, using only the scale and the pixel intensities.
import assert from 'node:assert/strict';
import { _test } from '../site/js/echo.js';
import { makeSector, renderSector } from '../site/js/echoimage.js';
import { simulate } from '../site/js/engine.js';
import { presetById } from '../site/js/presets.js';

const { CASES, LVOT_D, TAPSE_K, makeScan, renderScan, trPeak } = _test;
const area = Math.PI * (LVOT_D / 2) ** 2;
const worst = { vti: 0, lvot: 0, tr: 0, tapse: 0, weak: 0 };

function envelope(buf, width, height, zero, scale) {
  return Array.from({ length: width }, (_, x) => {
    for (let y = height - 1; y >= zero; y--) {
      if (buf[y * width + x] >= 90) return (y + 0.5 - zero) / scale;
    }
    return 0;
  });
}

// Compare mid-spectrum brightness in the tallest columns, away from both
// wall clutter and the rim. PW should have a window where CW is filled.
function body(buf, edge, zero, scale) {
  const cut = 0.8 * Math.max(...edge);
  let sum = 0, count = 0;
  edge.forEach((v, x) => {
    if (v <= cut) return;
    for (let y = Math.ceil(0.35 * v * scale); y < 0.65 * v * scale; y++) {
      sum += buf[(y + zero) * edge.length + x]; count++;
    }
  });
  return sum / count;
}

function annulus(buf, width, height) {
  const px = height / 60;
  return Array.from({ length: width }, (_, x) => {
    let peak = 0;
    for (let y = 1; y < height; y++) if (buf[y * width + x] > buf[peak * width + x]) peak = y;
    // Center the caliper on the bright core, excluding adjacent fainter layers.
    let mass = 0, moment = 0;
    for (let y = Math.max(0, Math.floor(peak - px)); y <= Math.min(height - 1, peak + px); y++) {
      const weight = Math.max(0, buf[y * width + x] - 128);
      moment += weight * (y + 0.5); mass += weight;
    }
    assert.ok(mass > 0, 'annular line is continuous');
    return moment / mass / px;
  });
}

for (const [id] of CASES) {
  const r = simulate(presetById(id).params), { Qao, Vrv } = r.rec;
  const vti = Qao.reduce((sum, q) => sum + q * r.dt, 0) / area;
  const lvot = Math.max(...Qao) / area / 100, tr = trPeak(r);
  for (const [w, dpr] of [[300, 1], [300, 2], [760, 2], [1100, 1]]) {
    const label = `${id} ${w}px @${dpr}x`, width = (w - 54) * dpr;
    const h = (aspect) => Math.round(w * (w < 520 ? 0.72 : aspect));
    const ph = (h(0.42) - 70) * dpr, zero = 12 * dpr;
    const pw = makeScan('lvot', w, dpr), cw = makeScan('tr', w, dpr), tap = makeScan('tap', w, dpr);
    const good = renderScan(cw, r, false), poor = renderScan(cw, r, true), mm = renderScan(tap, r);
    const jet = envelope(good, width, ph + zero, zero, ph / 5);
    const weak = envelope(poor, width, ph + zero, zero, ph / 5);
    const line = annulus(mm, width, (h(0.46) - 46) * dpr);
    const flow = renderScan(pw, r, 0);
    const traces = [0, 20, 40].map((angle) => ({
      cos: Math.cos(angle * Math.PI / 180),
      v: envelope(angle ? renderScan(pw, r, angle) : flow, width, ph + zero, zero, ph / 2),
    }));
    assert.ok(body(flow, traces[0].v, zero, ph / 2) < 45, label + ' PW window');
    assert.ok(body(good, jet, zero, ph / 5) > 70, label + ' CW filling');
    for (const start of [0, width / 2]) {
      const beat = (a) => a.slice(start, start + width / 2);
      function check(name, error, limit) {
        worst[name] = Math.max(worst[name], error);
        assert.ok(error <= limit, `${label} beat ${start ? 2 : 1} ${name} error ${error} > ${limit}`);
      }
      for (const { v, cos } of traces) {
        const a = beat(v), integral = a.reduce((sum, u) => sum + u, 0) * r.T * 100 / a.length;
        check('vti', Math.abs(integral / (vti * cos) - 1), 0.05);
        check('lvot', Math.abs(Math.max(...a) - lvot * cos), 0.05);
      }
      check('tr', Math.abs(Math.max(...beat(jet)) - tr), 0.08);
      const ratio = Math.max(...beat(weak)) / tr;
      check('weak', ratio, 0.88);
      assert.ok(ratio > 0.3, label + ' weak signal still visible');
      const depths = beat(line);
      assert.ok(Math.abs(Math.max(...depths) - 0.62 * 60) < 0.35, label + ' annular rest depth');
      check('tapse', Math.abs(Math.max(...depths) - Math.min(...depths) - TAPSE_K * r.rv.SV), 0.7);
    }
    // Rebuild from the seed and repeat after changing settings.
    assert.deepEqual(renderScan(makeScan('lvot', w, dpr), r, 0), flow);
    assert.deepEqual(renderScan(cw, r, false), good);
    assert.deepEqual(renderScan(makeScan('tr', w, dpr), r, true), poor);
    assert.deepEqual(renderScan(makeScan('tap', w, dpr), r), mm);

    const s = makeSector(w, h(0.5), dpr), pixels = new Uint8ClampedArray(s.width * s.height);
    const ed = Vrv.indexOf(Math.max(...Vrv)), es = Vrv.indexOf(Math.min(...Vrv));
    renderSector(s, r, ed, pixels);
    const saved = pixels.slice();
    renderSector(s, r, es, pixels);
    assert.notDeepEqual(pixels, saved, label + ' RV contracts');
    renderSector(s, r, ed, pixels);
    assert.deepEqual(pixels, saved, label + ' cine returns to the same frame');
  }
}
console.log(`Maximum errors: VTI ${(100 * worst.vti).toFixed(2)}%, LVOT ${worst.lvot.toFixed(3)} m/s, TR ${worst.tr.toFixed(3)} m/s, TAPSE ${worst.tapse.toFixed(2)} mm. Weak TR reached at most ${(100 * worst.weak).toFixed(1)}% of peak.`);
