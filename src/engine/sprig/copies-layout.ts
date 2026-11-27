/**
 * Where 2–4 sprig copies go on one plate (Gary 2026-11-27,
 * local-docs/sprig-copies-plan.md): rows (or columns) of copies, every order
 * and every way of splitting them into rows tried, the smallest that fits.
 * All sizes are PRINTED mm. At most 4! × 8 × 2 = 384 arrangements, so cheap.
 */

export interface CopiesLayout {
  /** Centre of each copy, in copy order, printed mm (the box centred on 0, +y up the screen). */
  centres: [number, number][];
  /** The copies' overall extent, printed mm. */
  w: number;
  l: number;
}

function permutations(n: number): number[][] {
  if (n <= 1) return [[0]];
  const out: number[][] = [];
  for (const rest of permutations(n - 1)) {
    for (let k = 0; k <= rest.length; k++) out.push([...rest.slice(0, k), n - 1, ...rest.slice(k)]);
  }
  // Copy order first, so a tie keeps reading 1, 2, 3, 4.
  return out.sort((a, b) => a.join().localeCompare(b.join()));
}

/** Every way to split n items, in order, into rows: [2, 1] = 2 then 1. */
function rowSplits(n: number): number[][] {
  if (n === 0) return [[]];
  const out: number[][] = [];
  for (let k = n; k >= 1; k--) for (const rest of rowSplits(n - k)) out.push([k, ...rest]);
  return out;
}

/** One arrangement: `order` split into rows of `split`, laid across (rows) or down (columns). */
function arrange(sizes: [number, number][], order: number[], split: number[], gap: number, columns: boolean): CopiesLayout {
  // Work in "along" (a row's direction) and "across" (rows stacked).
  const along = (i: number) => (columns ? sizes[i][1] : sizes[i][0]);
  const across = (i: number) => (columns ? sizes[i][0] : sizes[i][1]);
  const rows: number[][] = [];
  let k = 0;
  for (const n of split) { rows.push(order.slice(k, k + n)); k += n; }
  const rowLen = rows.map((r) => r.reduce((s, i) => s + along(i), 0) + gap * (r.length - 1));
  const rowDepth = rows.map((r) => Math.max(...r.map(across)));
  const A = Math.max(...rowLen);
  const B = rowDepth.reduce((s, d) => s + d, 0) + gap * (rows.length - 1);
  const pos: [number, number][] = sizes.map(() => [0, 0]);
  let c = B / 2; // first row at the top (rows) / at the left (columns)
  rows.forEach((r, ri) => {
    const mid = c - rowDepth[ri] / 2;
    let a = -rowLen[ri] / 2;
    for (const i of r) {
      const centreAlong = a + along(i) / 2;
      pos[i] = columns ? [-mid, -centreAlong] : [centreAlong, mid];
      a += along(i) + gap;
    }
    c -= rowDepth[ri] + gap;
  });
  return columns ? { centres: pos, w: B, l: A } : { centres: pos, w: A, l: B };
}

/**
 * The most compact arrangement of copies of `sizes` (w × l each) with `gap`
 * between them: the shortest longest side, then the least area. With a box
 * (`cavW` × `cavL`, `margin` to the walls) only arrangements that FIT it
 * count, unless none does.
 */
export function layoutCopies(sizes: [number, number][], gap: number, box?: { cavW: number; cavL: number; margin: number }): CopiesLayout & { fits: boolean } {
  const fitsBox = (L: CopiesLayout) => !box
    || (L.w + 2 * box.margin <= box.cavW + 1e-6 && L.l + 2 * box.margin <= box.cavL + 1e-6);
  let best: (CopiesLayout & { fits: boolean }) | null = null;
  for (const order of permutations(sizes.length)) {
    for (const split of rowSplits(sizes.length)) {
      for (const columns of [false, true]) {
        // A single row laid down is the same as one copy per row across.
        const L = arrange(sizes, order, split, gap, columns);
        const fits = fitsBox(L);
        // Most compact first (the longest side — what decides the box), then area.
        const side = Math.max(L.w, L.l), bestSide = best ? Math.max(best.w, best.l) : Infinity;
        if (!best
          || (fits && !best.fits)
          || (fits === best.fits && (side < bestSide - 1e-6
            || (Math.abs(side - bestSide) <= 1e-6 && L.w * L.l < best.w * best.l - 1e-6)))) best = { ...L, fits };
      }
    }
  }
  return best!;
}
