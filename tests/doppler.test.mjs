// Recover velocities from the displayed intensities, without using the input trace
// to locate either the PW edge or the tissue band. Run with node tests/doppler.test.mjs.
import assert from 'node:assert/strict';
import { simulate } from '../site/js/engine.js';
import { GRADES, MV_AREA, echo, readout, solveCond } from '../site/js/diastcore.js';
import { annulusTrace, makeSpeckle, mitralClicks, renderSpectrum, sampleSweep } from '../site/js/dopplerspec.js';

const norm = simulate({ mvArea: MV_AREA });
const pvArea = Math.max(...norm.rec.Qla) / 55;   // the screen's existing velocity calibration

function measure(buf, { height, baseline, pxPerCm, mode }) {
  const width = buf.length / height;
  return Array.from({ length: width }, (_, x) => {
    let edge = 0, moment = 0, mass = 0;
    for (let y = 0; y < height; y++) {
      const p = buf[y * width + x], velocity = (baseline - y - 0.5) / pxPerCm;
      if (p >= 90 && Math.abs(velocity) > Math.abs(edge)) edge = velocity;
      if (p > 64) { moment += (p - 64) * velocity; mass += p - 64; }
    }
    return mode === 'tdi' ? moment / (mass || 1) : edge;
  });
}

const max = (v, from, to) => Math.max(...v.slice(from, to));
const reverse = (v, from, to) => -Math.min(...v.slice(from, to));
let worstPW = 0, worstTDI = 0;
function checkSweep(grade, af = false) {
  const sol = solveCond(grade.params, af ? { rhythm: 'af', afRate: 110 } : {});
  const beats = af ? sol.beats.slice(1, 6) : [sol.r, sol.r], e = readout(sol).echo;
  const sw = { beats, T: beats.reduce((t, b) => t + b.T, 0) };
  const tissue = new Map(beats.map((b) => [b, annulusTrace(b, e, norm.lv.fwdSV)]));
  // Phone, live high-density canvas, and slide export, excluding the margins.
  for (const [w, h, dpr] of [[250, 116, 1], [635, 204, 2], [1050, 370, 1]]) {
    const n = w * dpr, height = h * dpr;
    const mv = sampleSweep(sw, n, (b, i) => b.rec.Qmv[i] / MV_AREA);
    const pv = sampleSweep(sw, n, (b, i) => b.rec.Qla[i] / pvArea);
    const td = sampleSweep(sw, n, (b, i) => tissue.get(b)[i]);
    function recover(s, lo, hi, options) {
      const pxPerCm = height / (hi - lo);
      const opts = { ...options, height, dpr, pxPerCm, baseline: hi * pxPerCm, beatStarts: s.beatStarts };
      return measure(renderSpectrum(s.v, opts), opts);
    }
    const inflow = recover(mv, 0, 140, { mode: 'pw', seed: 1453, clicks: mitralClicks(sw, n) });
    const venous = recover(pv, Math.min(...pv.v) < -80 * 7 / 18 ? -40 : -80 * 7 / 18, 80, { mode: 'pw', pulmonary: true, seed: 3733 });
    const annulus = recover(td, -16, 16, { mode: 'tdi', seed: 2791 });
    assert.ok(inflow.every((v, i) => mv.v[i] > 0 || v === 0), 'No false flow during mitral closure or valve clicks');

    for (const [j, b] of beats.entries()) {
      const { Qmv, Qla, t, aAct } = b.rec, ref = echo(b);
      const start = mv.beatStarts[j], end = mv.beatStarts[j + 1] ?? n;
      const open = Qmv.findIndex((q, i) => q > 0 && t[i] > b.tEs);
      const atrial = aAct.findIndex((a, i) => a > 0.02 && t[i] > b.tEs);
      const col = (i) => mv.ph.findIndex((ph, x) => x >= start && x < end && ph >= t[i]);
      const mvo = col(open), a = af ? end : col(atrial);
      assert.ok(start < mvo && mvo < a && a <= end);
      function peak(name, got, expected, tdi = false) {
        const error = Math.abs(got - expected);
        if (tdi) worstTDI = Math.max(worstTDI, error); else worstPW = Math.max(worstPW, error);
        assert.ok(error <= (tdi ? 0.5 : 3),
          `${grade.short}${af ? ' AF' : ''}, beat ${j + 1}, ${w}px @${dpr}x, ${name}: ${got} vs ${expected} cm/s`);
      }
      // AF readouts average several cycles. Use the individual, sometimes truncated, waves.
      peak('E', max(inflow, mvo, a), ref.E);
      peak('S', max(venous, start, mvo), ref.S / pvArea);
      peak('D', max(venous, mvo, end), ref.D / pvArea);
      peak('s′', max(annulus, start, mvo), Math.max(...tissue.get(b)), true);
      peak('e′', reverse(annulus, mvo, a), af ? reverse(tissue.get(b), open) : e.ep, true);
      if (af) continue;
      peak('A', max(inflow, a, end), ref.A);
      peak('Ar', reverse(venous, a, end), reverse(Qla, atrial) / pvArea);
      peak('a′', reverse(annulus, a, end), e.ap, true);
      // Check the deceleration limb used for DT, where the window fills in.
      const errors = [];
      for (let i = mv.v.indexOf(max(mv.v, mvo, a), mvo); i < a; i++) {
        if (mv.v[i] <= 0.9 * e.E && mv.v[i] >= 0.4 * e.E) errors.push(Math.abs(inflow[i] - mv.v[i]));
      }
      assert.ok(errors.reduce((s, x) => s + x, 0) / errors.length < 2, 'E deceleration follows the model');
    }
  }
}
for (const grade of GRADES) checkSweep(grade);
checkSweep(GRADES[2], true);
console.log(`Maximum peak errors in cm/s, PW ${worstPW.toFixed(2)}, TDI ${worstTDI.toFixed(2)}`);

