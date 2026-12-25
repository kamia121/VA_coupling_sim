// Shock lab: drug directions, kinetics, Fick identities, venous return, dynamic LVOT obstruction,
// and the course of each case. Run with: node tests/shock.test.mjs
import { simulate } from '../site/js/engine.js';
import { DRUGS, DRUG, combine, kinetics } from '../site/js/pharm.js';
import { oxygen, lactateStep, perfusion, O2 } from '../site/js/oxygen.js';
import { SHOCK, createPatient, advance, setDrug, give, setBleed, setUF, action, interfaces } from '../site/js/shockcore.js';
import { CASES, CASE_BY, BUDGET, HOLD, start, step, stop, status, elapsed, apply, canAct, review, replay } from '../site/js/shockgame.js';

let failed = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
  if (!cond) failed++;
}
const f2 = (v) => v.toFixed(2);
const run = (id, plan = () => {}, minutes = 20) => { const pt = createPatient(id); const o0 = pt.out; plan(pt); for (let t = 0; t < minutes; t += 5) advance(pt, Math.min(5, minutes - t)); return { o0, o: pt.out, pt }; };

// ---------- pharmacology ----------
for (const d of DRUGS) {
  const m = combine({ [d.id]: d.typical });
  const dir = (k) => Math.sign(d.fx[k] || 0);
  for (const k of ['svr', 'ees', 'hr', 'pvr', 'tau']) if (d.fx[k]) check(`${d.name}: ${k} ${dir(k) > 0 ? 'up' : 'down'}`, Math.sign(m[k] - 1) === dir(k), f2(m[k]));
  if (d.fx.vol) check(`${d.name}: venous volume ${dir('vol') > 0 ? 'recruited' : 'released'}`, Math.sign(m.vol) === dir('vol'), m.vol.toFixed(0));
}
for (const d of DRUGS) {
  const half = kinetics(0, 1, d.tHalf, d.tHalf), off = kinetics(1, 0, d.tHalf, d.tHalf);
  check(`${d.name}: 50% of steady level after one half-life, 50% left after stopping`, Math.abs(half - 0.5) < 1e-9 && Math.abs(off - 0.5) < 1e-9);
}
check('Milrinone half-life about 2 h (Edelson 1986)', DRUG.milrinone.tHalf === 120);

// ---------- oxygen ----------
const on = oxygen(O2.coRef);
check('Fick: DO2 = CO × CaO2 × 10', Math.abs(on.do2 - O2.coRef * on.cao2 * 10) < 1e-9);
check('Fick: VO2 = CO × (CaO2 − CvO2) × 10', Math.abs(on.vo2 - O2.coRef * 1.34 * O2.hb * (O2.sao2 - on.svo2) * 10) < 1e-6);
check('normal ScvO2 70–78%', on.svo2 > 0.7 && on.svo2 < 0.78, f2(on.svo2));
check('normal PCO2 gap 4 mmHg', Math.abs(on.gap - 4) < 1e-9);
check('VO2 supply independent above the critical DO2', Math.abs(oxygen(3.5).vo2 - on.vo2) < 1e-9);
check('VO2 falls below the critical DO2', oxygen(2).vo2 < on.vo2 - 1 && oxygen(2).deficit > 0);
check('PCO2 gap widens as flow falls', oxygen(3).gap > 6 && oxygen(8).gap < on.gap);
check('lactate normal at normal flow', Math.abs(lactateStep(1, 600, { deficit: 0, er: on.er, co: O2.coRef, cvp: 4 }) - 1) < 0.01);
check('lactate rises with an O2 deficit', lactateStep(1, 60, { deficit: 0.1, er: 0.65, co: 2, cvp: 4 }) > 3);
check('lactate rises with β2 stimulation at normal flow', lactateStep(1, 120, { deficit: 0, er: 0.25, co: O2.coRef, cvp: 4, beta2: 1 }) > 2);
const pn = perfusion({ map: 96, cvp: 4, pmsf: 7.8, svrRel: 1, co: O2.coRef });
check('normal capillary refill 2 s', Math.abs(pn.crt - 2) < 0.1, f2(pn.crt));
check('capillary refill prolonged by low flow and low perfusion pressure', perfusion({ map: 60, cvp: 10, pmsf: 10, svrRel: 1.3, co: 2.5 }).crt > 3);

