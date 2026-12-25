// Diastolic dysfunction lab: grades 0–IV of LV diastolic dysfunction on the same circulation model,
// their Doppler echocardiogram, and how each tolerates volume, afterload and atrial fibrillation.
// Pure functions, no DOM, so node tests and the cohort generator run the same code.
//
// All parameter sets are synthetic. They were chosen so that each grade reproduces the mitral inflow
// pattern and the filling pressure that define it (Nishimura 1997, Nagueh 2016); they are not patient data.
import { simulate, NORMAL } from './engine.js';

export const BSA = 1.9;          // m², for indexed values
export const MV_AREA = 4;        // cm², effective mitral inflow orifice (Bernoulli term and Doppler velocity)
// Inertance of the mitral inflow column (engine mvInert), mmHg·s²/mL: ρ·l/A for a column about 2.5 cm long
// through a 4 cm² orifice. With it, early filling is no longer slaved to the instantaneous transmitral
// gradient. Inflow accelerates over the first 65–110 ms of early filling and carries on after the gradient
// reverses, so the deceleration time falls as the chamber stiffens and E responds to mean LA pressure (from
// grade I to grade II; in grades II–IV it stays at 90–95 cm/s). With quasi-static inflow, E stayed near
// 80 cm/s whatever the filling pressure.
export const MV_INERT = 5e-4;
export const FS = 0.4;           // share of an intravascular volume change that becomes stressed volume (as in the Shock lab)
export const V_MIN = 300;        // mL, the smallest stressed volume simulated (about a 1-L loss from normal)
const TAU_N = 0.036;             // s, fitted τ of the normal heart
const EP_N = 12;                 // cm/s, lateral e′ of the normal heart (Nagueh 1997: 12 ± 2.8)

// Lateral annular e′. The model has no long axis, so e′ is not integrated with the circulation; it is
// computed from two of the three determinants Opdahl 2009 measured in instrumented dogs. The first is the
// rate of relaxation, as the fitted τ. The second is lengthening load, measured there as LV transmural
// pressure at mitral valve opening, which the model has. Its weight falls as relaxation slows, because the
// load effect on e′ is reduced once relaxation is impaired (ASE 2025): in Taraldsen 2024, about a liter of
// volume raised E and e′ together in subjects with a normal filling pressure, leaving E/e′ unchanged, and
// raised E alone in those with a raised filling pressure, so that E/e′ rose by about 2.4.
// The third determinant, restoring forces, is absent: the relaxed chamber in this model never develops a
// negative pressure, so it has no equilibrium volume below which recoil would add to e′.
// epLoad and epLoadTau were chosen so that a liter of fluid raises lateral e′ by about a sixth in the
// normal ventricle and changes it by about 6% or less in the late grades.
export const EP = { lat: EP_N, tau: TAU_N * 1000, load: 0.42, loadTau: 6, sept: 0.8 };
/** Lateral e′ (cm/s) for a fitted τ (ms) and an LV transmural pressure at mitral valve opening (mmHg). */
export function annulusEp(tauMs, pMvo, pMvoRef = PMVO_N) {
  const rel = EP.tau / tauMs;
  const load = 1 + EP.load * Math.pow(rel, EP.loadTau) * (pMvo - pMvoRef) / 10;
  return EP.lat * rel * Math.max(0.4, load);
}

// LA reservoir strain is scaled from the total emptying fraction of the model atrium, which has no wall to
// deform: longitudinal strain and emptying fraction both measure how far the atrium is stretched at the end
// of ventricular systole relative to its smallest volume. LARS_N calibrates the reference simulation of the
// normal patient (see the reference values below) to the 39% (95% CI 38–41) that Pathan 2017 found across 2,542
// healthy subjects; the normal patient as displayed reads 40%.
export const LARS_N = 39;
const LA_SCALE = 0.7;            // echo LA volume per model LA volume (the model atrium holds more than an echo LA)

// Grades. Each one adds to the grade before it: slower relaxation (τ), a steeper EDPVR (β, A), atrial
// remodeling (larger LA, stiffer LA, first a stronger then a weaker atrial kick), volume retention,
// arterial stiffening and, in the late grades, pulmonary vascular disease.
// The LA contracts with a length–tension plateau and a force–velocity limit (engine laPiso, laKej) in
// every grade, so that a stretched atrium neither develops unbounded pressure nor empties at an
// unbounded rate; laEmax sets the ascending limb and was refitted to each grade's A wave. Atrial
// contraction lasts 140 ms and so ends 10 ms after the QRS, and the venoatrial junction narrows as the
// atrium contracts (pvSleeve, set per grade and not measured), which limits reflux into the pulmonary veins.
// The AV plane follows LV volume (engine baseTrack): it descends as the ventricle ejects and returns as it
// fills, so that pulmonary venous inflow falls to a minimum at mitral valve opening and does not reverse
// between the S and D waves (Appleton 1997). The atrial capacity gained per mL ejected (baseAlpha) is 0.15,
// and less in grades III and IV, whose long-axis systolic motion is smaller. The junction and the descent
// together shape the pulmonary venous S and D waves.
// Grades II–IV lower the atrial length–tension plateau (laPiso): a dilated, diseased atrium gains little
// developed pressure from further stretch (active emptying fraction declines, Anwar 2007), so that fluid
// raises E without a matching rise in A. The values are chosen, not measured.
const ATRIUM = { laPiso: 80, laKej: 0.0015, pvSleeve: 3, aDur: 0.14, mvInert: MV_INERT, baseTrack: 1, baseAlpha: 0.3, pcdAtrial: 0.25 };
const G1 = { ...ATRIUM, pvSleeve: 9, tau: 0.065, lvBeta: 0.033, lvA: 0.24, lvEes: 2.622, lvMass: 1.2, laV0: 16, laEmax: 4.8, laEmin: 0.2, baseAlpha: 0.2,
  vStressed: 709, svr: 1.106, cSys: 1.6, zcAo: 0.079 };
