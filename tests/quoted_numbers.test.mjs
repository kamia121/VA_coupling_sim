import { readFileSync } from 'node:fs';
// Every number the prose quotes from the model, recomputed. If the model changes, this test names the
// sentence that has to change with it. Run with: node tests/quoted_numbers.test.mjs
import { simulate, NORMAL, cardiacPhases } from '../site/js/engine.js';
import { PRESETS, INTERVENTIONS, DOSES, presetById, pvrFactor, applyDoses, doseSummary } from '../site/js/presets.js';
import { createPatient, advance, setDrug, give } from '../site/js/shockcore.js';
import { oxygen } from '../site/js/oxygen.js';
import { guyton } from '../site/js/interfaces.js';

let failed = 0;
function q(where, value, target, tol) {
  const ok = Math.abs(value - target) <= tol;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${where}: ${value.toFixed(3)} (quoted ${target})`);
  if (!ok) failed++;
}
const P = (id) => presetById(id).params;
const iv = (id, base) => ({ ...base, ...INTERVENTIONS.find((x) => x.id === id).apply({ ...NORMAL, ...base }) });
const S = {};
const sim = (key, p) => (S[key] ??= simulate(p));
const pct = (a, b) => (b / a - 1) * 100;

const n = sim('n', {}), hfpef = sim('hfpef', P('hfpef')), hfref = sim('hfref', P('hfref'));

// Concepts: calibration panel
q('Concepts: normal EF %', n.lv.EF * 100, 57, 0.8);
q('Concepts: normal SBP', n.hemo.SBP, 121, 1); q('Concepts: normal DBP', n.hemo.DBP, 77, 1);
q('Concepts: normal CO', n.hemo.CO, 5.5, 0.06); q('Concepts: normal LAP', n.hemo.LAP, 7, 0.5);
q('Concepts: normal LV Ea/Ees', n.lv.EaEes, 0.62, 0.006); q('Concepts: normal mPAP', n.hemo.mPAP, 13, 0.5);
q('Concepts: normal PVR', n.hemo.PVR_WU, 1.2, 0.05); q('Concepts: normal RV Ees/Ea', n.rv.EesEa, 2.06, 0.005);
q('Concepts: normal τ ms', n.lv.tau * 1000, 37, 0.6); q('Concepts: atrial filling %', n.hemo.atrialFill * 100, 16, 0.6);
q('Concepts: AF lowers SV, normal %', -pct(n.lv.SV, sim('nAF', { aKick: 0 }).lv.SV), 10, 0.6);
q('Concepts: AF lowers SV, HFpEF %', -pct(hfpef.lv.SV, sim('hfAF', { ...P('hfpef'), aKick: 0 }).lv.SV), 15, 0.6);
q('Concepts: model Pes / SBP', n.lv.Pes / n.hemo.SBP, 0.89, 0.005);
// Concepts: the arterial values of the normal model and the shape of its aortic pressure and flow
{ const { rec, dt } = n, Pa = rec.Pao, Qa = rec.Qao, N = Pa.length;
  const mean = Pa.reduce((a, b) => a + b, 0) / N, hi = Math.max(...Pa), lo = Math.min(...Pa);
  const open = Qa.findIndex((x) => x > 1), shut = N - 1 - [...Qa].reverse().findIndex((x) => x > 1);
  q('Concepts: systemic arterial compliance, mL/mmHg', NORMAL.cSys, 2.1, 1e-9); q('Concepts: Laskey 1990, 1.59 × 10⁻³ cm⁵/dyn in mL/mmHg', 1.59e-3 * 1333.22, 2.12, 0.005);
  q('Concepts: heart rate of the normal model, /min', n.eff.hr, 70, 0.5); q('Concepts: Razminia formula at 70/min, % of the pulse pressure', 100 * (0.33 + 70 * 0.0012), 41, 0.5); q('Concepts: Hébert 1995, notch minus mean, mmHg', 109.0 - 99.6, 9, 0.5);
  q('Concepts: aortic characteristic impedance, mmHg·s/mL', NORMAL.zcAo, 0.06, 1e-9);
  q('Concepts: aortic characteristic impedance, dyn·s·cm⁻⁵', NORMAL.zcAo * 1333.22, 80, 0.5);
  q('Concepts: MAP above diastolic pressure, % of the pulse pressure', 100 * (mean - lo) / (hi - lo), 44, 0.5);
  q('Concepts: dicrotic notch above MAP, mmHg', Pa[Math.min(shut + 1, N - 1)] - mean, 6, 0.5);
  q('Concepts: aortic flow peaks after the aortic valve opens, ms', (Qa.indexOf(Math.max(...Qa)) - open) * dt * 1000, 60, 0.5);
}
// Concepts: the ejected share of EDV − V0 is Ees/(Ees + Ea); a 50% rise in Ea at the normal Ees and at an Ees of 0.8 mmHg/mL
{ const share = (ees, ea) => ees / (ees + ea), fall = (ees, ea) => (1 - share(ees, 1.5 * ea) / share(ees, ea)) * 100;
  q('Concepts: normal Ees parameter', NORMAL.lvEes, 2.2, 0);
  q('Concepts: a 50% rise in Ea lowers the ejected share at the normal Ees, %', fall(NORMAL.lvEes, n.lv.Ea), 16, 0.5);
  q('Concepts: a 50% rise in Ea lowers the ejected share at an Ees of 0.8, %', fall(0.8, n.lv.Ea), 24, 0.5); }
// Concepts: afterload, HFpEF, RV
q('Concepts/HFrEF: vasodilator SV gain HFrEF %', pct(hfref.lv.SV, sim('hfrefD', iv('dilate', P('hfref'))).lv.SV), 16, 0.6);
q('Concepts/HFrEF: vasodilator SV gain normal %', pct(n.lv.SV, sim('nD', iv('dilate', {})).lv.SV), 9, 0.6);
q('Concepts: HFpEF Ea/Ees', hfpef.lv.EaEes, 0.51, 0.006); q('Concepts: HFpEF LAP', hfpef.hemo.LAP, 16, 0.5); q('Concepts: HFpEF MAP', hfpef.hemo.MAP, 137, 0.6);
q('Concepts/HFpEF: fluid raises LAP, HFpEF', sim('hfF', iv('fluid', P('hfpef'))).hemo.LAP - hfpef.hemo.LAP, 2.4, 0.06);
q('Concepts/HFpEF: fluid raises LAP, normal', sim('nF', iv('fluid', {})).hemo.LAP - n.hemo.LAP, 1.9, 0.06);
q('HFpEF: fluid removal lowers LAP', hfpef.hemo.LAP - sim('hfR', iv('diurese', P('hfpef'))).hemo.LAP, 2.5, 0.06);
const dropHF = hfpef.hemo.MAP - sim('hfD', iv('dilate', P('hfpef'))).hemo.MAP, dropN = n.hemo.MAP - S.nD.hemo.MAP;
q('Concepts/HFpEF: vasodilator MAP drop HFpEF', dropHF, 9, 0.6); q('Concepts: vasodilator MAP drop normal', dropN, 8, 0.6);
q('HFpEF: vasodilator MAP drop HFrEF', hfref.hemo.MAP - S.hfrefD.hemo.MAP, 6, 0.6);
q('Concepts: HFpEF / HFrEF MAP drop ratio', dropHF / (hfref.hemo.MAP - S.hfrefD.hemo.MAP), 1.6, 0.1);
q('Concepts/HFpEF: vasodilator MAP drop, reflex off, HFpEF', sim('hf0', { ...P('hfpef'), baro: 0 }).hemo.MAP - sim('hfD0', { ...iv('dilate', P('hfpef')), baro: 0 }).hemo.MAP, 28, 0.6);
q('Concepts/Advanced: vasodilator MAP drop, reflex off, normal', sim('n0', { baro: 0 }).hemo.MAP - sim('nD0', { ...iv('dilate', {}), baro: 0 }).hemo.MAP, 20, 0.6);
q('HFpEF: vasodilator SV gain %', pct(hfpef.lv.SV, S.hfD.lv.SV), 8, 0.6);
const pahC = sim('pahC', P('pahComp')), pe = sim('pe', P('acutePE'));
q('Concepts/PAH: PVR', pahC.hemo.PVR_WU, 7.3, 0.06); q('Concepts/PAH: RV Ees/Ea', pahC.rv.EesEa, 1.2, 0.03); q('Concepts/PAH: CO', pahC.hemo.CO, 5.1, 0.06);
q('PAH: RV Ees', pahC.rv.Ees, 1.08, 0.006);
q('Concepts/PE: PVR', pe.hemo.PVR_WU, 7.7, 0.06); q('Concepts/PE: RV Ees/Ea', pe.rv.EesEa, 0.54, 0.006); q('Concepts/PE: CO', pe.hemo.CO, 4.3, 0.06);
q('Concepts/PE: septal shift mL', -pe.hemo.VsptED, 12, 0.6);
{ let st, best = [0, 0];
  for (let svr = 0.15; svr <= 5; svr *= 1.12) { const r = simulate({ svr, baro: 0, coronary: 0 }, st ? { state: st } : {}); st = r.state; if (r.lv.SW > best[1]) best = [r.lv.EaEes, r.lv.SW]; }
  q('Concepts: stroke work peaks near Ea/Ees', best[0], 1.1, 0.06); }

// Scenario texts
q('HFpEF: τ ms', hfpef.lv.tau * 1000, 60, 0.6);
{ const h = sim('hfN', P('hfpefNormo'));
  q('HFpEF normotensive: SBP', h.hemo.SBP, 121, 0.6); q('HFpEF normotensive: DBP', h.hemo.DBP, 75, 0.6);
  q('HFpEF normotensive: EF %', h.lv.EF * 100, 62, 0.6); q('HFpEF normotensive: LAP', h.hemo.LAP, 16.3, 0.06);
  q('HFpEF normotensive: LVEDP', h.lv.EDP, 25, 0.6); q('HFpEF normotensive: τ ms', h.lv.tau * 1000, 61, 0.6);
  q('HFpEF normotensive: Ea/Ees', h.lv.EaEes, 0.49, 0.006); q('HFpEF normotensive: EDV', h.lv.EDV, 118, 0.6);
  q('HFpEF normotensive: normal EDV', n.lv.EDV, 137, 0.6); q('HFpEF normotensive: Ees', h.lv.Ees, 2.9, 0.06);
  q('HFpEF normotensive: MAP', h.hemo.MAP, 95, 0.6); q('HFpEF normotensive: mPAP', h.hemo.mPAP, 22, 0.6);
  q('HFpEF normotensive: fluid raises LAP', sim('hfNF', iv('fluid', P('hfpefNormo'))).hemo.LAP - h.hemo.LAP, 2.4, 0.06);
  q('HFpEF normotensive: AF lowers SV %', -pct(h.lv.SV, sim('hfNAF', { ...P('hfpefNormo'), aKick: 0 }).lv.SV), 15, 0.6);
  const d = sim('hfND', iv('dilate', P('hfpefNormo')));
  const ok = d.hemo.MAP < h.hemo.MAP && d.lv.SV > h.lv.SV && d.hemo.LAP >= h.hemo.LAP;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  HFpEF normotensive: vasodilator lowers MAP, raises SV, does not lower LAP`);
  if (!ok) failed++; }
