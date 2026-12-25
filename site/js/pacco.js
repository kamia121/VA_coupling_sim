// Cardiac output as it is measured through a PA catheter: thermodilution and the Fick method.
//
// Thermodilution (indicator dilution, Stewart–Hamilton):
//   CO = V_inj · (T_blood − T_inj) · K / ∫ΔT dt
// A bolus of cold injectate enters the right atrium and the thermistor in the PA records the fall in
// temperature. The washout curve here is a lagged gamma variate whose time scale is a mixing volume
// divided by the flow, scaled so that its true area satisfies the relation at the model's cardiac
// output. The reported output is obtained by integrating the sampled curve that is drawn, over a
// fixed window, with the volume the computer was set to. Every error source changes the curve:
//   short injectate   less cold, smaller area, higher reported output
//   room temperature  smaller T_blood − T_inj, so the same baseline drift is a larger share of the area
//   low output        a late, prolonged curve whose tail passes the end of the integration window
//   respiration       the flow at the moment of injection varies with the phase of the breath
//   left-to-right shunt (simplified)  integration stops when recirculation arrives
//   tricuspid regurgitation  the curve is prolonged; published findings differ on its area:
//     Cigarroa 1989 (PMID 2648822): 4.22 by thermodilution against 4.99 L/min by Fick or dye in 17 with TR
//     Hoeper 1999 (PMID 10430725) and Melin 2026 (PMID 41711698): TR did not affect agreement
// The mixing volume, temperatures, K, noise, window, respiratory swing and shunt fraction are
// values of this model and are not calibrated to patients.
//
// Fick:  CO = VO2 / ((CaO2 − CvO2) · 10),  CO2 content = 1.34 · Hb · SO2 + 0.003 · PO2
// VO2 and the mixed venous saturation at the true output come from oxygen.js. An assumed VO2 scales
// the calculated output by assumed/true, and PVR = (mPAP − PAWP)/CO by the reciprocal.
//
// Pure functions first (no DOM); initPacCo at the end builds the panel on pac.html.
import { tok } from './theme.js';
import { oxygen, O2 } from './oxygen.js';

export const TD = Object.freeze({
  vSet: 10,             // mL, the injectate volume entered in the computer
  vShort: 8,            // mL, delivered when the syringe is underfilled
  tBlood: 37,           // °C
  tIced: 2,             // °C
  tRoom: 22,            // °C
  k: 1.08,              // density × specific heat of injectate over that of blood
  mixVol: 126,          // mL, sets the time scale of washout (peak near 3.7 s at 5.6 L/min)
  delay: 1,             // s, appearance time at the thermistor
  window: 22,           // s, end of integration
  show: 30,             // s, length of curve drawn
  dt: 0.1,              // s
  drift: 0.006,         // °C, SD of the baseline error of one injection
  ripple: 0.006,        // °C, amplitude of the breath-related fluctuation of blood temperature
  respSwing: 0.10,      // fractional swing of flow over the breath
  lowCO: 1.8,           // L/min, the low output state
  shuntArrive: 5,       // recirculation arrives this many time constants after appearance
  shuntFrac: 0.35,      // share of the indicator that recirculates
  trStretch: 1.6,       // prolongation of washout with TR
  trRatio: 4.22 / 4.99, // thermodilution / reference output in TR (Cigarroa 1989)
});

export const NO_ERRORS = Object.freeze({ short: false, warm: false, low: false, resp: false, shunt: false, tr: false, trModel: 'under' });

// ---------- Stewart–Hamilton ----------
// vol mL, temperatures °C, area °C·s → L/min
export const stewartHamilton = (vol, tBlood, tInj, area, k = TD.k) => (vol * (tBlood - tInj) * k / area) * 60 / 1000;

// Trapezoidal area of samples spaced dt apart, from time 0 to tEnd.
export function area(samples, dt, tEnd = Infinity) {
  const n = Math.min(samples.length - 1, Math.round(tEnd / dt));
  let a = 0;
  for (let i = 0; i < n; i++) a += 0.5 * (samples[i] + samples[i + 1]) * dt;
  return a;
}

