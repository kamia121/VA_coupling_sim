// Shock lab page: accelerated clock, bedside monitor, infusions and fluids, four-interface panel,
// live PV loops, trends, the flow–congestion (Forrester–Kenny) diagram, and the cases (a patient with
// goals, limits and a time budget, judged by shockgame.js).
import { tok } from './theme.js';
import { ecgWave } from './ecgwave.js';
import { simulate, couplingLines } from './engine.js';
import { DRUGS, DRUG, FLUIDS } from './pharm.js';
import { SHOCK, SHOCK_BY, createPatient, advance, setDrug, give, setBleed, setUF, action, interfaces } from './shockcore.js';
import { CASES, CASE_BY, BUDGET, HOLD, start as startCase, step as stepCase, stop as stopCase, apply as applyCase, canAct, status as caseStatus, review as caseReview, minute } from './shockgame.js';
import { drawPlot, niceMax, swatch } from './plot.js';
import { addExport, header, even } from './export.js';
import { floatWindow } from './float.js';

const $ = (s) => document.querySelector(s);
const TICK = 500;                    // ms of real time per tick
const MIN_PER_S = 1;                 // simulated minutes per real second at 1×
const FS = 250;                      // monitor sample rate (Hz); the window (s) is st.win
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const NORM = simulate({});

const st = { id: 'normal', speed: 1, running: false, timer: null, busy: false, pt: null, start: null, beat: null, t0: performance.now(), showPA: false,
  game: null,                               // the case being played, or null in free practice
  sweep: null, scale: { abp: 0, cvp: 0, pa: 0 },
  win: window.innerWidth < 600 ? 3 : 6 };   // a phone shows 3 s so the waves are wide enough to read
const KEYS = ['ecg', 'abp', 'cvp', 'pa'];

// ---------- monitor ----------
function buildBeat() {
  const r = st.pt.r, n = Math.max(2, Math.round(r.T * FS)), m = r.rec.t.length;
  const pick = (a) => Array.from({ length: n }, (_, k) => a[Math.min(m - 1, Math.floor((k / n) * m))]);
  st.beat = { n, T: n / FS, abp: pick(r.rec.Pao), cvp: pick(r.rec.Pra), pa: pick(r.rec.Ppa) };
}
const ecg = (ph, T) => ecgWave(ph, T);

// Sweep buffer, as on a bedside monitor: samples are written once at the moving cursor and never
// redrawn, and each new sample continues the beat phase, so a change of heart rate at a tick changes
// only the beats still to come. The display does not scroll, so there is no aliasing shimmer.
function sweepFill(now) {
  const N = Math.round(st.win * FS), b = st.beat;
  if (!st.sweep) st.sweep = { N, written: null, phase: 0, buf: Object.fromEntries(KEYS.map((k) => [k, new Float32Array(N).fill(NaN)])) };
  const sw = st.sweep, target = Math.floor(((now - st.t0) / 1000) * FS);
  if (sw.written == null || target - sw.written > N) sw.written = target - N;
  for (let s = sw.written + 1; s <= target; s++) {
    sw.phase += 1 / b.n; if (sw.phase >= 1) sw.phase -= Math.floor(sw.phase);
    const k = Math.min(b.n - 1, Math.floor(sw.phase * b.n)), i = ((s % N) + N) % N;
    sw.buf.ecg[i] = ecg(k / FS, b.T); sw.buf.abp[i] = b.abp[k]; sw.buf.cvp[i] = b.cvp[k]; sw.buf.pa[i] = b.pa[k];
  }
  sw.written = target;
  return { buf: sw.buf, N, cursor: ((target % N) + N) % N };
}
// Scrolling window from one fixed beat (slide export, where every frame is rendered from the model).
function scrollFill(tEnd) {
  const N = Math.round(st.win * FS), s0 = Math.round(tEnd * FS) - N, b = st.beat;
  const buf = Object.fromEntries(KEYS.map((k) => [k, new Float32Array(N)]));
  for (let j = 0; j < N; j++) {
    const kk = (((s0 + j) % b.n) + b.n) % b.n;
    buf.ecg[j] = ecg(kk / FS, b.T); buf.abp[j] = b.abp[kk]; buf.cvp[j] = b.cvp[kk]; buf.pa[j] = b.pa[kk];
  }
  return { buf, N, cursor: null };
}
// Display range with hysteresis, so the scale does not jump with small beat-to-beat changes.
function range(k, max, floor, step) {
  const cur = st.scale[k];
  if (!cur || max > cur * 0.92 || max < cur * 0.45) st.scale[k] = Math.max(floor, Math.ceil((max * 1.25) / step) * step);
  return [0, st.scale[k]];
}

