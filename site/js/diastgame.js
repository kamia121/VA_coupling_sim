// Ward round for the Diastolic lab. Four virtual patients, each treated with up to three actions. The
// learner chooses a treatment, predicts where it leaves the patient (at the goal, short of it, or past a
// limit), gives it, and reads what the model did and why. Pure (no DOM), so tests/diastolic.test.mjs
// runs every case.
//   Each action changes the running condition and the model recomputes the patient from it.
//   Goals, limits and the feedback are all read from the values as the card shows them (shown()), so a
//   verdict never disagrees with the number beside it, and the feedback describes the patient as they
//   are after the action: the present rhythm and rate, and the direction each number moved.
import { GRADES, solveCond, readout, BSA, CONSEQ } from './diastcore.js';

const cache = new Map();
export function patient(g, cond) {
  const k = `${g}|${JSON.stringify(cond)}`;
  if (!cache.has(k)) cache.set(k, readout(solveCond(GRADES[g].params, cond)));
  return cache.get(k);
}
export const ci = (o) => o.CO / BSA;
/** The values at the precision the card displays; every rule and sentence uses these. */
export const shown = (o) => ({ lap: Math.round(o.LAP), ci: Math.round(ci(o) * 10) / 10, sbp: Math.round(o.SBP), dbp: Math.round(o.DBP),
  hr: Math.round(o.HR), sv: Math.round(o.SV) });

export const MAX_ACTIONS = 3;
export const SBP_LOW = 90;      // mmHg, systolic pressure below which the patient is hypotensive
export const CI_LOW = 1.5;      // L/min/m², cardiac index below which organ perfusion fails
export const RATE_OK = 110;     // /min, the resting rate below which AF counts as rate-controlled

// Nitroglycerin. Arteriolar dilation lowers SVR by a fifth, and venodilation moves 300 mL out of the
// stressed volume; the baroreflex is left intact, as it is in a patient given the drug. The venous term
// was set so that the congested grade II patient's mean LA pressure falls by 4.2 mmHg. In VMAC, PAWP at
// 3 hours had fallen by 3.8 ± 5.3 mmHg with nitroglycerin and by 2 ± 4.2 mmHg with placebo, each added
// to standard care (P = .09 for the difference; VMAC Publication Committee 2002).
export const NTG = { svrX: 0.8, venous: 300 };

const inAF = (c) => c.rhythm === 'af';
const ACTIONS = {
  fluid: { label: () => 'Give 1 L of IV fluid', apply: (c) => ({ ...c, vol: (c.vol || 0) + 1000 }) },
  diuretic: { label: () => 'Remove 1 L with a diuretic', apply: (c) => ({ ...c, vol: (c.vol || 0) - 1000 }) },
  ntg: { label: (c) => (c.svrX ? 'Increase the nitroglycerin dose' : 'Start nitroglycerin'),
    apply: (c) => ({ ...c, svrX: (c.svrX || 1) * NTG.svrX, keepBaro: true, recruit: (c.recruit || 0) - NTG.venous }) },
  slow: { label: () => 'Slow the ventricular rate to 80/min', can: (c) => inAF(c) && c.afRate > 80, apply: (c) => ({ ...c, afRate: 80 }) },
  sinus: { label: () => 'Cardiovert to sinus rhythm', can: inAF, apply: (c) => { const { rhythm, afRate, ...r } = c; return r; } },
  wait: { label: () => 'Change nothing and watch', apply: (c) => ({ ...c }) },
};