// Small seeded generator, so a set of injections can be redrawn and tested.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const gamma = (t, beta) => (t <= 0 ? 0 : (t * t * Math.exp(-t / beta)) / (2 * beta ** 3));   // unit area

// One injection. co: true cardiac output, L/min. phase: point in the breath (0–1, 0 = end-expiration).
// drift: baseline error in °C. ripple: amplitude of the baseline fluctuation in °C.
export function washout(co, errors = {}, { phase = 0, drift = 0, ripple = 0 } = {}) {
  const e = { ...NO_ERRORS, ...errors };
  const flowCO = (e.low ? TD.lowCO : co) * (1 + (e.resp ? TD.respSwing * Math.sin(2 * Math.PI * phase) : 0));
  const q = flowCO * 1000 / 60;                                    // mL/s
  const vol = e.short ? TD.vShort : TD.vSet, tInj = e.warm ? TD.tRoom : TD.tIced;
  let trueArea = vol * (TD.tBlood - tInj) * TD.k / q, beta = TD.mixVol / q;
  if (e.tr) { beta *= TD.trStretch; if (e.trModel === 'under') trueArea /= TD.trRatio; }
  const tRec = e.shunt ? TD.delay + TD.shuntArrive * beta : Infinity;
  const n = Math.round(TD.show / TD.dt) + 1, temp = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = i * TD.dt;
    let d = trueArea * gamma(t - TD.delay, beta);
    if (t > tRec) d += TD.shuntFrac * trueArea * gamma(t - tRec, beta);
    temp[i] = d + (t > 0 ? drift + ripple * Math.sin(2 * Math.PI * (t / 4 + phase)) : 0);
  }
  const tEnd = Math.min(TD.window, tRec), a = area(temp, TD.dt, tEnd);
  // the computer uses the set volume and the measured injectate temperature
  return { temp, tEnd, area: a, co: stewartHamilton(TD.vSet, TD.tBlood, tInj, a), trueCO: e.low ? TD.lowCO : co };
}

// Three injections and their mean. noise false removes baseline drift and fluctuation.
export function thermodilution(co, errors = {}, { seed = 1, noise = true, n = 3 } = {}) {
  const r = rng(seed);
  const runs = Array.from({ length: n }, () => {
    const u = r(), drift = gauss(r) * TD.drift;
    const phase = errors.resp ? u : 0;
    return washout(co, errors, { phase, drift: noise ? drift : 0, ripple: noise ? TD.ripple : 0 });
  });
  const values = runs.map((x) => x.co), mean = values.reduce((s, v) => s + v, 0) / n;
  return { runs, values, mean, range: Math.max(...values) - Math.min(...values), trueCO: runs[0].trueCO };
}

// ---------- Fick ----------
export const o2Content = (hb, so2, po2) => 1.34 * hb * so2 + 0.003 * po2;        // mL/dL; so2 as a fraction
export const fickCO = (vo2, cao2, cvo2) => vo2 / ((cao2 - cvo2) * 10);             // mL/min, mL/dL → L/min

export const FICK = Object.freeze({
  hb: O2.hb, sao2: O2.sao2, pao2: O2.pao2,
  pvo2: 40,                       // mmHg
  demand: O2.vo2kg * O2.weight,   // mL/min, resting O2 demand of the oxygen module
  bsa: 1.9,                       // m²
  vo2i: 125,                      // mL/min/m², the assumed consumption
});

// Blood gas values and consumption of a patient whose true cardiac output is co.
export function bloodGases(co, inputs = {}) {
  const k = { ...FICK, ...inputs };
  const ox = oxygen(co, { hb: k.hb, sao2: k.sao2, pao2: k.pao2, vo2kg: k.demand / O2.weight });
  const cao2 = o2Content(k.hb, k.sao2, k.pao2);
  // oxygen.js neglects dissolved O2 in mixed venous blood; the saturation is set so that both contents
  // include it and the content difference carries exactly the consumption
  const svo2 = (cao2 - ox.vo2 / (co * 10) - 0.003 * k.pvo2) / (1.34 * k.hb);
  return { hb: k.hb, sao2: k.sao2, pao2: k.pao2, pvo2: k.pvo2, vo2: ox.vo2, svo2, cao2, cvo2: o2Content(k.hb, svo2, k.pvo2) };
}

