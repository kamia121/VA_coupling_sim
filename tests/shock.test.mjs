// Shock lab: drug directions, kinetics, Fick identities, venous return, dynamic LVOT obstruction,
// and the course of each case. Run with: node tests/shock.test.mjs
import { simulate } from '../site/js/engine.js';
import { DRUGS, DRUG, FLUIDS, combine, kinetics } from '../site/js/pharm.js';
import { oxygen, lactateStep, perfusion, O2 } from '../site/js/oxygen.js';
import { SHOCK, VS_MIN, createPatient, clonePatient, advance, settle, volumeExhausted, setDrug, give, setBleed, setUF, action, interfaces, unischemic } from '../site/js/shockcore.js';
import { CASES, CASE_BY, BUDGET, HOLD, EFFUSION_RATE, shown, start, step, stop, status, elapsed, apply, canAct, review, replay, minute } from '../site/js/shockgame.js';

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
// Each case starts away from its goal and has a reference sequence that reaches it without crossing
// a limit. The review compares the patient with the same patient replayed without each treatment.
// Every treatment the page offers is played here in every case, alone, with the bedside action and
// with the reference treatment, and every value and mechanism a review states is checked against a
// second replay made in this file, which is solved at every step of the clock as the page is.
{
  const drug = (id, rate) => ({ k: 'drug', id, rate }), fluid = { k: 'give', kind: 'crystalloid' }, blood = { k: 'give', kind: 'blood' };
  const act = (id) => ({ k: 'act', id }), uf = (v) => ({ k: 'uf', v });
  const keyOf = (e) => (e.k === 'drug' ? `drug:${e.id}` : e.k === 'give' ? `give:${e.kind}` : e.k === 'uf' ? 'uf' : `act:${e.id}`);
  const todo = (pt, e) => { if (e.k === 'drug') setDrug(pt, e.id, e.rate); else if (e.k === 'give') give(pt, e.kind); else if (e.k === 'uf') setUF(pt, e.v); else action(pt, e.id); };
  const at3 = (t) => t.toFixed(3);
  // one patient at one minute: the values as displayed, the engine's output and the determinants
  const view = (pt) => ({ t: pt.t, s: shown(pt.out, pt), o: pt.out, svr: pt.r.eff.svr, pvr: pt.q.pvr, q: pt.q, fixed: pt.base.pvrFixed || 0, vs: pt.q.vStressed, floor: volumeExhausted(pt), pcd: pt.pcdFluid, tamp: pt.pcdRate > 0 });
  // The plans below are played on the 2.5 min clock, the fastest of the page, as a solve near the
  // threshold of RV ischemia takes up to 0.7 s. The reference paths and the minutes that the text
  // quotes are replayed on the 1 min clock.
  const TICK = 2.5;

  // The second replay: the case from takeover with a list of recorded events, stepped and solved on
  // the same clock, which is what the page shows when the case is played without a treatment. A
  // plan played below serves as the second replay of every plan that holds it. The review reads
  // its comparison patient with one solve at the minute it quotes, so the two routes differ.
  const runs = new Map();
  const sig = (id, events) => id + JSON.stringify(events.map((e) => [e.t, e.k, e.id || e.kind || '', e.rate ?? e.v ?? '']));
  // A case played as the page plays it. `seen` keeps the patient at every step.
  const play = (id, plan, opt = {}) => {
    const g = start(id), dt = opt.tick || TICK, until = opt.until ?? BUDGET;
    g.seen = new Map([[at3(0), view(g.pt)]]);
    for (let t = 0; t < until && !g.over; t += dt) {
      for (const [m, ev] of plan) if (m === t) apply(g, ev);
      g.seen.set(at3(g.pt.t), view(g.pt));
      if (!g.over) { step(g, dt, dt); g.seen.set(at3(g.pt.t), view(g.pt)); }
    }
    if (dt === TICK && !runs.has(sig(id, g.events))) runs.set(sig(id, g.events), { from: g, i: g.events.length, at: g.seen });
    return g;
  };
  const second = (id, events, T) => {
    const key = sig(id, events);
    let run = runs.get(key);
    if (!run || (!run.at.has(at3(T)) && (run.pt || run.from.pt).t > T + 1e-9)) {
      run = { pt: start(id).pt, i: 0, at: new Map() }; run.at.set(at3(0), view(run.pt));
      if (!runs.has(key)) runs.set(key, run);
    }
    if (run.at.has(at3(T))) return run.at.get(at3(T));
    if (!run.pt) run.pt = clonePatient(run.from.pt);          // a played case is carried on past its end
    const pt = run.pt;
    while (pt.t < T - 1e-9) {
      while (run.i < events.length && events[run.i].t <= pt.t + 1e-9) todo(pt, events[run.i++]);
      const next = run.i < events.length ? events[run.i].t : Infinity;
      advance(pt, Math.min(TICK, T - pt.t, next - pt.t));
      run.at.set(at3(pt.t), view(pt));
    }
    return run.at.get(at3(T));
  };

  // What a mechanism sentence asserts of the patient with the treatment (a) against the patient
  // without it (b). A sentence the list does not know fails, so a new sentence needs a new entry.
  // `m` is the match of the entry in the sentence, for the numbers the sentence quotes.
  const svPct = (a, b) => 100 * (a.o.sv / b.o.sv - 1);
  // The oxygen balance of the RV with the ischemia rule off, solved for the two patients of the second
  // replay: the change in demand and in supply with the treatment, in percent, and each patient's balance.
  const un = (v) => (v.un ||= unischemic(v.q));
  const bal = (a, b) => { const x = un(a), y = un(b); return { x, y, dem: 100 * (x.dR / y.dR - 1), sup: 100 * (x.sR / y.sR - 1) }; };
  const quoted = (word, n, dirn, v) => (word === 'unchanged' ? Math.abs(v) < 1.5 : Math.abs(Math.abs(v) - n) <= 1 && Math.sign(v) === (dirn === 'higher' ? 1 : -1));
  const CLAIMS = [
    [/RV ischemia is less .*RV Ees is higher/, (a, b) => a.o.ischR > b.o.ischR && a.o.rvEes > b.o.rvEes && (b.o.ischR >= 0.96 || a.o.ischR < 0.97)],
    [/RV ischemia is worse .*RV Ees is lower/, (a, b) => a.o.ischR < b.o.ischR && a.o.rvEes < b.o.rvEes && (a.o.ischR >= 0.96 || b.o.ischR < 0.97)],
    // the aortic pressure is named as the cause only when, with the ischemia rule off, the supply carries more of the difference than the demand
    [/as the higher aortic pressure raises the coronary perfusion/, (a, b) => { const u = bal(a, b); return u.sup >= 4.5 && Math.abs(u.sup) >= Math.abs(u.dem) - 1 && u.x.map > u.y.map; }],
    [/as the lower aortic pressure lowers the coronary perfusion/, (a, b) => { const u = bal(a, b); return u.sup <= -4.5 && Math.abs(u.sup) >= Math.abs(u.dem) - 1 && u.x.map < u.y.map; }],
    [/the RV is ischemic [^,]* and not [^,]*(, as [^,]*)?, and RV Ees is lower/, (a, b) => a.o.ischR < 0.97 && b.o.ischR >= 0.96],
    [/Before any ischemia, the oxygen demand of the RV is (unchanged|(\d+)% (higher|lower)) .*and its coronary supply is (unchanged|(\d+)% (higher|lower))(, so (supply exceeds demand|demand exceeds supply))?\./, (a, b, m) => {
      const u = bal(a, b), turned = (a.o.ischR < 0.97) !== (b.o.ischR < 0.97);
      const so = !m[8] || (m[8] === 'demand exceeds supply' ? u.x.sR < u.x.dR && u.y.sR >= u.y.dR && a.o.ischR < 0.97 : u.x.sR >= u.x.dR && u.y.sR < u.y.dR && b.o.ischR < 0.97);
      return turned && so && quoted(m[1], +m[2], m[3], u.dem) && quoted(m[4], +m[5], m[6], u.sup); }],
    [/The RV is still ischemic at this aortic pressure/, (a, b) => a.o.ischR < 1 && a.o.map > b.o.map],
    [/MAP is lower because the systemic vascular resistance/, (a, b) => a.o.map < b.o.map && a.svr < b.svr],
    [/MAP is higher because the systemic vascular resistance/, (a, b) => a.o.map > b.o.map && a.svr > b.svr],
    [/resistance and the cardiac index are lower|although cardiac index is lower/, (a, b) => a.o.ci < b.o.ci],
    [/resistance and the cardiac index are higher|although cardiac index is higher/, (a, b) => a.o.ci > b.o.ci],
    [/([Tt]he LV is ischemic|LV ischemia is worse) .*LV Ees is lower/, (a, b) => a.o.ischL < 1 && a.o.ischL < b.o.ischL && a.o.lvEes < b.o.lvEes],
    [/the LV is ischemic [^,]* and not .*LV Ees is higher/, (a, b) => b.o.ischL < 1 && a.o.ischL > b.o.ischL && a.o.ischL >= 0.96 && a.o.lvEes > b.o.lvEes],
    [/the RV is ischemic [^,]* and not .*RV Ees is higher/, (a, b) => b.o.ischR < 1 && a.o.ischR > b.o.ischR && a.o.ischR >= 0.96 && a.o.rvEes > b.o.rvEes],
    [/ischemi[ac] .*(with|without) .*Ees is (lower|higher)/, (a, b, m, text) => /^In the simulator /.test(text)],
    // a ventricle that is ischemic with a treatment while its Ees is no lower than without it: the quoted percentage is the
    // ischemia factor, which is the Ees as a share of the Ees under the same treatment in the absence of ischemia
    [/the (LV|RV) is ischemic [^,]*, as \1 oxygen demand exceeds coronary supply\. Ischemia leaves \1 Ees (\d+)% below its value under the same treatment without ischemia\.( \1 Ees is still higher than it is .+\.)?$/, (a, b, m, text) => {
      const k = m[1] === 'LV' ? 'ischL' : 'ischR', e = m[1] === 'LV' ? 'lvEes' : 'rvEes';
      return /^In the simulator /.test(text) && a.o[k] < 0.97 && b.o[k] >= 0.97 && a.o[e] >= 0.95 * b.o[e] && Math.abs(100 * (1 - a.o[k]) - +m[2]) <= 0.5 + 1e-9 && !!m[3] === a.o[e] > 1.05 * b.o[e]; }],
    [/Ischemia leaves (LV|RV) Ees|ischemia reduces (LV|RV) Ees/, (a, b, m, text) => /under the same treatment without ischemia|in that condition without ischemia/.test(text)],
    [/the (LV|RV) is ischemic [^,]* and not [^,]*\.$/, (a, b, m, text) => { const k = m[1] === 'LV' ? 'ischL' : 'ischR'; return /^In the simulator /.test(text) && b.o[k] < 0.97 && a.o[k] >= 0.97; }],
    [/ischemia reduces (LV|RV) Ees by (\d+)% .* and by (\d+)% .*\. Each percentage is relative to \1 Ees in that condition without ischemia\.$/, (a, b, m, text) => {
      const k = m[1] === 'LV' ? 'ischL' : 'ischR';
      return /^In the simulator /.test(text) && a.o[k] < 0.97 && b.o[k] < 0.97 && Math.abs(100 * (1 - a.o[k]) - +m[2]) <= 0.5 + 1e-9 && Math.abs(100 * (1 - b.o[k]) - +m[3]) <= 0.5 + 1e-9; }],
    [/LV ischemia is worse/, (a, b) => b.o.ischL < 1],
    [/LV ischemia is less .*LV Ees is higher/, (a, b) => a.o.ischL > b.o.ischL && a.o.lvEes > b.o.lvEes],
    [/([Tt]he RV is ischemic|RV ischemia is worse) .*RV Ees is lower/, (a, b) => a.o.ischR < 1 && a.o.ischR < b.o.ischR && a.o.rvEes < b.o.rvEes],
    [/ejects a smaller stroke volume against the higher Ea/, (a, b) => a.o.sv < b.o.sv && a.o.lvEaEes * a.o.lvEes > b.o.lvEaEes * b.o.lvEes],
    [/and the mean LA pressure is higher/, (a, b) => a.o.lap > b.o.lap],
    [/Venous return and stroke volume are lower with the smaller stressed volume/, (a, b) => a.o.sv < b.o.sv && a.vs < b.vs],
    [/ejects a smaller stroke volume with the lower Ees/, (a, b) => a.o.sv < b.o.sv && a.o.lvEes < b.o.lvEes],
    [/because the baroreflex slows the heart rate at the higher MAP/, (a, b) => a.o.ci < b.o.ci && a.o.hr < b.o.hr && a.o.map > b.o.map],
    // the heart rates and the stroke volume that a sentence quotes
    [/heart rate at the higher MAP \((\d+) against (\d+)\/min\)/, (a, b, m) => a.s.hr === +m[1] && Math.abs(b.s.hr - m[2]) <= 1],
    [/the heart rate is (\d+)\/min against (\d+)\/min/, (a, b, m) => a.s.hr === +m[1] && Math.abs(b.s.hr - m[2]) <= 1],
    [/stroke volume is (\d+)% (larger|smaller)/, (a, b, m) => Math.sign(svPct(a, b)) === (m[2] === 'larger' ? 1 : -1) && Math.abs(Math.abs(svPct(a, b)) - m[1]) <= 1],
    [/stroke volume is unchanged/, (a, b) => Math.abs(svPct(a, b)) < 1.5],
    [/stroke volume changes by less than 3%/, (a, b) => Math.abs(svPct(a, b)) < 4],
    [/with a higher LV Ees the stroke volume is/, (a, b) => a.o.lvEes > b.o.lvEes && a.o.sv > b.o.sv],
    // the sentences on pericardial fluid are for two patients who both still have it
    [/filling is limited by pericardial fluid|The pericardial fluid limits filling/, (a, b) => a.tamp && b.tamp],
    [/With a higher RV Ees the RV ejects a larger stroke volume/, (a, b) => a.o.rvEes > b.o.rvEes && a.o.sv > b.o.sv],
    [/With a higher LV Ees the LV ejects a larger stroke volume/, (a, b) => a.o.lvEes > b.o.lvEes && a.o.sv > b.o.sv && !(a.o.hr - b.o.hr >= 3.5 && a.o.hr / b.o.hr > a.o.sv / b.o.sv + 0.01)],
    [/fills at a lower mean LA pressure/, (a, b) => a.o.lap < b.o.lap],
    [/ejects a larger stroke volume against the lower Ea/, (a, b) => a.o.sv > b.o.sv && a.o.lvEaEes * a.o.lvEes < b.o.lvEaEes * b.o.lvEes],
    [/The higher LV Ees is offset by the higher Ea/, (a, b) => a.o.lvEes > b.o.lvEes && a.o.lvEaEes * a.o.lvEes > b.o.lvEaEes * b.o.lvEes],
    [/[Cc]ardiac index is lower because (the heart rate is \d+|the baroreflex slows the heart rate)/, (a, b) => a.o.ci < b.o.ci && a.o.hr < b.o.hr],
    [/[Cc]ardiac index is higher because the heart rate is \d+/, (a, b) => a.o.ci > b.o.ci && a.o.hr > b.o.hr],
    [/With a smaller stressed volume the LV fills/, (a, b) => a.vs < b.vs],
    [/of the pulmonary vascular resistance is fixed obstruction that a vasodilator does not lower, so the resistance is (\d+)% lower/, (a, b, m, text) => a.fixed === 0.5 && /^In the simulator half of the pulmonary/.test(text) && Math.round(100 * (1 - a.pvr / b.pvr)) === +m[1] && +m[1] >= 3 && a.o.ischR < 0.97 && b.o.ischR < 0.97 && /The fixed share is illustrative\.$/.test(text)],
    [/The RV ejects against a lower pulmonary vascular resistance/, (a, b, m, text) => a.pvr < b.pvr && a.o.rvEesEa > b.o.rvEesEa && /half of the resistance is fixed obstruction/.test(text) === (a.fixed === 0.5) && /illustrative/.test(text) === (a.fixed > 0)],
    [/extract a smaller share of the oxygen/, (a, b) => a.o.svo2 > b.o.svo2],
    [/extract a larger share of the oxygen/, (a, b) => a.o.svo2 < b.o.svo2],
    [/With a higher (hemoglobin and a higher )?cardiac output/, (a, b) => a.o.ci > b.o.ci],
    [/With a lower (hemoglobin and a lower )?cardiac output/, (a, b) => a.o.ci < b.o.ci],
    [/With a higher hemoglobin/, (a, b) => a.o.hb > b.o.hb],
    [/With a lower hemoglobin/, (a, b) => a.o.hb < b.o.hb],
    [/Ea is lower with the lower resistance and LV Ees is no higher/, (a, b) => a.svr < b.svr && a.o.lvEaEes < b.o.lvEaEes && a.s.ea > 1.36 && a.o.lvEes < 1.06 * b.o.lvEes],
    [/gains less than a tenth in stroke volume from more filling, and the added volume raises the mean LA pressure/, (a, b) => a.o.sv / b.o.sv < 1.1 && a.o.lap > b.o.lap && a.vs > b.vs],
    [/raises the CVP in a larger proportion than the stroke volume/, (a, b) => a.o.cvp > b.o.cvp && a.o.cvp / b.o.cvp > a.o.sv / b.o.sv],
    [/Venous return and stroke volume are higher with the larger stressed volume/, (a, b) => a.o.sv > b.o.sv && a.vs > b.vs],
    [/raises the filling pressures without a larger stroke volume/, (a, b) => (a.o.lap > b.o.lap || a.o.cvp > b.o.cvp) && a.o.sv / b.o.sv < 1.03],
    [/dilutes the red cells/, (a, b) => a.o.hb < b.o.hb],
    [/The filling pressures are lower, and stroke volume changes/, (a, b) => a.o.lap < b.o.lap || a.o.cvp < b.o.cvp],
    [/fill to a larger volume at a lower venous pressure/, (a, b) => a.o.cvp < b.o.cvp && a.o.sv > b.o.sv],
  ];
  // a difference between the two patients that a review should not leave without a mechanism
  const LARGE = { map: 8, ci: 0.4, lap: 4, cvp: 4, scvo2: 6, ea: 0.2, vti: 3 };
  const RAWV = { map: (o) => o.map, ci: (o) => o.ci, lap: (o) => o.lap, cvp: (o) => o.cvp, scvo2: (o) => o.svo2 * 100, ea: (o) => o.lvEaEes, vti: (o) => o.vti };
  const n = (v) => parseFloat(String(v).replace(/,/g, ''));
  // The comparison patient of the review is solved once, and the second replay at every step, so a
  // value can differ by one unit of its last displayed digit. A larger difference fails.
  const UNIT = { map: 1, hr: 1, cvp: 1, lap: 1, scvo2: 1, vti: 1, ci: 0.1, hb: 0.1, ea: 0.01, rv: 0.01, bled: 1 };
  const RAWS = { ...RAWV, hr: (o) => o.hr, hb: (o) => o.hb, rv: (o) => o.rvEesEa, bled: (o) => o.bled };
  const TOL = 1, worst = {};
  const near = (id, k, raw, b) => { const d = Math.abs(raw - RAWS[k](b.o)) / UNIT[k]; (worst[id] ||= {})[k] = Math.max(worst[id][k] || 0, d); return d <= TOL; };

  // Every statement of a review against the run and the second replay. Returns what does not hold.
  const faults = (id, g) => {
    const r = review(g), c = g.c, T = g.pt.t, bad = [], end = view(g.pt);
    const full = (at) => (Math.abs(at - T) < 1e-9 ? end : g.seen.get(at3(at)));
    const less = (key, at) => second(id, g.events.filter((e) => keyOf(e) !== key), at);
    const keys = [...new Set(g.events.map(keyOf))], watch = [...new Set([...c.goals, ...c.limits].map((x) => x.k || x.id).concat(c.watch))].filter((k) => k in end.s && k !== 'lac' && k !== 'bled');
    if (r.given.length !== keys.length || r.items.length !== keys.length) bad.push(`treatments ${keys.join(',')} but ${r.items.length} explained`);
    // values quoted with and without a treatment
    for (const q of r.audit.pairs) {
      const a = full(q.at), b = less(q.key, q.at);
      if (!a || a.s[q.k] !== q.with) bad.push(`${q.key} at ${q.at}: ${q.k} is ${a && a.s[q.k]} with it, the review says ${q.with}`);
      if (!near(id, q.k, q.raw, b) && b.s[q.k] !== q.without) bad.push(`${q.key} at ${q.at}: ${q.k} is ${b.s[q.k]} without it, the review says ${q.without}`);
      if (a && (a.floor || b.floor)) bad.push(`${q.key} at ${q.at}: values compared at the volume floor`);
    }
    // mechanisms
    for (const m of r.audit.claims) {
      const a = full(m.at), b = less(m.key, m.at), rules = CLAIMS.filter(([re]) => re.test(m.text));
      if (!rules.length) bad.push(`${m.key}: no check for "${m.text}"`);
      else if (!a) bad.push(`${m.key} at ${m.at}: minute not played`);
      else for (const [re, ok] of rules) if (!ok(a, b, m.text.match(re), m.text)) bad.push(`${m.key} at ${at3(m.at)}: "${m.text}" fails ${re.source}`);
    }
    // the table: takeover, the end, and the end without each treatment
    r.given.forEach((t) => {
      const b = less(t.key, T);
      if (b.floor !== !!t.floor) bad.push(`${t.key}: floor ${b.floor} in the second replay`);
      if (!b.floor) for (const k of watch) if (!near(id, k, t.raw[k], b) && t.cf[k] !== b.s[k]) bad.push(`${t.key}: table ${k} ${t.cf[k]} without it, second replay ${b.s[k]}`);
    });
    // each treatment has its values or the statement that none are compared, and a large difference has a mechanism
    r.given.forEach((t, i) => {
      const lines = r.items[i].lines.join(' '), b = less(t.key, T);
      if (!/At \d+ min|so no values are compared/.test(lines) && !r.limits.length) bad.push(`${t.key}: no values given`);
      // the volume floor, with the treatment and without it
      if (/represents with[^.]*? and not (without (it|them)|with it left)/.test(lines) && !(end.floor && !b.floor)) bad.push(`${t.key}: "at the floor with it and not without it" is false`);
      if (/represents with[^.]*? and (without (it|them)|with it left)/.test(lines) && !(end.floor && b.floor)) bad.push(`${t.key}: "at the floor with it and without it" is false`);
      const lost = lines.match(/the blood loss is ([\d,]+) mL at \d+ min and the stressed volume has fallen/);
      if (lost && !(b.floor && !end.floor && n(lost[1]) === Math.round(b.o.bled))) bad.push(`${t.key}: "at the floor without it" is false`);
      if ((end.floor || b.floor) && !/so no values are compared/.test(lines)) bad.push(`${t.key}: values compared at the volume floor`);
      // the part of the lactate that epinephrine makes through β2 stimulation
      const part = +end.o.lacB2.toFixed(1), epi = lines.match(/It accounts for ([\d.]+) mmol\/L of the lactate of ([\d.]+) mmol\/L at (\d+) min/);
      if (epi && !(t.key === 'drug:epinephrine' && +epi[1] === part && +epi[2] === end.s.lac && +epi[3] === minute(T) && part <= end.o.lac)) bad.push(`${t.key}: ${epi[0]}, the run has ${part} of ${end.s.lac}`);
      if (!epi && t.key === 'drug:epinephrine' && part >= 0.1) bad.push(`${t.key}: ${part} mmol/L of lactate from β2 stimulation is not stated`);
      if (t.key !== 'drug:epinephrine' && !keys.includes('drug:epinephrine') && end.o.lacB2 !== 0) bad.push(`${t.key}: β2 lactate ${end.o.lacB2} with no epinephrine`);
      if (/Lactate rose from/.test(lines)) bad.push(`${t.key}: a rise of lactate is credited to one treatment`);
      // a comparison before drainage is made at the minute of drainage, for a treatment started before it
      const pre = lines.match(/At (\d+) min, before drainage,/);
      if (pre && !(g.acts.drain && +pre[1] === minute(g.acts.drain[0]) && g.events.find((e) => keyOf(e) === t.key).t < g.acts.drain[0] && full(g.acts.drain[0]).tamp && less(t.key, g.acts.drain[0]).tamp)) bad.push(`${t.key}: "${pre[0]}" is not before drainage`);
      // a drug opens with its direct actions, which are the same at every minute of the run
      if (t.key.startsWith('drug:') && !/^(By its direct action|Stopping|Reducing) /.test(r.items[i].lines[0])) bad.push(`${t.key}: opens with "${r.items[i].lines[0]}"`);
      if (end.floor || b.floor) return;
      const large = Object.keys(LARGE).filter((k) => watch.includes(k) && Math.abs(RAWV[k](end.o) - RAWV[k](b.o)) >= LARGE[k]);
      if (large.length && !r.audit.claims.some((m) => m.key === t.key)) bad.push(`${t.key}: ${large.join(', ')} differ${large.length > 1 ? '' : 's'} widely with no mechanism (${large.map((k) => `${k} ${end.s[k]} against ${b.s[k]}`).join(', ')})`);
      const also = /Every goal is also met/.test(lines), holds = c.goals.every((x) => x.id !== 'lac' && (x.id === 'drain' ? t.key !== 'act:drain' && !!g.acts.drain : x.id === 'bleed' ? t.key !== 'act:control' && g.pt.bleed === 0 : x.ok(b.s, g)));
      if (also && !holds) bad.push(`${t.key}: "every goal is also met without it" is false`);
    });
    // limits: every crossing has a line, and the line holds at that minute
    const crossed = c.limits.filter((l) => l.id in g.crossed);
    if (r.limits.length !== crossed.length) bad.push(`${crossed.length} limits crossed, ${r.limits.length} explained`);
    for (const l of crossed) {
      const at = g.crossed[l.id].t, line = r.limits.find((x) => x.startsWith(l.crossed)) || '', before = keys.filter((k) => g.events.find((e) => keyOf(e) === k).t < at - 1e-9);
      if (!line) { bad.push(`limit ${l.id}: no line`); continue; }
      if (l.k === 'bled') continue;
      const alone = second(id, [], at), m = line.match(/[Ww]ith nothing given it is ([\d.,]+)/);
      if (m && n(m[1]) !== alone.s[l.k]) bad.push(`limit ${l.id}: ${alone.s[l.k]} with nothing given, the review says ${m[1]}`);
      if (/No treatment had been given by then/.test(line) && before.length) bad.push(`limit ${l.id}: a treatment had been given`);
      if (/stays beyond the limit when any one/.test(line) && !before.every((k) => l.hit(less(k, at).s, g))) bad.push(`limit ${l.id}: not beyond the limit without each treatment`);
      if (!before.length && !/No treatment had been given by then|hemopericardium had grown/.test(line)) bad.push(`limit ${l.id}: unexplained with no treatment before it`);
      if (before.length && !m && !/stays beyond the limit|[Ww]ithout |[Ww]ith .* left at /.test(line)) bad.push(`limit ${l.id}: no comparison in "${line}"`);
      for (const q of r.audit.pairs.filter((x) => Math.abs(x.at - at) < 1e-9 && x.k === l.k && line.includes(`it is ${x.without}`))) if (l.hit({ ...less(q.key, at).s }, g)) bad.push(`limit ${l.id}: still crossed without ${q.key}`);
      // with two treatments behind one limit, the mechanism that follows a value names its treatment
      const parts = line.split(/(?=Without the |With [a-z ]+ left at )/).slice(1);
      if (parts.length > 1) for (const part of parts) { const rest = part.replace(/^.*?at that minute\. ?/, '').replace(/ ?The hemopericardium had grown.*$/, ''); if (rest && !/^(With |In the simulator )/.test(rest)) bad.push(`limit ${l.id}: "${rest}" names no treatment`); }
      const grown = line.match(/hemopericardium had grown by (\d+) mL/);
      if (grown && Math.abs(+grown[1] - (full(at).pcd - g.pt0.pcdFluid)) > 0.5 + 1e-6) bad.push(`limit ${l.id}: effusion grew ${Math.round(full(at).pcd - g.pt0.pcdFluid)} mL, the review says ${grown[1]}`);
    }
    // notes on the course
    for (const note of r.notes) {
      let m;
      if ((m = note.match(/From hemostasis at (\d+) min to (\d+) min cardiac index rose from ([\d.]+) to ([\d.]+)/))) {
        const then = [...g.seen.values()].find((x) => Math.round(x.t) === +m[1] && x.t >= g.acts.control[0] - 1e-9);
        if (!then || then.s.ci !== +m[3] || end.s.ci !== +m[4] || !(end.s.ci > then.s.ci)) bad.push(`note: ${m[0]}`);
      }
      if ((m = note.match(/has grown by (\d+) mL since takeover/)) && Math.abs(+m[1] - (g.pt.pcdFluid - g.pt0.pcdFluid)) > 0.5 + 1e-6) bad.push(`note: effusion grew ${Math.round(g.pt.pcdFluid - g.pt0.pcdFluid)} mL, the review says ${m[1]}`);
      if ((m = note.match(/Lactate is ([\d.]+) mmol\/L, against ([\d.]+) at takeover, and is (still rising|falling|steady)/))) {
        const then = g.seen.get(at3(T - 5)), d = then ? end.o.lac - then.o.lac : NaN;
        if (+m[1] !== end.s.lac || +m[2] !== g.s0.lac || !(m[3] === 'still rising' ? d > 0 : m[3] === 'falling' ? d < 0 : Math.abs(d) <= 0.021)) bad.push(`note: ${m[0]} (change ${f2(d)} over 5 min)`);
      }
      if ((m = note.match(/Lactate is ([\d.]+) mmol\/L and has not fallen/)) && !(+m[1] === end.s.lac && end.s.lac >= g.s0.lac)) bad.push(`note: ${m[0]}`);
      if ((m = note.match(/the loss has reached ([\d,]+) mL/)) && n(m[1]) !== end.s.bled) bad.push(`note: ${m[0]}`);
    }
    // an infusion running at takeover is named when nothing was added to it
    const ran = DRUGS.filter((d) => g.pt0.drugs[d.id].rate > 0), said = r.notes.join(' ');
    if (!keys.length && ran.length && !(ran.every((d) => new RegExp(`${d.name} was left at ${g.pt0.drugs[d.id].rate} `, 'i').test(said)) && /nothing was added during the case/.test(said))) bad.push(`note: ${said}`);
    if (!keys.length && !ran.length && !/No treatment was given during the case/.test(said)) bad.push(`note: ${said}`);
    if (keys.length && /No treatment was given|nothing was added/.test(said)) bad.push('note: a treatment was given');
    if (ran.length && r.table.head.includes('Nothing given')) bad.push('table: "Nothing given" with an infusion running at takeover');
    if (/restoring MAP and cardiac output/.test(said)) bad.push('note: restoring MAP and cardiac output');
    if (g.end === 'lost') {
      const m = r.text.match(/At a blood loss of ([\d,]+) mL( and a fluid removal of ([\d,]+) mL)? the stressed volume/), out = Math.round(g.pt.removed - g.removed0);
      if (!m || n(m[1]) !== end.s.bled || (out >= 1) !== !!m[2] || (m[2] && n(m[3]) !== out)) bad.push(`verdict: ${r.text} (loss ${end.s.bled} mL, removal ${out} mL)`);
    }
    if (r.good !== (g.end === 'solved')) bad.push('verdict');
    if (/too little for a mechanism/.test(r.points.join(' '))) bad.push('fallback sentence');
    return bad;
  };
  const tell = (g) => { const s = status(g).s; return `${g.end} at ${Math.round(elapsed(g))} min, MAP ${s.map}, CI ${s.ci}, LAP ${s.lap}, CVP ${s.cvp}, ScvO2 ${s.scvo2}, lactate ${s.lac}, Ea/Ees ${s.ea}, VTI ${s.vti}`; };
  const crossedAt = (g, id) => status(g).limits.find((l) => l.id === id).at;
  const met = (g, id) => status(g).goals.find((x) => x.id === id).met;
  const says = (g, re) => review(g).points.some((t) => re.test(t));

  // ---- rules ----
  check('cases: six patients of the lab, each with goals and a reference path', CASES.length === 6 && CASES.every((c) => c.goals.length >= 2 && c.ref.plan.length >= 1 && SHOCK.some((s) => s.id === c.id)));
  check(`cases: a case lasts ${BUDGET} min and the goals must hold for ${HOLD} min, as the page says`, BUDGET === 60 && HOLD === 10);
  { // thresholds quoted under "How the cases are judged"
    const goal = (id, k) => CASE_BY[id].goals.find((x) => (x.k || x.id) === k), limit = (id, k) => CASE_BY[id].limits.find((x) => x.k === k), g0 = {};
    check('case text: goals at MAP 65 mmHg, cardiac index 2.2, ScvO2 70%, LV Ea/Ees 1.36 and LVOT VTI 18 cm',
      goal('vasoplegia', 'map').ok({ map: 65 }, g0) && !goal('vasoplegia', 'map').ok({ map: 64 }, g0) && goal('vasoplegia', 'ci').ok({ ci: 2.2 }, g0) && !goal('vasoplegia', 'ci').ok({ ci: 2.1 }, g0)
      && goal('septicCM', 'scvo2').ok({ scvo2: 70 }, g0) && !goal('septicCM', 'scvo2').ok({ scvo2: 69 }, g0) && goal('septicCM', 'ea').ok({ ea: 1.36 }, g0) && !goal('septicCM', 'ea').ok({ ea: 1.37 }, g0)
      && goal('hemorrhage', 'vti').ok({ vti: 18 }, g0) && !goal('hemorrhage', 'vti').ok({ vti: 17 }, g0));
    check('case text: limits in three cases, at cardiac index 1.5, MAP 65 mmHg, mean LA pressure 25 mmHg and a loss of 1.5 L',
      CASES.filter((c) => c.limits.length).map((c) => c.id).join() === 'tamponade,cardiogenic,hemorrhage' && CASES.every((c) => !c.limits.length || c.limits.length === 2)
      && ['tamponade', 'cardiogenic', 'hemorrhage'].every((id) => limit(id, 'ci').hit({ ci: 1.4 }, g0) && !limit(id, 'ci').hit({ ci: 1.5 }, g0))
      && limit('tamponade', 'map').hit({ map: 64 }, g0) && !limit('tamponade', 'map').hit({ map: 65 }, g0) && limit('cardiogenic', 'lap').hit({ lap: 26 }, g0) && !limit('cardiogenic', 'lap').hit({ lap: 25 }, g0)
      && limit('hemorrhage', 'bled').hit({ bled: 1510 }, g0) && !limit('hemorrhage', 'bled').hit({ bled: 1500 }, g0));
  }
  // the values each story quotes at takeover
  const TAKEOVER = { vasoplegia: { map: 56, ci: 5.3, hr: 114 }, tamponade: { map: 70, ci: 1.7, cvp: 11, hr: 88 }, cardiogenic: { ci: 1.8, map: 74, lap: 23, hr: 117 },
    hemorrhage: { bled: 900, map: 86, hr: 78, ci: 2.5, vti: 18 }, peIschemia: { map: 45, ci: 0.8, cvp: 13, hr: 93, lac: 7.5 }, septicCM: { map: 81, ci: 3.1, scvo2: 68, lac: 2.6, ea: 1.74 } };
  for (const c of CASES) {
    const g0 = start(c.id), st0 = status(g0);
    check(`case ${c.id}: takeover values of the story`, Object.entries(TAKEOVER[c.id]).every(([k, v]) => g0.s0[k] === v), JSON.stringify(g0.s0));
    check(`case ${c.id}: not at the goal and inside every limit at takeover`, !st0.atGoal && st0.clean && c.limits.every((l) => !l.hit(st0.s, g0)) && elapsed(g0) === 0);
    check(`case ${c.id}: a change of the bleeding rate is refused`, apply(g0, { k: 'bleed', v: 0 }) === false);
    check(`case ${c.id}: a treatment set to the value it already has is not recorded`, apply(g0, drug('dobutamine', 0)) === true && apply(g0, uf(0)) === true && g0.events.length === 0);
    const r = replay(c.id, c.ref.plan), s = status(r).s;
    check(`case ${c.id}: the reference path holds every goal for ${HOLD} min with no limit crossed`, r.end === 'solved' && status(r).clean, tell(r));
    check(`case ${c.id}: the reference path ends at the values its text quotes`, Object.entries(c.ref.end).every(([k, v]) => s[k] === v), JSON.stringify(s));
    check(`case ${c.id}: review of the reference path is the good verdict and quotes the path`, review(r).good && review(r).path === c.ref.text(c.ref.end) && review(r).items.length === new Set(r.events.map(keyOf)).size);
  }
  { const g = replay('cardiogenic', [[0, drug('dobutamine', 5)]], { until: 5 }); stop(g);
    const r = review(g);
    check('case cardiogenic: stopping early gives the stopped verdict and names what is not met', g.end === 'stopped' && /^Stopped at 5 min/.test(r.head) && !r.good && (/Not met/.test(r.text) || /has been met since/.test(r.text)), `${r.head}. ${r.text}`); }
  { const g = start('tamponade');
    check('case tamponade: drainage is refused before 10 min', !canAct(g, 'drain') && apply(g, act('drain')) === false && status(g).unlock.wait === 10);
    step(g, 10); check('case tamponade: drainage is possible from 10 min', canAct(g, 'drain') && status(g).unlock.wait === 0); }
  { const g = start('hemorrhage');
    check('case hemorrhage: hemostasis is refused before 15 min', apply(g, act('control')) === false && status(g).unlock.wait === 15); }

  // The review reads its comparison patients with one solve at the minute it quotes. A jump of the
  // drug levels and volumes followed by one solve gives the displayed values of a run solved every
  // minute, for every value but lactate, which integrates the course.
  for (const [id, plan, T] of [['vasoplegia', [[0, drug('norepinephrine', 0.1)], [5, fluid]], 40], ['tamponade', [[0, drug('dobutamine', 5)], [10, act('drain')]], 30], ['cardiogenic', [[0, fluid], [10, drug('milrinone', 0.375)]], 45],
    ['hemorrhage', [[0, blood], [15, act('control')]], 40], ['peIschemia', [[0, drug('norepinephrine', 0.05)], [0, fluid]], 25], ['septicCM', [[0, drug('norepinephrine', 0)], [5, drug('dobutamine', 5)]], 35]]) {
    const g = replay(id, plan, { until: T }), pt = clonePatient(g.pt0);
    for (const e of g.events) { advance(pt, Math.max(0, e.t - pt.t), false); todo(pt, e); }
    advance(pt, g.pt.t - pt.t, false); settle(pt);
    const a = shown(g.pt.out, g.pt), b = shown(pt.out, pt), differ = Object.keys(RAWS).filter((k) => a[k] !== b[k] && Math.abs(RAWS[k](g.pt.out) - RAWS[k](pt.out)) > TOL * UNIT[k]);
    check(`case ${id}: one solve after a jump to ${Math.round(g.pt.t)} min gives the values of the run solved every minute`, differ.length === 0, differ.map((k) => `${k} ${a[k]} against ${b[k]}`).join(', '));
  }

  // ---- every treatment in every case ----
  const dose = (d, x) => drug(d.id, +Math.min(d.max, x * d.typical).toFixed(4));
  const menu = (c) => {      // [name, plan, at the typical dose]
    const m = [];
    for (const d of DRUGS) {
      if (c.id === 'septicCM' && d.id === 'norepinephrine') { m.push(['norepinephrine stopped', [[0, drug(d.id, 0)]], true], ['norepinephrine 0.05', [[0, drug(d.id, 0.05)]], false], ['norepinephrine 0.2', [[0, drug(d.id, 0.2)]], false]); continue; }
      m.push([`${d.id} ${d.typical}`, [[0, dose(d, 1)]], true]);
      // twice the typical dose, which the embolism case plays for the vasopressors and inotropes only, as each of its plans takes seconds
      if (c.id !== 'peIschemia' || /Vasopressors|Inotropes/.test(d.group)) m.push([`${d.id} ${+(2 * d.typical).toFixed(3)}`, [[0, dose(d, 2)]], false]);
      if (c.id === 'peIschemia' && d.id === 'norepinephrine') m.push(['norepinephrine 0.05', [[0, drug(d.id, 0.05)]], false]);
    }
    m.push(['crystalloid 500 mL', [[0, fluid]], true], ['red cells 2 units', [[0, blood], [0, blood]], true], ['fluid removal 500 mL/h', [[0, uf(500)]], true]);
    if (c.id !== 'peIschemia') m.push(['crystalloid 1 L', [[0, fluid], [15, fluid]], false], ['crystalloid 2 L', [[0, fluid], [15, fluid], [30, fluid], [45, fluid]], false], ['fluid removal 1000 mL/h', [[0, uf(1000)]], false]);
    return m;
  };
  // combinations a single treatment does not show, among them the ones an earlier review got wrong
  const EXTRA = {
    vasoplegia: [['nitroprusside with dobutamine', [[0, drug('nitroprusside', 0.5)], [0, drug('dobutamine', 5)]]], ['dobutamine with crystalloid', [[0, drug('dobutamine', 5)], [0, fluid]]],
      ['norepinephrine 0.05', [[0, drug('norepinephrine', 0.05)]]], ['norepinephrine from 20 min', [[20, drug('norepinephrine', 0.1)]]]],
    tamponade: [['drain at 40 min', [[40, act('drain')]]], ['crystalloid 500 mL at 5 min, drain at 20 min', [[5, fluid], [20, act('drain')]]],
      ['drain at 10 min, phenylephrine from 12.5 min', [[10, act('drain')], [12.5, drug('phenylephrine', 100)]]], ['drain at 10 min, crystalloid at 12.5 min', [[10, act('drain')], [12.5, fluid]]],
      ['norepinephrine with crystalloid, drain at 10 min', [[0, drug('norepinephrine', 0.1)], [0, fluid], [10, act('drain')]]]],
    cardiogenic: [['crystalloid, norepinephrine from 20 min', [[0, fluid], [20, drug('norepinephrine', 0.1)]]], ['crystalloid, dobutamine from 20 min', [[0, fluid], [20, drug('dobutamine', 5)]]],
      ['esmolol with norepinephrine', [[0, drug('esmolol', 50)], [0, drug('norepinephrine', 0.1)]]], ['phenylephrine with crystalloid', [[0, drug('phenylephrine', 100)], [0, fluid]]]],
    hemorrhage: [['fluid removal 1000 mL/h with epinephrine', [[0, uf(1000)], [0, drug('epinephrine', 0.05)]]], ['control and red cells at 22.5 min', [[22.5, act('control')], [22.5, blood], [22.5, blood]]], ['control at 15 min, one unit', [[15, act('control')], [15, blood]]],
      ['norepinephrine and red cells, control at 15 min', [[0, drug('norepinephrine', 0.1)], [0, blood], [0, blood], [15, act('control')]]]],
    peIschemia: [['norepinephrine 0.05 with dobutamine', [[0, drug('norepinephrine', 0.05)], [0, drug('dobutamine', 5)]]], ['ino 40', [[0, drug('ino', 40)]]], ['epoprostenol 8', [[0, drug('epoprostenol', 8)]]],
      ['norepinephrine 0.05 with ino 20', [[0, drug('norepinephrine', 0.05)], [0, drug('ino', 20)]]], ['norepinephrine 0.04', [[0, drug('norepinephrine', 0.04)]]], ['norepinephrine 0.04 with ino 20', [[0, drug('norepinephrine', 0.04)], [0, drug('ino', 20)]]], ['norepinephrine 0.06', [[0, drug('norepinephrine', 0.06)]]],
      ['norepinephrine 0.05 with fluid removal 1000 mL/h', [[0, drug('norepinephrine', 0.05)], [0, uf(1000)]]], ['norepinephrine 0.1 with nitroprusside 0.5', [[0, drug('norepinephrine', 0.1)], [0, drug('nitroprusside', 0.5)]]], ['norepinephrine 0.1 with dobutamine 2.5', [[0, drug('norepinephrine', 0.1)], [0, drug('dobutamine', 2.5)]]], ['ino 40 with milrinone 0.75', [[0, drug('ino', 40)], [0, drug('milrinone', 0.75)]]]],
    septicCM: [['norepinephrine stopped, dobutamine', [[0, drug('norepinephrine', 0)], [0, drug('dobutamine', 5)]]], ['norepinephrine stopped, vasopressin', [[0, drug('norepinephrine', 0)], [0, drug('vasopressin', 0.03)]]],
      ['norepinephrine 0.2, back to 0.1 at 10 min', [[0, drug('norepinephrine', 0.2)], [10, drug('norepinephrine', 0.1)]]], ['epinephrine with red cells', [[0, drug('epinephrine', 0.05)], [0, blood], [0, blood]]]],
  };
  const plans = (c) => {
    const m = menu(c), u = c.unlock, out = [['nothing', []], ...m.map(([name, plan]) => [name, plan])];
    if (u) { out.push([`${u.act} at ${u.at} min`, [[u.at, act(u.act)]]]); for (const [name, plan] of m) out.push([`${name}, ${u.act} at ${u.at} min`, [...plan, [u.at, act(u.act)]]]); }
    else { const ref = c.ref.plan[0][1]; for (const [name, plan, typical] of m) if (typical && !(plan[0][1].k === 'drug' && plan[0][1].id === ref.id)) out.push([`${ref.id} ${ref.rate} with ${name}`, [...c.ref.plan, ...plan]]); }
    return [...out, ...EXTRA[c.id]];
  };
  // SHOCK_GRID=print lists the outcome of every plan; SHOCK_CASE=<id> plays one case.
  const grid = {}, print = process.env.SHOCK_GRID === 'print', only = process.env.SHOCK_CASE;
  const PLAYED = CASES.filter((c) => !only || c.id === only);
  for (const c of PLAYED) {
    const t0 = Date.now();
    grid[c.id] = new Map();
    for (const [name, plan] of plans(c)) {
      const g = play(c.id, plan);
      if (plan.length && !g.events.length) continue;          // the treatment is already running at that rate
      grid[c.id].set(name, { g, bad: faults(c.id, g) });
      if (print) console.log(`${c.id} | ${name} | ${tell(g)}${Object.keys(g.crossed).length ? ` | crossed ${Object.entries(g.crossed).map(([k, v]) => `${k} at ${Math.round(v.t)}`).join(', ')}` : ''}${g.pt.out.ischL < 0.97 ? ` | LV ischemia ${f2(g.pt.out.ischL)}` : ''}${c.id !== 'peIschemia' && g.pt.out.ischR < 0.97 ? ` | RV ischemia ${f2(g.pt.out.ischR)}` : ''}`);
    }
    if (print) console.log(`${c.id}: ${grid[c.id].size} plans in ${((Date.now() - t0) / 1000).toFixed(0)} s, largest difference from the second replay in units of the last digit ${JSON.stringify(Object.fromEntries(Object.entries(worst[c.id] || {}).map(([k, v]) => [k, +v.toFixed(2)])))}`);
  }
  const at = (id, name) => grid[id].get(name).g, ended = (id, how) => [...grid[id]].filter(([, x]) => how.includes(x.g.end)).map(([name]) => name);
  for (const c of PLAYED) {
    const want = [...DRUGS.map((d) => `drug:${d.id}`), 'give:crystalloid', 'give:blood', 'uf', ...(c.unlock ? [`act:${c.unlock.act}`] : [])];
    const alone = new Set([...grid[c.id].values()].filter((x) => new Set(x.g.events.map(keyOf)).size === 1).map((x) => keyOf(x.g.events[0])));
    check(`case ${c.id}: every infusion, both fluids, fluid removal${c.unlock ? ' and the bedside action' : ''} are each played alone (${grid[c.id].size} plans)`, want.every((k) => alone.has(k)), want.filter((k) => !alone.has(k)).join(', '));
    const bad = [...grid[c.id]].flatMap(([name, x]) => x.bad.map((b) => `[${name}] ${b}`));
    check(`case ${c.id}: every value, mechanism, table column, limit and note of ${grid[c.id].size} reviews holds in a second replay`, bad.length === 0, `${bad.length}: ${bad.slice(0, print ? 200 : 5).join(' | ')}`);
  }
  if (print) for (const c of PLAYED) console.log(`${c.id} solved: ${ended(c.id, ['solved']).join('; ')}\n${c.id} recovered: ${ended(c.id, ['recovered']).join('; ')}\n${c.id} lost: ${ended(c.id, ['lost']).join('; ')}`);

  // ---- which plans reach the goals (on the 2.5 min clock of the plans above) ----
  if (!only) {
    const running = (g, ids) => ids.some((d) => g.pt.drugs[d].rate > 0), names = (id, how) => ended(id, how).join('; ');
    const PRESSORS = ['norepinephrine', 'epinephrine', 'vasopressin', 'phenylephrine'];
    check('case vasoplegia: every solved plan has a vasopressor running, and each of the four solves it alone', ended('vasoplegia', ['solved']).every((x) => running(at('vasoplegia', x), PRESSORS))
      && PRESSORS.every((d) => at('vasoplegia', `${d} ${DRUG[d].typical}`).end === 'solved'), names('vasoplegia', ['solved']));
    check('case vasoplegia: 2 L of crystalloid or two units of red cells alone leave MAP below 65 mmHg', ['crystalloid 2 L', 'red cells 2 units'].every((x) => at('vasoplegia', x).end === 'time' && !met(at('vasoplegia', x), 'map')), `${tell(at('vasoplegia', 'crystalloid 2 L'))} | ${tell(at('vasoplegia', 'red cells 2 units'))}`);
    { const a = at('vasoplegia', 'dobutamine 5'), b = at('vasoplegia', 'nothing');
      check('case vasoplegia: dobutamine alone lowers MAP and makes the LV ischemic, and its review gives the reduction in LV Ees attributable to ischemia against the Ees at that dose without ischemia', status(a).s.map < status(b).s.map && a.pt.out.ischL < 0.9 && b.pt.out.ischL === 1 && a.pt.out.lvEes > 1.05 * b.pt.out.lvEes && says(a, /^In the simulator the LV is ischemic with the dobutamine, as LV oxygen demand exceeds coronary supply\. Ischemia leaves LV Ees 26% below its value under the same treatment without ischemia\. LV Ees is still higher than it is without the dobutamine\.$/), `${tell(a)}, ischemia ${f2(a.pt.out.ischL)}`); }

    { // the tiles show no Ees, so the review table adds the row of a ventricle whose Ees a sentence quotes
      const ees = (g, v) => review(g).table.rows.find((x) => x[0] === `${v} Ees (mmHg/mL)`), a = at('vasoplegia', 'dobutamine 5'), lv = ees(a, 'LV');
      check('review table: LV Ees is 3.16 mmHg/mL with the dobutamine and 2.97 without it, in the row the review adds when a sentence quotes LV Ees', !!lv && lv[2] === '3.16' && lv[3] === '2.97' && lv[1] === '2.97' && review(a).table.head[2] === 'Without dobutamine' && !ees(a, 'RV') && /Ees is the end-systolic elastance of a ventricle as it is with the drugs, the baroreflex and any ischemia acting on it\.$/.test(review(a).table.caption), lv ? lv.join(' | ') : 'no row');
      const none = (g) => !ees(g, 'LV') && !ees(g, 'RV'), pe = at('peIschemia', 'norepinephrine 0.1');
      check('review table: no Ees row for crystalloid alone or for a drug whose only Ees sentence is its direct action on both ventricles, and an RV row when the review says RV Ees is higher', none(at('vasoplegia', 'crystalloid 500 mL')) && !/Ees/.test(review(at('vasoplegia', 'crystalloid 500 mL')).table.caption) && none(at('vasoplegia', 'norepinephrine 0.1')) && !!ees(pe, 'RV') && !ees(pe, 'LV') && says(pe, /RV Ees is higher/), (ees(pe, 'RV') || ['no row']).join(' | ')); }
    check('case tamponade: no plan reaches the goals without drainage', ended('tamponade', ['solved', 'recovered']).every((x) => !!at('tamponade', x).acts.drain) && ended('tamponade', ['solved']).length >= 10);
    check('case tamponade: untreated, the growing hemopericardium takes MAP and cardiac index past their limits', crossedAt(at('tamponade', 'nothing'), 'map') !== null && crossedAt(at('tamponade', 'nothing'), 'ci') !== null && says(at('tamponade', 'nothing'), /hemopericardium had grown by \d+ mL/), tell(at('tamponade', 'nothing')));
    check('case tamponade: drainage delayed to 40 min ends as recovered, after both limits', at('tamponade', 'drain at 40 min').end === 'recovered' && !review(at('tamponade', 'drain at 40 min')).good, tell(at('tamponade', 'drain at 40 min')));
    check('case tamponade: a vasopressor at twice the typical dose during the wait crosses the cardiac index limit before drainage', ['norepinephrine 0.2', 'vasopressin 0.06', 'phenylephrine 200'].every((d) => { const g = at('tamponade', `${d}, drain at 10 min`); return crossedAt(g, 'ci') !== null && crossedAt(g, 'ci') <= 10 && g.end !== 'solved'; }));
    check('case tamponade: a vasodilator during the wait crosses the MAP limit before drainage', ['nitroglycerin 50', 'nitroprusside 0.5'].every((d) => { const g = at('tamponade', `${d}, drain at 10 min`); return crossedAt(g, 'map') !== null && crossedAt(g, 'map') <= 10 && g.end === 'recovered'; }));
    check('case tamponade: dobutamine without drainage is not solved', ['dobutamine 5', 'dobutamine 10'].every((d) => at('tamponade', d).end === 'time' && !met(at('tamponade', d), 'drain')));

    const INO = ['dobutamine', 'milrinone', 'epinephrine', 'nitroprusside'];
    check('case cardiogenic: every solved plan has an inotrope or nitroprusside running', ended('cardiogenic', ['solved', 'recovered']).every((x) => running(at('cardiogenic', x), INO)) && at('cardiogenic', 'dobutamine 5').end === 'solved', names('cardiogenic', ['solved']));
    check('case cardiogenic: crystalloid, red cells or norepinephrine alone cross the LA pressure limit', ['crystalloid 500 mL', 'red cells 2 units', 'norepinephrine 0.1'].every((x) => crossedAt(at('cardiogenic', x), 'lap') !== null && !met(at('cardiogenic', x), 'ci')));
    check('case cardiogenic: phenylephrine or vasopressin alone cross the cardiac index limit', ['phenylephrine 100', 'vasopressin 0.03'].every((x) => crossedAt(at('cardiogenic', x), 'ci') !== null && status(at('cardiogenic', x)).s.map > at('cardiogenic', x).s0.map));
    check('case cardiogenic: milrinone at the typical rate has not reached a cardiac index of 2.2 at 60 min, and its review gives the half-life', at('cardiogenic', 'milrinone 0.375').end === 'time' && !met(at('cardiogenic', 'milrinone 0.375'), 'ci') && says(at('cardiogenic', 'milrinone 0.375'), /half-life of about 2 hours/) && DRUG.milrinone.tHalf === 120, tell(at('cardiogenic', 'milrinone 0.375')));
    check('case cardiogenic: norepinephrine added to dobutamine leaves the cardiac index below 2.2', at('cardiogenic', 'dobutamine 5 with norepinephrine 0.1').end === 'time' && !met(at('cardiogenic', 'dobutamine 5 with norepinephrine 0.1'), 'ci'));

    const noControl = [...grid.hemorrhage].filter(([, x]) => !x.g.acts.control).map(([name]) => name);
    check(`case hemorrhage: all ${noControl.length} plans without hemostasis end at the volume floor`, noControl.length >= 25 && noControl.every((x) => at('hemorrhage', x).end === 'lost'), noControl.filter((x) => at('hemorrhage', x).end !== 'lost').join('; '));
    check('case hemorrhage: hemostasis alone, or with any infusion, does not reach an LVOT VTI of 18 cm', ['control at 15 min', ...DRUGS.flatMap((d) => [`${d.id} ${d.typical}, control at 15 min`, `${d.id} ${+(2 * d.typical).toFixed(3)}, control at 15 min`])].every((x) => at('hemorrhage', x).end !== 'solved' && at('hemorrhage', x).end !== 'recovered' && !met(at('hemorrhage', x), 'vti')),
      DRUGS.map((d) => `${d.id} ${d.typical}, control at 15 min`).filter((x) => met(at('hemorrhage', x), 'vti')).join('; '));
    check('case hemorrhage: every solved plan has hemostasis and red cells or at least a liter of crystalloid', ended('hemorrhage', ['solved', 'recovered']).every((x) => { const g = at('hemorrhage', x); return !!g.acts.control && (g.fluid.blood >= 1 || g.fluid.crystalloid >= 2); }) && at('hemorrhage', 'red cells 2 units, control at 15 min').end === 'solved', names('hemorrhage', ['solved', 'recovered']));
    check('case hemorrhage: a liter of crystalloid with hemostasis lowers hemoglobin by at least 1 g/dL', at('hemorrhage', 'crystalloid 1 L, control at 15 min').s0.hb - status(at('hemorrhage', 'crystalloid 1 L, control at 15 min')).s.hb >= 1 && says(at('hemorrhage', 'crystalloid 1 L, control at 15 min'), /dilutes the red cells/));
    check('case hemorrhage: norepinephrine with hemostasis holds MAP and leaves cardiac index below 2.2', met(at('hemorrhage', 'norepinephrine 0.1, control at 15 min'), 'map') && !met(at('hemorrhage', 'norepinephrine 0.1, control at 15 min'), 'ci'));
    { const g = at('hemorrhage', 'control and red cells at 22.5 min'), r = review(g);
      check('case hemorrhage: hemostasis and red cells at 22.5 min end as recovered, after the loss limit, and the review gives one minute for both', g.end === 'recovered' && crossedAt(g, 'loss') !== null && /at 23 min/.test(r.limits.join(' ')) && r.items.some((x) => /^Hemostasis at 23 min/.test(x.label)), `${tell(g)}; ${r.limits.join(' ')}; ${r.items.map((x) => x.label).join('; ')}`); }

    check('case peIschemia: norepinephrine 0.1 alone meets the goals, norepinephrine 0.04 does only with inhaled nitric oxide 20 ppm, as the page says, and 0.06 does alone', at('peIschemia', 'norepinephrine 0.1').end === 'solved' && at('peIschemia', 'norepinephrine 0.04').end === 'time' && at('peIschemia', 'norepinephrine 0.04 with ino 20').end === 'solved' && at('peIschemia', 'norepinephrine 0.04 with ino 20').pt.out.ischR > 0.99 && at('peIschemia', 'norepinephrine 0.05 with ino 20').end === 'solved' && at('peIschemia', 'norepinephrine 0.06').end === 'solved', names('peIschemia', ['solved']));
    check('case peIschemia: no pulmonary vasodilator alone meets the goals, and the RV stays ischemic on each', ['ino 20', 'ino 40', 'epoprostenol 4', 'epoprostenol 8', 'ino 40 with milrinone 0.75'].every((x) => at('peIschemia', x).end === 'time' && !met(at('peIschemia', x), 'map') && at('peIschemia', x).pt.out.ischR < 0.5), ['ino 20', 'ino 40', 'epoprostenol 4', 'epoprostenol 8', 'ino 40 with milrinone 0.75'].map((x) => `${x}: ${tell(at('peIschemia', x))}`).join('; '));
    check('case peIschemia: the review of inhaled nitric oxide states the fixed half and that it is illustrative', says(at('peIschemia', 'ino 20'), /In the simulator half of the pulmonary vascular resistance is fixed obstruction that a vasodilator does not lower, so the resistance is 14% lower with the inhaled nitric oxide and the RV is still ischemic\. The fixed share is illustrative\./) && says(at('peIschemia', 'norepinephrine 0.04 with ino 20'), /The RV ejects against a lower pulmonary vascular resistance\. In the simulator half of the resistance is fixed obstruction that a vasodilator does not lower, and that share is illustrative\./), review(at('peIschemia', 'ino 20')).items.map((x) => x.lines.join(' ')).join(' | '));
    check('case peIschemia: norepinephrine 0.05, dobutamine, crystalloid, red cells and fluid removal alone do not', ['norepinephrine 0.05', 'dobutamine 5', 'dobutamine 10', 'crystalloid 500 mL', 'red cells 2 units', 'fluid removal 500 mL/h'].every((x) => at('peIschemia', x).end === 'time' && !met(at('peIschemia', x), 'map')));
    check('case peIschemia: dobutamine added to norepinephrine leaves the RV ischemic and lactate rising', at('peIschemia', 'norepinephrine 0.1 with dobutamine 5').end === 'time' && !met(at('peIschemia', 'norepinephrine 0.1 with dobutamine 5'), 'lac') && says(at('peIschemia', 'norepinephrine 0.1 with dobutamine 5'), /^In the simulator the RV is ischemic with the dobutamine and not without it, and RV Ees is lower\.$/) && says(at('peIschemia', 'norepinephrine 0.1 with dobutamine 5'), /^Before any ischemia, the oxygen demand of the RV is 25% higher with the dobutamine and its coronary supply is 2% higher, so demand exceeds supply\.$/) && !says(at('peIschemia', 'norepinephrine 0.1 with dobutamine 5'), /lower aortic pressure/) && says(at('peIschemia', 'norepinephrine 0.1 with dobutamine 5'), /is still rising/) && at('peIschemia', 'norepinephrine 0.1 with dobutamine 2.5').end === 'solved', review(at('peIschemia', 'norepinephrine 0.1 with dobutamine 5')).items.map((x) => x.lines.join(' ')).join(' | '));

    check('case septicCM: every solved plan has dobutamine, milrinone or nitroprusside running', ended('septicCM', ['solved']).every((x) => running(at('septicCM', x), ['dobutamine', 'milrinone', 'nitroprusside'])) && at('septicCM', 'dobutamine 5').end === 'solved', names('septicCM', ['solved']));
    { const g = at('septicCM', 'norepinephrine stopped'), s = status(g).s;
      check('case septicCM: stopping norepinephrine lowers LV Ea/Ees and leaves it above 1.36', s.ea < g.s0.ea && !met(g, 'ea') && g.end === 'time' && says(g, /stays above 1\.36/), tell(g)); }
    { // the page's clock at 1×, which judges the goals every half minute
      const page = (plan) => { const g = start('septicCM'); for (let i = 0; i < 2 * BUDGET && !g.over; i++) { for (const [m, ev] of plan) if (m === i / 2) apply(g, ev); step(g, 0.5, 0.5); } return g; };
      const g = page([[0, drug('norepinephrine', 0)]]), d = page([[0, drug('dobutamine', 5)]]), n = page([[0, drug('nitroprusside', 1)]]);
      check('README: in the septic case stopping norepinephrine ends at an LV Ea/Ees of 1.46, dobutamine 5 solves it at 12 min at 1.14, and nitroprusside 1 at 20 min at 1.36',
        g.end === 'time' && status(g).s.ea === 1.46 && d.end === 'solved' && minute(elapsed(d)) === 12 && status(d).s.ea === 1.14 && n.end === 'solved' && minute(elapsed(n)) === 20 && status(n).s.ea === 1.36, `${tell(g)}; ${tell(d)}; ${tell(n)}`);
      const mil = (t0) => page([[t0, drug('milrinone', 0.75)]]), m0 = mil(0), m6 = mil(6), m7 = mil(7);
      check('README: milrinone 0.75 solves the septic case at 54 min when started at takeover, solves it when started at 6 min, and does not when started at 7 min (half-life 120 min)',
        m0.end === 'solved' && minute(elapsed(m0)) === 54 && m6.end === 'solved' && m7.end === 'time' && DRUG.milrinone.tHalf === 120, `${tell(m0)} (${elapsed(m0)}); ${tell(m6)}; ${tell(m7)}`); }
    { const g = at('septicCM', 'vasopressin 0.03'), s = status(g).s;
      check('case septicCM: vasopressin added raises MAP while ScvO2 falls and LV Ea/Ees rises', s.map > g.s0.map && s.scvo2 < g.s0.scvo2 && s.ea > g.s0.ea && g.end === 'time', tell(g)); }
    check('case septicCM: a liter of crystalloid leaves LV Ea/Ees and ScvO2 away from the goal', !met(at('septicCM', 'crystalloid 1 L'), 'ea') && !met(at('septicCM', 'crystalloid 1 L'), 'scvo2'));
  }

  // ---- the six sentences that the second critique found false, each on the plan that showed it ----
  if (!only) {
    const item = (g, re) => { const r = review(g); return (r.items.find((x) => re.test(x.label)) || { lines: [] }).lines.join(' '); };
    { const a = item(at('tamponade', 'drain at 10 min, phenylephrine from 12.5 min'), /^Phenylephrine/), b = item(at('tamponade', 'drain at 10 min, crystalloid at 12.5 min'), /^Crystalloid/), u = item(at('tamponade', 'phenylephrine 100'), /^Phenylephrine/) + review(at('tamponade', 'phenylephrine 100')).limits.join(' ');
      check('case tamponade: a treatment given after drainage is not explained by pericardial fluid, and the same treatment before drainage is', !/pericardial fluid/.test(a) && !/pericardial fluid/.test(b) && /The LV ejects a smaller stroke volume against the higher Ea/.test(a) && /filling is limited by pericardial fluid/.test(u), `${a} | ${b}`); }
    { const a = item(at('tamponade', 'fluid removal 1000 mL/h, drain at 10 min'), /^Fluid removal/), b = item(at('tamponade', 'esmolol 50, drain at 10 min'), /^Esmolol/);
      check('case tamponade: fluid removal or esmolol started before drainage is read at the minute before it as well', at('tamponade', 'fluid removal 1000 mL/h, drain at 10 min').end === 'solved' && /At 10 min, before drainage, MAP is \d+ mmHg with the fluid removal and \d+ mmHg without it/.test(a) && /At 10 min, before drainage, cardiac index is [\d.]+ L\/min\/m² with the esmolol and [\d.]+ L\/min\/m² without it/.test(b), `${a} | ${b}`); }
    { const g = at('septicCM', 'nothing'), r = review(g), two = review(at('septicCM', 'norepinephrine stopped, dobutamine'));
      check('case septicCM: with nothing added the review names the norepinephrine that was running, and the table has no "Nothing given" column', /Norepinephrine was left at 0\.1 µg\/kg\/min, and nothing was added during the case/.test(r.notes.join(' ')) && !/No treatment was given/.test(r.points.join(' ')) && two.table.head.includes('Nothing changed') && !two.table.head.includes('Nothing given'), `${r.notes.join(' ')} | ${two.table.head.join(', ')}`); }
    { const g = at('vasoplegia', 'norepinephrine 0.1'), r = review(g), np = review(at('septicCM', 'dobutamine 5 with nitroprusside 0.5'));
      check('case vasoplegia: the lactate note makes no statement on restoring MAP or cardiac output', g.end === 'solved' && /has not fallen\. Part of the lactate in sepsis is produced aerobically/.test(r.notes.join(' ')) && ![r, np].some((x) => /restoring|does not clear/.test(x.points.join(' '))), r.notes.join(' ')); }
    { const g = at('hemorrhage', 'dobutamine 5, control at 15 min'), a = item(g, /^Dobutamine/), end = status(g).s;
      check('case hemorrhage: dobutamine with hemostasis raises cardiac index through the heart rate, which its review gives with the stroke volume as a percentage', /Cardiac index is higher because the heart rate is \d+\/min against \d+\/min, and with a higher LV Ees the stroke volume is \d% larger/.test(a) && !/ejects a larger stroke volume/.test(a) && !met(g, 'vti'), `${a} (VTI ${end.vti})`); }
    { const r = review(at('cardiogenic', 'esmolol with norepinephrine')), line = r.limits.find((x) => /^Mean LA pressure/.test(x)) || '', ci = r.limits.find((x) => /^Cardiac index/.test(x)) || '';
      check('case cardiogenic: with esmolol and norepinephrine behind one limit, each mechanism names its treatment', (/esmolol/.test(line) ? /With the norepinephrine, MAP is higher because the systemic vascular resistance is higher/.test(line) : /Without the norepinephrine it is \d+ mmHg at that minute\. MAP is higher/.test(line)) && !/esmolol[^.]*\. MAP is higher/.test(line)
        && /Without the esmolol it is [\d.]+ L\/min\/m² at that minute\. With the esmolol, cardiac index is lower because the heart rate is/.test(ci) && /Without the norepinephrine it is [\d.]+ L\/min\/m² at that minute\. With the norepinephrine, an LV with a low Ees ejects a smaller stroke volume/.test(ci), `${line} | ${ci}`); }
    { const g = at('peIschemia', 'epinephrine 0.05'), u = at('peIschemia', 'nothing'), a = item(g, /^Epinephrine/);
      check('case peIschemia: epinephrine ends at a lower lactate than no treatment, and its review gives the part produced through β2 stimulation', g.pt.out.lac < u.pt.out.lac - 1 && g.pt.out.lac > g.s0.lac && /It accounts for 0\.\d mmol\/L of the lactate of [\d.]+ mmol\/L at 60 min/.test(a) && !/Lactate rose/.test(a), `${f2(g.pt.out.lac)} against ${f2(u.pt.out.lac)}; ${a}`); }
    { const short = replay('cardiogenic', [[0, drug('milrinone', 0.375)]], { until: 5 }); stop(short);
      const a = review(short).items[0].lines[0], b = review(at('cardiogenic', 'milrinone 0.375')).items[0].lines[0];
      check('case cardiogenic: the direct actions of milrinone are stated alike at 5 min and at 60 min', a === b && /^By its direct action milrinone raises LV and RV Ees and lowers the systemic vascular resistance and the pulmonary vascular resistance\.$/.test(a), `${a} | ${b}`); }
    { const g = at('hemorrhage', 'fluid removal 1000 mL/h'), r = review(g);
      check('case hemorrhage: a case lost with fluid removal running names the volume removed', g.end === 'lost' && /and a fluid removal of \d+ mL the stressed volume/.test(r.text) && !/fluid removal of/.test(review(at('hemorrhage', 'nothing')).text), r.text); }
  }
  { // the part of the lactate that β2 stimulation makes: the equation is linear in lactate, so the parts add
    const inp = { deficit: 0.06, er: 0.5, co: 3.1, cvp: 15, beta2: 0.4, extra: 2 };
    const whole = lactateStep(3.2, 7, inp), part = lactateStep(0.7, 7, { ...inp, part: 'beta2' }), rest = lactateStep(2.5, 7, { ...inp, beta2: 0 });
    check('lactate: the part from β2 stimulation and the rest add up to the whole over a step', Math.abs(whole - part - rest) < 1e-12 && part > 0.7, `${whole} against ${part} + ${rest}`);
    const pt = createPatient('septicCM'), k0 = Math.LN2 / O2.lacHalf; setDrug(pt, 'epinephrine', 0.05); let L = 0;
    check('lactate: no part from β2 stimulation before epinephrine is given', pt.out.lacB2 === 0 && SHOCK.every((x) => createPatient(x.id).out.lacB2 === 0));
    for (let t = 0; t < 60; t++) {       // each minute is integrated with the cardiac output, CVP and β2 level of the solve before it, as the simulator does
      const k = k0 * Math.min(1.2, Math.sqrt(pt.r.hemo.CO / O2.coRef)) / (1 + Math.max(0, pt.r.hemo.RAP - 12) / 8), ss = k0 * O2.lacRef * 2.5 * pt.m.beta2 / k;
      L = ss + (L - ss) * Math.exp(-k); advance(pt, 1);
    }
    check('lactate: the β2 part after an hour of epinephrine matches an integration made here, and is less than the lactate', Math.abs(pt.out.lacB2 - L) < 1e-9 && L > 0.3 && L < pt.out.lac, `${f2(pt.out.lacB2)} against ${f2(L)} of ${f2(pt.out.lac)}`);
  }

  { const g = start('hemorrhage'); for (let i = 0; i < 6; i++) step(g, 2.5, 2.5);
    check('case hemorrhage: on the 2.5 min clock the wait for hemostasis reads zero at 15 min, when the action is allowed', canAct(g, 'control') && status(g).unlock.wait === 0 && Math.abs(g.pt.t - 15) < 1e-9, `t ${g.pt.t}, wait ${status(g).unlock.wait}`); }

  // ---- numbers quoted on the page, on the 1 min clock ----
  check('case text: SVR 25% lower in the vasoplegia case', Math.abs(start('vasoplegia').pt.base.svr / createPatient('vasoplegia').base.svr - 0.75) < 1e-9);
  { const same = (id) => { const g = start(id), pt = createPatient(id); return JSON.stringify(g.pt.base) === JSON.stringify(pt.base) && JSON.stringify(g.pt.out) === JSON.stringify(pt.out) && JSON.stringify(g.pt.drugs) === JSON.stringify(pt.drugs) && g.pt.pcdRate === pt.pcdRate; };
    check('case text: four of the six case patients differ from the free-practice patient; the embolism and cardiogenic patients are the same', CASES.filter((c) => !same(c.id)).map((c) => c.id).join() === 'vasoplegia,tamponade,hemorrhage,septicCM', CASES.filter((c) => !same(c.id)).map((c) => c.id).join()); }
  { const pt = createPatient('peIschemia'), ref = createPatient('peIschemia'); ref.lac = 1; ref.lacB2 = 0; advance(ref, 30);
    check('case text: the embolism patient is seen 30 minutes after the embolism, with the lactate of 30 minutes in this state', pt.sc.since === 30 && Math.abs(pt.out.lac - ref.out.lac) < 1e-6 && pt.out.lac.toFixed(1) === '7.5', `${f2(pt.out.lac)} against ${f2(ref.out.lac)}`); }
  { const pt = createPatient('vasoplegia'); let run = 0, best = 0;
    for (let t = 0; t < 60; t++) { if (t % 15 === 0) give(pt, 'crystalloid'); advance(pt, 1); run = +pt.out.map.toFixed(0) >= 65 ? run + 1 : 0; best = Math.max(best, run); }
    check('case text: crystalloid alone holds the free-practice vasoplegia patient at a MAP of 65 mmHg', best >= HOLD, `${best} min`); }
  { const g = start('tamponade'), ci0 = g.pt.out.ci; step(g, 30);
    check('case text: the hemopericardium of the tamponade case grows by 0.5 mL/min until drained, and the cardiac index falls with it', EFFUSION_RATE === 0.5 && Math.abs(g.pt.pcdFluid - g.pt0.pcdFluid - 15) < 1e-6 && g.pt.out.ci < ci0 - 0.1 && createPatient('tamponade').pcdRate === 0, `${f2(ci0)} to ${f2(g.pt.out.ci)}`);
    apply(g, act('drain')); const left = g.pt.pcdFluid; step(g, 5);
    check('case text: the hemopericardium stops growing once drained', g.pt.pcdFluid === left && g.pt.pcdRate === 0); }
  { const pt = createPatient('peIschemia'), map0 = pt.out.map; setUF(pt, 1000); let top = map0, isch = 0;
    for (let t = 0; t < 60; t++) { advance(pt, 1); top = Math.max(top, pt.out.map); isch = Math.max(isch, pt.out.ischR); }
    check('fluid removal of up to 1 L does not end the shock of the embolism patient: MAP never rises and the RV stays ischemic', map0 < 65 && top <= map0 + 0.05 && isch < 0.5 && pt.removed > 990 && pt.out.map < map0 - 5, `MAP ${f2(map0)} to ${f2(pt.out.map)}, highest ${f2(top)}, after ${pt.removed.toFixed(0)} mL`); }
  check('case text: the septic case with a depressed LV is taken over on norepinephrine 0.1, and the hemorrhage case 30 min into a bleed of 30 mL/min', start('septicCM').pt.drugs.norepinephrine.rate === 0.1 && start('hemorrhage').pt.bleed === 30 && start('hemorrhage').s0.bled === 900);
  { const pt = createPatient('hemorrhage'); let at0 = null, later = null;
    for (let t = 1; t <= 70 && !later; t++) { advance(pt, 1); if (!at0 && volumeExhausted(pt)) at0 = { t, bled: pt.bled, map: pt.out.map, ci: pt.out.ci }; else if (at0 && t === at0.t + 5) later = { map: pt.out.map, ci: pt.out.ci }; }
    check('case text: stressed volume reaches its floor of 170 mL after about 1.6 L of blood loss at 30 mL/min', VS_MIN === 170 && at0 && pt.bleed === 30 && at0.bled > 1600 && at0.bled <= 1650, at0 ? `${at0.bled.toFixed(0)} mL at ${at0.t} min` : 'floor not reached');
    check('case text: the circulation stops changing beyond the floor', later && Math.abs(later.map - at0.map) < 0.1 && Math.abs(later.ci - at0.ci) < 0.005, later ? `MAP ${f2(at0.map)} then ${f2(later.map)}` : ''); }
  { const g = replay('hemorrhage', []), r = review(g);
    check('case text: the untreated hemorrhage case ends at the floor as failed, after the 1.5 L limit', g.end === 'lost' && !r.good && crossedAt(g, 'loss') !== null && crossedAt(g, 'loss') < elapsed(g) && status(g).s.bled > 1500 && /counts as failed/.test(r.text), `${tell(g)}, loss ${status(g).s.bled} mL`); }
  for (const id of ['vasoplegia', 'septicCM']) { const g = start(id);
    for (const [, ev] of CASE_BY[id].ref.plan) apply(g, ev);
    for (let t = 0; t < 60; t++) advance(g.pt, 1);          // the full hour, past the point at which the case is solved
    const lac = +g.pt.out.lac.toFixed(1);
    check(`case text: lactate has not fallen after an hour on the reference treatment of ${id}`, g.pt.out.map >= 65 && lac >= g.s0.lac, `${g.s0.lac} to ${lac}`); }
  { const g = replay('vasoplegia', [[0, drug('dobutamine', 5)]]), o = g.pt.out, u = replay('vasoplegia', []).pt.out;
    check('case text: dobutamine 5 makes the LV of the low-tone patient ischemic at a diastolic pressure of 37 mmHg and a heart rate of 128/min, with a flow reserve of 5', o.ischL < 0.9 && u.ischL === 1 && Math.round(o.dbp) === 37 && Math.round(o.hr) === 128 && g.pt.q.cfr === 5, `DBP ${f2(o.dbp)}, HR ${f2(o.hr)}, ischemia ${f2(o.ischL)}`);
    // the rule lowers Ees while demand exceeds supply, to no less than 30% of its value without ischemia
    const bal = (q, f, k) => simulate({ ...q, coronary: false, [k]: q[k] * f }).hemo, eq = simulate(g.pt.q).hemo;
    check('case text: at 60 minutes the LV Ees of that patient is 26% below its value at that dose without ischemia, with demand close to supply, and is higher than in the untreated patient', Math.round(100 * (1 - o.ischL)) === 26 && Math.abs(eq.supplyL - 1) < 0.02 && bal(g.pt.q, 1, 'lvEes').supplyL < 0.97 && o.lvEes > 1.05 * u.lvEes, `factor ${f2(o.ischL)}, supply/demand ${f2(eq.supplyL)} there and ${f2(bal(g.pt.q, 1, 'lvEes').supplyL)} at the full Ees, LV Ees ${f2(o.lvEes)} against ${f2(u.lvEes)}`);
    check('case text: a weaker LV has a smaller pressure–volume area and a lower oxygen demand, which falls faster than its coronary supply, and the fall stops before the 30% limit', bal(g.pt.q, 0.75, 'lvEes').demandL < bal(g.pt.q, 1, 'lvEes').demandL && bal(g.pt.q, 0.75, 'lvEes').supplyL > bal(g.pt.q, 1, 'lvEes').supplyL + 0.02, `supply/demand ${f2(bal(g.pt.q, 1, 'lvEes').supplyL)} at the full Ees and ${f2(bal(g.pt.q, 0.75, 'lvEes').supplyL)} at three quarters`);
    const pe = createPatient('peIschemia'), full = bal(pe.q, 1, 'rvEes'), low = bal(pe.q, 0.3, 'rvEes');
    check('case text: the RV Ees of the embolism patient is 70% below its value without ischemia, as a weaker RV lowers aortic pressure and its own coronary supply, and demand still exceeds supply at the limit', Math.abs(pe.out.ischR - 0.3) < 1e-6 && full.supplyR < 1 && low.supplyR < 1 && low.supplyR < full.supplyR - 0.02 && low.supplyR * low.demandR < full.supplyR * full.demandR && low.MAP < full.MAP && low.CO < full.CO, `supply/demand ${f2(full.supplyR)} at the full Ees and ${f2(low.supplyR)} at 30%, MAP ${f2(full.MAP)} and ${f2(low.MAP)}`);
    check('README: supply/demand is 0.73 at the full RV Ees and 0.67 at 30% in the embolism patient, and 0.94 at the full LV Ees and 0.99 at 60 minutes in the low-tone patient on dobutamine 5',
      f2(full.supplyR) === '0.73' && f2(low.supplyR) === '0.67' && f2(bal(g.pt.q, 1, 'lvEes').supplyL) === '0.94' && f2(eq.supplyL) === '0.99', `${f2(full.supplyR)}, ${f2(low.supplyR)}, ${f2(bal(g.pt.q, 1, 'lvEes').supplyL)}, ${f2(eq.supplyL)}`);
    check('README: that LV Ees is 3.16 against 2.97 mmHg/mL in the untreated patient', f2(o.lvEes) === '3.16' && f2(u.lvEes) === '2.97', `${f2(o.lvEes)}, ${f2(u.lvEes)}`);
    // Ees rises again when supply exceeds demand
    const ne = replay('peIschemia', [[0, drug('norepinephrine', 0.1)]]).pt.out;
    check('case text: Ees rises again when supply exceeds demand (norepinephrine 0.1 in the embolism patient)', ne.ischR > 0.97 && pe.out.ischR < 0.31, `RV factor ${f2(pe.out.ischR)} to ${f2(ne.ischR)}`); }
  { const at30 = (fn) => { const pt = createPatient('peIschemia'); fn(pt); for (let t = 0; t < 30; t++) advance(pt, 1); return pt; };
    const no20 = at30((p) => setDrug(p, 'ino', 20)), no40 = at30((p) => setDrug(p, 'ino', 40)), ne04 = at30((p) => setDrug(p, 'norepinephrine', 0.04)), both = at30((p) => { setDrug(p, 'norepinephrine', 0.04); setDrug(p, 'ino', 20); }), ne1 = at30((p) => setDrug(p, 'norepinephrine', 0.1));
    const fall = (pt) => Math.round((1 - pt.q.pvr / pt.base.pvr) * 100);
    check('case text: half of the PVR of the embolism patient is fixed, and inhaled nitric oxide lowers the PVR by 14% at 20 ppm and by 16% at 40 ppm', no20.base.pvrFixed === 0.5 && fall(no20) === 14 && fall(no40) === 16, `${fall(no20)}%, ${fall(no40)}%`);
    check('case text: the RV remains ischemic on inhaled nitric oxide alone at 20 and at 40 ppm', no20.out.ischR < 0.5 && no40.out.ischR < 0.5 && no20.out.map < 65 && no40.out.map < 65, `MAP ${f2(no20.out.map)}, ${f2(no40.out.map)}`);
    check('case text: norepinephrine 0.04 does not reverse the RV ischemia alone and reverses it with inhaled nitric oxide at 20 ppm', ne04.out.ischR < 0.5 && both.out.ischR > 0.99 && both.out.map >= 65 && DRUG.norepinephrine.step === 0.02, `ischemia ${f2(ne04.out.ischR)}, ${f2(both.out.ischR)}`);
    check('case text: with the ischemia reversed by norepinephrine 0.1 the simulated RV generates a mean PA pressure of 52 mmHg', ne1.out.ischR === 1 && Math.round(ne1.out.mpap) === 52, f2(ne1.out.mpap));
    { const dob = at30((p) => { setDrug(p, 'norepinephrine', 0.1); setDrug(p, 'dobutamine', 5); }), x = unischemic(dob.q), y = unischemic(ne1.q), dem = 100 * (x.dR / y.dR - 1), sup = 100 * (x.sR / y.sR - 1);
      check('with the ischemia rule off, dobutamine 5 added to norepinephrine 0.1 raises MAP and the oxygen demand of the RV while its coronary supply changes by under 3%, and demand then exceeds supply', dob.out.ischR < 0.5 && ne1.out.ischR > 0.99 && x.map > y.map + 3 && dem > 20 && dem < 30 && Math.abs(sup) < 3 && x.sR < x.dR && y.sR >= y.dR, `MAP ${f2(x.map)} against ${f2(y.map)}, demand ${f2(dem)}%, supply ${f2(sup)}%`); }
    { const lines = (plan) => review(replay('peIschemia', plan)).items.map((x) => x.lines.join(' ')).join(' ');
      check('review: the fixed-obstruction sentence is for pulmonary vasodilators and is not printed for nitroprusside or milrinone', !/fixed obstruction/.test(lines([[0, drug('nitroprusside', 0.5)]])) && !/fixed obstruction/.test(lines([[0, drug('milrinone', 0.75)]])) && /fixed obstruction/.test(lines([[0, drug('epoprostenol', 8)]])));
      check('review: a liter of crystalloid in the embolism patient is not described as raising venous return and stroke volume', !/Venous return and stroke volume are higher/.test(lines([[0, fluid], [15, fluid]])) && /raises the CVP in a larger proportion than the stroke volume/.test(lines([[0, fluid], [15, fluid]]))); }
    const wu = (pvr) => { const pt = createPatient('peIschemia'); pt.base.pvr = pvr; advance(pt, 0.01); return { wu: pt.r.hemo.PVR_WU, isch: pt.out.ischR }; }, lo = wu(0.65), hi = wu(0.66), own = wu(createPatient('peIschemia').base.pvr);
    check('case text: the RV of the untreated embolism patient is ischemic above a PVR of about 12 WU, and the patient has a PVR of 15 WU', lo.isch > 0.99 && hi.isch < 0.5 && lo.wu > 11.4 && lo.wu < hi.wu && hi.wu < 11.8 && own.wu.toFixed(0) === '15', `${f2(lo.wu)} WU not ischemic, ${f2(hi.wu)} WU ischemic, patient ${f2(own.wu)} WU`);
    const g = replay('peIschemia', [[0, drug('ino', 20)]]);
    check('case text: inhaled nitric oxide alone does not meet the goals of the embolism case on the 1 min clock', g.end === 'time' && status(g).s.map < 65, tell(g)); }
  // crystalloid in the vessels, as the review states it: about a fifth half an hour after a bolus, about a tenth 20 min after one in sepsis
  { const left = (id, wait) => { const pt = createPatient(id), v0 = pt.transient + pt.retained; give(pt, 'crystalloid'); for (let t = 0; t < FLUIDS.crystalloid.over + wait; t++) advance(pt, 1, false); return (pt.transient + pt.retained - v0) / FLUIDS.crystalloid.vol; };
    const plain = left('cardiogenic', 30), septic = left('vasoplegia', 20);
    check('case text: about a fifth of a crystalloid bolus is in the vessels 30 min after the infusion, and about a tenth 20 min after it in sepsis', plain > 0.17 && plain < 0.23 && septic > 0.08 && septic < 0.13, `${f2(plain)}, ${f2(septic)}`); }
}

console.log(failed ? `\n${failed} test(s) failed` : '\nall shock tests passed');
process.exit(failed ? 1 : 0);
