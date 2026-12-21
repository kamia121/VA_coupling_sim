// Pressure lab: reference level and zero, PEEP, and the dynamic response of a fluid-filled catheter.
import { simulate } from './engine.js';
import { PRESETS, presetById } from './presets.js';
import { drawPlot } from './plot.js';
import { drawPatient } from './patientfig.js';
import {
  MMHG_CM, POSTURES, SITES, siteHeight, transducerHeight, arterialAt, venousAt, capillaryP, reading,
  pleuralFromPeep, secondOrder, flushTest, respond, beatStats,
} from './pressurecore.js';

const $ = (s) => document.querySelector(s);
const f = (x, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '–');
const PATIENTS = ['normal', 'vasoplegia', 'hfref', 'septicCM'];
const MOUNTS = [
  ['axis', 'Leveled to the heart'],
  ['bed', 'Left where the heart was when supine'],
  ['site', 'At the vessel'],
  ['custom', 'At the height set below'],
];
const EXAMPLES = [
  {
    id: 'hob-forgot',
    label: 'HOB raised 30°, forgot to re-level',
    state: { patient: 'vasoplegia', posture: 'hob30', site: 'radial', mount: 'bed', h: -20, zero: 0 },
    note: 'The head of the bed rises to 30° while the transducer stays at supine bed height (20 cm below the heart). The monitor adds about 15 mmHg of saline column, making true hypotension look reassuring.',
  },
  {
    id: 'dropped',
    label: 'Transducer slipped 15 cm low',
    state: { patient: 'septicCM', posture: 'supine', site: 'radial', mount: 'custom', h: -15, zero: 0 },
    note: 'The patient stays supine, but the transducer drops 15 cm below the phlebostatic axis. The extra saline column adds 11 mmHg to the monitor reading and can hide a low MAP.',
  },
  {
    id: 'too-high',
    label: 'Transducer hung 15 cm high',
    state: { patient: 'normal', posture: 'supine', site: 'radial', mount: 'custom', h: 15, zero: 0 },
    note: 'With the transducer 15 cm above the heart, the monitor subtracts 11 mmHg. True aortic pressure is normal, yet the display suggests hypotension.',
  },
  {
    id: 'sitting-leveled',
    label: 'Sitting up, leveled to heart',
    state: { patient: 'normal', posture: 'sitting', site: 'radial', mount: 'axis', h: 0, zero: 0 },
    note: 'The radial artery sits 40 cm below the heart, so local pressure inside the wrist artery rises by about 31 mmHg from the blood column. Because the transducer is leveled to the heart, the saline column cancels almost all of that hydrostatic gain and the monitor still reports heart-level MAP.',
  },
  {
    id: 'zero-drift',
    label: 'Mis-zeroed CVP (+6 mmHg)',
    state: { patient: 'hfref', posture: 'supine', site: 'ra', mount: 'axis', h: 0, zero: 6 },
    note: 'The transducer height matches the heart, but a +6 mmHg zero offset shifts the reported right atrial pressure upward by 6 mmHg without any real change in filling pressure.',
  },
];
const SYSTEMS = [
  ['good', 'Well tuned', 17.9, 0.65],
  ['bubble', 'Air bubble', 7.35, 0.36],
  ['over', 'Overdamped (clot, kink)', 17.9, 1.6],
  ['long', 'Long compliant tubing', 9, 0.4],
];
const TRANSMIT = [['0.24', 'Stiff lungs, 24%'], ['0.34', 'Injured lungs, 34%'], ['0.62', 'Normal lungs, 62%']];

function seg(host, items, current, onPick) {
  host.innerHTML = items.map(([id, label]) => `<button type="button" data-id="${id}" aria-pressed="${id === current}">${label}</button>`).join('');
  host.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    host.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    onPick(b.dataset.id);
  };
}
const pressed = (host) => host.querySelector('[aria-pressed="true"]').dataset.id;