export function fick(co, inputs = {}) {
  const k = { ...FICK, ...inputs }, g = bloodGases(co, k);
  const assumedVO2 = k.vo2i * k.bsa;
  return { ...g, assumedVO2, measured: fickCO(g.vo2, g.cao2, g.cvo2), assumed: fickCO(assumedVO2, g.cao2, g.cvo2) };
}

export const pvrOf = (mpap, pawp, co) => (mpap - pawp) / co;

// Thermodilution, both Fick calculations and the model's true output, with the PVR each one yields.
export function compare(hemo, errors = {}, inputs = {}, opts = {}) {
  const td = thermodilution(hemo.CO, errors, opts), co = td.trueCO, f = fick(co, inputs);
  const rows = [['True value in the model', co], ['Thermodilution, mean of three', td.mean],
    ['Fick, measured VO₂', f.measured], ['Fick, assumed VO₂', f.assumed]]
    .map(([name, v]) => ({ name, co: v, diff: v - co, pvr: pvrOf(hemo.mPAP, hemo.LAP, v) }));
  return { td, fick: f, rows };
}

// ---------- panel on pac.html ----------
const TOGGLES = [
  ['short', 'Injectate 8 mL instead of 10 mL'], ['warm', 'Room-temperature injectate'], ['low', 'Low output, 1.8 L/min'],
  ['resp', 'Injections at varying points in the breath'], ['shunt', 'Left-to-right shunt (simplified)'], ['tr', 'Tricuspid regurgitation'],
];
const EFFECT = {
  short: `Each injection delivers ${TD.vShort} mL while the computer assumes ${TD.vSet} mL. The area under the curve falls by one fifth, and the reported cardiac output is 25% higher than it would be with a full syringe.`,
  warm: `The injectate is at ${TD.tRoom} °C instead of ${TD.tIced} °C, which reduces the blood–injectate temperature difference from ${TD.tBlood - TD.tIced} to ${TD.tBlood - TD.tRoom} °C. The expected output is unchanged, but the smaller signal widens the scatter between injections.`,
  low: `True cardiac output is ${TD.lowCO} L/min at the selected patient’s pressures. The curve peaks late, and the indicator washes out slowly. Integration stops at ${TD.window} s, so the recorded area is too small and the reported cardiac output exceeds the true value.`,
  resp: 'Blood flow varies during the respiratory cycle. Injecting at different phases of the cycle increases the scatter among the three measurements. Injections should be made at a consistent point in the respiratory cycle.',
  shunt: 'Two errors act together. Flow past the thermistor is pulmonary blood flow, which exceeds systemic flow by the shunt flow, and indicator that has crossed the shunt returns to the pulmonary artery before washout is complete. Integration stops when recirculation arrives, so the measured area is too small. Only the second of these errors is represented in the number shown, which exceeds systemic cardiac output.',
  tr: { under: 'The curve is prolonged and its area enlarged by the ratio of the two cardiac outputs that Cigarroa and colleagues measured, so the reported output is about 15% lower than the true value.',
    same: 'The curve is prolonged, and the model assumes that its area is preserved, in keeping with the series in which TR did not affect agreement with the Fick method.' },
};
const COLORS = ['--sig-pa', '--sig-pa-2', '--sig-pa-3'];