q('HFrEF: inotrope CO', sim('hfrefI', iv('dobut', P('hfref'))).hemo.CO, 5.6, 0.06);
q('HFrEF: CO', hfref.hemo.CO, 4.4, 0.06); q('HFrEF: Ea/Ees', hfref.lv.EaEes, 2.74, 0.006); q('HFrEF: inotrope Ea/Ees', S.hfrefI.lv.EaEes, 1.80, 0.006);
q('HFrEF: diuresis LAP', sim('hfrefR', iv('diurese', P('hfref'))).hemo.LAP, 10.9, 0.06); q('HFrEF: LAP', hfref.hemo.LAP, 13.4, 0.06);
q('HFrEF: diuresis SV loss %', -pct(hfref.lv.SV, S.hfrefR.lv.SV), 6, 0.6);
const vas = sim('vas', P('vasoplegia')), vasN = sim('vasN', iv('norepi', P('vasoplegia')));
q('Vasoplegia: MAP', vas.hemo.MAP, 64, 0.6); q('Concepts: vasoplegia Ea/Ees', vas.lv.EaEes, 0.26, 0.006); q('Vasoplegia: CO', vas.hemo.CO, 9.4, 0.06); q('Vasoplegia: HR', vas.eff.hr, 112, 0.6);
q('Vasoplegia: MAP with reflex off', sim('vas0', { ...P('vasoplegia'), baro: 0 }).hemo.MAP, 44, 0.6);
q('Vasoplegia: norepi Ea before', vas.lv.Ea, 0.77, 0.006); q('Vasoplegia: norepi Ea after', vasN.lv.Ea, 0.92, 0.006);
q('Vasoplegia: norepi MAP', vasN.hemo.MAP, 74, 0.6); q('Vasoplegia: norepi SV before', vas.lv.SV, 85, 0.6); q('Vasoplegia: norepi SV after', vasN.lv.SV, 82, 0.6);
q('Vasoplegia: norepi HR', vasN.eff.hr, 107, 0.6); q('Advanced: vasoplegia reflex fraction of range', vas.eff.reflex, 0.81, 0.006);
q('Advanced: vasoplegia vasodilator MAP drop', vas.hemo.MAP - sim('vasD', iv('dilate', P('vasoplegia'))).hemo.MAP, 10, 0.6);
const sep = sim('sep', P('septicCM')), sepN = sim('sepN', iv('norepi', P('septicCM'))), sepI = sim('sepI', iv('dobut', P('septicCM')));
q('Septic CM: MAP', sep.hemo.MAP, 69, 0.6); q('Septic CM: CO', sep.hemo.CO, 6.6, 0.06); q('Septic CM: Ea/Ees', sep.lv.EaEes, 1.46, 0.005);
q('Septic CM: norepi MAP', sepN.hemo.MAP, 78, 0.6); q('Septic CM: norepi CO', sepN.hemo.CO, 5.9, 0.05);
q('Septic CM: inotrope CO', sepI.hemo.CO, 8.0, 0.05); q('Septic CM: inotrope Ea/Ees', sepI.lv.EaEes, 0.98, 0.005);
const ha = sim('ha', P('highAfterload'));
q('Afterload: SV fall normal %', -pct(n.lv.SV, ha.lv.SV), 14, 0.6);
{ const p = P('hfref'), r = simulate({ ...p, svr: p.svr * 1.7 / NORMAL.svr, cSys: 0.8 * (p.cSys ?? NORMAL.cSys) / NORMAL.cSys });
  q('Afterload: SV fall HFrEF %', -pct(hfref.lv.SV, r.lv.SV), 26, 0.6); }
