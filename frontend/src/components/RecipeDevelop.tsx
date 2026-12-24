import { useEffect, useState } from "react";
import { Copy, Crop as CropIcon, Download, RotateCw, Wand2 } from "lucide-react";
import { api, errorText } from "../api";
import { dict, type Dict } from "../i18n";
import type { PhotoEdits } from "../types";
import { setLive, tryOut, useLive, useUnsaved } from "./liveDevelop";
import { ALL_KEYS, RATIOS, SETTINGS, WHOLE_FRAME, asLook, centred, copiedDevelop, copyDevelop, cropOrNull, turned, type Crop, type Recipe } from "./recipe";

interface Props {
  photoId: string;
  recipe: Recipe;
  busy: boolean;
  t: Dict;
  onSave: (patch: Recipe) => Promise<PhotoEdits | undefined>;
}

/** The rest of the developing of one photo: a suggested start, light and colour, framing, and the file it makes.
 * Every change is a recipe saved in Daguerre; the original is never written. */
export default function RecipeDevelop({ photoId, recipe, busy, t, onSave }: Props) {
  const es = t === dict.es;
  const live = useLive();
  const draft = live.draft;
  const [frame, setFrame] = useState<{ width: number; height: number; orientation: number } | null>(null);
  const [before, setBefore] = useState<Recipe | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [copied, setCopied] = useState(() => !!copiedDevelop());
  const [error, setError] = useState<string | null>(null);
  const crop: Crop = { ...WHOLE_FRAME, ...(recipe.crop as Partial<Crop> | undefined) };

  useEffect(() => {
    let alive = true;
    api.getPhoto(photoId).then((p) => alive && setFrame({ width: p.width ?? 1, height: p.height ?? 1, orientation: p.orientation ?? 1 })).catch(() => {});
    return () => { alive = false; };
  }, [photoId]);
  // What was tried is dropped once it is what is saved.
  const forget = () => tryOut(Object.fromEntries([...SETTINGS.map((s) => s.key), "crop"].map((key) => [key, undefined])));
  useEffect(forget, [JSON.stringify(recipe)]);
  const tried = (draft.crop as Crop | undefined) ?? crop;

  const value = (key: string) => (draft[key] ?? recipe[key] ?? 0) as number;
  const touched = ALL_KEYS.some((key) => recipe[key] !== undefined);
  // The width and height the photo has once turned as its recipe says.
  const sideways = [5, 6, 7, 8].includes((recipe.orientation as number | undefined) ?? frame?.orientation ?? 1) !== [5, 6, 7, 8].includes(frame?.orientation ?? 1);
  const size = frame ? (sideways ? [frame.height, frame.width] : [frame.width, frame.height]) : null;

  async function suggest() {
    setMeasuring(true);
    setError(null);
    const was = recipe;
    try {
      const { recipe: wanted } = await api.developSuggestion(photoId);
      if (await onSave(asLook(wanted))) setBefore(was);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setMeasuring(false);
    }
  }
  async function undo() {
    if (!before) return;
    const patch: Recipe = {};
    for (const key of ALL_KEYS) patch[key] = before[key] ?? null;
    if (await onSave(patch)) setBefore(null);
  }
  const changed = SETTINGS.map((s) => s.key).filter((key) => draft[key] !== undefined && draft[key] !== (recipe[key] ?? 0));
  useUnsaved("develop", changed.length > 0);
  useUnsaved("crop", draft.crop !== undefined && JSON.stringify(cropOrNull(tried)) !== JSON.stringify(cropOrNull(crop)));

  return (
    <div className="side-section edits-form" data-develop="">
      <div className="side-label">{es ? "Revelado" : "Develop"}</div>
      <button type="button" className="btn btn-block" disabled={busy || measuring} onClick={() => void suggest()}>
        <Wand2 size={14} /> {measuring ? (es ? "Midiendo…" : "Measuring…") : (es ? "Ajustes sugeridos" : "Suggested settings")}
      </button>
      {before && <button type="button" className="btn" disabled={busy} onClick={() => void undo()}>{es ? "Deshacer la sugerencia" : "Undo the suggestion"}</button>}
      <details>
      <summary>{es ? "Luz y color" : "Light and colour"}</summary>
      <div className="edits-form">
      {SETTINGS.map((setting) => (
        <label key={setting.key} className="craft-exposure">
          <span>{setting[es ? "es" : "en"]} · {value(setting.key) > 0 ? "+" : ""}{value(setting.key)}</span>
          <input type="range" min="-100" max="100" step="1" value={value(setting.key)} aria-label={setting[es ? "es" : "en"]}
            onChange={(e) => tryOut({ [setting.key]: Number(e.target.value) })} />
        </label>
      ))}
      <button type="button" className="btn btn-primary" disabled={busy || !changed.length}
        onClick={() => void onSave(Object.fromEntries(changed.map((key) => [key, draft[key] === 0 ? null : draft[key]])))}>
        {es ? "Guardar revelado" : "Save develop settings"}
      </button>
      </div>
      </details>

      <details>
      <summary>{es ? "Encuadre" : "Framing"}</summary>
      <div className="edits-form">
      <button type="button" className="btn" disabled={busy || !frame || live.cropping} onClick={() => void onSave(turned(recipe, frame!.orientation))}>
        <RotateCw size={14} /> {es ? "Girar 90°" : "Rotate 90°"}
      </button>
      {!live.cropping && (
        <button type="button" className="btn" disabled={busy} onClick={() => { tryOut({ crop }); setLive({ cropping: true, ratio: null }); }}>
          <CropIcon size={14} /> {es ? "Recortar sobre la foto" : "Crop on the photo"}
        </button>
      )}
      <label className="small">{live.cropping ? (es ? "Proporción" : "Proportion") : (es ? "Recorte centrado" : "Centred crop")}
        <select className="input" disabled={busy || !size} value={live.cropping ? (RATIOS.find((r) => r.of === live.ratio)?.id ?? "") : ""}
          aria-label={es ? "Recorte centrado" : "Centred crop"}
          onChange={(e) => {
            const ratio = RATIOS.find((r) => r.id === e.target.value);
            if (live.cropping) {
              setLive({ ratio: ratio?.of ?? null });
              if (ratio && size) tryOut({ crop: centred(ratio.of, size[0], size[1], tried.angle) });
            } else if (ratio && size) void onSave({ crop: cropOrNull(centred(ratio.of, size[0], size[1], crop.angle)) });
          }}>
          <option value="">{live.cropping ? (es ? "Libre" : "Free") : (es ? "Elegir proporción…" : "Choose proportion…")}</option>
          {RATIOS.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
        </select>
      </label>
      <label className="craft-exposure">
        <span>{es ? "Enderezar" : "Straighten"} · {tried.angle.toFixed(1)}°</span>
        <input type="range" min="-45" max="45" step="0.5" value={tried.angle} aria-label={es ? "Enderezar" : "Straighten"}
          onChange={(e) => tryOut({ crop: { ...tried, angle: Number(e.target.value) } })}
          onPointerUp={(e) => { if (!live.cropping) void onSave({ crop: cropOrNull({ ...crop, angle: Number(e.currentTarget.value) }) }); }}
          onKeyUp={(e) => { if (!live.cropping) void onSave({ crop: cropOrNull({ ...crop, angle: Number(e.currentTarget.value) }) }); }} />
      </label>
      {live.cropping ? <>
        <button type="button" className="btn btn-primary" disabled={busy} data-save-crop=""
          onClick={async () => { if (await onSave({ crop: cropOrNull(tried) })) { setLive({ cropping: false }); tryOut({ crop: undefined }); } }}>
          {es ? "Guardar recorte" : "Save crop"}
        </button>
        <button type="button" className="btn" onClick={() => { setLive({ cropping: false }); tryOut({ crop: undefined }); }}>{t.cancel}</button>
      </> : (
        <button type="button" className="btn" disabled={busy || (!recipe.crop && recipe.orientation === undefined)}
          onClick={() => void onSave({ crop: null, orientation: null })}>{es ? "Foto entera" : "Whole photo"}</button>
      )}
      </div>
      </details>

      <button type="button" className="btn" disabled={busy || !touched}
        onClick={() => { void onSave(Object.fromEntries(ALL_KEYS.map((key) => [key, null]))); setBefore(null); }}>
        {es ? "Volver al original" : "Back to the original"}
      </button>
      <button type="button" className="btn" disabled={!touched} onClick={() => { copyDevelop(recipe); setCopied(true); }}>
        <Copy size={14} /> {es ? "Copiar revelado" : "Copy develop settings"}
      </button>
      <button type="button" className="btn" disabled={busy || !copied} onClick={() => void onSave(asLook(copiedDevelop() ?? {}))}>
        {es ? "Pegar revelado" : "Paste develop settings"}
      </button>
      <a className="btn" href={`/photos/api/photos/${photoId}/developed?format=jpg`} download><Download size={14} /> {es ? "Descargar revelada (JPEG)" : "Download developed (JPEG)"}</a>
      <a className="btn" href={`/photos/api/photos/${photoId}/developed?format=png`} download><Download size={14} /> {es ? "Descargar revelada (PNG)" : "Download developed (PNG)"}</a>
      {error && <p className="error-text small" role="alert">{error}</p>}
    </div>
  );
}