// target (export only): { g, w, h }
function drawMonitor(tEnd, target) {
  let g, w, h;
  if (target) ({ g, w, h } = target);
  else {
    const c = $('#mon'), box = c.parentElement, cs = getComputedStyle(box);
    w = Math.floor(box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    h = Math.round(Math.min(w < 560 ? w * 0.95 : w * 0.46, Math.max(300, window.innerHeight * 0.6)));
    const dpr = window.devicePixelRatio || 1;
    // whole-pixel backing store: with a fractional devicePixelRatio (125%, 150%) w·dpr is not an integer,
    // so comparing it with c.width never matched and the canvas was cleared and resized on every frame
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (c.width !== bw || c.height !== bh) { c.width = bw; c.height = bh; c.style.width = w + 'px'; c.style.height = h + 'px'; }
    g = c.getContext('2d'); g.setTransform(bw / w, 0, 0, bh / h, 0, 0);
  }
  const b = st.beat, o = st.pt.out;
  const src = target || reduce ? scrollFill(tEnd) : sweepFill(tEnd);
  g.fillStyle = tok('--mon-bg'); g.fillRect(0, 0, w, h);
  const narrow = w < 560;
  const numW = narrow ? 0 : Math.max(170, w * 0.26);
  const traceH = narrow ? h * 0.58 : h;
  const pw = Math.floor(w - numW - 16), x0 = 8;
  const rows = st.showPA ? ['ecg', 'abp', 'pa', 'cvp'] : ['ecg', 'abp', 'cvp'];
  const rh = (traceH - 10) / rows.length;
  const col = { ecg: tok('--sig-ecg'), abp: tok('--sig-abp'), cvp: tok('--sig-cvp'), pa: tok('--sig-pa') };
  const scale = {
    abp: range('abp', Math.max(...b.abp), 120, 20),
    cvp: range('cvp', Math.max(...b.cvp), 10, 5),
    pa: range('pa', Math.max(...b.pa), 40, 10),
  };
  const per = src.N / pw, gap = Math.round(0.25 * FS);   // erase bar ahead of the cursor, 250 ms
  g.font = '11px system-ui'; g.textBaseline = 'alphabetic';
  rows.forEach((k, i) => {
    const top = 6 + i * rh, bot = top + rh - 6;
    const Y = k === 'ecg' ? (v) => (top + bot) / 2 - v * rh / 40 : (v) => bot - ((v - scale[k][0]) / (scale[k][1] - scale[k][0])) * (bot - top);
    const a = src.buf[k];
    g.strokeStyle = tok('--mon-grid'); g.lineWidth = 1;
    g.beginPath(); g.moveTo(x0, bot); g.lineTo(x0 + pw, bot); g.stroke();
    g.strokeStyle = col[k]; g.lineWidth = k === 'ecg' ? 1.3 : 1.8; g.lineJoin = 'round'; g.beginPath();
    let pen = false;
    for (let j = 0; j < pw; j++) {
      const i0 = Math.floor(j * per), i1 = Math.max(i0 + 1, Math.floor((j + 1) * per));
      if (src.cursor != null) {
        const ahead = (i0 - src.cursor + src.N) % src.N;
        if (ahead > 0 && ahead <= gap) { pen = false; continue; }
      }
      // every sample in this pixel column, so a narrow QRS or c wave is always drawn to its full height
      let lo = Infinity, hi = -Infinity, first = NaN, last = NaN;
      for (let q = i0; q < i1; q++) { const v = a[q]; if (Number.isNaN(v)) continue; if (Number.isNaN(first)) first = v; last = v; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (Number.isNaN(first)) { pen = false; continue; }
      const x = x0 + j + 0.5;
      if (pen) g.lineTo(x, Y(first)); else g.moveTo(x, Y(first));
      if (hi - lo > 0.01) { g.lineTo(x, Y(hi)); g.lineTo(x, Y(lo)); }
      g.lineTo(x, Y(last)); pen = true;
    }
    g.stroke();
    g.fillStyle = col[k]; g.textAlign = 'left';
    g.fillText(k === 'ecg' ? 'II' : k === 'abp' ? `ART 0–${scale.abp[1]}` : k === 'pa' ? `PA 0–${scale.pa[1]}` : `CVP 0–${scale.cvp[1]}`, x0 + 2, top + 11);
  });
  // numerics
  const nums = [
    ['HR', o.hr.toFixed(0), '/min', col.ecg],
    ['ART', `${o.sbp.toFixed(0)}/${o.dbp.toFixed(0)}`, `(${o.map.toFixed(0)})`, col.abp],
    ...(st.showPA ? [['PA', `${o.pasp.toFixed(0)}/${o.padp.toFixed(0)}`, `(${o.mpap.toFixed(0)})`, col.pa]] : []),
    ['CVP', o.cvp.toFixed(0), 'mmHg', col.cvp],
    ['CO', o.co.toFixed(1), `CI ${o.ci.toFixed(1)}`, tok('--mon-text')],
    ['ScvO₂', (o.svo2 * 100).toFixed(0), '%', tok('--mon-snap')],
    ['Lactate', o.lac.toFixed(1), 'mmol/L', tok('--mon-flag')],
    ['CRT', o.crt.toFixed(1), 's', tok('--mon-flag')],
  ];
  if (narrow) {
    const cols = 4, cw = w / cols, top = traceH + 4, ch = (h - top) / Math.ceil(nums.length / cols);
    nums.forEach(([k, v, u, c], i) => {
      const x = (i % cols) * cw + 8, y = top + Math.floor(i / cols) * ch;
      g.fillStyle = c; g.font = '11px system-ui'; g.textAlign = 'left'; g.fillText(k, x, y + 13);
      g.font = `600 ${Math.min(22, cw / 4.6)}px system-ui`; g.fillText(v, x, y + 13 + Math.min(24, ch * 0.45));
      g.font = '10px system-ui'; g.fillStyle = tok('--mon-axis'); g.fillText(u, x, y + 13 + Math.min(38, ch * 0.72));
    });
  } else {
    const x = w - numW, rH = (h - 8) / nums.length;
    nums.forEach(([k, v, u, c], i) => {
      const y = 4 + i * rH;
      g.fillStyle = c; g.font = '12px system-ui'; g.textAlign = 'left'; g.fillText(k, x, y + 14);
      g.font = `600 ${Math.min(26, rH * 0.62)}px system-ui`; g.textAlign = 'right'; g.fillText(v, w - 10, y + rH * 0.72);
      g.font = '10px system-ui'; g.fillStyle = tok('--mon-axis'); g.fillText(u, w - 10, y + rH * 0.98);
    });
  }
  g.textAlign = 'left';
}

function frame(now) {
  if (st.beat) { drawMonitor(now); drawMiniMonitor(now); }
  if (!reduce) requestAnimationFrame(frame);
}

// ---------- floating mini monitor and the values that stay at the top ----------
let fw = null;
function drawMiniMonitor(now) {
  if (!fw || !fw.visible || !st.beat) return;
  let c = fw.body.querySelector('canvas');
  if (!c) { fw.body.innerHTML = '<canvas role="img" aria-label="Bedside monitor, floating copy"></canvas>'; c = fw.body.querySelector('canvas'); }
  const w = 324, h = 230, dpr = window.devicePixelRatio || 1, bw = Math.round(w * dpr), bh = Math.round(h * dpr);
  if (c.width !== bw) { c.width = bw; c.height = bh; c.style.width = w + 'px'; c.style.height = h + 'px'; }
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawMonitor(reduce ? 0 : (now - st.t0) / 1000, { g, w, h });
}

const SHOCK_TILES = [
  ['MAP', (o) => `${o.map.toFixed(0)}`, (o) => `${o.sbp.toFixed(0)}/${o.dbp.toFixed(0)}`, (o) => o.map < 65],
  ['HR', (o) => o.hr.toFixed(0), () => '/min', (o) => o.hr > 100 || o.hr < 50],
  ['CI', (o) => o.ci.toFixed(1), (o) => `CO ${o.co.toFixed(1)}`, (o) => o.ci < 2.2],
  ['CVP', (o) => o.cvp.toFixed(0), () => 'mmHg', (o) => o.cvp > 12],
  ['LAP', (o) => o.lap.toFixed(0), () => 'mmHg', (o) => o.lap > 18],
  ['ScvO₂', (o) => (o.svo2 * 100).toFixed(0), () => '%', (o) => o.svo2 < 0.7],
  ['Lactate', (o) => o.lac.toFixed(1), () => 'mmol/L', (o) => o.lac > 2],
  ['LV Ea/Ees', (o) => o.lvEaEes.toFixed(2), () => '', (o) => o.lvEaEes > 1.36],
  ['RV Ees/Ea', (o) => o.rvEesEa.toFixed(2), () => '', (o) => o.rvEesEa < 0.805],
];
function shockBar(o) {
  $('#shock-tiles').innerHTML = SHOCK_TILES.map(([k, v, sub, bad]) =>
    `<div class="tile${bad(o) ? ' off' : ''}"><div class="tile-v">${v(o)}</div><div class="tile-k">${k} <span>${sub(o)}</span></div></div>`).join('');
  $('#clock2').textContent = hm(st.pt.t);
  const on = DRUGS.filter((d) => st.pt.drugs[d.id].rate > 0).map((d) => `${d.name} ${st.pt.drugs[d.id].rate}`);
  $('#shock-note').textContent = `${st.game ? st.game.c.title : st.pt.sc.label}${on.length ? ' · ' + on.join(', ') : ''}${st.pt.bleed ? ` · bleeding ${st.pt.bleed} mL/min` : ''}`;
}

// ---------- clock ----------
function hm(t) { const m = Math.round(t); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; }

function tick() {
  if (st.busy) return;
  st.busy = true;
  pass((TICK / 1000) * MIN_PER_S * st.speed, true);
  st.busy = false;
}
// Let dt simulated minutes pass. A case judges its goals and limits on the way and can end.
function pass(dt, oneStep) {
  if (st.game) {
    if (st.game.over) return;
    // the clock stops at the minute a bedside action becomes possible, so that it is not run past
    const u = st.game.c.unlock, before = st.game.pt.t, opens = u && before < u.at - 1e-9 && before + dt >= u.at - 1e-9;
    stepCase(st.game, opens ? u.at - before : dt, oneStep ? dt : 1);
    if (opens && !st.game.over && st.running) setRunning(false);
  } else advance(st.pt, dt);
  refresh();
  if (st.game && st.game.over) endCase();
}
// Every treatment goes through here, so that a case records it and applies its own rules.
function treat(ev) {
  if (st.game) { if (!applyCase(st.game, ev)) return false; }
  else if (ev.k === 'drug') setDrug(st.pt, ev.id, ev.rate);
  else if (ev.k === 'give') give(st.pt, ev.kind);
  else if (ev.k === 'uf') setUF(st.pt, ev.v);
  else if (ev.k === 'act') { action(st.pt, ev.id); advance(st.pt, 0.01); }
  else if (ev.k === 'bleed') setBleed(st.pt, ev.v);
  return true;
}
function setRunning(on) {
  st.running = on;
  clearInterval(st.timer);
  if (on) st.timer = setInterval(tick, TICK);
  for (const b of [$('#play'), $('#play2')]) { b.textContent = on ? '❚❚ Pause' : '▶ Run'; b.setAttribute('aria-pressed', String(on)); }
}

// Put a patient on the page: a free-practice patient, or the patient of a case at takeover.
function show(pt, game) {
  st.pt = pt; st.game = game;
  st.scale = { abp: 0, cvp: 0, pa: 0 };
  st.start = st.pt.r;
  $('#scn').value = st.id;
  $('#scn-text').innerHTML = `<p>${st.pt.sc.text}</p>`;
  $('#scn-text').hidden = !!game;
  const acts = st.pt.sc.actions || [];
  $('#acts').innerHTML = acts.map(([a, t]) => `<button type="button" class="give" data-act="${a}">${t}<small hidden></small></button>`).join('');
  $('#acts').hidden = !acts.length;
  $('#bleed').value = st.pt.bleed; $('#uf').value = 0;
  $('#bleed').disabled = !!game;            // the bleeding rate belongs to the case
  lock(false);
  syncDrugInputs();
  history.replaceState(null, '', game ? `#case=${st.id}` : `#scenario=${st.id}`);
  caseStrip(); caseCard();
  refresh();
}
function load(id) {
  st.id = SHOCK_BY[id] ? id : 'normal';
  show(createPatient(st.id), null);
}
function loadCase(id) {
  if (!CASE_BY[id]) return load(id);
  setRunning(false);
  st.id = id;
  const g = startCase(id);
  show(g.pt, g);
}

// ---------- cases ----------
// Best result of each case: { caseId: minutes } when the goals were held with no limit crossed, and
// { caseId: { held: minutes } } when they were held after a limit had been crossed.
const STORE = 'vac-shock-cases';
function solvedTimes() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } }
function saveSolved(id, minutes, clean) {
  try {
    const p = solvedTimes(), was = p[id];
    if (clean ? !(typeof was === 'number' && was <= minutes) : was === undefined || (typeof was === 'object' && minutes < was.held)) {
      p[id] = clean ? minutes : { held: minutes };
      localStorage.setItem(STORE, JSON.stringify(p));
    }
  } catch (e) { /* storage is not available */ }
}
// While a finished case is on the page, the clock and the treatments are closed.
function lock(on) {
  for (const sel of ['#play', '#play2', '#step']) $(sel).disabled = on;
  const side = $('.shock-side'); if (side) side.inert = on;
  side?.classList.toggle('sc-locked', on);
}
function caseStrip() {
  const done = solvedTimes(), cur = st.game ? st.game.c.id : null;
  $('#sc-strip').innerHTML = CASES.map((c, i) => `<button type="button" class="give" data-case="${c.id}" aria-pressed="${c.id === cur}"><span class="sc-n">Case ${i + 1}</span>${c.title}<small${typeof done[c.id] === 'number' ? ' class="sc-done"' : ''}>${typeof done[c.id] === 'number' ? `✓ Solved in ${done[c.id]} min` : done[c.id] ? 'Goals held after a limit was crossed' : 'Not solved yet'}</small></button>`).join('');
}
// The fixed part of the case card: the story and the frame for goals, limits and the clock.
function caseCard() {
  const box = $('#sc-card'), g = st.game;
  box.hidden = !g;
  $('#sc-chips').hidden = !g;
  if (!g) { box.innerHTML = ''; return; }
  const n = CASES.indexOf(g.c) + 1;
  box.innerHTML = `<h3 id="sc-title" tabindex="-1">Case ${n} of ${CASES.length}. ${g.c.title}</h3>
    <p class="sc-story">${g.c.story(g.s0)}</p>
    <div class="sc-cols">
      <div><p class="k">Goals, each held for ${HOLD} minutes</p><ul class="sc-list" id="sc-goals"></ul></div>
      ${g.c.limits.length ? '<div><p class="k">Limits</p><ul class="sc-list" id="sc-limits"></ul></div>' : ''}
    </div>
    <p class="sc-clock" id="sc-clock" aria-live="off"></p>
    <div class="sc-btns" id="sc-live-btns"><button type="button" class="btn" data-sc="stop">Stop and review</button><button type="button" class="btn" data-sc="free">Leave the case</button></div>
    <div class="sc-review" id="sc-review" aria-live="polite" hidden></div>`;
  caseLive();
}
// The part of the case that changes with the clock: goals, limits, time left and the bedside action.
function caseLive() {
  const g = st.game; if (!g) return;
  const s = caseStatus(g), left = Math.max(0, Math.ceil(s.left - 1e-6));
  const mark = (x) => `<span class="sc-mark" aria-hidden="true">${x}</span>`;
  $('#sc-goals').innerHTML = s.goals.map((x) => `<li class="${x.met ? 'met' : ''}">${mark(x.met ? '✓' : '○')}<span>${x.label}<span class="sr"> ${x.met ? '(met)' : '(not met)'}</span></span><span class="sc-now">now ${x.now}</span></li>`).join('');
  const lim = $('#sc-limits');
  if (lim) lim.innerHTML = s.limits.map((x) => `<li class="${x.at !== null ? 'crossed' : ''}">${mark(x.at !== null ? '✕' : '·')}<span>${x.label}</span><span class="sc-now">${x.at !== null ? `crossed at ${minute(x.at)} min` : `now ${x.now}`}</span></li>`).join('');
  const held = Math.min(HOLD, Math.floor(s.held + 1e-6)), u = s.unlock;
  const waitText = u && !u.done && u.wait > 0 ? `${u.text.wait} ${Math.ceil(u.wait - 1e-6)} min.` : u && !u.done ? u.text.ready : '';
  if (!g.over) {
    $('#sc-clock').innerHTML = `<span><b>${left} min</b> left of ${BUDGET}</span><span class="sc-hold" role="img" aria-label="Goals held for ${held} of ${HOLD} minutes"><span style="width:${(100 * Math.min(1, s.held / HOLD)).toFixed(0)}%"></span></span><span>${s.atGoal ? `Every goal met, held ${held} of ${HOLD} min` : 'Not every goal is met'}</span>${waitText ? `<span class="sc-wait">${waitText}</span>` : ''}`;
  }
  $('#sc-chips').innerHTML = `<span class="sc-chip">${g.over ? 'Case ended' : `${left} min left`}</span>${
    s.goals.map((x) => `<span class="sc-chip ${x.met ? 'met' : ''}">${x.met ? '✓' : '○'} ${x.short}</span>`).join('')}${
    s.limits.filter((x) => x.at !== null).map((x) => `<span class="sc-chip crossed">✕ ${x.short}</span>`).join('')}${
    !g.over && s.atGoal ? `<span class="sc-chip met">held ${held}/${HOLD} min</span>` : ''}${!g.over && waitText ? `<span class="sc-chip">${waitText}</span>` : ''}`;
  if (u) {
    const b = $(`#acts button[data-act="${u.act}"]`);
    if (b) {
      const closed = g.over || u.done || !canAct(g, u.act), sm = b.querySelector('small');
      b.disabled = closed;
      sm.hidden = !(u.done || u.wait > 0);
      sm.textContent = u.done ? 'done' : u.wait > 0 ? `possible in ${Math.ceil(u.wait - 1e-6)} min` : '';
    }
  }
}
function endCase() {
  const g = st.game; if (!g || !g.over) return;
  setRunning(false); lock(true);
  if (g.end === 'solved' || g.end === 'recovered') { saveSolved(g.c.id, minute(g.pt.t), g.end === 'solved'); caseStrip(); }
  const r = caseReview(g), next = CASES[(CASES.indexOf(g.c) + 1) % CASES.length];
  $('#sc-live-btns').hidden = true; $('#sc-clock').hidden = true;
  const box = $('#sc-review');
  box.hidden = false;
  box.innerHTML = `<div class="interp wd-verdict ${r.good ? 'good' : 'bad'}"><p><b>${r.head}.</b> ${r.text}</p></div>
    <p class="sc-cap" id="sc-cap">${r.table.caption}</p>
    <div class="table-wrap"><table class="data metrics sc-table" aria-labelledby="sc-cap">
      <thead><tr><th scope="col"></th>${r.table.head.map((h) => `<th scope="col" class="num">${h}</th>`).join('')}</tr></thead>
      <tbody>${r.table.rows.map(([k, ...v]) => `<tr><th scope="row">${k}</th>${v.map((x, i) => `<td class="num${i === 1 ? ' cur' : ''}">${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${r.limits.length ? `<p class="k">${r.limits.length > 1 ? 'Limits crossed' : 'Limit crossed'}</p>${r.limits.map((t) => `<p class="sc-para">${t}</p>`).join('')}` : ''}
    ${r.items.length ? `<p class="k">What each treatment did</p>${r.items.map((x) => `<p class="sc-item">${x.label}</p><p class="sc-para">${x.lines.join(' ')}</p>`).join('')}` : ''}
    ${r.notes.length ? `<p class="k">The course</p>${r.notes.map((t) => `<p class="sc-para">${t}</p>`).join('')}` : ''}
    <p class="k">One path to the goal</p>
    <p class="sc-path">${r.path}</p>
    <div class="sc-btns"><button type="button" class="btn primary" data-sc="again">Play this case again</button><button type="button" class="btn" data-sc="next" data-id="${next.id}">Next case</button><button type="button" class="btn" data-sc="free">Continue without the rules</button></div>`;
  caseLive();
  const title = $('#sc-title');
  title.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  title.focus({ preventScroll: true });
}
// Leave the case and keep the patient as it is now, with the clock and the treatments open again.
function freeFromCase() {
  if (!st.game) return;
  st.game = null;
  $('#bleed').disabled = false; lock(false);
  for (const b of document.querySelectorAll('#acts button')) { b.disabled = false; b.querySelector('small').hidden = true; }
  $('#scn-text').hidden = false;
  history.replaceState(null, '', `#scenario=${st.id}`);
  caseStrip(); caseCard(); refresh();
}

// ---------- panels ----------
function drugPanel() {
  const groups = [...new Set(DRUGS.map((d) => d.group))];
  $('#drugs').innerHTML = groups.map((gname) => `<fieldset class="drug-grp"><legend>${gname}</legend>${
    DRUGS.filter((d) => d.group === gname).map((d) => `<div class="drug" data-id="${d.id}">
      <label for="d-${d.id}">${d.name}</label>
      <span class="drug-in"><input type="number" id="d-${d.id}" min="0" max="${d.max}" step="${d.step}" value="0" inputmode="decimal"><span class="unit">${d.unit}</span></span>
      <span class="drug-btns"><button type="button" class="pb-btn" data-typ="${d.id}" title="Start at ${d.typical} ${d.unit}">${d.typical}</button><button type="button" class="pb-btn" data-stop="${d.id}">Stop</button></span>
      <span class="lvl" aria-hidden="true"><span></span></span>
    </div>`).join('')}</fieldset>`).join('');
  $('#drugs').addEventListener('change', (e) => {
    const inp = e.target.closest('input'); if (!inp) return;
    treat({ k: 'drug', id: inp.id.slice(2), rate: +inp.value || 0 }); syncDrugInputs(); logPanel(); drugLevels();
  });
  $('#drugs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.typ) treat({ k: 'drug', id: b.dataset.typ, rate: DRUG[b.dataset.typ].typical });
    if (b.dataset.stop) treat({ k: 'drug', id: b.dataset.stop, rate: 0 });
    syncDrugInputs(); logPanel(); drugLevels();
  });
}
function syncDrugInputs() {
  for (const d of DRUGS) { const i = document.getElementById('d-' + d.id); if (i && document.activeElement !== i) i.value = st.pt.drugs[d.id].rate; }
}
function drugLevels() {
  for (const d of DRUGS) {
    const s = st.pt.drugs[d.id], row = document.querySelector(`.drug[data-id="${d.id}"]`);
    if (!row) continue;
    const frac = Math.min(1, s.ce / d.max);
    row.querySelector('.lvl span').style.width = `${(frac * 100).toFixed(1)}%`;
    row.classList.toggle('on', s.rate > 0 || s.ce > d.max * 0.005);
    row.title = s.rate > 0 || s.ce > 0.001 ? `Effect-site level ${s.ce.toPrecision(2)} ${d.unit} (${s.rate > 0 ? Math.round(100 * s.ce / s.rate) + '% of the running rate' : 'wearing off'})` : '';
  }
}

function interfacePanel(o) {
  $('#ifaces').innerHTML = interfaces(o).map((x) => `<div class="iface ${x.ok ? 'ok' : 'bad'}">
    <h3><span class="iface-n">${x.id}</span>${x.name}<span class="iface-s">${x.ok ? 'coupled' : 'uncoupled'}</span></h3>
    <table class="data metrics"><tbody>${x.checks.map(([k, v, ok]) => `<tr class="${ok === false ? 'flag' : ''}"><td>${k}</td><td class="num cur">${v}${ok === false ? ' *' : ''}</td></tr>`).join('')}</tbody></table>
  </div>`).join('');
}

function numbers(o) {
  const f0 = (v) => v.toFixed(0), f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2);
  const rows = [
    ['O₂ delivery (DO₂)', `${f0(o.do2)} mL/min`, `${f1(o.do2kg)} mL/min/kg`],
    ['O₂ consumption (VO₂)', `${f0(o.vo2)} mL/min`, `extraction ${f2(o.er)}`],
    ['Hemoglobin', `${f1(o.hb)} g/dL`, ''],
    ['PCO₂ gap', `${f1(o.gap)} mmHg`, ''],
    ['Pmsf', `${f1(o.pmsf)} mmHg`, `Pmsf − CVP ${f1(o.vrGrad)}`],
    ['Resistance to venous return', `${(o.rvr * 1000).toFixed(0)}`, 'mmHg·s/L'],
    ['Critical closing pressure', `${f0(o.pcc)} mmHg`, 'illustrative'],
    ['Tissue perfusion pressure', `${f0(o.tpp)} mmHg`, 'MAP − Pcc'],
    ['LA pressure', `${f0(o.lap)} mmHg`, ''],
    ['LVOT peak gradient', `${f0(o.grad)} mmHg`, ''],
    ['Net intravascular volume', `${o.balance >= 0 ? '+' : ''}${f0(o.balance)} mL`, `given ${f0(o.given)}, bled ${f0(o.bled)}`],
  ];
  $('#nums').innerHTML = `<table class="data metrics"><tbody>${rows.map(([k, v, n]) => `<tr><td>${k}</td><td class="num cur">${v}</td><td class="status">${n}</td></tr>`).join('')}</tbody></table>`;
}