function drawCurves(cv, td) {
  const cs = getComputedStyle(cv.parentElement);
  const w = Math.max(240, Math.floor(cv.parentElement.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)));
  const h = Math.round(Math.max(200, Math.min(w * 0.55, 300))), dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px';
  const g = cv.getContext('2d'); g.setTransform(cv.width / w, 0, 0, cv.height / h, 0, 0);
  g.fillStyle = tok('--mon-bg'); g.fillRect(0, 0, w, h);
  const x0 = 36, top = 18, pw = w - x0 - 10, ph = h - top - 30;
  const step = [0.1, 0.2, 0.5, 1].find((s) => Math.max(...td.runs.flatMap((r) => r.temp)) * 1.1 <= 4 * s) || 2;
  const ymax = 4 * step, ymin = -0.1 * step;
  const X = (t) => x0 + (t / TD.show) * pw, Y = (v) => top + ph - ((Math.max(ymin, v) - ymin) / (ymax - ymin)) * ph;
  g.strokeStyle = tok('--mon-grid'); g.lineWidth = 1; g.fillStyle = tok('--mon-axis'); g.font = '11px system-ui'; g.textAlign = 'right';
  for (let i = 0; i <= 4; i++) { const v = i * step; g.beginPath(); g.moveTo(x0, Y(v)); g.lineTo(x0 + pw, Y(v)); g.stroke(); g.fillText(v.toFixed(1), x0 - 6, Y(v) + 4); }
  g.textAlign = 'center';
  for (let t = 0; t <= TD.show; t += 5) g.fillText(t, X(t), top + ph + 14);
  g.fillText('seconds after injection', x0 + pw / 2, h - 3);
  g.textAlign = 'left'; g.fillText('fall in PA temperature, °C', x0 + 4, 12);
  // area of the first injection, as integrated
  const first = td.runs[0], nEnd = Math.round(first.tEnd / TD.dt);
  g.fillStyle = tok('--sig-pa-fill'); g.beginPath(); g.moveTo(X(0), Y(0));
  for (let i = 0; i <= Math.min(nEnd, first.temp.length - 1); i++) g.lineTo(X(i * TD.dt), Y(first.temp[i]));
  g.lineTo(X(Math.min(first.tEnd, TD.show)), Y(0)); g.closePath(); g.fill();
  for (let k = td.runs.length - 1; k >= 0; k--) {
    g.strokeStyle = tok(COLORS[k]); g.lineWidth = k ? 1.2 : 2; g.beginPath();
    td.runs[k].temp.forEach((v, i) => (i ? g.lineTo(X(i * TD.dt), Y(v)) : g.moveTo(X(0), Y(v))));
    g.stroke();
  }
  g.save(); g.setLineDash([4, 4]); g.strokeStyle = tok('--mon-flag'); g.beginPath(); g.moveTo(X(first.tEnd), top); g.lineTo(X(first.tEnd), top + ph); g.stroke(); g.restore();
  g.fillStyle = tok('--mon-flag'); g.textAlign = 'right'; g.fillText(`end of integration ${first.tEnd.toFixed(0)} s`, X(first.tEnd) - 4, top + 10);
  g.textAlign = 'left';
}

const signed = (v) => `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${Math.abs(v).toFixed(1)}`;

