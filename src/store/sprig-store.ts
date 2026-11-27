/**
 * Zustand stores for SprigMaker. Self-contained like HandleMaker's: the sprig
 * (its SVG embedded) and its mold settings live here and auto-save to
 * localStorage, restored once per session from a mount effect. View toggles
 * are ephemeral.
 *
 * TWO designs, made by one factory (2026-10-26, Gary): the SPRIG, and the
 * MARK — the maker's mark for the bottom of a piece (`local-docs/bottom-mark-plan.md`).
 * Same engine, same controls; each has its own params, name, saved baseline,
 * undo history and storage key, so working on one never touches the other.
 * The Sprig page's `Sprig | Mark` tabs pick which one the sidebar edits
 * (`SprigTabContext` in `components/sprig/`). Everything OUTSIDE the Sprig page
 * (On Vase) reads `useSprigStore`, which is always the sprig.
 *
 * Persistence is DEBOUNCED (the params carry a whole SVG, and a slider drag
 * fires dozens of changes) and never runs before hydrate has read storage —
 * the mold store once wrote defaults over Gary's saved settings on page load.
 */

import { create, type StoreApi, type UseBoundStore } from 'zustand';
import {
  DEFAULT_SPRIG_PARAMETERS,
  DEFAULT_MARK_PARAMETERS,
  mergeSprigParameters,
  orientedAspect,
  drawingDefaults,
  copyParams,
  withCopy,
  withCopyCount,
  pickCopy,
  PER_COPY_KEYS,
  DRAWING_SETTINGS,
  type DrawingSetting,
  type SprigParameters,
  type SprigRotation,
} from '@/engine/sprig/sprig-types';
import { smallestFit } from '@/engine/sprig/sprig-generator';
import { withRelief } from '@/engine/sprig/stl-relief';
import { createHistory, type History } from './history';

export { DEFAULT_MARK_PARAMETERS };

export const DEFAULT_SPRIG_SETTINGS_NAME = 'sprig design';
export const DEFAULT_MARK_SETTINGS_NAME = 'mark design';
/** Still the default name (shown in yellow; Save asks for one first)? */
export const isSprigUnnamed = (name: string) => !name.trim() || name === DEFAULT_SPRIG_SETTINGS_NAME;
export const isMarkUnnamed = (name: string) => !name.trim() || name === DEFAULT_MARK_SETTINGS_NAME;


/** A mark has no backing and no cut-in letters (Impressed / Raised is the
 *  vase's choice, phase 2). Applied whenever params enter the mark store from
 *  outside — a file, a sprig loaded as a mark. */
export function asMark(p: SprigParameters): SprigParameters {
  // One copy: a mark is one mark.
  return { ...p, backing: 'none', textStyle: 'raised', copyCount: 1, copies: [] };
}

const SAVE_DEBOUNCE_MS = 500;
/** Width/Length snap, mm. */
const SIZE_STEP = 0.5;
const MIN_SIZE = 3;

export interface SprigView {
  showPlate: boolean;
  showWallA: boolean;
  showWallB: boolean;
  showPlaster: boolean;
  /** Red tint over parts narrower than Min Feature Width. */
  showThin: boolean;
  /** The On Vase preview instead of the mold parts. */
  onVase: boolean;
}

export const DEFAULT_VIEW: SprigView = {
  showPlate: true,
  showWallA: false,
  showWallB: false,
  showPlaster: false,
  showThin: true,
  onVase: false,
};

const snap = (v: number) => Math.max(MIN_SIZE, Math.round(v / SIZE_STEP) * SIZE_STEP);

/**
 * The SPRIG itself — what Reset leaves alone, the way HandleMaker's Reset keeps
 * the handle shape: the drawing, its size and which way it faces.
 */
/** Besides the Adjust settings, what a sample resets before its own go on. */
const SAMPLE_ALSO = ['heightMode', 'imageSmooth', 'imageTones', 'svgTones'] as const;

function keepSprig(p: SprigParameters): Partial<SprigParameters> {
  return {
    svg: p.svg, svgName: p.svgName, svgAspect: p.svgAspect,
    width: p.width, length: p.length, lockAspect: p.lockAspect,
    rotation: p.rotation, flipX: p.flipX, flipY: p.flipY,
    loadedAs: p.loadedAs, loadedMaxHeight: p.loadedMaxHeight, loadedMoldSize: p.loadedMoldSize,
  };
}

export interface Carried {
  svg: string;
  kept: Partial<{ [K in DrawingSetting]: SprigParameters[K] }>;
}

/** The copy the sidebar edits, kept inside the design's copies. */
export const selectedIndex = (s: { params: SprigParameters; selected: number }) =>
  Math.min(Math.max(0, s.selected), s.params.copyCount - 1);
