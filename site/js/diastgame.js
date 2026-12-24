// Ward round for the Diastolic lab. Four virtual patients, each treated with up to three actions. The
// learner predicts what an action does to mean LA pressure, gives it, and reads what the model did and
// why. Pure (no DOM), so tests/diastolic.test.mjs runs every case.
//   Each action changes the running condition and the model recomputes the patient from it.
//   goal and harm are read from the model output, so the verdicts follow the simulation.
import { GRADES, solveCond, readout, BSA, CONSEQ } from './diastcore.js';

const cache = new Map();
export function patient(g, cond) {
  const k = `${g}|${JSON.stringify(cond)}`;
  if (!cache.has(k)) cache.set(k, readout(solveCond(GRADES[g].params, cond)));
  return cache.get(k);
}
export const ci = (o) => o.CO / BSA;
const f0 = (v) => v.toFixed(0), f1 = (v) => v.toFixed(1);

export const MAX_ACTIONS = 3;
export const SAME_BAND = 3;   // mmHg; a change in mean LA pressure smaller than this reads as little change

// Nitroglycerin. Arteriolar dilation lowers SVR by a fifth, and venodilation moves 300 mL out of the
// stressed volume; the baroreflex is left intact, as it is in a patient given the drug. The venous term
// was set so that the congested grade II patient's mean LA pressure falls by 4.3 mmHg, against the
// 3.8 ± 5.3 mmHg fall in PAWP at 3 hours in the nitroglycerin arm of VMAC (VMAC Publication Committee 2002).
export const NTG = { svrX: 0.8, venous: 300 };

const ACTIONS = {
  fluid: { label: 'Give 1 L of IV fluid', apply: (c) => ({ ...c, vol: (c.vol || 0) + 1000 }) },
  diuretic: { label: 'Remove 1 L with a diuretic', apply: (c) => ({ ...c, vol: (c.vol || 0) - 1000 }) },
  ntg: { label: 'Start nitroglycerin', apply: (c) => ({ ...c, svrX: (c.svrX || 1) * NTG.svrX, keepBaro: true, recruit: (c.recruit || 0) - NTG.venous }) },
  slow: { label: 'Slow the ventricular rate to 80/min', apply: (c) => ({ ...c, rhythm: 'af', afRate: 80 }) },
  sinus: { label: 'Cardiovert to sinus rhythm', apply: (c) => { const { rhythm, afRate, ...r } = c; return r; } },
  wait: { label: 'Change nothing and watch', apply: (c) => ({ ...c }) },
};

// Why the model moved, written for the action and the grade. b is the patient before it, a after it.
function why(id, g, b, a) {
  const stiff = g >= 2;
  const flow = `Stroke volume ${f0(b.SV)} to ${f0(a.SV)} mL and cardiac index ${f1(ci(b))} to ${f1(ci(a))} L/min/m².`;
  if (id === 'fluid') {
    if (g === 0) return `A normal ventricle takes the extra volume along the flat part of its filling curve, where each added milliliter costs little pressure. Mean LA pressure moves from ${f1(b.LAP)} to ${f1(a.LAP)} mmHg, and the larger end-diastolic volume becomes output. ${flow}`;
    if (stiff) return `A stiff ventricle sits on the steep part of its filling curve, where each added milliliter costs several mmHg. The liter raises mean LA pressure from ${f1(b.LAP)} to ${f1(a.LAP)} mmHg, and with the ventricle already near the plateau of its Frank–Starling relation, almost none of it becomes output. ${flow}`;
    return `Filling here is limited by time rather than by volume: at ${f0(b.HR)}/min, diastole is too short for a slowly relaxing ventricle to empty the atrium. The extra volume raises the atrial pressure that drives filling, from ${f1(b.LAP)} to ${f1(a.LAP)} mmHg, and part of it becomes output. ${flow}`;
  }
  if (id === 'diuretic') {
    if (stiff) {
      const costly = ci(a) < 1.6 || a.MAP < 70;
      return `Removing volume walks the ventricle back down the steep part of its filling curve, so mean LA pressure falls from ${f1(b.LAP)} to ${f1(a.LAP)} mmHg. ${costly ? `This liter comes off the flat part of the Frank–Starling relation as well, and output falls with it. ${flow}` : `End-diastolic volume changes little, so output is nearly unchanged. ${flow}`}`;
    }
    return `This ventricle depends on filling volume and on atrial contraction to overcome slow relaxation, so removing a liter takes end-diastolic volume with it. Mean LA pressure falls from ${f1(b.LAP)} to ${f1(a.LAP)} mmHg at the cost of output. ${flow}`;
  }
  if (id === 'ntg') {
    const two = 'Nitroglycerin acts on two circulations. Dilating the veins moves blood out of the central compartment and lowers filling pressure, and dilating the arterioles lowers the pressure the ventricle ejects against.';
    if (stiff) return `${two} Both help here: mean LA pressure falls from ${f1(b.LAP)} to ${f1(a.LAP)} mmHg and mean arterial pressure from ${f0(b.MAP)} to ${f0(a.MAP)} mmHg, while output rises. ${flow}`;
    return `${two} With little volume in the veins to spare, the preload this patient depends on is lost, and mean arterial pressure falls from ${f0(b.MAP)} to ${f0(a.MAP)} mmHg. Mean LA pressure moves from ${f1(b.LAP)} to ${f1(a.LAP)} mmHg. ${flow}`;
  }
  if (id === 'slow') return `A slower rate lengthens diastole, and a ventricle that relaxes slowly needs that time: filling that had been cut short now completes. Blood stops accumulating behind the mitral valve, so mean LA pressure falls from ${f1(b.LAP)} to ${f1(a.LAP)} mmHg. ${flow}`;
  if (id === 'sinus') return `Sinus rhythm returns the regular RR interval and the atrial contraction at the end of diastole, which matter most when relaxation is slow and early filling is incomplete. Mean LA pressure falls from ${f1(b.LAP)} to ${f1(a.LAP)} mmHg. ${flow}`;
  return `Nothing was changed, so the patient remains at a mean LA pressure of ${f1(a.LAP)} mmHg with a cardiac index of ${f1(ci(a))} L/min/m².`;
}