// source() returns { preset, R } for the patient on the page; subscribe(fn) calls fn when the beat changes.
export function initPacCo(source, subscribe) {
  const $ = (id) => document.getElementById(id);
  if (!$('co-scr')) return;
  const errors = { ...NO_ERRORS };
  const inputs = { ...FICK };
  let seed = 1, vo2Mode = 'measured';
  const press = (box, on) => box.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(on(b.dataset.v))));
  const buttons = (id, opts) => { $(id).innerHTML = opts.map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join(''); };
  buttons('co-err', TOGGLES);
  buttons('co-tr', [['under', 'Area enlarged (Cigarroa 1989)'], ['same', 'Area unchanged (Hoeper 1999, Melin 2026)']]);
  buttons('co-vo2', [['measured', 'Measured VO₂'], ['assumed', 'Assumed VO₂']]);

  function render() {
    const { R, preset } = source();
    const c = compare(R.hemo, errors, inputs, { seed });
    const { td, fick: f } = c;
    press($('co-err'), (v) => errors[v]);
    press($('co-tr'), (v) => errors.trModel === v);
    press($('co-vo2'), (v) => vo2Mode === v);
    $('co-tr-wrap').hidden = !errors.tr;
    drawCurves($('co-scr'), td);
    $('co-td').innerHTML = td.values.map((v, i) => `<div class="tile"><div class="tile-v">${v.toFixed(2)}</div><div class="tile-k">Injection ${i + 1}, L/min</div></div>`).join('')
      + `<div class="tile"><div class="tile-v">${td.mean.toFixed(2)}</div><div class="tile-k">Mean, L/min (true ${td.trueCO.toFixed(2)})</div></div>`;
    const on = TOGGLES.filter(([k]) => errors[k]);
    $('co-why').innerHTML = on.length
      ? on.map(([k, name]) => `<p><b>${name}.</b> ${k === 'tr' ? EFFECT.tr[errors.trModel] : EFFECT[k]}</p>`).join('')
      : `<p>With ${TD.vSet} mL of iced injectate and no added error, the three values differ only through fluctuation of the baseline blood temperature.</p>`;
    const assumed = vo2Mode === 'assumed', co = assumed ? f.assumed : f.measured, used = assumed ? f.assumedVO2 : f.vo2;
    const pvrTrue = c.rows[0].pvr, pvr = assumed ? c.rows[3].pvr : c.rows[2].pvr;
    $('co-fick').innerHTML = `<table class="data metrics"><tbody>
      <tr><td>VO₂ entered (mL/min)</td><td class="num cur">${used.toFixed(0)}</td></tr>
      <tr><td>Arterial O₂ content, CaO₂ (mL/dL)</td><td class="num">${f.cao2.toFixed(1)}</td></tr>
      <tr><td>Mixed venous saturation, SvO₂ (%)</td><td class="num">${(f.svo2 * 100).toFixed(0)}</td></tr>
      <tr><td>Mixed venous O₂ content, CvO₂ (mL/dL)</td><td class="num">${f.cvo2.toFixed(1)}</td></tr>
      <tr><td>Fick cardiac output (L/min)</td><td class="num cur">${co.toFixed(2)}</td></tr>
      <tr><td>PVR from this output (WU)</td><td class="num cur">${pvr.toFixed(1)}</td></tr></tbody></table>
      <p>${assumed ? `The assumed VO₂ is ${f.assumedVO2.toFixed(0)} mL/min and the true VO₂ is ${f.vo2.toFixed(0)} mL/min, a ratio of ${(f.assumedVO2 / f.vo2).toFixed(2)}. Cardiac output is multiplied by that ratio, and PVR is ${pvr.toFixed(1)} WU against a true value of ${pvrTrue.toFixed(1)} WU.`
        : 'With the true VO₂ and exact blood samples, the Fick calculation returns the true cardiac output of the model. Measurement error in VO₂ and in the saturations is not simulated.'}</p>`;
    $('co-compare').innerHTML = `<p class="status">Patient selected for the catheter tracing: ${preset}${errors.low ? `, with cardiac output set to ${TD.lowCO} L/min` : ''}. PVR uses the same model mPAP and PAWP in every row.</p>
      <div class="table-wrap"><table class="data metrics"><thead><tr><th>Method</th><th class="num">CO (L/min)</th><th class="num">Difference</th><th class="num">PVR (WU)</th></tr></thead><tbody>
      ${c.rows.map((r, i) => `<tr><td>${r.name}</td><td class="num cur">${r.co.toFixed(2)}</td><td class="num">${i ? signed(r.diff) : ''}</td><td class="num">${r.pvr.toFixed(1)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  $('co-err').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; errors[b.dataset.v] = !errors[b.dataset.v]; render(); });
  $('co-tr').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; errors.trModel = b.dataset.v; render(); });
  $('co-vo2').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; vo2Mode = b.dataset.v; render(); });
  $('co-again').addEventListener('click', () => { seed++; render(); });
  // inputs: [element id, key in inputs, factor from the displayed unit]
  for (const [id, key, unit] of [['co-hb', 'hb', 1], ['co-sao2', 'sao2', 0.01], ['co-pao2', 'pao2', 1], ['co-pvo2', 'pvo2', 1], ['co-demand', 'demand', 1], ['co-bsa', 'bsa', 1], ['co-vo2i', 'vo2i', 1]]) {
    const el = $(id);
    el.value = +(FICK[key] / unit).toFixed(2);
    el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      if (!(v >= +el.min && v <= +el.max)) return;       // keep the last valid value while a number is being typed
      inputs[key] = v * unit; render();
    });
  }
  subscribe(render);
  document.addEventListener('themechange', render);
  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 150); });
  render();
}
