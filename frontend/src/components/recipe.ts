// The settings of a develop recipe and what turns or frames one. An absent setting is one nobody has touched.
export interface Crop { left: number; top: number; right: number; bottom: number; angle: number }
export type Recipe = Record<string, unknown>;
export interface Setting { key: string; es: string; en: string }

// Exposure, temperature and tint have their own forms above; these are the rest.
export const SETTINGS: Setting[] = [
  { key: "contrast", es: "Contraste", en: "Contrast" },
  { key: "highlights", es: "Altas luces", en: "Highlights" },
  { key: "shadows", es: "Sombras", en: "Shadows" },
  { key: "whites", es: "Blancos", en: "Whites" },
  { key: "blacks", es: "Negros", en: "Blacks" },
  { key: "vibrance", es: "Intensidad", en: "Vibrance" },
  { key: "saturation", es: "Saturación", en: "Saturation" },
  { key: "clarity", es: "Claridad", en: "Clarity" },
  { key: "dehaze", es: "Neblina", en: "Dehaze" },
];
export const ALL_KEYS = ["exposure", "temperature", "tint", ...SETTINGS.map((s) => s.key), "crop", "orientation"];
export const WHOLE_FRAME: Crop = { left: 0, top: 0, right: 1, bottom: 1, angle: 0 };

export const RATIOS = [
  { id: "1:1", of: 1 }, { id: "4:5", of: 4 / 5 }, { id: "3:2", of: 3 / 2 }, { id: "2:3", of: 2 / 3 },
  { id: "4:3", of: 4 / 3 }, { id: "16:9", of: 16 / 9 }, { id: "9:16", of: 9 / 16 },
];

/** The largest centred crop with those proportions on a picture of ``width`` × ``height``. */
export function centred(ratio: number, width: number, height: number, angle: number): Crop {
  const own = width / height;
  const w = ratio >= own ? 1 : ratio / own;
  const h = ratio >= own ? own / ratio : 1;
  return { left: (1 - w) / 2, top: (1 - h) / 2, right: (1 + w) / 2, bottom: (1 + h) / 2, angle };
}

/** ``null`` when the crop changes nothing, so a photo put back is an untouched photo. */
export function cropOrNull(crop: Crop): Crop | null {
  return (Object.keys(WHOLE_FRAME) as (keyof Crop)[]).every((k) => Math.abs(crop[k] - WHOLE_FRAME[k]) < 1e-4) ? null : crop;
}

// the four turns an upright picture can take, as the numbers cameras write; mirrored ones turn among themselves
const RIGHT: Record<number, number> = { 1: 6, 6: 3, 3: 8, 8: 1, 2: 7, 7: 4, 4: 5, 5: 2 };

/** A quarter turn clockwise, as a patch. The crop turns with the picture. */
export function turned(recipe: Recipe, stored: number): Recipe {
  const next = RIGHT[(recipe.orientation as number | undefined) ?? stored] ?? 6;
  const crop = recipe.crop as Crop | undefined;
  return {
    orientation: next === stored ? null : next,
    ...(crop ? { crop: { ...crop, left: 1 - crop.bottom, right: 1 - crop.top, top: crop.left, bottom: crop.right } } : {}),
  };
}

/** The light and colour of a recipe as a patch that replaces the whole look: what it does not name goes back to rest. */
export function asLook(recipe: Recipe): Recipe {
  return Object.fromEntries(ALL_KEYS.filter((k) => k !== "crop" && k !== "orientation").map((k) => [k, recipe[k] ?? null]));
}

/** Said after settings are saved: the thumbnails carry the recipe in their address, so the list is read again. */
export const DEVELOPED = "daguerre-developed";
export const announceDeveloped = () => window.dispatchEvent(new Event(DEVELOPED));

// The settings copied from a photo, kept while this window lasts. Crop and rotation belong to each photo.
const KEY = "daguerre-develop";

export function copyDevelop(recipe: Recipe) {
  const { crop: _crop, orientation: _orientation, ...look } = recipe;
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