export function initPressure() {
  const S = { patient: 'normal', posture: 'supine', site: 'radial', mount: 'axis', h: 0, zero: 0, peep: 10, frac: '0.34', sys: 'bubble', fn: 7.35, z: 0.36, hr: 80 };
  const cache = {};
  const run = (id, extra = {}) => {
    const k = id + JSON.stringify(extra);
    return cache[k] ??= simulate({ ...presetById(id).params, ...extra });
  };
  const heartOf = (id) => { const h = run(id).hemo; return { sbp: h.SBP, dbp: h.DBP, map: h.MAP, rap: h.RAP }; };

  // ---------- panel 1: reference level and zero ----------
  const patSel = $('#pl-patient'), siteSel = $('#pl-site');
  const postHost = $('#pl-posture'), mountHost = $('#pl-mount'), exHost = $('#pl-examples'), exNote = $('#pl-example-note');
  patSel.innerHTML = PATIENTS.map((id) => `<option value="${id}">${presetById(id).label}</option>`).join('');
  siteSel.innerHTML = SITES.map((s) => `<option value="${s.id}"${s.id === S.site ? ' selected' : ''}>${s.label}</option>`).join('');
  const clearExample = () => {
    if (exHost) exHost.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    if (exNote) exNote.textContent = 'Pick a bedside scenario above, or adjust any control below to compare heart-level truth, local vessel pressure, and the monitor reading.';
  };
  seg(postHost, POSTURES.map((p) => [p.id, p.label]), S.posture, (v) => { S.posture = v; clearExample(); level(); });
  seg(mountHost, MOUNTS, S.mount, (v) => { S.mount = v; clearExample(); level(); });
  patSel.onchange = () => { S.patient = patSel.value; clearExample(); level(); peepPanel(); };
  siteSel.onchange = () => { S.site = siteSel.value; clearExample(); level(); };
  $('#pl-height').oninput = (e) => { S.h = +e.target.value; S.mount = 'custom'; syncMount(); clearExample(); level(); };
  $('#pl-zero').oninput = (e) => { S.zero = +e.target.value; clearExample(); level(); };
  const syncMount = () => mountHost.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === S.mount)));
  const syncPosture = () => postHost.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === S.posture)));
  if (exHost) {
    seg(exHost, EXAMPLES.map((x) => [x.id, x.label]), '', (id) => {
      const ex = EXAMPLES.find((x) => x.id === id); if (!ex) return;
      Object.assign(S, ex.state);
      patSel.value = S.patient;
      siteSel.value = S.site;
      $('#pl-zero').value = S.zero;
      syncPosture();
      syncMount();
      if (exNote) exNote.textContent = ex.note;
      level();
      peepPanel();
    });
    clearExample();
  }

  const body = (post, hSite, hTrans, siteLabel) => drawPatient($('#pl-body'), { post, siteId: S.site, hSite, hTrans, label: siteLabel });

  function level() {
    const post = POSTURES.find((p) => p.id === S.posture), heart = heartOf(S.patient);
    const hT = S.mount === 'custom' ? S.h : transducerHeight(S.mount, post, S.site, S.h);
    $('#pl-height').value = Math.round(hT);
    $('#pl-height-v').textContent = `${f(hT)} cm`;
    $('#pl-zero-v').textContent = `${S.zero > 0 ? '+' : ''}${S.zero} mmHg`;
    const hS = siteHeight(S.site, post), site = SITES.find((s) => s.id === S.site);
    const pHeart = site.kind === 'arterial' ? heart.map : heart.rap;
    const pIn = site.kind === 'arterial' ? arterialAt(heart, hS).map : venousAt(heart, hS);
    const rd = reading(pIn, hS, hT, S.zero);
    const errHeart = rd - pHeart;
    const errVessel = rd - pIn;
    const heightErr = -MMHG_CM.saline * hT;
    body(post, hS, hT, site.label);
    $('#pl-tiles').innerHTML = [
      ['Heart-level truth', `${f(pHeart)} mmHg`, site.kind === 'arterial' ? 'phlebostatic MAP target' : 'phlebostatic RAP target', false],
      ['Monitor reading', `${f(rd)} mmHg`, `${errHeart >= 0 ? '+' : ''}${f(errHeart, 1)} vs heart-level truth`, Math.abs(errHeart) >= 3],
      ['Local vessel pressure', `${f(pIn)} mmHg`, `inside ${site.label.toLowerCase()} (${errVessel >= 0 ? '+' : ''}${f(errVessel, 1)} to reading)`, false],
      ['Transducer vs heart', `${hT > 0 ? '+' : ''}${f(hT)} cm`, `${heightErr >= 0 ? '+' : ''}${f(heightErr, 1)} mmHg from height; ${S.zero >= 0 ? '+' : ''}${S.zero} from zero`, Math.abs(hT) >= 4 || Math.abs(S.zero) >= 3],
    ].map(([k, v, sub, bad]) => `<div class="tile${bad ? ' off' : ''}"><div class="tile-v">${v}</div><div class="tile-k">${k} <span>${sub}</span></div></div>`).join('');
    const sumEl = $('#pl-summary');
    if (sumEl) {
      const verdict = Math.abs(errHeart) < 2
        ? `The monitor (${f(rd, 1)} mmHg) matches true heart-level pressure (${f(pHeart, 1)} mmHg) closely.`
        : `The monitor (${f(rd, 1)} mmHg) is ${errHeart > 0 ? 'falsely high' : 'falsely low'} by ${f(Math.abs(errHeart), 1)} mmHg relative to true heart-level pressure (${f(pHeart, 1)} mmHg).`;
      sumEl.textContent = `${verdict} Local pressure inside the ${site.label.toLowerCase()} is ${f(pIn, 1)} mmHg at ${f(hS)} cm relative to the heart.`;
    }
    const rows = [['aorta', 'Aortic root (mean)'], ['brain', 'Circle of Willis (mean)'], ['radial', 'Radial artery (mean)'], ['foot', 'Dorsalis pedis (mean)'], ['ra', 'Right atrium'], ['footvein', 'Foot vein']].map(([id, label]) => {
      const h = siteHeight(id, post), k = SITES.find((s) => s.id === id).kind;
      const p = k === 'arterial' ? arterialAt(heart, h).map : venousAt(heart, h);
      return `<tr><td>${label}</td><td class="num">${f(h)}</td><td class="num">${f(p, 1)}</td><td class="num">${f(reading(p, h, hT, S.zero), 1)}</td></tr>`;
    });
    const hf = siteHeight('foot', post), pa = arterialAt(heart, hf).map, pv = venousAt(heart, hf);
    rows.push(`<tr><td>Capillary, foot</td><td class="num">${f(hf)}</td><td class="num">${f(capillaryP(pa, pv), 1)}</td><td class="num">${f(reading(capillaryP(pa, pv), hf, hT, S.zero), 1)}</td></tr>`);
    $('#pl-table tbody').innerHTML = rows.join('');
  }

  // ---------- panel 2: PEEP ----------
  seg($('#pl-frac'), TRANSMIT, S.frac, (v) => { S.frac = v; peepPanel(); });
  $('#pl-peep').oninput = (e) => { S.peep = +e.target.value; peepPanel(); };
  function peepPanel() {
    $('#pl-peep-v').textContent = `${S.peep} cmH₂O`;
    const ppl = pleuralFromPeep(S.peep, +S.frac), a = run(S.patient).hemo, b = run(S.patient, { ppl }).hemo;
    const row = (k, x, y, d = 1) => `<tr><td>${k}</td><td class="num">${f(x, d)}</td><td class="num">${f(y, d)}</td></tr>`;
    $('#pl-peep-table tbody').innerHTML = [
      row('Pleural pressure, mmHg', 0, ppl),
      row('Right atrial pressure as measured, mmHg', a.RAP, b.RAP),
      row('Right atrial transmural pressure, mmHg', a.RAP, b.RAP - ppl),
      row('Wedge (left atrial) pressure as measured, mmHg', a.LAP, b.LAP),
      row('Wedge transmural pressure, mmHg', a.LAP, b.LAP - ppl),
      row('Cardiac output, L/min', a.CO, b.CO, 2),
      row('Mean arterial pressure, mmHg', a.MAP, b.MAP),
    ].join('');
  }

  // ---------- panel 3: dynamic response ----------
  const sysHost = $('#pl-sys');
  seg(sysHost, SYSTEMS.map(([id, l]) => [id, l]), S.sys, (v) => { S.sys = v; const s = SYSTEMS.find((x) => x[0] === v); S.fn = s[2]; S.z = s[3]; syncSliders(); dyn(); });
  const syncSliders = () => { $('#pl-fn').value = S.fn; $('#pl-z').value = S.z; };
  syncSliders();
  $('#pl-fn').oninput = (e) => { S.fn = +e.target.value; dyn(); };
  $('#pl-z').oninput = (e) => { S.z = +e.target.value; dyn(); };
  $('#pl-hr').oninput = (e) => { S.hr = +e.target.value; dyn(); };
  function dyn() {
    $('#pl-fn-v').textContent = `${f(S.fn, 1)} Hz`; $('#pl-z-v').textContent = f(S.z, 2); $('#pl-hr-v').textContent = `${S.hr} per minute`;
    const q = simulate({ hr: S.hr, baro: 0 }), beat = q.rec.Pao, dt = q.dt;
    const rep = respond(beat, dt, S.fn, S.z), t0 = beatStats(beat), t1 = beatStats(rep);
    const T = beat.length * dt, pts = (w, k) => w.map((v, i) => [(i * dt) * (k ?? 1), v]);
    const wave = pts(beat).concat(pts(beat).map(([x, y]) => [x + T, y])), repw = pts(rep).concat(pts(rep).map(([x, y]) => [x + T, y]));
    drawPlot($('#pl-wave'), { width: 560, height: 260, x: { min: 0, max: 2 * T, label: 'Time, s' }, y: { min: 40, max: Math.ceil((Math.max(t0.sbp, t1.sbp) + 10) / 20) * 20, label: 'mmHg' },
      series: [{ points: wave, color: 'var(--mon-axis)', width: 1.6 }, { points: repw, color: 'var(--mon-art, #6FB59E)', width: 2 }], title: 'Arterial pressure at the tip and as reported' });
    const ft = flushTest(S.fn, S.z), cut = Math.min(ft.t.length, Math.round(0.4 / (ft.t[1])));
    drawPlot($('#pl-flush'), { width: 560, height: 260, x: { min: 0, max: 0.4, label: 'Time after the flush, s' }, y: { min: 0, max: 320, label: 'mmHg' },
      series: [{ points: [[0, 90], [0.4, 90]], color: 'var(--mon-axis)', dash: '4 3', width: 1.2 }, { points: ft.t.slice(0, cut).map((t, i) => [t, ft.y[i]]), color: 'var(--mon-art, #6FB59E)', width: 2 }], title: 'Fast-flush test' });
    const d = (a, b) => `${b - a >= 0 ? '+' : ''}${f(b - a, 1)}`;
    $('#pl-dyn-table tbody').innerHTML = [['Systolic, mmHg', t0.sbp, t1.sbp], ['Diastolic, mmHg', t0.dbp, t1.dbp], ['Mean, mmHg', t0.map, t1.map]]
      .map(([k, a, b]) => `<tr><td>${k}</td><td class="num">${f(a, 1)}</td><td class="num">${f(b, 1)}</td><td class="num">${d(a, b)}</td></tr>`).join('') +
      (ft.oscillates ? `<tr><td>Fast-flush: fn (Hz); damping</td><td class="num">${f(S.fn, 1)}; ${f(S.z, 2)}</td><td class="num">${f(ft.fn, 1)}; ${f(ft.zeta, 2)}</td><td class="num">read from the trace</td></tr>`
        : `<tr><td>Fast-flush</td><td class="num" colspan="3">The trace does not ring, so the system is overdamped (damping coefficient above 1).</td></tr>`);
  }

  level(); peepPanel(); dyn();
}
