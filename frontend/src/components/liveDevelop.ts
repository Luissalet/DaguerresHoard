// What is being tried on the open photo and not yet saved: the panel writes it, the picture reads it.
import { useSyncExternalStore } from "react";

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

/** How many develop settings are tried and not saved, so leaving the photo can ask first. */
export const pending = { count: 0 };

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
