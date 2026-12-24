import { useState } from "react";
import { api } from "../api";
import { dict, type Dict } from "../i18n";
import type { PhotoDetail } from "../types";
import { useUnsaved } from "./liveDevelop";

interface Props {
  id: string;
  caption: string;
  t: Dict;
  onSaved: (detail: PhotoDetail) => void;
}

export default function CaptionEditor({ id, caption, t, onSaved }: Props) {
  const es = t === dict.es;
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  useUnsaved("caption", draft !== null && draft !== caption);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (draft === null || saving) return;
    setSaving(true);
    setError(false);
    try {
      onSaved(await api.setPhotoCaption(id, draft));
      setDraft(null);
      setSaved(true);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  return draft === null ? <>
    <button className="btn btn-block" type="button" onClick={() => { setDraft(caption); setSaved(false); }}>
      {es ? "Editar descripción" : "Edit caption"}
    </button>
    {saved && <p className="muted small" role="status">{es ? "Descripción guardada." : "Caption saved."}</p>}
  </> : (
    <form onSubmit={save} aria-busy={saving}>
      <textarea className="input btn-block" aria-label={t.caption} value={draft} rows={4}
        onChange={event => setDraft(event.target.value)} readOnly={saving} />
      <div className="toolbar">
        <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? t.loading : (es ? "Guardar descripción" : "Save caption")}</button>
        <button className="btn" type="button" disabled={saving} onClick={() => { setDraft(null); setError(false); }}>{t.cancel}</button>
      </div>
      {error && <p className="error-text small" role="alert">{es ? "No se ha podido guardar la descripción." : "Could not save the caption."}</p>}
    </form>
  );
}