function loopPts(r, side) {
  const V = side === 'lv' ? r.rec.Vlv : r.rec.Vrv, Pr = side === 'lv' ? r.rec.Plv : r.rec.Prv, out = [];
  for (let i = 0; i < V.length; i += 4) out.push([V[i], Pr[i]]);
  out.push(out[0]);
  return out;
}
function drawLoops() {
  const r = st.pt.r;
  for (const side of ['lv', 'rv']) {
    const svg = document.getElementById('pv-' + side);
    const W = Math.max(300, Math.min(520, svg.parentElement.clientWidth || 420)), H = Math.round(W * 0.72);
    const Pk = side === 'lv' ? 'Plv' : 'Prv', m = r[side];
    const xmax = niceMax(Math.max(m.EDV, NORM[side].EDV, st.start[side].EDV) * 1.12);
    const ymax = niceMax(Math.max(...r.rec[Pk], ...NORM.rec[Pk], ...st.start.rec[Pk]) * 1.1);
    const cl = couplingLines(r, side);
    drawPlot(svg, {
      width: W, height: H, xTicks: 5, yTicks: 5, title: `${side.toUpperCase()} pressure–volume loop`,
      x: { min: 0, max: xmax, label: `${side.toUpperCase()} volume (mL)` }, y: { min: 0, max: ymax, label: `${side.toUpperCase()} pressure (mmHg)` },
      series: [
        { points: loopPts(NORM, side), color: 'var(--series-ref)', width: 1.4 },
        { points: loopPts(st.start, side), color: 'var(--series-snap)', width: 1.4, dash: '5 4' },
        { points: cl.espvr, color: 'var(--series-current)', width: 1, opacity: 0.6 },
        { points: cl.ea, color: 'var(--series-current)', width: 1, dash: '4 3', opacity: 0.6 },
        { points: loopPts(r, side), color: 'var(--series-current)', width: 2.4 },
      ],
      annotations: [{ x: xmax * 0.97, y: ymax * 0.92, anchor: 'end', color: 'var(--text)',
        text: side === 'lv' ? `Ea/Ees ${m.EaEes.toFixed(2)}` : `Ees/Ea ${m.EesEa.toFixed(2)}` }],
    });
  }
}

