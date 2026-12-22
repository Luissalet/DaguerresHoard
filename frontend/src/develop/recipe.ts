// The recipe of a photo: what is changed to develop it. An absent setting is one nobody has touched.
import type { Lang } from "../i18n";

export interface Crop { left: number; top: number; right: number; bottom: number; angle: number }
export type Slider = "exposure" | "contrast" | "highlights" | "shadows" | "whites" | "blacks" | "temperature" | "tint" | "vibrance" | "saturation" | "clarity" | "dehaze";
export type Recipe = Partial<Record<Slider, number>> & { crop?: Crop; orientation?: number };
export type RecipeKey = Slider | "crop" | "orientation";
/** Only what changes; null clears a setting. */
export type RecipePatch = Partial<Record<RecipeKey, number | Crop | null>>;

export interface Setting { key: Slider; low: number; high: number; step: number; rest: number; es: string; en: string }
const plain = (key: Slider, es: string, en: string): Setting => ({ key, low: -100, high: 100, step: 1, rest: 0, es, en });
export const GROUPS: { es: string; en: string; settings: Setting[] }[] = [
  { es: "Luz", en: "Light", settings: [{ key: "exposure", low: -5, high: 5, step: 0.05, rest: 0, es: "Exposición", en: "Exposure" }, plain("contrast", "Contraste", "Contrast"),
    plain("highlights", "Altas luces", "Highlights"), plain("shadows", "Sombras", "Shadows"), plain("whites", "Blancos", "Whites"), plain("blacks", "Negros", "Blacks")] },
  { es: "Color", en: "Colour", settings: [{ key: "temperature", low: 2500, high: 12000, step: 50, rest: 5500, es: "Temperatura", en: "Temperature" },
    { key: "tint", low: -150, high: 150, step: 1, rest: 0, es: "Matiz", en: "Tint" }, plain("vibrance", "Intensidad", "Vibrance"), plain("saturation", "Saturación", "Saturation")] },
  { es: "Detalle", en: "Detail", settings: [plain("clarity", "Claridad", "Clarity"), plain("dehaze", "Neblina", "Dehaze")] },
];
export const SETTINGS = GROUPS.flatMap(group => group.settings);
export const settingOf = (key: string) => SETTINGS.find(setting => setting.key === key);
export const WHOLE_FRAME: Crop = { left: 0, top: 0, right: 1, bottom: 1, angle: 0 };

export function settingName(key: string, lang: Lang): string {
  const found = settingOf(key);
  if (found) return found[lang];
  return key.startsWith("crop") ? (lang === "es" ? "Encuadre" : "Crop") : key === "orientation" ? (lang === "es" ? "Giro" : "Rotation") : key;
}

export function show(key: string, value: unknown, lang: Lang): string {
  if (value === undefined || value === null) return "0";
  if (typeof value !== "number") return lang === "es" ? "otro" : "changed";
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(value);
  if (key === "temperature") return `${number} K`;
  if (key === "orientation") return "";
  return value > 0 ? `+${number}` : number.replace("-", "−");
}

/** What turns ``from`` into ``to``, setting by setting. */
export function patchOf(from: Recipe, to: Recipe): RecipePatch {
  const out: RecipePatch = {};
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)]) as Set<RecipeKey>)
    if (JSON.stringify(from[key]) !== JSON.stringify(to[key])) out[key] = to[key] ?? null;
  return out;
}

export function patched(recipe: Recipe, patch: RecipePatch): Recipe {
  const out: Record<string, unknown> = { ...recipe };
  for (const [key, value] of Object.entries(patch)) { if (value === null) delete out[key]; else out[key] = value; }
  return out as Recipe;
}

/** A setting at rest is one that is not there, so a photo put back to zero is an untouched photo. */
export function withSetting(recipe: Recipe, setting: Setting, value: number): Recipe {
  return patched(recipe, { [setting.key]: Math.abs(value - setting.rest) < setting.step / 2 ? null : value });
}

export function withCrop(recipe: Recipe, crop: Crop): Recipe {
  const same = (Object.keys(WHOLE_FRAME) as (keyof Crop)[]).every(key => Math.abs(crop[key] - WHOLE_FRAME[key]) < 1e-4);
  return patched(recipe, { crop: same ? null : crop });
}

// the four turns an upright picture can take, as the numbers cameras write; mirrored ones turn among themselves
const RIGHT: Record<number, number> = { 1: 6, 6: 3, 3: 8, 8: 1, 2: 7, 7: 4, 4: 5, 5: 2 };

/** A quarter turn clockwise. The crop turns with the picture. */
export function turned(recipe: Recipe, stored: number): Recipe {
  const next = RIGHT[recipe.orientation ?? stored] ?? 6;
  const crop = recipe.crop && { ...recipe.crop, left: 1 - recipe.crop.bottom, right: 1 - recipe.crop.top, top: recipe.crop.left, bottom: recipe.crop.right };
  return patched(recipe, { orientation: next === stored ? null : next, ...(crop ? { crop } : {}) });
}