// The pericardium over the atria follows a share of the ventricular volume change (engine pcdAtrial): 0.25 in
// grades I–IV and 0.5 in the normal patient. Neither was measured. With 0.25, a liter of fluid lowers the systolic
// fraction of pulmonary venous flow in the grades with dysfunction (Kuecherer 1990); with 0.5 the systolic and
// the diastolic flow integral of the normal patient both rise (Spinelli 2002) and the ratio of the two rises
// slightly, far less than in dogs (Hoit 1993).
export const GRADES = [
  { id: 0, key: 'g0', roman: '0', label: 'Normal diastolic function', short: 'Normal', params: { ...ATRIUM, mvArea: MV_AREA, laEmax: 1.8, pvSleeve: 9, pcdAtrial: 0.5, vStressed: 780, svr: 0.925 },
    text: 'Relaxation and chamber stiffness are normal. Most LV filling occurs in early diastole, driven by the suction gradient of relaxation, so that E exceeds A and lateral e′ is normal.' },
  { id: 1, key: 'g1', roman: 'I', label: 'Grade I: impaired relaxation', short: 'Grade I', params: { ...G1, mvArea: MV_AREA },
    text: 'Impaired relaxation at a normal filling pressure. With τ near 70 ms, LV pressure is still falling at mitral valve opening, the early transmitral gradient narrows and E declines, while a stronger atrial kick raises A; E/A falls below 0.8 and the deceleration time lengthens. Mean LA pressure remains normal at rest.' },
  { id: 2, key: 'g2', roman: 'II', label: 'Grade II: pseudonormal', short: 'Grade II',
    params: { ...G1, mvArea: MV_AREA, tau: 0.064, lvBeta: 0.038, lvA: 0.27, lvEes: 2.917, lvMass: 1.35, laV0: 60, laPiso: 19, pvSleeve: 4, laEmax: 4, laEmin: 0.34,
      vStressed: 1000, svr: 1.192, cSys: 1.35, zcAo: 0.093, pvr: 0.06 },
    text: 'The pseudonormal pattern. Relaxation remains slow and chamber stiffness has increased, but a raised mean LA pressure restores the early transmitral gradient and returns E/A to the normal range. The relatively preload-independent indices stay abnormal: e′ is low, E/e′ is raised and the LA is enlarged. Preload reduction uncovers the impaired relaxation pattern.' },
  { id: 3, key: 'g3', roman: 'III', label: 'Grade III: restrictive, reversible', short: 'Grade III',
    params: { ...G1, mvArea: MV_AREA, tau: 0.068, lvBeta: 0.05, lvA: 0.3, lvEes: 2.999, lvMass: 1.45, laV0: 75, laPiso: 10.5, pvSleeve: 3, laEmax: 1.1, laEmin: 0.4, baseAlpha: 0.18,
      vStressed: 1040, svr: 1.238, cSys: 1.3, zcAo: 0.097, pvr: 0.09, cPa: 2.6 },
    text: 'Reversible restrictive filling. A stiff LV fills from a stiff atrium at high pressure, so that E is tall with a short deceleration time, and the atrial kick contributes little against a full, stiff ventricle. Preload reduction returns the pattern toward pseudonormal.' },
  { id: 4, key: 'g4', roman: 'IV', label: 'Grade IV: restrictive, fixed', short: 'Grade IV',
    params: { ...G1, mvArea: MV_AREA, tau: 0.07, lvBeta: 0.068, lvA: 0.34, lvEes: 3.018, lvMass: 1.5, laV0: 80, laPiso: 15, pvSleeve: 6, laEmax: 1.1, laEmin: 0.5, baseAlpha: 0.16,
      vStressed: 1148, svr: 1.238, cSys: 1.3, zcAo: 0.097, pvr: 0.14, cPa: 2.0, rvEes: 0.6, rvMass: 1.3, hr: 78 },
    text: 'Fixed restrictive filling. Chamber stiffness is high enough that the restrictive pattern persists after preload reduction. Mean LA pressure is high at rest, retrograde transmission of that pressure has produced pulmonary hypertension, and the atrial kick contributes little. Of the five grades, this one has the narrowest volume window.' },
];

// Chronic hypertension resets the baroreflex: the set point is the MAP the grade has without the reflex.
const setPoints = new Map();
export function mapSetFor(p) {
  const k = JSON.stringify(p);
  if (!setPoints.has(k)) setPoints.set(k, simulate({ ...p, baro: 0 }).hemo.MAP);
  return setPoints.get(k);
}

/**
 * Parameters for a grade (or an individual) under a set of interventions.
 * cond: { vol: intravascular volume change, mL; svrX: afterload multiplier; recruit: mL moved into the
 *   stressed volume; breath: 'vent' | 'sbt' (ventilator or breathing trial; spontaneous otherwise);
 *   ischemia: acute myocardial ischemia; rhythm: 'sinus' | 'af'; afRate: /min; keepBaro: hold the
 *   baroreflex closed while svrX changes }
 */
export function condParams(base, cond = {}) {
  const p = { ...NORMAL, ...base };
  const q = { ...base, mapSet: base.mapSet ?? mapSetFor(base) };
  if (cond.vol) q.vStressed = Math.max(V_MIN, p.vStressed + FS * cond.vol);
  // An acute afterload rise is run with the baroreflex open (baro 0), as in a hypertensive crisis in
  // which sympathetic activation overrides it; with the reflex closed, the venous arm would release
  // volume as MAP rises and mask the rise in LAP. At the set point the reflex is neutral, so svrX = 1
  // is the same state as baseline.
  // keepBaro leaves the reflex intact, as it is when a vasodilator is given to a patient whose
  // reflexes work; without it the fall in MAP is the open-loop fall.
  if (cond.svrX) { q.svr = p.svr * cond.svrX; if (!cond.keepBaro) q.baro = 0; }
  // recruit moves volume into the stressed compartment (venoconstriction) and a negative value moves it
  // out (venodilation); the stressed volume cannot fall below the smallest the lab simulates
  if (cond.recruit) q.vStressed = Math.max(V_MIN, (q.vStressed ?? p.vStressed) + cond.recruit);
  if (cond.breath === 'vent') q.ppl = VENT.ppl;
  if (cond.breath === 'sbt') {
    q.ppl = SBT.ppl;
    q.vStressed = (q.vStressed ?? p.vStressed) + SBT.recruit;
    q.svr = (q.svr ?? p.svr) * SBT.svrX; q.baro = 0; q.hr = SBT.hr; q.gHR = 0;
  }
  if (cond.ischemia) { q.tau = p.tau * ISCHEMIA.tauX; q.lvEes = p.lvEes * ISCHEMIA.eesX; }
  // Valsalva, late strain phase. The raised intrathoracic pressure is represented by the fall in LV preload
  // it produces, not by a pleural pressure: a pleural pressure of 20 mmHg held to steady state empties this
  // closed circulation, while a strain of ten seconds does not. The reflex arms are held, so the comparison
  // is of the same heart at a lower filling volume.
  if (cond.valsalva) {
    q.vStressed = Math.max(V_MIN, (q.vStressed ?? p.vStressed) - VALSALVA.stressed);
    q.gHR = 0; q.gSVR = 0; q.gEes = 0; q.gVol = 0;
  }
  // AF: no atrial contraction, and a ventricular rate fixed by the AV node (the reflex keeps its other arms)
  if (cond.rhythm === 'af') { q.aKick = 0; q.hr = cond.afRate ?? 110; q.gHR = 0; }
  return q;
}