const opts = { height: 128, baseline: 80, pxPerCm: 1, seed: 123, beatStarts: [0, 96] };
for (const mode of ['pw', 'tdi']) {
  const o = { ...opts, mode, pxPerCm: mode === 'tdi' ? 8 : 1 };
  const v = new Float32Array(192).fill(56 / o.pxPerCm), a = renderSpectrum(v, o);
  assert.deepEqual(a, renderSpectrum(v, o));
  assert.notDeepEqual(a, renderSpectrum(v, { ...o, seed: 321 }));
  assert.notDeepEqual(a.slice(24 * 192, 24 * 192 + 96), a.slice(24 * 192 + 96, 25 * 192));
  if (mode === 'tdi') assert.ok(a.slice(48 * 192).every((p) => p < 90), 'No tissue fill toward zero');
}
const one = makeSpeckle(192, opts), two = makeSpeckle(384, { ...opts, dpr: 2, height: 256 });
assert.ok(one.every((p, i) => p === two[2 * (i % 192) + 768 * Math.floor(i / 192)]), 'Grain stays fixed in CSS pixels');

// Compare the same speed on the rising and falling limbs of a triangular pulse.
const pulse = Array.from({ length: 200 }, (_, i) => Math.min(i, 199 - i));
const pw = { height: 128, baseline: 118, pxPerCm: 1, seed: 17 };
const mitral = renderSpectrum(pulse, pw), vein = renderSpectrum(pulse, { ...pw, pulmonary: true });
function meanIntensity(buf, from, fraction) {
  let sum = 0;
  for (let x = from; x < from + 20; x++) {
    const y = Math.floor(pw.baseline - pulse[x] * fraction);
    for (let k = y - 2; k <= y + 2; k++) sum += buf[k * pulse.length + x];
  }
  return sum / 100;
}
assert.ok(meanIntensity(mitral, 50, 0.4) < meanIntensity(mitral, 130, 0.4), 'The spectral window fills on deceleration');
assert.ok(meanIntensity(mitral, 50, 0.4) < meanIntensity(vein, 50, 0.4), 'Pulmonary venous flow has a broader spectrum');
assert.ok(meanIntensity(mitral, 50, 0.9) > meanIntensity(vein, 50, 0.9), 'The mitral band is brighter');
console.log('Doppler checks passed');
