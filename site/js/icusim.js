// ICU diastology lab: patient and intervention controls, Doppler tiles, color M-mode with a Nyquist control and
// a slope measured by dragging, estimated against model LA pressure, and the volume steps of each patient.
// Lateral e′ is scaled from τ and EF unless a manual value is set; a manual value holds across patients,
// volume steps, the inotrope and the rhythm, and only the e′ reading and E/e′ follow it.
// Where E and A form one wave (the readout's `merged` flag) there is no early peak to measure, so E and both
// estimates are withheld in the tiles, the table and the chart.
import { drawPlot, svgPoint, svgEl, swatch } from './plot.js';
import { PATIENTS, VOLS, icuState, withEp, mmodeField, contour, fitSlope, MM } from './vpcore.js';
import { mmodeLayout, sampleMmode, renderMmode, mmodeFrame, nyquistLabels, nyquistScale, wavesFused } from './colormmode.js';

const $ = (s) => document.querySelector(s);
const f = (x, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '–');
const C_VP = '#3987e5', C_EEP = '#d95926';    // E/Vp and E/e′ estimates on the monitor surface (validated pair)

function seg(host, items, current, onPick) {
  host.innerHTML = items.map(([id, label]) => `<button type="button" data-id="${id}" aria-pressed="${String(id) === String(current)}">${label}</button>`).join('');
  host.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    host.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    onPick(b.dataset.id);
  };
}

