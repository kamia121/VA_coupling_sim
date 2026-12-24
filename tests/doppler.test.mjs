// Recover velocities from the displayed intensities, without using the input trace
// to locate either the PW edge or the tissue band. Run with node tests/doppler.test.mjs.
import assert from 'node:assert/strict';
import { simulate } from '../site/js/engine.js';
import { GRADES, MV_AREA, echo, readout, solveCond, PV_AREA } from '../site/js/diastcore.js';
import { afPeaks, annulusTrace, annulusTraces, dopplerSweep, makeSpeckle, mitralClicks, renderSpectrum, sampleSweep, venousTraces } from '../site/js/dopplerspec.js';

const norm = simulate({ mvArea: MV_AREA });
const pvArea = PV_AREA;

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
let worstPW = 0, worstTDI = 0, worstSlope = 0;
function checkSweep(grade, af = false) {
  const sol = solveCond(grade.params, af ? { rhythm: 'af', afRate: 110 } : {});
  const sw = dopplerSweep(sol), { beats } = sw, e = readout(sol).echo;
  const tissue = annulusTraces(sw, e, norm.lv.fwdSV), venous = venousTraces(sw, pvArea);
  // Phone, live high-density canvas, and slide export, excluding the margins.
  for (const [w, h, dpr] of [[250, 116, 1], [250, 116, 2], [635, 204, 2], [770, 258, 2], [1050, 370, 1]]) {
    const n = w * dpr, height = h * dpr;
    const mv = sampleSweep(sw, n, (b, i) => b.rec.Qmv[i] / MV_AREA);
    const pv = sampleSweep(sw, n, (b, i) => venous.get(b)[i]);
    const td = sampleSweep(sw, n, (b, i) => tissue.get(b)[i]);
    function recover(s, lo, hi, options) {
      // Match drawTrace's headroom for the peak marker on a small screen.
      const tdi = options.mode === 'tdi';
      if ((hi - Math.max(...s.v) - (tdi ? 2.2 : options.pulmonary ? 4.5 : 2.4)) * h / (hi - lo) < 6) hi += tdi ? 8 : 20;
      const pxPerCm = height / (hi - lo);
      const opts = { ...options, height, dpr, pxPerCm, baseline: hi * pxPerCm, beatStarts: s.beatStarts };
      return measure(renderSpectrum(s.v, opts), opts);
    }
    const inflow = recover(mv, -16, 140, { mode: 'pw', seed: 1453, clicks: mitralClicks(sw, n) });
    // The same axis as drawPV, which extends when a systolic peak exceeds 80 cm/s.
    const top = Math.max(80, 20 * Math.ceil(Math.max(...pv.v) / 20)), low = Math.min(...pv.v), usual = top - top / 0.72;
    const vein = recover(pv, low < usual ? 20 * Math.floor(low / 20) : usual, top, { mode: 'pw', pulmonary: true, seed: 3733 });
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
      // In AF the QRS can cut D off on its upstroke. The display averages over mitral closure there, so
      // compare with the displayed velocity. checkBoundaries holds the marked S and D to the model.
      peak('S', max(vein, start, mvo), af ? max(pv.v, start, mvo) : ref.S / pvArea);
      peak('D', max(vein, mvo, end), af ? max(pv.v, mvo, end) : ref.D / pvArea);
      peak('s′', max(annulus, start, mvo), Math.max(...tissue.get(b)), true);
      peak('e′', reverse(annulus, mvo, a), af ? reverse(tissue.get(b), open) : e.ep, true);
      if (af) continue;
      peak('A', max(inflow, a, end), ref.A);
      peak('Ar', reverse(vein, a, end), reverse(Qla, atrial) / pvArea);
      peak('a′', reverse(annulus, a, end), e.ap, true);
      // Check the deceleration limb used for DT, where the window fills in.
      const errors = [];
      for (let i = mv.v.indexOf(max(mv.v, mvo, a), mvo); i < a; i++) {
        if (mv.v[i] <= 0.9 * e.E && mv.v[i] >= 0.4 * e.E) errors.push(Math.abs(inflow[i] - mv.v[i]));
      }
      const mean = errors.reduce((s, x) => s + x, 0) / errors.length;
      worstSlope = Math.max(worstSlope, mean);
      assert.ok(mean < 2, 'E deceleration follows the model');
    }
  }
}
for (const grade of GRADES) { checkSweep(grade); checkSweep(grade, true); }
console.log(`Maximum peak errors in cm/s, PW ${worstPW.toFixed(2)}, TDI ${worstTDI.toFixed(2)}, worst mean E deceleration error ${worstSlope.toFixed(2)}`);