q('Afterload: HR', ha.eff.hr, 60, 0.6); q('Afterload: MAP', ha.hemo.MAP, 109, 0.6);
const haD = sim('haD', iv('dilate', P('highAfterload')));
q('Afterload: vasodilator SV before', ha.lv.SV, 68, 0.6); q('Afterload: vasodilator SV after', haD.lv.SV, 75, 0.6); q('Afterload: vasodilator MAP', haD.hemo.MAP, 101, 0.6);
const pahD = sim('pahD', P('pahDecomp'));
q('PAH decomp: PVR', pahD.hemo.PVR_WU, 11, 0.2); q('PAH decomp: RV Ees', pahD.rv.Ees, 0.60, 0.006); q('PAH decomp: Ees/Ea', pahD.rv.EesEa, 0.42, 0.006);
q('PAH decomp: SV/ESV', pahD.rv.svEsv, 0.31, 0.006); q('PAH decomp: RAP', pahD.hemo.RAP, 11.9, 0.06); q('PAH decomp: septal shift', -pahD.hemo.VsptED, 15, 0.6);
q('PAH decomp: fluid RAP', sim('pahDF', iv('fluid', P('pahDecomp'))).hemo.RAP, 14.3, 0.06);
const pahDI = sim('pahDI', iv('dobut', P('pahDecomp')));
q('PAH decomp: CO', pahD.hemo.CO, 4.2, 0.06); q('PAH decomp: inotrope CO', pahDI.hemo.CO, 5.3, 0.06);
q('PAH decomp: mPAP', pahD.hemo.mPAP, 52, 0.6); q('PAH decomp: inotrope mPAP', pahDI.hemo.mPAP, 63, 0.6);
q('PAH decomp: pulmonary vasodilator CO', sim('pahDP', iv('pvd', P('pahDecomp'))).hemo.CO, 4.6, 0.06);
q('PAH decomp: arterial vasodilator CO', sim('pahDD', iv('dilate', P('pahDecomp'))).hemo.CO, 2.5, 0.06);
q('PE: mPAP', pe.hemo.mPAP, 37, 0.6); q('PE: HR', pe.eff.hr, 80, 0.6); q('PE: MAP', pe.hemo.MAP, 84, 0.6);
q('PE: MAP with reflex off', sim('pe0', { ...P('acutePE'), baro: 0 }).hemo.MAP, 68, 0.6);
q('PE: norepi MAP', sim('peN', iv('norepi', P('acutePE'))).hemo.MAP, 93, 0.6);
q('PE: inotrope CO', sim('peI2', iv('dobut', P('acutePE'))).hemo.CO, 5.3, 0.06);
q('PE/Advanced: arterial vasodilator MAP', sim('peD', iv('dilate', P('acutePE'))).hemo.MAP, 49, 0.6);
q('Advanced: PE RV supply / demand', pe.hemo.supplyR, 1.5, 0.05);
const cpc = sim('cpc', P('cpcph'));
q('CpcPH: LAP', cpc.hemo.LAP, 17, 0.5); q('CpcPH: RV Ees/Ea', cpc.rv.EesEa, 0.69, 0.006); q('CpcPH: PVR', cpc.hemo.PVR_WU, 3.5, 0.06);