const TRENDS = [
  ['map', 'MAP (mmHg)', 65], ['hr', 'Heart rate (/min)', null], ['co', 'Cardiac output (L/min)', null],
  ['cvp', 'CVP (mmHg)', 12], ['svo2', 'ScvO₂ (%)', 70], ['lac', 'Lactate (mmol/L)', 2],
];
function drawTrends() {
  const h = st.pt.hist, tmax = Math.max(30, Math.ceil(h[h.length - 1].t / 30) * 30);
  const tmin = Math.min(0, Math.floor(h[0].t / 10) * 10);     // a case keeps the minutes before takeover as negative time
  for (const [k, label, line] of TRENDS) {
    const svg = document.getElementById('tr-' + k);
    const vals = h.map((p) => p[k]);
    const lo = Math.min(...vals, line ?? Infinity), hi = Math.max(...vals, line ?? -Infinity);
    const pad = Math.max(1, (hi - lo) * 0.2);
    const ymin = Math.max(0, Math.floor((lo - pad) / 5) * 5), ymax = Math.ceil((hi + pad) / 5) * 5;
    drawPlot(svg, {
      width: 320, height: 170, xTicks: 4, yTicks: 4, title: label,
      x: { min: tmin, max: tmax, label: tmin < 0 ? 'Minutes from takeover' : 'Minutes' }, y: { min: ymin, max: ymax === ymin ? ymin + 5 : ymax, label },
      series: [
        ...(line != null ? [{ points: [[tmin, line], [tmax, line]], color: 'var(--flag)', width: 1, dash: '3 3' }] : []),
        { points: h.map((p) => [p.t, p[k]]), color: 'var(--series-current)', width: 2 },
      ],
    });
  }
}

