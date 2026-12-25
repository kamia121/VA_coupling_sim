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
// The review does not infer what a treatment did from the course of the case. It replays the case
// without that treatment and compares the two patients at the same minute, so a direction is named
// for a treatment only when leaving that treatment out moves the value the other way.
import { createPatient, clonePatient, advance, settle, setDrug, give, setUF, action, volumeExhausted, unischemic } from './shockcore.js';
import { DRUGS, DRUG, FLUIDS } from './pharm.js';

export const BUDGET = 60; // simulated minutes the learner has
export const HOLD = 10;   // minutes every goal must stay met

// The values a goal, a limit or the review reads, rounded as the page rounds them.
export function shown(o, pt) {
  return {
    map: +o.map.toFixed(0), hr: +o.hr.toFixed(0), ci: +o.ci.toFixed(1), cvp: +o.cvp.toFixed(0), lap: +o.lap.toFixed(0),
    scvo2: +(o.svo2 * 100).toFixed(0), lac: +o.lac.toFixed(1), ea: +o.lvEaEes.toFixed(2), rv: +o.rvEesEa.toFixed(2),
    hb: +o.hb.toFixed(1), vti: +o.vti.toFixed(0), bled: Math.round(pt.bled), lvEes: +o.lvEes.toFixed(2), rvEes: +o.rvEes.toFixed(2),
  };
}