// Advanced scenarios and mechanisms
const tp = sim('tp', P('tamponade'));
q('Tamponade: Ppcd', tp.hemo.Ppcd, 9, 0.5); q('Tamponade: RAP', tp.hemo.RAP, 11, 0.5); q('Tamponade: LAP', tp.hemo.LAP, 12, 0.5);
q('Tamponade: RVEDP', tp.rv.EDP, 12, 0.5); q('Tamponade: LVEDP', tp.lv.EDP, 12, 0.5); q('Tamponade: SV', tp.lv.SV, 36, 0.6);
q('Tamponade: CO', tp.hemo.CO, 3.1, 0.06); q('Tamponade: HR', tp.eff.hr, 88, 0.6); q('Tamponade: MAP', tp.hemo.MAP, 70, 0.6);
const tp100 = sim('tp100', { pcdFluid: 100 });
q('Tamponade: 100 mL Ppcd', tp100.hemo.Ppcd, 3, 0.15); q('Tamponade: 100 mL CO', tp100.hemo.CO, 4.9, 0.06);
const tpF = sim('tpF', iv('fluid', P('tamponade')));
q('Tamponade: fluid RAP', tpF.hemo.RAP, 13, 0.5); q('Tamponade: fluid CO gain %', pct(tp.hemo.CO, tpF.hemo.CO), 3, 0.6);
{ const r = n; q('Advanced: normal Ppcd min', Math.min(...r.rec.Ppcd), -0.3, 0.06); q('Advanced: normal Ppcd max', Math.max(...r.rec.Ppcd), 1.0, 0.06); }
const peS0 = sim('peS0', { ...P('acutePE'), septum: 0 });
q('Advanced: PE LVEDP septum on', pe.lv.EDP, 4.5, 0.06); q('Advanced: PE LVEDP septum off', peS0.lv.EDP, 3.0, 0.06);
q('Advanced: PE LV EDV', pe.lv.EDV, 100, 0.6); q('Advanced: PE CO septum off', peS0.hemo.CO, 4.19, 0.006); q('Advanced: PE CO septum on', pe.hemo.CO, 4.28, 0.006);
{ const on = n, off = sim('nb0', { baseDescent: 0 });
  const w = (r) => { const e = cardiacPhases(r).rv.events, p = r.rec.Pra;
    return { c: Math.max(...p.slice(e.inClose, e.outOpen + 20)) - p[e.inClose], x: Math.min(...p.slice(e.outOpen, e.outClose)), v: Math.max(...p.slice(e.outClose, e.inOpen + 5)) }; };
  const a = w(on), b = w(off);
  q('Advanced: c wave rise', a.c, 0.7, 0.1); q('Advanced: c wave with the mechanism off', b.c, 0, 0.05);
  q('Advanced: x trough on', a.x, 2.7, 0.06); q('Advanced: x trough off', b.x, 3.3, 0.06); q('Advanced: v on', a.v, 5.5, 0.06); q('Advanced: v off', b.v, 5.3, 0.06);
  q('Advanced: RV isovolumic contraction ms', (cardiacPhases(on).rv.events.outOpen - cardiacPhases(on).rv.events.inClose) * on.dt * 1000, 17, 1.5); }
