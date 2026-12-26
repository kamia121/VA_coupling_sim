// Echo lab: synthetic Doppler and M-mode displays generated from the model beat.
// The learner measures on them the same way as on a scanner; answers come from the model.
import { simulate } from './engine.js';
import { presetById } from './presets.js';
import { addExport, header, even } from './export.js';
import { makeSpeckle, renderFlow, sampleSweep } from './dopplerspec.js';
import { axes, ecgRow, imageLayer, makeSector, mModeNoise, paint, renderMMode, renderSector } from './echoimage.js';
import { tok } from './theme.js';

const LVOT_D = 2.2;                        // true LVOT diameter in this lab, cm
const NORM = simulate({});               // normal reference for the worked examples
const TAPSE_K = 22 / NORM.rv.SV;   // mm of annular excursion per mL of RV stroke volume (normal ≈ 22 mm)
const CASES = [['normal', 'Normal'], ['hfref', 'HFrEF'], ['septicCM', 'Septic, low Ees'], ['pahComp', 'PAH, compensated'], ['pahDecomp', 'PAH, decompensated'], ['acutePE', 'Acute PE']];
const $ = (s) => document.querySelector(s);
const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let R = null;               // current simulation
const st = { ov: { lvot: false, tr: false, tap: false }, angle: 0, dMeas: LVOT_D, trace: [], trCal: null, weak: false, rapEst: 8, tap: [null, null], ed: null, es: null, frame: 0, playing: true };

// ---------- canvas helpers ----------
let off = null;             // export: { c, w } off-page canvas that stands in for the screen
const screenHeight = (w, aspect) => Math.round(w * (w < 520 ? Math.max(aspect, 0.72) : aspect));
const aspectFor = (kind) => kind === 'tap' ? 0.46 : 0.42;
function screen(id, aspect = 0.42) {
  let c, w, dpr = 1;
  if (off) ({ c, w } = off);
  else {
    c = document.getElementById(id);
    const cs = getComputedStyle(c.parentElement);
    w = Math.floor(Math.min(760, c.parentElement.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)));
    dpr = window.devicePixelRatio || 1;
  }
  const h = screenHeight(w, aspect);
  if (c.width !== Math.round(w * dpr)) c.width = Math.round(w * dpr);
  if (c.height !== Math.round(h * dpr)) c.height = Math.round(h * dpr);
  c.style.width = w + 'px'; c.style.height = h + 'px';
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#111412'; g.fillRect(0, 0, w, h);
  return { c, g, w, h, dpr };
}
function rand(i) { const x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x); }   // deterministic speckle
function localXY(c, e) { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }

// Two beats of a model signal sampled at n columns.
function twoBeats(arr, n, offset = 0) {
  const m = arr.length, out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = arr[Math.floor(((i + offset) / n) * 2 * m) % m];
  return out;
}

const beats = new WeakMap();
function ecg(g, x0, pw, y, dpr) {
  const n = Math.round(pw * dpr);
  let s = beats.get(g.canvas);
  if (!s || s.T !== R.T || s.v.length !== n) {
    s = sampleSweep({ beats: [R, R], T: 2 * R.T }, n, () => 0);
    s.T = R.T; beats.set(g.canvas, s);
  }
  ecgRow(g, x0, pw, y, s, 2 * R.T);
}

// The calipers use CSS pixels. Only the raster and its velocity/depth scale
// use device pixels. Leave room for a little wall signal above zero.
function makeScan(kind, w, dpr) {
  const tap = kind === 'tap', cw = kind === 'tr', h = screenHeight(w, aspectFor(kind));
  const x0 = 44, pw = w - x0 - 10, base = 24, vmax = cw ? 5 : 2;
  const top = tap ? 16 : base - 12, bottom = h - (tap ? 30 : 46), ph = bottom - (tap ? top : base);
  const width = Math.round(pw * dpr), height = Math.round((bottom - top) * dpr);
  const opts = { kind, w, dpr, x0, pw, base, top, ph, vmax, width, height, cw, seed: cw ? 8971 : 1951,
    baseline: (base - top) * dpr, px: ph * dpr / (tap ? 60 : vmax) };
  opts.noise = tap ? mModeNoise(width, opts) : makeSpeckle(width, opts);
  return opts;
}
function renderScan(s, r, setting, out = new Uint8ClampedArray(s.width * s.height)) {
  const { width, noise, cw } = s;
  if (s.kind === 'tap') {
    renderMMode(twoBeats(disp(r), width, 0.5), s, noise, out);
  } else {
    const v = cw ? trV(r) : lvotV(r, setting), clicks = [];
    if (!cw) {
      const open = v.findIndex((u) => u > 0), close = v.findLastIndex((u) => u > 0) + 1;
      for (const start of [0, width / 2]) {
        clicks.push({ at: start + open * width / (2 * v.length), power: 42 },
          { at: start + close * width / (2 * v.length), power: 108 });
      }
    }
    renderFlow(twoBeats(v, width, 0.5), { ...s, clicks, weak: cw && setting }, noise, out);
  }
  return out;
}