export function initIcu() {
  // ep: manual lateral e′ in cm/s, or null for e′ scaled from τ and EF
  const S = { pt: 'hfref', vol: 0, ino: false, af: false, annulus: true, ep: null, nyqShare: MM.nyqShare, show: true };
  const cache = new Map();
  const state = (vol) => {
    const k = `${S.pt}|${vol}|${S.ino}|${S.af}`;
    if (!cache.has(k)) cache.set(k, icuState(S.pt, { vol, ino: S.ino, af: S.af }));
    return withEp(cache.get(k), S.ep);
  };

  $('#icu-patient').innerHTML = PATIENTS.map((p) => `<option value="${p.id}"${p.id === S.pt ? ' selected' : ''}>${p.label}</option>`).join('');
  $('#icu-patient').onchange = (e) => { S.pt = e.target.value; render(); };
  seg($('#icu-vol'), VOLS.map((v) => [v, v === 0 ? 'None' : `${v > 0 ? '+' : '−'}${Math.abs(v) / 1000} L`]), S.vol, (v) => { S.vol = +v; render(); });
  seg($('#icu-ino'), [['0', 'Off'], ['1', 'On']], '0', (v) => { S.ino = v === '1'; render(); });
  seg($('#icu-rhythm'), [['sinus', 'Sinus'], ['af', 'AF at 110/min']], 'sinus', (v) => { S.af = v === 'af'; render(); });
  seg($('#icu-annulus'), [['1', 'Recordable'], ['0', 'Not recordable']], '1', (v) => { S.annulus = v === '1'; epControls(); render(); });
  const epIn = $('#icu-ep'), epMin = +epIn.min, epMax = +epIn.max;
  seg($('#icu-ep-mode'), [['auto', 'Scaled from τ and EF'], ['manual', 'Manual']], 'auto', (v) => {
    // a manual value starts from the e′ on display
    S.ep = v === 'manual' ? Math.min(epMax, Math.max(epMin, Math.round((cur ? cur.epAuto : 8) * 10) / 10)) : null;
    if (S.ep !== null) epIn.value = S.ep;
    epControls(); readouts();
  });
  epIn.oninput = () => { S.ep = +epIn.value; epControls(); readouts(); };
  function epControls() {
    $('#icu-ep-wrap').hidden = !S.annulus;
    $('#icu-ep-manual').hidden = S.ep === null;
    if (S.ep !== null) $('#icu-ep-v').textContent = `${S.ep.toFixed(1)} cm/s`;
  }

  let cur = null, field = null, drag = null;
  // e′ changes the readouts only, so the solved state and the M-mode are kept
  function readouts() { if (!cur) return; cur = state(S.vol); tiles(); sweep(); }

  function render() {
    $('#icu-status').textContent = 'Solving…';
    // let the status paint before the solver runs
    setTimeout(() => {
      cur = state(S.vol);
      field = mmodeField(cur.sol.r, cur.Vp);
      drag = null;
      $('#mm-fused').textContent = !S.af && wavesFused(field) ? `At a heart rate of ${f(60 / field.T)}/min, atrial contraction begins before E has decelerated, and the E and A waves are fused. Fusion at faster heart rates leaves no separate early wave, which limits the measurement of E and of E/Vp.` : '';
      tiles(); drawMmode(); sweep();
      $('#icu-status').textContent = '';
    }, 10);
  }

  function tiles() {
    const s = cur, one = !!s.e.merged;
    const t = (k, v, sub, off = false) => `<div class="tile${off ? ' off' : ''}"><div class="tile-v">${v}</div><div class="tile-k">${k} <span>${sub}</span></div></div>`;
    // The simulated pressure and its two estimates lead, as values, so the comparison shows on a narrow screen,
    // where the tile captions are hidden.
    $('#icu-tiles').innerHTML = [
      t('Mean LA pressure', `${f(s.LAP, 1)} mmHg`, 'model value'),
      one ? t('Estimate from E/Vp', 'not calculated', 'E and A form one wave', true)
        : t('Estimate from E/Vp', `${f(s.pcwpVp, 1)} mmHg`, `E/Vp ${f(s.EVp, 2)}`),
      !S.annulus ? t('Estimate from lateral E/e′', 'not recordable', 'annular velocities unavailable', true)
        : one ? t('Estimate from lateral E/e′', 'not calculated', `E and A form one wave, e′ ${f(s.ep, 1)} cm/s`, true)
          : t('Estimate from lateral E/e′', `${f(s.pcwpEep, 1)} mmHg`, `E/e′ ${f(s.Eep, 1)}, e′ ${f(s.ep, 1)} cm/s ${s.epManual ? 'set by hand' : 'scaled from τ and EF'}`),
      one ? t('Mitral E', 'merged with A', `one wave with a peak of ${f(s.e.A)} cm/s`, true)
        : t('Mitral E', `${f(s.E)} cm/s`, S.af ? 'mean of irregular beats' : 'peak early velocity'),
      t('Vp', `${f(s.Vp)} cm/s`, 'scaled from τ and EF'),
      t('Ejection fraction', `${f(s.EF * 100)}%`, `τ ${f(s.e.tauMs)} ms`),
      t('Mean arterial pressure', `${f(s.o.MAP)} mmHg`, `${f(s.o.SBP)}/${f(s.o.DBP)} mmHg`),
      t('Heart rate', `${f(s.o.HR)}/min`, S.af ? 'mean of irregular beats' : 'sinus rhythm'),
    ].join('');
    const pt = PATIENTS.find((p) => p.id === S.pt);
    $('#icu-pt-note').textContent = pt.ne ? `Norepinephrine is fixed at ${pt.ne} µg/kg/min and is not titrated as volume, the inotrope or the rhythm changes.` : '';
  }

  // ---------- color M-mode ----------
  const cv = $('#mm-canvas'), g = cv.getContext('2d'), svg = $('#mm-overlay');
  const plane = svgEl('line', { stroke: '#A4ABA1', 'stroke-dasharray': '3 3', opacity: 0.72 }, svg);
  const fit = svgEl('g', { 'stroke-dasharray': '6 4' }, svg);
  const caliper = svgEl('g', { 'stroke-linecap': 'round' }, svg);
  for (const group of [fit, caliper]) {
    svgEl('line', { stroke: '#080A09', 'stroke-width': 4.5, opacity: 0.85 }, group);
    svgEl('line', { stroke: group === fit ? '#FFFFFF' : '#FFE08A', 'stroke-width': group === fit ? 2 : 2.5 }, group);
  }
  let plot, scan, image, reading, slope;
  function showFit() { fit.style.display = S.show && Number.isFinite(slope) ? '' : 'none'; }
  $('#mm-nyq').oninput = (e) => { S.nyqShare = +e.target.value / 100; recolor(); };
  $('#mm-show').onchange = (e) => { S.show = e.target.checked; showFit(); };

  function line(el, x1, y1, x2, y2) {
    el.setAttribute('x1', x1); el.setAttribute('y1', y1);
    el.setAttribute('x2', x2); el.setAttribute('y2', y2);
  }
  function drawMmode() {
    if (!field) return;
    const w = Math.round(cv.getBoundingClientRect().width), dpr = window.devicePixelRatio || 1;
    if (w < 80) { scan = plot = null; return; }
    plot = mmodeLayout(field, w, dpr);
    const { h, x0, pw, py, width, height } = plot;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    line(plane, x0, py(0), x0 + pw, py(0));
    scan = sampleMmode(field, cur.sol.r, plot);
    image = g.createImageData(width, height);
    mmodeFrame(g, plot, field, S.af);
    recolor();
  }
  function recolor() {
    if (!scan) return;
    const single = cur.e.merged, N = S.nyqShare * nyquistScale(field, single), { x0, top, dpr, px, py } = plot;
    renderMmode(scan, N, image.data);
    g.putImageData(image, Math.round(x0 * dpr), Math.round(top * dpr));
    nyquistLabels(g, plot, N);
    const pts = contour(field, N);
    slope = single ? NaN : fitSlope(pts); showFit();   // one wave has no E to set the standard limit
    if (Number.isFinite(slope)) {
      const mt = pts.reduce((a, p) => a + p[0], 0) / pts.length, mx = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      const tA = mt - mx / slope, tB = mt + (MM.span - mx) / slope;
      for (const el of fit.children) line(el, px(tA), py(0), px(tB), py(MM.span));
    }
    $('#mm-nyq-v').textContent = `${f(N)} cm/s (${f(S.nyqShare * 100)}% of ${single ? 'the peak of the single wave' : 'E'})`;
    $('#mm-show').disabled = single;
    $('#mm-nyq').setAttribute('aria-label', `Nyquist limit as a percentage of ${single ? 'the peak of the single wave' : 'E'}`);
    reading = single ? `E and A form one wave, so the Nyquist limit is set from the peak of that wave and no slope is fitted. Vp of the model: <b>${f(cur.Vp)} cm/s</b>.` : `Slope of the first aliasing contour over the first ${MM.span} cm at this Nyquist limit: <b>${Number.isFinite(slope) ? `${f(slope)} cm/s` : 'the contour does not reach far enough'}</b>. ` +
      `Vp of the model (Nyquist limit at half of E): <b>${f(cur.Vp)} cm/s</b>.`;
    overlay();
  }

  // Keep the endpoints in seconds and cm across changes of sweep speed.
  function overlay() {
    caliper.style.display = drag ? '' : 'none';
    let user = NaN;
    if (drag) {
      const { a, b } = drag, { px, py } = plot;
      for (const el of caliper.children) line(el, px(a.t), py(a.x), px(b.t), py(b.x));
      if (Math.abs(b.t - a.t) > 0.005) user = (b.x - a.x) / (b.t - a.t);
    }
    $('#mm-out').innerHTML = reading + (Number.isFinite(user) ? ` Your line: <b>${f(user)} cm/s</b>.` : '');
  }
  svg.onpointerdown = (e) => {
    if (!plot) return;
    const p = svgPoint(svg, e), { x0, top, pw, ph } = plot;
    if (p.x < x0 || p.x > x0 + pw || p.y < top || p.y > top + ph) return;
    svg.setPointerCapture(e.pointerId);
    const d = plot.toData(p);
    drag = { a: d, b: d }; overlay();
  };
  svg.onpointermove = (e) => {
    if (!drag || !svg.hasPointerCapture(e.pointerId)) return;
    drag.b = plot.toData(svgPoint(svg, e)); overlay();
  };
  svg.onpointerup = (e) => { if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId); };

  let timer;
  function resize() {
    if (!field || (plot && Math.round(cv.getBoundingClientRect().width) === plot.w && (window.devicePixelRatio || 1) === plot.dpr)) return;
    clearTimeout(timer); timer = setTimeout(drawMmode, 80);
  }
  window.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(cv.parentElement);

  // ---------- volume steps ----------
  function sweep() {
    const rows = VOLS.map((v) => ({ v, s: state(v) }));
    const eepShown = S.annulus;
    // a volume step at which E and A form one wave has no E, no ratio and no estimate
    const one = (s) => !!s.e.merged, measured = rows.filter((r) => !one(r.s));
    $('#icu-sweep tbody').innerHTML = rows.map(({ v, s }) => `<tr${v === S.vol ? ' class="cur-row"' : ''}><td>${v === 0 ? 'As found' : `${v > 0 ? '+' : '−'}${Math.abs(v) / 1000} L`}</td>` +
      `<td class="num">${f(s.LAP, 1)}</td><td class="num">${one(s) ? 'merged' : f(s.E)}</td><td class="num">${f(s.Vp)}</td><td class="num">${one(s) ? '–' : f(s.EVp, 2)}</td><td class="num">${one(s) ? '–' : f(s.pcwpVp, 1)}</td>` +
      `<td class="num">${S.annulus && !one(s) ? f(s.Eep, 1) : '–'}</td><td class="num">${eepShown && !one(s) ? f(s.pcwpEep, 1) : '–'}</td></tr>`).join('');
    $('#icu-sweep-note').textContent = [
      measured.length < rows.length ? 'In rows marked merged, E and A form one wave, so no separate E can be identified and neither estimate is calculated.' : '',
      !S.annulus ? 'Annular velocities are not recordable, so E/e′ is not reported.'
        : S.ep !== null ? `Lateral e′ is held at the manual value of ${S.ep.toFixed(1)} cm/s at every volume step.` : '',
    ].filter(Boolean).join(' ');
    // estimate against model LA pressure
    const lo = 0, hi = Math.max(30, Math.ceil(Math.max(...rows.map((r) => (one(r.s) ? r.s.LAP : Math.max(r.s.LAP, r.s.pcwpVp, r.s.pcwpEep)))) / 5) * 5);
    const series = [
      { points: [[lo, lo], [hi, hi]], color: 'var(--mon-axis)', width: 1.2, dash: '4 4' },
      { points: measured.map((r) => [r.s.LAP, r.s.pcwpVp]), color: C_VP, width: 2 },
      { points: measured.map((r) => [r.s.LAP, r.s.pcwpVp]), color: C_VP, marker: 4.5 },
    ];
    if (eepShown) series.push({ points: measured.map((r) => [r.s.LAP, r.s.pcwpEep]), color: C_EEP, width: 2, dash: '6 3' },
      { points: measured.map((r) => [r.s.LAP, r.s.pcwpEep]), color: C_EEP, marker: 4.5 });
    const P = drawPlot($('#icu-est'), { width: 560, height: 300, x: { min: lo, max: hi, label: 'Mean LA pressure of the model, mmHg' }, y: { min: lo, max: hi, label: 'Estimated LA pressure, mmHg' },
      series, title: 'LA pressure estimated from E/Vp and from E/e′ against the model value across the volume steps' });
    // native tooltips on each point
    for (const r of measured) {
      const add = (y, k) => { const c = svgEl('circle', { cx: P.sx(r.s.LAP), cy: P.sy(y), r: 9, fill: 'transparent' }, P.svg); svgEl('title', {}, c).textContent = `${r.v === 0 ? 'As found' : `${r.v > 0 ? '+' : '−'}${Math.abs(r.v) / 1000} L`}: model ${f(r.s.LAP, 1)} mmHg, ${k} ${f(y, 1)} mmHg`; };
      add(r.s.pcwpVp, 'from E/Vp');
      if (eepShown) add(r.s.pcwpEep, 'from E/e′');
    }
    $('#icu-est-legend').innerHTML = `<span>${swatch(C_VP)} From E/Vp (Garcia 1997)</span>` + (eepShown ? ` <span>${swatch(C_EEP, '6 3')} From lateral E/e′ (Nagueh 1997)</span>` : '') + ` <span>${swatch('var(--mon-axis)', '4 4', 1.2)} Identity</span>`;
  }

  epControls();
  render();
}
