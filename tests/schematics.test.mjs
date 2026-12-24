// Run with node tests/schematics.test.mjs. Sample the paths the figures actually emit.
import assert from 'node:assert/strict';
import { drawHeart, _pac } from '../site/js/pacsim.js';
import { drawPatient } from '../site/js/patientfig.js';
import { BODY, POSTURES, SITES, siteHeight, transducerHeight } from '../site/js/pressurecore.js';

const node = tag => ({
  tag, kids: [], setAttribute(k, v) { this[k] = v; }, appendChild(c) { this.kids.push(c); },
});
const heart = {}, views = ['lvot', 'tr', 'tap', 'rv'].map(view => ({ dataset: { view } }));
globalThis.window = { matchMedia: () => ({ matches: false }) };
globalThis.document = {
  createElementNS: (_, tag) => node(tag), querySelector: s => s === '#pac-heart' ? heart : {},
  querySelectorAll: () => views,
};

// Flatten the absolute line and cubic commands used for the lumens and shaft.
function sample(d) {
  const pts = [];
  for (const [, op, args] of d.matchAll(/([A-Z])([^A-Z]*)/g)) {
    const p = args.trim().split(/[ ,]+/).map(Number);
    if (op === 'M' || op === 'L') pts.push(p);
    else if (op === 'C') {
      const start = pts.at(-1);
      for (let i = 1; i <= 100; i++) {
        const t = i / 100, u = 1 - t;
        pts.push(start.map((v, j) => u ** 3 * v + 3 * u * u * t * p[j] + 3 * u * t * t * p[j + 2] + t ** 3 * p[j + 4]));
      }
    } else assert.equal(op, 'Z');
  }
  return pts;
}
function inside(poly, x, y) {
  let hit = false, [a, b] = poly.at(-1);
  for (const [c, d] of poly) {
    if ((b > y) !== (d > y) && x < a + (y - b) * (c - a) / (d - b)) hit = !hit;
    [a, b] = [c, d];
  }
  return hit;
}
for (const pos of ['ra', 'rv', 'pa', 'wedge', 'all']) {
  const all = pos === 'all', wedge = all || pos === 'wedge';
  Object.assign(_pac.st, { view: all ? 'all' : 'tip', pos: all ? 'ra' : pos });
  drawHeart();
  const svg = heart.innerHTML;
  const lumens = [...svg.matchAll(/id="pac-(?:lumen|rpa)"[^>]* d="([^"]+)"/g)].map(m => sample(m[1]));
  const shafts = [...svg.matchAll(/class="cath" d="([^"]+)"/g)].map(m => sample(m[1]));
  const tips = [...svg.matchAll(/class="port" cx="(\d+)" cy="(\d+)"/g)].map(m => m.slice(1).map(Number));
  assert.equal(lumens.length, 2);
  assert.equal(shafts.length, wedge ? 2 : 1);
  assert.equal(tips.length, all ? 4 : 1);
  assert.equal((svg.match(/class="balloon"[^>]*ry="5.7"/g) || []).length, wedge ? 1 : 0);
  if (wedge) {
    assert.deepEqual(shafts[1].at(-1), shafts[0][0]);
    assert.ok(tips[0][0] < 28 - 8);  // distal to the inflated balloon in the patient's right PA
  }
  assert.deepEqual(shafts[0].at(-1), tips[0]);
  // Check both sides of the shaft as well as its center. The lumens join at the PA bifurcation.
  for (const [x, y] of shafts.flat()) {
    for (const [dx, dy] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
      assert.ok(lumens.some(poly => inside(poly, x + dx, y + dy)), `${pos}: shaft outside lumen at ${x},${y}`);
    }
  }
  for (const [, x, y, name] of svg.matchAll(/<text x="(\d+)" y="(\d+)">([A-Z]+)</g)) {
    for (const [u, v] of shafts.flat()) {
      assert.ok(Math.abs(u - x) > 5 * name.length + 2 || v < y - 13 || v > +y + 4, `shaft crosses ${name}`);
    }
  }
}
console.log('ok  PA catheter paths and distal ports');

const { drawViews } = await import('../site/js/echo.js');
drawViews();
const before = views.map(v => v.innerHTML);
drawViews();
assert.deepEqual(views.map(v => v.innerHTML), before);
for (const [i, point] of [[0, [132, 124]], [1, [99, 124]], [2, [77, 124]]]) {
  const [, x, y] = before[i].match(/<line x1="132" y1="14" x2="(\d+)" y2="(\d+)"/).map(Number);
  assert.equal(132 + (x - 132) * (point[1] - 14) / (y - 14), point[0]);
}
assert.ok(!before[3].includes('class="vc"'));
for (const svg of before) {
  const [[x1, y1], [x2, y2]] = sample(svg.match(/class="probe-arrow" d="([^"]+)"/)[1]);
  assert.ok(x2 > x1 && y2 - y1 === x2 - x1, 'Apical index marker points down and right at 4:30');
}
console.log('ok  Reproducible echo views and cursor alignment');

for (const post of POSTURES) for (const { id, label } of SITES) {
  const angle = post.angle * Math.PI / 180, sin = Math.sin(angle), cos = Math.cos(angle);
  const hSite = siteHeight(id, post), heartY = 150 - BODY.hipToHeart * sin * 1.55;
  const ankle = 150 + (post.standing ? BODY.hipToAnkle * 1.55 : 0);
  const markerY = {
    aorta: heartY - 3.1 * cos, ra: heartY - 3.1 * cos + 4, radial: 150 - 9.3 * cos,
    brain: 150 - (BODY.hipToBrain + 1) * sin * 1.55,
    foot: ankle - (post.standing ? 6 : 2), footvein: ankle + (post.standing ? -14 : 6),
  };
  const heights = ['axis', 'bed', 'site'].map(mode => transducerHeight(mode, post, id));
  for (let h = -40; h <= 40; h++) heights.push(h);
  for (const hTrans of heights) {
    const svg = node('svg');
    drawPatient(svg, { post, siteId: id, hSite, hTrans, label });
    const ty = heartY - hTrans * 1.55, sy = heartY - hSite * 1.55;
    const marker = svg.kids.findLast(e => e.tag === 'circle');
    assert.ok(Math.abs(marker.cy - markerY[id]) < 1e-9, `${post.id} ${id} marker height`);
    assert.ok(svg.kids.some(e => e.transform === `translate(372 ${ty})`));
    const [level, measure] = svg.kids.filter(e => e['stroke-dasharray']);
    assert.equal(level.d, `M10 ${heartY} H372`);
    if (Math.abs(sy - ty) > 3) assert.equal(measure.d, `M396 ${sy} V${ty}`);
    else assert.equal(measure, undefined);
    const [axis, vessel] = svg.kids.filter(e => e.tag === 'text');
    assert.equal(vessel.textContent, label);
    assert.ok(Math.abs(vessel.y - axis.y) > 20);
  }
}
console.log('ok  Pressure levels and label separation for every posture, site and transducer setting');