// Breathing. The reference (pleural pressure 0) is spontaneous breathing. Positive-pressure ventilation
// raises mean pleural pressure by 7 mmHg (Lemaire 1988: mean esophageal pressure +5 mmHg on the ventilator,
// −2 mmHg breathing spontaneously), which impedes venous return. A spontaneous breathing trial that is
// failing brings labored inspiration, represented by a mean pleural pressure 4 mmHg below quiet breathing
// (an illustrative value: the model has a mean pleural pressure and no respiratory cycle), so LV transmural
// afterload rises and venous return increases; sympathetic activation raises the sinus rate, moves 200 mL
// into the stressed volume by venoconstriction and overrides the baroreflex; SVR falls as the respiratory
// muscles take a larger share of the output (Lemaire 1988: cardiac index 3.2 to 4.3 L/min/m², blood
// pressure 77 to 90 mmHg, HR 97 to 112/min).
export const VENT = { ppl: 7 };
export const SBT = { ppl: -4, recruit: 200, hr: 85, svrX: 0.85 };
// Acute myocardial ischemia: relaxation slows (coronary microembolization in dogs lengthened τ from 31 to
// 49 ms, Steine 1999) and contractility falls (Ees × 0.85, an illustrative value).
export const ISCHEMIA = { tauX: 1.6, eesX: 0.85 };
// Valsalva: the stressed volume removed in the late strain phase, chosen so that stroke volume falls by
// about 30% in the normal patient, within the range reported for a strain at 40 mmHg.
export const VALSALVA = { stressed: 350 };

// RR intervals in AF as multiples of the mean (as on the PA catheter page): irregularly irregular.
export const AF_RR = [0.78, 1.21, 0.92, 1.34, 0.84, 1.07, 0.72, 1.16, 0.95, 1.27, 0.81, 1.02];

// Pulmonary venous inertia. The circulation model joins the pulmonary veins to the left atrium through a
// resistance, so venous inflow follows the venoatrial pressure difference without delay. The fall of LA
// pressure at atrial relaxation then produces an inflow spike 16 to 25 ms wide that peaks within 30 ms of
// the QRS and exceeds the systolic wave that follows it. Blood in the veins has inertia, and the recorded
// velocity lags the pressure difference (Appleton 1997). The pulmonary venous flow of a solved condition
// (rec.Qla) is therefore the junction flow passed through a first-order lag of PV_LAG: the response of an
// inertance of PV_LAG × rPvLa in series with the junction, when the effect of the lag on the two pressures
// is neglected. Chamber volumes and pressures are computed from the junction flow.
export const PV_LAG = 0.03;      // s
function lagVenous(beats, y0) {
  let y = y0;
  for (const b of beats) {
    const Q = b.rec.Qla, a = b.dt / (PV_LAG + b.dt), out = new Array(Q.length);
    if (y === undefined) y = Q[0];
    // a steady beat is periodic, so the first pass supplies the flow carried over from the beat before
    for (let pass = y0 === undefined ? 0 : 1; pass < 2; pass++) for (let i = 0; i < Q.length; i++) { y += a * (Q[i] - y); out[i] = y; }
    b.rec.Qla = out;
  }
  return y;
}

// Solve one condition. In AF the steady state at the mean rate is followed by a run of irregular beats,
// each started from the end of the one before, and the hemodynamics are the average over the run
// (a short RR fills less, and the next beat ejects less).
export function solveCond(base, cond = {}, warm) {
  const q = condParams(base, cond);
  const r = simulate(q, warm ? { state: warm.state, slow: warm.slow } : {});
  if (cond.rhythm !== 'af' || cond.regular) { lagVenous([r]); return { r, q, beats: [r] }; }
  const beats = [];
  // the run starts from the steady state, so the beat before the first is the steady beat itself
  let s = r.state, prev = r;
  for (const f of AF_RR) {
    const b = simulate({ ...q, hr: q.hr / f }, { state: s, slow: r.slow, holdSlow: true, maxBeats: 0, dt: 0.001, prev });
    beats.push(b); s = b.endState; prev = b;
  }
  lagVenous(beats, lagVenous([r]));
  return { r, q, beats };
}

// Mean over irregular beats, weighted by beat length (a minute is made of time, not of beats).
function beatAverage(beats) {
  if (beats.length === 1) return null;
  let T = 0, sv = 0, map = 0, lap = 0, mpap = 0, rap = 0, edp = 0, sbp = 0, dbp = 0;
  for (const b of beats) {
    T += b.T; sv += b.lv.fwdSV; map += b.hemo.MAP * b.T; lap += b.hemo.LAP * b.T; mpap += b.hemo.mPAP * b.T;
    rap += b.hemo.RAP * b.T; edp += b.lv.EDP * b.T; sbp += b.hemo.SBP; dbp += b.hemo.DBP;
  }
  // systolic and diastolic pressure are the means of the beats' peaks and troughs, as a monitor averages them,
  // so they belong to the same irregular beats as the mean pressure
  return { CO: sv / T * 60 / 1000, SV: sv / beats.length, MAP: map / T, SBP: sbp / beats.length, DBP: dbp / beats.length,
    LAP: lap / T, mPAP: mpap / T, RAP: rap / T, EDP: edp / T, HR: beats.length / T * 60 };
}

