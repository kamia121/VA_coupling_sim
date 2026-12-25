// Shock lab: a patient whose circulation is re-solved every tick of an accelerated clock while
// drugs, fluids, bleeding and lactate evolve over minutes. Pure functions, no DOM, so node tests
// run the same code. Drug kinetics act over minutes and the circulation settles within beats, so
// each tick solves the quasi-steady state from a warm start.
import { simulate, NORMAL } from './engine.js';
import { presetById, pvrFactor } from './presets.js';
import { DRUG, DRUGS, FLUIDS, LEAK, kinetics, combine } from './pharm.js';
import { O2, oxygen, lactateStep, perfusion } from './oxygen.js';

const FS = 0.4;            // share of an intravascular volume change that becomes stressed volume (the rest fills or empties unstressed veins)
const BV0 = 70 * O2.weight; // mL, blood volume
const P = (id) => presetById(id).params;

// Scenarios. `params`: engine parameters. `sepsis`: capillary leak, higher O2 demand, and lactate
// production independent of hypoxia. `bleed`: mL/min until controlled. `drugs`: infusions running
// at the start, at steady state. `actions`: scenario-specific bedside actions.
export const SHOCK = [
  { id: 'normal', label: 'Healthy adult', params: {}, hb: 13.5,
    text: 'A resting adult with normal coupling at every interface. Each drug and fluid can be tried here first, so that its effect on a normal circulation is known before it is given to a patient in shock.' },
  { id: 'hemorrhage', label: 'Hemorrhagic shock', params: {}, hb: 13.5, bleed: 30,
    actions: [['control', 'Control the bleeding']],
    text: 'A previously healthy adult bleeding 30 mL/min. The clock starts at the moment of injury. The baroreflex holds MAP by tachycardia, arteriolar constriction and venous recruitment while stressed volume, Pmsf and cardiac output fall, and hypotension appears late.' },
  { id: 'vasoplegia', label: 'Septic shock with vasoplegia', params: P('vasoplegia'), hb: 11, sepsis: true,
    text: 'Low arteriolar tone with a normal Ees. Cardiac output is high, MAP is low, and ScvO₂ is high although lactate is raised.' },
  // An LV Ees of 0.73 mmHg/mL, against 0.75 in the Simulator's scenario, whose Ees stays on its slider step.
  // At 0.75 the LV Ea/Ees is 1.35, below the 1.36 at which this lab flags the ratio and sets the case goal.
  { id: 'septicCM', label: 'Septic shock with depressed Ees', params: { ...P('septicCM'), lvEes: 0.73, svr: 0.471, vStressed: 640 }, hb: 11, sepsis: true,
    text: 'Vasoplegia with septic myocardial depression. MAP is borderline and cardiac output is lower than in pure vasoplegia, so ScvO₂ is lower and the PCO₂ gap is wider.' },
  { id: 'cardiogenic', label: 'Cardiogenic shock (acute LV failure)',
    params: { lvEes: 0.6, lvV0: 15, lvBeta: 0.035, svr: 0.979, hr: 95, vStressed: 910, kFFR: 0 }, hb: 12.5,
    text: 'An acute fall in LV Ees after a large infarction. Ea/Ees is high, cardiac output is low, and the LA pressure is high, so the LV–arterial interface uncouples and the congestion reaches the lungs.' },
  { id: 'peIschemia', label: 'Acute PE with RV ischemia', params: P('peIschemia'), hb: 13, since: 30,
    text: 'An abrupt rise in pulmonary vascular resistance (PVR) increases the load on a nonhypertrophied RV. The RV dilates, displacing the interventricular septum toward the LV. As RV wall stress and oxygen demand increase, coronary perfusion becomes inadequate and RV contractility (Ees) falls. The RV can no longer generate sufficient contractile force for its pulmonary arterial load. Right atrial pressure rises, producing systemic venous congestion. The patient is seen 30 minutes after the embolism.' },
  { id: 'pahDecomp', label: 'Decompensated PAH', params: P('pahDecomp'), hb: 13,
    text: 'Chronic pulmonary vascular disease with a hypertrophied RV that can no longer match its load. RAP is high and cardiac output is low.' },
  { id: 'tamponade', label: 'Cardiac tamponade', params: P('tamponade'), hb: 13,
    actions: [['drain', 'Drain 200 mL of pericardial fluid']],
    text: 'Pericardial fluid limits filling of every chamber, so diastolic pressures rise and equalize while the ventricles stay small.' },
  { id: 'lvoto', label: 'Dynamic LVOT obstruction',
    params: { lvEes: 3.5, lvV0: 5, lvA: 0.35, lvBeta: 0.045, lvMass: 1.6, hr: 85, lvoto: 72, vStressed: 510, svr: 0.699 }, hb: 12,
    drugs: { dobutamine: 5 },
    text: 'A small, hypertrophied, hyperdynamic LV whose outflow narrows as it empties. Dobutamine was started for hypotension before an echo was done.' },
];
export const SHOCK_BY = Object.fromEntries(SHOCK.map((s) => [s.id, s]));

