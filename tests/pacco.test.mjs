// Cardiac output measurement tests. Run with: node tests/pacco.test.mjs  (no dependencies)
import { TD, FICK, stewartHamilton, area, washout, thermodilution, o2Content, fickCO, fick, pvrOf, compare } from '../site/js/pacco.js';
import { _pac, onBeat } from '../site/js/pacsim.js';

let failed = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'ok  ' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!cond) failed++;
}
const within = (v, lo, hi) => v >= lo && v <= hi;
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const sd = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
const CO = 5.6, quiet = { noise: false };

// 1. Stewart–Hamilton arithmetic. 10 mL × (37 − 2) °C × 1.08 / 4.536 °C·s = 83.33 mL/s = 5.00 L/min
check('Stewart–Hamilton hand calculation', near(stewartHamilton(10, 37, 2, 4.536), 5, 1e-9), stewartHamilton(10, 37, 2, 4.536).toFixed(4));
check('trapezoidal area of a triangle', near(area([0, 1, 2, 1, 0], 0.5), 2));
const base = washout(CO);
check('reported CO is the integral of the drawn curve', near(base.co, stewartHamilton(10, 37, 2, area(base.temp, TD.dt, TD.window)), 1e-12));
check('no error: reported CO within 1% of the true value', Math.abs(base.co / CO - 1) < 0.01, base.co.toFixed(3));
const peakT = base.temp.indexOf(Math.max(...base.temp)) * TD.dt;
check('normal output: temperature peak at 3–5 s', within(peakT, 3, 5), `${peakT.toFixed(1)} s`);

// 2. Error sources
const ratio = (errors, co = CO) => { const t = thermodilution(co, errors, quiet); return t.mean / t.trueCO; };
check('8 mL for a set 10 mL: CO 25% higher', near(washout(CO, { short: true }).co / base.co, 1.25, 1e-9));
check('room temperature: same CO without noise', near(ratio({ warm: true }), ratio({}), 1e-9));
const many = (errors) => thermodilution(CO, errors, { seed: 7, n: 600 });
const iced = many({}), warm = many({ warm: true });
check('room temperature: mean within 2% of iced', Math.abs(warm.mean / iced.mean - 1) < 0.02, `${iced.mean.toFixed(2)} vs ${warm.mean.toFixed(2)}`);
check('room temperature: scatter more than doubled', sd(warm.values) > 2 * sd(iced.values), `SD ${sd(iced.values).toFixed(2)} → ${sd(warm.values).toFixed(2)}`);
const low = washout(CO, { low: true });
check('low output: true CO 1.8 L/min', low.trueCO === 1.8);
check('low output: tail cut off, CO 10–20% high', within(low.co / 1.8, 1.10, 1.20), low.co.toFixed(2));
check('low output: later peak and longer washout than normal', low.temp.indexOf(Math.max(...low.temp)) > 2 * base.temp.indexOf(Math.max(...base.temp))
  && low.temp[TD.window / TD.dt] > 20 * base.temp[TD.window / TD.dt]);
const consistent = thermodilution(CO, {}, quiet), varied = thermodilution(CO, { resp: true }, { noise: false });
check('same point in the breath: three equal values', consistent.range < 1e-9);
check('varying points in the breath: values scatter', varied.range > 0.3, varied.values.map((v) => v.toFixed(2)).join(' '));
check('respiratory swing bounded by ±10%', thermodilution(CO, { resp: true }, { noise: false, n: 600 }).runs.every((r) => within(r.co / CO, 0.85, 1.15)));
check('left-to-right shunt: CO falsely high by 10–20%', within(ratio({ shunt: true }), 1.10, 1.20), ratio({ shunt: true }).toFixed(3));
const trU = ratio({ tr: true, trModel: 'under' }), trS = ratio({ tr: true, trModel: 'same' });
check('TR, Cigarroa 1989: CO about 15% low (4.22/4.99)', within(trU, 0.83, 0.87), trU.toFixed(3));
check('TR, Hoeper 1999 and Melin 2026: CO within 1% of true', Math.abs(trS - 1) < 0.01, trS.toFixed(3));

// numbers quoted in the panel text
check('quoted settings: 10 and 8 mL, 37, 2 and 22 °C, K 1.08, 22 s, 1.8 L/min',
  TD.vSet === 10 && TD.vShort === 8 && TD.tBlood === 37 && TD.tIced === 2 && TD.tRoom === 22 && TD.k === 1.08 && TD.window === 22 && TD.lowCO === 1.8);
check('quoted assumed VO2 is 125 mL/min/m²', FICK.vo2i === 125);

// 3. Fick, worked example: Hb 12, SaO2 0.97, PaO2 90, SvO2 0.70, PvO2 40, VO2 250
const ca = o2Content(12, 0.97, 90), cv = o2Content(12, 0.70, 40);
check('CaO2 = 1.34·12·0.97 + 0.003·90 = 15.8676', near(ca, 15.8676), ca.toFixed(4));
check('CvO2 = 1.34·12·0.70 + 0.003·40 = 11.376', near(cv, 11.376), cv.toFixed(4));
check('Fick CO = 250/((15.8676 − 11.376)·10)', near(fickCO(250, ca, cv), 250 / 44.916), fickCO(250, ca, cv).toFixed(4));

const f = fick(CO);
check('measured VO2 returns the true CO', near(f.measured, CO, 1e-9), f.measured.toFixed(4));
check('assumed VO2 = 125 × BSA', near(f.assumedVO2, 125 * FICK.bsa));
check('CO error is proportional to the VO2 error', near(f.assumed / f.measured, f.assumedVO2 / f.vo2, 1e-12), (f.assumed / f.measured).toFixed(3));
const hemo = { CO, mPAP: 40, LAP: 10 };
const c = compare(hemo, {}, {}, quiet);
check('PVR = (mPAP − PAWP)/CO', near(c.rows[0].pvr, pvrOf(40, 10, CO)) && near(c.rows[0].pvr, 30 / CO));
check('assumed-VO2 error enters PVR as the reciprocal', near(c.rows[3].pvr / c.rows[0].pvr, c.fick.vo2 / c.fick.assumedVO2, 1e-12),
  `${c.rows[0].pvr.toFixed(2)} → ${c.rows[3].pvr.toFixed(2)} WU`);
check('higher assumed VO2 than true lowers PVR', c.fick.assumedVO2 > c.fick.vo2 && c.rows[3].pvr < c.rows[0].pvr);
check('low output: all methods use 1.8 L/min', near(compare(hemo, { low: true }, {}, quiet).rows[2].co, 1.8, 1e-9));

// 4. The panel follows the patient on the page
let calls = 0;
onBeat(() => calls++);
for (const preset of ['normal', 'hfref', 'pahDecomp', 'vasoplegia']) {
  _pac.st.preset = preset; _pac.buildBeat();
  const r = compare(_pac.R.hemo, {}, {}, quiet);
  check(`${preset}: thermodilution and measured Fick within 2% of the model CO`,
    Math.abs(r.td.mean / _pac.R.hemo.CO - 1) < 0.02 && Math.abs(r.fick.measured / _pac.R.hemo.CO - 1) < 1e-9 && r.fick.svo2 > 0,
    `CO ${_pac.R.hemo.CO.toFixed(2)}, TD ${r.td.mean.toFixed(2)}, SvO2 ${(r.fick.svo2 * 100).toFixed(0)}%`);
}
check('pacsim reports each new beat', calls === 4);

console.log(failed ? `\n${failed} test(s) failed` : '\nall tests passed');
process.exit(failed ? 1 : 0);
