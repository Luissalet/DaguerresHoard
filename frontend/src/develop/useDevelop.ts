// The recipe of the photo that is open: what is being tried, what is saved and the way back.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../api";
import { useCopilotForm, useCopilotRefresh } from "../copilot-hooks";
import type { PhotoEdits } from "../types";
import { patched, patchOf, type Recipe } from "./recipe";

export interface Develop {
  /** False until the photo's recipe has been read. */
  ready: boolean;
  recipe: Recipe;
  saved: Recipe;
  saving: boolean;
  error: string;
  /** Tries a recipe; it is saved a moment later. ``step`` starts a new one to undo. */
  change: (recipe: Recipe, step?: boolean) => void;
  /** Ends a drag: the next change is another step. */
  settle: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  reload: () => void;
}

const WAIT = 450;

export function useDevelop(photoId: string | null, onSaved?: (edits: PhotoEdits) => void): Develop {
  const [recipe, setRecipe] = useState<Recipe>({});
  const [saved, setSaved] = useState<Recipe>({});
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [steps, setSteps] = useState<{ past: Recipe[]; next: Recipe[] }>({ past: [], next: [] });
  const now = useRef({ id: photoId, recipe, saved, timer: 0, open: false, busy: false });
  now.current.recipe = recipe;
  now.current.saved = saved;
  const report = useRef(onSaved);
  report.current = onSaved;

  const save = useCallback(async (id: string, wanted: Recipe, base: Recipe) => {
    const patch = patchOf(base, wanted);
    if (!Object.keys(patch).length) return;
    const here = () => now.current.id === id;
    now.current.busy = true;
    if (here()) { setSaving(true); setError(""); }
    try {
      const edits = await api.setEdits(id, { recipe: patch as Record<string, unknown> });
      report.current?.(edits);
      if (!here()) return;
      const stored = edits.recipe as Recipe;
      now.current.saved = stored;
      setSaved(stored);
      // only what was not touched again follows the answer
      const later = patchOf(wanted, now.current.recipe);
      setRecipe(patched(stored, later));
      if (Object.keys(later).length) now.current.timer = window.setTimeout(() => void save(id, now.current.recipe, now.current.saved), WAIT);
    } catch (failure) {
      if (here()) setError(errorText(failure));
    } finally {
      now.current.busy = false;
      if (here()) setSaving(false);
    }
  }, []);

  const read = useCallback((keep: boolean) => {
    const id = photoId;
    if (!id) return;
    api.getEdits(id).then(edits => {
      if (now.current.id !== id) return;
      const stored = edits.recipe as Recipe;
      const mine = keep ? patchOf(now.current.saved, now.current.recipe) : {};
      setSaved(stored);
      setRecipe(patched(stored, mine));
      setReady(true);
    }).catch(failure => { if (now.current.id === id) setError(errorText(failure)); });
  }, [photoId]);

  useEffect(() => {
    now.current.id = photoId;
    setRecipe({}); setSaved({}); setReady(false); setError(""); setSaving(false); setSteps({ past: [], next: [] });
    now.current.open = false;
    read(false);
    return () => {
      // leaving a photo saves what was being tried
      const { timer, recipe: last, saved: base } = now.current;
      window.clearTimeout(timer);
      if (photoId) { now.current.id = null; void save(photoId, last, base); }
    };
  }, [photoId, read, save]);
  useCopilotRefresh(() => read(true));
  useCopilotForm(() => photoId && ready ? { kind: "photo-develop", object_id: photoId, dirty: Object.keys(patchOf(saved, recipe)).length > 0, fields: { recipe, saved_recipe: saved } } : null);

  const set = useCallback((next: Recipe) => {
    now.current.recipe = next;
    setRecipe(next);
    window.clearTimeout(now.current.timer);
    const id = now.current.id;
    if (id && !now.current.busy) now.current.timer = window.setTimeout(() => void save(id, now.current.recipe, now.current.saved), WAIT);
  }, [save]);

  const change = useCallback((next: Recipe, step = true) => {
    if (step || !now.current.open) { const before = now.current.recipe; setSteps(({ past }) => ({ past: [...past.slice(-60), before], next: [] })); }
    now.current.open = !step;
    set(next);
  }, [set]);
  const settle = useCallback(() => { now.current.open = false; }, []);
  const undo = useCallback(() => setSteps(({ past, next }) => {
    if (!past.length) return { past, next };
    const here = now.current.recipe;
    queueMicrotask(() => set(past[past.length - 1]));
    return { past: past.slice(0, -1), next: [here, ...next] };
  }), [set]);
  const redo = useCallback(() => setSteps(({ past, next }) => {
    if (!next.length) return { past, next };
    const here = now.current.recipe;
    queueMicrotask(() => set(next[0]));
    return { past: [...past, here], next: next.slice(1) };
  }), [set]);
  const reload = useCallback(() => read(true), [read]);
  return { ready, recipe, saved, saving, error, change, settle, undo, redo, canUndo: steps.past.length > 0, canRedo: steps.next.length > 0, reload };
}
