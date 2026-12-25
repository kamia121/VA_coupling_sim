// Shock lab cases: a goal, limits and a time budget for a patient in shock. Pure functions, no DOM,
// so the node tests replay the same rules the page applies.
//
// A goal is judged on the values the tiles show, at their display precision, when the learner stops
// or the budget ends. A limit is judged at every simulated minute and stays crossed once crossed.
// The thresholds are the ones the lab's tiles already flag (MAP below 65 mmHg, cardiac index below
// 2.2 L/min/m², ScvO₂ below 70%, LV Ea/Ees above 1.36) and the two limits of the Diastolic lab's
// ward round (cardiac index below 1.5 L/min/m², mean LA pressure above 25 mmHg).
import { createPatient, advance } from './shockcore.js';

export const BUDGET = 60; // simulated minutes the learner has

// The values a goal or a limit reads, rounded as the tiles round them.
export function shown(o) {
  return {
    map: +o.map.toFixed(0), ci: +o.ci.toFixed(1), cvp: +o.cvp.toFixed(0), lap: +o.lap.toFixed(0),
    scvo2: +(o.svo2 * 100).toFixed(0), lac: +o.lac.toFixed(1), ea: +o.lvEaEes.toFixed(2),
  };
}

const G = {
  map: { id: 'map', label: 'MAP at least 65 mmHg', ok: (s) => s.map >= 65 },
  ci: { id: 'ci', label: 'Cardiac index at least 2.2 L/min/m²', ok: (s) => s.ci >= 2.2 },
  scvo2: { id: 'scvo2', label: 'ScvO₂ at least 70%', ok: (s) => s.scvo2 >= 70 },
  ea: { id: 'ea', label: 'LV Ea/Ees no higher than 1.36', ok: (s) => s.ea <= 1.36 },
  bleed: { id: 'bleed', label: 'Bleeding controlled', ok: (s, pt) => pt.bleed === 0 },
  lac: { id: 'lac', label: 'Lactate lower than at presentation', ok: (s, pt, s0) => s.lac < s0.lac },
};
const L = {
  ci: { id: 'ci', label: 'Cardiac index below 1.5 L/min/m²', hit: (s) => s.ci < 1.5 },
  lap: { id: 'lap', label: 'Mean LA pressure above 25 mmHg', hit: (s) => s.lap > 25 },
  map: { id: 'map', label: 'MAP below 65 mmHg', hit: (s) => s.map < 65 },
};

// `lead`: minutes the patient spends in the scenario before the learner takes over. The hemorrhage
// scenario starts its clock at the moment of injury, so the case begins 40 min and 1.2 L later.
export const CASES = [
  { id: 'hemorrhage', lead: 40, goals: [G.bleed, G.map, G.ci], limits: [L.ci] },
  { id: 'vasoplegia', lead: 0, goals: [G.map, G.ci], limits: [] },
  { id: 'septicCM', lead: 0, goals: [G.map, G.scvo2, G.ea], limits: [] },
  { id: 'cardiogenic', lead: 0, goals: [G.ci, G.map], limits: [L.lap, L.ci] },
  { id: 'peIschemia', lead: 0, goals: [G.map, G.lac], limits: [] },
  { id: 'tamponade', lead: 0, goals: [G.ci, G.map], limits: [L.ci, L.map] },
];
export const CASE_BY = Object.fromEntries(CASES.map((c) => [c.id, c]));

// A game holds the patient, the values at presentation and the limits crossed so far.
export function start(id) {
  const c = CASE_BY[id]; if (!c) return null;
  const pt = createPatient(id);
  for (let t = 0; t < c.lead; t++) advance(pt, 1);
  const t0 = pt.t;
  return { c, pt, t0, s0: shown(pt.out), crossed: {}, over: false };
}
export const elapsed = (g) => g.pt.t - g.t0;

// Advance the clock, one simulated minute at a time, noting the first minute each limit is crossed.
export function step(g, minutes = 1) {
  for (let i = 0; i < minutes && elapsed(g) < BUDGET - 1e-9; i++) {
    advance(g.pt, Math.min(1, BUDGET - elapsed(g)));
    const s = shown(g.pt.out);
    for (const l of g.c.limits) if (!(l.id in g.crossed) && l.hit(s)) g.crossed[l.id] = elapsed(g);
  }
  if (elapsed(g) >= BUDGET - 1e-9) g.over = true;
  return g;
}

// Where the patient stands now: each goal with its state, each limit with the minute it was crossed,
// and whether the case counts as solved (every goal met, no limit crossed).
export function status(g) {
  const s = shown(g.pt.out);
  const goals = g.c.goals.map((x) => ({ id: x.id, label: x.label, met: !!x.ok(s, g.pt, g.s0) }));
  const limits = g.c.limits.map((x) => ({ id: x.id, label: x.label, at: x.id in g.crossed ? g.crossed[x.id] : null }));
  const atGoal = goals.every((x) => x.met), clean = limits.every((x) => x.at === null);
  return { s, goals, limits, atGoal, clean, solved: atGoal && clean };
}
