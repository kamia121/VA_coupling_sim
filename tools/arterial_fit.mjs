// Arterial retune: keeps each starting patient's MAP and cardiac output when the systemic arterial
// compliance (cSys) and the aortic characteristic impedance (zcAo) change.
//
//   node tools/arterial_fit.mjs targets            writes tools/arterial_targets.json from the code as it stands
//   node tools/arterial_fit.mjs fit [overrides]    solves svr and vStressed for every definition against the targets
//   node tools/arterial_fit.mjs check              prints each definition as it stands beside its target
//
// A change to cSys moves blood between the arteries and the veins at the same total stressed volume, and a change
// to zcAo changes the resistance the ventricle sees, so both move MAP and cardiac output. For each definition the
// fit solves the systemic vascular resistance (svr) and the stressed volume (vStressed) that return the as-found
// MAP and cardiac output to the stored targets. `overrides` is a JSON object keyed by definition
// (for example '{"preset:hfpef":{"cSys":1.2,"zcAo":0.1}}') for trying arterial values before they are written
// into the source.
//
// Definitions: the 18 scenarios (presets.js), the Shock lab's two own patients and its septic patient with a
// depressed LV (whose Ees differs from the scenario's), the five diastolic grades and
// the two pericardial cases with their own filling. Patients built from these (ICU diastology, ward round,
// PA catheter, pressure labs) are not fitted separately.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { simulate, NORMAL } from '../site/js/engine.js';
import { PRESETS } from '../site/js/presets.js';
import { SHOCK_BY, createPatient } from '../site/js/shockcore.js';
import { GRADES, solveCond } from '../site/js/diastcore.js';
import { CASES } from '../site/js/pericard.js';

const FILE = fileURLToPath(new URL('./arterial_targets.json', import.meta.url));

// Each definition: the params object in the source, and a run of its as-found state with overrides merged in.
const viaShock = (id) => (over) => {
  const sc = SHOCK_BY[id], keep = sc.params;
  sc.params = { ...keep, ...over };
  try { return createPatient(id).r; } finally { sc.params = keep; }
};
export const DEFS = [
  ...PRESETS.map((p) => ({ key: `preset:${p.id}`, params: p.params, run: (over) => simulate({ ...p.params, ...over }) })),
  ...['cardiogenic', 'lvoto', 'septicCM'].map((id) => ({ key: `shock:${id}`, params: SHOCK_BY[id].params, run: viaShock(id) })),
  ...GRADES.map((g) => ({ key: `grade:${g.key}`, params: g.params, run: (over) => solveCond({ ...g.params, ...over }, {}).r })),
  ...['constriction', 'restriction'].map((id) => ({ key: `pericard:${id}`, params: CASES[id].params, run: (over) => simulate({ ...CASES[id].params, ...over }) })),
];

export function shape(r) {
  const P = r.rec.Pao, n = P.length;
  let mean = 0, mx = -Infinity, mn = Infinity;
  for (const x of P) { mean += x / n; if (x > mx) mx = x; if (x < mn) mn = x; }
  return { sbp: mx, dbp: mn, share: (mean - mn) / (mx - mn) };
}
export function found(r) {
  const h = r.hemo, s = shape(r);
  return { map: h.MAP, co: h.CO, sbp: s.sbp, dbp: s.dbp, share: s.share, lap: h.LAP, rap: h.RAP, hr: r.eff.hr, sv: r.lv.SV, ef: r.lv.EF, pes: r.lv.Pes };
}

// Up to three unknowns with their targets, by Newton with a finite-difference Jacobian. svr sets MAP at the
// given flow, vStressed sets cardiac output, and lvEes sets the mean LA pressure: a pulse of another shape ends
// ejection at another pressure, so that the same stroke volume leaves another end-systolic volume unless Ees follows.
// A definition is fitted in the parameters it sets itself; what it leaves to NORMAL it inherits.
const UNK = [['svr', 'map', 0.01, 0.3, 1000], ['vStressed', 'co', 5, 150, 1], ['lvEes', 'lap', 0.01, 0.2, 1000]];   // key, its target, probe (relative; mL for volume), largest step, rounding
function linsolve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let k = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[k][c])) k = r;
    [M[c], M[k]] = [M[k], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let q = c; q <= n; q++) M[r][q] -= f * M[c][q]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
