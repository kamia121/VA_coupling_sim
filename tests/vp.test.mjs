// ICU diastology lab: the Vp surrogate against the directions of published findings, lateral e′ scaled from τ and
// EF with its manual override, the color M-mode measurement, every number quoted on icu.html, and the citation
// keys of that page.
// Run with: node tests/vp.test.mjs
import { readFileSync } from 'node:fs';
import { VP, vpFrom, garcia, nagueh, PATIENTS, VOLS, icuState, bedState, withEp, patientById, EP, epFactor, mmodeField, measuredVp, MM, onNorepinephrine, NE_RATE } from '../site/js/vpcore.js';
import { CUT, CUT25, MV_AREA, mapSetFor } from '../site/js/diastcore.js';
import { presetById, INTERVENTIONS } from '../site/js/presets.js';
import { NORMAL } from '../site/js/engine.js';
import { DRUG } from '../site/js/pharm.js';
import { REF_INDEX } from '../site/js/refs.js';

let failed = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) failed++;
}
function q(where, value, target, tol) {
  const ok = Math.abs(value - target) <= tol;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${where}: ${value.toFixed(3)} (quoted ${target})`);
  if (!ok) failed++;
}
const r0 = (x) => Math.round(x);
// a Simulator preset on this page's solver, before norepinephrine
const lab0 = (id, extra = {}) => ({ ...presetById(id).params, mvArea: MV_AREA, ...extra });

// ---------- the surrogate ----------
check('Vp falls as τ lengthens at a fixed EF (Garcia 2000: Vp against τ, r = 0.78 and 0.86)', vpFrom(40, 0.55) > vpFrom(60, 0.55) && vpFrom(60, 0.55) > vpFrom(80, 0.55));
check('Vp rises with EF at a fixed τ above an EF of 30% and is flat below it (Ohte 2001)',
  vpFrom(40, 0.6) > vpFrom(40, 0.45) && vpFrom(40, 0.45) > vpFrom(40, 0.31) && vpFrom(40, 0.2) === vpFrom(40, 0.3));
check('the constants quoted on icu.html', VP.tauN === 36 && VP.c0 === 45 && VP.c1 === 0.93 && VP.efBreak === 30 && EP.efBreak === 50 && EP.perPoint === 0.01);
check('the e′ factor is 1 at an EF of 50% or more and falls by 1% for each point below it',
  epFactor(0.5) === 1 && epFactor(0.7) === 1 && Math.abs(epFactor(0.4) - 0.9) < 1e-12 && Math.abs(epFactor(0.2) - 0.7) < 1e-12);
check('Garcia 1997 and Nagueh 1997 regressions', Math.abs(garcia(1) - 9.87) < 1e-9 && Math.abs(nagueh(10) - 14.3) < 1e-9);

// ---------- each patient ----------
const S = {};
for (const p of PATIENTS) {
  S[p.id] = { vol: Object.fromEntries(VOLS.map((v) => [v, icuState(p.id, { vol: v })])), ino: icuState(p.id, { ino: true }), af: icuState(p.id, { af: true }) };
}
const base = (id) => S[id].vol[0];

for (const id of ['hfref', 'septicCM']) {
  const b = base(id), lo = S[id].vol[-1000], hi = S[id].vol[1000];
  // Garcia 2000 reduced preload (caval occlusion, partial bypass): E fell by 23% in patients and Vp did not change significantly
  check(`${id}: with 1 L removed, E falls by more than 20% while Vp changes by less than 10%; with 1 L added, Vp changes by less than 10% (Garcia 2000)`,
    Math.abs(lo.Vp / b.Vp - 1) < 0.1 && Math.abs(hi.Vp / b.Vp - 1) < 0.1 && lo.E / b.E - 1 < -0.2,
    `Vp ${lo.Vp.toFixed(0)}/${b.Vp.toFixed(0)}/${hi.Vp.toFixed(0)}, E ${lo.E.toFixed(0)}/${b.E.toFixed(0)}/${hi.E.toFixed(0)}`);
  const seq = VOLS.map((v) => S[id].vol[v]);
  check(`${id}: E/Vp rises with every rise in mean LA pressure across the volume steps`,
    seq.every((s, i) => i === 0 || (s.LAP > seq[i - 1].LAP && s.EVp > seq[i - 1].EVp)), seq.map((s) => `${s.LAP.toFixed(1)}:${s.EVp.toFixed(2)}`).join(' '));
}
check('the inotrope raises Vp in every patient (Görgülü 2004)', PATIENTS.every((p) => S[p.id].ino.Vp > base(p.id).Vp), PATIENTS.map((p) => `${base(p.id).Vp.toFixed(0)}→${S[p.id].ino.Vp.toFixed(0)}`).join(' '));
check('the inotrope leaves the τ parameter unchanged', PATIENTS.every((p) => S[p.id].ino.sol.q.tau === base(p.id).sol.q.tau || (S[p.id].ino.sol.q.tau === undefined && base(p.id).sol.q.tau === undefined)));
check('hyperdynamic ventricle with slow relaxation: Vp at least 45 cm/s while lateral e′ is below the ASE/EACVI cutoff',
  base('vasoTau').Vp >= 45 && base('vasoTau').ep < CUT.ep, `${base('vasoTau').Vp.toFixed(0)}, ${base('vasoTau').ep.toFixed(1)}`);
check('AF is solved for every patient', PATIENTS.every((p) => Number.isFinite(S[p.id].af.Vp) && Number.isFinite(S[p.id].af.EVp)));

// ---------- the septic patients on norepinephrine ----------
{
  const bare = { septicCM: lab0('septicCM'), vasoTau: lab0('vasoplegia', { tau: 0.06 }) };
  for (const id of ['septicCM', 'vasoTau']) {
    const below = bedState(onNorepinephrine(bare[id], NE_RATE[id] - 0.02), {}).o.MAP;
    q(`${id}: MAP on norepinephrine ${NE_RATE[id]} µg/kg/min`, base(id).o.MAP, 66, 0.5);
    check(`${id}: ${NE_RATE[id]} µg/kg/min is the lowest rate on the Shock lab's 0.02 step with a MAP of 65 mmHg or more`,
      base(id).o.MAP >= 65 && below < 65 && Math.abs(NE_RATE[id] / DRUG.norepinephrine.step - Math.round(NE_RATE[id] / DRUG.norepinephrine.step)) < 1e-9, `${below.toFixed(1)} at ${(NE_RATE[id] - 0.02).toFixed(2)}`);
  }
  q('septic cardiomyopathy without norepinephrine: MAP', bedState(bare.septicCM, {}).o.MAP, 47, 0.5);
  q('septic vasoplegia without norepinephrine: MAP', bedState(bare.vasoTau, {}).o.MAP, 38, 0.5);
  // every state the page can show: no ventricle is ischemic under the engine's supply and demand rule
  let worst = 1, where = '';
  for (const p of PATIENTS) for (const af of [false, true]) for (const ino of [false, true]) for (const vol of VOLS) {
    const s = af || (ino && vol) ? icuState(p.id, { vol, ino, af }) : ino ? S[p.id].ino : S[p.id].vol[vol];
    const h = s.sol.r.hemo, m = Math.min(h.ischL, h.ischR);
    if (m < worst) { worst = m; where = `${p.id} vol ${vol} ino ${ino} af ${af}`; }
  }
  check('no ventricle is ischemic in any of the 100 states of the page', worst > 0.99, `lowest factor ${worst.toFixed(3)} ${where}`);
  // The margin, unrounded: one state lies 1% above the threshold (the page says so), and every other state 30% or more
  const margins = [];
  for (const p of PATIENTS) for (const af of [false, true]) for (const ino of [false, true]) for (const vol of VOLS) {
    const s = af || (ino && vol) ? icuState(p.id, { vol, ino, af }) : ino ? S[p.id].ino : S[p.id].vol[vol];
    margins.push([Math.min(s.sol.r.hemo.supplyL, s.sol.r.hemo.supplyR), `${p.id} vol ${vol} ino ${ino} af ${af}`, s]);
  }
  margins.sort((a, b) => a[0] - b[0]);
  const edge = margins[0];
  check('the lowest coronary supply over demand is in septic vasoplegia with the inotrope after 1 L is removed, in sinus rhythm',
    edge[1] === 'vasoTau vol -1000 ino true af false', edge[1]);
  check('in that state LV supply exceeds demand by 1% (unrounded margin above 0.5%)', edge[0] > 1.005 && edge[0] < 1.015, edge[0].toFixed(4));
  check('every other state has a supply at least 30% above demand', margins[1][0] > 1.3, `${margins[1][0].toFixed(3)} ${margins[1][1]}`);
  q('MAP in that state', edge[2].o.MAP, 39, 0.5);
  // the fixed rate: MAP as the tile shows it
  const septic = margins.filter((m) => /^(septicCM|vasoTau) /.test(m[1]));
  q('septic patients: states with a displayed MAP below 65 mmHg, of 40', septic.filter((m) => Math.round(m[2].o.MAP) < 65).length, 20, 0);
  q('septic patients: number of states', septic.length, 40, 0);
  q('lowest displayed MAP of the septic patients', Math.min(...septic.map((m) => Math.round(m[2].o.MAP))), 39, 0);
  // what norepinephrine does at the as-found volume
  const un = { septicCM: bedState(bare.septicCM, {}), vasoTau: bedState(bare.vasoTau, {}) };
  q('septic cardiomyopathy without norepinephrine: mean LAP', un.septicCM.LAP, 7.3, 0.05);
  q('septic cardiomyopathy on norepinephrine: mean LAP', base('septicCM').LAP, 10.7, 0.05);
  q('septic cardiomyopathy without norepinephrine: Vp', un.septicCM.Vp, 52, 0.5);
  q('septic vasoplegia without norepinephrine: mean LAP', un.vasoTau.LAP, 5.4, 0.05);
  q('septic vasoplegia on norepinephrine: mean LAP', base('vasoTau').LAP, 8.0, 0.05);
  q('septic vasoplegia without norepinephrine: Vp', un.vasoTau.Vp, 50, 0.5);
  // MAP is the time average of aortic pressure and lies above the one-third rule
  // the page compares the pressures as the tiles show them, so the difference is taken from the rounded values
  const third = (s) => r0(s.o.MAP) - (r0(s.o.DBP) + (r0(s.o.SBP) - r0(s.o.DBP)) / 3);
  q('septic cardiomyopathy: displayed MAP above diastolic plus a third of the pulse pressure, about 6 mmHg', third(base('septicCM')), 6, 0.5);
  q('septic vasoplegia: displayed MAP above diastolic plus a third of the pulse pressure, about 6 mmHg', third(base('vasoTau')), 6, 0.5);
  // the displayed MAP against the geometric mean of the displayed systolic and diastolic pressures (Chemla 2005)
  const geo = (id) => { const o = base(id).o; return r0(o.MAP) - Math.sqrt(r0(o.SBP) * r0(o.DBP)); };
  check('five patients on the page', PATIENTS.length === 5);
  check('the simulated MAP exceeds the geometric mean in all five patients', PATIENTS.every((p) => geo(p.id) > 0.5), PATIENTS.map((p) => `${p.id} ${geo(p.id).toFixed(1)}`).join(', '));
  q('dilated ventricle: MAP above the geometric mean, mmHg', geo('hfref'), 1, 0.5);
  check('the dilated ventricle has the smallest difference', PATIENTS.every((p) => geo(p.id) >= geo('hfref')));
  q('normal ventricle: MAP above the geometric mean, mmHg', geo('normal'), 6, 0.5);
  q('restrictive ventricle: MAP above the geometric mean, mmHg', geo('g3'), 5, 0.5);
  check('the normal and restrictive ventricles have the two largest differences', ['septicCM', 'vasoTau', 'hfref'].every((id) => geo(id) < Math.min(geo('normal'), geo('g3'))));
}

