// Shock lab cases: a starting situation, goals, limits and a time budget for a patient in shock.
// Pure functions, no DOM, so the node tests replay the same rules the page applies.
//
// A case ends when every goal has stayed met for HOLD simulated minutes, when the budget ends, or
// when the learner stops. Goals and limits are judged on the values the tiles show, at their display
// precision, after every step of at most one simulated minute. A limit stays crossed once crossed.
// The thresholds are the ones the lab's tiles already flag (MAP below 65 mmHg, cardiac index below
// 2.2 L/min/m², ScvO₂ below 70%, LV Ea/Ees above 1.36) and the two limits of the Diastolic lab's
// ward round (cardiac index below 1.5 L/min/m², mean LA pressure above 25 mmHg). They are practice
// goals and not treatment targets.
//
// The review is written from what the displayed values did and from the treatments running at the
// time. A sentence that names a direction is printed only when the values moved in that direction.
import { createPatient, advance, setDrug, give, setUF, action } from './shockcore.js';
import { DRUG, FLUIDS } from './pharm.js';

export const BUDGET = 60; // simulated minutes the learner has
export const HOLD = 10;   // minutes every goal must stay met

// The values a goal, a limit or the review reads, rounded as the page rounds them.
export function shown(o, pt) {
  return {
    map: +o.map.toFixed(0), hr: +o.hr.toFixed(0), ci: +o.ci.toFixed(1), cvp: +o.cvp.toFixed(0), lap: +o.lap.toFixed(0),
    scvo2: +(o.svo2 * 100).toFixed(0), lac: +o.lac.toFixed(1), ea: +o.lvEaEes.toFixed(2), rv: +o.rvEesEa.toFixed(2),
    hb: +o.hb.toFixed(1), bled: Math.round(pt.bled),
  };
}

