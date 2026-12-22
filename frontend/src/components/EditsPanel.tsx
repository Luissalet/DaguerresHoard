import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../api";
import { changedFields, editsPatch, parseKeywords, rebaseForm } from "../copilot-context";
import { useCopilotForm, useCopilotRefresh } from "../copilot-hooks";
import type { Dict } from "../i18n";
import type { PhotoEdits } from "../types";
import Icon from "../icons";

interface Props {
  photoId: string;
  t: Dict;
  // the recipe's exposure becomes the starting point of the exposure slider below
  onExposure?: (ev: number) => void;
}

interface FormValues {
  label: string;
  keywords: string;
}

const normKeywords = (text: string) => parseKeywords(text).join(", ");

export default function EditsPanel({ photoId, t, onExposure }: Props) {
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
  useCopilotRefresh(() => {
    const scope = lifetime.current;
    api
      .getEdits(photoId)
      .then((e) => {
        if (isCurrent(scope)) adopt(e, true);
      })
      .catch(() => {});
  });

  const changed = () => changedFields(baseRef.current, formRef.current);
  useCopilotForm(() => (edits ? { kind: "photo-edits", object_id: photoId, dirty: Object.keys(changed()).length > 0, fields: changed() } : null));

  async function run(fn: () => Promise<PhotoEdits>, keepTyped = true) {
    const scope = lifetime.current;
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const updated = await fn();
      if (!isCurrent(scope)) return;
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
  const sidecar = edits.sidecar;
  const importedCount = edits.imported_not_applied ? Object.keys(edits.imported_not_applied.crs).length : 0;

  return (
    <section className="edits-panel" aria-label={t.edits_title}>
      <div className="linea">
        <span className="estrellas" role="group" aria-label={t.edits_rating}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              disabled={busy}
              aria-label={`${n}`}
              aria-pressed={n <= rating}
              onClick={() => run(() => api.setEdits(photoId, { rating: rating === n ? 0 : n }))}
            >
              <Icon name="star" filled={n <= rating} />
            </button>
          ))}
        </span>
        <span className="h-crece" />
        <button
          type="button"
          className="h-btn h-btn-0 h-btn-s"
          aria-pressed={rating < 0}
          title={t.edits_reject_help}
          disabled={busy}
          onClick={() => run(() => api.setEdits(photoId, { rating: rating < 0 ? 0 : -1 }))}
        >{rating < 0 ? t.edits_unreject : t.edits_reject}</button>
      </div>
      <form
        className="formulario"
        onSubmit={(e) => {
          e.preventDefault();
          // only what the user changed: an edit the assistant made meanwhile to the rest survives
          const patch = editsPatch(changed());
          if (Object.keys(patch).length === 0) return;
          run(() => api.setEdits(photoId, patch), true);
        }}
      >
        <input className="h-campo" placeholder={t.edits_keywords} aria-label={t.edits_keywords} value={keywords} onChange={(e) => setKeywords(e.target.value)} />
        <div className="linea"><input className="h-campo" placeholder={t.edits_label} aria-label={t.edits_label} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={64} />
          <button className="h-btn" type="submit" disabled={busy || !Object.keys(changed()).length}>{t.edits_save}</button></div>
      </form>
      {importedCount > 0 && (
        <p className="nota" title={Object.keys(edits.imported_not_applied?.crs ?? {}).join(", ")}>
          {t.imported_not_applied(importedCount)}
        </p>
      )}
      <details>
        <summary>{t.sidecar_title}: {!sidecar.exists
          ? t.sidecar_none
          : sidecar.written_by === "daguerre"
            ? t.sidecar_by_daguerre
            : sidecar.written_by === "invalid"
              ? t.sidecar_invalid
              : t.sidecar_by_foreign}</summary>
        {sidecar.exists && sidecar.changed_on_disk && <p className="nota">{t.sidecar_changed}</p>}
        {sidecar.named_with_extension && <p className="nota">{t.sidecar_shared_name}</p>}
        <div className="linea">
          <button type="button" className="h-btn h-btn-s" disabled={busy || !sidecar.exists} onClick={() => run(() => api.readSidecar(photoId))}>{t.sidecar_reread}</button>
          <button type="button" className="h-btn h-btn-s" disabled={busy || !edits.write_sidecars} onClick={() => run(() => api.writeSidecar(photoId))}>{t.sidecar_write}</button>
        </div>
        {!edits.write_sidecars && <p className="nota">{t.sidecar_write_off}</p>}
      </details>
      {msg && <p className="nota" role="status">{msg}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </section>
  );
}