const hT = sim('hT', P('hfpefTachy')), hT35 = sim('hT35', { ...P('hfpefTachy'), tau: 0.035 });
q('HFpEF tachy: HR', hT.eff.hr, 102, 0.6); q('HFpEF tachy: min LVP', Math.min(...hT.rec.Plv), 12, 0.5); q('HFpEF tachy: τ35 min LVP', Math.min(...hT35.rec.Plv), 10, 0.5);
q('HFpEF tachy: SV', hT.lv.SV, 60, 0.6); q('HFpEF tachy: τ35 SV', hT35.lv.SV, 65, 0.6); q('HFpEF tachy: EDV', hT.lv.EDV, 107, 0.6); q('HFpEF tachy: τ35 EDV', hT35.lv.EDV, 114, 0.6);
q('HFpEF tachy: LAP', hT.hemo.LAP, 14.8, 0.06); q('HFpEF tachy: τ35 LAP', hT35.hemo.LAP, 13.4, 0.06);
q('HFpEF tachy: τ effect on LAP', hT.hemo.LAP - hT35.hemo.LAP, 1.4, 0.06); q('HFpEF tachy: τ effect on SV', hT35.lv.SV - hT.lv.SV, 5, 0.6);
q('HFpEF tachy: fitted τ ms', hT.lv.tau * 1000, 59, 0.6);
q('HFpEF 70/min: τ effect on LAP', hfpef.hemo.LAP - sim('hf35', { ...P('hfpef'), tau: 0.035 }).hemo.LAP, 0.2, 0.1);
q('HFpEF tachy: SV back at 70/min', hfpef.lv.SV, 71, 0.6);
const f1 = sim('f1', { hr: 130, baro: 0 }), f0 = sim('f0', { hr: 130, baro: 0, ffr: 0 });
q('Advanced: FFR Ees at 130', f1.lv.Ees, 2.77, 0.006); q('Advanced: FFR CO on', f1.hemo.CO, 7.2, 0.06); q('Advanced: FFR CO off', f0.hemo.CO, 6.8, 0.06);
q('Advanced: HFrEF CO at 70/min', sim('h70', { ...P('hfref'), hr: 70, baro: 0 }).hemo.CO, 4.1, 0.06);
q('Advanced: HFrEF CO at 130/min', sim('h130', { ...P('hfref'), hr: 130, baro: 0 }).hemo.CO, 4.9, 0.06);
q('Advanced: baroreflex vasodilator HR', S.nD.eff.hr, 77, 0.6);
q('Advanced: normal coronary supply / demand', n.hemo.supplyL, 5, 0.1);
const pI = sim('pI', P('peIschemia')), pI0 = sim('pI0', { ...P('peIschemia'), coronary: 0 }), pIN = sim('pIN', iv('norepi', P('peIschemia')));
q('PE ischemia: PVR (about 15 WU)', pI.hemo.PVR_WU, 15, 0.05); q('PE ischemia: RV Ees', pI.rv.Ees, 0.17, 0.005); q('PE ischemia: CO', pI.hemo.CO, 1.6, 0.05);
q('PE ischemia: MAP', pI.hemo.MAP, 45, 0.5); q('PE ischemia: CO coronary off', pI0.hemo.CO, 3.5, 0.05); q('PE ischemia: septal shift', -pI.hemo.VsptED, 17, 0.5);
q('PE ischemia: mPAP', pI.hemo.mPAP, 26, 0.5); q('PE ischemia: norepi MAP', pIN.hemo.MAP, 85, 0.5); q('PE ischemia: norepi CO', pIN.hemo.CO, 3.3, 0.05);
q('PE ischemia: norepi mPAP', pIN.hemo.mPAP, 51, 0.5); q('PE ischemia: norepi RV ischemia resolved', pIN.hemo.ischR, 1, 0.001);
q('PE ischemia: mPAP lower than in the less severe PE scenario', pe.hemo.mPAP - pI.hemo.mPAP > 5 ? 1 : 0, 1, 0);
{ const pIF = sim('pIF', iv('fluid', P('peIschemia'))), pIR = sim('pIR', iv('diurese', P('peIschemia'))), pIP = sim('pIP', iv('pvd', P('peIschemia')));
  q('PE ischemia: RAP before fluid', pI.hemo.RAP, 13, 0.5); q('PE ischemia: fluid RAP', pIF.hemo.RAP, 16, 0.5);
  q('PE ischemia: fluid raises CO by 0.1 L/min', +pIF.hemo.CO.toFixed(1) - +pI.hemo.CO.toFixed(1), 0.1, 0.001); q('PE ischemia: fluid leaves the RV ischemic', pIF.hemo.ischR, 0.3, 0.05);
  q('PE ischemia: removing the same volume, MAP', pIR.hemo.MAP, 40, 0.5); q('PE ischemia: removing volume leaves the RV ischemic', pIR.hemo.ischR, 0.3, 0.05);
  q('PE ischemia: inotrope does not reverse', sim('pII', iv('dobut', P('peIschemia'))).hemo.ischR, 0.3, 0.05);
  // half of the PVR is fixed, so the standard pulmonary vasodilator (tone x0.7) lowers the PVR parameter by 15%
  q('PE ischemia: fixed share of PVR', P('peIschemia').pvrFixed, 0.5, 0); q('PE ischemia: pulmonary vasodilator PVR parameter factor', pvrFactor(P('peIschemia'), 0.7), 0.85, 1e-9);
  q('PE ischemia: PVR before the vasodilator (15.0 WU)', pI.hemo.PVR_WU, 15.0, 0.05); q('PE ischemia: PVR on the vasodilator (12.8 WU)', pIP.hemo.PVR_WU, 12.8, 0.05);
  q('PE ischemia: one standard dose of the pulmonary vasodilator leaves the RV ischemic', pIP.hemo.ischR, 0.3, 0.05);
  const full = { ...NORMAL, ...P('peIschemia') }, d25 = sim('pIP25', applyDoses(full, { pvd: 2.5 })), d3 = sim('pIP3', applyDoses(full, { pvd: 3 }));
  q('PE ischemia: still ischemic at 2.5 standard doses of the pulmonary vasodilator', d25.hemo.ischR, 0.3, 0.05); q('PE ischemia: reversed at 3 standard doses', d3.hemo.ischR, 1, 0.01);
  q('PE ischemia: threshold between 11 and 12 WU, PVR at 2.5 doses', d25.hemo.PVR_WU, 11.9, 0.05); q('PE ischemia: threshold between 11 and 12 WU, PVR at 3 doses', d3.hemo.PVR_WU, 11.7, 0.05);
  // Advanced: "Between 11 and 12 WU supply falls below demand", and the untreated patient of the Shock lab
  const t0 = sim('pIt0', { ...P('peIschemia'), pvr: 0.64 }), tm = sim('pItm', { ...P('peIschemia'), pvr: 0.65 }), t1 = sim('pIt1', { ...P('peIschemia'), pvr: 0.66 });
  q('Advanced: no RV ischemia at 11.3 WU', t0.hemo.ischR, 1, 0.001); q('Advanced: PVR below the threshold', t0.hemo.PVR_WU, 11.3, 0.05);
  q('Advanced: RV ischemia at 11.5 WU', tm.hemo.ischR, 0.3, 0.05); q('Advanced: PVR above the threshold', tm.hemo.PVR_WU, 11.5, 0.05);
  q('Advanced: normal RV Ees parameter', NORMAL.rvEes, 0.45, 0);
  // README: the scenario as first set, at 11.7 WU, left shock when 150 mL of stressed volume was removed
  q('README: MAP at 11.7 WU', t1.hemo.MAP, 50, 0.5); q('README: MAP at 11.7 WU after removing 150 mL', sim('pIt1R', iv('diurese', { ...P('peIschemia'), pvr: 0.66 })).hemo.MAP, 74, 0.5);
  // a standard pulmonary vasodilator on a patient without a fixed share is unchanged (PVR x0.7)
  q('pulmonary vasodilator without a fixed share', pvrFactor(NORMAL, 0.7), 0.7, 1e-9); q('pulmonary vasodilator, slider text', doseSummary(DOSES.find((x) => x.id === 'pvd'), 1, full) === 'PVR ×0.85 · PA compliance ×1.20' && doseSummary(DOSES.find((x) => x.id === 'pvd'), 1, NORMAL) === 'PVR ×0.70 · PA compliance ×1.20' ? 1 : 0, 1, 0); }
