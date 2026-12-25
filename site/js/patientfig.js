// Positions are in cm from pressurecore.js. Rotate the backrest and upper body about the hip.
import { BODY, SITES } from './pressurecore.js';
import { svgEl } from './plot.js';

const SC = 1.55;                     // pixels per cm
const W = 440, H = 300;
const SKIN = 'url(#pl-skin)', GOWN = 'url(#pl-gown)', STEEL = 'url(#pl-steel)';
const INK = '#25323B', GOLD = '#FFE095', LEVEL = 'var(--mon-current)', MARK = 'var(--pf-gold)';

export function drawPatient(svg, { post, siteId, hTrans, hSite, label }) {
  svg.innerHTML = '';
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const el = (n, a, p = svg) => svgEl(n, a, p);
  const th = (post.angle * Math.PI) / 180, a = [Math.cos(th), -Math.sin(th)];     // unit vector along the torso toward the head
  const nrm = [a[1], -a[0]];                                                        // unit vector toward the front of the body
  const standing = post.standing;
  // hip joint on screen; the heart level and every height are measured from it
  const hx = standing ? 190 : 205, hy = 150;
  const P = (d, off = 0) => [hx + (a[0] * d + nrm[0] * off) * SC, hy + (a[1] * d + nrm[1] * off) * SC];   // along the torso (cm) and toward the front (cm)
  const heartY = hy - BODY.hipToHeart * Math.sin(th) * SC;
  const yOf = (hcm) => heartY - hcm * SC;                                                         // screen y of a height above the heart
  const group = (transform, parent) => el('g', { transform }, parent);
  const path = (p, d, fill, stroke = 'none', width = 1) => el('path', { d, fill, stroke, 'stroke-width': width }, p);
  const line = (p, d, stroke, width) => path(p, d, 'none', stroke, width);
  const rect = (p, x, y, width, height, rx, fill) => el('rect', { x, y, width, height, rx, fill }, p);
  const dot = (p, cx, cy, r, fill, stroke = 'none', width = 1) => el('circle', { cx, cy, r, fill, stroke, 'stroke-width': width }, p);
  const caption = (x, y, fill, text, anchor = 'start') => {
    el('text', { x, y, fill, 'text-anchor': anchor }).textContent = text;
  };
  const defs = el('defs', {});
  for (const [id, colors] of Object.entries({
    skin: ['#F4CCAC', '#DDA27E', '#AA6D56'], gown: ['#AACDDD', '#729DB9', '#3D6888'],
    steel: ['#7C9098', '#D0DADB', '#627780'], linen: ['#EFF0E9', '#C2D2D5', '#8EABB6'],
  })) {
    const g = el('linearGradient', { id: 'pl-' + id, x2: 1, y2: 0 }, defs);
    colors.forEach((c, i) => el('stop', { offset: i / 2, 'stop-color': c }, g));
  }
  const turn = 90 - post.angle, hip = `translate(${hx} ${hy})`;
  const trunk = `${hip} rotate(${turn})`;
  const ankle = standing ? [hx, hy + BODY.hipToAnkle * SC] : [hx - BODY.hipToAnkle * SC, hy];
  const floor = hy + (BODY.hipToAnkle + 9) * SC;
  line(svg, `M32 ${floor} H409`, '#3F4D50', 1.5);

  if (!standing) {
    // Both mattress panels and their frames meet at the hip. The strut follows the raised panel.
    const bed = group(hip);
    for (const x of [-132, 94]) {
      rect(bed, x - 4, 114, 8, 12, 2, STEEL);
      dot(bed, x, 127, 8, '#50616B', INK, 1.5);
      dot(bed, x, 127, 3, '#BDCACB');
    }
    rect(bed, -147, 108, 256, 10, 4, '#586F7B');
    rect(bed, -143, 108, 248, 2, 1, '#ABC0C9');
    line(bed, 'M-108 108 L30 42 M-68 42 L69 108', '#4D626C', 10);
    line(bed, 'M-108 106 L30 40 M-68 40 L69 106', '#9DB1B7', 3);
    dot(bed, -19, 75, 5, '#B1C1C6', INK, 1.5);
    rect(bed, -153, 35, 288, 10, 3, '#567489');
    rect(bed, -150, 35, 282, 2, 1, '#C6D6DA');
    const strut = P(53, -20);
    line(svg, `M${hx + 12} 190 L${strut}`, '#8398A1', 6);
    const pad = (g, len) => {
      rect(g, 18, -len, 14, len + 3, 4, 'url(#pl-linen)');
      rect(g, 32, -len, 5, len + 3, 2, '#849EA9');
      line(g, `M26 -3 V${6 - len}`, '#839DA9', .8);
    };
    pad(group('scale(-1 1) rotate(90)', bed), 150);
    path(bed, 'M-149 19 V11 Q-149 6 -140 6 Q-94 8 -88 11 Q-84 14 -67 12 Q-30 8 1 14 L3 19Z', '#D9E3E4');
    if (post.angle) path(bed, `M0 0 V32 A32 32 0 0 0 ${-32 * a[1]} ${32 * a[0]}Z`, '#A8BEC6');
    const back = group(trunk);
    pad(back, 136);
    path(back, 'M18 -131 Q1 -129 9 -112 Q16 -91 7 -78 Q9 -73 18 -74 Q21 -103 18 -131Z', 'url(#pl-linen)', '#D5E1E2');
    line(back, 'M12 -126 Q20 -104 12 -84', '#94AEB5', .9);
    dot(bed, 0, 35, 6, '#BAC9CE', INK, 1.3);
    dot(bed, 0, 35, 2.5, '#425A64');
    path(bed, 'M-156 39 V-19 Q-156 -25 -150 -25 H-146 V30 H-138 V39Z', '#829AA9', INK);
    rect(bed, -154, -24, 7, 32, 3, '#C0D0D3');
  }

  // Local coordinates are upright, with the face and toes to the left.
  const legs = group(`${hip} rotate(${standing ? 0 : 90})`);
  const shin = 'M-13 0 C-19 26 -9 49 -11 61 Q-13 69 -9 74 L-6 118 Q-7 122 -17 125 L-25 128 Q-30 129 -27 134 L5 134 Q10 133 7 125 C2 110 12 96 12 83 Q12 74 9 66 C12 51 19 18 16 0Z';
  path(group(`translate(${standing ? '-6 -1' : '-4 7'})`, legs), shin, '#995F4D', INK);
  path(legs, shin, SKIN, '#825748', .9);
  line(legs, 'M-9 63 Q-4 66 1 63 M-5 118 Q0 115 1 120 M-21 130 L-24 132', '#A46E55', .9);
  path(legs, 'M-17 -4 Q-21 17 -17 43 Q-1 48 15 43 Q20 20 17 -4Z', GOWN, '#405C70');
  line(legs, 'M-14 40 Q1 44 14 41 M9 11 L-10 33', '#C1D8E3', 1.2);

  const body = group(trunk);
  path(body, 'M-6 -94 Q-4 -82 -14 -78 L-6 -66 L14 -74 Q7 -81 10 -95Z', SKIN, '#9B6753', .8);
  path(body, 'M-12 -79 Q-2 -71 9 -81 C17 -79 21 -63 18 -45 Q14 -25 18 -12 Q20 11 13 14 L-17 12 Q-14 0 -18 -19 Q-14 -38 -20 -54 Q-22 -69 -12 -79Z', GOWN, '#3D5A70');
  line(body, 'M-12 -78 Q-2 -68 10 -80 M-16 -25 L-7 -18 M2 10 L13 -3', '#C1D8E2', 1.4);
  path(body, 'M-15 -9 Q-2 -6 16 -21 L10 -9 Q0 -3 -15 -9', '#4B7088');
  const head = group(`translate(0 ${-(BODY.hipToBrain + 1) * SC})`, body);
  path(head, 'M-13 -1 Q-16 -15 -3 -17 C11 -20 19 -7 14 5 Q11 12 5 12 L-4 17 Q-12 20 -12 14 L-14 12 L-13 10 L-14 9 L-14 6 L-17 5 Q-18 4 -13 -1Z', SKIN, '#9F6652', .8);
  path(head, 'M-13 -8 Q-16 -15 -8 -16 Q-4 -21 6 -18 Q18 -16 17 -2 Q16 9 9 12 L5 6 Q4 0 1 -1 L-1 -7 Q-8 -6 -10 -11Z', '#493B36', '#67554A');
  line(head, 'M-6 -15 Q6 -18 12 -9 M4 -6 L6 -3 M-13 10 L-10 10', '#876354', .9);
  path(head, 'M1 3 Q2 -2 5 1 Q7 4 2 7', '#DE9F79', '#9D654E', .8);
  line(head, 'M-12 -3 Q-10 -4 -8 -2 M-12 0 L-9 1', '#543C32', 1.1);

  // The wrist remains six cm anterior to the hip. Fingers rest along the thigh.
  path(body, 'M-8 -62 Q-10 -50 -6 -37 C-9 -25 -10 -17 -13 0 L-6 3 Q4 -19 7 -34 Q10 -49 9 -63Z', SKIN, '#925D49');
  path(body, 'M-10 -55 Q-15 -73 -3 -76 Q11 -80 13 -57 L13 -51 Q1 -48 -10 -51Z', GOWN, '#46677F');
  line(body, 'M-9 -54 Q1 -52 12 -54', '#D4E4EC', 1.2);
  line(body, 'M-5 -37 Q-1 -34 3 -35 M-11 -4 L-5 -3', '#AF7357', 1);
  const wrist = P(0, 6);
  const hand = group(`translate(${wrist}) rotate(${standing ? 0 : 90})`);
  path(hand, 'M-4 -2 L-6 7 L-9 12 Q-9 15 -4 11 L-3 19 Q-1 24 3 19 Q7 11 4 -1', SKIN, '#9E6954', .8);
  line(hand, 'M0 13 V19 M3 12 L2 18', '#A36B53', .65);

  const heart = P(BODY.hipToHeart, 2);
  const mk = {
    aorta: heart, ra: [heart[0] + 2, heart[1] + 4], brain: P(BODY.hipToBrain + 1, 0), radial: wrist,
    foot: [ankle[0] + (standing ? -2 : 0), ankle[1] + (standing ? -6 : -2)], footvein: [ankle[0] + (standing ? 0 : 4), ankle[1] + (standing ? -14 : 6)],
  };
  const organ = group(`translate(${heart}) rotate(${turn})`);
  path(organ, 'M-4 -2 Q-7 -10 -2 -10 L-2 -13 H0 V-10 L3 -11 L4 -8 Q6 -7 4 -3 L2 -4 Q2 -9 -1 -6 V-2Z', '#BC4843', '#823C3B', .9);
  path(organ, 'M-7 -9 L-7 0 L-3 1 L-4 -9Z M-1 0 Q-1 -7 7 -7 L8 -4 Q4 -4 3 0Z', '#598CB7', '#315169', .9);
  path(organ, 'M-4 -4 C-11 -4 -11 4 -6 7 Q-1 10 7 11 Q11 5 7 -1 Q4 -6 -1 -2Z', '#C75249', '#732E2B', 1);
  path(organ, 'M-8 0 Q-4 -5 2 0 L6 9 Q-7 6 -8 0', '#EF8270');
  line(organ, 'M-3 -2 Q2 0 5 7 M1 1 L-4 4 M2 2 L6 1', '#FFE0A8', .9);

  // Reserve the left margin for callouts. Only the standing foot uses the space below heart level.
  const vp = mk[siteId], foot = siteId === 'foot' || siteId === 'footvein';
  const ly = Math.min(103, heartY - 9), vy = standing && foot ? 224 : 29;
  const siteColor = SITES.find((s) => s.id === siteId).kind === 'arterial' ? 'var(--pf-art)' : 'var(--pf-vein)';
  const level = line(svg, `M10 ${heartY} H372`, LEVEL, 1.25);
  level.setAttribute('stroke-dasharray', '5 4');
  line(svg, `M10 ${ly + 5} V${heartY}`, LEVEL, 1.2);
  caption(10, ly, LEVEL, 'Level of the heart');
  const bend = foot ? (standing ? 'H145' : 'H167 V111') : 'H151';
  line(svg, `M10 ${vy + 6} ${bend} L${vp}`, siteColor, 1.1);
  caption(10, vy, 'var(--mon-text)', label);

  // Pressure cuff, fluid bag, drip chamber and flush tubing on the IV pole.
  const px = 372, ty = yOf(hTrans);
  rect(svg, px - 2, 9, 4, floor - 15, 2, STEEL);
  line(svg, 'M321 7 Q319 14 325 14 Q329 14 329 9 H372', 'var(--pf-metal)', 2.5);
  line(svg, `M349 ${floor - 4} L372 ${floor - 7} L395 ${floor - 4}`, 'var(--pf-metal)', 4);
  for (const x of [349, 395]) dot(svg, x, floor - 2, 3.4, '#9FACAF', INK);
  const bag = group('translate(324 14) scale(.88)');
  path(bag, 'M-14 8 L-2 0 H2 L14 8 V35 L3 40 H-3 L-14 35Z', '#DCE7E9', '#A4B5BD');
  rect(bag, -12, 13, 24, 21, 3, '#91C1D2');
  path(bag, 'M-16 7 H16 V35 H-16Z M-8 11 V31 H8 V11Z', '#547896', '#749EB3');
  line(bag, 'M3 16 H8 M5 21 H8 M3 26 H8', '#DAECEF', 1.2);
  line(bag, 'M-16 21 Q-22 21 -22 14', '#ABBEC4', 1.5);
  rect(bag, -25, 4, 6, 11, 3, '#7991A4');
  rect(bag, -3, 39, 6, 11, 2, '#DAE5E4');
  rect(bag, -2, 45, 4, 5, 1, '#76ADCC');
  const tube = (d, fluid) => {
    line(svg, d, '#324855', 3.7);
    line(svg, d, fluid, 2.1);
    line(svg, d, '#FFF', .55);
  };
  tube(`M324 58 C324 76 385 73 385 ${ty < 79 ? 55 : 79} V${ty} H378`, '#7DC6E6');
  const trans = group(`translate(${px} ${ty})`);
  rect(trans, -10, -11, 20, 22, 3, '#506F82');
  rect(trans, -9, -8, 18, 16, 3, '#E2EAEB');
  line(trans, 'M-28 0 H-6 M-20 0 V-9 M6 0 H11', '#BCCFD6', 4);
  rect(trans, -24, -12, 8, 5, 1, '#629EC8');
  dot(trans, -20, 0, 4, '#ECF0EA', '#608198');
  line(trans, 'M-24 2 L-17 -2', '#B5483D', 2.4);
  dot(trans, 0, 0, 4.2, '#2D668D');
  dot(trans, 0, 0, 1.9, '#A7D7E6');
  // Take the line over the supine face or below the legs. Keep the last bend clear of the cuff.
  const [vx, vySite] = vp;
  const near = post.angle === 0 && siteId === 'brain', over = post.angle === 0 && !foot && !near;
  const bendY = over ? 92 : Math.min(277, vySite + 46);
  const loopY = over ? 115 : !standing && foot ? 182 : Math.min(273, Math.max(82, ty + 19));
  const controlY = loopY + Math.max(-28, Math.min(28, (loopY - ty) / 2));
  if (near) tube(`M${vp} C${vx + 8} ${ty + 26} 324 ${ty + 26} 328 ${ty + 12} S334 ${ty} 344 ${ty}`, GOLD);   // the head is beside the pole
  else tube(`M${vp} C${vx + 20} ${bendY} 320 ${controlY} 330 ${loopY} S${ty < 75 ? 340 : 327} ${ty} 344 ${ty}`, GOLD);
  for (const s of SITES) {
    if (s.id === siteId) continue;
    dot(svg, ...mk[s.id], 2.2, INK, s.kind === 'arterial' ? '#F89885' : '#8AC9F2', 1.3);
  }
  dot(svg, ...vp, 5.1, '#F9F7F0', INK, 1.3);
  dot(svg, ...vp, 3.6, INK, siteColor, 2);

  // The dimension uses the model heights, independent of the anatomical offsets of the site symbols.
  const bx = 396, y1 = yOf(hSite), y2 = ty;
  if (Math.abs(y1 - y2) > 3) {
    const measure = line(svg, `M${bx} ${y1} V${y2}`, MARK, 1.5);
    measure.setAttribute('stroke-dasharray', '3 3');
    line(svg, `M392 ${y1} H400 M392 ${y2} H400`, MARK, 1.5);
    const mid = (y1 + y2) / 2;
    caption(419, mid - 2, MARK, Math.abs(hSite - hTrans).toFixed(0), 'middle');
    caption(419, mid + 15, MARK, 'cm', 'middle');
  }
}
