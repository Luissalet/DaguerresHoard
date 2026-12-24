import { useEffect, useRef, useState } from "react";
import { FileText, RefreshCw, Save, Star } from "lucide-react";
import { api, errorText } from "../api";
import { changedFields, editsPatch, parseKeywords, rebaseForm } from "../copilot-context";
import { useCopilotForm, useCopilotRefresh } from "../copilot-hooks";
import type { Dict } from "../i18n";
import type { PhotoEdits } from "../types";
import RecipeDevelop from "./RecipeDevelop";
import RecipeExposure from "./RecipeExposure";
import RecipeWhiteBalance from "./RecipeWhiteBalance";
import { announceDeveloped } from "./recipe";
import { useUnsaved } from "./liveDevelop";

interface Props {
  photoId: string;
  t: Dict;
  // the recipe's exposure becomes the starting point of the exposure slider below
  onExposure?: (ev: number) => void;
  // how the saved recipe looks now, so the picture and its colours are read again
  onRecipe?: (mark: string) => void;
}

interface FormValues {
  label: string;
  keywords: string;
}

const normKeywords = (text: string) => parseKeywords(text).join(", ");

function recipeSummary(recipe: Record<string, unknown>): string[] {
  return Object.entries(recipe).map(([key, value]) => {
    if (key === "crop" && value && typeof value === "object") return "crop";
    if (typeof value === "number") return `${key} ${value > 0 && key !== "temperature" ? "+" : ""}${value}`;
    return `${key} ${String(value)}`;
  });
}