// Doppler indices from one simulated beat.
//   Mitral inflow: velocity = flow / MV_AREA (the orifice that also sets the Bernoulli gradient).
//   E = peak before atrial contraction, A = peak during it; DT from the E peak to the zero intercept of
//   the deceleration slope (fitted from 90% to 40% of E). IVRT = aortic closure to mitral opening.
//   Lateral e′ is not produced by the model, which has no long axis: annulusEp() calculates it from
//   two of the three determinants Opdahl 2009 separated, relaxation rate and lengthening load, with
//   restoring forces omitted. Septal e′ is 0.8 × lateral. See the comment on EP below.
//   a′ scales with the volume the atrium moves into the LV. Pulmonary venous flow: peak systolic (S)
//   and diastolic (D) inflow into the LA. TR velocity from the peak RV–RA gradient (4v²).
export function echo(r) {
  const { t, Qmv, aAct, Pla, Ppv, Vla, Prv, Pra, Qao } = r.rec;
  const n = t.length, dt = r.dt, pr = r.params;
  let iE = -1, E = 0, A = 0, aVol = 0;
  let iAVC = -1, iMVO = -1;
  for (let i = 0; i < n; i++) {
    if (aAct[i] === 0 && t[i] > r.tEs && Qmv[i] > E) { E = Qmv[i]; iE = i; }
    if (aAct[i] > 0.02) { if (Qmv[i] > A) A = Qmv[i]; aVol += Qmv[i] * dt; }
    if (iAVC < 0 && t[i] > r.tEs && Qao[i] <= 0 && i > 0 && Qao[i - 1] > 0) iAVC = i;
    if (iAVC >= 0 && iMVO < 0 && Qmv[i] > 0) iMVO = i;
  }
  // Early inflow still running when the atrium contracts (E–A fusion, as at fast rates with slow
  // relaxation) adds to A. EatA is the velocity at the E–A junction, the lowest velocity between the
  // early peak (before any atrial activation) and the A peak of late diastole. When inflow never
  // decelerates between them, E and A form one wave and E/A is not measured.
  let EatA = 0, merged = false;
  if (aAct[n - 1] > 0.02 && iE >= 0) {
    let iA0 = n - 1; while (iA0 > 0 && aAct[iA0 - 1] > 0.02) iA0--;
    let iAp = iA0; for (let i = iA0; i < n; i++) if (Qmv[i] > Qmv[iAp]) iAp = i;
    let iE0 = -1; for (let i = 0; i < iA0; i++) if (aAct[i] === 0 && t[i] > r.tEs && (iE0 < 0 || Qmv[i] > Qmv[iE0])) iE0 = i;
    if (iE0 >= 0) {
      let lo = Infinity; for (let i = iE0; i <= iAp; i++) lo = Math.min(lo, Qmv[i]);
      EatA = lo / MV_AREA; merged = A > 1 && lo >= 0.99 * Qmv[iE0];
    }
  }
  let i9 = iE, i4;
  while (i9 < n - 1 && Qmv[i9] > 0.9 * E) i9++;
  i4 = i9;
  while (i4 < n - 1 && Qmv[i4] > 0.4 * E && aAct[i4] < 0.02) i4++;
  const slope = i4 > i9 ? (Qmv[i9] - Qmv[i4]) / ((i4 - i9) * dt) : NaN;
  // A may start before E has fallen to 40%; the slope is then fitted to the part before A, and DT
  // is not measured if E has not fallen below 70% (E and A fused, as at fast rates)
  const DT = Qmv[i4] > 0.7 * E || !(slope > 0) ? NaN : (Qmv[i9] / slope + (i9 - iE) * dt) * 1000;
  // S: peak pulmonary venous inflow from the QRS to mitral valve opening (ventricular systole and
  // isovolumic relaxation); D: peak inflow after mitral valve opening (inflow reverses during atrial
  // contraction, so the atrial reversal cannot be taken for D, and a D wave fused with A is still measured).
  // When the QRS interrupts filling, as in AF, inflow is still falling from the D wave of the beat before
  // as systole begins; that inflow is not part of S, which is measured from where the fall ends. A D wave
  // that is still rising at the next QRS has no peak (Dcut), and the AF average leaves such beats out.
  let S = 0, D = 0, iD = -1;
  const iSD = iMVO >= 0 ? iMVO : Math.round((r.tEs + 0.12) / dt);
  let iS0 = 0; while (iS0 < iSD - 1 && r.rec.Qla[iS0 + 1] < r.rec.Qla[iS0]) iS0++;
  for (let i = iS0; i < n; i++) {
    const q = r.rec.Qla[i];
    if (i < iSD) { if (q > S) S = q; } else if (q > D) { D = q; iD = i; }
  }
  const Dcut = iD >= n - 2;
  let rvra = 0;
  for (let i = 0; i < n; i++) rvra = Math.max(rvra, Prv[i] - Pra[i]);
  const tauMs = r.lv.tau * 1000;
  // lengthening load: LV transmural pressure as the mitral valve opens
  const ppl = pr.ppl || 0;
  const pMvo = (iMVO >= 0 ? r.rec.Plv[iMVO] : r.lv.EDP) - ppl;
  const ep = annulusEp(tauMs, pMvo);
  const epSept = EP.sept * ep, epAvg = (ep + epSept) / 2;
  // LA reservoir strain, from the total emptying fraction of the model atrium
  const laMax = Math.max(...Vla), laMin = Math.min(...Vla);
  const LARS = LARS_SCALE * 100 * (laMax - laMin) / laMax;
  // Pulmonary venous atrial reversal: its duration against the duration of mitral A. Ar longer than A by
  // 30 ms or more indicates a raised LV end-diastolic pressure (Nagueh 2016), and unlike the velocities it
  // follows end-diastolic rather than mean LA pressure.
  let arDur = 0, aDur = 0, arPeak = 0;
  // atrial activation ends shortly after the QRS, and the lagged reversal outlasts it
  let iAoff = 0; while (iAoff < n && aAct[iAoff] > 0.02) iAoff++;
  const tail = iAoff > 0 ? iAoff + Math.round(3 * PV_LAG / dt) : 0;
  for (let i = 0; i < n; i++) {
    const active = aAct[i] > 0.02;
    if ((active || i < tail) && r.rec.Qla[i] < -1) { arDur += dt; arPeak = Math.max(arPeak, -r.rec.Qla[i]); }
    if (active && Qmv[i] > 1) aDur += dt;
  }
  // L wave: mid-diastolic inflow between the deceleration of E and atrial contraction. A velocity of
  // 50 cm/s or more occurs with markedly delayed relaxation and a raised LA pressure (ASE 2025).
  let Lwave = 0;
  if (iE >= 0) {
    let iA0 = n; while (iA0 > 0 && aAct[iA0 - 1] > 0.02) iA0--;
    let trough = Infinity, iT = -1;
    for (let i = iE; i < iA0; i++) if (Qmv[i] < trough) { trough = Qmv[i]; iT = i; }
    if (iT > iE) { let pk = 0; for (let i = iT; i < iA0; i++) pk = Math.max(pk, Qmv[i]); if (pk > trough + 5) Lwave = pk / MV_AREA; }
  }
  const Ev = E / MV_AREA, Av = A / MV_AREA;
  const out = {
    E: Ev, A: Av, EA: merged ? NaN : A > 1 ? Ev / Av : Infinity, DT, EatA, fused: EatA > 20, merged,
    IVRT: iAVC >= 0 && iMVO >= 0 ? (iMVO - iAVC) * dt * 1000 : NaN,
    ep, epSept, epAvg, ap: 9 * aVol / AVOL_N, Eep: Ev / ep, EepSept: Ev / epSept, EepAvg: Ev / epAvg,
    LARS, pMvo, Lwave, arDur: arDur * 1000, aDur: aDur * 1000, arMinusA: (arDur - aDur) * 1000, arPeak: arPeak / PV_AREA_N,
    LAVI: LA_SCALE * laMax / BSA,
    TRv: Math.sqrt(Math.max(0, rvra) / 4), SD: D > 0 ? S / D : Infinity, S, D, Dcut,
    pcwpNagueh: 1.24 * (Ev / ep) + 1.9,        // Nagueh 1997 regression, PCWP = 1.24·E/Ea + 1.9
    tauMs,
  };
  out.PASP = 4 * out.TRv * out.TRv + r.hemo.RAP - (r.params.ppl || 0);   // echo estimate, 4v² + RAP
  out.grade = gradeFromEcho(out);
  // raised LAP by the three supporting criteria (the only route when there is no A wave)
  out.lapHigh = [out.Eep > CUT.Eep, out.TRv > CUT.TR, out.LAVI > CUT.LAVI].filter(Boolean).length >= 2;
  Object.assign(out, lap2025(out));
  return out;
}
// Reference values measured on the normal patient: the volume the atrium moves into the LV (for a′), the
// LV transmural pressure at mitral valve opening that lengthening load is measured against, the scale for LA
// reservoir strain, and the pulmonary venous orifice that turns flow into velocity.
// The references are measured with the pericardial share of the other grades (ATRIUM.pcdAtrial), so that the
// larger share given to the normal ventricle changes the normal patient alone and leaves the annular velocities,
// the strain and the venous velocities of grades I–IV as they were. With its own share the normal patient reads
// a reservoir strain of 40% and a peak systolic pulmonary venous velocity of 63 cm/s.
let AVOL_N = 1, PMVO_N = 9.6, LARS_SCALE = 0.5, PV_AREA_N = 1;
{
  const r = simulate({ ...GRADES[0].params, pcdAtrial: ATRIUM.pcdAtrial });
  lagVenous([r]);
  const { t, Qmv, aAct, Plv, Vla, Qla } = r.rec, n = t.length;
  let v = 0;
  for (let i = 0; i < n; i++) if (aAct[i] > 0.02) v += Qmv[i] * r.dt;
  AVOL_N = v;
  let iMVO = -1;
  for (let i = Math.round(r.tEs / r.dt); i < n; i++) if (Qmv[i] > 0) { iMVO = i; break; }
  PMVO_N = (iMVO >= 0 ? Plv[iMVO] : r.lv.EDP) - (r.params.ppl || 0);
  const laMax = Math.max(...Vla), laMin = Math.min(...Vla);
  LARS_SCALE = LARS_N / (100 * (laMax - laMin) / laMax);
  // peak systolic pulmonary venous velocity of 55 cm/s in the reference simulation
  PV_AREA_N = Math.max(...Qla.slice(0, iMVO >= 0 ? iMVO : n)) / 55;
}
// The pulmonary venous Doppler display divides by the same area, so a velocity on the image equals the readout.
export const PV_AREA = PV_AREA_N;