// Flow against congestion: LVOT VTI (forward flow) and CVP (venous congestion), with the thresholds
// VTI 18 cm and CVP 12 mmHg dividing warm from cold and dry from wet.
function drawFK() {
  const svg = $('#fk'), h = st.pt.hist;
  const W = Math.max(300, Math.min(560, svg.parentElement.clientWidth || 480)), H = Math.round(W * 0.72);
  const xmax = Math.max(24, niceMax(Math.max(...h.map((p) => p.cvp)) * 1.15)), ymax = Math.max(35, niceMax(Math.max(...h.map((p) => p.vti)) * 1.15));
  const last = h[h.length - 1];
  drawPlot(svg, {
    width: W, height: H, xTicks: 5, yTicks: 5, title: 'Flow against congestion',
    x: { min: 0, max: xmax, label: 'CVP (mmHg)' }, y: { min: 0, max: ymax, label: 'LVOT VTI (cm)' },
    series: [
      { points: [[12, 0], [12, ymax]], color: 'var(--flag)', width: 1, dash: '3 3' },
      { points: [[0, 18], [xmax, 18]], color: 'var(--flag)', width: 1, dash: '3 3' },
      { points: h.map((p) => [p.cvp, p.vti]), color: 'var(--series-current)', width: 1.6 },
      { points: [[h[0].cvp, h[0].vti]], color: 'var(--series-snap)', marker: 5 },
      { points: [[last.cvp, last.vti]], color: 'var(--series-current)', marker: 7 },
    ],
    annotations: [
      { x: 1, y: ymax * 0.94, text: 'Warm, dry' }, { x: xmax - 1, y: ymax * 0.94, text: 'Warm, wet', anchor: 'end' },
      { x: 1, y: 2, text: 'Cold, dry' }, { x: xmax - 1, y: 2, text: 'Cold, wet', anchor: 'end' },
    ],
  });
}

