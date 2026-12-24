// DOM for the Ward round (diastgame.js). The learner picks a patient, predicts what a treatment does to
// mean LA pressure, gives it, and reads the model's response. Progress is kept for the page visit only.
import { CASES, MAX_ACTIONS, SAME_BAND, play, direction, solved, ci } from './diastgame.js';
import { CONSEQ } from './diastcore.js';

const $ = (s) => document.querySelector(s);
const PRED = [['rise', 'Rise'], ['same', `Change by less than ${SAME_BAND} mmHg`], ['fall', 'Fall']];
const WORD = { rise: 'a rise', same: 'little change', fall: 'a fall' };
const S = { i: 0, ids: {}, preds: {}, pred: null, done: {} };

// A bar with the acceptable range marked and the value as a tick on it.
function gauge(label, value, text, lo, hi, max) {
  const pc = (v) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  return `<div class="wd-v"><span>${label}</span>
    <div class="wd-bar" role="img" aria-label="${label}: ${text}"><i class="wd-ok" style="left:${pc(lo)};width:calc(${pc(hi)} - ${pc(lo)})"></i><b class="wd-mark" style="left:${pc(value)}"></b></div>
    <b>${text}</b></div>`;
}
function vitals(o, cond) {
  return `<div class="wd-vitals">
    <div class="wd-v"><span>Blood pressure</span><b>${o.SBP.toFixed(0)}/${o.DBP.toFixed(0)} mmHg</b></div>
    <div class="wd-v"><span>Heart rate</span><b>${o.HR.toFixed(0)}/min${cond.rhythm === 'af' ? ', irregular' : ''}</b></div>
    ${gauge('Lung pressure (mean LA)', o.LAP, `${o.LAP.toFixed(0)} mmHg`, 0, CONSEQ.wet, 40)}
    ${gauge('Blood flow (cardiac index)', ci(o), `${ci(o).toFixed(1)} L/min/m²`, CONSEQ.ci, 4, 4)}
  </div>`;
}
function render() {
  const c = CASES[S.i], ids = S.ids[c.id] ||= [], preds = S.preds[c.id] ||= [];
  const steps = play(c, ids), cur = steps[steps.length - 1];
  const fin = S.done[c.id] || ids.length >= MAX_ACTIONS;
  const hit = preds.filter((p, k) => p === direction(steps[k + 1].dLAP)).length;
  $('#ward-nav').innerHTML = CASES.map((x, k) =>
    `<button type="button" data-i="${k}" aria-pressed="${k === S.i}">${k + 1}${S.done[x.id] || (S.ids[x.id] || []).length >= MAX_ACTIONS ? (solved(x, S.ids[x.id]) ? ' ✓' : ' ✗') : ''}</button>`).join('');
  const log = steps.slice(1).map((s, k) => {
    const a = c.actions.find((x) => x.id === s.id), p = preds[k], d = direction(s.dLAP);
    return `<div class="wd-step"><p class="k">${k + 1}. ${a.label}</p>
      ${p ? `<p class="wd-pred-r"><b>${p === d ? '✓' : '✗'}</b> You predicted ${WORD[p]} in lung pressure. The model gives ${WORD[d]}, ${s.dLAP > 0 ? '+' : ''}${s.dLAP.toFixed(1)} mmHg.</p>` : ''}
      <p>${s.why}</p>
      ${s.harm ? `<p class="wd-warn">Past the limit: ${c.harmText.toLowerCase()}</p>` : s.goal ? '<p class="wd-goal">The goal is met.</p>' : ''}</div>`;
  }).join('');
  const controls = fin ? '' : `<div class="wd-pred"><p class="k">Before you treat: lung pressure will</p>
      <div class="seg" role="group" aria-label="Prediction">${PRED.map(([k, t]) => `<button type="button" data-p="${k}" aria-pressed="${S.pred === k}">${t}</button>`).join('')}</div>
      <p class="status">${S.pred ? `Action ${ids.length + 1} of ${MAX_ACTIONS}.` : 'Choose one to unlock the treatments.'}</p></div>
    <div class="wd-acts" role="group" aria-label="Treatment">${c.actions.map((a) => `<button type="button" class="give" data-a="${a.id}"${S.pred ? '' : ' disabled'}>${a.label}</button>`).join('')}</div>`;
  const ok = solved(c, ids), crossed = steps.findIndex((s, k) => k > 0 && s.harm);
  const verdict = !fin || !ids.length ? '' : `<div class="interp wd-verdict ${ok ? 'good' : 'bad'}">
    <p><b>${ok ? 'Goal reached.' : 'Goal not reached.'}</b> ${crossed > 0 ? `Action ${crossed} went past the limit. ` : ''}${!ok && crossed < 0 ? `The goal is ${c.goalText.charAt(0).toLowerCase()}${c.goalText.slice(1)} ` : ''}${preds.length ? `${hit} of ${preds.length} prediction${preds.length > 1 ? 's' : ''} correct.` : ''}</p>
    <p>${c.teach}</p></div>`;
  $('#ward-card').innerHTML = `<p class="k">${c.level}</p><h3>${c.title}</h3><p>${c.story}</p>
    ${vitals(cur.o, cur.cond)}
    <p class="wd-goaltext"><b>Goal:</b> ${c.goalText} <b>Limit:</b> ${c.harmText}</p>
    ${log}${controls}${verdict}
    <div class="btn-row">${ids.length && !fin ? '<button type="button" class="btn" id="wd-finish">Stop here</button>' : ''}${ids.length ? '<button type="button" class="btn" id="wd-reset">Start this patient again</button>' : ''}${fin && S.i < CASES.length - 1 ? '<button type="button" class="btn primary" id="wd-next">Next patient</button>' : ''}</div>`;
}
export function initWard() {
  if (!$('#ward-card')) return;
  $('#ward-nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-i]'); if (b) { S.i = +b.dataset.i; S.pred = null; render(); } });
  $('#ward-card').addEventListener('click', (e) => {
    const c = CASES[S.i], ids = S.ids[c.id];
    const p = e.target.closest('button[data-p]'); if (p) { S.pred = p.dataset.p; render(); return; }
    const a = e.target.closest('button[data-a]');
    if (a && S.pred && ids.length < MAX_ACTIONS) { S.preds[c.id].push(S.pred); ids.push(a.dataset.a); S.pred = null; render(); return; }
    if (e.target.closest('#wd-finish')) { S.done[c.id] = true; render(); return; }
    if (e.target.closest('#wd-reset')) { S.ids[c.id] = []; S.preds[c.id] = []; S.done[c.id] = false; S.pred = null; render(); return; }
    if (e.target.closest('#wd-next')) { S.i = Math.min(CASES.length - 1, S.i + 1); S.pred = null; render(); $('#ward').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  render();
}