// ASE/EACVI 2016 cutoffs, applied to the model's echo (lateral e′ and lateral E/e′ only, since the model
// has one e′). Returns 0 (normal), 1, 2, 3 and whether the pattern could be graded.
export const CUT = { EA_low: 0.8, E_low: 50, EA_high: 2, Eep: 13, ep: 10, TR: 2.8, LAVI: 34 };
export function gradeFromEcho(d) {
  const n = [d.Eep > CUT.Eep, d.TRv > CUT.TR, d.LAVI > CUT.LAVI].filter(Boolean).length;
  if (!(d.A > 5) || d.merged) return null;   // no A wave (AF) or E and A merged: not graded; see lapHigh
  if (d.EA >= CUT.EA_high) return 3;
  if (d.EA <= CUT.EA_low && d.E <= CUT.E_low) return 1;
  // E/A ≤ 0.8 with E > 50, or E/A between 0.8 and 2: two or three positive criteria mean raised LAP
  if (n >= 2) return 2;
  // normal LAP: grade I if the relaxation marker (low e′) is abnormal, normal otherwise
  return d.ep < CUT.ep ? 1 : 0;
}

// The 2025 ASE update (Nagueh 2025). Sinus rhythm (Figure 3): three findings, a reduced e′ (septal ≤ 6,
// lateral ≤ 7 or average ≤ 6.5 cm/s), a raised E/e′ (septal ≥ 15, lateral ≥ 13 or average ≥ 14) and a
// raised TR velocity (≥ 2.8 m/s, or PASP ≥ 35 mmHg). All three mean a raised LA pressure and E/A separates
// grade II from III; none means normal; a reduced e′ alone with E/A ≤ 0.8 is grade I. Other combinations
// go to the supplementary variables, any one of which indicates a raised LA pressure: LA reservoir strain
// ≤ 18%, pulmonary venous S/D ≤ 0.67, LA volume index > 34 mL/m², with IVRT ≤ 70 ms as an alternative.
// Atrial fibrillation (Figure 8): E ≥ 100 cm/s, septal E/e′ > 11, TR > 2.8 m/s or PASP > 35 mmHg and
// DT ≤ 160 ms. None or one is normal, three or four raised. With two, LA reservoir strain < 18%, pulmonary
// venous S/D < 1 and BMI > 30 kg/m² decide: two or more raised, none normal, one indeterminate. The model
// has no BMI, so it is treated as unavailable.
export const CUT25 = { epSept: 6, epLat: 7, epAvg: 6.5, EepSept: 15, EepLat: 13, EepAvg: 14, TR: 2.8, PASP: 35,
  LARS: 18, SD: 0.67, LAVI: 34, IVRT: 70, EA_low: 0.8, EA_high: 2, afE: 100, afEepSept: 11, afDT: 160, afSD: 1 };
