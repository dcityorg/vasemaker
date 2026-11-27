/**
 * Hook connecting the sprig store to the sprig mold generator. The drawing is
 * rasterized (SVG) or decoded and prepared (picture) asynchronously; until the
 * current one is ready
 * the previous drawing's meshes stay on screen rather than flashing empty.
 *
 * Copies (2–4, Gary 2026-11-27): each copy's image, text and relief are
 * prepared and built on their own and kept, so editing copy 2 rebuilds only
 * copy 2; the plate is then laid out and pasted from all of them.
 */

import { useMemo } from 'react';
import { useSprigDesign } from '@/components/sprig/sprig-design-context';
import { generateSprigMold, type SprigMoldMeshes } from '@/engine/sprig/sprig-generator';
import { buildRelief, type ReliefField, type SprigSource, type TextLayer } from '@/engine/sprig/relief';
import { copyParams, sprigFootprint, type SprigParameters } from '@/engine/sprig/sprig-types';
import { useSprigInputs } from './use-sprig-inputs';

export interface SprigMeshState {
  meshes: SprigMoldMeshes | null;
  /** Set when the drawing cannot be drawn, or draws nothing. */
  error: string | null;
  /** The prepared image the relief is built from (the picture preview shows
   *  it) — the selected copy's. */
  source: SprigSource | null;
  /** Rendered text size, finished mm (null = no text), for the mold-size
   *  checks — the selected copy's. */
  textSize: { w: number; h: number } | null;
}

/** Border of plate shown round a mark, mm. */
const MARK_PLATE_BORDER = 3;

/**
 * The Mark tab shows the mark itself, not a mold: finished size (no Shrink — the
 * vase or the mold applies its own) on a plate just bigger than it. Display
 * only; the stored mark is untouched.
 */
function markDisplayParams(p: SprigParameters, text: { w: number; h: number } | null): SprigParameters {
  const [w, l] = sprigFootprint(p, text);
  return {
    ...p, shrinkPercent: 0, moldSize: 'custom', plasterMargin: 0,
    customCavW: Math.ceil(w + 2 * MARK_PLATE_BORDER), customCavL: Math.ceil(l + 2 * MARK_PLATE_BORDER),
  };
}

/** Everything in a copy's settings that its relief depends on, as one key
 *  (the drawing itself is in its source). */
const reliefKey = (p: SprigParameters) => JSON.stringify({ ...p, svg: undefined, copies: undefined });

/** One copy's relief, rebuilt only when that copy's own inputs change. */
function useCopyRelief(p: SprigParameters | null, source: SprigSource | null, text: TextLayer | null): ReliefField | null {
  const key = p ? reliefKey(p) : '';
  return useMemo(() => {
    if (!p || !source || !(p.drawingOn || text)) return null;
    const S = 1 + p.shrinkPercent / 100;
    return buildRelief(source, p, Math.max(0.05, p.resolution) / S, text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, source, text]);
}

export function useSprigMeshes(): SprigMeshState {
  const design = useSprigDesign();
  const params = design.useStore((s) => s.params);
  const selected = design.useStore((s) => Math.min(s.selected, s.params.copyCount - 1));
  const isMark = design.kind === 'mark';
  const n = isMark ? 1 : params.copyCount;
  // Copies 2–4 (null when there are fewer). Hooks are called a fixed 4 times.
  const p2 = useMemo(() => (n > 1 ? copyParams(params, 1) : null), [params, n]);
  const p3 = useMemo(() => (n > 2 ? copyParams(params, 2) : null), [params, n]);
  const p4 = useMemo(() => (n > 3 ? copyParams(params, 3) : null), [params, n]);
  const in1 = useSprigInputs(params);
  const in2 = useSprigInputs(p2);
  const in3 = useSprigInputs(p3);
  const in4 = useSprigInputs(p4);
  const { source, text, error } = in1;
  // Same drawing for all: a copy still preparing borrows copy 1's image.
  const src2 = in2.source ?? source, src3 = in3.source ?? source, src4 = in4.source ?? source;
  const multi = n > 1;
  const r1 = useCopyRelief(multi ? params : null, source, text);
  const r2 = useCopyRelief(p2, src2, in2.text);
  const r3 = useCopyRelief(p3, src3, in3.text);
  const r4 = useCopyRelief(p4, src4, in4.text);

  const meshes = useMemo(() => {
    if (!source || !(params.drawingOn || text)) return null;
    if (isMark) return generateSprigMold(markDisplayParams(params, text ? { w: text.mmW, h: text.mmH } : null), source, text, { bare: true });
    if (!multi) return generateSprigMold(params, source, text);
    const all = [
      { params, source, text, relief: r1 },
      { params: p2, source: src2, text: in2.text, relief: r2 },
      { params: p3, source: src3, text: in3.text, relief: r3 },
      { params: p4, source: src4, text: in4.text, relief: r4 },
    ].slice(0, n);
    // A copy with nothing to build (drawing off and no text) is left out.
    if (all.some((c) => !c.params || !c.source || !c.relief)) return null;
    return generateSprigMold(params, source, text, {
      copies: all.map((c) => ({ params: c.params!, source: c.source!, text: c.text, relief: c.relief! })),
    });
  }, [params, source, text, isMark, multi, n, r1, r2, r3, r4, p2, p3, p4, src2, src3, src4, in2.text, in3.text, in4.text]);

  const ins = [in1, in2, in3, in4];
  const sel = ins[multi ? selected : 0];
  const selText = sel.text;
  return {
    meshes,
    error: ins.slice(0, n).map((x) => x.error).find((e) => e) ?? null,
    source: sel.source ?? source,
    textSize: selText ? { w: selText.mmW, h: selText.mmH } : null,
  };
}