function logPanel() {
  const L = st.pt.log, box = $('#log'), added = L.length > (box.dataset.n | 0);
  box.innerHTML = L.length ? L.slice().reverse().map((e, i) => `<li${added && i === 0 ? ' class="log-new"' : ''}><span class="log-t">${hm(e.t)}</span>${e.text}</li>`).join('') : '<li class="status">No treatment given yet.</li>';
  box.dataset.n = L.length;
  if (added) box.scrollTop = 0;       // newest entry is at the top; bring it into view
}

function refresh() {
  const o = st.pt.out;
  buildBeat();
  $('#clock').textContent = hm(st.pt.t);
  shockBar(o); interfacePanel(o); numbers(o); drugLevels(); drawLoops(); drawTrends(); drawFK(); logPanel(); caseLive();
  if (reduce) { drawMonitor(0); drawMiniMonitor(0); }
}

// ---------- export ----------
function monitorSpec() {
  const sc = st.pt.sc;
  return {
    file: `va-coupling-shock-${st.id}-${Math.round(st.pt.t)}min`,
    title: `Shock lab · ${sc.label} · ${hm(st.pt.t)}`,
    caption: `Bedside monitor at ${hm(st.pt.t)} (h:min) of simulated time, generated from the model beat. Treatments given: ${st.pt.log.map((e) => `${hm(e.t)} ${e.text}`).join('; ') || 'none'}.`,
    notes: '',
    async prepare() {
      const W = 1100, h = Math.round(W * 0.46), top = 56, H = even(top + h + 12);
      const c = document.createElement('canvas'); c.width = W; c.height = h;
      const cg = c.getContext('2d'), duration = Math.ceil(3 / st.beat.T) * st.beat.T, t0 = 100 * st.beat.T;
      return {
        W, H, duration,
        async frame(g, t) {
          drawMonitor(t0 + t, { g: cg, w: W, h });
          g.fillStyle = tok('--mon-bg'); g.fillRect(0, 0, W, H);
          header(g, W, `${sc.label}`, `t = ${hm(st.pt.t)}`);
          g.drawImage(c, 0, top);
        },
      };
    },
  };
}