export const CASES = [
  { id: 'dry', g: 0, start: { vol: -1000 }, actions: ['fluid', 'diuretic', 'ntg', 'wait'],
    level: 'Normal diastolic function',
    title: 'Light-headed after two days of vomiting',
    story: 'A 35-year-old with a structurally normal heart has been vomiting for two days and is light-headed on standing. The echocardiogram is normal.',
    goalText: 'Cardiac index of 2.8 L/min/m² or more, with mean LA pressure no higher than 12 mmHg.',
    goal: (o) => ci(o) >= 2.8 && o.LAP <= 12,
    harmText: 'Mean arterial pressure below 65 mmHg.',
    harm: (o) => o.MAP < CONSEQ.map,
    teach: 'A ventricle that relaxes and distends normally turns added volume into output and pays little filling pressure for it. The next three patients do not share that response.' },
  { id: 'wet', g: 2, start: { vol: 1000 }, actions: ['fluid', 'diuretic', 'ntg', 'wait'],
    level: 'Grade II, pseudonormal',
    title: 'Breathless lying flat, blood pressure high',
    story: 'A 70-year-old with long-standing hypertension has gained several kilograms over a week and is breathless lying flat. The echocardiogram shows a pseudonormal pattern: an E/A ratio within the normal range, with a low e′ and a raised E/e′.',
    goalText: 'Mean LA pressure of 18 mmHg or less, with a cardiac index of 2.2 L/min/m² or more.',
    goal: (o) => o.LAP <= 18 && ci(o) >= 2.2,
    harmText: `Mean LA pressure above ${CONSEQ.edema} mmHg, the range in which alveolar edema develops.`,
    harm: (o) => o.LAP > CONSEQ.edema,
    teach: 'Two actions reach the goal, one by removing volume and one by moving it out of the central circulation. Adding volume instead crosses the limit in a single step, and that asymmetry is what a stiff ventricle does to treatment.' },
  { id: 'cold', g: 4, start: {}, actions: ['fluid', 'diuretic', 'ntg', 'wait'],
    level: 'Grade IV, fixed restrictive filling',
    title: 'Swollen legs, breathless crossing a room',
    story: 'An 80-year-old with restrictive cardiomyopathy is breathless walking across a room, with swollen legs and a blood pressure near 100/64. Repeated echocardiograms show the same restrictive filling pattern whatever the volume status.',
    goalText: 'Mean LA pressure of 20 mmHg or less, with a cardiac index of 1.5 L/min/m² or more.',
    goal: (o) => o.LAP <= 20 && ci(o) >= 1.5,
    harmText: 'Cardiac index below 1.5 L/min/m², or mean arterial pressure below 65 mmHg.',
    harm: (o) => ci(o) < 1.5 || o.MAP < CONSEQ.map,
    teach: 'This patient begins above the congestion threshold with little output to spare, so the range of volumes meeting both limits is narrow. Decongestion works, and one liter too many costs flow.' },
  { id: 'af', g: 1, start: { rhythm: 'af', afRate: 130 }, actions: ['fluid', 'diuretic', 'ntg', 'slow', 'sinus'],
    level: 'Grade I, impaired relaxation',
    title: 'Palpitations, breathless and dizzy',
    story: 'A 65-year-old whose left ventricle relaxes slowly has developed atrial fibrillation at a ventricular rate near 130/min, and is breathless and dizzy. The blood pressure is 88/70.',
    goalText: 'Mean LA pressure of 18 mmHg or less, with a cardiac index of 2.2 L/min/m² or more.',
    goal: (o) => o.LAP <= 18 && ci(o) >= 2.2,
    harmText: 'Cardiac index below 1.5 L/min/m², or mean arterial pressure below 65 mmHg.',
    harm: (o) => ci(o) < 1.5 || o.MAP < CONSEQ.map,
    teach: 'The rhythm is the problem rather than the volume. A slowly relaxing ventricle needs a long diastole and an atrial contraction, and loses both at this rate, so treatments aimed at filling pressure lower the blood pressure without correcting the cause.' },
];

for (const c of CASES) c.actions = c.actions.map((id) => ({ id, ...ACTIONS[id] }));

/** The patient after a list of action ids. Entry 0 is the starting state; each later entry is one action. */
export function play(c, ids) {
  let cond = { ...c.start };
  const steps = [{ id: 'start', cond, o: patient(c.g, cond) }];
  for (const id of ids) {
    const a = c.actions.find((x) => x.id === id);
    cond = a.apply(cond);
    const o = patient(c.g, cond), b = steps[steps.length - 1].o;
    steps.push({ id, cond, o, dLAP: o.LAP - b.LAP, why: why(id, c.g, b, o), goal: c.goal(o), harm: c.harm(o) });
  }
  return steps;
}
export const direction = (d) => (d > SAME_BAND ? 'rise' : d < -SAME_BAND ? 'fall' : 'same');
/** A finished attempt counts as solved when the goal is met and no step crossed the limit. */
export const solved = (c, ids) => { const s = play(c, ids); return s.at(-1).goal && s.every((x, i) => i === 0 || !x.harm); };