export function lap2025(d) {
  const lowEp = d.epSept <= CUT25.epSept || d.ep <= CUT25.epLat || d.epAvg <= CUT25.epAvg;
  const highRatio = d.EepSept >= CUT25.EepSept || d.Eep >= CUT25.EepLat || d.EepAvg >= CUT25.EepAvg;
  const highTR = d.TRv >= CUT25.TR || d.PASP >= CUT25.PASP;
  const sup = [d.LARS <= CUT25.LARS, d.SD <= CUT25.SD, d.LAVI > CUT25.LAVI, d.IVRT <= CUT25.IVRT];
  const nSup = sup.filter(Boolean).length;
  const n = [lowEp, highRatio, highTR].filter(Boolean).length;
  const out = { lowEp25: lowEp, nPrimary25: n, nSup25: nSup, supports25: sup };
  if (!(d.A > 5) || d.merged) { out.lap25 = null; out.grade25 = null; out.route25 = 'not applicable'; return out; }
  if (n === 3) {
    out.lap25 = 'raised'; out.grade25 = d.EA >= CUT25.EA_high ? 3 : 2; out.route25 = 'all three variables abnormal';
  } else if (n === 0) {
    out.lap25 = 'normal'; out.grade25 = 0; out.route25 = 'no variable abnormal';
  } else if (lowEp && n === 1 && d.EA <= CUT25.EA_low) {
    out.lap25 = 'normal'; out.grade25 = 1; out.route25 = 'reduced e′ with E/A ≤ 0.8';
  } else if (nSup > 0) {
    out.lap25 = 'raised'; out.grade25 = d.EA >= CUT25.EA_high ? 3 : 2; out.route25 = 'supplementary variables';
  } else {
    out.lap25 = 'normal'; out.grade25 = lowEp ? 1 : 0; out.route25 = 'supplementary variables normal';
  }
  return out;
}
// The same update's algorithm for atrial fibrillation (Figure 8); see the note above CUT25.
export function lapAf2025(d) {
  const items = [d.E >= CUT25.afE, d.EepSept > CUT25.afEepSept, d.TRv > CUT25.TR || d.PASP > CUT25.PASP,
    Number.isFinite(d.DT) && d.DT <= CUT25.afDT];
  const n = items.filter(Boolean).length;
  const second = [d.LARS < CUT25.LARS, d.SD < CUT25.afSD];
  const n2 = second.filter(Boolean).length;
  const af = n >= 3 ? 'raised' : n <= 1 ? 'normal' : n2 >= 2 ? 'raised' : n2 === 0 ? 'normal' : 'indeterminate';
  return { afCriteria: items, afSecond: second, afLap: af };
}

