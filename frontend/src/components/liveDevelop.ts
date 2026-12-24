// What is being tried on the open photo and not yet saved: the panel writes it, the picture reads it.
import { useEffect, useSyncExternalStore } from "react";

export interface Live {
  /** Settings that differ from the saved recipe; null clears one. */
  draft: Record<string, unknown>;
  /** The crop frame is being drawn on the photo. */
  cropping: boolean;
  /** Width over height the frame is held to; null is free. */
  ratio: number | null;
  /** The line that separates before and after is shown. */
  compare: boolean;
}

const unsaved = new Set<string>();

/** Whether the open photo has something written or tried and not saved, so leaving it can ask first. */
export const hasUnsaved = () => unsaved.size > 0;

/** A form of the open photo tells here whether it has something not saved. */
export function useUnsaved(form: string, dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    unsaved.add(form);
    return () => { unsaved.delete(form); };
  }, [form, dirty]);
}

const REST: Live = { draft: {}, cropping: false, ratio: null, compare: false };
let state = REST;
const listeners = new Set<() => void>();

function put(next: Live) {
  state = next;
  listeners.forEach((tell) => tell());
}

export const setLive = (part: Partial<Live>) => put({ ...state, ...part });
export const resetLive = () => put(REST);

/** Merges into the draft; ``undefined`` drops a setting from it. */
export function tryOut(patch: Record<string, unknown>) {
  const draft = { ...state.draft };
  let changed = false;
  for (const [key, value] of Object.entries(patch)) {
    if (Object.is(draft[key], value)) continue;
    changed = true;
    if (value === undefined) delete draft[key];
    else draft[key] = value;
  }
  if (changed) put({ ...state, draft });
}

export function useLive(): Live {
  return useSyncExternalStore((tell) => { listeners.add(tell); return () => { listeners.delete(tell); }; }, () => state, () => state);
}