// Pointer motion, calipers and pressure overlays only need another blit.
const scans = new WeakMap();
function sweep(kind, setting) {
  const { c, g, w, h, dpr } = screen('scr-' + kind, aspectFor(kind));
  let s = scans.get(c);
  if (!s || s.w !== w || s.dpr !== dpr) {
    s = makeScan(kind, w, dpr);
    s.layer = imageLayer(g, s.width, s.height);
    scans.set(c, s);
  }
  const { x0, pw, base, ph, top, vmax, layer } = s;
  const refresh = s.model !== R || s.setting !== setting;
  if (refresh) {
    renderScan(s, R, setting, layer.gray);
    s.model = R; s.setting = setting;
  }
  paint(g, layer, x0, top, dpr, refresh);
  const plot = { g, x0, pw, dpr };
  if (kind === 'tap') axes(plot, top, -ph / 60, 0, 60, 10, 'mm', 2 * R.T);
  else axes(plot, base, ph / vmax, -vmax, 0, s.cw ? 1 : 0.5, 'm/s', 2 * R.T);
  ecg(g, x0, pw, h - 14, dpr);
  return { c, g, x0, pw, base, top, ph, vmax, n: s.width };
}

// Pressure (or volume) curves drawn over an echo screen on the same time axis, with a right-hand scale.
const OV = { vent: '#74B0E4', art: '#EB9B52', atr: '#E08A74' };
function overlay(g, x0, pw, n, top, h, curves, vmax, unit) {
  g.save();
  for (const { arr, color, dash } of curves) {
    const v = twoBeats(arr, n, 0.5);
    g.setLineDash(dash || []); g.beginPath();
    g.moveTo(x0, top + h - (arr[0] / vmax) * h);
    for (let i = 0; i < n; i++) g.lineTo(x0 + (i + 0.5) * pw / n, top + h - (v[i] / vmax) * h);
    g.lineTo(x0 + pw, top + h - (arr[0] / vmax) * h);
    g.strokeStyle = '#030303'; g.lineWidth = 3.5; g.globalAlpha = 0.54; g.stroke();
    g.strokeStyle = color; g.lineWidth = 2; g.globalAlpha = 0.95; g.stroke();
  }
  g.setLineDash([]); g.globalAlpha = 1; g.font = '11px system-ui'; g.textAlign = 'left';
  const gap = 12, widths = curves.map((c) => g.measureText(c.label).width);  // legend, right-aligned so it never clips
  const right = x0 + pw - 5, legend = widths.reduce((a, b) => a + b + gap, -gap);
  // Use the top margin so the legend cannot cover the second beat on a phone.
  let x = right - legend - 26;
  const y = 13;
  g.fillStyle = 'rgba(3,3,3,0.76)'; g.fillRect(x - 4, y - 12, legend + 8, 16);
  curves.forEach((c, k) => { g.fillStyle = c.color; g.fillText(c.label, x, y); x += widths[k] + gap; });
  g.textAlign = 'right'; g.font = '10px system-ui';
  const label = (text, y) => {
    const w = g.measureText(text).width;
    g.fillStyle = 'rgba(3,3,3,0.76)'; g.fillRect(right - w - 3, y - 9, w + 6, 12);
    g.fillStyle = '#C4CBC0'; g.fillText(text, right, y);
  };
  for (const f of [0, 0.5, 1]) label(String(Math.round(vmax * f)), top + h - f * h + 3);
  label(unit, top + h / 2 + 15);
  g.restore();
}

function flagText(g, text, x, y) {
  g.fillStyle = tok('--scr-flag'); g.textAlign = 'left';
  g.strokeStyle = '#030303'; g.lineWidth = 2.5;
  g.strokeText(text, x, y); g.fillText(text, x, y);
}

// ---------- LVOT pulsed-wave Doppler ----------
function lvotV(r = R, angle = st.angle) { const A = Math.PI * (LVOT_D / 2) ** 2; return r.rec.Qao.map((q) => (q / A) / 100 * Math.cos(angle * Math.PI / 180)); } // m/s
function trueVTI() { const A = Math.PI * (LVOT_D / 2) ** 2; return R.rec.Qao.reduce((a, q) => a + q * R.dt, 0) / A; }         // cm