const as = sim('as', P('asSevere')), asI = sim('asI', iv('dobut', P('asSevere')));
q('AS: mean gradient', as.hemo.avMeanGrad, 54, 0.6); q('AS: peak gradient', as.hemo.avPeakGrad, 80, 0.6); q('AS: CO', as.hemo.CO, 5.3, 0.06);
q('AS: LVEDP', as.lv.EDP, 17, 0.5); q('AS: LAP', as.hemo.LAP, 12, 0.5); q('AS: τ', as.lv.tau * 1000, 53, 0.6);
q('AS: inotrope CO', asI.hemo.CO, 6.4, 0.06); q('AS: inotrope mean gradient', asI.hemo.avMeanGrad, 70, 0.6);
const mr = sim('mr', P('mrAcute')), mrD = sim('mrD', iv('dilate', P('mrAcute')));
q('MR: total SV', mr.lv.SV, 123, 0.6); q('MR: forward SV', mr.lv.fwdSV, 58, 0.6); q('MR: RF %', mr.lv.RF * 100, 53, 0.6);
q('MR: LAP', mr.hemo.LAP, 14, 0.5); q('MR: v wave peak', Math.max(...mr.rec.Pla), 21, 0.6); q('MR: Ea/Ees', mr.lv.EaEes, 0.24, 0.006); q('MR: EF %', mr.lv.EF * 100, 78, 0.6);
q('MR: vasodilator forward SV', mrD.lv.fwdSV, 65, 0.6); q('MR: vasodilator CO before', mr.hemo.CO, 4.6, 0.06); q('MR: vasodilator CO', mrD.hemo.CO, 5.5, 0.06);
q('MR: vasodilator RF %', mrD.lv.RF * 100, 48, 0.6); q('MR: MAP', mr.hemo.MAP, 85, 0.6); q('MR: vasodilator MAP', mrD.hemo.MAP, 78, 0.6);
const ar = sim('ar', P('arChronic')), ar90 = sim('ar90', { ...P('arChronic'), hr: 90 });
q('AR: RF %', ar.lv.RF * 100, 51, 0.5); q('AR: total SV', ar.lv.SV, 151, 0.5); q('AR: forward SV', ar.lv.fwdSV, 75, 0.5);
// zoghbi2017 severity: regurgitant volume 60 mL or more and fraction 50% or more
q('AR: severe by both cutoffs', ar.lv.SV - ar.lv.fwdSV >= 60 && ar.lv.RF >= 0.5 ? 1 : 0, 1, 0);
q('AR: SBP', ar.hemo.SBP, 148, 0.5); q('AR: DBP', ar.hemo.DBP, 47, 0.5); q('AR: Ea/Ees', ar.lv.EaEes, 0.36, 0.005);
q('AR: 90/min RF %', ar90.lv.RF * 100, 48, 0.5); q('AR: LVEDP', ar.lv.EDP, 17, 0.5); q('AR: 90/min LVEDP', ar90.lv.EDP, 14, 0.5); q('AR: 90/min DBP', ar90.hemo.DBP, 56, 0.5);
// README, arterial refit: aortic regurgitation at the normal compliance, the scenarios that end away from their fitting targets, and the hypertensive scenarios
{ const T = JSON.parse(readFileSync(new URL('../tools/arterial_targets.json', import.meta.url), 'utf8'));
  const ar21 = sim('ar21', { ...P('arChronic'), svr: NORMAL.svr, cSys: NORMAL.cSys, zcAo: NORMAL.zcAo, vStressed: 870 });
  q('README: AR at a compliance of 2.1, SBP', ar21.hemo.SBP, 146, 0.5); q('README: AR at a compliance of 2.1, DBP', ar21.hemo.DBP, 53, 0.5); q('README: AR at a compliance of 2.1, MAP', ar21.hemo.MAP, 96.9, 0.05);
  q('README: AR before the refit, SBP', T['preset:arChronic'].sbp, 136, 0.5); q('README: AR before the refit, DBP', T['preset:arChronic'].dbp, 40, 0.5);
  q('README: AR compliance', P('arChronic').cSys, 1.8, 1e-9); q('README: AR diastolic pressure at a compliance of 1.8', ar.hemo.DBP, 47, 0.5); q('README: AR MAP', ar.hemo.MAP, 95.1, 0.05); q('README: AR cardiac output against its target', ar.hemo.CO - T['preset:arChronic'].co, 0, 0.01);
  q('README and Concepts: Laskey 1990 control mean by diastolic decay in mL/mmHg', 1.15e-3 * 1333.22, 1.53, 0.005);
  // aortic regurgitation: MAP against the geometric mean of the systolic and diastolic pressures, and its share of the pulse pressure
  { const shr = (h) => (h.MAP - h.DBP) / (h.SBP - h.DBP), all = PRESETS.map((p) => [p.id, shr(sim('shr' + p.id, p.params).hemo)]).sort((a, b) => b[1] - a[1]);
    q('README: AR MAP above the geometric mean, mmHg', ar.hemo.MAP - Math.sqrt(ar.hemo.SBP * ar.hemo.DBP), 12, 0.5); q('README: AR MAP as a share of the pulse pressure above diastolic, %', 100 * shr(ar.hemo), 48, 0.5);
    q(`README: that share is the highest of any scenario (next: ${all[1][0]} ${(100 * all[1][1]).toFixed(1)}%), 1 = yes`, all[0][0] === 'arChronic' ? 1 : 0, 1, 0); }
  q('README: zcAo × cSys of the normal patient, s', NORMAL.zcAo * NORMAL.cSys, 0.126, 1e-9); q('README: AR zcAo × cSys, s', P('arChronic').zcAo * P('arChronic').cSys, 0.126, 1e-9);
  q('README: afterload CO before the refit', T['preset:highAfterload'].co, 3.96, 0.005); q('README: afterload CO', ha.hemo.CO, 4.03, 0.005);
  const hn = sim('hfpefNormo', P('hfpefNormo'));
  q('README: normotensive HFpEF MAP before the refit', T['preset:hfpefNormo'].map, 94.4, 0.05); q('README: normotensive HFpEF MAP', hn.hemo.MAP, 95.1, 0.05);
  q('README: visible Ees, normal', NORMAL.lvEes, 2.2, 1e-9); q('README: visible Ees, hypertensive HFpEF', P('hfpef').lvEes, 4.2, 1e-9); q('README: visible Ees, normotensive HFpEF', P('hfpefNormo').lvEes, 2.9, 1e-9); q('README: Ees of the septic scenario', P('septicCM').lvEes, 0.7, 1e-9);
  q('README: septic scenario before the refit, LV Ea/Ees', T['preset:septicCM'].eaEes, 1.38, 0.005); q('README: septic scenario, LV Ea/Ees', sep.lv.EaEes, 1.46, 0.005); q('README: septic scenario, LV Ees with the reflex and the force-frequency relation', sep.lv.Ees, 0.91, 0.005); q('README: septic scenario, Ea', sep.lv.Ea, 1.33, 0.005);
  q('README: septic scenario at its earlier Ees of 0.75 after the refit, LV Ea/Ees', sim('sep75', { ...P('septicCM'), lvEes: 0.75, svr: 0.473, vStressed: 620 }).lv.EaEes, 1.35, 0.005);
  const hy = ['hfpef', 'cpcph', 'hfpefTachy'].map((id) => sim('hy' + id, P(id)).hemo), hy0 = ['hfpef', 'cpcph', 'hfpefTachy'].map((id) => T['preset:' + id]);
  q('README: hypertensive scenarios, lowest MAP', Math.min(...hy.map((h) => h.MAP)), 137, 0.5); q('README: hypertensive scenarios, highest MAP', Math.max(...hy.map((h) => h.MAP)), 151, 0.5);
  q('README: hypertensive scenarios, lowest DBP', Math.min(...hy.map((h) => h.DBP)), 106, 0.5); q('README: hypertensive scenarios, highest DBP', Math.max(...hy.map((h) => h.DBP)), 122, 0.5);
  q('README: hypertensive scenarios before the refit, lowest DBP', Math.min(...hy0.map((h) => h.dbp)), 96, 0.5); q('README: hypertensive scenarios before the refit, highest DBP', Math.max(...hy0.map((h) => h.dbp)), 115, 0.5); }
