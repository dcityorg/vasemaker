/**
 * Sprig copies (Gary 2026-11-27, local-docs/sprig-copies-plan.md): 1–4
 * versions of one drawing on one plate, each with its own settings.
 *  A. one copy is byte-identical to the old single path;
 *  B. four copies of different sizes and heights: the plate is ONE closed
 *     solid (plus its seal ridges); a ray down each copy's centre finds THAT
 *     copy's height; copies keep Copy Gap apart and Plaster Margin from the
 *     walls; CONTROL: a bigger gap spreads them further;
 *  C. layout: four equal squares go 2 × 2, copy 1 top left; the smallest
 *     standard box is picked for the copies;
 *  D. the store: new copies duplicate the selected one; edits and Reset change
 *     only the selected copy; shared settings reach all; undo from another
 *     copy selects the copy it changed; lowering Copies drops the last; an old
 *     file is one copy, a saved one round-trips; a mark is always one copy.
 * Run: npx tsx --tsconfig tsconfig.json tests/checks/verify-sprig-copies.ts
 */
import { generateSprigMold, smallestFitSizes } from '@/engine/sprig/sprig-generator';
import { layoutCopies } from '@/engine/sprig/copies-layout';
import { DEFAULT_SPRIG_PARAMETERS, mergeSprigParameters, copyParams, withCopyCount, type SprigParameters } from '@/engine/sprig/sprig-types';
import type { SprigSource } from '@/engine/sprig/relief';
import { buildPlateRidges } from '@/engine/handle/mold-parts';
import { signedVolume } from '@/engine/handle/mesh3';
import { generateSTL } from '@/engine/stl-export';
import type { VaseMesh } from '@/engine/types';
import { sprigDesign, asMark, selectedParams } from '@/store/sprig-store';