function drawLVOT() {
  const { c, g, x0, pw, n, base, ph, vmax } = sweep('lvot', st.angle);
  if (st.ov.lvot) overlay(g, x0, pw, n, base, ph, [
    { arr: R.rec.Plv, color: OV.vent, label: 'LV' },
    { arr: R.rec.Pao, color: OV.art, dash: [5, 4], label: 'Aorta' },
    { arr: R.rec.Pla, color: OV.atr, dash: [2, 3], label: 'LA' },
  ], Math.ceil(R.hemo.SBP * 1.15 / 10) * 10, 'mmHg');
  if (st.trace.length > 1) {
    g.strokeStyle = tok('--scr-flag'); g.lineWidth = 2; g.beginPath();
    // A slide has its own pixel scale. Leave the learner's live points intact.
    const live = off && JSON.parse($('#scr-lvot').dataset.geom);
    st.trace.forEach(([x, y], i) => {
      if (live) { x = x0 + (x - live.x0) * pw / live.pw; y = base + (y - live.base) * ph / live.ph; }
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.stroke();
  }
  c.dataset.geom = JSON.stringify({ x0, pw, base, ph, vmax, T: R.T });
  lvotOut();
}

function lvotOut() {
  queueMicrotask(cplOut);   // after this station stores its measurement
  const gm = JSON.parse($('#scr-lvot').dataset.geom || '{}');
  let vti = null;
  if (st.trace.length > 5) {
    const pts = st.trace.map(([x, y]) => [((x - gm.x0) / gm.pw) * 2 * gm.T, Math.max(0, (y - gm.base) / gm.ph * gm.vmax)]).sort((a, b) => a[0] - b[0]);
    vti = 0;
    for (let i = 1; i < pts.length; i++) vti += (pts[i][0] - pts[i - 1][0]) * (pts[i][1] + pts[i - 1][1]) / 2 * 100;
  }
  const A = Math.PI * (st.dMeas / 2) ** 2;
  const sv = vti != null ? A * vti : null;
  const ea = sv ? 0.9 * R.hemo.SBP / sv : null;
  st.svEcho = sv;
  $('#out-lvot').innerHTML = row([
    ['Your VTI', vti != null ? `${vti.toFixed(1)} cm` : 'trace one envelope'],
    ['True VTI', `${trueVTI().toFixed(1)} cm`],
    ['LVOT area (your D)', `${A.toFixed(2)} cm²`],
    ['Echo SV', sv ? `${sv.toFixed(0)} mL` : '–', sv && Math.abs(sv / R.lv.SVout - 1) > 0.15],
    [`Model SV (aortic valve)`, `${R.lv.SVout.toFixed(0)} mL`],
    ['Ea ≈ 0.9·SBP/SV', ea ? `${ea.toFixed(2)} mmHg/mL` : '–'],
    ['Model Ea', `${R.lv.Ea.toFixed(2)} mmHg/mL`],
  ]);
}

function autoTraceLVOT() {
  const gm = JSON.parse($('#scr-lvot').dataset.geom), v = twoBeats(lvotV(), gm.pw);
  const end = Math.floor(gm.pw / 2);
  const pts = [];
  for (let i = 0; i < end; i += 2) pts.push([gm.x0 + i, gm.base + (v[i] / gm.vmax) * gm.ph]);
  animatePoints(pts, (p) => { st.trace = p; drawLVOT(); });
}

function animatePoints(pts, cb) {
  if (reduce) return cb(pts);
  let k = 0;
  const stepFn = () => { k = Math.min(pts.length, k + 6); cb(pts.slice(0, k)); if (k < pts.length) requestAnimationFrame(stepFn); };
  stepFn();
}

// ---------- TR continuous-wave Doppler ----------
function trV(r = R) { return r.rec.Prv.map((p, i) => (p > r.rec.Pra[i] + 1 && r.rec.Qpv[i] >= 0 && p > 8 ? Math.sqrt((p - r.rec.Pra[i]) / 4) : 0)); }
function trPeak(r = R) { return Math.max(...trV(r)); }

function drawTR() {
  const { c, g, x0, pw, n, base, ph, vmax } = sweep('tr', st.weak);
  if (st.ov.tr) overlay(g, x0, pw, n, base, ph, [
    { arr: R.rec.Prv, color: OV.vent, label: 'RV' },
    { arr: R.rec.Ppa, color: OV.art, dash: [5, 4], label: 'PA' },
    { arr: R.rec.Pra, color: OV.atr, dash: [2, 3], label: 'RA' },
  ], Math.ceil(Math.max(...R.rec.Prv) * 1.15 / 10) * 10, 'mmHg');
  if (st.trCal != null) {
    const y = base + (st.trCal / vmax) * ph;
    g.strokeStyle = tok('--scr-flag'); g.setLineDash([6, 4]); g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + pw, y); g.stroke(); g.setLineDash([]);
    g.font = '12px system-ui'; flagText(g, `${st.trCal.toFixed(2)} m/s`, x0 + 6, y - 5);
  }
  c.dataset.geom = JSON.stringify({ x0, pw, base, ph, vmax });
  trOut();
}

function trOut() {
  queueMicrotask(cplOut);   // after this station stores its measurement
  const pasp = st.trCal != null ? 4 * st.trCal ** 2 + st.rapEst : null;
  st.paspEcho = pasp;
  $('#out-tr').innerHTML = row([
    ['Your peak TR velocity', st.trCal != null ? `${st.trCal.toFixed(2)} m/s` : 'drag the caliper to the peak'],
    ['4v² + RAP estimate', pasp != null ? `${pasp.toFixed(0)} mmHg` : '–', pasp != null && Math.abs(pasp - R.hemo.PASP) > 10],
    ['Catheter PASP (model)', `${R.hemo.PASP.toFixed(0)} mmHg`],
    ['Catheter RAP (model)', `${R.hemo.RAP.toFixed(0)} mmHg`],
  ]) + (st.ov.tr ? (() => {
    const i = R.rec.Prv.indexOf(Math.max(...R.rec.Prv)), grad = R.rec.Prv[i] - R.rec.Pra[i], v = Math.sqrt(grad / 4);
    return `<p class="status">At peak systole, the RV–RA pressure difference is ${R.rec.Prv[i].toFixed(0)} − ${R.rec.Pra[i].toFixed(0)} = ${grad.toFixed(0)} mmHg, which equals 4 × ${v.toFixed(2)}², where ${v.toFixed(2)} m/s is the Doppler peak velocity.</p>`;
  })() : '');
  tapOut();
}

// ---------- TAPSE M-mode ----------
function disp(r = R) { const edv = Math.max(...r.rec.Vrv); return r.rec.Vrv.map((v) => TAPSE_K * (edv - v)); }   // mm toward apex

function drawTAPSE() {
  const { c, g, x0, pw, n, top, ph } = sweep('tap');
  const pxmm = ph / 60;
  if (st.ov.tap) {
    const vmaxV = Math.ceil(Math.max(...R.rec.Vrv) * 1.1 / 10) * 10;
    overlay(g, x0, pw, n, top, ph, [{ arr: R.rec.Vrv, color: OV.art, label: 'RV volume' }], vmaxV, 'mL');
  }
  st.tap.forEach((y, k) => {
    if (y == null) return;
    if (off) {
      const live = JSON.parse($('#scr-tap').dataset.geom);
      y = top + (y - live.top) * pxmm / live.pxmm;
    }
    g.strokeStyle = tok('--scr-flag'); g.setLineDash([6, 4]); g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + pw, y); g.stroke(); g.setLineDash([]);
    flagText(g, k ? 'peak systole' : 'end-diastole', x0 + pw - 90, y - 4);
  });
  c.dataset.geom = JSON.stringify({ x0, pw, top, ph, pxmm, rest: top + ph * 0.62 });
  tapOut();
}