const tr = sim('tr', P('trSevere')), trR = sim('trR', iv('diurese', P('trSevere')));
q('TR: RV RF %', tr.rv.RF * 100, 43, 0.6); q('TR: regurgitant volume', tr.rv.RVol, 56, 0.6); q('TR: RAP', tr.hemo.RAP, 12.0, 0.06);
q('TR: RA peak', Math.max(...tr.rec.Pra), 18, 0.6); q('TR: RV EDV', tr.rv.EDV, 224, 0.6); q('TR: septal shift', -tr.hemo.VsptED, 12, 0.6);
q('TR: diuresis RAP', trR.hemo.RAP, 10.1, 0.06); q('TR: CO', tr.hemo.CO, 5.1, 0.06); q('TR: diuresis CO', trR.hemo.CO, 5.0, 0.06);

// Interfaces page and Shock lab cases
const shock = (id, plan, minutes, step = 1) => { const pt = createPatient(id); plan(pt); for (let t = 0; t < minutes; t += step) advance(pt, step); return pt; };
const cs0 = createPatient('cardiogenic').out;
q('Interfaces: cardiogenic Ea/Ees', cs0.lvEaEes, 4.2, 0.06); q('Interfaces: cardiogenic VTI', cs0.vti, 9, 0.5); q('Interfaces: cardiogenic LAP', cs0.lap, 23, 0.5);
q('Interfaces: dobutamine 10 min Ea/Ees', shock('cardiogenic', (p) => setDrug(p, 'dobutamine', 5), 10).out.lvEaEes, 2.8, 0.06);
q('Interfaces: norepinephrine Ea/Ees', shock('cardiogenic', (p) => setDrug(p, 'norepinephrine', 0.1), 15).out.lvEaEes, 4.9, 0.06);
const oN = oxygen(5.56), o3 = oxygen(3);
q('Interfaces: critical DO2', oN.do2crit, 350, 0.6); q('Interfaces: critical DO2 per kg', oN.do2crit / 70, 5.0, 0.06);
q('Interfaces: normal DO2', oN.do2, 882, 0.6); q('Interfaces: normal ScvO2', oN.svo2 * 100, 74, 0.6); q('Interfaces: normal gap', oN.gap, 4, 0.06);
q('Interfaces: DO2 at 3 L/min', o3.do2, 476, 0.6); q('Interfaces: ScvO2 at 3 L/min', o3.svo2 * 100, 53, 0.6); q('Interfaces: gap at 3 L/min', o3.gap, 7.4, 0.06);
const vp = createPatient('vasoplegia').out;
q('Interfaces/Shock: vasoplegia MAP', vp.map, 64, 0.6); q('Interfaces/Shock: vasoplegia CO', vp.co, 9.4, 0.06); q('Interfaces: vasoplegia ScvO2', vp.svo2 * 100, 79, 0.6);
const G = guyton();
q('Interfaces: normal Pmsf', G.pts[1].pmsf, 9.2, 0.06); q('Interfaces: normal RAP', G.pts[1].rap, 4.0, 0.06); q('Interfaces: Rvr mmHg·s/L', G.pts[1].rvr * 1000, 56, 0.5); q('README: normal Rvr, mmHg·min/L', G.pts[1].rvr * 1000 / 60, 0.94, 0.005);
q('Interfaces: +300 Pmsf', G.pts[2].pmsf, 13.5, 0.06); q('Interfaces: +300 RAP', G.pts[2].rap, 7.9, 0.06); q('Interfaces: +300 CO', G.pts[2].co, 5.9, 0.06);
q('Interfaces: −200 Pmsf', G.pts[0].pmsf, 6.7, 0.06); q('Interfaces: −200 RAP', G.pts[0].rap, 2.1, 0.06); q('Interfaces: −200 CO', G.pts[0].co, 4.9, 0.06);
q('Interfaces: failing heart Pmsf', G.fail.pmsf, 5.6, 0.06); q('Interfaces: failing heart CO', G.fail.co, 2.8, 0.06); q('Interfaces: failing heart RAP', G.fail.rap, 3.0, 0.06);
const ne10 = shock('vasoplegia', (p) => setDrug(p, 'norepinephrine', 0.1), 10).out;
q('Shock: vasoplegia norepinephrine MAP at 10 min', ne10.map, 79, 0.6); q('Shock: vasoplegia Pmsf', vp.pmsf, 9.4, 0.06); q('Shock: norepinephrine Pmsf', ne10.pmsf, 10.6, 0.06);
const fl = createPatient('vasoplegia'); give(fl, 'crystalloid'); give(fl, 'crystalloid'); let flPeak = 0;
for (let t = 0; t < 15; t++) { advance(fl, 1); flPeak = Math.max(flPeak, fl.out.co); }
for (let t = 0; t < 15; t++) advance(fl, 1);
q('Shock: two boluses peak CO', flPeak, 10.3, 0.06); q('Shock: CO 15 min after the boluses', fl.out.co, 9.7, 0.06);
const h0 = createPatient('hemorrhage'), hb0 = h0.out, hs = {};
for (let t = 1; t <= 45; t++) { advance(h0, 1); if ([15, 30, 45].includes(t)) hs[t] = { ...h0.out }; }
q('Shock: hemorrhage 15 min Pmsf fall %', -pct(hb0.pmsf, hs[15].pmsf), 19, 0.6); q('Shock: 15 min CO fall %', -pct(hb0.co, hs[15].co), 5, 0.6);
q('Shock: 15 min MAP fall %', -pct(hb0.map, hs[15].map), 4, 0.6); q('Shock: 15 min loss', hs[15].bled, 450, 1);
q('Shock: 30 min MAP', hs[30].map, 86, 0.6); q('Shock: 30 min loss % of blood volume', hs[30].bled / 4900 * 100, 18, 0.6); q('Shock: 45 min MAP', hs[45].map, 76, 0.6);