// ---------- lateral e′ ----------
const states = (id) => [...VOLS.map((v) => S[id].vol[v]), S[id].ino, S[id].af];
check('with an EF of 50% or more, e′ is the Diastolic lab\'s e′ scaled from τ alone',
  PATIENTS.every((p) => states(p.id).every((s) => s.EF < 0.5 || s.ep === s.epTau)));
check('with an EF below 50%, e′ is the τ-scaled e′ reduced by the EF factor',
  PATIENTS.every((p) => states(p.id).every((s) => s.EF >= 0.5 || (s.ep < s.epTau && Math.abs(s.ep - s.epTau * epFactor(s.EF)) < 1e-12))));
check('dilated ventricle: e′ within one SD of 6.2 ± 1.9 cm/s (patients hospitalized with an EF of 24.7%, Olson 2008)',
  Math.abs(base('hfref').ep - 6.2) <= 1.9, base('hfref').ep.toFixed(2));
for (const p of PATIENTS) {
  const seq = VOLS.map((v) => S[p.id].vol[v]);
  check(`${p.id}: E/e′ rises with every rise in mean LA pressure across the volume steps`,
    seq.every((s, i) => i === 0 || (s.LAP > seq[i - 1].LAP && s.Eep > seq[i - 1].Eep)), seq.map((s) => `${s.LAP.toFixed(1)}:${s.Eep.toFixed(1)}`).join(' '));
}
// a manual e′ holds through every change of patient, volume, inotrope and rhythm, and changes nothing else
{
  const keep = ['LAP', 'E', 'EF', 'Vp', 'EVp', 'pcwpVp', 'epAuto'];
  let ok = true;
  for (const p of PATIENTS) for (const s of states(p.id)) {
    const m = withEp(s, 4.5);
    ok &&= m.ep === 4.5 && m.epManual && Math.abs(m.Eep - s.E / 4.5) < 1e-12 && Math.abs(m.pcwpEep - nagueh(s.E / 4.5)) < 1e-12 && keep.every((k) => m[k] === s[k]);
    ok &&= !s.epManual && withEp(s, null).ep === s.epAuto;
  }
  // the same through icuState's own option
  const direct = icuState('hfref', { vol: 500, ino: true, ep: 4.5 }), auto = icuState('hfref', { vol: 500, ino: true });
  check('a manual e′ holds in every patient and state and leaves LA pressure, E, EF, Vp and E/Vp unchanged',
    ok && direct.ep === 4.5 && direct.epManual && direct.LAP === auto.LAP && direct.Vp === auto.Vp);
}
// combined systolic and diastolic failure: the dilated ventricle with slower relaxation and a stiffer chamber
{
  const params = { ...patientById('hfref').params, tau: 0.05, lvBeta: 0.03 };
  const c0 = bedState(params), c1 = bedState(params, { vol: 1000 }), h = base('hfref');
  check('combined failure: e′ falls below that of the dilated ventricle, through both τ and EF, and stays within one SD of Olson 2008',
    c0.ep < h.ep && c0.epTau < h.epTau && c0.ep < c0.epTau && c0.ep >= 6.2 - 1.9, `${c0.ep.toFixed(2)} (τ alone ${c0.epTau.toFixed(2)}) against ${h.ep.toFixed(2)}`);
  check('combined failure: mean LA pressure, E/e′ and E/Vp are all higher than in the dilated ventricle',
    c0.LAP > h.LAP && c0.Eep > h.Eep && c0.EVp > h.EVp, `LAP ${c0.LAP.toFixed(1)}, E/e′ ${c0.Eep.toFixed(1)}, E/Vp ${c0.EVp.toFixed(2)}`);
  const within = (s) => Math.abs(s.pcwpEep - s.LAP) <= 2 * 3.8 && Math.abs(s.pcwpVp - s.LAP) <= 2 * 3.8;
  check('combined failure: both estimates rise with a liter of fluid and stay within twice the 3.8 mmHg SD of the Doppler–catheter difference (Nagueh 1997)',
    c1.pcwpEep > c0.pcwpEep && c1.pcwpVp > c0.pcwpVp && within(c0) && within(c1),
    `LAP ${c0.LAP.toFixed(1)}→${c1.LAP.toFixed(1)}, from E/e′ ${c0.pcwpEep.toFixed(1)}→${c1.pcwpEep.toFixed(1)}, from E/Vp ${c0.pcwpVp.toFixed(1)}→${c1.pcwpVp.toFixed(1)}`);
  const m = withEp(c0, 3);
  check('combined failure: a manual e′ holds and leaves the hemodynamics unchanged', m.ep === 3 && m.LAP === c0.LAP && m.Vp === c0.Vp);
}