/** The settings the sidebar shows and edits: the selected copy's. */
export const selectedParams = (s: { params: SprigParameters; selected: number }) =>
  copyParams(s.params, selectedIndex(s));

/** Which copy an undo/redo changed (the selected one first), so it can be shown. */
function changedCopy(a: SprigParameters, b: SprigParameters, sel: number): number {
  const key = (p: SprigParameters, i: number) => JSON.stringify(pickCopy(copyParams(p, i)));
  const n = b.copyCount;
  if (sel < n && sel < a.copyCount && key(a, sel) !== key(b, sel)) return sel;
  for (let i = 0; i < n; i++) if (i >= a.copyCount || key(a, i) !== key(b, i)) return i;
  return Math.min(sel, n - 1);
}

export interface SprigStore {
  /** The whole design: copy 1 and the shared settings at the top level,
   *  copies 2–4 in `copies` (sprig-types copyParams). */
  params: SprigParameters;
  /** The copy the sidebar edits, 0 = copy 1. Not saved; not an undo step. */
  selected: number;
  selectCopy: (i: number) => void;
  /** 1–4 copies; new ones start as a duplicate of the selected one, and the
   *  smallest standard mold that holds them all is picked. One undo step. */
  setCopyCount: (n: number) => void;
  /** Settings a newly loaded drawing kept from the last one, with the values
   *  it kept, for the note under the load buttons. Only for that drawing
   *  (`svg`); a setting drops out once it is changed. Not saved. */
  carried: Carried | null;
  dismissCarried: () => void;
  view: SprigView;
  settingsName: string;
  /** Every edit below acts on the SELECTED copy (shared settings on all). */
  setParam: <K extends keyof SprigParameters>(key: K, value: SprigParameters[K]) => void;
  /** Several settings at once (a warning's Fix button). One undo step. */
  setParams: (update: Partial<SprigParameters>) => void;
  setView: (update: Partial<SprigView>) => void;
  setSettingsName: (name: string) => void;
  /** Width/Length, keeping the drawing's proportions when the 🔗 lock is on. */
  setWidth: (w: number) => void;
  setLength: (l: number) => void;
  /** Turn a quarter clockwise; Width and Length swap so the drawing keeps its size. */
  rotateCW: () => void;
  /** A new drawing: keeps the current longer side, takes the drawing's own
   *  proportions, and picks the smallest standard mold it fits. With
   *  `settings` (a sample), every drawing setting starts at its default and
   *  these go on top — nothing is kept from the last drawing. One undo step. */
  loadSvg: (svg: string, name: string, aspect: number, settings?: Partial<SprigParameters>) => void;
  /** A relief STL's height map (lib/sprig-source reliefFromStlFile), at its own
   *  size and height, read as made (Gray, raw tones). One undo step. */
  loadRelief: (url: string, name: string, size: { width: number; length: number; maxHeight: number }) => void;
  /** Restore default SETTINGS; the sprig (drawing, size, orientation) is kept. */
  reset: () => void;
  /** One section's Reset button: these fields back to their defaults. One undo step. */
  resetFields: (keys: (keyof SprigParameters)[]) => void;
  /** Size's Reset: the drawing as it was loaded — unturned, unflipped, own
   *  proportions, longer side kept. One undo step. */
  resetOrientation: () => void;
  undo: () => void;
  redo: () => void;
  savedParams: SprigParameters | null;
  markSaved: (params: SprigParameters, name: string) => void;
  revertToSaved: () => void;
}

interface DesignKind {
  storageKey: string;
  defaultName: string;
  defaults: SprigParameters;
}

/** Everything one design (sprig or mark) needs, bound together. */
export interface SprigDesign {
  kind: 'sprig' | 'mark';
  useStore: UseBoundStore<StoreApi<SprigStore>>;
  history: History<SprigParameters>;
  useHistory: History<SprigParameters>['useHistoryStore'];
  hydrate: () => void;
  isUnnamed: (name: string) => boolean;
  defaultName: string;
  defaults: SprigParameters;
}

