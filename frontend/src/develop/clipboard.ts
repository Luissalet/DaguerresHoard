// The develop settings copied from a photo, kept between pages of this window.
import type { Recipe } from "./recipe";

const KEY = "daguerre-revelado";

export function copyDevelop(recipe: Recipe) {
  const { crop: _crop, orientation: _orientation, ...look } = recipe; // those belong to each photo
  try { sessionStorage.setItem(KEY, JSON.stringify(look)); } catch { /* private window */ }
}

export function copiedDevelop(): Recipe | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    return kept && Object.keys(kept).length ? kept : null;
  } catch {
    return null;
  }
}