const TOL = { map: 0.02, co: 0.002, lap: 0.01 };
export function fit(def, target, over = {}, all = false, hold = []) {
  const base = { ...NORMAL, ...def.params, ...over };
  const U = UNK.filter(([k]) => (all || k in def.params) && !hold.includes(k));
  if (!U.length) return { out: found(def.run(over)) };
  let x = U.map(([k]) => base[k]);
  const put = (v) => Object.fromEntries(U.map(([k], i) => [k, v[i]]));
  const f = (v) => { const o = found(def.run({ ...over, ...put(v) })); return U.map(([, t]) => o[t] - target[t]); };
  let y = f(x);
  for (let it = 0; it < 14 && y.some((u, i) => Math.abs(u) > TOL[U[i][1]]); it++) {
    const J = U.map(() => []);
    U.forEach(([k, , h], c) => {
      const d = k === 'vStressed' ? h : x[c] * h, v = [...x]; v[c] += d;
      const a = f(v); for (let r = 0; r < U.length; r++) J[r][c] = (a[r] - y[r]) / d;
    });
    const dx = linsolve(J, y.map((u) => -u));
    const cap = Math.max(1, ...U.map(([k, , , lim], c) => Math.abs(dx[c]) / (k === 'vStressed' ? lim : lim * x[c])));
    x = x.map((u, c) => u + dx[c] / cap);
    y = f(x);
  }
  // the source holds svr and lvEes to three decimals and vStressed to the mL
  const r = put(x.map((u, c) => Math.round(u * U[c][4]) / U[c][4]));
  return { ...r, out: found(def.run({ ...over, ...r })) };
}

const fx = (v, d = 1) => v.toFixed(d);
const row = (key, t, o, extra = '') => console.log(key.padEnd(22),
  `${fx(t.sbp, 0)}/${fx(t.dbp, 0)}`.padEnd(8), fx(t.map).padStart(6), fx(t.co, 2), fx(t.share, 3), fx(t.lap).padStart(5), '|',
  `${fx(o.sbp, 0)}/${fx(o.dbp, 0)}`.padEnd(8), fx(o.map).padStart(6), fx(o.co, 2), fx(o.share, 3), fx(o.lap).padStart(5), fx(o.hr, 0).padStart(4), extra);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (mode === 'targets') {
    const out = {};
    for (const d of DEFS) out[d.key] = Object.fromEntries(Object.entries(found(d.run({}))).map(([k, v]) => [k, Math.round(v * 1e4) / 1e4]));
    writeFileSync(FILE, JSON.stringify(out, null, 1) + '\n');
    console.log(`wrote ${Object.keys(out).length} targets`);
  } else {
    const T = JSON.parse(readFileSync(FILE, 'utf8')), over = process.argv[3] ? JSON.parse(process.argv[3]) : {};
    const only = process.argv[4] ? process.argv[4].split(',') : null;
    console.log('definition             target: BP  MAP   CO   share  LAP | now: BP     MAP   CO   share  LAP   HR');
    const res = {};
    for (const d of DEFS) {
      if (only && !only.includes(d.key)) continue;
      const o = { ...(over['*'] || {}), ...(over[d.key] || {}) }, b0 = { ...NORMAL, ...d.params };
      // cSysX and zcAoX multiply the definition's own values
      if (o.cSysX) { if (o.cSys === undefined) o.cSys = Math.round(b0.cSys * o.cSysX * 100) / 100; delete o.cSysX; }
      if (o.zcAoX) { if (o.zcAo === undefined) o.zcAo = Math.round(b0.zcAo * o.zcAoX * 1000) / 1000; delete o.zcAoX; }
      // zcRule g: zcAo follows the compliance as zcN × (cN / cSys)^g, from the normal patient's pair
      if (o.zcRule !== undefined) { if (o.zcAo === undefined) o.zcAo = Math.round(o.zcN * Math.pow(o.cN / (o.cSys ?? b0.cSys), o.zcRule) * 1000) / 1000; delete o.zcRule; delete o.zcN; delete o.cN; }
      if (mode === 'fit') {
        const hold = (process.argv.find((a) => a.startsWith('--hold=')) || '--hold=').slice(7).split(',').filter(Boolean);
        const r = fit(d, T[d.key], o, process.argv.includes('--all'), hold), p = { ...NORMAL, ...d.params, ...o }, t = T[d.key];
        const got = Object.fromEntries(UNK.map(([k]) => k).filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
        res[d.key] = got;
        row(d.key, t, r.out, `C ${p.cSys} Zc ${p.zcAo} ${JSON.stringify(got).replace(/"/g, '')} EF ${fx(t.ef * 100, 0)}>${fx(r.out.ef * 100, 0)} Pes ${fx(t.pes, 0)}>${fx(r.out.pes, 0)} gm ${fx(Math.sqrt(r.out.sbp * r.out.dbp) - r.out.map)}`);
      } else row(d.key, T[d.key], found(d.run(o)));
    }
    if (mode === 'fit') console.log(JSON.stringify(res));
  }
}