// Everything the page and the cohort read, for one solved condition. In AF the Doppler values are
// averaged over the irregular beats (E, e′ and E/e′ are averaged over several cycles in AF, Nagueh 2016).
export function readout(sol) {
  const { r, beats } = sol, h = r.hemo, lv = r.lv;
  const avg = beatAverage(beats);
  let e;
  if (beats.length > 1) {
    const all = beats.map(echo).filter((x) => x.E > 1);
    const m = (k) => { const v = all.map((x) => x[k]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
    e = { ...all[0] };
    for (const k of ['E', 'A', 'DT', 'IVRT', 'ep', 'ap', 'LAVI', 'TRv', 'S', 'D', 'tauMs', 'epSept', 'epAvg', 'LARS', 'PASP']) e[k] = m(k);
    // D is the mean of the D waves that reach their peak; if the QRS interrupts every one, the mean of them all
    const whole = all.filter((x) => !x.Dcut);
    if (whole.length) e.D = whole.reduce((a, x) => a + x.D, 0) / whole.length;
    e.SD = e.S / e.D;   // ratio of the mean waves; a mean of beat-by-beat ratios is dominated by short cycles
    e.EA = Infinity; e.Eep = e.E / e.ep; e.EepSept = e.E / e.epSept; e.EepAvg = e.E / e.epAvg; e.pcwpNagueh = 1.24 * e.Eep + 1.9; e.grade = null;
    e.lapHigh = [e.Eep > CUT.Eep, e.TRv > CUT.TR, e.LAVI > CUT.LAVI].filter(Boolean).length >= 2;
  } else e = echo(r);
  const o = {
    HR: r.eff.hr, CO: h.CO, SV: lv.fwdSV, EF: lv.EF, MAP: h.MAP, SBP: h.SBP, DBP: h.DBP, LAP: h.LAP, EDP: lv.EDP,
    EDV: lv.EDV, ESV: lv.ESV, mPAP: h.mPAP, PASP: h.PASP, RAP: h.RAP, PVR: h.PVR_WU, rvEesEa: r.rv.EesEa,
    atrialFill: h.atrialFill, echo: e,
  };
  if (avg) Object.assign(o, avg);
  // With a pleural pressure, intrathoracic pressures are reported transmural (relative to pleural pressure),
  // the pressure that distends the chambers and drives filtration in the lung.
  const ppl = r.params.ppl || 0;
  if (ppl) for (const k of ['LAP', 'EDP', 'mPAP', 'PASP', 'RAP']) o[k] -= ppl;
  o.ppl = ppl;
  return o;
}

// Individual variation for the cohort: each patient's parameters are the grade's, each multiplied by a
// log-normal factor (coefficient of variation cv). A seeded generator makes the cohort reproducible.
export const JITTER = { tau: 0.12, lvBeta: 0.1, lvA: 0.1, lvEes: 0.12, laEmax: 0.15, laEmin: 0.12, laV0: 0.15,
  vStressed: 0.06, svr: 0.12, cSys: 0.12, pvr: 0.2, hr: 0.08 };
export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function gauss(u) { const a = Math.max(1e-12, u()), b = u(); return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b); }
export function individual(grade, u) {
  const base = { ...NORMAL, ...GRADES[grade].params }, p = { ...GRADES[grade].params };
  for (const [k, cv] of Object.entries(JITTER)) {
    const sd = Math.sqrt(Math.log(1 + cv * cv));
    p[k] = base[k] * Math.exp(sd * gauss(u) - sd * sd / 2);
  }
  return p;
}

// Protocols run on every patient. Volumes are intravascular (mL) at the end of a rapid infusion or of
// diuresis; afterload is a multiple of the patient's SVR; AF is at a fixed mean ventricular rate.
// The surge adds, to SVR × 1.5, the recruitment of 200 mL of unstressed splanchnic volume into the
// stressed pool that sympathetic venoconstriction produces (an illustrative size, as for the pressors
// in the Shock lab).
export const VOL_STEPS = [-2000, -1500, -1000, -750, -500, -250, 0, 250, 500, 750, 1000, 1500, 2000];
export const SVR_STEPS = [0.7, 0.85, 1, 1.25, 1.5, 1.75];
export const AF_RATES = [70, 90, 110, 130, 150];
export const SURGE = { svrX: 1.5, recruit: 200 };
export const LAP_WET = 18;       // mmHg, the PCWP above which the patient is congested (Forrester 1976)
export const LAP_EDEMA = 25;     // mmHg, roughly where hydrostatic alveolar edema begins
export const CO_DRY = 0.9;       // share of the plateau cardiac output below which the patient is underfilled

// Full protocol on one parameter set. Returns rows (one per condition) for the tables and CSV.
export function protocol(base) {
  const rows = [];
  let warm = null;
  const vS = { ...NORMAL, ...base }.vStressed;
  const run = (kind, x, cond) => {
    // removing more volume than the patient can spare (stressed volume below V_MIN) is not simulated
    if (cond.vol && vS + FS * cond.vol < V_MIN) { rows.push({ kind, x, ...Object.fromEntries(FIELDS.map((k) => [k, NaN])) }); return; }
    const sol = solveCond(base, cond, warm);
    if (kind === 'volume' && x === 0) warm = { state: sol.r.state, slow: sol.r.slow };
    rows.push({ kind, x, ...flat(readout(sol)) });
  };
  run('volume', 0, {});
  for (const v of VOL_STEPS) if (v !== 0) run('volume', v, { vol: v });
  for (const s of SVR_STEPS) run('afterload', s, { svrX: s });
  run('surge', 1, { svrX: SURGE.svrX, recruit: SURGE.recruit });
  for (const hr of AF_RATES) run('af', hr, { rhythm: 'af', afRate: hr });
  return rows;
}
export const FIELDS = ['HR', 'CO', 'SV', 'EF', 'MAP', 'LAP', 'EDP', 'EDV', 'mPAP', 'RAP', 'E', 'A', 'EA', 'DT', 'ep', 'Eep', 'LAVI', 'TRv', 'SD', 'echoGrade', 'lapHigh'];
export function flat(o) {
  const e = o.echo;
  return {
    HR: o.HR, CO: o.CO, SV: o.SV, EF: o.EF, MAP: o.MAP, LAP: o.LAP, EDP: o.EDP, EDV: o.EDV, mPAP: o.mPAP, RAP: o.RAP,
    E: e.E, A: e.A, EA: Number.isFinite(e.EA) ? e.EA : NaN, DT: e.DT, ep: e.ep, Eep: e.Eep, LAVI: e.LAVI, TRv: e.TRv, SD: e.SD,
    echoGrade: e.grade ?? NaN, lapHigh: e.lapHigh ? 1 : 0,
  };
}

// Linear interpolation of y at x, and of the x where y crosses a target, along rows sorted by x.
function interp(rows, f, x) {
  for (let i = 1; i < rows.length; i++) if (x <= rows[i].x) {
    const a = rows[i - 1], b = rows[i];
    return f(a) + (f(b) - f(a)) * (x - a.x) / (b.x - a.x);
  }
  return f(rows[rows.length - 1]);
}

// Tolerance summaries from one patient's protocol rows.
//   Volume window: the range of intravascular volume change (mL, relative to the patient as found)
//   over which LAP stays below LAP_WET and cardiac output stays within 10% of its plateau (the largest
//   CO reached in the volume sweep). lo and hi are its edges; width 0 means there is no such range,
//   that is, the patient cannot be both decongested and adequately filled.
//   Fluid: LAP rise and CO gain with 500 mL and 1 L. Diuresis: LAP fall and CO loss with 1 L removed.
//   Afterload: changes with SVR × 1.5. AF: changes at the same rate (70/min, loss of the atrial kick)
//   and at 110 and 130/min.
export function tolerance(rows) {
  const vol = rows.filter((r) => r.kind === 'volume' && Number.isFinite(r.LAP)).sort((a, b) => a.x - b.x);
  const b = vol.find((r) => r.x === 0);
  const coMax = Math.max(...vol.map((r) => r.CO));
  let lo = NaN, hi = NaN;
  for (let x = vol[0].x; x <= vol[vol.length - 1].x; x += 10) {
    const ok = interp(vol, (r) => r.LAP, x) < LAP_WET && interp(vol, (r) => r.CO, x) >= CO_DRY * coMax;
    if (ok) { if (Number.isNaN(lo)) lo = x; hi = x; }
  }
  const at = (k, x) => rows.find((r) => r.kind === k && r.x === x);
  const aft = at('afterload', 1.5), surge = at('surge', 1), a1 = at('afterload', 1);
  const af70 = at('af', 70), af110 = at('af', 110), af130 = at('af', 130);
  const p500 = at('volume', 500), p1000 = at('volume', 1000), m1000 = at('volume', -1000);
  return {
    LAP: b.LAP, CO: b.CO, SV: b.SV, MAP: b.MAP, coMax,
    winLo: lo, winHi: hi, window: Number.isNaN(lo) ? 0 : hi - lo,
    toWet: b.LAP >= LAP_WET ? 0 : (hi > 0 ? hi : 0),
    lap500: p500.LAP - b.LAP, lap1000: p1000.LAP - b.LAP, co500: p500.CO - b.CO, co1000: p1000.CO - b.CO,
    lapDiur: m1000.LAP - b.LAP, coDiur: m1000.CO - b.CO,
    aftLAP: aft.LAP - a1.LAP, aftSVpct: (aft.SV / a1.SV - 1) * 100, aftMAP: aft.MAP - a1.MAP,
    surgeLAP: surge.LAP - a1.LAP, surgeMAP: surge.MAP - a1.MAP,
    af70CO: (af70.CO / b.CO - 1) * 100, af70LAP: af70.LAP - b.LAP,
    af110CO: (af110.CO / b.CO - 1) * 100, af110LAP: af110.LAP - b.LAP,
    af130CO: (af130.CO / b.CO - 1) * 100, af130LAP: af130.LAP - b.LAP,
  };
}

// Time course: crystalloid, then diuresis, on the Shock lab's fluid kinetics. Each crystalloid bolus is
// 500 mL over 15 min; 18% stays in the vessels and the rest moves to the interstitium with a time
// constant of 10 min (Hahn 2020). Diuresis removes intravascular volume at a set rate (net of refill).
// Returns samples every `step` minutes.
export const COURSE = { boluses: 2, diureseAt: 60, diureseRate: 500, diureseFor: 180, end: 300, step: 5 };
export function course(base, plan = COURSE) {
  const keep = 0.18, tau = 10, bolus = 500, over = 15;
  let transient = 0, retained = 0, removed = 0, warm = null;
  const out = [];
  const infusing = (t) => t < plan.boluses * over;
  const vS = { ...NORMAL, ...base }.vStressed;
  for (let t = 0; t <= plan.end + 1e-9; t += plan.step) {
    const vol = transient + retained - removed;
    const given = Math.min(t, plan.boluses * over) / over * bolus;
    if (vS + FS * vol < V_MIN) out.push({ t, vol, given, removed, ...Object.fromEntries(FIELDS.map((k) => [k, NaN])) });
    else {
      const sol = solveCond(base, { vol }, warm);
      warm = { state: sol.r.state, slow: sol.r.slow };
      out.push({ t, vol, given, removed, ...flat(readout(sol)) });
    }
    // advance plan.step minutes in 1-min substeps
    for (let k = 0; k < plan.step; k++) {
      const tm = t + k;
      transient *= Math.exp(-1 / tau);
      if (infusing(tm)) { const v = bolus / over; retained += keep * v; transient += (1 - keep) * v; }
      if (tm >= plan.diureseAt && tm < plan.diureseAt + plan.diureseFor) removed += plan.diureseRate / 60;
    }
  }
  return out;
}

// Bedside consequences of a hemodynamic state, by thresholds (not simulated lung water or kidneys).
//   Lungs: PAWP > 18 mmHg congestion (Forrester 1976); > 25 mmHg the range in which alveolar edema
//   develops with a normal plasma protein (Guyton 1959). Perfusion: cardiac index < 2.2 L/min/m²
//   (Forrester 1976), MAP < 65 mmHg (Evans 2021). Venous congestion: CVP > 12 mmHg (Rola 2025).
//   Pulmonary hypertension: mPAP > 20 mmHg, post-capillary when PAWP > 15 mmHg (Humbert 2022).
// level: 0 none, 1 present, 2 severe. Each item carries its own label so it is never color alone.
export const CONSEQ = { wet: LAP_WET, edema: LAP_EDEMA, ci: 2.2, map: 65, cvp: 12, mpap: 20, pawpPH: 15 };
export function consequences(o) {
  const ci = o.CO / BSA;
  const wet = o.LAP > CONSEQ.wet, cold = ci < CONSEQ.ci;
  return {
    ci,
    subset: `${cold ? 'Cold' : 'Warm'} and ${wet ? 'wet' : 'dry'}`,
    items: [
      { id: 'lungs', label: 'Lungs', level: o.LAP > CONSEQ.edema ? 2 : wet ? 1 : 0,
        text: o.LAP > CONSEQ.edema ? 'alveolar edema range' : wet ? 'congested' : 'dry' },
      { id: 'perf', label: 'Perfusion', level: cold && o.MAP < CONSEQ.map ? 2 : cold || o.MAP < CONSEQ.map ? 1 : 0,
        text: `${cold ? `low output (CI ${ci.toFixed(1)})` : `adequate (CI ${ci.toFixed(1)})`}${o.MAP < CONSEQ.map ? ', hypotensive' : ''}` },
      { id: 'veins', label: 'Systemic veins', level: o.RAP > CONSEQ.cvp ? 1 : 0, text: o.RAP > CONSEQ.cvp ? 'congested (CVP > 12)' : 'not congested' },
      { id: 'ph', label: 'Pulmonary circulation', level: o.mPAP > CONSEQ.mpap ? (o.mPAP > 35 ? 2 : 1) : 0,
        text: o.mPAP > CONSEQ.mpap ? (o.LAP > CONSEQ.pawpPH ? 'post-capillary PH' : 'PH') : 'no PH' },
    ],
  };
}