export default function EditsPanel({ photoId, t, onExposure, onRecipe }: Props) {
  const [edits, setEdits] = useState<PhotoEdits | null>(null);
  const [label, setLabel] = useState("");
  const [keywords, setKeywords] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What the form was loaded with: only fields that differ from it are saved, and a reload moves the untouched ones.
  const baseRef = useRef<FormValues | null>(null);
  const formRef = useRef<FormValues>({ label: "", keywords: "" });
  formRef.current = { label, keywords: normKeywords(keywords) };
  const exposureRef = useRef<unknown>(undefined);
  const currentPhoto = useRef(photoId);
  currentPhoto.current = photoId;
  const lifetime = useRef({ active: false });

  function isCurrent(scope: { active: boolean }) {
    return scope.active && currentPhoto.current === photoId;
  }

  function adopt(e: PhotoEdits, keepTyped = false) {
    setEdits(e);
    onRecipe?.(Object.keys(e.recipe).length ? JSON.stringify(e.recipe) : "");
    const next: FormValues = { label: e.label ?? "", keywords: (e.keywords ?? []).join(", ") };
    const form = keepTyped && baseRef.current ? rebaseForm(baseRef.current, next, formRef.current) : next;
    baseRef.current = next;
    setLabel(form.label);
    setKeywords(form.keywords);
    const ev = e.recipe.exposure;
    // the slider follows the recipe on load and whenever the recipe's exposure itself changes, not on every reload
    if ((!keepTyped || ev !== exposureRef.current) && typeof ev === "number" && onExposure) onExposure(Math.max(-3, Math.min(3, ev)));
    exposureRef.current = ev;
  }

  useEffect(() => {
    const scope = { active: true };
    lifetime.current = scope;
    setEdits(null);
    baseRef.current = null;
    setBusy(false);
    setMsg(null);
    setError(null);
    api
      .getEdits(photoId)
      .then((e) => isCurrent(scope) && adopt(e))
      .catch(() => {});
    return () => {
      scope.active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoId]);

  // The assistant finished a turn: reload this photo's edits in place; what the user typed stays.
  const again = useRef(() => {});
  again.current = () => {
    const scope = lifetime.current;
    api
      .getEdits(photoId)
      .then((e) => {
        if (isCurrent(scope)) adopt(e, true);
      })
      .catch(() => {});
  };
  useCopilotRefresh(() => again.current());
  // a rating given with the keyboard
  useEffect(() => {
    const told = () => again.current();
    window.addEventListener("daguerre:edits", told);
    return () => window.removeEventListener("daguerre:edits", told);
  }, []);

  const changed = () => changedFields(baseRef.current, formRef.current);
  useUnsaved("labels", !!edits && Object.keys(changed()).length > 0);
  useCopilotForm(() => (edits ? { kind: "photo-edits", object_id: photoId, dirty: Object.keys(changed()).length > 0, fields: changed() } : null));

  async function run(fn: () => Promise<PhotoEdits>, keepTyped = true) {
    const scope = lifetime.current;
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const updated = await fn();
      if (!isCurrent(scope)) return;
      if (JSON.stringify(updated.recipe) !== JSON.stringify(edits?.recipe)) announceDeveloped();
      adopt(updated, keepTyped);
      if (updated.sidecar_write?.written) setMsg(t.sidecar_written);
      else if (updated.sidecar_write?.error) setError(updated.sidecar_write.error);
      else setMsg(t.edits_saved);
      return updated;
    } catch (e) {
      if (isCurrent(scope)) setError(errorText(e));
    } finally {
      if (isCurrent(scope)) setBusy(false);
    }
  }

  if (!edits || edits.photo_id !== photoId) return null;
  const rating = edits.rating ?? 0;
  const recipe = recipeSummary(edits.recipe);
  const sidecar = edits.sidecar;
  const importedCount = edits.imported_not_applied ? Object.keys(edits.imported_not_applied.crs).length : 0;

  return (
    <section className="side-section edits-panel">
      <div className="side-label">{t.edits_title}</div>
      <div className="star-row" role="group" aria-label={t.edits_rating}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            className={`star-btn ${n <= rating ? "on" : ""}`}
            disabled={busy}
            aria-label={`${n}`}
            aria-pressed={n <= rating}
            onClick={() => run(() => api.setEdits(photoId, { rating: rating === n ? 0 : n }))}
          >
            <Star size={16} fill={n <= rating ? "currentColor" : "none"} />
          </button>
        ))}
        {rating < 0 && <span className="muted small">{t.edits_rejected}</span>}
      </div>
      <button
        type="button"
        className="btn"
        aria-pressed={rating < 0}
        disabled={busy}
        onClick={() => run(() => api.setEdits(photoId, { rating: rating < 0 ? 0 : -1 }))}
      >
        {rating < 0 ? t.edits_unreject : t.edits_reject}
      </button>
      <p className="muted small">{t.edits_reject_help}</p>
      <form
        className="edits-form"
        onSubmit={(e) => {
          e.preventDefault();
          // only what the user changed: an edit the assistant made meanwhile to the rest survives
          const patch = editsPatch(changed());
          if (Object.keys(patch).length === 0) return;
          run(() => api.setEdits(photoId, patch), true);
        }}
      >
        <input className="input" placeholder={t.edits_label} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={64} />
        <input className="input" placeholder={t.edits_keywords} value={keywords} onChange={(e) => setKeywords(e.target.value)} />
        <button className="btn" type="submit" disabled={busy}>
          <Save size={14} /> {t.edits_save}
        </button>
      </form>
      <p className="muted small edits-recipe" title={t.edits_recipe}>
        {recipe.length ? `${t.edits_recipe}: ${recipe.join(" · ")}` : t.edits_no_recipe}
      </p>
      <RecipeExposure key={photoId} photoId={photoId} value={edits.recipe.exposure} busy={busy} t={t}
        onSave={(exposure) => run(() => api.setEdits(photoId, { recipe: { exposure } }), true)} />
      <RecipeWhiteBalance key={`wb:${photoId}`} photoId={photoId} recipe={edits.recipe} busy={busy} t={t}
        onSave={(recipe) => run(() => api.setEdits(photoId, { recipe }), true)} />
      <RecipeDevelop key={`dev:${photoId}`} photoId={photoId} recipe={edits.recipe} busy={busy} t={t}
        onSave={(recipe) => run(() => api.setEdits(photoId, { recipe }), true)} />
      {importedCount > 0 && (
        <p className="muted small" title={Object.keys(edits.imported_not_applied?.crs ?? {}).join(", ")}>
          {t.imported_not_applied(importedCount)}
        </p>
      )}
      <div className="sidecar-row">
        <FileText size={14} />
        <span className="small">
          <strong>{t.sidecar_title}</strong>:{" "}
          {!sidecar.exists
            ? t.sidecar_none
            : sidecar.written_by === "daguerre"
              ? t.sidecar_by_daguerre
              : sidecar.written_by === "invalid"
                ? t.sidecar_invalid
                : t.sidecar_by_foreign}
          {sidecar.exists && sidecar.changed_on_disk && <span className="muted"> {t.sidecar_changed}</span>}
        </span>
      </div>
      {sidecar.named_with_extension && <p className="muted small">{t.sidecar_shared_name}</p>}
      <div className="sidecar-actions">
        <button className="btn" disabled={busy || !sidecar.exists} onClick={() => run(() => api.readSidecar(photoId))}>
          <RefreshCw size={14} /> {t.sidecar_reread}
        </button>
        <button
          className="btn"
          disabled={busy || !edits.write_sidecars}
          title={!edits.write_sidecars ? t.sidecar_write_off : undefined}
          onClick={() => run(() => api.writeSidecar(photoId))}
        >
          <FileText size={14} /> {t.sidecar_write}
        </button>
      </div>
      {!edits.write_sidecars && <p className="muted small">{t.sidecar_write_off}</p>}
      {msg && <p className="muted small">{msg}</p>}
      {error && <p className="error-text small">{error}</p>}
    </section>
  );
}