// Guided practice: the revealed examples must match the same actions a reader takes.
q('Guide: normal SV before vasodilator', n.lv.SV, 79, 0.6);
q('Guide: normal SV after vasodilator', S.nD.lv.SV, 86, 0.6);
q('Guide: HFrEF SV before vasodilator', hfref.lv.SV, 53, 0.6);
q('Guide: HFrEF SV after vasodilator', S.hfrefD.lv.SV, 62, 0.6);
q('Guide: HFrEF ESV before vasodilator', hfref.lv.ESV, 183, 0.6);
q('Guide: HFrEF ESV after vasodilator', S.hfrefD.lv.ESV, 172, 0.6);
q('Guide: HFpEF SV before volume step', hfpef.lv.SV, 71, 0.6);
q('Guide: HFpEF SV after volume step', S.hfF.lv.SV, 73, 0.6);
q('Guide: HFpEF LAP after volume step', S.hfF.hemo.LAP, 18.3, 0.06);
q('Guide: normal SV after volume step', S.nF.lv.SV, 82, 0.6);
const guideShock = createPatient('septicCM');
q('Guide: septic CM CO before norepinephrine', guideShock.out.co, 6.6, 0.06);
q('Guide: septic CM ScvO2 before norepinephrine %', guideShock.out.svo2 * 100, 71, 0.6);
q('Guide: septic CM PCO2 gap before norepinephrine', guideShock.out.gap, 4.0, 0.06);
setDrug(guideShock, 'norepinephrine', 0.1);
advance(guideShock, 15);
q('Guide: septic CM MAP after norepinephrine', guideShock.out.map, 81, 0.6);
q('Guide: septic CM CO after norepinephrine', guideShock.out.co, 5.9, 0.06);
q('Guide: septic CM ScvO2 after norepinephrine %', guideShock.out.svo2 * 100, 68, 0.6);
q('Guide: septic CM PCO2 gap after norepinephrine', guideShock.out.gap, 4.5, 0.06);
setDrug(guideShock, 'dobutamine', 5);
advance(guideShock, 15);
q('Guide: septic CM CO after adding dobutamine', guideShock.out.co, 7.4, 0.06);
q('Guide: septic CM ScvO2 after adding dobutamine %', guideShock.out.svo2 * 100, 74, 0.6);

console.log(failed ? `\n${failed} quoted number(s) out of date` : '\nall quoted numbers match the model');
process.exit(failed ? 1 : 0);