// The smallest stressed volume the lab simulates, mL. Below it the circulation is not solved, so a
// further loss changes nothing that is displayed.
export const VS_MIN = 170;
export const volumeExhausted = (pt) => pt.q.vStressed <= VS_MIN;

export function createPatient(id) {
  const sc = SHOCK_BY[id] || SHOCK[0];
  const base = { ...NORMAL, ...sc.params };
  const drugs = Object.fromEntries(DRUGS.map((d) => [d.id, { rate: 0, ce: 0 }]));
  for (const [k, v] of Object.entries(sc.drugs || {})) drugs[k] = { rate: v, ce: v };
  const pt = {
    sc, base, t: 0, drugs,
    boluses: [],                        // { kind, left (mL), rate (mL/min) }
    transient: 0, retained: 0, bled: 0, refill: 0, removed: 0, given: 0,
    bleed: sc.bleed || 0, ufRate: 0,    // mL/min, mL/h
    pcdFluid: base.pcdFluid, pcdRate: 0,   // mL, and mL/min of accumulation until drainage
    hbMass: (sc.hb ?? O2.hb) * BV0 / 100,
    lac: null, lacB2: 0, warm: null, r: null, out: null,
    log: [], hist: [],
  };
  solve(pt);
  // lactate starts as if the patient had been in this state for an hour, or for `since` minutes
  const since = sc.since ?? 60;
  pt.lac = lactateStep(1, since, lacInput(pt));
  pt.lacB2 = lactateStep(0, since, { ...lacInput(pt), part: 'beta2' });
  pt.out = readout(pt);
  record(pt);
  return pt;
}

function dBV(pt) { return pt.transient + pt.retained + pt.refill - pt.bled - pt.removed; }

function params(pt) {
  const m = combine(Object.fromEntries(Object.entries(pt.drugs).map(([k, v]) => [k, v.ce])));
  const b = pt.base;
  return {
    q: {
      ...b,
      svr: b.svr * m.svr, lvEes: b.lvEes * m.ees, rvEes: b.rvEes * m.ees,
      hr: Math.min(180, Math.max(35, b.hr * m.hr)), pvr: b.pvr * pvrFactor(b, m.pvr), tau: b.tau * m.tau,
      vStressed: Math.max(VS_MIN, b.vStressed + FS * dBV(pt) + m.vol),
      pcdFluid: pt.pcdFluid,
    },
    m,
  };
}

function solve(pt) {
  const { q, m } = params(pt);
  pt.m = m; pt.q = q;
  pt.r = simulate(q, pt.warm ? { state: pt.warm.state, slow: pt.warm.slow } : {});
  pt.warm = { state: pt.r.state, slow: pt.r.slow };
}

function o2opts(pt) {
  return { hb: pt.hbMass / (BV0 + dBV(pt)) * 100, vo2Factor: pt.sc.sepsis ? 1.2 : 1 };
}

function lacInput(pt) {
  const h = pt.r.hemo, ox = oxygen(h.CO, o2opts(pt));
  return { deficit: ox.deficit, er: ox.er, co: h.CO, cvp: h.RAP, beta2: pt.m.beta2, extra: pt.sc.sepsis ? 2 : 0 };
}

