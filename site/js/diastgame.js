// Ward round for the Diastolic lab. Four virtual patients, each treated with up to three actions. The
// learner chooses a treatment, predicts where it leaves the patient (at the goal, not at the goal, or past
// a limit), gives it, and reads what the model did and why. Pure (no DOM), so tests/diastolic.test.mjs
// runs every case.
//   Each action changes the running condition and the model recomputes the patient from it.
//   Goals, limits, bedside findings and the feedback are all read from the values as the card shows them
//   (shown()), so a verdict never disagrees with the number beside it, and the feedback describes the
//   patient as they are after the action: the present rhythm and rate, and the direction each number moved.
import { GRADES, solveCond, readout, BSA, CONSEQ, FS, V_MIN } from './diastcore.js';
import { NORMAL } from './engine.js';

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
export const SBP_SHOCK = 70;    // mmHg, systolic pressure below which the bedside findings are those of shock
export const CI_LOW = 1.5;      // L/min/m², cardiac index below which organ perfusion fails
export const RATE_OK = 110;     // /min, the resting rate below which AF counts as rate-controlled
export const RATE_SET = 80;     // /min, the mean ventricular rate that rate control aims for

// Nitroglycerin. Arteriolar dilation lowers SVR by a fifth, and venodilation moves 300 mL out of the
// stressed volume, or as much of it as lies above the model's floor (below); the baroreflex is left
// intact, as it is in a patient given the drug. The venous term
// was set so that the congested grade II patient's mean LA pressure falls by 3.9 mmHg. In VMAC, PAWP at
// 3 hours had fallen by 3.8 ± 5.3 mmHg with nitroglycerin and by 2 ± 4.2 mmHg with placebo, each added
// to standard care (P = .09 for the difference; VMAC Publication Committee 2002).
export const NTG = { svrX: 0.8, venous: 300 };

// A liter of fluid or diuresis changes the stressed volume by FS of a liter, and the model does not
// simulate a stressed volume below V_MIN. A liter of diuresis is therefore offered only while the whole
// liter can be removed, and venodilation removes only the volume above the floor, so that the condition
// the card carries forward is the one the model simulated and every later treatment acts on it.
/** Stressed volume (mL) of case c under a condition, before the model's floor is applied. */
export const stressed = (c, cond) => ({ ...NORMAL, ...GRADES[c.g].params }).vStressed + FS * (cond.vol || 0) + (cond.recruit || 0);