// Check native samples before rasterization. A change of normalization can move
// the step from the QRS to the instant the delayed trace changes source records.
function checkBoundaries(grade, rate) {
  const base = solveCond(grade.params, {}), { state, slow } = base.r;
  const sol = rate ? solveCond(grade.params, { rhythm: 'af', afRate: rate }, { state, slow }) : base;
  const sw = dopplerSweep(sol), { beats } = sw, e = readout(sol).echo;
  const tissue = annulusTraces(sw, e, norm.lv.fwdSV);
  const label = `${grade.short} ${rate ? 'AF ' + rate : 'sinus'}`;
  const prev = rate ? sol.beats[0] : sol.r;
  assert.ok(sw.prev === prev && beats[0] === (rate ? sol.beats[1] : sol.r));
  let before = annulusTrace(prev, e, norm.lv.fwdSV, prev, beats[0]);
  for (const [j, b] of beats.entries()) {
    const v = tissue.get(b), lag = Math.round(Math.max(0, e.tauMs - 36) * 0.0005 / b.dt);
    const steepest = (a) => Math.max(...a.map((x, i) => i && i !== lag ? Math.abs(x - a[i - 1]) : 0));
    const limit = Math.max(steepest(before), steepest(v));
    assert.ok(Math.abs(v[0] - before.at(-1)) <= limit, `${label} beat ${j + 1} QRS seam`);
    if (lag) assert.ok(Math.abs(v[lag] - v[lag - 1]) <= limit, `${label} beat ${j + 1} delayed seam`);
    assert.ok(-Math.min(...v) <= Math.max(e.ep, e.ap || 0, 3.2) + 1e-9, `${label} beat ${j + 1} filling plus isovolumic dip`);
    before = v;
  }
  // Averaging over mitral closure stays within 45 ms after and 30 ms before the QRS, in AF alone.
  const venous = venousTraces(sw, pvArea);
  for (const x of beats) {
    const shown = venous.get(x), raw = x.rec.Qla, m = raw.length;
    for (let i = 0; i < m; i++) {
      if (rate && (i * x.dt < 0.046 || (m - i) * x.dt < 0.031)) continue;
      assert.ok(Math.abs(shown[i] - raw[i] / pvArea) < 1e-9, `${label} venous trace is the model flow away from the QRS`);
    }
  }
  if (!rate) return;

  // The marked E wave is among the tall ones of the sweep, and the ejection is that of the next beat.
  const { j, mvo } = sw.target, b = beats[j], next = beats[j + 1];
  const tall = Math.max(...beats.flatMap((x) => [...x.rec.Qmv]));
  assert.ok(Math.max(...b.rec.Qmv.slice(mvo)) > 0.8 * tall, `${label} marked filling is not truncated`);
  assert.ok(next.lv.fwdSV > 0.8 * Math.max(...beats.map((x) => x.lv.fwdSV)), `${label} marked beat ejects`);
  for (const n of [250, 635, 1270, 1050]) {
    const td = sampleSweep(sw, n, (beat, i) => tissue.get(beat)[i]);
    const mv = sampleSweep(sw, n, (beat, i) => beat.rec.Qmv[i] / MV_AREA);
    const pv = sampleSweep(sw, n, (beat, i) => venous.get(beat)[i]);
    const { iS: sp, iD: ep } = afPeaks(sw, td, 'tdi', e);
    const { iS: S, iD: D } = afPeaks(sw, pv, 'pv', e);
    const { iD: E } = afPeaks(sw, mv, 'mv', e);
    const start = td.beatStarts[j], mid = td.beatStarts[j + 1], end = td.beatStarts[j + 2] ?? n;
    const ejecting = (x) => x >= mid && x < end && next.rec.Qao[Math.floor(td.ph[x] / b.dt)] > 0;
    assert.ok(ejecting(sp) && ejecting(S), `${label} s′ and S during the same ejection at ${n} columns`);
    assert.equal(td.v[sp], Math.max(...td.v.filter((_, x) => ejecting(x))), `${label} s′ peak`);
    assert.ok(Math.abs(-td.v[ep] - e.ep) <= 0.5, `${label} marked e′ matches the readout at ${n} columns`);
    // In short cycles filling can continue past the next QRS, but not into the next ejection.
    const avo = next.rec.Qao.findIndex((q) => q > 0);
    assert.ok(pv.v[D] > 10, `${label} D sits on a visible wave`);
    const raw = next.rec.Qla.filter((_, i) => next.rec.Qao[i] > 0);
    assert.ok(Math.abs(pv.v[S] - Math.max(...raw) / pvArea) <= 3, `${label} marked S matches the model`);
    assert.ok(Math.abs(pv.v[D] - Math.max(...b.rec.Qla.slice(mvo)) / pvArea) <= 3, `${label} marked D matches the model`);
    for (const x of [E, ep, D]) {
      assert.ok(x >= start && (x < mid ? td.ph[x] >= b.rec.t[mvo] : td.ph[x] < next.rec.t[avo]), `${label} same filling wave`);
    }
  }
}
for (const grade of GRADES) for (const rate of [0, 110, 130]) checkBoundaries(grade, rate);
console.log('TDI continuity, filling bounds, and AF marker checks passed');