// ---------- engine: venous return and LVOT ----------
const n = simulate({}), nV = simulate({ vStressed: 1005, baro: 0 }), nL = simulate({ vStressed: 505, baro: 0 });
check('normal Pmsf 7–10 mmHg (Rola 2025)', n.hemo.Pmsf > 7 && n.hemo.Pmsf < 10, f2(n.hemo.Pmsf));
check('Pmsf rises with volume and falls with loss', nV.hemo.Pmsf > n.hemo.Pmsf + 3 && nL.hemo.Pmsf < n.hemo.Pmsf - 2);
check('venous return = (Pmsf − RAP)/Rvr', Math.abs(n.hemo.vrGrad / n.hemo.Rvr * 60 / 1000 - n.hemo.CO) < 1e-9);
check('Rvr is independent of volume at fixed tone', Math.abs(nV.hemo.Rvr - n.hemo.Rvr) / n.hemo.Rvr < 0.02 && Math.abs(nL.hemo.Rvr - n.hemo.Rvr) / n.hemo.Rvr < 0.02);
check('mean circulatory filling pressure reported', n.hemo.Pmcf > 5 && n.hemo.Pmcf < 10, f2(n.hemo.Pmcf));
check('no LVOT gradient without obstruction', n.hemo.avPeakGrad < 5);
const L = { lvEes: 3.5, lvV0: 5, lvA: 0.35, lvBeta: 0.045, lvMass: 1.6, hr: 85, lvoto: 72, vStressed: 560, svr: 0.8 };
const g = (p) => simulate(p).hemo.avPeakGrad, g0 = g(L);
check('LVOTO: gradient present', g0 > 30, g0.toFixed(0));
check('LVOTO: inotrope raises the gradient', g({ ...L, lvEes: L.lvEes * 1.35, hr: L.hr + 10 }) > g0 + 10);
check('LVOTO: vasoconstrictor lowers it', g({ ...L, svr: L.svr * 1.5 }) < g0 - 10);
check('LVOTO: volume lowers it', g({ ...L, vStressed: L.vStressed + 150 }) < g0 - 5);
check('LVOTO: β-blockade lowers it', g({ ...L, hr: L.hr * 0.8, lvEes: L.lvEes * 0.85 }) < g0 - 10);
check('LVOTO: venodilator raises it', g({ ...L, vStressed: L.vStressed - 100 }) > g0 + 3);