const inAF = (c) => c.rhythm === 'af';
const ACTIONS = {
  fluid: { label: () => 'Give 1 L of IV fluid', apply: (c) => ({ ...c, vol: (c.vol || 0) + 1000 }) },
  diuretic: { label: () => 'Remove 1 L with a diuretic', can: (cond, c) => stressed(c, cond) - FS * 1000 >= V_MIN,
    off: 'A further liter of diuresis would take this patient below the smallest stressed volume the model simulates.',
    apply: (c) => ({ ...c, vol: (c.vol || 0) - 1000 }) },
  // ntgOut is the volume the running infusion holds in the veins, which stopping it returns
  ntg: { label: (c) => (c.svrX ? 'Increase the nitroglycerin dose' : 'Start nitroglycerin'),
    apply: (cond, c) => { const take = Math.min(NTG.venous, Math.max(0, stressed(c, cond) - V_MIN));
      return { ...cond, svrX: (cond.svrX || 1) * NTG.svrX, keepBaro: true, recruit: (cond.recruit || 0) - take, ntgOut: (cond.ntgOut || 0) + take }; } },
  // Stopping the infusion restores the resistance and the venous volume, so the condition is the one the
  // patient would have without the drug. The button is shown only while nitroglycerin is running.
  ntgoff: { label: () => 'Stop the nitroglycerin', hide: true, can: (cond) => !!cond.svrX,
    apply: (cond) => { const { svrX, keepBaro, ntgOut, recruit, ...r } = cond, back = (recruit || 0) + (ntgOut || 0); return back ? { ...r, recruit: back } : r; } },
  slow: { label: () => `Slow the ventricular rate to about ${RATE_SET}/min`, can: (c) => inAF(c) && c.afRate > RATE_SET, apply: (c) => ({ ...c, afRate: RATE_SET }) },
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
// the rhythm and rate the patient has now; again is the wording used when the same mechanism has already
// been shown for this patient. A combination with no sentence written for it has no mechanism.
// said holds what this patient's earlier feedback has explained, so that the baroreflex is named once.
export const SV_STEP = 0.08;   // a change in stroke volume smaller than this share reads as little change
const LAP_STEP = 3;     // mmHg, a change in mean LA pressure smaller than this reads as little change
function why(id, c, before, after, said) {
  const b = shown(before.o), a = shown(after.o);
  const af = inAF(after.cond), fast = af && a.hr >= RATE_OK, stiff = c.g >= 2;
  const dCi = Math.round((a.ci - b.ci) * 10), dLap = a.lap - b.lap, sSv = Math.sign(a.sv - b.sv), sCi = Math.sign(dCi);
  const up = a.sv - b.sv >= SV_STEP * b.sv && dCi >= 0, down = b.sv - a.sv >= SV_STEP * b.sv;
  const lap = move('mean LA pressure', b.lap, a.lap, 'mmHg');
  const svMove = move('stroke volume', b.sv, a.sv, 'mL'), ciMove = move('cardiac index', b.ci, a.ci, 'L/min/m²', f1);
  // Cardiac index is stroke volume times heart rate. When stroke volume and cardiac index part (one rises
  // while the other falls or holds) in sinus rhythm, the heart rate is what reconciles them, so it is
  // reported however small its change. When they part by a displayed amount worth explaining (opposite
  // directions, a 5% change in stroke volume or 0.2 L/min/m²), one sentence ties the three together.
  const sinusBoth = !af && !inAF(before.cond), parted = sinusBoth && sSv !== sCi && a.hr !== b.hr;
  const tied = parted && ((sSv && sCi) || Math.abs(a.sv - b.sv) >= 0.05 * b.sv || Math.abs(dCi) >= 2);
  // one verb when stroke volume and cardiac index move the same way
  const flow = tied ? svMove : sSv === sCi && dCi !== 0 ? `${svMove} and cardiac index from ${f1(b.ci)} to ${f1(a.ci)} L/min/m²` : `${svMove} and ${ciMove}`;
  const bp = a.sbp === b.sbp && a.dbp === b.dbp ? `blood pressure stays at ${a.sbp}/${a.dbp} mmHg`
    : `blood pressure ${a.sbp > b.sbp ? 'rises' : 'falls'} from ${b.sbp}/${b.dbp} to ${a.sbp}/${a.dbp} mmHg`;
  const bpNote = Math.abs(a.sbp - b.sbp) >= 5 ? ` ${cap(bp)}.` : '';
  // the heart rate in sinus rhythm; the baroreflex is named the first time it answers a change in pressure
  let rate = '';
  if (sinusBoth && (Math.abs(a.hr - b.hr) >= 4 || parted)) {
    const reflex = Math.sign(a.hr - b.hr) === -Math.sign(a.sbp - b.sbp) && !said.has('reflex');
    if (reflex) said.add('reflex');
    const hr = `the heart rate ${a.hr > b.hr ? 'rises' : 'falls'} from ${b.hr} to ${a.hr}/min${reflex ? `, a baroreflex response to the ${a.sbp < b.sbp ? 'lower' : 'higher'} blood pressure` : ''}`;
    // most of a change in cardiac index comes from the rate when the rate changed by the larger share
    const byRate = !parted && Math.abs(dCi) >= 2 && Math.sign(a.hr - b.hr) === sCi && Math.abs(Math.log(a.hr / b.hr)) > Math.abs(Math.log(a.sv / b.sv));
    rate = tied ? ` ${cap(ciMove)} ${sSv ? `although stroke volume ${sSv > 0 ? 'rises' : 'falls'}` : 'with stroke volume unchanged'}, as ${hr}.`
      : ` ${cap(hr)}.${byRate ? ` Most of the ${sCi > 0 ? 'rise' : 'fall'} in cardiac index comes from the ${sCi > 0 ? 'faster' : 'slower'} rate.` : ''}`;
  }
  // the reported changes as one list, ending on stroke volume alone when the next sentence carries cardiac index
  const listed = (...xs) => (tied ? `${xs.join(', ')} and ${svMove}` : `${xs.join(', ')}, ${flow}`);
  const afNow = `atrial fibrillation at ${a.hr}/min`;
  // after rate control or cardioversion, what an earlier loss of volume still costs
  const drained = (after.cond.vol || 0) < (c.start.vol || 0) ? 'the liter removed earlier' : after.cond.svrX ? 'the nitroglycerin still running' : null;
  const underfilled = drained && a.ci < c.ciMin ? ` Cardiac index stays below the goal, as ${drained} leaves the ventricle underfilled.` : '';

  if (id === 'wait') {
    const seen = said.has('wait'); said.add('wait');
    return { res: seen ? 'Nothing was changed, and the simulated patient remains in the same steady state.'
      : `Nothing was changed. The simulated circulation is a steady state with no course over time, so mean LA pressure remains ${a.lap} mmHg and cardiac index ${f1(a.ci)} L/min/m².` };
  }

  if (id === 'fluid') {
    const res = `After the liter, ${listed(lap)}.${bpNote}${rate}`;
    if (dLap < 1 && !up) return { res };
    if (fast) return { res, key: 'fluid-fast',
      mech: `${up ? 'Stroke volume rises because a higher atrial pressure drives more blood across the mitral valve' : 'A higher atrial pressure drives little more blood across the mitral valve'} in the short diastole of ${afNow}, and the same pressure is transmitted back to the lungs. Volume does not lengthen diastole, and the short diastole is what limits filling at this rate.`,
      again: `This liter acts in the same way at a higher atrial pressure, as diastole at ${a.hr}/min is still too short for the ventricle to fill completely.` };
    if (up && stiff) return { res, mech: 'The ventricle was underfilled, on the steep part of its Frank–Starling relation, so the liter raises stroke volume. The ventricle is stiff, so filling pressure rises sharply along its end-diastolic pressure–volume relation.',
      again: 'This liter again raises stroke volume and filling pressure together, as the stiff ventricle is still underfilled.' };
    if (up) return { res, mech: 'The ventricle had room to fill and was on the steep part of its Frank–Starling relation. With a larger end-diastolic volume, it ejects a larger stroke volume.',
      again: 'This liter again raises stroke volume, as the ventricle is still on the steep part of its Frank–Starling relation.' };
    if (down) return { res };
    if (stiff) return { res, mech: 'In this stiff ventricle a little more filling raises pressure steeply along the end-diastolic pressure–volume relation. Stroke volume changes little, as the ventricle is already near the plateau of its Frank–Starling relation.',
      again: 'This liter again raises filling pressure as the stiff ventricle moves up its end-diastolic pressure–volume relation. Stroke volume changes little.' };
    return { res, mech: 'The added volume raises filling pressure and adds little to stroke volume, as the ventricle is now near the plateau of its Frank–Starling relation.',
      again: 'This liter raises filling pressure further and adds little to stroke volume, as the ventricle is still near the plateau of its Frank–Starling relation.' };
  }

  if (id === 'diuretic') {
    const res = `After a liter of diuresis, ${listed(lap)}.${bpNote}${rate}`;
    if (dLap > 0 || up) return { res };
    if (down && fast) return { res, mech: `Stroke volume falls with the atrial pressure, as filling in ${afNow} depends on a high atrial pressure to move blood across the mitral valve in a short diastole.`,
      again: 'This liter lowers the atrial pressure again and stroke volume falls with it, as filling at this rate still depends on a high atrial pressure.' };
    const narrow = stiff && (after.harm || after.lost) ? ' In a stiff ventricle the volume that separates congestion from underfilling is small, and this liter crossed it.' : '';
    if (down) return { res, key: 'diuretic-down',
      mech: said.has('diuretic-flat') ? `This liter lowers stroke volume where the last one did not, as the ventricle has moved from the plateau onto the steep part of its Frank–Starling relation.${narrow}`
        : `Removing the liter lowers stroke volume, as the ventricle is on the steep part of its Frank–Starling relation, where a loss of end-diastolic volume reduces ejection.${narrow}`,
      again: `This liter lowers stroke volume again, as the ventricle is still on the steep part of its Frank–Starling relation.${narrow}` };
    if (dLap === 0) return { res };
    return { res, key: 'diuretic-flat', mech: 'Removing volume lowers filling pressure and costs little stroke volume, as the ventricle was full and near the plateau of its Frank–Starling relation.',
      again: 'This liter lowers filling pressure again and costs little stroke volume, as the ventricle is still near the plateau of its Frank–Starling relation.' };
  }

  if (id === 'ntg') {
    const second = !!before.cond.svrX, held = (after.cond.ntgOut || 0) - (before.cond.ntgOut || 0);
    const res = `With ${second ? 'the higher dose' : 'nitroglycerin'}, ${listed(bp, lap)}.${rate}`;
    const how = second ? '' : 'Nitroglycerin dilates the veins and the arterioles. ';
    // at the model's smallest stressed volume venodilation moves nothing, and the dose is an arteriolar dilator
    if (held === 0) { const more = a.sv > b.sv ? `stroke volume rises${a.sv - b.sv < SV_STEP * b.sv ? ' a little' : ''}` : '';
      return { res, key: 'ntg-floor',
        mech: `${how}At this low volume the model has no more blood to hold in the veins, so ${second ? 'this dose' : 'the drug'} acts on the arterioles alone. Blood pressure falls${more ? `, and ${more} as the ventricle ejects against a lower resistance` : ''}.`,
        again: `This dose again acts on the arterioles alone, and blood pressure falls further${more ? ` while ${more}` : ''}.` }; }
    if (down && fast) return { res, key: 'ntg-af', mech: `${how}The fall in preload lowers stroke volume and blood pressure together, as filling in ${afNow} depends on a high atrial pressure.`,
      again: 'The higher dose lowers preload further, and stroke volume and blood pressure fall again, as filling at this rate still depends on a high atrial pressure.' };
    if (down && a.sbp < b.sbp) return { res, key: 'ntg-down', mech: second ? 'The further fall in preload now costs stroke volume, and with a lower resistance the blood pressure falls further.'
      : `${how}Venodilation lowers preload, and this patient's stroke volume falls. Arteriolar dilation adds to the fall in blood pressure.`,
      again: 'This dose lowers preload and resistance further, and stroke volume and blood pressure fall again.' };
    if (down) return { res };
    if (up) return { res, key: 'ntg-up', mech: `${how}Stroke volume rises because the ventricle ejects against a lower resistance. The fall in preload does not reduce stroke volume, as this patient had filling pressure to spare.` };
    if (dLap >= -1) return a.sbp < b.sbp ? { res, key: 'ntg-low', mech: `${how}Venodilation had little preload to remove, as the filling pressure was already low, and arteriolar dilation lowers the blood pressure.`,
      again: `The higher dose lowers the resistance and the blood pressure again, and there is still little preload for venodilation to remove.${a.sv > b.sv ? ' Stroke volume rises a little, as the ventricle ejects against a lower resistance.' : ''}` } : { res };
    return { res, key: 'ntg-spare', mech: `${how}Venodilation holds blood in the veins and lowers the filling pressure. Stroke volume ${a.sv === b.sv ? 'is unchanged' : 'changes little'}, as this patient had filling pressure to spare.`,
      again: `The higher dose lowers the filling pressure again, and stroke volume ${a.sv === b.sv ? 'is unchanged' : 'changes little'}.` };
  }

  if (id === 'ntgoff') {
    const res = `With nitroglycerin stopped, ${listed(bp, lap)}.${rate}`;
    return { res, key: 'ntgoff', mech: (before.cond.ntgOut || 0) > 0 ? 'The veins and arterioles regain their tone, so the blood held in the veins returns to the circulation and the resistance rises to what it was before the drug.'
      : 'The arterioles regain their tone, and the resistance rises to what it was before the drug.',
      again: 'Venous and arteriolar tone return as they did when the drug was stopped before.' };
  }

  if (id === 'slow') {
    const res = `The ventricular rate falls from ${b.hr} to ${a.hr}/min, ${flow}, and ${lap}.${bpNote}`;
    if (!(a.sv > b.sv && dLap <= 0)) return { res };
    return { res, mech: `A longer diastole gives a slowly relaxing ventricle time to fill, so less blood is held back in the left atrium. The rhythm is still atrial fibrillation, and filling ends without an atrial contraction.${underfilled}` };
  }

  // Cardioversion is always explained. The sinus rate follows the baroreflex, so after rate control it can
  // be faster than the controlled rate was, and the shorter diastole then offsets the atrial contraction.
  const res = `Sinus rhythm returns and the heart rate ${a.hr === b.hr ? `stays at ${a.hr}/min` : `${a.hr > b.hr ? 'rises' : 'falls'} from ${b.hr} to ${a.hr}/min`}. ${cap(flow)}, and ${lap}.${bpNote}`;
  if (b.hr - a.hr >= 5 && a.sv > b.sv) return { res, key: 'sinus',
    mech: `The slower, regular rate lengthens diastole, and the atrial contraction returns at the end of it. Each adds to filling when relaxation is slow.${underfilled}` };
  if (a.hr > b.hr) { said.add('reflex');
    return { res, key: 'sinus', mech: `The atrial contraction returns at the end of diastole. The sinus rate follows the baroreflex, and at this blood pressure it is faster than the controlled rate was. ${a.sv > b.sv
      ? 'The atrial contraction adds more to filling than the shorter diastole takes away, so stroke volume rises.'
      : `The shorter diastole takes away what the atrial contraction adds, so stroke volume does not rise${dCi > 0 ? ' and cardiac index rises with the rate alone' : ''}.`}${underfilled}` }; }
  return { res, key: 'sinus', mech: `The atrial contraction returns at the end of diastole. When relaxation is slow and early filling is incomplete, that contraction adds to filling.${underfilled}` };
}

// Limits shared by the patients. Each entry tests the displayed values and states what was crossed.
const LIMITS = {
  sbp: { text: `systolic blood pressure below ${SBP_LOW} mmHg`, hit: (a) => a.sbp < SBP_LOW, said: `Systolic blood pressure is below ${SBP_LOW} mmHg.` },
  ci: { text: `cardiac index below ${CI_LOW} L/min/m²`, hit: (a) => a.ci < CI_LOW, said: `Cardiac index is below ${CI_LOW} L/min/m².` },
  edema: { text: `mean LA pressure above ${CONSEQ.edema} mmHg`, hit: (a) => a.lap > CONSEQ.edema,
    said: `Mean LA pressure is above ${CONSEQ.edema} mmHg, where alveolar edema becomes likely.` },
  worse: { text: 'a mean LA pressure higher than at presentation', hit: (a, a0) => a.lap > a0.lap,
    said: 'Mean LA pressure is higher than at presentation, in a patient who was already congested.' },
};
const sentence = (keys) => { const t = keys.map((k) => LIMITS[k].text); return `${cap(t.slice(0, -1).join(', '))}, or ${t.at(-1)}.`; };

// Bedside findings. Each patient's findings follow the displayed values through the same thresholds as the
// goals and limits: congestion from mean LA pressure, perfusion from systolic pressure and cardiac index,
// and the neck veins from RA pressure. A patient who is drowsy or light-headed at rest is described at
// rest: that finding comes first, and findings that need the patient to walk, stand or report a milder
// symptom are left out, so the sentence never has a patient in shock crossing a room.
const shock = (a) => a.sbp < SBP_SHOCK;
const lowFlow = (a) => (shock(a) ? 'is drowsy with cold and mottled skin' : a.sbp < SBP_LOW || a.ci < CI_LOW ? 'is light-headed at rest with cold hands' : null);
const edema = (a) => (a.lap > CONSEQ.edema ? 'is breathless at rest with crackles to the mid-zones' : null);
const SIGNS = {
  dry: (c, a, a0, cond, o, low) => [edema(a) ?? (a.lap > CONSEQ.wet ? 'is breathless lying flat with crackles at both lung bases' : null),
    low ?? (a.ci < c.ciMin ? 'is light-headed on standing' : 'stands without light-headedness'),
    o.RAP > CONSEQ.cvp ? 'has distended neck veins' : o.RAP < 3 ? 'has flat neck veins' : null],
  wet: (c, a, a0, cond, o, low) => [edema(a) ?? (a.lap > c.lapMax ? 'cannot lie flat because of breathlessness' : shock(a) ? null : 'lies flat without breathlessness'),
    a.lap > c.lapMax && !edema(a) ? 'has crackles at both lung bases' : null,
    low ?? (a.ci < c.ciMin ? 'has cool hands' : null)],
  cold: (c, a, a0, cond, o, low) => [a.lap > a0.lap ? 'is breathless at rest with crackles to the mid-zones'
    : low ? (a.lap > c.lapMax ? 'has crackles at both lung bases' : null)
      : a.lap > c.lapMax ? 'is breathless crossing a room with crackles at both lung bases' : 'crosses the room with less breathlessness',
    low ?? 'has cool hands'],
  af: (c, a, a0, cond, o, low) => { const fib = inAF(cond), fast = fib && a.hr >= RATE_OK;
    return [edema(a) ?? (a.lap > c.lapMax ? 'is breathless lying flat' : low ? null : fast ? 'is breathless on exertion' : 'breathes comfortably'),
      low ?? (a.ci < c.ciMin ? 'is light-headed' : null),
      !fib ? 'has a regular pulse' : shock(a) ? `has ${fast ? 'a rapid, irregular' : 'an irregular'} pulse` : fast ? 'still has palpitations' : 'has an irregular pulse without palpitations']; },
};
/** One sentence on how the patient is at the bedside in this state. o0 is the patient at presentation. */
export function bedside(c, o, o0, cond) {
  const a = shown(o), low = lowFlow(a);
  let parts = SIGNS[c.id](c, a, shown(o0), cond, o, low).filter(Boolean);
  if (low) parts = [low, ...parts.filter((x) => x !== low)];
  if (parts.length > 2) return `The patient ${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}.`;
  return `The patient ${parts.join(/ and | with c/.test(parts[0]) ? ', and ' : ' and ')}.`;
}
/** True when the bedside findings are those of poor perfusion at rest, which the card repeats while they last. */
export const severe = (o) => !!lowFlow(shown(o));

export const CASES = [
  { id: 'dry', g: 0, start: { vol: -1000 }, actions: ['fluid', 'ntg', 'ntgoff', 'wait'], lapMax: 12, ciMin: 2.8, limits: ['sbp', 'ci', 'edema'],
    title: 'Light-headed after two days of vomiting',
    story: 'A 35-year-old with no cardiac history has been vomiting for two days and is light-headed on standing. The mouth is dry and the neck veins are flat.',
    teach: (x) => `This is a normal left ventricle with too little volume in it. The first liter raises cardiac index from ${f1(x.dry0.ci)} to ${f1(x.dryF.ci)} L/min/m² while mean LA pressure rises from ${x.dry0.lap} to ${x.dryF.lap} mmHg, as a ventricle that relaxes and distends normally turns added volume into stroke volume at a small cost in filling pressure. A second liter, given after the first, adds ${x.dryFF.sv - x.dryF.sv} mL to stroke volume and raises mean LA pressure to ${x.dryFF.lap} mmHg, as the ventricle nears the plateau of its Frank–Starling relation.` },
  { id: 'wet', g: 2, start: { vol: 1000 }, actions: ['fluid', 'diuretic', 'ntg', 'ntgoff', 'wait'], lapMax: 18, ciMin: 2.2, limits: ['sbp', 'ci', 'edema'],
    title: 'Breathless lying flat, with a week of weight gain',
    story: 'A 70-year-old with long-standing hypertension has gained several kilograms in a week and cannot lie flat. There are crackles at both lung bases, and the echocardiogram shows a thick-walled left ventricle with a normal ejection fraction and an enlarged left atrium.',
    teach: (x) => `This is grade II diastolic dysfunction, in which a stiff, slowly relaxing ventricle fills at a raised LA pressure. Slow relaxation lowers the early filling velocity (E), and the raised pressure restores it, which is why the mitral inflow pattern is called pseudonormal. A liter of diuresis lowers mean LA pressure from ${x.wet0.lap} to ${x.wetD.lap} mmHg with cardiac index at ${f1(x.wetD.ci)} L/min/m². Nitroglycerin lowers mean LA pressure to ${x.wetN.lap} mmHg by holding more blood in the veins. A liter of fluid raises mean LA pressure to ${x.wetF.lap} mmHg, where alveolar edema becomes likely, as the ventricle is on the steep part of its end-diastolic pressure–volume relation.` },
  { id: 'cold', g: 4, start: {}, actions: ['fluid', 'diuretic', 'ntg', 'ntgoff', 'wait'], lapMax: 20, ciMin: 1.5, limits: ['sbp', 'ci', 'worse'],
    title: 'Swollen legs, breathless crossing a room',
    story: 'An 80-year-old with restrictive cardiomyopathy is breathless walking across a room, with swollen legs, cool hands and crackles at both lung bases.',
    teach: (x) => `This is grade IV diastolic dysfunction, a restrictive filling pattern that persists when preload is lowered. The 2016 guideline includes it in grade III. The ventricle is so stiff that mean LA pressure is ${x.cold0.lap} mmHg at a cardiac index of ${f1(x.cold0.ci)} L/min/m². The first liter of diuresis lowers mean LA pressure to ${x.coldD.lap} mmHg with cardiac index at ${f1(x.coldD.ci)} L/min/m². A second liter, given after the first, lowers cardiac index to ${f1(x.coldDD.ci)} L/min/m², because little volume separates congestion from underfilling in a stiff ventricle. After the first liter, mean LA pressure is still above the ${CONSEQ.wet} mmHg at which lung congestion becomes likely, and cardiac index is still below ${f1(CONSEQ.ci)} L/min/m².` },
  { id: 'af', g: 1, start: { rhythm: 'af', afRate: 130 }, actions: ['fluid', 'diuretic', 'ntg', 'ntgoff', 'slow', 'sinus'], lapMax: 18, ciMin: 2.2, rateMax: RATE_OK, limits: ['sbp', 'ci', 'edema'],
    title: 'Palpitations, breathless and light-headed',
    story: 'A 65-year-old with treated hypertension has had palpitations since the morning and is light-headed and breathless on walking. The electrocardiogram shows atrial fibrillation at about 130/min. An echocardiogram last year showed a thick-walled left ventricle that relaxes slowly, with a normal ejection fraction.',
    teach: (x) => `This patient has grade I diastolic dysfunction, in which relaxation is impaired, and the arrhythmia brought on the symptoms. A slowly relaxing ventricle fills late in diastole and relies on the atrial contraction. In atrial fibrillation at ${x.af0.hr}/min, diastole is short and the atrial contraction is absent. Slowing the rate to ${x.afS.hr}/min raises stroke volume from ${x.af0.sv} to ${x.afS.sv} mL with the rhythm unchanged. Cardioversion at presentation raises it to ${x.afC.sv} mL at ${x.afC.hr}/min, through a slower rate and the return of the atrial contraction together. At the presenting rate, filling depends on a high atrial pressure, so a diuretic lowers systolic pressure to ${x.afD.sbp} mmHg and nitroglycerin lowers it to ${x.afN.sbp} mmHg.` },
];

for (const c of CASES) {
  c.actions = c.actions.map((id) => { const A = ACTIONS[id]; return { id, label: A.label, hide: A.hide, apply: (cond) => A.apply(cond, c), off: A.off, can: A.can ? (cond) => A.can(cond, c) : undefined }; });
  c.goalText = `${c.id === 'dry' ? `Cardiac index of ${f1(c.ciMin)} L/min/m² or more, with a mean LA pressure of ${c.lapMax} mmHg or less`
    : `Mean LA pressure of ${c.lapMax} mmHg or less, with a cardiac index of ${f1(c.ciMin)} L/min/m² or more`}${c.rateMax ? `, at a heart rate below ${c.rateMax}/min` : ''}.`;
  c.limitText = sentence(c.limits);
  c.goal = (o) => { const a = shown(o); return a.lap <= c.lapMax && a.ci >= c.ciMin && (!c.rateMax || a.hr < c.rateMax); };
  /** What keeps this state from the goal, as one sentence; empty at the goal. */
  c.miss = (o) => {
    const a = shown(o), m = [];
    if (a.lap > c.lapMax) m.push(`mean LA pressure is above ${c.lapMax} mmHg`);
    if (a.ci < c.ciMin) m.push(`cardiac index is below ${f1(c.ciMin)} L/min/m²`);
    if (c.rateMax && a.hr >= c.rateMax) m.push(`the heart rate is ${c.rateMax}/min or more`);
    return m.length ? `${cap(m.length > 2 ? `${m.slice(0, -1).join(', ')}, and ${m.at(-1)}` : m.join(' and '))}.` : '';
  };
  /** The limits this state has crossed, as sentences; empty when none. o0 is the patient at presentation. */
  c.crossed = (o, o0) => { const a = shown(o), a0 = shown(o0); return c.limits.filter((k) => LIMITS[k].hit(a, a0)).map((k) => LIMITS[k].said); };
}

/** The actions that apply to the patient as they are now (a patient in sinus rhythm cannot be cardioverted). */
export const available = (c, cond) => c.actions.filter((a) => !a.can || a.can(cond));

/** The patient after a list of action ids. Entry 0 is the starting state; each later entry is one action. */
export function play(c, ids) {
  let cond = { ...c.start };
  const o0 = patient(c.g, cond), said = new Set();
  const steps = [{ id: 'start', cond, o: o0, goal: c.goal(o0), harm: false, signs: bedside(c, o0, o0, cond) }];
  for (const id of ids) {
    const act = c.actions.find((x) => x.id === id), prev = steps[steps.length - 1];
    if (!act || (act.can && !act.can(cond))) throw new Error(`${id} does not apply to this patient now`);
    const label = act.label(cond);
    cond = act.apply(cond);
    const o = patient(c.g, cond), crossed = c.crossed(o, o0), goal = c.goal(o), harm = crossed.length > 0;
    const step = { id, label, cond, o, goal, crossed, harm, lost: prev.goal && !goal, miss: c.miss(o), signs: bedside(c, o, o0, cond) };
    // The findings are shown when they change, and repeated while the patient is poorly perfused at rest.
    step.signsShown = step.signs !== prev.signs ? step.signs : severe(o) ? step.signs.replace('The patient is ', 'The patient is still ') : '';
    const b = shown(prev.o), a = shown(o);
    // A quiet step changes little and leaves the patient where they were. Its mechanism is omitted if the
    // patient has already been shown it; every other step is explained, in the wording for a repeat.
    step.quiet = !harm && goal === prev.goal && Math.abs(a.sv - b.sv) < SV_STEP * b.sv && Math.abs(a.lap - b.lap) < LAP_STEP;
    const { res, mech, again, key = mech } = why(id, c, prev, step, said), seen = !!mech && said.has(key);
    if (mech) said.add(key);
    const told = !mech || (seen && step.quiet) ? '' : seen ? again ?? mech : mech;
    // what the step did to the course: back where the patient began, or a further treatment at the goal
    const back = id !== 'wait' && steps.length > 1 && JSON.stringify(a) === JSON.stringify(shown(o0)) && inAF(cond) === inAF(c.start);
    step.note = back ? 'The patient is back at the values at presentation, as this treatment undid an earlier one.'
      : id !== 'wait' && prev.goal && !prev.harm && goal && !harm ? 'The patient was already at the goal before this treatment.' : '';
    Object.assign(step, { dLAP: o.LAP - prev.o.LAP, res, mech, told, why: told ? `${res} ${told}` : res });
    steps.push(step);
  }
  return steps;
}
/** Where an action left the patient: past a limit, at the goal, or not at the goal. */
export const outcome = (s) => (s.harm ? 'limit' : s.goal ? 'goal' : 'off');
/** A finished attempt counts as solved when the goal is met and no step crossed a limit. */
export const solved = (c, ids) => { const s = play(c, ids); return s.at(-1).goal && s.every((x, i) => i === 0 || !x.harm); };

// The closing text of each case quotes the model, so its numbers are read from these actions, each given
// from presentation.
let quoted;
export function teach(c) {
  if (!quoted) {
    const [dry, wet, cold, af] = CASES, at = (k, ids) => shown(play(k, ids).at(-1).o);
    quoted = { dry0: at(dry, []), dryF: at(dry, ['fluid']), dryFF: at(dry, ['fluid', 'fluid']),
      wet0: at(wet, []), wetF: at(wet, ['fluid']), wetD: at(wet, ['diuretic']), wetN: at(wet, ['ntg']),
      cold0: at(cold, []), coldD: at(cold, ['diuretic']), coldDD: at(cold, ['diuretic', 'diuretic']),
      af0: at(af, []), afS: at(af, ['slow']), afC: at(af, ['sinus']), afD: at(af, ['diuretic']), afN: at(af, ['ntg']) };
  }
  return c.teach(quoted);
}