export function initShock() {
  $('#scn').innerHTML = SHOCK.map((s) => `<option value="${s.id}">${s.label}</option>`).join('');
  $('#scn').addEventListener('change', () => { setRunning(false); load($('#scn').value); });
  $('#sc-strip').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-case]'); if (!b) return;
    loadCase(b.dataset.case);
    const title = $('#sc-title'), box = title.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight * 0.6) title.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  });
  $('#sc-card').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sc]'); if (!b || !st.game) return;
    if (b.dataset.sc === 'stop') { stopCase(st.game); endCase(); }
    else if (b.dataset.sc === 'again') loadCase(st.game.c.id);
    else if (b.dataset.sc === 'next') { loadCase(b.dataset.id); $('#sc-title').scrollIntoView({ block: 'start' }); }
    else if (b.dataset.sc === 'free') freeFromCase();
  });
  $('#play').addEventListener('click', () => setRunning(!st.running));
  $('#play2').addEventListener('click', () => setRunning(!st.running));
  fw = floatWindow({ anchor: $('.mon-bed'), title: 'Bedside monitor', key: 'shock' });
  fw.onShow(() => drawMiniMonitor(performance.now()));
  $('#step').addEventListener('click', () => pass(5));
  $('#reset').addEventListener('click', () => { setRunning(false); if (st.game) loadCase(st.game.c.id); else load(st.id); });
  $('#speed').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    st.speed = +b.dataset.v;
    $('#speed').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  const win = $('#mon-win');
  const syncWin = () => win.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(+x.dataset.v === st.win)));
  win.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    st.win = +b.dataset.v; st.sweep = null; syncWin(); if (reduce) drawMonitor(0);
  });
  syncWin();
  $('#pa-toggle').addEventListener('change', (e) => { st.showPA = e.target.checked; if (reduce) drawMonitor(0); });
  drugPanel();
  $('#fluids').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-fluid]'); if (!b) return;
    treat({ k: 'give', kind: b.dataset.fluid }); refresh();
  });
  $('#acts').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    if (treat({ k: 'act', id: b.dataset.act })) { $('#bleed').value = st.pt.bleed; refresh(); if (st.game && st.game.over) endCase(); }
  });
  $('#bleed').addEventListener('change', () => { treat({ k: 'bleed', v: +$('#bleed').value || 0 }); refresh(); });
  $('#uf').addEventListener('change', () => { treat({ k: 'uf', v: +$('#uf').value || 0 }); refresh(); });
  $('#fluids').insertAdjacentHTML('afterbegin', Object.entries(FLUIDS).map(([k, f]) => `<button type="button" class="give" data-fluid="${k}">${f.name}<small>over ${f.over} min</small></button>`).join(''));
  addExport($('#mon').parentElement, monitorSpec);
  const m = /scenario=([\w]+)/.exec(location.hash), mc = /case=([\w]+)/.exec(location.hash);
  if (mc && CASE_BY[mc[1]]) loadCase(mc[1]); else load(m ? m[1] : 'normal');
  if (!reduce) requestAnimationFrame(frame); else drawMonitor(0);
  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => refresh(), 200); });
  document.addEventListener('themechange', () => refresh());
}

export const _shock = { st, tick, load, loadCase, pass, treat };