// ---------- cases ----------
for (const s of SHOCK) { const pt = createPatient(s.id); check(`${s.label}: starts converged`, pt.r.converged && Number.isFinite(pt.out.map) && Number.isFinite(pt.out.lac)); }
check('healthy adult: all four interfaces coupled', interfaces(createPatient('normal').out).every((x) => x.ok));
{
  const { o0, o } = run('vasoplegia', (p) => setDrug(p, 'norepinephrine', 0.1), 15);
  check('vasoplegia: norepinephrine raises MAP past 65', o0.map < 65 && o.map > 75);
  check('vasoplegia: norepinephrine raises Pmsf', o.pmsf > o0.pmsf + 0.5);
  check('vasoplegia: interface II uncoupled at the start', !interfaces(o0)[1].ok);
}
{
  const t = createPatient('septicCM'); setDrug(t, 'norepinephrine', 0.1); advance(t, 15); const ne = t.out;
  setDrug(t, 'dobutamine', 5); advance(t, 15);
  check('septic CM: norepinephrine alone lowers CO', ne.co < createPatient('septicCM').out.co);
  check('septic CM: adding dobutamine raises CO and lowers Ea/Ees', t.out.co > ne.co + 0.5 && t.out.lvEaEes < ne.lvEaEes);
  const e = run('septicCM', (p) => setDrug(p, 'epinephrine', 0.05), 60), c = run('septicCM', () => {}, 60);
  check('septic CM: epinephrine raises lactate above the untreated course', e.o.lac > c.o.lac + 0.4, `${f2(e.o.lac)} vs ${f2(c.o.lac)}`);
}
{
  const d = run('cardiogenic', (p) => setDrug(p, 'dobutamine', 5), 15), ne = run('cardiogenic', (p) => setDrug(p, 'norepinephrine', 0.1), 15);
  const ntg = run('cardiogenic', (p) => setDrug(p, 'nitroglycerin', 50), 15), mil = run('cardiogenic', (p) => setDrug(p, 'milrinone', 0.375), 15);
  check('cardiogenic: LAP high with a normal CVP', d.o0.lap > 18 && d.o0.cvp < 8);
  check('cardiogenic: dobutamine raises CO and VTI', d.o.co > d.o0.co + 0.5 && d.o.vti > d.o0.vti);
  check('cardiogenic: norepinephrine raises MAP, lowers CO, raises LAP', ne.o.map > ne.o0.map && ne.o.co < ne.o0.co && ne.o.lap > ne.o0.lap);
  check('cardiogenic: nitroglycerin lowers LAP', ntg.o.lap < ntg.o0.lap - 2);
  check('cardiogenic: milrinone is slow (small change at 15 min)', mil.o.co - mil.o0.co < 0.4 * (d.o.co - d.o0.co));
}
{
  const pt = createPatient('hemorrhage'); const o0 = pt.out; advance(pt, 45); const o45 = pt.out;
  check('hemorrhage: MAP, CO and Pmsf fall', o45.map < o0.map - 15 && o45.co < o0.co - 1 && o45.pmsf < o0.pmsf - 3);
  check('hemorrhage: reflex tachycardia', o45.hr > o0.hr + 10);
  check('hemorrhage: Hb nearly unchanged during bleeding', o0.hb - o45.hb < 0.5);
  setBleed(pt, 0); give(pt, 'blood'); give(pt, 'blood'); advance(pt, 30);
  check('hemorrhage: blood restores MAP', pt.out.map > o45.map + 10);
}
{
  const f = run('peIschemia', (p) => give(p, 'crystalloid'), 15), ne = run('peIschemia', (p) => setDrug(p, 'norepinephrine', 0.1), 15);
  check('PE: fluid raises CVP without much CO', f.o.cvp > f.o0.cvp + 1 && f.o.co - f.o0.co < 0.3);
  check('PE: norepinephrine reverses the ischemic spiral', ne.o.ischR > 0.9 && ne.o.co > ne.o0.co + 1);
}
{
  const pt = createPatient('tamponade'); const o0 = pt.out; action(pt, 'drain'); advance(pt, 1);
  check('tamponade: drainage restores CO and lowers CVP', pt.out.co > o0.co + 1.5 && pt.out.cvp < o0.cvp - 3);
}
{
  const up = run('lvoto', (p) => setDrug(p, 'dobutamine', 10), 15), off = run('lvoto', (p) => { setDrug(p, 'dobutamine', 0); setDrug(p, 'phenylephrine', 100); }, 15);
  check('LVOTO case: more dobutamine raises gradient and lowers MAP', up.o.grad > up.o0.grad && up.o.map < up.o0.map);
  check('LVOTO case: stop dobutamine + phenylephrine lowers gradient and raises MAP', off.o.grad < off.o0.grad - 30 && off.o.map > off.o0.map + 10);
}