const f1 = (v) => v.toFixed(1);
// "X rises from a to b unit", "X falls from a to b unit" or "X stays at a unit", from displayed values.
function move(name, b, a, unit, fmt = String) {
  if (a === b) return `${name} stays at ${fmt(a)} ${unit}`;
  return `${name} ${a > b ? 'rises' : 'falls'} from ${fmt(b)} to ${fmt(a)} ${unit}`;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// What the action did and why, written from the patient before it (b) and after it (a). res reports the
// result. mech is the mechanism, chosen by the direction stroke volume and mean LA pressure moved and by
// the rhythm and rate the patient has now; a combination with no sentence written for it has none.
const SV_STEP = 0.08;   // a change in stroke volume smaller than this share reads as little change
function why(id, c, before, after) {
  const b = shown(before.o), a = shown(after.o);
  const af = inAF(after.cond), fast = af && a.hr >= RATE_OK, stiff = c.g >= 2;
  const dCi = Math.round((a.ci - b.ci) * 10), dLap = a.lap - b.lap;
  const up = a.sv - b.sv >= SV_STEP * b.sv && dCi >= 0, down = b.sv - a.sv >= SV_STEP * b.sv;
  const lap = move('mean LA pressure', b.lap, a.lap, 'mmHg');
  // one verb when stroke volume and cardiac index move the same way
  const flow = Math.sign(a.sv - b.sv) === Math.sign(dCi) && dCi !== 0
    ? `${move('stroke volume', b.sv, a.sv, 'mL')} and cardiac index from ${f1(b.ci)} to ${f1(a.ci)} L/min/m²`
    : `${move('stroke volume', b.sv, a.sv, 'mL')} and ${move('cardiac index', b.ci, a.ci, 'L/min/m²', f1)}`;
  const bp = a.sbp === b.sbp && a.dbp === b.dbp ? `blood pressure stays at ${a.sbp}/${a.dbp} mmHg`
    : `blood pressure ${a.sbp > b.sbp ? 'rises' : 'falls'} from ${b.sbp}/${b.dbp} to ${a.sbp}/${a.dbp} mmHg`;
  const reflex = !af && !inAF(before.cond) && Math.abs(a.hr - b.hr) >= 3
    ? ` The heart rate ${a.hr > b.hr ? 'rises' : 'falls'} from ${b.hr} to ${a.hr}/min as the baroreflex responds to the change in blood pressure.` : '';
  const afNow = `atrial fibrillation at ${a.hr}/min`;

  if (id === 'wait') return { res: `Nothing was changed, and the patient remains at a mean LA pressure of ${a.lap} mmHg with a cardiac index of ${f1(a.ci)} L/min/m².` };

  if (id === 'fluid') {
    const res = `After the liter, ${lap}, ${flow}.${reflex}`;
    if (dLap < 0) return { res };
    if (fast) return { res, mech: `${up ? 'Stroke volume rises because a higher atrial pressure drives more blood across the mitral valve' : 'A higher atrial pressure drives little more blood across the mitral valve'} in the short diastole of ${afNow}, and the same pressure is transmitted back to the lungs. Volume neither lengthens diastole nor restores the atrial contraction, and a slowly relaxing ventricle needs both to fill.` };
    if (up) return { res, mech: 'The larger end-diastolic volume is ejected as a larger stroke volume, as the ventricle still had room to fill and was on the steep part of its Frank–Starling relation.' };
    if (stiff) return { res, mech: 'The added volume raises filling pressure and adds little to stroke volume, as a stiff ventricle operates on the steep part of its end-diastolic pressure–volume relation and is already near the plateau of its Frank–Starling relation.' };
    return { res, mech: 'The added volume now raises filling pressure and adds little to stroke volume, as the ventricle is full and has reached the plateau of its Frank–Starling relation.' };
  }

  if (id === 'diuretic') {
    const res = `After a liter of diuresis, ${lap}, ${flow}.${a.sbp <= b.sbp - 10 ? ` ${cap(bp)}.` : ''}${reflex}`;
    if (dLap > 0 || up) return { res };
    if (down && fast) return { res, mech: `Stroke volume falls with the atrial pressure, as filling in ${afNow} depends on a high atrial pressure to move blood across the mitral valve in a short diastole.` };
    if (down) return { res, mech: `Stroke volume falls with the liter, as the ventricle is on the steep part of its Frank–Starling relation, where a smaller end-diastolic volume is ejected as a smaller stroke volume.${stiff ? ' In a stiff ventricle the volume that separates congestion from underfilling is small, and one liter can cross it.' : ''}` };
    return { res, mech: 'Removing volume lowers filling pressure and costs little stroke volume, as the ventricle was full and near the plateau of its Frank–Starling relation.' };
  }

  if (id === 'ntg') {
    const res = `With ${before.cond.svrX ? 'the higher dose' : 'nitroglycerin'}, ${bp}, ${lap}, ${flow}.${reflex}`;
    // the pharmacology is given with the first dose only
    const how = before.cond.svrX ? '' : 'Nitroglycerin dilates the systemic veins and arterioles. Venodilation holds more blood in the veins, which lowers the filling pressure of the heart, and arteriolar dilation lowers the resistance against which the ventricle ejects. ';
    if (down && fast) return { res, mech: `${how}The fall in preload lowers stroke volume and blood pressure together, as filling in ${afNow} depends on a high atrial pressure.` };
    if (down) return { res, mech: `${how}The fall in preload now costs stroke volume, and with a lower resistance the blood pressure falls further.` };
    if (dLap >= -1) return { res, mech: `${how}Venodilation had little to lower, as the filling pressure was already low, and the fall in resistance lowers the blood pressure.` };
    return { res, mech: `${how}The fall in preload costs no stroke volume, as this patient had filling pressure to spare.` };
  }

  if (id === 'slow') {
    const res = `The ventricular rate falls from ${b.hr} to ${a.hr}/min, ${flow}, and ${lap}.`;
    if (!(a.sv > b.sv && dLap <= 0)) return { res };
    return { res, mech: 'A longer diastole gives a slowly relaxing ventricle time to fill, so less blood is held back in the left atrium. The rhythm is still atrial fibrillation, and filling ends without an atrial contraction.' };
  }

  // cardioversion
  const res = `Sinus rhythm returns at ${a.hr}/min, ${flow}, and ${lap}.`;
  if (!(a.sv > b.sv && dLap <= 0)) return { res };
  return { res, mech: `${b.hr - a.hr >= 20 ? 'The slower, regular rate lengthens diastole, and the atrial contraction returns at the end of it' : 'The atrial contraction returns at the end of diastole'}, which adds most to filling when relaxation is slow and early filling is incomplete.` };
}

// Limits shared by the patients. Each entry tests the displayed values and states what was crossed.
const LIMITS = {
  sbp: { text: `systolic blood pressure below ${SBP_LOW} mmHg`, hit: (a) => a.sbp < SBP_LOW,
    said: `Systolic blood pressure is below ${SBP_LOW} mmHg, and the patient is light-headed.` },
  ci: { text: `cardiac index below ${CI_LOW} L/min/m²`, hit: (a) => a.ci < CI_LOW,
    said: `Cardiac index is below ${CI_LOW} L/min/m², and the patient is cold with a falling urine output.` },
  edema: { text: `mean LA pressure above ${CONSEQ.edema} mmHg`, hit: (a) => a.lap > CONSEQ.edema,
    said: `Mean LA pressure is above ${CONSEQ.edema} mmHg, where alveolar edema becomes likely.` },
  worse: { text: 'a mean LA pressure higher than at presentation', hit: (a, a0) => a.lap > a0.lap,
    said: 'Mean LA pressure is higher than at presentation, in a patient who was already congested.' },
};
const sentence = (keys) => { const t = keys.map((k) => LIMITS[k].text); return `${cap(t.slice(0, -1).join(', '))}, or ${t.at(-1)}.`; };

export const CASES = [
  { id: 'dry', g: 0, start: { vol: -1000 }, actions: ['fluid', 'diuretic', 'ntg', 'wait'], lapMax: 12, ciMin: 2.8, limits: ['sbp', 'ci', 'edema'],
    title: 'Light-headed after two days of vomiting',
    story: 'A 35-year-old with no cardiac history has been vomiting for two days and is light-headed on standing. The mouth is dry and the neck veins are flat.',
    relief: 'The patient stands without light-headedness.',
    teach: (x) => `This is a normal left ventricle with too little volume in it. A ventricle that relaxes and distends normally turns added volume into stroke volume at a small cost in filling pressure, as the first liter raises cardiac index from ${f1(x.dry0.ci)} to ${f1(x.dryF.ci)} L/min/m² while mean LA pressure rises from ${x.dry0.lap} to ${x.dryF.lap} mmHg. In the congested patient with a stiff ventricle, a liter raises mean LA pressure from ${x.wet0.lap} to ${x.wetF.lap} mmHg and ${x.wetF.ci === x.wet0.ci ? `leaves cardiac index at ${f1(x.wetF.ci)}` : `moves cardiac index from ${f1(x.wet0.ci)} to ${f1(x.wetF.ci)}`} L/min/m².` },
  { id: 'wet', g: 2, start: { vol: 1000 }, actions: ['fluid', 'diuretic', 'ntg', 'wait'], lapMax: 18, ciMin: 2.2, limits: ['sbp', 'ci', 'edema'],
    title: 'Breathless lying flat, blood pressure high',
    story: 'A 70-year-old with long-standing hypertension has gained several kilograms in a week and cannot lie flat. There are crackles at both lung bases, and the echocardiogram shows a thick-walled left ventricle with a normal ejection fraction and an enlarged left atrium.',
    relief: 'The patient lies flat without breathlessness.',
    teach: (x) => `This is grade II diastolic dysfunction, in which a stiff, slowly relaxing ventricle fills at a raised LA pressure. The raised pressure restores the early filling velocity that slow relaxation had lowered, which is why the mitral inflow pattern is called pseudonormal. Removing a liter lowers mean LA pressure from ${x.wet0.lap} to ${x.wetD.lap} mmHg with cardiac index at ${f1(x.wetD.ci)} L/min/m², and nitroglycerin lowers it to ${x.wetN.lap} mmHg by holding more blood in the veins. A liter of fluid raises it to ${x.wetF.lap} mmHg, where alveolar edema becomes likely, as the ventricle is on the steep part of its end-diastolic pressure–volume relation.` },
  { id: 'cold', g: 4, start: {}, actions: ['fluid', 'diuretic', 'ntg', 'wait'], lapMax: 20, ciMin: 1.5, limits: ['sbp', 'ci', 'worse'],
    title: 'Swollen legs, breathless crossing a room',
    story: 'An 80-year-old with restrictive cardiomyopathy is breathless walking across a room, with swollen legs, cool hands and crackles at both lung bases.',
    relief: 'The breathlessness eases, and the hands are no cooler than before.',
    teach: (x) => `This is grade IV diastolic dysfunction, a restrictive filling pattern that persists when preload is lowered. The ventricle is stiff enough to hold mean LA pressure at ${x.cold0.lap} mmHg at a cardiac index of ${f1(x.cold0.ci)} L/min/m². The first liter of diuresis lowers mean LA pressure to ${x.coldD.lap} mmHg with cardiac index at ${f1(x.coldD.ci)} L/min/m², and a second lowers cardiac index to ${f1(x.coldDD.ci)} L/min/m², because the volume that separates congestion from underfilling is small in a stiff ventricle. At the goal, mean LA pressure is still above the ${CONSEQ.wet} mmHg at which lung congestion becomes likely, and cardiac index is still below ${f1(CONSEQ.ci)} L/min/m².` },
  { id: 'af', g: 1, start: { rhythm: 'af', afRate: 130 }, actions: ['fluid', 'diuretic', 'ntg', 'slow', 'sinus'], lapMax: 18, ciMin: 2.2, rateMax: RATE_OK, limits: ['sbp', 'ci', 'edema'],
    title: 'Palpitations, breathless and light-headed',
    story: 'A 65-year-old with treated hypertension has had palpitations since the morning and is breathless and light-headed. The electrocardiogram shows atrial fibrillation at about 130/min. An echocardiogram last year showed a thick-walled left ventricle that relaxes slowly, with a normal ejection fraction.',
    relief: 'The palpitations and the light-headedness settle.',
    teach: (x) => `This is grade I diastolic dysfunction, impaired relaxation, decompensated by the arrhythmia. A slowly relaxing ventricle fills late in diastole and relies on the atrial contraction, and in atrial fibrillation at ${x.af0.hr}/min diastole is short and the atrial contraction is absent. Slowing the rate to ${x.afS.hr}/min raises stroke volume from ${x.af0.sv} to ${x.afS.sv} mL, and cardioversion raises it to ${x.afC.sv} mL because the atrial contraction returns. A diuretic lowers systolic pressure to ${x.afD.sbp} mmHg and nitroglycerin lowers it to ${x.afN.sbp} mmHg, as filling at this rate depends on a high atrial pressure.` },
];

for (const c of CASES) {
  c.actions = c.actions.map((id) => ({ id, ...ACTIONS[id] }));
  c.goalText = `${c.id === 'dry' ? `Cardiac index of ${f1(c.ciMin)} L/min/m² or more, with a mean LA pressure of ${c.lapMax} mmHg or less`
    : `Mean LA pressure of ${c.lapMax} mmHg or less, with a cardiac index of ${f1(c.ciMin)} L/min/m² or more`}${c.rateMax ? `, at a heart rate below ${c.rateMax}/min` : ''}.`;
  c.limitText = sentence(c.limits);
  c.goal = (o) => { const a = shown(o); return a.lap <= c.lapMax && a.ci >= c.ciMin && (!c.rateMax || a.hr < c.rateMax); };
  /** The limits this state has crossed, as sentences; empty when none. o0 is the patient at presentation. */
  c.crossed = (o, o0) => { const a = shown(o), a0 = shown(o0); return c.limits.filter((k) => LIMITS[k].hit(a, a0)).map((k) => LIMITS[k].said); };
}

/** The actions that apply to the patient as they are now (a patient in sinus rhythm cannot be cardioverted). */
export const available = (c, cond) => c.actions.filter((a) => !a.can || a.can(cond));

/** The patient after a list of action ids. Entry 0 is the starting state; each later entry is one action. */
export function play(c, ids) {
  let cond = { ...c.start };
  const o0 = patient(c.g, cond);
  const steps = [{ id: 'start', cond, o: o0 }];
  for (const id of ids) {
    const act = c.actions.find((x) => x.id === id), prev = steps[steps.length - 1];
    if (!act || (act.can && !act.can(cond))) throw new Error(`${id} does not apply to this patient now`);
    const label = act.label(cond);
    cond = act.apply(cond);
    const o = patient(c.g, cond), step = { id, label, cond, o };
    const crossed = c.crossed(o, o0);
    // a mechanism already given for this patient is not repeated word for word under a later action
    const { res, mech } = why(id, c, prev, step), again = steps.some((x) => x.mech === mech);
    Object.assign(step, { dLAP: o.LAP - prev.o.LAP, res, mech, why: mech && !again ? `${res} ${mech}` : res, goal: c.goal(o), crossed, harm: crossed.length > 0 });
    steps.push(step);
  }
  return steps;
}
/** Where an action left the patient: past a limit, at the goal, or short of it. */
export const outcome = (s) => (s.harm ? 'limit' : s.goal ? 'goal' : 'short');
/** A finished attempt counts as solved when the goal is met and no step crossed a limit. */
export const solved = (c, ids) => { const s = play(c, ids); return s.at(-1).goal && s.every((x, i) => i === 0 || !x.harm); };

// The closing text of each case quotes the model, so its numbers are read from these single actions.
let quoted;
export function teach(c) {
  if (!quoted) {
    const [dry, wet, cold, af] = CASES, at = (k, ids) => shown(play(k, ids).at(-1).o);
    quoted = { dry0: at(dry, []), dryF: at(dry, ['fluid']), wet0: at(wet, []), wetF: at(wet, ['fluid']), wetD: at(wet, ['diuretic']), wetN: at(wet, ['ntg']),
      cold0: at(cold, []), coldD: at(cold, ['diuretic']), coldDD: at(cold, ['diuretic', 'diuretic']),
      af0: at(af, []), afS: at(af, ['slow']), afC: at(af, ['sinus']), afD: at(af, ['diuretic']), afN: at(af, ['ntg']) };
  }
  return c.teach(quoted);
}