// Advance the clock by dt minutes (sub-stepped at ≤ 1 min), then re-solve the circulation.
// With solveAfter false only the drug levels, the volumes and the clock move, and the circulation
// is left as last solved; `settle` then solves it. The circulation depends only on the drug levels
// and volumes of the moment, so the two together give the state a run with a solve at every step
// reaches, except for lactate, which integrates the perfusion of the last solve.
export function advance(pt, dt, solveAfter = true) {
  const n = Math.max(1, Math.ceil(dt / 1)), h = dt / n;
  const leak = pt.sc.sepsis ? LEAK : null;
  const lin = lacInput(pt);
  for (let i = 0; i < n; i++) {
    for (const d of DRUGS) { const s = pt.drugs[d.id]; s.ce = kinetics(s.ce, s.rate, h, d.tHalf); }
    // fluids
    const tauC = leak ? leak.tau : FLUIDS.crystalloid.tau;
    pt.transient *= Math.exp(-h / tauC);
    for (const b of pt.boluses) {
      const v = Math.min(b.left, b.rate * h);
      b.left -= v; pt.given += v;
      const f = FLUIDS[b.kind];
      const keep = b.kind === 'crystalloid' && leak ? leak.keep : f.keep;
      pt.retained += keep * v; pt.transient += (1 - keep) * v;
      if (f.hbMass) pt.hbMass += f.hbMass * v / f.vol;
    }
    pt.boluses = pt.boluses.filter((b) => b.left > 1e-6);
    // bleeding (at the current Hb), transcapillary refill of 30% of the loss over about 1.5 h, and removal
    const hb = pt.hbMass / (BV0 + dBV(pt));
    const lost = pt.bleed * h;
    pt.bled += lost; pt.hbMass -= lost * hb;
    pt.refill += (0.3 * pt.bled - pt.refill) * (1 - Math.exp(-h / 90));
    pt.removed += pt.ufRate / 60 * h;
    pt.pcdFluid += pt.pcdRate * h;
    pt.lac = lactateStep(pt.lac, h, lin);
    pt.lacB2 = lactateStep(pt.lacB2, h, { ...lin, part: 'beta2' });   // the part of the lactate produced through β2 stimulation
    pt.t += h;
  }
  if (!solveAfter) return pt.out;
  solve(pt);
  pt.out = readout(pt);
  record(pt);
  return pt.out;
}
// An independent copy of a patient, so that a case can be replayed from the same starting point.
// The oxygen demand and coronary supply of each ventricle for a set of parameters, solved with the
// ischemia rule off. A review uses it to say what a treatment does to the balance before any ischemia,
// as the pressures of an ischemic patient already include the consequences of the ischemia.
export function unischemic(q) {
  const h = simulate({ ...q, coronary: false }).hemo;
  return { map: h.MAP, dR: h.demandR, sR: h.supplyR * h.demandR, dL: h.demandL, sL: h.supplyL * h.demandL };
}

export function clonePatient(pt) {
  return { ...pt, base: { ...pt.base }, drugs: Object.fromEntries(Object.entries(pt.drugs).map(([k, v]) => [k, { ...v }])),
    boluses: pt.boluses.map((b) => ({ ...b })), warm: pt.warm ? structuredClone(pt.warm) : null, log: [], hist: [] };
}
// Solve the circulation for the present drug levels and volumes, without adding to the history.
export function settle(pt) {
  solve(pt);
  pt.out = readout(pt);
  return pt.out;
}

export function setDrug(pt, id, rate) {
  const d = DRUG[id]; if (!d) return;
  const v = Math.max(0, Math.min(d.max, +rate || 0));
  if (v === pt.drugs[id].rate) return;
  pt.drugs[id].rate = v;
  logEvent(pt, v ? `${d.name} ${fmtDose(v)} ${d.unit}` : `${d.name} stopped`);
}
export function give(pt, kind) {
  const f = FLUIDS[kind];
  pt.boluses.push({ kind, left: f.vol, rate: f.vol / f.over });
  logEvent(pt, `${f.name} over ${f.over} min`);
}
export function setBleed(pt, v) { pt.bleed = Math.max(0, v); logEvent(pt, pt.bleed ? `Bleeding ${pt.bleed} mL/min` : 'Bleeding controlled'); }
export function setUF(pt, v) { pt.ufRate = Math.max(0, v); logEvent(pt, pt.ufRate ? `Fluid removal ${pt.ufRate} mL/h` : 'Fluid removal stopped'); }
export function action(pt, id) {
  if (id === 'control') setBleed(pt, 0);
  if (id === 'drain') { pt.pcdRate = 0; pt.pcdFluid = Math.max(0, pt.pcdFluid - 200); logEvent(pt, `Pericardial drainage 200 mL (${pt.pcdFluid.toFixed(0)} mL left)`); }
}
function fmtDose(v) { return v < 0.1 ? v.toFixed(3).replace(/0+$/, '') : v < 10 ? String(+v.toFixed(3)) : v.toFixed(0); }
function logEvent(pt, text) { pt.log.push({ t: pt.t, text }); }