// ---------- color M-mode ----------
for (const p of PATIENTS) {
  const s = base(p.id), F = mmodeField(s.sol.r, s.Vp);
  const at = [0.3, 0.4, 0.5, 0.6, 0.7].map((k) => measuredVp(F, k * F.E));
  check(`${p.id}: the slope of the first aliasing contour with the Nyquist limit at half of E equals Vp`, Math.abs(measuredVp(F, MM.nyqShare * F.E) / s.Vp - 1) < 0.005,
    `${measuredVp(F, MM.nyqShare * F.E).toFixed(1)} against ${s.Vp.toFixed(1)}`);
  check(`${p.id}: the measured slope does not rise with the Nyquist limit, and the front speed is within 1.4 × Vp`,
    at.every((v, i) => i === 0 || v <= at[i - 1] + 0.5) && F.c >= s.Vp && F.c <= 1.4 * s.Vp, `${at.map((v) => v.toFixed(0)).join('/')}, c ${F.c.toFixed(0)}`);
}

// ---------- numbers quoted in icu.html ----------
{
  const h = S.hfref.vol, c = S.septicCM.vol, g = base('g3'), v = base('vasoTau');
  // reduced ejection fraction
  q('dilated ventricle EF, %', base('hfref').EF * 100, 22, 0.5);
  q('dilated ventricle Vp with 1 L removed', h[-1000].Vp, 40, 0.5);
  q('dilated ventricle Vp with 1 L added', h[1000].Vp, 35, 0.5);
  q('dilated ventricle E/Vp with 1 L removed', h[-1000].EVp, 1.36, 0.005);
  q('dilated ventricle E/Vp with 1 L added', h[1000].EVp, 2.37, 0.005);
  q('dilated ventricle LAP with 1 L removed', h[-1000].LAP, 7, 0.5);
  q('dilated ventricle LAP with 1 L added', h[1000].LAP, 21, 0.5);
  q('dilated ventricle lateral e′ as found', h[0].ep, 8.1, 0.05);
  q('dilated ventricle estimate from E/e′ with 1 L removed', h[-1000].pcwpEep, 11, 0.5);
  q('dilated ventricle estimate from E/e′ with 1 L added', h[1000].pcwpEep, 15, 0.5);
  q('dilated ventricle estimate from E/Vp with 1 L removed', h[-1000].pcwpVp, 12, 0.5);
  q('dilated ventricle estimate from E/Vp with 1 L added', h[1000].pcwpVp, 17, 0.5);
  q('septic cardiomyopathy EF, %', base('septicCM').EF * 100, 37, 0.5);
  q('septic cardiomyopathy LAP as found', c[0].LAP, 11, 0.5);
  q('septic cardiomyopathy LAP with 1 L', c[1000].LAP, 18, 0.5);
  q('septic cardiomyopathy E/Vp as found', c[0].EVp, 1.80, 0.005);
  q('septic cardiomyopathy E/Vp with 1 L', c[1000].EVp, 2.32, 0.005);
  q('septic cardiomyopathy fall in Vp with 1 L, cm/s (rounded values)', r0(c[0].Vp) - r0(c[1000].Vp), 3, 0);
  // restrictive filling, preserved EF
  q('grade III EF, %', g.EF * 100, 55, 0.5);
  q('grade III estimate from E/Vp', g.pcwpVp, 19.1, 0.05);
  q('grade III estimate from E/e′', g.pcwpEep, 21.0, 0.05);
  q('grade III mean LAP', g.LAP, 19.2, 0.05);
  check('grade III: E/Vp lies within 1 mmHg of mean LA pressure and E/e′ overestimates it by 1–2 mmHg', Math.abs(g.pcwpVp - g.LAP) < 1 && g.pcwpEep - g.LAP > 1 && g.pcwpEep - g.LAP < 2);
  // confounding
  q('vasoplegia fitted τ, ms', v.e.tauMs, 62, 0.5);
  q('vasoplegia EF, %', v.EF * 100, 70, 0.5);
  q('vasoplegia Vp', v.Vp, 48, 0.5);
  q('normal ventricle EF, %', base('normal').EF * 100, 57, 0.5);
  q('Vp at the vasoplegic patient\'s τ with the normal ventricle\'s EF', vpFrom(v.e.tauMs, base('normal').EF), 41, 0.5);
  q('vasoplegia lateral e′', v.ep, 7.0, 0.05);
  q('ASE/EACVI lateral e′ cutoff', CUT.ep, 10, 0);
  q('2025 ASE lateral e′ cutoff', CUT25.epLat, 7, 0);
  check('vasoplegia lateral e′ lies within 0.15 cm/s of the 2025 criterion, which the page calls its boundary', Math.abs(v.ep - CUT25.epLat) < 0.15, v.ep.toFixed(2));
  q('normal ventricle Vp', base('normal').Vp, 69, 0.5);
  q('vasoplegia estimate from E/e′', v.pcwpEep, 16.7, 0.05);
  q('vasoplegia estimate from E/Vp', v.pcwpVp, 13.9, 0.05);
  q('vasoplegia mean LAP', v.LAP, 8.0, 0.05);
  check('both estimates overestimate mean LAP in septic vasoplegia as found', v.pcwpEep > v.LAP + 1 && v.pcwpVp > v.LAP + 1);
  // the prompt above the controls
  q('septic vasoplegia E/Vp as found', v.EVp, 1.76, 0.005);
  check('the two septic patients have nearly the same E/Vp, unequal mean LAP, and lateral E/e′ ranks them the other way',
    Math.abs(c[0].EVp - v.EVp) < 0.05 && c[0].LAP - v.LAP > 2 && c[0].pcwpEep < v.pcwpEep - 2,
    `E/Vp ${c[0].EVp.toFixed(2)} and ${v.EVp.toFixed(2)}, LAP ${c[0].LAP.toFixed(1)} and ${v.LAP.toFixed(1)}, estimate from E/e′ ${c[0].pcwpEep.toFixed(1)} and ${v.pcwpEep.toFixed(1)}`);
  check('both septic patients have separate E and A as found, in sinus rhythm without the inotrope', !c[0].e.merged && !v.e.merged);
  q('septic cardiomyopathy Vp as found', c[0].Vp, 47, 0.5);
  q('septic cardiomyopathy Vp with the inotrope', S.septicCM.ino.Vp, 57, 0.5);
  q('septic cardiomyopathy E as found', c[0].E, 84, 0.5);
  q('septic cardiomyopathy E with the inotrope', S.septicCM.ino.E, 92, 0.5);
  // the estimate and the pressure as the table shows them, to one decimal
  const d1 = (x, y) => Math.round((Number(x.toFixed(1)) - Number(y.toFixed(1))) * 10) / 10;
  check('septic cardiomyopathy with the inotrope: E rises, the estimate from E/Vp falls by 1.0 mmHg and mean LAP by 1.4 mmHg',
    S.septicCM.ino.E > c[0].E && d1(c[0].pcwpVp, S.septicCM.ino.pcwpVp) === 1 && d1(c[0].LAP, S.septicCM.ino.LAP) === 1.4,
    `E ${c[0].E.toFixed(1)} → ${S.septicCM.ino.E.toFixed(1)}, estimate ${c[0].pcwpVp.toFixed(2)} → ${S.septicCM.ino.pcwpVp.toFixed(2)}, LAP ${c[0].LAP.toFixed(2)} → ${S.septicCM.ino.LAP.toFixed(2)}`);
  // the inotrope in septic vasoplegia
  const vi = S.vasoTau.ino;
  q('vasoplegia Vp with the inotrope', vi.Vp, 48, 0.5);
  q('vasoplegia mean LAP with the inotrope', vi.LAP, 10.2, 0.05);
  q('vasoplegia heart rate as found', v.o.HR, 87, 0.5);
  q('vasoplegia heart rate with the inotrope', vi.o.HR, 99, 0.5);
  q('vasoplegia MAP with the inotrope', vi.o.MAP, 65, 0.5);
  q('vasoplegia rise in cardiac output with the inotrope, %', (vi.o.CO / v.o.CO - 1) * 100, 6, 0.5);
  check('with the inotrope E and A form one wave in septic vasoplegia as found, and separate waves without it', vi.e.merged === true && !v.e.merged);
  {
    const p = patientById('vasoTau').params, full = { ...NORMAL, ...p };
    const hr = bedState({ ...p, hr: full.hr + 10, mapSet: mapSetFor(p) }, {});
    q('vasoplegia: rise in mean LAP with the heart rate set 10/min higher alone, mmHg', d1(hr.LAP, v.LAP), 1.1, 0);
    const d = INTERVENTIONS.find((x) => x.id === 'dobut').apply(full);
    q('the inotrope multiplies SVR by 0.9', d.svr / full.svr, 0.9, 1e-9);
    const sv = bedState({ ...p, svr: full.svr * 0.9, mapSet: mapSetFor(p) }, {});
    q('vasoplegia: rise in mean LAP with SVR lowered by 10% alone, mmHg', d1(sv.LAP, v.LAP), 0.5, 0);
    check('with SVR lowered alone, MAP falls and the reflex raises the heart rate and the stressed volume',
      sv.o.MAP < v.o.MAP - 1 && sv.o.HR > v.o.HR + 1 && sv.sol.r.eff.vStressed > v.sol.r.eff.vStressed + 5,
      `MAP ${v.o.MAP.toFixed(1)} → ${sv.o.MAP.toFixed(1)}, HR ${v.o.HR.toFixed(1)} → ${sv.o.HR.toFixed(1)}, stressed volume ${v.sol.r.eff.vStressed.toFixed(0)} → ${sv.sol.r.eff.vStressed.toFixed(0)}`);
    check('the simulated inotrope changes no relaxation parameter', !Object.keys(d).some((k) => /tau/i.test(k)), Object.keys(d).join(', '));
  }
  q('volume steps with one wave in septic vasoplegia with the inotrope, of 5', VOLS.filter((vol) => (vol ? icuState('vasoTau', { vol, ino: true }) : vi).e.merged).length, 4, 0);
  check('no patient has merged E and A at the as-found volume without the inotrope, or in AF',
    PATIENTS.every((p) => !base(p.id).e.merged && !S[p.id].af.e.merged));
  // the opening: in the dilated ventricle the estimate from E/Vp lies above mean LAP with 1 L removed and below it with 1 L added
  check('dilated ventricle, without the inotrope: the estimate from E/Vp overestimates mean LAP with 1 L removed and underestimates it with 1 L added',
    r0(h[-1000].pcwpVp) > r0(h[-1000].LAP) && r0(h[1000].pcwpVp) < r0(h[1000].LAP),
    `${h[-1000].pcwpVp.toFixed(1)} against ${h[-1000].LAP.toFixed(1)}, ${h[1000].pcwpVp.toFixed(1)} against ${h[1000].LAP.toFixed(1)}`);
  // limitations
  q('dilated ventricle Vp as found', h[0].Vp, 38, 0.5);
  q('normal ventricle Vp', base('normal').Vp, 69, 0.5);
  q('dilated ventricle E as found', h[0].E, 74, 0.5);
  q('dilated ventricle E with the inotrope', S.hfref.ino.E, 89, 0.5);
  q('dilated ventricle LAP as found', h[0].LAP, 14, 0.5);
  q('dilated ventricle LAP with the inotrope', S.hfref.ino.LAP, 12, 0.5);
  check('dilated ventricle with the inotrope: E/Vp rises while LAP falls', S.hfref.ino.EVp > h[0].EVp && S.hfref.ino.LAP < h[0].LAP);
}

// ---------- citations ----------
const html = readFileSync(new URL('../site/icu.html', import.meta.url), 'utf8');
const keys = [...html.matchAll(/data-ref="([^"]+)"/g)].flatMap((m) => m[1].split(',').map((k) => k.trim()));
const missing = keys.filter((k) => !REF_INDEX[k]);
check('every reference cited on icu.html is in the bibliography', missing.length === 0, missing.join(', '));

console.log(failed ? `\n${failed} check(s) failed` : '\nall Vp checks passed');
process.exit(failed ? 1 : 0);