// ---------- PA catheter: challenges and where to read ----------
{
  const { _pac } = await import('../site/js/pacsim.js');
  const run = (preset, challenge) => { Object.assign(_pac.st, { preset, challenge, atr: 'sinus', resp: 'none', damp: 'ok', level: 0 }); _pac.buildBeat(); return { before: _pac.R0.hemo, after: _pac.R.hemo }; };
  const hf = run('hfpef', 'fluid'), nl = run('normal', 'fluid');
  check('PAC fluid challenge: HFpEF PAWP rises above 18', hf.before.LAP <= 18 && hf.after.LAP > 18, `${f2(hf.before.LAP)} → ${f2(hf.after.LAP)}`);
  check('PAC fluid challenge: normal PAWP stays at or below 18', nl.after.LAP <= 18 && nl.after.LAP > nl.before.LAP);
  const no = run('pahDecomp', 'ino');
  check('PAC inhaled NO: mPAP and PVR fall, CO does not', no.after.mPAP < no.before.mPAP - 5 && no.after.PVR_WU < no.before.PVR_WU && no.after.CO >= no.before.CO);
  run('normal', null);
  for (const pos of ['ra', 'rv', 'pa', 'wedge']) {
    _pac.st.pos = pos; const { out } = _pac.signal(40); const rd = _pac.reading(pos, out, 40 * _pac.FS - out.length);
    const s = _pac.stats(out);
    check(`PAC reading ${pos}: inside the trace's range`, rd && rd.value >= s.min - 1e-9 && rd.value <= s.max + 1e-9, rd ? f2(rd.value) : 'none');
  }
  Object.assign(_pac.st, { pos: 'wedge', atr: 'af' }); _pac.buildBeat();
  { const { out } = _pac.signal(40), rd = _pac.reading('wedge', out, 40 * _pac.FS - out.length); check('PAC reading wedge in AF: 130–160 ms band', rd && rd.band && Math.abs((rd.band[1] - rd.band[0]) / _pac.FS - 0.03) < 0.01); }
  Object.assign(_pac.st, { atr: 'sinus', pos: 'ra', challenge: null }); _pac.buildBeat();
}