let failures = 0;
const check = (c: boolean, m: string) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) failures++; };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Grayscale, 255 = white background (verify-sprig's helper). */
function image(w: number, h: number, ink: (x: number, y: number) => number): SprigSource {
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = Math.round(255 * (1 - ink(x + 0.5, y + 0.5)));
  return { pixels: px, width: w, height: h };
}
// A square with a white border, so each copy's outline is the drawing's, not the image's edge.
const square = image(200, 200, (x, y) => (x > 10 && x < 190 && y > 10 && y < 190 ? 1 : 0));

/** Closed, consistently wound, outward (verify-sprig's test). */
function closed(mesh: VaseMesh): boolean {
  const map = new Map<string, number>();
  const remap = new Array<number>(mesh.vertexCount);
  for (let i = 0; i < mesh.vertexCount; i++) {
    const k = `${mesh.positions[i * 3].toFixed(4)},${mesh.positions[i * 3 + 1].toFixed(4)},${mesh.positions[i * 3 + 2].toFixed(4)}`;
    const seen = map.get(k);
    if (seen === undefined) { map.set(k, i); remap[i] = i; } else remap[i] = seen;
  }
  const edges = new Map<string, number>();
  for (let f = 0; f < mesh.triangleCount; f++) {
    const a = remap[mesh.indices[f * 3]], b = remap[mesh.indices[f * 3 + 1]], c = remap[mesh.indices[f * 3 + 2]];
    if (a === b || b === c || a === c) return false;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p},${q}`, (edges.get(`${p},${q}`) ?? 0) + 1);
  }
  for (const [k, n] of edges) {
    const [p, q] = k.split(',');
    if (n !== 1 || !edges.has(`${q},${p}`)) return false;
  }
  return signedVolume(mesh) > 0;
}

/** Highest point of the mesh straight above (x, y) — a vertical ray. */
function topAt(mesh: VaseMesh, x: number, y: number): number {
  const P = mesh.positions, I = mesh.indices;
  let best = -Infinity;
  for (let f = 0; f < mesh.triangleCount; f++) {
    const a = I[f * 3] * 3, b = I[f * 3 + 1] * 3, c = I[f * 3 + 2] * 3;
    const x1 = P[a], y1 = P[a + 1], x2 = P[b], y2 = P[b + 1], x3 = P[c], y3 = P[c + 1];
    const d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
    if (Math.abs(d) < 1e-12) continue;
    const l1 = ((y2 - y3) * (x - x3) + (x3 - x2) * (y - y3)) / d;
    const l2 = ((y3 - y1) * (x - x3) + (x1 - x3) * (y - y3)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
    best = Math.max(best, l1 * P[a + 2] + l2 * P[b + 2] + l3 * P[c + 2]);
  }
  return best;
}

const base: SprigParameters = { ...DEFAULT_SPRIG_PARAMETERS, heightMode: 'flat', edgeSoftness: 0.5, width: 20, length: 20, svgAspect: 1, resolution: 0.4 };

// ── A ──
console.log('A. one copy = the old single path');
{
  const a = generateSprigMold(base, square);
  const b = generateSprigMold(base, square, null, { copies: [{ params: base, source: square, text: null }] });
  const same = Buffer.from(generateSTL(a.plate)).equals(Buffer.from(generateSTL(b.plate)));
  check(same, 'Copies = 1: plate STL byte-identical with and without the copies path');
  check(a.copyReliefs.length === 1 && a.copyCentres[0][0] === 0 && a.copyCentres[0][1] === 0, 'one copy sits at the centre');
}

// ── B ──
console.log('\nB. four copies: one solid, each its own height, gaps kept');
{
  let p = withCopyCount({ ...base, moldSize: 's140' }, 4, 0);
  const own: Partial<SprigParameters>[] = [
    { width: 20, length: 20, maxHeight: 2 },
    { width: 30, length: 30, maxHeight: 3 },
    { width: 15, length: 15, maxHeight: 4 },
    { width: 25, length: 25, maxHeight: 5 },
  ];
  p = { ...p, ...own[0], copies: p.copies.map((c, i) => ({ ...c, ...own[i + 1] })) };
  const copies = [0, 1, 2, 3].map((i) => ({ params: copyParams(p, i), source: square, text: null }));
  const m = generateSprigMold(p, square, null, { copies });
  const S = 1 + p.shrinkPercent / 100;
  const ridges = buildPlateRidges(m.layout);
  const reliefOnly: VaseMesh = { ...m.plate, triangleCount: m.plate.triangleCount - ridges.reduce((t, r) => t + r.triangleCount, 0) };
  // The relief plate comes first in the merged mesh; its triangles alone must close.
  check(closed({ ...reliefOnly, indices: m.plate.indices.subarray(0, reliefOnly.triangleCount * 3) }), 'the relief plate with 4 copies is one closed, outward solid');
  check(m.copyReliefs.length === 4 && m.fits, `4 copies built and they fit 140×140 (${m.masterW.toFixed(1)} × ${m.masterL.toFixed(1)} mm printed)`);
  m.copyCentres.forEach(([x, y], i) => {
    const h = topAt(m.plate, x, y);
    const want = (own[i].maxHeight as number) * S;
    check(Math.abs(h - want) < 0.05, `copy ${i + 1}: ray at its centre finds ${h.toFixed(2)} mm, its own Max Height × shrink ${want.toFixed(2)}`);
  });
  // Footprints (printed) never closer than Copy Gap (less the half-cell snap), nor nearer the wall than Plaster Margin.
  const fp = m.copyReliefs.map((r, i) => ({ x: m.copyCentres[i][0], y: m.copyCentres[i][1], w: r.footW * S, l: r.footL * S }));
  let minGap = Infinity, minWall = Infinity;
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      const gx = Math.abs(fp[i].x - fp[j].x) - (fp[i].w + fp[j].w) / 2;
      const gy = Math.abs(fp[i].y - fp[j].y) - (fp[i].l + fp[j].l) / 2;
      minGap = Math.min(minGap, Math.max(gx, gy));
    }
    minWall = Math.min(minWall, m.box.cavW / 2 - (Math.abs(fp[i].x) + fp[i].w / 2), m.box.cavL / 2 - (Math.abs(fp[i].y) + fp[i].l / 2));
  }
  check(minGap >= p.copyGap - 1e-6, `copies at least Copy Gap ${p.copyGap} mm apart (closest ${minGap.toFixed(2)})`);
  check(minWall >= p.plasterMargin - 1e-6, `copies at least Plaster Margin ${p.plasterMargin} mm from the walls (closest ${minWall.toFixed(2)})`);
  // Ray between the copies: bare plate.
  const mid = topAt(m.plate, (fp[0].x + fp[1].x) / 2, (fp[0].y + fp[1].y) / 2);
  check(Math.abs(mid) < 1e-6, `between copies 1 and 2 a ray finds the bare plate top (${mid.toFixed(3)})`);
  const wide = generateSprigMold({ ...p, copyGap: 10 }, square, null, { copies });
  check(wide.masterW * wide.masterL > m.masterW * m.masterL, `CONTROL: Copy Gap 10 spreads them (${wide.masterW.toFixed(0)} × ${wide.masterL.toFixed(0)} vs ${m.masterW.toFixed(0)} × ${m.masterL.toFixed(0)})`);
  const small = generateSprigMold({ ...p, moldSize: 's60' }, square, null, { copies });
  check(!small.fits && small.notes.some((n) => n.kind === 'fit' && n.text.includes('copies')), 'CONTROL: in 60×60 they do not fit, and the warning says so');
}

// ── C ──
console.log('\nC. layout');
{
  const L = layoutCopies([[20, 20], [20, 20], [20, 20], [20, 20]], 5);
  check(Math.abs(L.w - 45) < 1e-9 && Math.abs(L.l - 45) < 1e-9, `four 20 mm squares go 2 × 2 (${L.w} × ${L.l})`);
  check(L.centres[0][0] < 0 && L.centres[0][1] > 0 && L.centres[1][0] > 0 && L.centres[1][1] > 0, 'copy 1 top left, copy 2 top right');
  // 2 × 40 mm at 12 % shrink with 5 mm between: 44.8·2 + 5 = 94.6 wide, + 2·8 → 110.6: 120×120.
  check(smallestFitSizes([[44.8, 44.8], [44.8, 44.8]], 5, 8) === 's120', 'two 40 mm copies (44.8 printed) pick 120×120');
  check(smallestFitSizes([[28, 28], [28, 28], [28, 28], [28, 28]], 5, 8) === 's80', 'four 25 mm copies (28 printed) pick 80×80');
  check(smallestFitSizes([[30, 30], [30, 30], [30, 30]], 5, 8) === 's100', 'three 30 mm copies pick 100×100 (2 on top, 1 below)');
  // In the Long box only a row fits, and the layout finds it.
  const row = layoutCopies([[30, 30], [30, 30], [30, 30]], 5, { cavW: 160, cavL: 60, margin: 8 });
  check(row.fits && Math.abs(row.w - 100) < 1e-9 && Math.abs(row.l - 30) < 1e-9, `in Long 160×60 three 30 mm copies go in a row (${row.w} × ${row.l})`);
}

// ── D ──
console.log('\nD. the store');
(async () => {
  const st = sprigDesign.useStore;
  const g = () => st.getState();
  g().setParams({ maxHeight: 3.3 }); await wait(400);
  g().setCopyCount(3); await wait(400);
  check(g().params.copyCount === 3 && g().params.copies.length === 2, 'Copies 3: two more copies');
  check(copyParams(g().params, 2).maxHeight === 3.3, 'a new copy is a duplicate of the selected one');
  g().selectCopy(1);
  g().setParam('maxHeight', 5.5); await wait(400);
  check(copyParams(g().params, 1).maxHeight === 5.5 && g().params.maxHeight === 3.3 && copyParams(g().params, 2).maxHeight === 3.3, 'an edit on copy 2 changes copy 2 only');
  check(selectedParams(g()).maxHeight === 5.5, 'the sidebar view is copy 2');
  g().setParam('shrinkPercent', 10); await wait(400);
  check([0, 1, 2].every((i) => copyParams(g().params, i).shrinkPercent === 10), 'a shared setting (Shrink) set from copy 2 reaches every copy');
  g().selectCopy(0);
  g().undo();
  check(g().selected === 0 && g().params.shrinkPercent !== 10, 'undo of a shared setting (Shrink) stays on the selected copy');
  g().undo();
  check(g().selected === 1 && copyParams(g().params, 1).maxHeight === 3.3, 'next undo, from copy 1: copy 2 height back, and copy 2 selected');
  g().redo();
  g().setParam('roundness', 7); await wait(400);
  g().reset();
  const c2 = copyParams(g().params, 1);
  check(c2.maxHeight === DEFAULT_SPRIG_PARAMETERS.maxHeight && c2.roundness === DEFAULT_SPRIG_PARAMETERS.roundness, 'Reset on copy 2 resets copy 2');
  check(g().params.maxHeight === 3.3 && g().params.copyCount === 3, 'Reset on copy 2 leaves copy 1 and the copies alone');
  g().setCopyCount(2); await wait(400);
  check(g().params.copyCount === 2 && g().params.copies.length === 1 && g().selected === 1, 'Copies 2: the last copy goes, copy 2 still selected');
  const saved = JSON.parse(JSON.stringify(g().params));
  const back = mergeSprigParameters(saved);
  check(back.copyCount === 2 && copyParams(back, 1).maxHeight === copyParams(g().params, 1).maxHeight && back.maxHeight === 3.3, 'a saved design with copies round-trips');
  const old = mergeSprigParameters({ ...DEFAULT_SPRIG_PARAMETERS, copyCount: undefined, copies: undefined, copyGap: undefined });
  check(old.copyCount === 1 && old.copies.length === 0, 'an old file (no copies) loads as one copy');
  const bad = mergeSprigParameters({ ...saved, copyCount: 9, copies: [{ maxHeight: 'x' }] });
  check(bad.copyCount === 4 && bad.copies.length === 3 && typeof bad.copies[0].maxHeight === 'number', 'a bad file: Copies clamped to 4, a wrong-typed copy setting falls back');
  check(asMark(g().params).copyCount === 1 && asMark(g().params).copies.length === 0, 'a sprig with copies loaded as a mark is one mark');
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
  process.exit(failures ? 1 : 0);
})();