const opts = { height: 128, baseline: 80, pxPerCm: 1, seed: 123, beatStarts: [0, 96] };
for (const mode of ['pw', 'tdi']) {
  const o = { ...opts, mode, pxPerCm: mode === 'tdi' ? 8 : 1 };
  const v = new Float32Array(192).fill(56 / o.pxPerCm), a = renderSpectrum(v, o);
  assert.deepEqual(a, renderSpectrum(v, o));
  assert.notDeepEqual(a, renderSpectrum(v, { ...o, seed: 321 }));
  assert.notDeepEqual(a.slice(24 * 192, 24 * 192 + 96), a.slice(24 * 192 + 96, 25 * 192));
  if (mode === 'tdi') assert.ok(a.slice(48 * 192).every((p) => p < 90), 'No tissue fill toward zero');
}
for (const height of [128, 129]) {
  const one = makeSpeckle(192, { ...opts, height }), two = makeSpeckle(384, { ...opts, dpr: 2, height: 2 * height });
  assert.ok(one.every((p, i) => p === two[2 * (i % 192) + 768 * Math.floor(i / 192)]), 'Grain stays fixed in CSS pixels');
}
const one = makeSpeckle(192, opts);
let across = 0, along = 0;
for (let i = 192; i < one.length; i++) {
  if (!(i % 192)) continue;
  across += Math.abs(one[i] - one[i - 1]);
  along += Math.abs(one[i] - one[i - 192]);
}
assert.ok(across > 1.7 * along, 'Grain varies faster in time than in velocity');

// A constant trace isolates line-to-line feathering from the clinical waveform.
const steady = new Float32Array(192).fill(56), open = renderSpectrum(steady, opts, one);
const edge = measure(open, opts);
assert.ok(Math.max(...edge) - Math.min(...edge) >= 2, 'The PW edge varies between lines');
assert.ok(Math.abs(edge.reduce((s, x) => s + x, 0) / edge.length - 56) < 0.25, 'The mean PW edge stays on the model');
const shut = renderSpectrum(new Float32Array(192), opts, one);
const rowMean = (a, y) => a.subarray(y * 192, (y + 1) * 192).reduce((s, x) => s + x, 0) / 192;
assert.ok(open.subarray(79 * 192, 81 * 192).every((p) => !p), 'The wall filter clears both sides of zero');
assert.ok(rowMean(open, 84) > 2 * rowMean(shut, 84), 'Wall signal increases with filling');
assert.ok(open.subarray(80 * 192).every((p) => p < 90), 'Wall motion cannot look like reverse flow');
assert.deepEqual(open.subarray(92 * 192), shut.subarray(92 * 192), 'The background stays fixed as filling changes');
assert.deepEqual(renderSpectrum(steady, opts, one, shut), open, 'A reused screen matches a fresh render');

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