// name, unit, decimals
const U = {
  map: ['MAP', ' mmHg', 0], hr: ['heart rate', '/min', 0], ci: ['cardiac index', ' L/min/m²', 1], cvp: ['CVP', ' mmHg', 0],
  lap: ['mean LA pressure', ' mmHg', 0], scvo2: ['ScvO₂', '%', 0], lac: ['lactate', ' mmol/L', 1], ea: ['LV Ea/Ees', '', 2],
  rv: ['RV Ees/Ea', '', 2], hb: ['hemoglobin', ' g/dL', 1],
};
const num = (k, v) => v.toFixed(U[k][2]);
const val = (k, v) => `${num(k, v)}${U[k][1]}`;
const mL = (v) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)} L` : `${v} mL`);
const big = (v) => v.toLocaleString('en-US');
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const count = (n, word) => `${WORDS[n] ?? n} ${word}${n === 1 ? '' : 's'}`;
const mins = (t) => `${Math.round(t)} min`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const names = (ids) => list(ids.map((id) => DRUG[id].name.toLowerCase()));

const G = {
  map: { id: 'map', label: 'MAP at least 65 mmHg', short: 'MAP ≥ 65', ok: (s) => s.map >= 65, now: (s) => val('map', s.map) },
  ci: { id: 'ci', label: 'Cardiac index at least 2.2 L/min/m²', short: 'CI ≥ 2.2', ok: (s) => s.ci >= 2.2, now: (s) => num('ci', s.ci) },
  scvo2: { id: 'scvo2', label: 'ScvO₂ at least 70%', short: 'ScvO₂ ≥ 70%', ok: (s) => s.scvo2 >= 70, now: (s) => val('scvo2', s.scvo2) },
  ea: { id: 'ea', label: 'LV Ea/Ees no higher than 1.36', short: 'LV Ea/Ees ≤ 1.36', ok: (s) => s.ea <= 1.36, now: (s) => num('ea', s.ea) },
  drain: { id: 'drain', label: 'Pericardial fluid drained', short: 'Drained', ok: (s, g) => !!g.acts.drain, now: (s, g) => (g.acts.drain ? 'drained' : 'not yet') },
  bleed: { id: 'bleed', label: 'Bleeding controlled', short: 'Bleeding controlled', ok: (s, g) => g.pt.bleed === 0, now: (s, g) => (g.pt.bleed ? `${g.pt.bleed} mL/min` : 'controlled') },
  lac: { id: 'lac', label: 'Lactate lower than at takeover', short: 'Lactate lower', ok: (s, g) => s.lac < g.s0.lac, now: (s, g) => `${num('lac', s.lac)}, was ${num('lac', g.s0.lac)}` },
};
const L = {
  ci: { id: 'ci', label: 'Cardiac index below 1.5 L/min/m²', short: 'CI < 1.5', hit: (s) => s.ci < 1.5, now: (s) => num('ci', s.ci) },
  lap: { id: 'lap', label: 'Mean LA pressure above 25 mmHg', short: 'LAP > 25', hit: (s) => s.lap > 25, now: (s) => val('lap', s.lap) },
  map: { id: 'map', label: 'MAP below 65 mmHg', short: 'MAP < 65', hit: (s) => s.map < 65, now: (s) => val('map', s.map) },
  loss: { id: 'loss', label: 'Blood loss above 1.5 L', short: 'Loss > 1.5 L', hit: (s) => s.bled > 1500, now: (s) => `${big(s.bled)} mL` },
};

const run = (pt, minutes) => { for (let t = 0; t < minutes; t += 5) advance(pt, Math.min(5, minutes - t)); };

// The cases, in the order they are offered. `setup` builds the starting situation on the lab's
// patient of the same id. `unlock`: a bedside action that becomes possible `at` minutes after
// takeover. `ref`: one sequence of treatments that reaches the goal, with the values it ends at;
// the tests replay it, and the review quotes it.
export const CASES = [
  { id: 'vasoplegia', title: 'Septic shock with low arteriolar tone',
    // a lower arteriolar tone than the lab's vasoplegia patient, so that fluid alone does not hold a MAP of 65 mmHg
    setup: (pt) => { pt.base.svr *= 0.8; run(pt, 5); },
    story: (s) => `A patient in septic shock has a MAP of ${val('map', s.map)} with a cardiac index of ${val('ci', s.ci)}. Arteriolar tone is low and the LV has a normal Ees, so flow is high while the pressure that drives it through the organs is low.`,
    goals: [G.map, G.ci], limits: [],
    ref: { plan: [[0, { k: 'drug', id: 'norepinephrine', rate: 0.1 }]], end: { map: 73, ci: 5.2 },
      text: (e) => `Norepinephrine at 0.1 µg/kg/min from takeover holds MAP at ${val('map', e.map)} with cardiac index at ${val('ci', e.ci)}.` } },
  { id: 'tamponade', title: 'Cardiac tamponade',
    unlock: { act: 'drain', at: 10, wait: 'Drainage is possible in', ready: 'Drainage is possible now.' },
    story: (s) => `A patient has a pericardial effusion with tamponade. MAP is ${val('map', s.map)}, cardiac index is ${val('ci', s.ci)} and CVP is ${val('cvp', s.cvp)}. The operator and the drainage set arrive in 10 minutes, and until then the patient has to stay inside the limits.`,
    goals: [G.drain, G.ci, G.map], limits: [L.ci, L.map],
    ref: { plan: [[10, { k: 'act', id: 'drain' }]], end: { map: 95, ci: 2.8 },
      text: (e) => `With nothing given during the wait, drainage at 10 min takes MAP to ${val('map', e.map)} and cardiac index to ${val('ci', e.ci)}.` } },
  { id: 'cardiogenic', title: 'Cardiogenic shock',
    story: (s) => `A patient with a large myocardial infarction has a cardiac index of ${val('ci', s.ci)}, a MAP of ${val('map', s.map)} and a mean LA pressure of ${val('lap', s.lap)}. Flow is low and the lungs are already congested, so both the cardiac index and the mean LA pressure have a limit in this case.`,
    goals: [G.ci, G.map], limits: [L.lap, L.ci],
    ref: { plan: [[0, { k: 'drug', id: 'dobutamine', rate: 5 }]], end: { ci: 2.5, lap: 20 },
      text: (e) => `Dobutamine at 5 µg/kg/min from takeover takes cardiac index to ${val('ci', e.ci)} and mean LA pressure to ${val('lap', e.lap)}.` } },
  { id: 'hemorrhage', title: 'Hemorrhagic shock',
    setup: (pt) => run(pt, 30),
    unlock: { act: 'control', at: 15, wait: 'Hemostasis is possible in', ready: 'Hemostasis is possible now.' },
    story: (s) => `A previously healthy adult has bled 30 mL/min for 30 minutes after an injury, ${big(s.bled)} mL so far. MAP is still ${val('map', s.map)}, as the baroreflex holds the pressure while cardiac output falls. Hemostasis is possible 15 minutes from now, and the bleeding continues until then.`,
    goals: [G.bleed, G.map, G.ci], limits: [L.loss, L.ci],
    ref: { plan: [[0, { k: 'give', kind: 'blood' }], [0, { k: 'give', kind: 'blood' }], [15, { k: 'act', id: 'control' }]], end: { map: 90, ci: 2.7, hb: 14.0, bled: 1350 },
      text: (e) => `Two units of red cells from takeover and hemostasis at 15 min leave cardiac index at ${val('ci', e.ci)} and hemoglobin at ${val('hb', e.hb)}, with a total loss of ${big(e.bled)} mL.` } },
  { id: 'peIschemia', title: 'Pulmonary embolism with RV ischemia',
    // a higher pulmonary vascular resistance than the lab's patient, which sits at the threshold of RV ischemia
    setup: (pt) => { pt.base.pvr *= 1.3; advance(pt, 0.01); },
    story: (s) => `A patient with a large pulmonary embolism has a MAP of ${val('map', s.map)}, a cardiac index of ${val('ci', s.ci)} and a lactate of ${val('lac', s.lac)}. The RV is ischemic, as the aortic pressure that perfuses it is low while its wall stress is high. Lactate rises for as long as flow stays this low.`,
    goals: [G.map, G.lac], limits: [],
    ref: { plan: [[0, { k: 'drug', id: 'norepinephrine', rate: 0.1 }]], end: { map: 87, ci: 1.7, rv: 0.34 },
      text: (e) => `Norepinephrine at 0.1 µg/kg/min from takeover takes MAP to ${val('map', e.map)}, RV Ees/Ea to ${num('rv', e.rv)} and cardiac index to ${val('ci', e.ci)}.` } },
  { id: 'septicCM', title: 'Septic shock with a depressed LV',
    setup: (pt) => { setDrug(pt, 'norepinephrine', 0.1); run(pt, 30); },
    running: ['Norepinephrine 0.1 µg/kg/min, started 30 min before takeover'],
    story: (s) => `A patient in septic shock with myocardial depression has been on norepinephrine at 0.1 µg/kg/min for 30 minutes. MAP is ${val('map', s.map)}, while ScvO₂ is ${val('scvo2', s.scvo2)} and LV Ea/Ees is ${num('ea', s.ea)}. The pressure is adequate and the ventricle is still uncoupled from its arterial load.`,
    goals: [G.map, G.scvo2, G.ea], limits: [],
    ref: { plan: [[0, { k: 'drug', id: 'dobutamine', rate: 5 }]], end: { map: 87, scvo2: 74, ea: 1.09 },
      text: (e) => `Dobutamine at 5 µg/kg/min added to the norepinephrine takes LV Ea/Ees to ${num('ea', e.ea)} and ScvO₂ to ${val('scvo2', e.scvo2)}, with MAP at ${val('map', e.map)}.` } },
];
export const CASE_BY = Object.fromEntries(CASES.map((c) => [c.id, c]));

// A game holds the patient, the values at takeover, the treatments given and the limits crossed.
// The patient's clock is reset to zero at takeover, and its history keeps the minutes before it.
export function start(id) {
  const c = CASE_BY[id]; if (!c) return null;
  const pt = createPatient(id);
  if (c.setup) c.setup(pt);
  const lead = pt.t;
  for (const h of pt.hist) h.t -= lead;
  pt.t = 0;
  pt.log = (c.running || []).map((text) => ({ t: 0, text }));
  const g = { c, pt, s0: shown(pt.out, pt), crossed: {}, heldFrom: null, over: false, end: null, events: [],
    fluid: { crystalloid: 0, blood: 0 }, acts: {}, removed0: pt.removed };
  return g;
}
export const elapsed = (g) => g.pt.t;

const CLASS = { pressors: ['norepinephrine', 'vasopressin', 'phenylephrine'], inotropes: ['dobutamine', 'milrinone'],
  dilators: ['nitroglycerin', 'nitroprusside'], pulm: ['ino', 'epoprostenol'] };
// The treatments in effect now: infusions running, by class, and the volumes given so far.
function treatments(g) {
  const pt = g.pt, on = (id) => pt.drugs[id].rate > 0;
  const t = { epi: on('epinephrine'), bb: on('esmolol'), cryst: g.fluid.crystalloid * FLUIDS.crystalloid.vol, units: g.fluid.blood,
    uf: Math.round(pt.removed - g.removed0), ufOn: pt.ufRate > 0 };
  for (const k in CLASS) t[k] = CLASS[k].filter(on);
  return t;
}

function judge(g) {
  const s = shown(g.pt.out, g.pt), t = g.pt.t;
  for (const l of g.c.limits) if (!(l.id in g.crossed) && l.hit(s, g)) g.crossed[l.id] = { t, s, ...treatments(g) };
  const at = g.c.goals.every((x) => x.ok(s, g));
  if (!at) g.heldFrom = null; else if (g.heldFrom === null) g.heldFrom = t;
  if (at && t - g.heldFrom >= HOLD - 1e-9) { g.over = true; g.end = Object.keys(g.crossed).length ? 'recovered' : 'solved'; }
  else if (t >= BUDGET - 1e-9) { g.over = true; g.end = 'time'; }
}

// Advance the clock by dt simulated minutes, in steps of at most `max` minutes, judging after each.
// The tests use steps of one minute. The page judges once per tick of its clock, which is 0.5 to
// 2.5 simulated minutes depending on the speed chosen.
export function step(g, dt = 1, max = 1) {
  let left = dt;
  while (left > 1e-9 && !g.over) {
    const h = Math.min(max, left, BUDGET - g.pt.t);
    advance(g.pt, h); left -= h;
    judge(g);
  }
  return g;
}
export function stop(g) { if (!g.over) { g.over = true; g.end = 'stopped'; } return g; }

// Whether a bedside action can be taken now.
export function canAct(g, id) {
  const u = g.c.unlock;
  if (u && u.act === id && g.pt.t < u.at - 1e-9) return false;
  if (id === 'control' && g.pt.bleed === 0) return false;
  return true;
}

// Give a treatment. ev: { k: 'drug', id, rate } | { k: 'give', kind } | { k: 'uf', v } | { k: 'act', id }.
// The bleeding rate is part of the case and cannot be set. Returns false when the treatment is refused.
export function apply(g, ev) {
  const pt = g.pt;
  if (g.over) return false;
  if (ev.k === 'drug') setDrug(pt, ev.id, ev.rate);
  else if (ev.k === 'give') { give(pt, ev.kind); g.fluid[ev.kind]++; }
  else if (ev.k === 'uf') setUF(pt, ev.v);
  else if (ev.k === 'act') {
    if (!canAct(g, ev.id)) return false;
    action(pt, ev.id); (g.acts[ev.id] ||= []).push(pt.t);
    advance(pt, 0.01); judge(g);     // a bedside action shows at once
  } else return false;
  g.events.push({ t: pt.t, ...ev });
  return true;
}

// Where the patient stands now.
export function status(g) {
  const s = shown(g.pt.out, g.pt), t = g.pt.t, u = g.c.unlock;
  const goals = g.c.goals.map((x) => ({ id: x.id, label: x.label, short: x.short, met: !!x.ok(s, g), now: x.now(s, g) }));
  const limits = g.c.limits.map((x) => ({ id: x.id, label: x.label, short: x.short, at: x.id in g.crossed ? g.crossed[x.id].t : null, now: x.now(s, g) }));
  const atGoal = goals.every((x) => x.met), clean = limits.every((x) => x.at === null);
  return { s, t, left: BUDGET - t, goals, limits, atGoal, clean, held: atGoal && g.heldFrom !== null ? t - g.heldFrom : 0,
    over: g.over, end: g.end, solved: g.end === 'solved',
    unlock: u ? { act: u.act, wait: Math.max(0, u.at - t), done: !!g.acts[u.act], text: u } : null };
}

// ---------- review ----------
function facts(g) {
  const pt = g.pt, st = status(g);
  return { id: g.c.id, s0: g.s0, s: st.s, t: pt.t, ...treatments(g), rate: (id) => pt.drugs[id].rate, ce: (id) => pt.drugs[id].ce,
    drained: !!g.acts.drain, controlled: g.acts.control ? g.acts.control[0] : null, bleeding: pt.bleed > 0,
    // the last crystalloid bolus has run in and a further 15 minutes have passed, so its lasting effect shows
    settled: (() => { const last = g.events.filter((e) => e.k === 'give' && e.kind === 'crystalloid').pop(); return !!last && pt.t - last.t >= FLUIDS.crystalloid.over + 15 - 1e-9; })(),
    crossed: g.crossed, atGoal: st.atGoal, clean: st.clean, end: g.end, heldFrom: g.heldFrom, st };
}
const up = (f, k, by) => f.s[k] - f.s0[k] >= by - 1e-9;
const dn = (f, k, by) => f.s0[k] - f.s[k] >= by - 1e-9;
const flat = (f, k, by) => Math.abs(f.s[k] - f.s0[k]) <= by + 1e-9;
// "MAP rose from 57 to 73 mmHg"
function went(f, k) {
  const a = f.s0[k], b = f.s[k], n = U[k][0];
  return a === b ? `${n} stayed at ${val(k, b)}` : `${n} ${b > a ? 'rose' : 'fell'} from ${num(k, a)} to ${val(k, b)}`;
}
const pressorNames = (x) => names([...x.pressors, ...(x.epi ? ['epinephrine'] : [])]);
const anyPressor = (x) => x.pressors.length > 0 || x.epi;
const LEAK = 'Capillary leak moves most of each bolus out of the vessels within minutes';
const SEPSIS_LAC = 'The lab gives its septic patients a lactate production that does not depend on oxygen delivery, so restoring the circulation does not clear it within the hour.';
const epiLactate = (f) => (f.epi && up(f, 'lac', 0.3)
  ? [`${cap(went(f, 'lac'))} on epinephrine. Part of this rise comes from β₂-adrenergic stimulation of aerobic glycolysis, which does not depend on perfusion.`] : []);
const epiCoupling = (f) => (f.epi && !f.inotropes.length && Math.abs(f.s.ea - f.s0.ea) <= 0.08 * f.s0.ea
  ? [`LV Ea/Ees is ${num('ea', f.s.ea)} on epinephrine, against ${num('ea', f.s0.ea)} at takeover. Epinephrine raises the vascular resistance and LV Ees together, so the ratio between Ea and Ees changes little.`] : []);
const milrinoneSlow = (f) => (f.rate('milrinone') > 0 && f.rate('dobutamine') === 0 && f.ce('milrinone') < 0.9 * f.rate('milrinone') && !f.atGoal
  ? [`Milrinone has a half-life of about 2 hours, so its effect is still building at ${mins(f.t)}.`] : []);

const POINTS = {
  vasoplegia(f) {
    const out = [];
    if (anyPressor(f) && up(f, 'map', 3)) {
      out.push(`${cap(went(f, 'map'))} on ${pressorNames(f)}. Arteriolar tone is low in this patient, and a vasopressor raises the systemic vascular resistance, which sets MAP for a given flow.${
        f.s.ci >= 2.2 ? ` ${f.s.ci === f.s0.ci ? `Cardiac index stayed at ${val('ci', f.s.ci)}` : `Cardiac index is ${val('ci', f.s.ci)}, against ${num('ci', f.s0.ci)} at takeover`}, as an LV with a normal Ees holds its output against the higher arterial load.` : ''}`);
    }
    if (f.cryst && !anyPressor(f) && !f.atGoal && f.s.map - f.s0.map <= 8) out.push(`After ${mL(f.cryst)} of crystalloid MAP is ${val('map', f.s.map)}, against ${num('map', f.s0.map)} at takeover. ${LEAK}, so the gain in stressed volume and in MAP is small${f.settled ? ' and does not last' : ''}.`);
    if (f.inotropes.length && !anyPressor(f) && f.s.map <= f.s0.map) out.push(`MAP is ${val('map', f.s.map)} on ${names(f.inotropes)}, against ${num('map', f.s0.map)} at takeover. An inodilator lowers the systemic vascular resistance, which is already low in this patient, and cardiac index was ${val('ci', f.s0.ci)} before it was given.`);
    out.push(...epiLactate(f));
    if (f.atGoal && !f.epi && f.s.lac >= f.s0.lac) out.push(`Lactate is ${val('lac', f.s.lac)} and has not fallen. ${SEPSIS_LAC}`);
    return out;
  },
  tamponade(f) {
    const out = [], xc = f.crossed.ci, xm = f.crossed.map;
    if (xc && anyPressor(xc) && xc.s.map > f.s0.map) out.push(`Cardiac index fell below 1.5 L/min/m² at ${mins(xc.t)}, on ${pressorNames(xc)} and with MAP at ${val('map', xc.s.map)}. A vasopressor raises the arterial load on a heart whose stroke volume is limited by its filling, so the pressure rises while the flow falls.`);
    else if (!f.drained && anyPressor(f) && up(f, 'map', 3) && f.s.ci <= f.s0.ci) out.push(`${cap(went(f, 'map'))} on ${pressorNames(f)}, while cardiac index is ${val('ci', f.s.ci)}, against ${num('ci', f.s0.ci)} at takeover. A vasopressor raises the arterial load on a heart whose stroke volume is limited by its filling, so the pressure rises and the flow does not.`);
    if (xm && (xm.ufOn || xm.dilators.length)) out.push(`MAP fell below 65 mmHg at ${mins(xm.t)}${xm.ufOn ? ', during fluid removal' : `, on ${names(xm.dilators)}`}. The heart fills against the pericardial pressure, and a lower venous pressure fills it less.`);
    if (!f.drained && f.cryst && !anyPressor(f) && !f.inotropes.length && up(f, 'cvp', 1) && f.s.ci - f.s0.ci <= 0.2) out.push(`After ${mL(f.cryst)} of crystalloid ${went(f, 'cvp')} and cardiac index is ${val('ci', f.s.ci)}, against ${num('ci', f.s0.ci)} at takeover. The pericardium is already full, so added volume raises every diastolic pressure and little of it becomes stroke volume.`);
    if (f.drained && up(f, 'ci', 0.3) && dn(f, 'cvp', 2)) out.push(`Drainage lowered the pericardial pressure, so the chambers fill again at a lower venous pressure. ${cap(went(f, 'ci'))} and ${went(f, 'cvp')}.`);
    if (!f.drained && f.inotropes.length && up(f, 'ci', 0.3)) out.push(`${cap(went(f, 'ci'))} on ${names(f.inotropes)}${up(f, 'hr', 3) ? `, with the heart rate at ${val('hr', f.s.hr)}, against ${num('hr', f.s0.hr)} at takeover` : ''}. The drug raises the heart rate and empties the ventricles to a smaller end-systolic volume, so output rises while the filling is still limited from outside the heart.`);
    if (!f.drained && !f.atGoal) out.push('The pericardial fluid is still in place, and filling is limited from outside the heart for as long as it remains.');
    return out;
  },
  cardiogenic(f) {
    const out = [], xl = f.crossed.lap, xc = f.crossed.ci;
    if (f.inotropes.length && up(f, 'ci', 0.2) && dn(f, 'ea', 0.1)) {
      out.push(`${cap(went(f, 'ci'))} on ${names(f.inotropes)}. The drug raises LV Ees, so the ventricle empties to a smaller end-systolic volume, and LV Ea/Ees fell from ${num('ea', f.s0.ea)} to ${num('ea', f.s.ea)}.${
        dn(f, 'lap', 1) ? ` ${cap(went(f, 'lap'))}, as a ventricle that empties further fills at a lower pressure.` : ''}`);
    }
    out.push(...milrinoneSlow(f));
    const PRESSOR = 'A vasopressor raises Ea, and an LV with a low Ees empties less against it, so its end-systolic volume and its filling pressure rise';
    if (f.inotropes.length && f.pressors.length && up(f, 'ci', 0.2) && f.s.ci < 2.2) out.push(`${cap(names(f.pressors))} raises Ea at the same time, which limits the gain in stroke volume, and cardiac index is ${val('ci', f.s.ci)}.`);
    if (xl && xl.pressors.length) out.push(`Mean LA pressure passed 25 mmHg at ${mins(xl.t)}, on ${names(xl.pressors)}. ${PRESSOR}.`);
    else if (f.pressors.length && !f.inotropes.length && up(f, 'lap', 2)) out.push(`${cap(went(f, 'lap'))} on ${names(f.pressors)}. ${PRESSOR}.`);
    if (xc && xc.pressors.length) out.push(`Cardiac index fell below 1.5 L/min/m² at ${mins(xc.t)}, on ${names(xc.pressors)} and with MAP at ${val('map', xc.s.map)}. The vasopressor raises MAP through resistance, and this LV ejects a smaller stroke volume against it.`);
    out.push(...epiCoupling(f));
    const FLUID = 'An LV with a low Ees gains little stroke volume from more filling, so the added volume raises LA pressure';
    if (xl && xl.cryst && !xl.pressors.length) out.push(`Mean LA pressure passed 25 mmHg at ${mins(xl.t)}, after ${mL(xl.cryst)} of crystalloid. ${FLUID}.`);
    else if (!xl && f.cryst && !anyPressor(f) && !f.inotropes.length && up(f, 'lap', 1) && f.s.ci - f.s0.ci <= 0.2) out.push(`After ${mL(f.cryst)} of crystalloid ${went(f, 'lap')} and cardiac index is ${val('ci', f.s.ci)}, against ${num('ci', f.s0.ci)} at takeover. ${FLUID}.`);
    const alone = !f.inotropes.length && !anyPressor(f) && !f.cryst;
    if (alone && f.dilators.includes('nitroprusside') && up(f, 'ci', 0.2) && dn(f, 'map', 2)) out.push(`${cap(went(f, 'ci'))} on nitroprusside, as it lowers Ea, and ${went(f, 'map')}.`);
    if (alone && f.dilators.length === 1 && f.dilators[0] === 'nitroglycerin' && dn(f, 'lap', 2) && flat(f, 'ci', 0.2)) out.push(`${cap(went(f, 'lap'))} on nitroglycerin, with cardiac index at ${val('ci', f.s.ci)}. It moves blood into the capacitance veins, which lowers the filling pressure and adds little to forward flow.`);
    if (alone && !f.dilators.length && f.uf > 0 && dn(f, 'lap', 2) && flat(f, 'ci', 0.1)) out.push(`Fluid removal lowered mean LA pressure from ${num('lap', f.s0.lap)} to ${val('lap', f.s.lap)} and left cardiac index at ${val('ci', f.s.ci)}. The congestion is less, and the low flow has the same cause as before.`);
    out.push(...epiLactate(f));
    return out;
  },
  hemorrhage(f) {
    const out = [], xb = f.crossed.loss, at = CASE_BY.hemorrhage.unlock.at;
    if (xb) out.push(`Blood loss passed 1.5 L at ${mins(xb.t)}, ${mins(xb.t - at)} after hemostasis became possible.`);
    if (f.bleeding) out.push(`The bleeding is not controlled, and the loss has reached ${big(f.s.bled)} mL. ${f.t < at ? `Hemostasis is possible from ${mins(at)}.` : `Hemostasis has been possible since ${mins(at)}.`}${f.units || f.cryst ? ' Blood and fluid given before hemostasis replace volume that is still leaving.' : ''}`);
    if (anyPressor(f) && dn(f, 'ci', 0.3) && f.s.map >= 65) out.push(`MAP is ${val('map', f.s.map)} on ${pressorNames(f)}, while cardiac index is ${val('ci', f.s.ci)}, against ${num('ci', f.s0.ci)} at takeover. A vasopressor holds the pressure by raising resistance and does not replace the blood that was lost, so flow stays low until volume is given.`);
    if (f.units && !f.bleeding && f.s.ci >= 2.2) out.push(`${cap(count(f.units, 'unit'))} of red cells ${f.units === 1 ? 'stays' : 'stay'} in the circulation, so the stressed volume ${f.units === 1 ? 'it restores' : 'they restore'} is held. Cardiac index is ${val('ci', f.s.ci)} and hemoglobin is ${val('hb', f.s.hb)}.`);
    if (f.cryst && dn(f, 'hb', 0.5)) out.push(`Hemoglobin is ${val('hb', f.s.hb)}, against ${num('hb', f.s0.hb)} at takeover, after ${mL(f.cryst)} of crystalloid. Most of a crystalloid bolus leaves the vessels within half an hour, so its gain in stressed volume is not held, and what remains dilutes the red cells.`);
    if (!f.bleeding && !f.units && !anyPressor(f) && f.s.ci < f.s0.ci) out.push(`Bleeding was controlled at ${mins(f.controlled)}, after a total loss of ${big(f.s.bled)} mL. Cardiac index is ${val('ci', f.s.ci)}, against ${num('ci', f.s0.ci)} at takeover, as the blood lost has not been replaced and refill from the interstitium restores plasma volume slowly.`);
    return out;
  },
  peIschemia(f) {
    const out = [], perf = up(f, 'rv', 0.1) && up(f, 'ci', 0.3), P = anyPressor(f);
    if (P && perf && up(f, 'map', 10)) out.push(`${cap(went(f, 'map'))} on ${pressorNames(f)}, and RV Ees/Ea rose from ${num('rv', f.s0.rv)} to ${num('rv', f.s.rv)}. The higher aortic pressure restores the coronary perfusion of the RV, its Ees recovers, and ${went(f, 'ci')}.`);
    if (P && !perf && !f.inotropes.length && f.s.map < 65) out.push(`MAP is ${val('map', f.s.map)} on ${pressorNames(f)}. The aortic pressure is still too low to perfuse the RV, so RV Ees/Ea is ${num('rv', f.s.rv)} and cardiac index is ${val('ci', f.s.ci)}.`);
    if (!P && f.pulm.length && perf) out.push(`RV Ees/Ea rose from ${num('rv', f.s0.rv)} to ${num('rv', f.s.rv)} on ${names(f.pulm)}, as a lower pulmonary vascular resistance lowers the Ea the RV ejects against. ${cap(went(f, 'ci'))} and ${went(f, 'map')}. The size of this response is illustrative, as part of the resistance in a patient is fixed obstruction that a vasodilator cannot lower.`);
    if (f.cryst && !perf && up(f, 'cvp', 1)) out.push(`After ${mL(f.cryst)} of crystalloid ${went(f, 'cvp')} and cardiac index is ${val('ci', f.s.ci)}. The RV is already distended against a high pulmonary vascular resistance, so more volume raises its filling pressure and wall stress and adds no output.`);
    if (f.uf > 0 && !perf && dn(f, 'map', 2)) out.push(`${cap(went(f, 'map'))} during fluid removal. The RV has failed from ischemia, and removing volume lowers the venous return of a heart that already ejects little.`);
    if (f.inotropes.length && !perf) out.push(`MAP is ${val('map', f.s.map)} on ${names([...f.inotropes, ...f.pressors, ...(f.epi ? ['epinephrine'] : [])])}. An inodilator raises RV Ees and lowers the systemic vascular resistance, and the aortic pressure stays too low to perfuse the RV.`);
    if (f.s.map >= 65 && f.s.lac >= f.s0.lac) out.push(`Lactate is ${val('lac', f.s.lac)}, against ${num('lac', f.s0.lac)} at takeover. It rose while flow was low, and it clears over tens of minutes once flow is restored.`);
    return out;
  },
  septicCM(f) {
    const out = [], ne = f.rate('norepinephrine'), other = f.pressors.filter((x) => x !== 'norepinephrine');
    if (f.inotropes.length && dn(f, 'ea', 0.1) && up(f, 'scvo2', 2) && up(f, 'ci', 0.2)) out.push(`LV Ea/Ees fell from ${num('ea', f.s0.ea)} to ${num('ea', f.s.ea)} on ${names(f.inotropes)}, as the drug raises LV Ees. ${cap(went(f, 'ci'))}, so the tissues extract a smaller share of the oxygen delivered and ${went(f, 'scvo2')}.`);
    out.push(...milrinoneSlow(f));
    if ((ne > 0.1 + 1e-9 || other.length) && !f.inotropes.length && !f.epi && up(f, 'ea', 0.05) && dn(f, 'scvo2', 1) && dn(f, 'ci', 0.1)) out.push(`${cap(went(f, 'map'))} with more vasoconstriction, and ${went(f, 'scvo2')}. A higher Ea limits ejection from an LV with a low Ees, so ${went(f, 'ci')} and the tissues extract more of the oxygen delivered.`);
    if (ne < 0.1 - 1e-9 && !other.length && !f.inotropes.length && !f.epi && dn(f, 'ea', 0.05) && f.s.ea > 1.36) out.push(`LV Ea/Ees fell from ${num('ea', f.s0.ea)} to ${num('ea', f.s.ea)} with ${ne === 0 ? 'norepinephrine stopped' : 'less norepinephrine'}, as Ea is lower. LV Ees has not changed, so the ratio stays above 1.36${dn(f, 'map', 3) ? `, and ${went(f, 'map')}` : ''}.`);
    if (f.cryst && Math.abs(ne - 0.1) < 1e-9 && !other.length && !f.inotropes.length && !f.epi && flat(f, 'ea', 0.04) && flat(f, 'ci', 0.2)) out.push(`After ${mL(f.cryst)} of crystalloid LV Ea/Ees is ${num('ea', f.s.ea)} and cardiac index is ${val('ci', f.s.ci)}. More filling does not raise the Ees of the LV, and capillary leak moves most of each bolus out of the vessels.`);
    out.push(...epiCoupling(f), ...epiLactate(f));
    if (f.atGoal && !f.epi && f.s.lac >= f.s0.lac) out.push(`Lactate is ${val('lac', f.s.lac)} and has not fallen. ${SEPSIS_LAC}`);
    return out;
  },
};

// The review shown when a case ends: a verdict, the goal values at takeover and now, what the
// treatments did, and one sequence that reaches the goal.
export function review(g) {
  const f = facts(g), st = f.st, c = g.c;
  const unmet = st.goals.filter((x) => !x.met).map((x) => `${x.label} (now ${x.now})`);
  const crossedText = st.limits.filter((x) => x.at !== null).map((x) => `${x.label} at ${mins(x.at)}`);
  let head, text;
  if (g.end === 'solved') { head = 'Goals held'; text = `Every goal was met from ${mins(g.heldFrom)} and held for ${HOLD} minutes, with no limit crossed.`; }
  else if (g.end === 'recovered') { head = 'Goals held, after a limit was crossed'; text = `Every goal was met from ${mins(g.heldFrom)} and held for ${HOLD} minutes. Limit crossed on the way: ${list(crossedText)}.`; }
  else {
    head = g.end === 'time' ? 'Time is up' : `Stopped at ${mins(f.t)}`;
    text = st.atGoal ? `Every goal is met and has held for ${mins(st.held)} of the ${HOLD} the case asks for.` : `Not met: ${list(unmet)}.`;
    if (crossedText.length) text += ` Limit crossed: ${list(crossedText)}.`;
  }
  const keys = [...new Set([...c.goals, ...c.limits].map((x) => x.id).filter((k) => k in U))];
  for (const k of ['map', 'ci']) if (!keys.includes(k)) keys.push(k);
  const rows = keys.map((k) => [cap(U[k][0]), val(k, f.s0[k]), val(k, f.s[k])]);
  const points = POINTS[c.id](f);
  if (!points.length) points.push(g.events.length ? 'The treatments given moved the displayed values too little for a mechanism to be named.' : 'No treatment was given during the case.');
  return { head, text, good: g.end === 'solved', rows, points, path: c.ref.text(c.ref.end), t: f.t };
}

// Replay a list of [minute, treatment] pairs on a fresh case, as the tests and the reference paths do.
export function replay(id, plan, opt = {}) {
  const g = start(id), until = opt.until ?? BUDGET;
  for (let t = 0; t < until && !g.over; t++) {
    for (const [m, ev] of plan) if (m === t) apply(g, ev);
    if (!g.over) step(g, 1);
  }
  return g;
}
