// DOM for the Ward round (diastgame.js). The learner picks a patient, chooses a treatment, predicts where
// it leaves the patient, and reads the model's response. Progress is kept for the page visit only.
import { CASES, MAX_ACTIONS, play, outcome, solved, shown, available, teach } from './diastgame.js';

const $ = (s) => document.querySelector(s);
const PRED = [['goal', 'At the goal'], ['off', 'Not at the goal'], ['limit', 'Past a limit']];
const WORD = { goal: 'at the goal', off: 'not at the goal', limit: 'past a limit' };
const S = { i: 0, ids: {}, preds: {}, pick: null, done: {} };
const LAP_SCALE = 55;   // mmHg, the top of the LA pressure bar; the highest value any sequence reaches is 52
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// A bar with this patient's goal range marked and the value as a tick on it.
function gauge(label, value, text, lo, hi, max) {
  const pc = (v) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  return `<div class="wd-v"><span>${label}</span>
    <div class="wd-bar" role="img" aria-label="${label}: ${text}. Goal range ${lo} to ${hi}."><i class="wd-ok" style="left:${pc(lo)};width:calc(${pc(hi)} - ${pc(lo)})"></i><b class="wd-mark" style="left:${pc(value)}"></b></div>
    <b>${text}</b></div>`;
}
function vitals(c, o, cond) {
  const a = shown(o);
  return `<div class="wd-vitals">
    <div class="wd-v"><span>Blood pressure</span><b>${a.sbp}/${a.dbp} mmHg</b></div>
    <div class="wd-v"><span>Heart rate</span><b>${a.hr}/min, ${cond.rhythm === 'af' ? 'atrial fibrillation' : 'sinus rhythm'}</b></div>
    <div class="wd-v"><span>Stroke volume</span><b>${a.sv} mL</b></div>
    ${gauge('Mean LA pressure', a.lap, `${a.lap} mmHg`, 0, c.lapMax, LAP_SCALE)}
    ${gauge('Cardiac index', a.ci, `${a.ci.toFixed(1)} L/min/m²`, c.ciMin, 4, 4)}
  </div>`;
}