function makeDesign(kind: 'sprig' | 'mark', cfg: DesignKind): SprigDesign {
  const { defaults, defaultName } = cfg;
  const history = createHistory<SprigParameters>(() => ({ ...defaults }));
  /** The drawing settings a just-loaded drawing kept that are not its defaults. */
  const carriedOver = (p: SprigParameters) => {
    const base = drawingDefaults(defaults, p);
    const kept: Carried['kept'] = {};
    for (const k of DRAWING_SETTINGS) if (p[k] !== base[k]) (kept as Record<string, unknown>)[k] = p[k];
    return { svg: p.svg, kept };
  };

  /** Apply `fn` to the selected copy's settings and put the result back. */
  const onSelected = (state: SprigStore, fn: (v: SprigParameters) => SprigParameters): SprigParameters => {
    const i = selectedIndex(state);
    return withCopy(state.params, i, fn(copyParams(state.params, i)));
  };
  /** Apply `fn` to EVERY copy (a new drawing reaches them all). */
  const onEvery = (p: SprigParameters, fn: (v: SprigParameters) => SprigParameters): SprigParameters => {
    let out = fn(p);
    for (let i = 1; i < p.copyCount; i++) {
      const v = fn(copyParams(p, i));
      const copies = out.copies.slice();
      copies[i - 1] = pickCopy(v);
      out = { ...out, copies };
    }
    return out;
  };

  const useStore = create<SprigStore>((set, get) => ({
    params: { ...defaults },
    selected: 0,
    carried: null,
    view: { ...DEFAULT_VIEW },
    settingsName: defaultName,

    selectCopy: (i) => {
      // Not an undo step: a pending edit is pushed first, then the selection
      // rides along with whatever is recorded next.
      history.flush(get().params);
      set((state) => ({ selected: Math.min(Math.max(0, i), state.params.copyCount - 1), carried: null }));
    },
    setCopyCount: (n) =>
      set((state) => {
        const next = withCopyCount(state.params, n, selectedIndex(state));
        if (next.copyCount === state.params.copyCount) return {};
        const fit = next.moldSize === 'custom' ? null : smallestFit(next);
        return { params: fit ? { ...next, moldSize: fit } : next, selected: Math.min(state.selected, next.copyCount - 1) };
      }),

    setParam: (key, value) => set((state) => ({ params: onSelected(state, (v) => ({ ...v, [key]: value })) })),
    setParams: (update) => set((state) => ({ params: onSelected(state, (v) => ({ ...v, ...update })) })),
    setView: (update) => set((state) => ({ view: { ...state.view, ...update } })),
    setSettingsName: (name) => set({ settingsName: name.trim() || defaultName }),

    setWidth: (w) =>
      set((state) => ({ params: onSelected(state, (p) => {
        const width = snap(w);
        return { ...p, width, length: p.lockAspect ? snap(width / orientedAspect(p)) : p.length };
      }) })),
    setLength: (l) =>
      set((state) => ({ params: onSelected(state, (p) => {
        const length = snap(l);
        return { ...p, length, width: p.lockAspect ? snap(length * orientedAspect(p)) : p.width };
      }) })),

    rotateCW: () =>
      set((state) => ({ params: onSelected(state, (p) =>
        ({ ...p, rotation: (((p.rotation + 90) % 360) as SprigRotation), width: p.length, length: p.width })) })),

    loadSvg: (svg, name, aspect, settings) =>
      set((state) => {
        // A new drawing reaches every copy; each keeps its own longer side.
        const one = (pIn: SprigParameters): SprigParameters => {
        let p = pIn;
        if (settings) {
          const fresh: Partial<SprigParameters> = {};
          for (const k of [...DRAWING_SETTINGS, ...SAMPLE_ALSO]) (fresh as Record<string, unknown>)[k] = defaults[k];
          p = { ...p, ...fresh, ...settings };
        }
        const long = Math.max(p.width, p.length);
        const a = aspect > 0 ? aspect : 1;
        // Fresh drawing, fresh orientation: rotation and flips reset with it.
        const fresh: SprigParameters = { ...p, svg, svgName: name, svgAspect: a, rotation: 0, flipX: false, flipY: false, loadedAs: 'drawing' };
        const width = a >= 1 ? snap(long) : snap(long * a);
        const length = a >= 1 ? snap(long / a) : snap(long);
        return { ...fresh, width, length };
        };
        const next = onEvery(state.params, one);
        const fit = smallestFit(next);
        const params: SprigParameters = { ...next, moldSize: next.moldSize === 'custom' ? 'custom' : fit ?? next.moldSize };
        return { params, carried: settings ? null : carriedOver(copyParams(params, selectedIndex({ params, selected: state.selected }))) };
      }),

    loadRelief: (url, name, size) => set((state) => {
      const params = onEvery(state.params, (v) => withRelief(v, url, name, size));
      return { params, carried: carriedOver(copyParams(params, selectedIndex({ params, selected: state.selected }))) };
    }),
    dismissCarried: () => set({ carried: null }),

    // With copies, Reset All resets only the selected copy's own settings
    // (Gary 2026-11-27); with one copy, everything as before. The copies
    // themselves are never reset by it.
    reset: () => set((state) => ({ params: onSelected(state, (v) => {
      const fresh: SprigParameters = { ...drawingDefaults(defaults, v), ...keepSprig(v), copyCount: v.copyCount, copies: v.copies };
      if (v.copyCount <= 1) return fresh;
      const out = { ...v };
      for (const k of PER_COPY_KEYS) (out as Record<string, unknown>)[k] = fresh[k];
      return out;
    }), carried: null })),

    resetFields: (keys) =>
      set((state) => ({ params: onSelected(state, (v) => {
        const next = { ...v };
        const base = drawingDefaults(defaults, v);
        for (const k of keys) (next as Record<string, unknown>)[k] = base[k];
        return next;
      }) })),

    resetOrientation: () =>
      set((state) => ({ params: onSelected(state, (p) => {
        const long = Math.max(p.width, p.length);
        const a = p.svgAspect > 0 ? p.svgAspect : 1;
        return {
          ...p, rotation: 0, flipX: false, flipY: false, lockAspect: true,
          width: a >= 1 ? snap(long) : snap(long * a),
          length: a >= 1 ? snap(long / a) : snap(long),
        };
      }) })),

    // An undo or redo that changes another copy selects it, so you see what changed.
    undo: () => {
      const cur = get().params;
      const restored = history.undo(cur);
      if (restored) { history.skipNextRecord(); set({ params: restored, selected: changedCopy(cur, restored, get().selected) }); }
    },
    redo: () => {
      const cur = get().params;
      const restored = history.redo(cur);
      if (restored) { history.skipNextRecord(); set({ params: restored, selected: changedCopy(cur, restored, get().selected) }); }
    },

    savedParams: null,
    markSaved: (params, name) => set({ savedParams: params, settingsName: name }),
    revertToSaved: () => set((state) => (state.savedParams ? { params: state.savedParams, carried: null } : {})),
  }));

  // ── localStorage persistence ──

  let hydrated = false;
  /** True once the stored settings have been read back (or found absent). */
  let restored = false;

  /** Restore persisted params + name + saved baseline (once per session, from a
   *  client mount effect). Not an edit: history is skipped and cleared. */
  function hydrate(): void {
    if (hydrated || typeof window === 'undefined') return;
    hydrated = true;
    try {
      const raw = window.localStorage.getItem(cfg.storageKey);
      if (!raw) return;
      const data = JSON.parse(raw) as { settingsName?: unknown; params?: unknown; savedParams?: unknown };
      history.skipNextRecord();
      history.useHistoryStore.getState().clear();
      useStore.setState({
        params: mergeSprigParameters(data.params, defaults),
        settingsName:
          typeof data.settingsName === 'string' && data.settingsName.trim() ? data.settingsName : defaultName,
        savedParams: data.savedParams && typeof data.savedParams === 'object' ? mergeSprigParameters(data.savedParams, defaults) : null,
      });
    } catch {
      // Corrupted entry — keep defaults; the next change overwrites it.
    } finally {
      restored = true;
    }
  }

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  function persistSoon(): void {
    // Never write before the stored settings have been read back.
    if (typeof window === 'undefined' || !restored) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const s = useStore.getState();
      try {
        window.localStorage.setItem(cfg.storageKey, JSON.stringify({ settingsName: s.settingsName, params: s.params, savedParams: s.savedParams }));
      } catch {
        // Storage full/blocked — settings just won't persist this session.
      }
    }, SAVE_DEBOUNCE_MS);
  }

  let prevParams = useStore.getState().params;
  let prevName = useStore.getState().settingsName;
  let prevSaved = useStore.getState().savedParams;
  useStore.subscribe((state) => {
    if (state.params !== prevParams) history.recordChange(state.params);
    if (state.params === prevParams && state.settingsName === prevName && state.savedParams === prevSaved) return;
    prevParams = state.params;
    prevName = state.settingsName;
    prevSaved = state.savedParams;
    persistSoon();
  });

  return {
    kind, useStore, history, useHistory: history.useHistoryStore, hydrate,
    isUnnamed: (name: string) => !name.trim() || name === defaultName,
    defaultName, defaults,
  };
}

export const sprigDesign = makeDesign('sprig', {
  storageKey: 'vasemaker-sprig-settings', defaultName: DEFAULT_SPRIG_SETTINGS_NAME, defaults: DEFAULT_SPRIG_PARAMETERS,
});
export const markDesign = makeDesign('mark', {
  storageKey: 'vasemaker-mark-settings', defaultName: DEFAULT_MARK_SETTINGS_NAME, defaults: DEFAULT_MARK_PARAMETERS,
});

// The original names, so nothing outside the Sprig page changes.
export const useSprigStore = sprigDesign.useStore;
export const sprigHistory = sprigDesign.history;
export const useSprigHistory = sprigDesign.useHistory;
export const hydrateSprigSettingsFromStorage = sprigDesign.hydrate;
export const useMarkStore = markDesign.useStore;
export const hydrateMarkSettingsFromStorage = markDesign.hydrate;