// ---------- cases: goals, limits and a time budget ----------
// Each case starts away from its goal, has a reference sequence that reaches it without crossing a
// limit, and does not count the harmful or ineffective choices it teaches as solved. Every sentence
// of the review that quotes a value or a direction is checked against the values of that run.
{
  const drug = (id, rate) => ({ k: 'drug', id, rate }), fluid = { k: 'give', kind: 'crystalloid' }, blood = { k: 'give', kind: 'blood' };
  const act = (id) => ({ k: 'act', id }), uf = (v) => ({ k: 'uf', v });
  const KEY = { 'map': 'map', 'cardiac index': 'ci', 'cvp': 'cvp', 'mean la pressure': 'lap', 'scvo₂': 'scvo2', 'lactate': 'lac',
    'lv ea/ees': 'ea', 'rv ees/ea': 'rv', 'hemoglobin': 'hb', 'heart rate': 'hr' };
  const NAMES = 'MAP|[Cc]ardiac index|CVP|[Mm]ean LA pressure|ScvO₂|[Ll]actate|LV Ea/Ees|RV Ees/Ea|[Hh]emoglobin|[Hh]eart rate';
  // Sentences of the form "X rose from A to B", "X fell from A to B", "X stayed at B" and
  // "X is B ..., against A at takeover" must match the values at takeover and at the end of the run.
  const wrong = (g) => {
    const r = review(g), st = status(g), bad = [], n = (v) => parseFloat(v);
    for (const text of r.points) {
      for (const m of text.matchAll(new RegExp(`(${NAMES}) (rose|fell) from ([\\d.]+) to ([\\d.]+)`, 'g'))) {
        const k = KEY[m[1].toLowerCase()], a = n(m[3]), b = n(m[4]);
        if (a !== g.s0[k] || b !== st.s[k] || (m[2] === 'rose') !== (b > a)) bad.push(m[0]);
      }
      for (const m of text.matchAll(new RegExp(`(${NAMES}) stayed at ([\\d.]+)`, 'g'))) {
        const k = KEY[m[1].toLowerCase()];
        if (n(m[2]) !== st.s[k] || g.s0[k] !== st.s[k]) bad.push(m[0]);
      }
      for (const m of text.matchAll(new RegExp(`(${NAMES}) is ([\\d.]+)[^.]*?, against ([\\d.]+) at takeover`, 'g'))) {
        const k = KEY[m[1].toLowerCase()];
        if (n(m[2]) !== st.s[k] || n(m[3]) !== g.s0[k]) bad.push(m[0]);
      }
    }
    for (const [name, a, b] of r.rows) { const k = KEY[name.toLowerCase()]; if (n(a) !== g.s0[k] || n(b) !== st.s[k]) bad.push(`row ${name}`); }
    return bad;
  };
  const tell = (g) => { const s = status(g).s; return `${g.end} at ${Math.round(elapsed(g))} min, MAP ${s.map}, CI ${s.ci}, LAP ${s.lap}, ScvO2 ${s.scvo2}, lactate ${s.lac}, Ea/Ees ${s.ea}`; };
  const all = [];
  const play = (id, plan, opt) => { const g = replay(id, plan, opt); all.push([id, g]); return g; };
  const crossedAt = (g, id) => status(g).limits.find((l) => l.id === id).at;
  const met = (g, id) => status(g).goals.find((x) => x.id === id).met;
  const says = (g, re) => review(g).points.some((t) => re.test(t));
  // the review names a mechanism, and has not fallen back to its two neutral sentences
  const named = (g) => !review(g).points.some((t) => /too little for a mechanism|No treatment was given/.test(t));

  check('cases: six patients of the lab, each with goals and a reference path', CASES.length === 6 && CASES.every((c) => c.goals.length >= 2 && c.ref.plan.length >= 1 && SHOCK.some((s) => s.id === c.id)));
  // the values each story quotes at takeover
  const TAKEOVER = { vasoplegia: { map: 57, ci: 5.2 }, tamponade: { map: 70, ci: 1.6, cvp: 11 }, cardiogenic: { ci: 1.8, map: 74, lap: 23 },
    hemorrhage: { bled: 900, map: 86, ci: 2.5 }, peIschemia: { map: 44, ci: 0.8, lac: 7.7 }, septicCM: { map: 81, scvo2: 68, ea: 1.65 } };
  for (const c of CASES) {
    const g0 = start(c.id), st0 = status(g0);
    check(`case ${c.id}: takeover values quoted in the story`, Object.entries(TAKEOVER[c.id]).every(([k, v]) => g0.s0[k] === v), JSON.stringify(g0.s0));
    check(`case ${c.id}: not at the goal and inside every limit at takeover`, !st0.atGoal && st0.clean && c.limits.every((l) => !l.hit(st0.s, g0)) && elapsed(g0) === 0);
    check(`case ${c.id}: a change of the bleeding rate is refused`, apply(g0, { k: 'bleed', v: 0 }) === false);
    const g = play(c.id, []);
    check(`case ${c.id}: untreated, the goals are not met when the ${BUDGET} min end`, g.end === 'time' && !status(g).atGoal && Math.abs(elapsed(g) - BUDGET) < 1e-6, tell(g));
    check(`case ${c.id}: the untreated review says so or states what the values did`, review(g).points.length >= 1 && (c.id === 'hemorrhage' || c.id === 'tamponade' || /No treatment was given/.test(review(g).points[0])), review(g).points[0]);
    const r = play(c.id, c.ref.plan), s = status(r).s;
    check(`case ${c.id}: the reference path holds every goal for ${HOLD} min with no limit crossed`, r.end === 'solved' && status(r).clean, tell(r));
    check(`case ${c.id}: the reference path ends at the values its text quotes`, Object.entries(c.ref.end).every(([k, v]) => s[k] === v), JSON.stringify(s));
    check(`case ${c.id}: review of the reference path is the good verdict with at least one mechanism`, review(r).good && named(r) && review(r).path === c.ref.text(c.ref.end));
  }

  { const g = play('vasoplegia', [[0, fluid], [15, fluid], [30, fluid], [45, fluid]]);
    check('case vasoplegia: 2 L of crystalloid alone leave MAP below 65 mmHg', g.end === 'time' && !met(g, 'map') && says(g, /Capillary leak/), tell(g)); }
  { const g = play('vasoplegia', [[0, drug('dobutamine', 5)]]);
    check('case vasoplegia: dobutamine alone does not raise MAP', status(g).s.map <= g.s0.map && !met(g, 'map') && says(g, /inodilator/), tell(g)); }

  { const g = start('tamponade');
    check('case tamponade: drainage is refused before 10 min', !canAct(g, 'drain') && apply(g, act('drain')) === false && status(g).unlock.wait === 10);
    step(g, 10); check('case tamponade: drainage is possible from 10 min', canAct(g, 'drain') && status(g).unlock.wait === 0); }
  { const g = play('tamponade', [[0, drug('phenylephrine', 100)], [10, act('drain')]]);
    check('case tamponade: phenylephrine during the wait crosses the cardiac index limit, and drainage then ends the case as recovered', crossedAt(g, 'ci') !== null && crossedAt(g, 'ci') < 10 && g.end === 'recovered' && !review(g).good && says(g, /Cardiac index fell below 1\.5/), tell(g)); }
  { const g = play('tamponade', [[0, drug('dobutamine', 10)]]);
    check('case tamponade: dobutamine without drainage reaches a cardiac index of 2.2 and is not solved', status(g).s.ci >= 2.2 && !met(g, 'drain') && g.end === 'time', tell(g)); }
  { const g = play('tamponade', [[0, uf(1000)]]);
    check('case tamponade: fluid removal crosses the MAP limit', crossedAt(g, 'map') !== null && says(g, /during fluid removal/), tell(g)); }

  { const g = play('cardiogenic', [[0, fluid]]);
    check('case cardiogenic: 500 mL of crystalloid crosses the LA pressure limit', crossedAt(g, 'lap') !== null && !met(g, 'ci') && says(g, /after 500 mL of crystalloid/), tell(g)); }
  { const g = play('cardiogenic', [[0, drug('norepinephrine', 0.1)]]);
    check('case cardiogenic: norepinephrine alone raises MAP and crosses the LA pressure limit', status(g).s.map > g.s0.map && crossedAt(g, 'lap') !== null && !met(g, 'ci'), tell(g)); }
  { const g = play('cardiogenic', [[0, drug('phenylephrine', 100)]]);
    check('case cardiogenic: phenylephrine raises MAP and crosses the cardiac index limit', status(g).s.map > g.s0.map && crossedAt(g, 'ci') !== null, tell(g)); }
  { const g = play('cardiogenic', [[0, drug('milrinone', 0.375)]]);
    check('case cardiogenic: milrinone at the typical rate has not reached a cardiac index of 2.2 at 60 min', g.end === 'time' && !met(g, 'ci') && says(g, /half-life/), tell(g)); }

  { const g = start('hemorrhage');
    check('case hemorrhage: hemostasis is refused before 15 min', apply(g, act('control')) === false && status(g).unlock.wait === 15); }
  { const g = play('hemorrhage', [[0, blood], [0, blood]]);
    check('case hemorrhage: red cells without hemostasis cross the 1.5 L limit at 21 min and do not hold a cardiac index of 2.2', Math.round(crossedAt(g, 'loss')) === 21 && !met(g, 'ci') && !met(g, 'bleed') && g.end === 'time', tell(g)); }
  { const g = play('hemorrhage', [[0, drug('norepinephrine', 0.1)], [15, act('control')]]);
    check('case hemorrhage: norepinephrine with hemostasis holds MAP and leaves cardiac index below 2.2', met(g, 'map') && !met(g, 'ci') && g.end === 'time' && says(g, /does not replace the blood/), tell(g)); }
  { const g = play('hemorrhage', [[25, act('control')], [25, blood], [25, blood]]);
    check('case hemorrhage: hemostasis at 25 min ends as recovered, after the loss limit', g.end === 'recovered' && crossedAt(g, 'loss') !== null && !review(g).good, tell(g)); }
  { const g = play('hemorrhage', [[0, fluid], [0, fluid], [15, act('control')]]);
    check('case hemorrhage: a liter of crystalloid lowers hemoglobin by at least 1 g/dL', g.s0.hb - status(g).s.hb >= 1 && says(g, /dilutes the red cells/), tell(g)); }

  { const g = play('peIschemia', [[0, fluid]]);
    check('case peIschemia: 500 mL of crystalloid leaves MAP below 65 mmHg with lactate higher', !met(g, 'map') && !met(g, 'lac') && status(g).s.cvp > g.s0.cvp, tell(g)); }
  { const g = play('peIschemia', [[0, drug('ino', 20)]]);
    check('case peIschemia: the response to inhaled nitric oxide is labeled illustrative', g.end === 'solved' && says(g, /illustrative/), tell(g)); }

  { const g = play('septicCM', [[0, drug('vasopressin', 0.03)]]), s = status(g).s;
    check('case septicCM: vasopressin added raises MAP while ScvO2 falls and LV Ea/Ees rises', s.map > g.s0.map && s.scvo2 < g.s0.scvo2 && s.ea > g.s0.ea && g.end === 'time' && says(g, /more vasoconstriction/), tell(g)); }
  { const g = play('septicCM', [[0, drug('norepinephrine', 0)]]);
    check('case septicCM: stopping norepinephrine lowers LV Ea/Ees and leaves it above 1.36', status(g).s.ea < g.s0.ea && !met(g, 'ea') && g.end === 'time', tell(g)); }
  { const g = play('septicCM', [[0, fluid], [15, fluid]]);
    check('case septicCM: a liter of crystalloid leaves LV Ea/Ees and ScvO2 away from the goal', !met(g, 'ea') && !met(g, 'scvo2') && g.end === 'time', tell(g)); }
  { const a = replay('septicCM', CASE_BY.septicCM.ref.plan), b = start('septicCM');
    for (const [, ev] of CASE_BY.septicCM.ref.plan) apply(b, ev);
    while (!b.over) step(b, 2.5, 2.5);
    check('case septicCM: judged every 2.5 min, as at the fastest clock, the reference path has the same verdict', a.end === b.end && b.end === 'solved', `${a.end} at ${elapsed(a)}, ${b.end} at ${elapsed(b)}`); }
  { const g = replay('cardiogenic', [[0, drug('dobutamine', 5)]], { until: 5 }); stop(g);
    const r = review(g);
    check('case cardiogenic: stopping early gives the stopped verdict and names what is not met', g.end === 'stopped' && /^Stopped at 5 min/.test(r.head) && !r.good && (/Not met/.test(r.text) || /has held for/.test(r.text)), `${r.head}. ${r.text}`); }

  // numbers quoted under "How the cases are judged" on shock.html
  check('case text: SVR 20% lower in the vasoplegia case, PVR 30% higher in the embolism case',
    Math.abs(start('vasoplegia').pt.base.svr / createPatient('vasoplegia').base.svr - 0.8) < 1e-9 && Math.abs(start('peIschemia').pt.base.pvr / createPatient('peIschemia').base.pvr - 1.3) < 1e-9);
  { const pt = createPatient('vasoplegia'); let run = 0, best = 0;
    for (let t = 0; t < 60; t++) { if (t % 15 === 0) give(pt, 'crystalloid'); advance(pt, 1); run = +pt.out.map.toFixed(0) >= 65 ? run + 1 : 0; best = Math.max(best, run); }
    check('case text: crystalloid alone holds the free-practice vasoplegia patient at a MAP of 65 mmHg', best >= HOLD, `${best} min`); }
  { const pt = createPatient('peIschemia'), map0 = pt.out.map; setUF(pt, 500);
    while (pt.removed < 95 && pt.out.map < 65) advance(pt, 1);
    check('case text: the free-practice embolism patient leaves shock after removal of less than 100 mL', map0 < 65 && pt.out.map >= 65 && pt.removed < 100, `MAP ${f2(map0)} to ${f2(pt.out.map)} after ${pt.removed.toFixed(0)} mL`); }
  check('case text: the septic case with a depressed LV is taken over on norepinephrine 0.1', start('septicCM').pt.drugs.norepinephrine.rate === 0.1);
  { const pt = createPatient('hemorrhage'); let at = null, later = null;
    for (let t = 1; t <= 70 && !later; t++) { advance(pt, 1); if (!at && pt.q.vStressed <= 120.0001) at = { t, bled: pt.bled, map: pt.out.map, ci: pt.out.ci }; else if (at && t === at.t + 5) later = { map: pt.out.map, ci: pt.out.ci }; }
    check('case text: stressed volume reaches its floor of 120 mL after about 1.6 L of blood loss at 30 mL/min', at && pt.bleed === 30 && at.bled > 1550 && at.bled < 1650, at ? `${at.bled.toFixed(0)} mL at ${at.t} min` : 'floor not reached');
    check('case text: the circulation stops changing beyond the floor', later && Math.abs(later.map - at.map) < 0.05 && Math.abs(later.ci - at.ci) < 0.005, later ? `MAP ${f2(at.map)} then ${f2(later.map)}` : ''); }
  for (const id of ['vasoplegia', 'septicCM']) { const g = start(id);
    for (const [, ev] of CASE_BY[id].ref.plan) apply(g, ev);
    for (let t = 0; t < 60; t++) advance(g.pt, 1);          // the full hour, past the point at which the case is solved
    const lac = +g.pt.out.lac.toFixed(1);
    check(`case text: lactate has not fallen after an hour on the reference treatment of ${id}`, g.pt.out.map >= 65 && lac >= g.s0.lac, `${g.s0.lac} to ${lac}`); }

  // a seeded spread of other sequences, for the sentence checks only
  let seed = 20261224; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const MENU = [drug('norepinephrine', 0.1), drug('norepinephrine', 0.2), drug('vasopressin', 0.03), drug('phenylephrine', 100), drug('dobutamine', 5), drug('milrinone', 0.375),
    drug('epinephrine', 0.05), drug('nitroglycerin', 50), drug('nitroprusside', 0.5), fluid, blood, uf(500), act('drain'), act('control')];
  for (const c of CASES) {
    if (c.id === 'peIschemia') continue;          // its solver is slow near the ischemia threshold
    for (let i = 0; i < 4; i++) {
      const plan = []; for (let k = 0; k < 3; k++) plan.push([Math.floor(rnd() * 4) * 10, MENU[Math.floor(rnd() * MENU.length)]]);
      play(c.id, plan);
    }
  }
  const badAll = all.flatMap(([id, g]) => wrong(g).map((b) => `${id}: ${b}`));
  check(`cases: every quoted value and direction in ${all.length} reviews matches its run`, badAll.length === 0, badAll.slice(0, 4).join(' | '));
  const unexplained = all.filter(([, g]) => Object.keys(g.crossed).length && g.events.length && !named(g)).map(([id, g]) => `${id}: ${g.events.map((e) => e.id || e.kind || e.k).join('+')}`);
  check('cases: a run that crosses a limit after a treatment has at least one mechanism in its review', unexplained.length === 0, unexplained.slice(0, 4).join(' | '));
}

console.log(failed ? `\n${failed} test(s) failed` : '\nall shock tests passed');
process.exit(failed ? 1 : 0);