function render() {
  const c = CASES[S.i], ids = S.ids[c.id] ||= [], preds = S.preds[c.id] ||= [];
  const steps = play(c, ids), cur = steps[steps.length - 1], left = MAX_ACTIONS - ids.length;
  const fin = S.done[c.id] || left <= 0;
  const hit = preds.filter((p, k) => p === outcome(steps[k + 1])).length;
  // the first treatment that went past a limit (0 when none did)
  const firstHarm = Math.max(0, steps.findIndex((s, k) => k > 0 && s.harm));
  $('#ward-nav').innerHTML = CASES.map((x, k) =>
    `<button type="button" data-i="${k}" aria-pressed="${k === S.i}" aria-label="Patient ${k + 1}">${k + 1}${S.done[x.id] || (S.ids[x.id] || []).length >= MAX_ACTIONS ? (solved(x, S.ids[x.id]) ? ' ✓' : ' ✗') : ''}</button>`).join('');
  const log = steps.slice(1).map((s, k) => {
    const p = preds[k], d = outcome(s), earlier = firstHarm && firstHarm <= k;
    return `<div class="wd-step"><p class="k">${k + 1}. ${s.label}</p>
      ${p ? `<p class="wd-pred-r"><b>${p === d ? '✓' : '✗'}</b> You predicted ${WORD[p]}. ${p === d ? '' : `The patient is ${WORD[d]}.`}</p>` : ''}
      ${s.signsShown ? `<p class="wd-signs">${s.signsShown}</p>` : ''}
      <p>${s.why}${s.note ? ` ${s.note}` : ''}</p>
      ${s.harm ? `<p class="wd-warn">Past a limit. ${s.crossed.join(' ')}${s.goal ? ' The goal values are met, and the crossed limit takes priority.' : ''}</p>`
    : s.goal ? (earlier ? `<p class="wd-warn">The values are at the goal, after treatment ${firstHarm} went past a limit.</p>` : '<p class="wd-goal">The goal is met.</p>')
      : `<p class="wd-off">Not at the goal. ${s.miss}</p>`}</div>`;
  }).join('');
  const open = new Set(available(c, cur.cond).map((a) => a.id)), pick = c.actions.find((a) => a.id === S.pick);
  const closed = c.actions.filter((a) => !open.has(a.id) && a.off).map((a) => a.off);
  const atGoal = cur.goal && !cur.harm;
  const controls = fin ? '' : `${atGoal && ids.length ? `<div class="wd-stop"><p>${firstHarm ? 'The values are at the goal' : 'The goal is met'}, with ${plural(left, 'treatment')} left.</p><button type="button" class="btn primary" id="wd-finish">Stop treating here</button></div>` : ''}
    <div class="wd-pred"><p class="k">Treatment ${ids.length + 1} of ${MAX_ACTIONS}</p>
    <div class="wd-acts" role="group" aria-label="Treatment">${c.actions.filter((a) => !a.hide || open.has(a.id)).map((a) => `<button type="button" class="give" data-a="${a.id}" aria-pressed="${S.pick === a.id}"${open.has(a.id) ? '' : ' disabled'}>${a.label(cur.cond)}</button>`).join('')}</div>
    ${closed.length ? `<p class="status">${closed.join(' ')}</p>` : ''}
    ${pick ? `<p class="k">${pick.label(cur.cond)}: where will it leave this patient?</p>
      <div class="seg" role="group" aria-label="Prediction">${PRED.map(([k, t]) => `<button type="button" data-p="${k}">${t}</button>`).join('')}</div>
      <p class="status">The treatment is given when a prediction is chosen.</p>` : '<p class="status">Choose a treatment, then predict where it leaves the patient.</p>'}</div>`;
  const ok = solved(c, ids), a0 = shown(steps[0].o), a1 = shown(cur.o);
  const went = (name, x, y, unit) => (x === y ? `${name} stayed at ${y} ${unit}` : `${name} went from ${x} to ${y} ${unit}`);
  const head = ok ? 'Goal reached.' : cur.harm ? 'The patient ends past a limit.'
    : cur.goal ? `The patient ends at the goal, after treatment ${firstHarm} went past a limit.` : 'The patient ends away from the goal.';
  // what decided the ending: the limit crossed, or the goal value not reached
  const decided = cur.harm ? `${cur.crossed.join(' ')} ` : !cur.goal ? `${cur.miss} ` : '';
  const verdict = !fin || !ids.length ? '' : `<div class="interp wd-verdict ${ok ? 'good' : 'bad'}">
    <p><b>${head}</b> ${decided}${firstHarm && !cur.goal && firstHarm < ids.length ? `Treatment ${firstHarm} went past a limit. ` : ''}Over ${plural(ids.length, 'treatment')}, ${went('mean LA pressure', a0.lap, a1.lap, 'mmHg')} and ${went('cardiac index', a0.ci.toFixed(1), a1.ci.toFixed(1), 'L/min/m²')}. ${preds.length ? `${hit} of ${plural(preds.length, 'prediction')} correct.` : ''}</p>
    <p class="k">How this patient responds to each treatment, starting from presentation</p>
    <p>${teach(c)}</p></div>`;
  $('#ward-card').innerHTML = `<p class="k">Patient ${S.i + 1} of ${CASES.length}</p><h3>${c.title}</h3>
    ${ids.length ? '<p class="k">At presentation</p>' : ''}<p>${c.story}</p>
    <p class="k">${ids.length ? `After ${plural(ids.length, 'treatment')}` : 'At presentation'}</p>
    ${vitals(c, cur.o, cur.cond)}
    <p class="wd-goaltext"><b>Goal.</b> ${c.goalText}<br><b>Limits.</b> ${c.limitText}</p>
    ${log}${controls}${verdict}
    <div class="btn-row">${ids.length && !fin && !atGoal ? '<button type="button" class="btn" id="wd-finish">Stop here</button>' : ''}${ids.length ? '<button type="button" class="btn" id="wd-reset">Start this patient again</button>' : ''}${fin && S.i < CASES.length - 1 ? '<button type="button" class="btn primary" id="wd-next">Next patient</button>' : ''}</div>`;
}
export function initWard() {
  if (!$('#ward-card')) return;
  $('#ward-nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-i]'); if (b) { S.i = +b.dataset.i; S.pick = null; render(); } });
  $('#ward-card').addEventListener('click', (e) => {
    const c = CASES[S.i], ids = S.ids[c.id];
    const a = e.target.closest('button[data-a]'); if (a && !a.disabled) { S.pick = a.dataset.a; render(); return; }
    const p = e.target.closest('button[data-p]');
    if (p && S.pick && ids.length < MAX_ACTIONS) { S.preds[c.id].push(p.dataset.p); ids.push(S.pick); S.pick = null; render(); return; }
    if (e.target.closest('#wd-finish')) { S.done[c.id] = true; S.pick = null; render(); return; }
    if (e.target.closest('#wd-reset')) { S.ids[c.id] = []; S.preds[c.id] = []; S.done[c.id] = false; S.pick = null; render(); return; }
    if (e.target.closest('#wd-next')) { S.i = Math.min(CASES.length - 1, S.i + 1); S.pick = null; render(); $('#ward').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  render();
}