function tapOut() {
  queueMicrotask(cplOut);   // after this station stores its measurement
  const gm = JSON.parse($('#scr-tap').dataset.geom || '{}');
  const tapse = st.tap[0] != null && st.tap[1] != null ? Math.abs(st.tap[0] - st.tap[1]) / gm.pxmm : null;
  const pasp = st.paspEcho ?? R.hemo.PASP;
  const ratio = tapse != null ? tapse / pasp : null;
  const trueT = TAPSE_K * R.rv.SV;
  st.tapseEcho = tapse;
  $('#out-tap').innerHTML = row([
    ['Your TAPSE', tapse != null ? `${tapse.toFixed(1)} mm` : 'place both calipers'],
    ['Model TAPSE', `${trueT.toFixed(1)} mm`],
    [`PASP used (${st.paspEcho != null ? 'your TR estimate' : 'model'})`, `${pasp.toFixed(0)} mmHg`],
    ['TAPSE/PASP', ratio != null ? `${ratio.toFixed(2)} mm/mmHg` : '–', ratio != null && ratio < 0.31],
    ['Model Ees/Ea (catheter truth)', R.rv.EesEa.toFixed(2), R.rv.EesEa < 0.805],
  ]);
  drawBar(ratio);
}

function drawBar(r) {
  const svg = $('#tap-bar'), W = 600, H = 52, l = 10, pw = W - 20, max = 0.8;
  const x = (v) => l + Math.min(v, max) / max * pw;
  let s = `<rect x="${x(0)}" y="18" width="${x(0.19) - x(0)}" height="12" style="fill:var(--flag);opacity:.35"/>
    <rect x="${x(0.19)}" y="18" width="${x(0.32) - x(0.19)}" height="12" style="fill:var(--flag);opacity:.15"/>
    <rect x="${x(0.32)}" y="18" width="${x(max) - x(0.32)}" height="12" style="fill:var(--trace-vol);opacity:.25"/>`;
  for (const [v, t] of [[0.19, '0.19'], [0.31, '0.31'], [0.36, '0.36']]) s += `<line x1="${x(v)}" x2="${x(v)}" y1="14" y2="34" style="stroke:var(--text-muted)"/><text x="${x(v)}" y="46" font-size="11" text-anchor="middle" style="fill:var(--text-muted)">${t}</text>`;
  if (r != null) s += `<path d="M${x(r)},18 l-6,-10 h12 z" style="fill:var(--text)"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = s;
}

// ---------- RV volumes (SV/ESV) ----------
const sectors = new WeakMap();
function drawRV() {
  const { c, g, w, h, dpr } = screen('scr-rv', 0.5);
  const n = R.rec.Vrv.length, i = st.frame % n, V = R.rec.Vrv[i];
  let sector = sectors.get(c);
  if (!sector || sector.w !== w || sector.dpr !== dpr) {
    const s = makeSector(w, h, dpr);
    sector = { w, dpr, s, layer: imageLayer(g, s.width, s.height) };
    sectors.set(c, sector);
  }
  g.fillStyle = '#030303'; g.fillRect(0, 0, w, h - 34);
  renderSector(sector.s, R, i, sector.layer.gray);
  paint(g, sector.layer, 0, 3, dpr);
  // mini RV pressure–volume loop with the current frame
  const lx = w * 0.7, ly = 20, lw = w * 0.27, lh = h * 0.5;
  const vmx = Math.max(...R.rec.Vrv) * 1.1, pmx = Math.max(...R.rec.Prv) * 1.15;
  const X = (v) => lx + (v / vmx) * lw, Y = (p) => ly + lh - (p / pmx) * lh;
  g.lineWidth = 1; g.lineJoin = 'round'; g.strokeStyle = '#2B312C'; g.strokeRect(lx, ly, lw, lh);
  g.strokeStyle = OV.vent; g.lineWidth = 1.8; g.beginPath();
  for (let k = 0; k < n; k += 8) { k ? g.lineTo(X(R.rec.Vrv[k]), Y(R.rec.Prv[k])) : g.moveTo(X(R.rec.Vrv[k]), Y(R.rec.Prv[k])); }
  g.closePath(); g.stroke();
  const dot = (v, p, c, r) => { g.fillStyle = c; g.beginPath(); g.arc(X(v), Y(p), r, 0, Math.PI * 2); g.fill(); };
  for (const [vv, lab] of [[st.ed, 'ED'], [st.es, 'ES']]) if (vv != null) {
    const k = R.rec.Vrv.indexOf(vv); dot(vv, R.rec.Prv[k], OV.art, 4);
    g.fillStyle = OV.art; g.font = '10px system-ui'; g.fillText(lab, Math.min(w - 17, X(vv) + 5), Y(R.rec.Prv[k]) - 4);
  }
  dot(V, R.rec.Prv[i], '#fff', 4.5);
  g.fillStyle = '#8E9389'; g.font = '10px system-ui'; g.textAlign = 'left'; g.fillText('RV PV loop', lx + 4, ly + lh + 12);
  const ph = i / n;
  g.fillStyle = '#8E9389'; g.font = '12px system-ui'; g.textAlign = 'left';
  g.fillText(`frame ${i + 1}/${n}`, 10, 18);
  ecg(g, 10, w - 20, h - 14, dpr);
  g.fillStyle = tok('--scr-flag'); g.fillRect(10 + ph * (w - 20) / 2, h - 30, 2, 24);
  rvOut();
}

function rvOut() {
  const r = st.ed != null && st.es != null ? (st.ed - st.es) / st.es : null;
  st.svEsvEcho = r;
  $('#out-rv').innerHTML = row([
    ['Marked EDV', st.ed != null ? `${st.ed.toFixed(0)} mL` : '–'],
    ['Marked ESV', st.es != null ? `${st.es.toFixed(0)} mL` : '–'],
    ['SV/ESV', r != null ? r.toFixed(2) : '–', r != null && r < 0.515],
    ['True Ees/Ea (model, V₀ = ' + R.params.rvV0 + ' mL)', R.rv.EesEa.toFixed(2)],
  ]);
}

let lastT = 0;
function playRV(now) {
  if (st.playing && R && now - lastT > 4000 * R.T / 60) {    // 60 frames per beat, quarter speed
    lastT = now; st.frame = (st.frame + Math.max(1, Math.round(R.rec.Vrv.length / 60))) % R.rec.Vrv.length; drawRV();
  }
  requestAnimationFrame(playRV);
}

// ---------- shared ----------
function row(items) {
  return `<table class="data metrics"><tbody>${items.map(([k, v, bad]) => `<tr class="${bad ? 'flag' : ''}"><td>${k}</td><td class="num cur">${v}</td></tr>`).join('')}</tbody></table>`;
}

function seg(id, opts, get, set) {
  const box = document.getElementById(id);
  box.innerHTML = opts.map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join('');
  const sync = () => box.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.v === get())));
  box.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; set(+b.dataset.v); sync(); });
  sync();
}

function loadCase(id) {
  st.caseId = id;
  R = simulate(presetById(id).params);
  Object.assign(st, { trace: [], trCal: null, tap: [null, null], ed: null, es: null, paspEcho: null, svEcho: null, tapseEcho: null, svEsvEcho: null });
  document.querySelectorAll('#cases button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === id)));
  drawAll();
}
function drawAll() { drawLVOT(); drawTR(); drawTAPSE(); drawRV(); cplOut(); }

// ---------- "Coupling from echo" worked example ----------
// Uses the learner's measurements where made, otherwise the model's values, and shows the
// catheter (model) truth for comparison.
function cplOut() {
  const src = (mine) => `<span class="src">${mine ? 'yours' : 'model'}</span>`;
  const sv = st.svEcho ?? R.lv.SVout, sbp = R.hemo.SBP, ef = R.lv.EF;
  const ea = 0.9 * sbp / sv, ratio = (1 - ef) / ef, ees = ea / ratio;
  $('#cpl-lv').innerHTML = row([
    [`Stroke volume ${src(st.svEcho != null)}`, `${sv.toFixed(0)} mL`],
    ['Cuff SBP', `${sbp.toFixed(0)} mmHg`],
    ['Ea = 0.9 × SBP / SV', `${ea.toFixed(2)} mmHg/mL`, Math.abs(ea / R.lv.Ea - 1) > 0.25],
    [`EF ${src(false)} (biplane in practice)`, `${(ef * 100).toFixed(0)}%`],
    ['Ea/Ees ≈ (1 − EF)/EF', ratio.toFixed(2), ratio > 1.36],
    ['Implied Ees = Ea ÷ ratio', `${ees.toFixed(2)} mmHg/mL`],
  ]) + `<p class="truth">Catheter values are Ea ${R.lv.Ea.toFixed(2)} and Ees ${R.lv.Ees.toFixed(2)} mmHg/mL, with an Ea/Ees of <b>${R.lv.EaEes.toFixed(2)}</b>; the normal values are ${NORM.lv.Ea.toFixed(2)}, ${NORM.lv.Ees.toFixed(2)}, and ${NORM.lv.EaEes.toFixed(2)}.</p>`;
  const tapse = st.tapseEcho ?? TAPSE_K * R.rv.SV, pasp = st.paspEcho ?? R.hemo.PASP, tp = tapse / pasp;
  const svEsv = st.svEsvEcho ?? R.rv.svEsv;
  $('#cpl-rv').innerHTML = row([
    [`TAPSE ${src(st.tapseEcho != null)}`, `${tapse.toFixed(1)} mm`],
    [`PASP ${src(st.paspEcho != null)}`, `${pasp.toFixed(0)} mmHg`],
    ['TAPSE/PASP', `${tp.toFixed(2)} mm/mmHg`, tp < 0.31],
    [`SV/ESV ${src(st.svEsvEcho != null)}`, svEsv.toFixed(2), svEsv <= 0.515],
  ]) + `<p class="truth">The catheter RV Ees/Ea is <b>${R.rv.EesEa.toFixed(2)}</b>${R.rv.EesEa < 0.805 ? ', below the 0.805 threshold' : ''}; the normal value is ${NORM.rv.EesEa.toFixed(2)}.</p>`;
}

export function initEcho() {
  $('#cases').innerHTML = CASES.map(([id, t]) => `<button type="button" data-id="${id}">${t}</button>`).join('');
  $('#cases').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) loadCase(b.dataset.id); });

  // LVOT: trace by dragging along the envelope
  const cl = $('#scr-lvot');
  let tracing = false;
  cl.addEventListener('pointerdown', (e) => { tracing = true; st.trace = [localXY(cl, e)]; cl.setPointerCapture(e.pointerId); });
  cl.addEventListener('pointermove', (e) => { if (tracing) { st.trace.push(localXY(cl, e)); drawLVOT(); } });
  cl.addEventListener('pointerup', () => { tracing = false; drawLVOT(); });
  $('#lvot-show').addEventListener('click', autoTraceLVOT);
  $('#lvot-clear').addEventListener('click', () => { st.trace = []; drawLVOT(); });
  seg('lvot-angle', [[0, '0°'], [20, '20°'], [40, '40°']], () => st.angle, (v) => { st.angle = v; st.trace = []; drawLVOT(); });
  seg('lvot-d', [[2.0, '2.0 cm'], [2.2, '2.2 cm (true)'], [2.4, '2.4 cm']], () => st.dMeas, (v) => { st.dMeas = v; lvotOut(); });

  // TR: caliper follows the pointer while pressed
  const ct = $('#scr-tr');
  let calOn = false;
  const setCal = (e) => { const gm = JSON.parse(ct.dataset.geom); const [, y] = localXY(ct, e); st.trCal = Math.max(0, Math.min(gm.vmax, (y - gm.base) / gm.ph * gm.vmax)); drawTR(); };
  ct.addEventListener('pointerdown', (e) => { calOn = true; ct.setPointerCapture(e.pointerId); setCal(e); });
  ct.addEventListener('pointermove', (e) => calOn && setCal(e));
  ct.addEventListener('pointerup', () => { calOn = false; });
  $('#tr-show').addEventListener('click', () => { st.trCal = trPeak(); drawTR(); });
  seg('tr-rap', [[3, 'IVC ≤ 2.1 cm, collapses > 50%: 3'], [8, 'Indeterminate: 8'], [15, 'IVC > 2.1 cm, collapses < 50%: 15']], () => st.rapEst, (v) => { st.rapEst = v; trOut(); });
  seg('tr-weak', [[0, 'Good signal'], [1, 'Weak signal']], () => +st.weak, (v) => { st.weak = !!v; drawTR(); });

  // TAPSE: first press sets end-diastole caliper, second sets peak systole; drag moves the nearest
  const cp = $('#scr-tap');
  let capOn = -1;
  cp.addEventListener('pointerdown', (e) => {
    const [, y] = localXY(cp, e);
    capOn = st.tap[0] == null ? 0 : st.tap[1] == null ? 1 : Math.abs(st.tap[0] - y) < Math.abs(st.tap[1] - y) ? 0 : 1;
    st.tap[capOn] = y; cp.setPointerCapture(e.pointerId); drawTAPSE();
  });
  cp.addEventListener('pointermove', (e) => { if (capOn >= 0) { st.tap[capOn] = localXY(cp, e)[1]; drawTAPSE(); } });
  cp.addEventListener('pointerup', () => { capOn = -1; });
  $('#tap-show').addEventListener('click', () => {
    const gm = JSON.parse(cp.dataset.geom);
    st.tap = [gm.rest, gm.rest - Math.max(...disp()) * gm.pxmm]; drawTAPSE();
  });

  for (const k of ['lvot', 'tr', 'tap']) {
    const b = document.getElementById('ov-' + k);
    b.addEventListener('click', () => { st.ov[k] = !st.ov[k]; b.setAttribute('aria-pressed', String(st.ov[k])); drawAll(); });
  }

  // RV volumes: freeze and mark frames
  $('#rv-play').addEventListener('click', () => { st.playing = !st.playing; $('#rv-play').textContent = st.playing ? 'Freeze' : 'Play'; });
  $('#rv-back').addEventListener('click', () => { st.playing = false; st.frame = (st.frame - 20 + R.rec.Vrv.length) % R.rec.Vrv.length; $('#rv-play').textContent = 'Play'; drawRV(); });
  $('#rv-fwd').addEventListener('click', () => { st.playing = false; st.frame = (st.frame + 20) % R.rec.Vrv.length; $('#rv-play').textContent = 'Play'; drawRV(); });
  $('#rv-ed').addEventListener('click', () => { st.ed = R.rec.Vrv[st.frame % R.rec.Vrv.length]; rvOut(); cplOut(); });
  $('#rv-es').addEventListener('click', () => { st.es = R.rec.Vrv[st.frame % R.rec.Vrv.length]; rvOut(); cplOut(); });

  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(drawAll, 150); });
  for (const id of Object.keys(EXPORTS)) addExport(document.getElementById(id).parentElement, () => echoSpec(id), { still: !EXPORTS[id].animated });
  loadCase('normal');
  if (reduce) st.playing = false;
  requestAnimationFrame(playRV);
}

// ---------- export for slides ----------
// Static screens export as one frame; the RV station exports one beat at quarter speed.
const EXPORTS = {
  'scr-lvot': { draw: () => drawLVOT(), name: 'lvot', title: 'LVOT pulsed-wave Doppler',
    caption: () => `Pulsed-wave Doppler in the LVOT over two beats, generated from the model. The VTI multiplied by the LVOT area gives the stroke volume, and Ea is approximately 0.9 × SBP / SV.${st.ov.lvot ? ' The overlay shows LV (solid), aortic (dashed), and LA (dotted) pressure on the right-hand scale. Flow occurs only while LV pressure exceeds aortic pressure.' : ''}`,
    notes: () => `Model SV ${R.lv.SVout.toFixed(0)} mL, BP ${R.hemo.SBP.toFixed(0)}/${R.hemo.DBP.toFixed(0)} mmHg, model Ea ${R.lv.Ea.toFixed(2)} mmHg/mL.` },
  'scr-tr': { draw: () => drawTR(), name: 'tr', title: 'TR continuous-wave Doppler',
    caption: () => `Continuous-wave Doppler of the tricuspid regurgitant jet, generated from the model. The peak velocity v gives the RV–RA gradient as 4v², and PASP is approximately 4v² + RAP.${st.ov.tr ? ' The overlay shows RV (solid), PA (dashed), and RA (dotted) pressure. The jet velocity follows the RV–RA pressure difference.' : ''}`,
    notes: () => `Catheter (model) PASP ${R.hemo.PASP.toFixed(0)} mmHg, RAP ${R.hemo.RAP.toFixed(0)} mmHg.` },
  'scr-tap': { draw: () => drawTAPSE(), name: 'tapse', title: 'TAPSE M-mode',
    caption: () => `M-mode through the lateral tricuspid annulus, generated from the model. TAPSE is the annular excursion from end-diastole to peak systole, and TAPSE/PASP is a surrogate for coupling.${st.ov.tap ? ' The overlay shows RV volume. The annulus moves toward the apex as the RV empties.' : ''}`,
    notes: () => `Model TAPSE ${(R.rv.SV * TAPSE_K).toFixed(1)} mm, PASP ${R.hemo.PASP.toFixed(0)} mmHg, RV Ees/Ea ${R.rv.EesEa.toFixed(2)}.` },
  'scr-rv': { draw: () => drawRV(), name: 'rv', title: 'RV volumes through one beat', animated: true,
    caption: () => 'The RV in an apical four-chamber view over one beat at quarter speed, generated from the model. The RV pressure–volume loop is on the right, and the white dot marks the current frame. SV/ESV approximates Ees/Ea when V₀ is close to zero.',
    notes: () => `RV EDV ${R.rv.EDV.toFixed(0)} mL, ESV ${R.rv.ESV.toFixed(0)} mL, SV/ESV ${R.rv.svEsv.toFixed(2)}, true Ees/Ea ${R.rv.EesEa.toFixed(2)} (V₀ = ${R.params.rvV0} mL).` },
};
function echoSpec(id) {
  const x = EXPORTS[id], label = (CASES.find(([k]) => k === st.caseId) || [, ''])[1];
  return {
    file: `va-coupling-echo-${x.name}-${st.caseId}`,
    title: `${x.title} · ${label}`,
    caption: x.caption(), notes: x.notes(),
    async prepare() {
      const saved = { playing: st.playing, frame: st.frame };
      st.playing = false;
      const W = 1100, top = 56, cv = document.createElement('canvas');
      off = { c: cv, w: W };
      x.draw();
      const sh = cv.height, H = even(top + sh + 8), n = R.rec.Vrv.length;
      off = null;
      return {
        W, H, duration: x.animated ? 4 * R.T : 1,
        async frame(g, t) {
          if (x.animated) st.frame = Math.min(n - 1, Math.floor((t / 4) / R.T * n));
          off = { c: cv, w: W }; x.draw(); off = null;
          g.fillStyle = tok('--mon-bg'); g.fillRect(0, 0, W, H);
          header(g, W, `${x.title} · ${label}`, x.animated ? `RV volume ${R.rec.Vrv[st.frame].toFixed(0)} mL` : 'model-generated');
          g.drawImage(cv, 0, top);
        },
        done() { Object.assign(st, saved); drawAll(); },
      };
    },
  };
}

// For tests: quantities the lab derives from the model.
export const _test = { LVOT_D, TAPSE_K, CASES, makeScan, renderScan, trPeak };

// Schematic apical views with the cursor placement for each measurement.
export function drawViews() {
  document.querySelectorAll('[data-view]').forEach((el) => {
    const k = el.dataset.view, five = k === 'lvot', tr = k === 'tr';
    const id = 'apical-' + k;   // each station needs its own paint servers
    const description = {
      lvot: 'Pulsed-wave sample volume in the LVOT just proximal to the aortic valve.',
      tr: 'Continuous-wave Doppler along the regurgitant jet into the right atrium.',
      tap: 'M-mode through the lateral tricuspid annulus.',
      rv: 'Right ventricular cavity highlighted.',
    }[k];
    // The lateral hinge is (77,124), the TR orifice (99,124) and the LVOT axis x = 132.
    const beam = (x, y) => `<line x1="132" y1="14" x2="${x}" y2="${y}" class="vc"/>`;
    const cursor = {
      lvot: `${beam(132, 124)}<path d="M126 121 H138 M126 127 H138" stroke="var(--sch-cursor)" stroke-width="2.5"/>`,
      tr: beam(78, 194),
      tap: `${beam(48, 182)}<circle cx="77" cy="124" r="5" fill="var(--sch-cursor)" stroke="#40321A" stroke-width="1.5"/>`,
      rv: '',
    }[k];
    const wall = `M134 25 C152 34 186 70 190 105 Q192 120 187 133
      C209 157 188 196 156 195 Q137 195 121 183 C91 203 52 181 54 154
      Q54 137 69 123 C70 89 101 54 116 36 Q126 26 134 25Z`;
    const rv = 'M77 124 C77 104 82 94 90 83 Q91 90 96 85 Q94 76 98 72 L102 73 Q106 60 115 53 C117 70 112 103 116 124';
    const lv = 'M126 134 C123 111 122 75 126 51 C132 17 165 56 176 93 Q184 117 179 134';
    // In the anterior tilt, the LV opens directly into the root between the septum and anterior mitral leaflet.
    const root = 'M144 134 C142 117 144 102 150 91 Q141 105 141 134 Q149 145 142 155 L143 182 L121 182 L122 155 Q115 145 123 134 L126 134';
    const grain = Array.from({ length: 44 }, (_, j) =>
      `<circle cx="${(rand(j + 1) * 24).toFixed(1)}" cy="${(rand(j + 50) * 24).toFixed(1)}" r="${j % 2 ? '.6' : '.9'}"/>`).join('');
    el.innerHTML = `<svg viewBox="0 0 280 224" role="img" stroke-linecap="round" stroke-linejoin="round"
      aria-label="Apical ${five ? 'five' : 'four'}-chamber view. ${description} The probe is at the apical impulse. The index marker is at the 4 to 5 o’clock position, toward the patient’s left and the bed.">
      <defs>
        <radialGradient id="${id}-fan" cy=".26" r=".8">
          <stop stop-color="var(--sch-fan-1)"/><stop offset="1" stop-color="var(--sch-fan-2)"/>
        </radialGradient>
        <linearGradient id="${id}-wall" x2=".65" y2="1">
          <stop stop-color="var(--sch-wall-1)"/><stop offset=".5" stop-color="var(--sch-wall-2)"/><stop offset="1" stop-color="var(--sch-wall-3)"/>
        </linearGradient>
        <pattern id="${id}-grain" width="24" height="24" patternUnits="userSpaceOnUse" fill="var(--sch-grain)">${grain}</pattern>
      </defs>
      <path d="M132 14 L2 159 A195 195 0 0 0 262 159Z" fill="url(#${id}-fan)" stroke="var(--sch-fan-line)"/>
      <path d="M111 40 L107 36 M89 65 L85 61 M67 90 L63 86 M44 115 L40 111 M22 140 L18 136
        M153 40 L157 36 M175 65 L179 61 M197 90 L201 86 M220 115 L224 111 M242 140 L246 136" stroke="var(--sch-tick)"/>
      <path d="${wall}" fill="url(#${id}-wall)" stroke="var(--sch-wall-line)" stroke-width="1.5"/>
      <path d="${wall}" fill="url(#${id}-grain)" opacity=".26"/>
      <g fill="var(--sch-cavity)" stroke="var(--sch-cavity-line)" stroke-width="1.2">
        <path d="M77 124 C61 135 53 157 70 175 C86 193 116 190 118 172 L116 124"/>
        <path d="M179 134 C195 149 189 185 162 189 ${five ? 'Q145 191 146 169 L147 134' : 'C141 192 123 183 123 166 L126 134'}"/>
        <path d="${rv}" ${k === 'rv' ? 'fill="var(--sch-rv)" stroke="var(--mon-current)" stroke-width="2.4"' : ''}/>
        <path d="${lv} ${five ? root : ''}"/>
      </g>
      <g fill="var(--sch-papillary)" stroke="var(--sch-papillary-line)" stroke-width=".8">
        <path d="M170 75 Q177 98 164 96 Q162 105 178 110 L178 96Z"/>
        <path d="M124 76 Q131 89 128 94 Q123 100 125 108Z"/>
      </g>
      <g fill="var(--sch-valve)" stroke="var(--sch-valve-line)" stroke-width="1.5">
        <path d="${tr ? 'M77 124 Q89 116 97 124 Q86 121 77 124 M101 124 Q110 117 116 124 Q108 121 101 124'
          : five ? 'M77 124 Q86 115 99 123 Q108 118 116 124' : 'M77 124 Q84 109 87 110 Q85 119 77 124 M116 124 Q105 119 104 107 Q113 115 116 124'}"/>
        <path d="${five ? 'M144 134 Q153 125 165 133 Q174 128 179 134 M123 134 Q127 141 124 149 M141 134 Q137 141 140 149'
          : tr ? 'M126 134 Q137 124 157 133 Q170 127 179 134' : 'M126 134 Q137 114 142 111 Q142 123 126 134 M179 134 Q168 122 165 115 Q165 128 179 134'}"/>
      </g>
      ${tr ? '<path d="M99 121 Q102 136 96 149 L89 172 L86 157 L79 167 L86 140Z" fill="var(--mon-current)" opacity=".7"/>' : ''}
      <g class="vt">
        <text x="${tr ? 93 : k === 'tap' ? 103 : 99}" y="${tr ? 109 : 105}">RV</text><text x="148" y="83">LV</text>
        <text x="${tr ? 104 : 91}" y="164">RA</text><text x="${five ? 165 : 155}" y="165">LA</text>
        ${five ? '<text x="132" y="170">Ao</text>' : ''}
      </g>
      <path d="M120 2 H144 L140 12 Q132 16 124 12Z" fill="var(--sch-probe)"/>
      <path d="M123 10 Q132 13 141 10" fill="none" stroke="var(--sch-probe-line)" stroke-width="2"/>
      ${cursor}

      <g transform="translate(199 5)">
        <path d="M27 3 Q28 10 21 11 C4 14 3 17 2 40 L10 42 L13 33 Q17 46 13 63 H57 Q53 46 57 33 L60 42 L68 40
          C67 17 66 14 49 11 Q42 10 43 3" fill="#695B53" stroke="#CCA88D" stroke-width="1.2"/>
        <path d="M11 20 Q22 16 33 21 M37 21 Q47 16 59 20 M35 24 V40 M17 40 Q24 44 32 41 M38 41 Q46 44 53 40"
          fill="none" stroke="#B89B86"/>
        <g fill="#E6C1A7"><circle cx="23" cy="36" r="2"/><circle cx="47" cy="36" r="2"/></g>
        <path d="M36 62 Q30 72 21 69" fill="none" stroke="#84969D" stroke-width="2"/>
        <path d="M48 42 L55 49 L42 64 Q39 67 35 63 Q31 59 34 56Z" fill="#DBE5E6" stroke="#26343B"/>
        <path d="M48 42 L55 49" stroke="#FFD175" stroke-width="3"/>
        <circle cx="55" cy="49" r="2.5" fill="#FFD175" stroke="#513D19"/>
        <path class="probe-arrow" d="M59 53 L71 65 M64 65 L71 65 L71 58" fill="none" stroke="var(--sch-cursor)" stroke-width="2"/>
      </g></svg>`;
  });
}
