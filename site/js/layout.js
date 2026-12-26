// Shared header, footer, theme toggle and citation rendering for every page.
import { REF_INDEX, REFS } from './refs.js';

const PAGES = [
  ['index.html', 'Overview'],
  ['learn.html', 'Concepts'],
  ['guide.html', 'Guided practice'],
  ['advanced.html', 'Advanced'],
  ['interfaces.html', 'Interfaces'],
  ['simulator.html', 'Simulator'],
  ['shock.html', 'Shock lab'],
  ['diastolic.html', 'Diastolic lab'],
  ['icu.html', 'ICU diastology'],
  ['scenarios.html', 'Scenarios'],
  ['echo.html', 'Echo lab'],
  ['pac.html', 'PA catheter'],
  ['pressure.html', 'Pressure lab'],
  ['pericard.html', 'Pericardial lab'],
  ['references.html', 'References'],
];

function store(k, v) {
  try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; }
  return null;
}

function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  else document.documentElement.removeAttribute('data-theme');
}

function currentTheme() {
  const set = document.documentElement.getAttribute('data-theme');
  if (set) return set;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function refText(r) {
  const authors = r.authors.endsWith('.') ? r.authors : `${r.authors}.`;
  return `${authors} ${r.title}. ${r.journal} ${r.year};${r.volume}:${r.pages}.`;
}

function header() {
  const here = location.pathname.split('/').pop() || 'index.html';
  const cur = here === 'diastolic-sim.html' ? 'diastolic.html' : here;   // the simulator belongs to the Diastolic lab entry
  const h = document.createElement('header');
  h.className = 'site-header';
  h.innerHTML = `<div class="inner">
    <a class="brand" href="index.html">
      <span class="brand-row">
        <span class="brand-text">Hemodynamic Simulators</span>
        <svg class="wordmark-pv" width="46" height="20" viewBox="0 0 46 20" aria-hidden="true">
          <line x1="0" y1="18" x2="46" y2="18" stroke="var(--rule)" stroke-width="1" />
          <path d="M 8 15 C 12 15, 22 14, 34 11 C 36 8, 37 5, 34 4 C 26 4, 15 6, 10 10 C 8 12, 7 14, 8 15 Z" fill="none" stroke="var(--trace-paw)" stroke-width="1.5" stroke-linejoin="round" />
        </svg>
      </span>
      <small>Simulation and tutorial · LV and RV</small>
    </a>
    <nav class="nav" aria-label="Main">${PAGES.map(([href, label]) =>
      `<a href="${href}"${href === cur ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    <button class="theme-btn" type="button" aria-label="Toggle light or dark theme"></button>
  </div>`;
  document.body.prepend(h);
  const btn = h.querySelector('.theme-btn');
  const label = () => { btn.textContent = currentTheme() === 'dark' ? 'Light' : 'Dark'; };
  btn.addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next); store('vac-theme', next); changed();
  });
  const changed = () => { label(); document.dispatchEvent(new CustomEvent('themechange')); };
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!document.documentElement.hasAttribute('data-theme')) changed();
  });
  window.addEventListener('storage', (e) => {      // the simulator is often open in a second window
    if (e.key === 'vac-theme') { applyTheme(e.newValue); changed(); }
  });
  label();
}

function footer() {
  const f = document.createElement('footer');
  f.className = 'site-footer';
  f.innerHTML = `<div class="inner">
    Educational model for teaching only. It does not use patient data and does not make diagnostic or treatment recommendations.
    Simulated values come from a lumped time-varying elastance model, described under <a href="learn.html#model">model assumptions</a>, with sources listed under
    <a href="references.html">references</a>.
  </div>`;
  document.body.append(f);
}

// <cite data-ref="key1,key2"></cite>  →  superscript numbers local to this page.
function citations() {
  const order = [];
  document.querySelectorAll('cite[data-ref]').forEach((c) => {
    const keys = c.dataset.ref.split(',').map((s) => s.trim());
    const nums = keys.map((k) => {
      if (!REF_INDEX[k]) { console.error('Unknown reference key', k); return '?'; }
      if (!order.includes(k)) order.push(k);
      return order.indexOf(k) + 1;
    });
    const sup = document.createElement('sup');
    sup.className = 'cite';
    sup.innerHTML = nums.map((n, i) => `<a href="#ref-${keys[i]}" title="${REF_INDEX[keys[i]] ? refText(REF_INDEX[keys[i]]).replace(/"/g, '&quot;') : ''}">${n}</a>`).join(',');
    c.replaceWith(sup);
  });
  const box = document.getElementById('page-refs');
  if (box && order.length) {
    box.className = 'page-refs';
    box.innerHTML = `<h2>References cited on this page</h2><ol>${order.map((k) => {
      const r = REF_INDEX[k];
      return `<li id="ref-${k}">${refText(r)} <a href="https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/">PMID ${r.pmid}</a>${r.doi ? ` · <a href="https://doi.org/${r.doi}">doi</a>` : ''}</li>`;
    }).join('')}</ol>`;
  }
}

export function initLayout() {
  applyTheme(store('vac-theme'));
  header();
  footer();
  citations();
}

export { REFS };