// name, unit, decimals
const U = {
  map: ['MAP', ' mmHg', 0], hr: ['heart rate', '/min', 0], ci: ['cardiac index', ' L/min/m²', 1], cvp: ['CVP', ' mmHg', 0],
  lap: ['mean LA pressure', ' mmHg', 0], scvo2: ['ScvO₂', '%', 0], lac: ['lactate', ' mmol/L', 1], ea: ['LV Ea/Ees', '', 2],
  rv: ['RV Ees/Ea', '', 2], hb: ['hemoglobin', ' g/dL', 1], vti: ['LVOT VTI', ' cm', 0], bled: ['blood loss', ' mL', 0],
  lvEes: ['LV Ees', ' mmHg/mL', 2], rvEes: ['RV Ees', ' mmHg/mL', 2],
};
const num = (k, v) => (k === 'bled' ? Math.round(v).toLocaleString('en-US') : v.toFixed(U[k][2]));
const val = (k, v) => `${num(k, v)}${U[k][1]}`;
const mL = (v) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)} L` : `${v} mL`);
const big = (v) => v.toLocaleString('en-US');
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const count = (n, word) => `${WORDS[n] ?? n} ${word}${n === 1 ? '' : 's'}`;
// The clock adds steps of 2.5 min, so a minute such as 22.5 can arrive as 22.499999999999996.
export const minute = (t) => Math.round(t + 1e-6);
const mins = (t) => `${minute(t)} min`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const names = (ids) => list(ids.map((id) => DRUG[id].name.toLowerCase()));

const G = {
  map: { id: 'map', label: 'MAP at least 65 mmHg', short: 'MAP ≥ 65', ok: (s) => s.map >= 65, now: (s) => val('map', s.map) },
  ci: { id: 'ci', label: 'Cardiac index at least 2.2 L/min/m²', short: 'CI ≥ 2.2', ok: (s) => s.ci >= 2.2, now: (s) => val('ci', s.ci) },
  scvo2: { id: 'scvo2', label: 'ScvO₂ at least 70%', short: 'ScvO₂ ≥ 70%', ok: (s) => s.scvo2 >= 70, now: (s) => val('scvo2', s.scvo2) },
  vti: { id: 'vti', label: 'LVOT VTI at least 18 cm', short: 'VTI ≥ 18', ok: (s) => s.vti >= 18, now: (s) => val('vti', s.vti) },
  ea: { id: 'ea', label: 'LV Ea/Ees no higher than 1.36', short: 'LV Ea/Ees ≤ 1.36', ok: (s) => s.ea <= 1.36, now: (s) => num('ea', s.ea) },
  drain: { id: 'drain', label: 'Pericardial fluid drained', short: 'Drained', ok: (s, g) => !!g.acts.drain, now: (s, g) => (g.acts.drain ? 'drained' : 'not drained'), miss: () => 'drainage of the pericardial fluid' },
  bleed: { id: 'bleed', label: 'Bleeding controlled', short: 'Bleeding controlled', ok: (s, g) => g.pt.bleed === 0, now: (s, g) => (g.pt.bleed ? `${g.pt.bleed} mL/min` : 'controlled'), miss: (s, g) => `control of the bleeding (now ${g.pt.bleed} mL/min)` },
  lac: { id: 'lac', label: 'Lactate lower than at takeover', short: 'Lactate lower', ok: (s, g) => s.lac < g.s0.lac, now: (s, g) => `${num('lac', s.lac)}, was ${num('lac', g.s0.lac)}`, miss: (s, g) => `lactate is not lower than at takeover (${num('lac', s.lac)} mmol/L, was ${num('lac', g.s0.lac)})` },
};
const L = {
  ci: { id: 'ci', label: 'Cardiac index below 1.5 L/min/m²', short: 'CI < 1.5', hit: (s) => s.ci < 1.5, now: (s) => val('ci', s.ci), k: 'ci', crossed: 'Cardiac index fell below 1.5 L/min/m²' },
  lap: { id: 'lap', label: 'Mean LA pressure above 25 mmHg', short: 'LAP > 25', hit: (s) => s.lap > 25, now: (s) => val('lap', s.lap), k: 'lap', crossed: 'Mean LA pressure rose above 25 mmHg' },
  map: { id: 'map', label: 'MAP below 65 mmHg', short: 'MAP < 65', hit: (s) => s.map < 65, now: (s) => val('map', s.map), k: 'map', crossed: 'MAP fell below 65 mmHg' },
  loss: { id: 'loss', label: 'Blood loss above 1.5 L', short: 'Loss > 1.5 L', hit: (s) => s.bled > 1500, now: (s) => `${big(s.bled)} mL`, k: 'bled', crossed: 'Blood loss passed 1.5 L' },
};

export const EFFUSION_RATE = 0.5;   // mL/min of blood entering the pericardium in the tamponade case
const run = (pt, minutes) => { for (let t = 0; t < minutes; t += 5) advance(pt, Math.min(5, minutes - t)); };

// The cases, in the order they are offered. `setup` builds the starting situation on the lab's
// patient of the same id. `unlock`: a bedside action that becomes possible `at` minutes after
// takeover. `ref`: one sequence of treatments that reaches the goal, with the values it ends at;
// the tests replay it, and the review quotes it.
export const CASES = [
  { id: 'vasoplegia', title: 'Septic shock with low arteriolar tone',
    // a lower arteriolar tone than the lab's vasoplegia patient, so that neither crystalloid nor red cells hold a MAP of 65 mmHg
    setup: (pt) => { pt.base.svr *= 0.75; run(pt, 5); },
    story: (s) => `A patient in septic shock has a MAP of ${val('map', s.map)} despite a cardiac index of ${val('ci', s.ci)}, with a heart rate of ${val('hr', s.hr)}. Arteriolar tone is low, and LV end-systolic elastance (Ees) is normal.`,
    goals: [G.map, G.ci], limits: [], watch: ['map', 'ci', 'hr'],
    ref: { plan: [[0, { k: 'drug', id: 'norepinephrine', rate: 0.1 }]], end: { map: 71, ci: 5.3 },
      text: (e) => `Norepinephrine at 0.1 µg/kg/min from takeover holds MAP at ${val('map', e.map)} with cardiac index at ${val('ci', e.ci)}.` } },
  { id: 'tamponade', title: 'Cardiac tamponade',
    // blood keeps entering the pericardium until it is drained, so a longer wait costs cardiac output
    setup: (pt) => { pt.pcdRate = EFFUSION_RATE; },
    unlock: { act: 'drain', at: 10, wait: 'Drainage is possible in', ready: 'Drainage is possible now.' },
    story: (s) => `A patient has cardiac tamponade from a hemopericardium that is still accumulating. MAP is ${val('map', s.map)}, cardiac index is ${val('ci', s.ci)}, CVP is ${val('cvp', s.cvp)} and the heart rate is ${val('hr', s.hr)}. The operator and the drainage set arrive in 10 minutes.`,
    drift: (g, at) => (g.acts.drain && g.acts.drain[0] <= at ? '' : `The hemopericardium had grown by ${Math.round(EFFUSION_RATE * at)} mL since takeover.`),
    goals: [G.drain, G.ci, G.map], limits: [L.ci, L.map], watch: ['map', 'ci', 'cvp', 'hr'],
    ref: { plan: [[10, { k: 'act', id: 'drain' }]], end: { map: 95, ci: 2.8 },
      text: (e) => `With nothing given during the wait, drainage at 10 min takes MAP to ${val('map', e.map)} and cardiac index to ${val('ci', e.ci)}.` } },
  { id: 'cardiogenic', title: 'Cardiogenic shock',
    story: (s) => `A patient with a large myocardial infarction has a cardiac index of ${val('ci', s.ci)}, a MAP of ${val('map', s.map)}, a mean LA pressure of ${val('lap', s.lap)} and a heart rate of ${val('hr', s.hr)}. Cardiac output is low, and the lungs are already congested.`,
    goals: [G.ci, G.map], limits: [L.lap, L.ci], watch: ['ci', 'map', 'lap', 'ea'],
    ref: { plan: [[0, { k: 'drug', id: 'dobutamine', rate: 5 }]], end: { ci: 2.5, lap: 20 },
      text: (e) => `Dobutamine at 5 µg/kg/min from takeover takes cardiac index to ${val('ci', e.ci)} and mean LA pressure to ${val('lap', e.lap)}.` } },
  { id: 'hemorrhage', title: 'Hemorrhagic shock',
    setup: (pt) => run(pt, 30),
    unlock: { act: 'control', at: 15, wait: 'Hemostasis is possible in', ready: 'Hemostasis is possible now.' },
    // the case ends when the stressed volume reaches the smallest value the lab simulates
    floor: true,
    story: (s) => `A previously healthy adult has been bleeding at 30 mL/min for 30 minutes after an injury and has lost ${big(s.bled)} mL. MAP is ${val('map', s.map)} and the heart rate is ${val('hr', s.hr)}, as the baroreflex holds MAP while cardiac output falls. Cardiac index is ${val('ci', s.ci)}, and the LVOT velocity-time integral (VTI), an echocardiographic surrogate for stroke volume, is ${val('vti', s.vti)}. The bleeding continues until hemostasis, which becomes possible in 15 minutes.`,
    goals: [G.bleed, G.map, G.ci, G.vti], limits: [L.loss, L.ci], watch: ['map', 'ci', 'vti', 'hb', 'bled'],
    ref: { plan: [[0, { k: 'give', kind: 'blood' }], [0, { k: 'give', kind: 'blood' }], [15, { k: 'act', id: 'control' }]], end: { map: 90, ci: 2.7, vti: 19, hb: 14.0, bled: 1350 },
      text: (e) => `Two units of red cells from takeover and hemostasis at 15 min leave LVOT VTI at ${val('vti', e.vti)}, cardiac index at ${val('ci', e.ci)} and hemoglobin at ${val('hb', e.hb)}, with a total loss of ${big(e.bled)} mL.` } },
  { id: 'peIschemia', title: 'Pulmonary embolism with RV ischemia',
    story: (s) => `A patient who collapsed 30 minutes ago with a large pulmonary embolism has a MAP of ${val('map', s.map)}, a cardiac index of ${val('ci', s.ci)}, a CVP of ${val('cvp', s.cvp)}, a heart rate of ${val('hr', s.hr)} and a lactate of ${val('lac', s.lac)}. The RV is ischemic, as aortic pressure is low while RV wall stress is high. The circulation has to be supported while reperfusion is arranged, and lactate rises for as long as cardiac output stays this low.`,
    goals: [G.map, G.lac], limits: [], watch: ['map', 'ci', 'rv', 'cvp'],
    ref: { plan: [[0, { k: 'drug', id: 'norepinephrine', rate: 0.1 }]], end: { map: 87, ci: 1.7, rv: 0.34 },
      text: (e) => `Norepinephrine at 0.1 µg/kg/min from takeover takes MAP to ${val('map', e.map)}, RV Ees/Ea to ${num('rv', e.rv)} and cardiac index to ${val('ci', e.ci)}.` } },
  { id: 'septicCM', title: 'Septic shock with a depressed LV',
    setup: (pt) => { setDrug(pt, 'norepinephrine', 0.1); run(pt, 30); },
    running: ['Norepinephrine 0.1 µg/kg/min, started 30 min before takeover'],
    story: (s) => `A patient with septic shock and myocardial depression has received norepinephrine at 0.1 µg/kg/min for 30 minutes. MAP is ${val('map', s.map)} and cardiac index is ${val('ci', s.ci)}, while ScvO₂ is ${val('scvo2', s.scvo2)}, lactate is ${val('lac', s.lac)} and LV Ea/Ees is ${num('ea', s.ea)}. LV Ees is low for the arterial load (Ea) that the ventricle ejects against.`,
    goals: [G.map, G.scvo2, G.ea], limits: [], watch: ['map', 'ci', 'scvo2', 'ea'],
    ref: { plan: [[0, { k: 'drug', id: 'dobutamine', rate: 5 }]], end: { map: 87, scvo2: 74, ea: 1.14 },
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
  const g = { c, pt, pt0: clonePatient(pt), s0: shown(pt.out, pt), crossed: {}, heldFrom: null, over: false, end: null, events: [],
    fluid: { crystalloid: 0, blood: 0 }, acts: {}, removed0: pt.removed, trace: [snap(pt)] };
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
  g.trace.push(snap(g.pt));          // the patient as displayed at this minute, which the review quotes
  for (const l of g.c.limits) if (!(l.id in g.crossed) && l.hit(s, g)) g.crossed[l.id] = { t, s, ...treatments(g) };
  const at = g.c.goals.every((x) => x.ok(s, g));
  if (!at) g.heldFrom = null; else if (g.heldFrom === null) g.heldFrom = t;
  if (g.c.floor && volumeExhausted(g.pt)) { g.over = true; g.end = 'lost'; }
  else if (at && t - g.heldFrom >= HOLD - 1e-9) { g.over = true; g.end = Object.keys(g.crossed).length ? 'recovered' : 'solved'; }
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
  if (ev.k === 'drug') { const was = pt.drugs[ev.id]?.rate; setDrug(pt, ev.id, ev.rate); if (pt.drugs[ev.id]?.rate === was) return true; ev = { ...ev, rate: pt.drugs[ev.id].rate }; }
  else if (ev.k === 'give') { give(pt, ev.kind); g.fluid[ev.kind]++; }
  else if (ev.k === 'uf') { const was = pt.ufRate; setUF(pt, ev.v); if (pt.ufRate === was) return true; ev = { ...ev, v: pt.ufRate }; }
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
    unlock: u ? { act: u.act, wait: u.at - t > 1e-9 ? u.at - t : 0, done: !!g.acts[u.act], text: u } : null };
}

// ---------- review ----------
// A treatment is everything given of one kind: one drug, crystalloid, red cells, fluid removal, or a
// bedside action. `events` are its entries in g.events, in order.
const keyOf = (e) => (e.k === 'drug' ? `drug:${e.id}` : e.k === 'give' ? `give:${e.kind}` : e.k === 'uf' ? 'uf' : `act:${e.id}`);
const dose = (v) => String(+v.toFixed(3));
function treatmentsGiven(g) {
  const by = new Map();
  for (const e of g.events) { const k = keyOf(e); if (!by.has(k)) by.set(k, []); by.get(k).push(e); }
  return [...by].map(([key, events]) => {
    const e0 = events[0], at = (e) => mins(e.t), t = { key, events, from: e0.t };
    if (e0.k === 'drug') {
      const d = DRUG[e0.id], name = d.name.toLowerCase(), r0 = g.pt0.drugs[e0.id].rate, last = events[events.length - 1].rate;
      Object.assign(t, { id: e0.id, r0, last, dir: Math.sign((events.reduce((a, e) => Math.max(a, e.rate), 0) || 0) - r0) || -1,
        label: `${d.name} ${events.map((e) => (e.rate ? `${dose(e.rate)} ${d.unit} from ${at(e)}` : `stopped at ${at(e)}`)).join(', ')}`,
        ...(r0 > 0 ? { with: last === r0 ? `with ${name} returned to ${dose(r0)} ${d.unit}` : last ? `with ${name} at ${dose(last)} ${d.unit}` : `with ${name} stopped`, without: `with it left at ${dose(r0)} ${d.unit}`, lacking: `with ${name} left at ${dose(r0)} ${d.unit}`, row: `${d.name} left at ${dose(r0)}` }
          : { with: `with the ${name}`, without: 'without it', lacking: `without the ${name}`, row: `Without ${name}` }) });
    } else if (e0.k === 'give') {
      const f = FLUIDS[e0.kind], n = events.length, blood = e0.kind === 'blood';
      const times = [...new Set(events.map((e) => minute(e.t)))];
      Object.assign(t, { kind: e0.kind, n, label: `${blood ? `Red cells, ${count(n, 'unit')}` : `Crystalloid, ${mL(n * f.vol)}`}, started at ${list(times.map(String))} min`,
        ...(blood ? { with: 'with the red cells', without: 'without them', lacking: 'without the red cells', row: 'Without red cells' }
          : { with: 'with the crystalloid', without: 'without it', lacking: 'without the crystalloid', row: 'Without crystalloid' }) });
    } else if (e0.k === 'uf') {
      Object.assign(t, { label: `Fluid removal ${events.map((e) => (e.v ? `at ${big(e.v)} mL/h from ${at(e)}` : `stopped at ${at(e)}`)).join(', ')}`, with: 'with the fluid removal', without: 'without it', lacking: 'without the fluid removal', row: 'Without fluid removal' });
    } else {
      Object.assign(t, e0.id === 'drain' ? { label: `Pericardial drainage at ${at(e0)}`, with: 'with drainage', without: 'without it', lacking: 'without drainage', row: 'Without drainage' }
        : { label: `Hemostasis at ${at(e0)}`, with: 'with hemostasis', without: 'without it', lacking: 'without hemostasis', row: 'Without hemostasis' });
    }
    return t;
  });
}

// One patient as the comparison reads it: the engine's output, the values as displayed, and the
// resistance after the baroreflex.
const snap = (pt) => ({ raw: pt.out, s: shown(pt.out, pt), t: pt.t, bled: pt.bled, svr: pt.r.eff.svr, vs: pt.q.vStressed, floor: volumeExhausted(pt), tamp: pt.pcdRate > 0, fixed: pt.base.pvrFixed || 0, pvr: pt.q.pvr, q: pt.q,
  ce: Object.fromEntries(Object.entries(pt.drugs).map(([k, v]) => [k, v.ce])), rate: Object.fromEntries(Object.entries(pt.drugs).map(([k, v]) => [k, v.rate])),
  left: Object.fromEntries(['crystalloid', 'blood'].map((kind) => [kind, pt.boluses.filter((x) => x.kind === kind).reduce((sum, x) => sum + x.left, 0)])) });

// The same case replayed from takeover with some treatments left out, read at the given minutes.
// Only the drug levels, the volumes and the clock are stepped between the reads, and the circulation
// is solved once at each read, which gives the values of a run solved every minute (see `advance`).
// Lactate integrates the whole course, so it is not read here.
function replayWithout(g, drop, times) {
  const pt = clonePatient(g.pt0), evs = g.events.filter((e) => !drop(e)), out = [];
  let i = 0;
  for (const T of times) {
    for (; i < evs.length && evs[i].t <= T + 1e-9; i++) {
      const e = evs[i];
      advance(pt, Math.max(0, e.t - pt.t), false);
      if (e.k === 'drug') setDrug(pt, e.id, e.rate); else if (e.k === 'give') give(pt, e.kind); else if (e.k === 'uf') setUF(pt, e.v); else action(pt, e.id);
    }
    advance(pt, Math.max(0, T - pt.t), false);
    settle(pt);
    out.push(snap(pt));
  }
  return out;
}

// Smallest difference between the patients with and without a treatment that the review calls a
// direction. The displayed values are quoted whenever they differ; a mechanism is named only for a
// difference of at least this size.
const TH = { map: 3, hr: 3, ci: 0.1, cvp: 1.5, lap: 1.5, scvo2: 2, ea: 0.08, rv: 0.05, hb: 0.3, vti: 1, bled: 50 };
const RAW = { map: (o) => o.map, hr: (o) => o.hr, ci: (o) => o.ci, cvp: (o) => o.cvp, lap: (o) => o.lap, scvo2: (o) => o.svo2 * 100, ea: (o) => o.lvEaEes, rv: (o) => o.rvEesEa, hb: (o) => o.hb, vti: (o) => o.vti };
const rawOf = (k, x) => (k === 'bled' ? x.bled : RAW[k](x.raw));
// +1 when the value is higher with the treatment than without it, −1 when lower, 0 when the same.
function effect(k, a, b) {
  const x = rawOf(k, a), y = rawOf(k, b);
  return a.s[k] === b.s[k] || Math.abs(x - y) < TH[k] ? 0 : Math.sign(x - y);
}
// The determinants behind those values, with (a) and without (b) the treatment: stroke volume, heart
// rate, systemic vascular resistance, LV arterial elastance (Ea), LV and RV Ees, and the share of
// RV Ees that ischemia leaves (1 when there is none).
function determinants(a, b) {
  const rel = (x, y) => (x - y) / Math.abs(y), dir = (d, th) => (d >= th ? 1 : d <= -th ? -1 : 0), ea = (o) => o.lvEaEes * o.lvEes;
  const byRate = Math.abs(rel(a.raw.hr, b.raw.hr)) >= 0.6 * Math.abs(rel(a.raw.ci, b.raw.ci));   // the heart rate carries most of the difference in cardiac index
  return {
    byRate, relSv: rel(a.raw.sv, b.raw.sv), relHr: rel(a.raw.hr, b.raw.hr), relCvp: rel(a.raw.cvp, b.raw.cvp), sv: dir(rel(a.raw.sv, b.raw.sv), 0.03), hr: dir(a.raw.hr - b.raw.hr, 3), svr: dir(rel(a.svr, b.svr), 0.05), ea: dir(rel(ea(a.raw), ea(b.raw)), 0.05),
    lvEes: dir(rel(a.raw.lvEes, b.raw.lvEes), 0.05), rvEes: dir(rel(a.raw.rvEes, b.raw.rvEes), 0.05), isch: dir(a.raw.ischR - b.raw.ischR, 0.03),
    ischL: dir(a.raw.ischL - b.raw.ischL, 0.03), vs: dir(rel(a.vs, b.vs), 0.02), pvr: dir(rel(a.pvr, b.pvr), 0.03), relPvr: rel(a.pvr, b.pvr),
  };
}

const FILL = {
  cardiogenic: 'An LV with a low Ees gains less than a tenth in stroke volume from more filling, and the added volume raises the mean LA pressure',
  tamponade: 'The pericardial fluid limits filling, so the added volume raises the CVP in a larger proportion than the stroke volume',
  peIschemia: 'The RV is already distended against a high pulmonary vascular resistance, so the added volume raises the CVP in a larger proportion than the stroke volume',
};
const LOAD = {
  cardiogenic: 'An LV with a low Ees ejects a smaller stroke volume against the higher Ea',
  septicCM: 'An LV with a low Ees ejects a smaller stroke volume against the higher Ea',
  tamponade: 'A heart whose filling is limited by pericardial fluid ejects a smaller stroke volume against the higher Ea',
};
// What a drug acts on at its level in the snapshot `a`, from its targets in pharm.js.
function drugActs(t, a) {
  const d = DRUG[t.id], fx = d.fx, ce = t.dir < 0 ? t.r0 : a.ce[t.id], E = ce / (d.ec50 + ce), sg = t.dir < 0 ? -1 : 1;
  // the sentence lists the actions at the steady state of the highest rate given, so that it does not change with the minute read
  const top = t.dir < 0 ? t.r0 : t.events.reduce((m, e) => Math.max(m, e.rate), 0), S = top / (d.ec50 + top);
  // a drug changes only the share of the pulmonary vascular resistance that is not fixed obstruction
  const pvr = (fx.pvr || 0) * (1 - (a.fixed || 0));
  const raises = [], lowers = [], say = [], put = (v, what) => (v * sg > 0 ? raises : lowers).push(what);
  if (Math.abs((fx.svr || 0) * S) >= 0.04) put(fx.svr, 'the systemic vascular resistance');
  if (Math.abs((fx.ees || 0) * S) >= 0.04) put(fx.ees, 'LV and RV Ees');
  if (Math.abs((fx.hr || 0) * S) >= 0.04) put(fx.hr, 'the heart rate');
  if (Math.abs(pvr * S) >= 0.04) put(pvr, 'the pulmonary vascular resistance');
  if (raises.length) say.push(`raises ${list(raises)}`);
  if (lowers.length) say.push(`lowers ${list(lowers)}`);
  const vol = (fx.vol || 0) * E * sg, volS = (fx.vol || 0) * S * sg;
  if (Math.abs(volS) >= 40) say.push(volS > 0 ? 'shifts blood from unstressed to stressed volume' : 'shifts blood from stressed to unstressed volume');
  const who = t.dir < 0 ? `${t.last === 0 ? 'Stopping' : 'Reducing'} ${d.name.toLowerCase()}` : `By its direct action ${d.name.toLowerCase()}`;
  return { text: say.length ? `${who} ${list(say)}.` : '', vol, svr: (fx.svr || 0) * sg, ees: (fx.ees || 0) * sg, hr: (fx.hr || 0) * sg, pvr: Math.abs(pvr * E) >= 0.04 ? pvr * sg : 0 };
}

// A comparison patient is solved once at the minute read, and the patient as played at every tick,
// so the two can differ by a unit of the last digit of a ratio. A smaller difference is not quoted.
const FINE = { ea: 0.02, rv: 0.02 };
// The displayed values with (a) and without (b) a treatment at one minute. The differences large
// enough to carry a direction are quoted, or else every value that differs on the display. `pairs`
// lists what the sentence quotes, for the tests.
function values(t, a, b, f) {
  if (a.floor) return { pairs: [], text: `At ${mins(a.t)} the stressed volume has fallen to the smallest value the simulator represents ${t.with} and ${b.floor ? '' : 'not '}${t.without}, so no values are compared.` };
  if (b.floor) return { pairs: [], text: `${cap(t.lacking)} the blood loss is ${big(Math.round(b.bled))} mL at ${mins(a.t)} and the stressed volume has fallen to the smallest value the simulator represents, so no values are compared.` };
  const keys = [...new Set([...f.judged, ...f.watch, 'map', 'ci'])].filter((k) => a.s[k] !== b.s[k] && Math.abs(rawOf(k, a) - rawOf(k, b)) >= (FINE[k] || 0));
  const clear = keys.filter((k) => effect(k, a, b)), moved = (clear.length ? clear : keys).slice(0, 4), same = [...new Set([...f.judged, 'map', 'ci'])];
  const pairs = (moved.length ? moved : same).map((k) => ({ k, with: a.s[k], without: b.s[k], raw: rawOf(k, b) }));
  return { pairs, text: moved.length
    ? `At ${mins(a.t)} ${list(moved.map((k, i) => (i ? `${U[k][0]} is ${num(k, a.s[k])} against ${val(k, b.s[k])}` : `${U[k][0]} is ${val(k, a.s[k])} ${t.with} and ${val(k, b.s[k])} ${t.without}`)))}.`
    : `At ${mins(a.t)} ${list(same.map((k) => U[k][0]))} ${same.length > 1 ? 'are' : 'is'} the same ${t.with} as ${t.without}.` };
}

// The mechanisms that the determinants support for the difference a treatment makes at one minute,
// between the patient with it (a) and without it (b). Each sentence is printed only when the
// quantities it names differ in the direction it states.
function mechanism(t, a, b, f, brief = false) {
  if (a.floor || b.floor) return [];
  const E = (k) => effect(k, a, b), D = determinants(a, b), id = f.id, pe = id === 'peIschemia', ci = E('ci'), lines = [];
  // the sentences on pericardial fluid hold only while neither patient has been drained
  const own = id !== 'tamponade' || (a.tamp && b.tamp);
  // heart rate and stroke volume as numbers, as neither is in every table
  const rate = `the heart rate is ${val('hr', a.s.hr)} against ${val('hr', b.s.hr)}`, pct = Math.round(100 * Math.abs(D.relSv));
  const stroke = pct < 1 ? 'stroke volume is unchanged' : `stroke volume is ${pct}% ${D.relSv > 0 ? 'larger' : 'smaller'}`;
  const rateLeads = ci > 0 && D.hr > 0 && D.relHr > D.relSv;       // the heart rate carries more of a higher cardiac index than the stroke volume
  const share = a.fixed === 0.5 ? 'half' : `${Math.round(a.fixed * 100)}%`;
  // ischemia of either ventricle sets its Ees, so it is named first
  const ischemia = () => {
    const worse = (v, x) => (x < 0.97 ? `In the simulator ${v} ischemia is worse ${t.with}, and ${v} Ees is lower.` : `In the simulator the ${v} is ischemic ${t.with}, as ${v} oxygen demand exceeds coronary supply, and ${v} Ees is lower.`);
    const less = (v, x) => (x < 0.97 ? `In the simulator ${v} ischemia is less severe ${t.with}, and ${v} Ees is higher.` : `In the simulator the ${v} is ischemic ${t.without} and not ${t.with}, and ${v} Ees is higher.`);
    // The rule lowers Ees while demand exceeds supply, to no less than 30% of its value without ischemia,
    // so a ventricle can be ischemic with a treatment and still have an Ees no lower than without it. The
    // reduction in Ees attributable to ischemia is then quoted against the Ees the ventricle would have
    // under the same treatment in the absence of ischemia, as the Ees of the two patients does not show it.
    // The review calls a ventricle ischemic when its factor is below 0.97. The rule itself compares supply with
    // demand, and a factor between 0.97 and 1 (0.99 after three vasodilator doses in the Simulator) is not named.
    const cut = (x) => Math.round(100 * (1 - x));
    const partial = (v, x, y, higher) => (x < 0.97 && y >= 0.97 ? `In the simulator the ${v} is ischemic ${t.with}, as ${v} oxygen demand exceeds coronary supply. Ischemia leaves ${v} Ees ${cut(x)}% below its value under the same treatment without ischemia.${higher ? ` ${v} Ees is still higher than it is ${t.lacking}.` : ''}`
      : x >= 0.97 ? `In the simulator the ${v} is ischemic ${t.without} and not ${t.with}.`
        : `In the simulator ischemia reduces ${v} Ees by ${cut(x)}% ${t.with} and by ${cut(y)}% ${t.without}. Each percentage is relative to ${v} Ees in that condition without ischemia.`);
    if (D.ischL < 0 && D.lvEes < 0) lines.push(worse('LV', b.raw.ischL));
    else if (D.ischL > 0 && D.lvEes > 0) lines.push(less('LV', a.raw.ischL));
    else if (D.ischL) lines.push(partial('LV', a.raw.ischL, b.raw.ischL, D.lvEes > 0));
    if (!pe && D.isch < 0 && D.rvEes < 0) lines.push(worse('RV', b.raw.ischR));
    else if (!pe && D.isch > 0 && D.rvEes > 0) lines.push(less('RV', a.raw.ischR));
    else if (!pe && D.isch) lines.push(partial('RV', a.raw.ischR, b.raw.ischR, D.rvEes > 0));
  };
  // The RV in pulmonary embolism. When a treatment makes the RV ischemic or reverses its ischemia, the two
  // patients are solved with the ischemia rule off and the review gives what the treatment does to the
  // oxygen demand and the coronary supply of the RV before any ischemia. A cause is not read from the
  // pressures of the two patients, as those already include what the ischemia did. `d` is the direct
  // action of a drug; the aortic pressure is named only when the drug acts on the systemic resistance and
  // the supply carries more of the difference than the demand.
  const change = (x) => { const n = Math.round(100 * Math.abs(x)); return n < 1 ? 'unchanged' : `${n}% ${x > 0 ? 'higher' : 'lower'}`; };
  const rvIschemia = (d) => {
    const up = D.isch > 0 && D.rvEes > 0, down = D.isch < 0 && D.rvEes < 0;
    if (!pe || (!up && !down)) return false;
    if ((up ? b : a).raw.ischR >= 0.97 || (up ? a : b).raw.ischR < 0.97) {
      lines.push(`In the simulator RV ischemia is ${up ? 'less severe' : 'worse'} ${t.with}, and RV Ees is ${up ? 'higher' : 'lower'}.`);
      return true;
    }
    const x = unischemic(a.q), y = unischemic(b.q), dem = x.dR / y.dR - 1, sup = x.sR / y.sR - 1, bySupply = Math.abs(sup) >= Math.abs(dem);
    if (up) lines.push(`In the simulator the RV is ischemic ${t.lacking} and not ${t.without.replace(/^without/, 'with')}${d && d.svr > 0 && sup >= 0.05 && bySupply && x.map > y.map ? ', as the higher aortic pressure raises the coronary perfusion of the RV' : ''}, and RV Ees is higher.`);
    else lines.push(`In the simulator the RV is ischemic ${t.with} and not ${t.without}${d && d.svr < 0 && sup <= -0.05 && bySupply && x.map < y.map ? ', as the lower aortic pressure lowers the coronary perfusion of the RV' : ''}, and RV Ees is lower.`);
    // the balance of the patient with the treatment, which the outcome implies and the solve confirms
    const tips = up ? x.sR >= x.dR && y.sR < y.dR : x.sR < x.dR && y.sR >= y.dR;
    if (change(dem) !== 'unchanged' || change(sup) !== 'unchanged') lines.push(`Before any ischemia, the oxygen demand of the RV is ${change(dem)} ${t.with} and its coronary supply is ${change(sup)}${tips ? `, so ${up ? 'supply exceeds demand' : 'demand exceeds supply'}` : ''}.`);
    return true;
  };
  const oxygen = () => {
    const sat = E('scvo2'), hb = E('hb'), hi = sat > 0 ? 'higher' : 'lower';
    if (brief || !f.watch.includes('scvo2') || !sat) return;
    if (hb === sat) lines.push(`With a ${hi} hemoglobin${ci === sat ? ` and a ${hi} cardiac output` : ''} the tissues extract a ${sat > 0 ? 'smaller' : 'larger'} share of the oxygen delivered.`);
    else if (ci === sat) lines.push(`With a ${hi} cardiac output the tissues extract a ${sat > 0 ? 'smaller' : 'larger'} share of the oxygen delivered.`);
  };
  if (t.id) {
    const d = drugActs(t, a);
    if (d.svr > 0 && D.svr > 0 && E('map') > 0) lines.push(`MAP is higher because the systemic vascular resistance ${ci > 0 ? 'and the cardiac index are higher' : ci < 0 ? 'is higher, although cardiac index is lower' : 'is higher'}.`);
    if (d.svr < 0 && D.svr < 0 && E('map') < 0) lines.push(`MAP is lower because the systemic vascular resistance ${ci > 0 ? 'is lower, although cardiac index is higher' : ci < 0 ? 'and the cardiac index are lower' : 'is lower'}.`);
    ischemia();
    if (!rvIschemia(d) && pe && d.svr > 0 && E('map') > 0 && a.raw.ischR < 0.97) lines.push('The RV is still ischemic at this aortic pressure.');
    // stroke volume and heart rate behind a difference in cardiac index
    if (!pe && D.sv < 0 && d.svr > 0 && D.svr > 0 && D.ea > 0) lines.push(`${(own && LOAD[id]) || 'The LV ejects a smaller stroke volume against the higher Ea'}${E('lap') > 0 ? ', and the mean LA pressure is higher' : ''}.`);
    else if (D.sv < 0 && d.vol <= -100 && d.svr <= 0 && a.vs < b.vs && !(pe && D.isch) && !D.ischL) lines.push('Venous return and stroke volume are lower with the smaller stressed volume.');
    else if (D.sv < 0 && D.lvEes < 0 && (d.ees < 0 || D.ischL < 0)) lines.push('The LV ejects a smaller stroke volume with the lower Ees.');
    else if (ci < 0 && D.hr < 0 && D.byRate && D.sv >= 0 && d.hr >= 0 && E('map') > 0) lines.push(`Cardiac index is lower because the baroreflex slows the heart rate at the higher MAP (${num('hr', a.s.hr)} against ${val('hr', b.s.hr)}), and ${stroke}.`);
    if (pe && D.sv > 0 && d.ees > 0 && D.rvEes > 0 && !D.isch) lines.push('With a higher RV Ees the RV ejects a larger stroke volume against the pulmonary vascular resistance.');
    else if (!pe && D.sv > 0 && rateLeads) lines.push(`Cardiac index is higher because ${rate}, and ${d.ees > 0 && D.lvEes > 0 ? `with a higher LV Ees the ${stroke}` : stroke}.`);
    else if (!pe && D.sv > 0 && d.ees > 0 && D.lvEes > 0) lines.push(`With a higher LV Ees the LV ejects a larger stroke volume${E('lap') < 0 ? ' and fills at a lower mean LA pressure' : ''}.`);
    else if (!pe && D.sv > 0 && d.svr < 0 && D.svr < 0 && D.ea < 0) lines.push('The LV ejects a larger stroke volume against the lower Ea.');
    else if (!pe && !D.sv && d.svr > 0 && d.ees > 0 && D.ea > 0 && D.lvEes > 0) lines.push(ci > 0 && D.hr > 0 && D.byRate ? `The higher LV Ees is offset by the higher Ea, so stroke volume changes by less than 3%, and cardiac index is higher because ${rate}.` : 'The higher LV Ees is offset by the higher Ea, and stroke volume changes by less than 3%.');
    else if (ci < 0 && d.hr < 0 && D.hr < 0 && D.byRate && D.sv >= 0) lines.push(`Cardiac index is lower because ${rate}, and ${stroke}.`);
    else if (ci > 0 && D.hr > 0 && D.byRate && D.sv <= 0) lines.push(`Cardiac index is higher because ${rate}, and ${stroke}.`);
    if (!D.sv && d.vol <= -100 && !d.ees && E('lap') < 0) lines.push('With a smaller stressed volume the LV fills at a lower mean LA pressure, and stroke volume changes by less than 3%.');
    if (d.pvr < 0 && !d.ees && d.svr >= 0 && E('rv') > 0) lines.push(`The RV ejects against a lower pulmonary vascular resistance.${a.fixed ? ` In the simulator ${share} of the resistance is fixed obstruction that a vasodilator does not lower, and that share is illustrative.` : ''}`);
    // a pulmonary vasodilator that leaves the RV ischemic: the fixed share is why the resistance falls so little
    else if (a.fixed && CLASS.pulm.includes(t.id) && d.pvr < 0 && D.pvr < 0 && a.raw.ischR < 0.97 && b.raw.ischR < 0.97) lines.push(`In the simulator ${share} of the pulmonary vascular resistance is fixed obstruction that a vasodilator does not lower, so the resistance is ${Math.round(-100 * D.relPvr)}% lower ${t.with} and the RV is still ischemic. The fixed share is illustrative.`);
    oxygen();
    if (id === 'septicCM' && t.id === 'norepinephrine' && t.dir < 0 && E('ea') < 0 && a.s.ea > 1.36 && D.lvEes <= 0) lines.push(`Ea is lower with the lower resistance and LV Ees is no higher, so LV Ea/Ees is ${num('ea', a.s.ea)} and stays above 1.36.`);
  } else if (t.kind) {
    ischemia();
    rvIschemia();
    // the case's own sentence is printed only when the run bears out what it says of stroke volume
    const fits = { cardiogenic: E('lap') > 0 && D.relSv < 0.1 && D.relSv >= 0.005, tamponade: own && E('cvp') > 0 && D.relCvp > D.relSv, peIschemia: a.s.cvp > b.s.cvp && D.relCvp > D.relSv }[id];
    if (fits) lines.push(`${FILL[id]}.`);
    else if (D.sv > 0 && a.vs > b.vs) lines.push('Venous return and stroke volume are higher with the larger stressed volume.');
    else if (D.sv <= 0 && (E('lap') > 0 || E('cvp') > 0)) lines.push('The added volume raises the filling pressures without a larger stroke volume.');
    oxygen();
    if (!brief && t.kind === 'crystalloid' && E('hb') < 0) lines.push('The crystalloid that stays in the vessels dilutes the red cells.');
  } else if (t.key === 'uf') {
    ischemia();
    if (rvIschemia()) { /* the ischemia sets the stroke volume */ }
    else if (D.sv < 0 && a.vs < b.vs) lines.push('Venous return and stroke volume are lower with the smaller stressed volume.');
    else if (!D.sv && (E('lap') < 0 || E('cvp') < 0)) lines.push('The filling pressures are lower, and stroke volume changes by less than 3%.');
    oxygen();
  } else if (t.key === 'act:control') {
    ischemia();
    if (D.sv > 0 && a.vs > b.vs) lines.push('Venous return and stroke volume are higher with the larger stressed volume.');
  } else ischemia();
  return lines;
}

// The mechanism sentences that concern the quantity of a limit. One of these is given again when the
// same treatment crosses a second limit; any other sentence is given once for each treatment.
const ABOUT = { ci: /stroke volume|heart rate|[Vv]enous return/, lap: /LA pressure/, map: /MAP is/, cvp: /CVP|filling pressure/ };
// A sentence that states a change away from the limit does not explain why the limit was crossed.
const OPPOSES = { ci: /larger stroke volume|ardiac index is higher|stroke volume are higher/, map: /MAP is higher|larger stroke volume|ardiac index is higher|stroke volume are higher/, lap: /lower mean LA pressure|filling pressures are lower/ };

// One treatment in the review: what it is, what it acts on, the displayed values with and without
// it at the end of the run, and the mechanisms for the differences. `pairs` and `claims` list the
// values and the mechanisms the lines state, each with its minute, for the tests.
function explain(t, f) {
  const a = f.now, b = t.cf, lines = [], pairs = [], claims = [];
  const at = (x, y, also, tag) => {      // the values and the mechanisms at one minute
    const v = values(t, x, y, f), m = mechanism(t, x, y, f).filter((line) => !lines.includes(line));
    if (tag && !v.pairs.some((q) => q.with !== q.without)) return;
    for (const minute of [x.t, ...(also ? [also] : [])]) pairs.push(...v.pairs.map((q) => ({ key: t.key, at: minute, ...q })));
    claims.push(...m.map((text) => ({ key: t.key, at: x.t, text })));
    lines.push(also ? v.text.replace(/^At \d+ min /, `At ${mins(also)} and at ${mins(x.t)} `) : tag ? v.text.replace(/^At (\d+ min) /, `At $1, ${tag}, `) : v.text, ...m);
  };
  // in tamponade a treatment started before drainage is read at the last minute before it as well
  const pre = () => { if (t.pre && !t.pre.a.floor && !t.pre.b.floor) at(t.pre.a, t.pre.b, null, 'before drainage'); };
  if (t.id) {
    const d = drugActs(t, a);
    if (d.text) lines.push(d.text);
    pre();
    at(a, b);
    if (t.id === 'milrinone' && a.rate.milrinone > 0 && a.ce.milrinone < 0.9 * a.rate.milrinone) lines.push(`Milrinone has a half-life of about 2 hours, so its effect is still building at ${mins(a.t)}.`);
    // lactate is the sum of the parts that each production term makes, so the β2 part is exact
    if (t.id === 'epinephrine' && +a.raw.lacB2.toFixed(1) >= 0.1) lines.push(`Epinephrine stimulates aerobic lactate production through β₂-adrenergic receptors, and that production does not depend on oxygen delivery. It accounts for ${val('lac', +a.raw.lacB2.toFixed(1))} of the lactate of ${val('lac', f.s.lac)} at ${mins(a.t)}.`);
  } else if (t.kind) {
    const blood = t.kind === 'blood', left = a.left[t.kind], rest = (v) => v.replace(/^At \d+ min /, '');
    lines.push(blood ? 'Red cells stay in the vessels, so the stressed volume they add is held.'
      : f.sepsis ? 'With the capillary leak of sepsis, about a tenth of a crystalloid bolus is still in the vessels 20 minutes after the infusion ends.'
        : 'About a fifth of a crystalloid bolus is still in the vessels half an hour after the infusion ends.');
    if (left >= 1) lines.push(`At ${mins(a.t)} ${big(Math.round(left))} mL of the ${blood ? 'red cells' : 'crystalloid'} has not yet run in.`);
    if (t.peak) lines.push(`The last ${blood ? 'unit' : 'bolus'} had run in by ${mins(t.peak.a.t)}.`);
    // the same values at both minutes are given once
    if (t.peak && rest(values(t, t.peak.a, t.peak.b, f).text) === rest(values(t, a, b, f).text)) at(a, b, t.peak.a.t);
    else { if (t.peak) at(t.peak.a, t.peak.b); at(a, b); }
  } else if (t.key === 'uf') {
    lines.push('Fluid removal lowers the stressed volume.');
    pre();
    at(a, b);
  } else if (t.key === 'act:drain') {
    const fills = !a.floor && !b.floor && effect('cvp', a, b) < 0 && determinants(a, b).sv > 0;
    lines.push(`Drainage lowers the pericardial pressure${fills ? ', so the chambers fill to a larger volume at a lower venous pressure' : ''}.`);
    if (fills) claims.push({ key: t.key, at: a.t, text: 'fill to a larger volume at a lower venous pressure' });
    at(a, b);
  } else {
    lines.push(`Hemostasis stopped the loss at ${big(Math.round(a.bled))} mL.`);
    at(a, b);
  }
  return { label: t.label, lines, pairs, claims };
}

// The review shown when a case ends: a verdict, a table of the patient at takeover, at the end, and
// at the end without each treatment, what each treatment did, the limits crossed, and one sequence
// that reaches the goals.
export function review(g) {
  const st = status(g), c = g.c, pt = g.pt, T = pt.t;
  const lower = (text) => (/^(MAP|ScvO|LV|RV|CVP|Ea )/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1));
  const missText = (x) => (G[x.id].miss ? G[x.id].miss(st.s, g) : `${lower(x.label)} (now ${x.now})`);
  const unmet = st.goals.filter((x) => !x.met).map(missText);
  const crossedList = st.limits.filter((x) => x.at !== null).sort((x, y) => x.at - y.at);
  const crossedText = crossedList.map((x) => `${lower(x.label)} at ${mins(x.at)}`);
  const limitWord = `${crossedList.length > 1 ? 'Limits' : 'Limit'} crossed`;
  let head, text;
  if (g.end === 'solved') { head = 'Goals held'; text = `Every goal was met from ${mins(g.heldFrom)} and held for ${HOLD} minutes${c.limits.length ? ', with no limit crossed' : ''}.`; }
  else if (g.end === 'recovered') { head = 'Goals held, after a limit was crossed'; text = `Every goal was met from ${mins(g.heldFrom)} and held for ${HOLD} minutes. ${limitWord} on the way: ${list(crossedText)}.`; }
  else if (g.end === 'lost') {
    head = `The case ended at ${mins(T)}`;
    const out = Math.round(pt.removed - g.removed0);
    text = `At a blood loss of ${big(st.s.bled)} mL${out >= 1 ? ` and a fluid removal of ${big(out)} mL` : ''} the stressed volume has fallen to the smallest value the simulator represents, so the case counts as failed.${crossedText.length ? ` ${limitWord}: ${list(crossedText)}.` : ''}`;
  } else {
    head = g.end === 'time' ? 'Time is up' : `Stopped at ${mins(T)}`;
    text = st.atGoal ? `Every goal has been met since ${mins(g.heldFrom)}, for less than the required ${HOLD} minutes.` : `Not met: ${list(unmet)}.`;
    if (crossedText.length) text += ` ${limitWord}: ${list(crossedText)}.`;
  }

  // the patient with everything given, and with each treatment left out, at the end and at each limit crossing
  const running = DRUGS.filter((d) => g.pt0.drugs[d.id].rate > 0);          // infusions already running at takeover
  const given = treatmentsGiven(g), numeric = crossedList.filter((x) => L[x.id].k !== 'bled').map((x) => ({ ...x, k: L[x.id].k }));
  const now = snap(pt), played = (at) => g.trace.find((x) => Math.abs(x.t - at) < 1e-6);
  for (const t of given) {
    // a fluid is also read at the first judged minute after its last bolus had run in, when the run went on for 10 minutes more
    const ran = t.kind ? g.trace.find((x) => x.t >= t.events[t.events.length - 1].t + FLUIDS[t.kind].over - 1e-9) : null, peak = ran && ran.t <= T - 10 ? ran.t : null;
    // the minute of drainage, read before it, for a drug or a fluid removal that was started earlier and ran on for 5 minutes after it
    const u = c.id === 'tamponade' && g.acts.drain && (t.id || t.key === 'uf') && t.from < g.acts.drain[0] - 1e-9 && T >= g.acts.drain[0] + 5 ? g.acts.drain[0] : null;
    const times = [...new Set([...numeric.filter((x) => x.at > t.from + 1e-9).map((x) => x.at), ...(peak === null ? [] : [peak]), ...(u === null ? [] : [u]), T])].sort((x, y) => x - y);
    const out = replayWithout(g, (e) => keyOf(e) === t.key, times);
    t.cf = out[out.length - 1];
    t.atCross = Object.fromEntries(times.map((at, i) => [at, out[i]]));
    if (peak !== null) t.peak = { a: played(peak), b: t.atCross[peak] };
    if (u !== null) t.pre = { a: played(u), b: t.atCross[u] };
  }
  const none = given.length > 1 || numeric.length ? replayWithout(g, () => true, [...numeric.map((x) => x.at), T]) : null;
  const treated = numeric.map((x) => played(x.at));
  const judged = [...new Set([...c.goals, ...c.limits].map((x) => x.k || x.id).filter((k) => k in TH))];
  const f = { id: c.id, s0: g.s0, s: st.s, now, watch: c.watch, judged, sepsis: !!pt.sc.sepsis };
  const items = given.map((t) => explain(t, f));
  // a treatment the goals do not depend on: every goal is met at the end without it as well. Lactate
  // is not replayed, so a case with a lactate goal gets no such sentence.
  const metWithout = (t) => {
    const kept = g.events.filter((e) => keyOf(e) !== t.key), done = (id) => kept.some((e) => e.k === 'act' && e.id === id);
    return c.goals.every((x) => x.id !== 'lac' && (x.id === 'drain' ? done('drain') : x.id === 'bleed' ? done('control') : x.ok(t.cf.s, g)));
  };
  if (st.atGoal) given.forEach((t, i) => { if (metWithout(t)) items[i].lines.push(`Every goal is also met at ${mins(T)} ${t.lacking}.`); });

  // the table: one row for each judged or watched value, one column for each patient compared
  const keys = [...new Set([...judged, ...c.watch])];
  const columns = [['Takeover', { s: g.s0 }], [mins(T), now], ...given.map((t) => [t.row, t.cf]), ...(none && given.length > 1 ? [[running.length ? 'Nothing changed' : 'Nothing given', none[none.length - 1]]] : [])];
  const table = { head: columns.map((x) => x[0]),
    rows: keys.map((k) => [`${cap(U[k][0])}${U[k][1] ? ` (${U[k][1].trim()})` : ''}`, ...columns.map(([, x]) => (x.floor && x !== now ? '–' : num(k, x.s[k])))]),
    caption: given.length ? `The patient at takeover and at ${mins(T)}, and the patient at ${mins(T)} with ${given.length > 1 ? 'one treatment' : 'the treatment'} left out.` : `The patient at takeover and at ${mins(T)}.` };

  // each limit crossed: the value at that minute without each treatment given before it
  // A mechanism follows the value of the treatment it belongs to, and is given once for each treatment.
  const limits = [], saidOf = new Map(given.map((t) => [t.key, new Set()])), audit = { pairs: items.flatMap((x) => x.pairs), claims: items.flatMap((x) => x.claims) };
  for (const x of crossedList) {
    const l = L[x.id], at = x.at;
    if (l.k === 'bled') { const u = c.unlock.at; limits.push(`${l.crossed} at ${mins(at)}, ${mins(at - u)} after hemostasis became possible.`); continue; }
    const before = given.filter((t) => t.from < at - 1e-9), floored = before.filter((t) => t.atCross[at].floor), cmp = before.filter((t) => !t.atCross[at].floor);
    const back = cmp.filter((t) => !l.hit(t.atCross[at].s, g));
    const n = numeric.findIndex((y) => y.at === at), alone = none[n].s;
    let why;
    const drift = c.drift ? c.drift(g, at) : '';
    if (!before.length) why = drift || 'No treatment had been given by then.';
    else if (!back.length && (floored.length || none[n].floor)) {
      why = `${floored.length ? cap(list(floored.map((t) => t.lacking))) : 'With nothing given'} the stressed volume has fallen to the smallest value the simulator represents by that minute, so no value is compared.`;
      if (cmp.length) why += ` ${cap(list(cmp.map((t) => t.lacking)))} it stays beyond the limit.`;
    }
    else if (back.length) {
      why = back.map((t) => {
        const said = saidOf.get(t.key), reasons = mechanism(t, treated[n], t.atCross[at], f, true).filter((text) => !OPPOSES[l.k].test(text) && (!said.has(text) || ABOUT[l.k].test(text)));
        audit.pairs.push({ key: t.key, at, k: l.k, with: treated[n].s[l.k], without: t.atCross[at].s[l.k], raw: rawOf(l.k, t.atCross[at]) });
        for (const text of reasons) { said.add(text); audit.claims.push({ key: t.key, at, text }); }
        // with two treatments behind one limit, the first mechanism names the treatment it belongs to
        const named = back.length > 1 && reasons.length && !/^With |^In the simulator/.test(reasons[0]) ? [`${cap(t.with)}, ${lower(reasons[0])}`, ...reasons.slice(1)] : reasons;
        return [`${cap(t.lacking)} it is ${val(l.k, t.atCross[at].s[l.k])} at that minute.`, ...named].join(' ');
      }).join(' ') + (drift ? ` ${drift}` : '');
    }
    else if (l.hit(alone, g)) why = `With nothing given it is ${val(l.k, alone[l.k])} at that minute.${drift ? ` ${drift}` : ''}`;
    else why = `With nothing given it is ${val(l.k, alone[l.k])} at that minute, and it stays beyond the limit when any one of the treatments is left out.`;
    limits.push(`${l.crossed} at ${mins(at)}. ${why}`);
  }

  // what the course shows that no single treatment explains
  const notes = [];
  if (!given.length) notes.push(running.length ? `${cap(list(running.map((d) => `${d.name.toLowerCase()} was left at ${dose(g.pt0.drugs[d.id].rate)} ${d.unit}`)))}, and nothing was added during the case.` : 'No treatment was given during the case.');
  if (c.id === 'hemorrhage') {
    if (pt.bleed > 0) notes.push(`The bleeding is not controlled, and the loss has reached ${big(st.s.bled)} mL. ${T < c.unlock.at ? `Hemostasis is possible from ${mins(c.unlock.at)}.` : `Hemostasis has been possible since ${mins(c.unlock.at)}.`}`);
  }
  if (c.id === 'hemorrhage' && given.length === 1 && given[0].key === 'act:control' && T > given[0].from) {
    const then = replayWithout(g, () => false, [given[0].from])[0].s;
    if (st.s.ci > then.ci) notes.push(`From hemostasis at ${mins(given[0].from)} to ${mins(T)} cardiac index rose from ${num('ci', then.ci)} to ${val('ci', st.s.ci)} with no volume given, as transcapillary refill returns interstitial fluid to the vessels.`);
  }
  if (c.id === 'tamponade' && !g.acts.drain) notes.push(`The hemopericardium has grown by ${Math.round(EFFUSION_RATE * T)} mL since takeover, and it limits filling for as long as it remains.`);
  if (c.id === 'peIschemia') {
    const h = pt.hist.filter((p) => p.t >= 0), last = h[h.length - 1], prev = h.filter((p) => p.t <= last.t - 5 + 1e-9).pop();
    if (prev && T >= 5) notes.push(`Lactate is ${val('lac', st.s.lac)}, against ${num('lac', g.s0.lac)} at takeover, and ${last.lac > prev.lac + 0.02 ? 'is still rising' : last.lac < prev.lac - 0.02 ? 'is falling' : 'is steady'} over the last 5 minutes.`);
  }
  if ((c.id === 'vasoplegia' || c.id === 'septicCM') && st.atGoal && pt.drugs.epinephrine.rate === 0 && st.s.lac >= g.s0.lac) notes.push(`Lactate is ${val('lac', st.s.lac)} and has not fallen. Part of the lactate in sepsis is produced aerobically under adrenergic stimulation, and that production does not depend on oxygen delivery.`);

  // a mechanism already given for a limit is not repeated under the treatment
  given.forEach((t, i) => { items[i].lines = items[i].lines.filter((line) => !saidOf.get(t.key).has(line)); });
  const points = [...limits, ...items.flatMap((x) => x.lines), ...notes];
  // The tiles show LV Ea/Ees and RV Ees/Ea and no Ees, so the table adds the end-systolic elastance of a
  // ventricle when a sentence of the review quotes it.
  // (a drug's opening sentence names its direct action on both ventricles, which the reflex can offset, and adds no row)
  const quoted = points.map((line) => line.replace(/Ea\/Ees|Ees\/Ea|LV and RV Ees/g, ''));
  let added = false;
  for (const [v, k] of [['LV', 'lvEes'], ['RV', 'rvEes']]) {
    if (!quoted.some((line) => new RegExp(`\\b${v}\\b[^.]*\\bEes\\b`).test(line))) continue;
    table.rows.push([`${U[k][0]} (${U[k][1].trim()})`, ...columns.map(([, x]) => (x.floor && x !== now ? '–' : num(k, x.s[k])))]); added = true;
  }
  if (added) table.caption += ' Ees is the end-systolic elastance of a ventricle as it is with the drugs, the baroreflex and any ischemia acting on it.';
  return { head, text, good: g.end === 'solved', table, items, limits, notes, points, path: c.ref.text(c.ref.end), t: T,
    audit, given: given.map((t) => ({ key: t.key, label: t.label, row: t.row, cf: t.cf.s, floor: t.cf.floor, raw: Object.fromEntries(keys.map((k) => [k, rawOf(k, t.cf)])) })) };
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