// Everything the monitor, the interface panel, and the trends read.
export function readout(pt) {
  const r = pt.r, h = r.hemo, lv = r.lv, rv = r.rv;
  const o = o2opts(pt), ox = oxygen(h.CO, o);
  const pf = perfusion({ map: h.MAP, cvp: h.RAP, pmsf: h.Pmsf, svrRel: r.eff.svr / NORMAL.svr, co: h.CO, pccDrug: pt.m.pcc, alpha: pt.m.alpha });
  const tapse = O2.tapseRef * rv.SV / NORMAL_RV_SV;
  return {
    t: pt.t, hr: r.eff.hr, sbp: h.SBP, dbp: h.DBP, map: h.MAP, cvp: h.RAP, lap: h.LAP,
    pasp: h.PASP, padp: h.PADP, mpap: h.mPAP, co: h.CO, ci: h.CI, sv: lv.fwdSV, ef: lv.EF,
    lvEaEes: lv.EaEes, rvEesEa: rv.EesEa, lvEes: lv.Ees, rvEes: rv.Ees,
    vti: lv.SVout / O2.lvotArea, tapse, tapsePasp: tapse / h.PASP,
    grad: h.avPeakGrad, pmsf: h.Pmsf, vrGrad: h.vrGrad, rvr: h.Rvr,
    hb: o.hb, do2: ox.do2, do2kg: ox.do2kg, do2crit: ox.do2crit, vo2: ox.vo2, er: ox.er, svo2: ox.svo2, gap: ox.gap,
    lac: pt.lac ?? 1, lacB2: pt.lacB2 ?? 0, ...pf,
    reflex: r.eff.reflex, ischR: h.ischR, ischL: h.ischL,
    balance: dBV(pt), given: pt.given, bled: pt.bled,
  };
}
const NORMAL_RV_SV = simulate({}).rv.SV;

function record(pt) {
  const o = pt.out;
  pt.hist.push({ t: pt.t, map: o.map, hr: o.hr, co: o.co, cvp: o.cvp, svo2: o.svo2 * 100, lac: o.lac, vti: o.vti, gap: o.gap, crt: o.crt });
}

// Four-interface assessment against the thresholds of Rola 2025 and the sources on the page.
// Each check: [label, value text, ok]; ok is null for a value shown without a threshold.
export function interfaces(o) {
  const f0 = (v) => v.toFixed(0), f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2);
  return [
    { id: 'I', name: 'LV–arterial', checks: [
      ['LV Ea/Ees', f2(o.lvEaEes), o.lvEaEes <= 1.36],
      ['LVOT VTI (cm)', f0(o.vti), o.vti >= 18],
      ['Stroke volume (mL)', f0(o.sv), null],
      ...(o.grad > 30 ? [['LVOT peak gradient (mmHg)', f0(o.grad), false]] : []),
    ] },
    { id: 'II', name: 'Arteriole–capillary', checks: [
      ['MAP (mmHg)', f0(o.map), o.map >= 65],
      ['Tissue perfusion pressure (mmHg)', f0(o.tpp), null],
      ['Capillary refill (s)', f1(o.crt), o.crt <= 3],
      ['PCO₂ gap (mmHg)', f1(o.gap), o.gap <= 6],
      ['ScvO₂ (%)', f0(o.svo2 * 100), null],
    ] },
    { id: 'III', name: 'Capillary–venular', checks: [
      ['CVP (mmHg)', f0(o.cvp), o.cvp <= 12],
      ['MAP − CVP (mmHg)', f0(o.ppress), null],
      ['Pmsf − CVP (mmHg)', f1(o.vrGrad), null],
    ] },
    { id: 'IV', name: 'RV–PA', checks: [
      ['RV Ees/Ea', f2(o.rvEesEa), o.rvEesEa >= 0.805],
      ['TAPSE/PASP (mm/mmHg)', f2(o.tapsePasp), o.tapsePasp >= 0.31],
    ] },
  ].map((x) => ({ ...x, ok: x.checks.every((c) => c[2] !== false) }));
}
