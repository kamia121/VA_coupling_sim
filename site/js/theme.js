// Canvas colors are read from the CSS tokens, so canvases follow the theme like the SVG plots do.
const seen = new Map();
if (typeof document !== 'undefined') document.addEventListener?.('themechange', () => seen.clear());

export function tok(name) {
  let v = seen.get(name);
  if (v === undefined) {
    v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    seen.set(name, v);
  }
  return v;
}
