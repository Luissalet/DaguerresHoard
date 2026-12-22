import { useState } from "react";
import { api, errorText } from "../api";
import { dict, type Dict } from "../i18n";
import type { Photo } from "../types";
import "./selection-album.css";

export default function BatchKeywords({ photos, t }: { photos: Photo[]; t: Dict }) {
  const es = t === dict.es;
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.addPhotoKeywords>> | null>(null);
  const [error, setError] = useState("");
  const ids = photos.filter(photo => !photo.video_id).map(photo => photo.id);
  const keywords = draft.split(",").map(word => word.trim()).filter(Boolean);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setResult(null);
    setError("");
    try {
      setResult(await api.addPhotoKeywords(ids, keywords));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return <section className="selection-album" aria-label={es ? "Etiquetar selección" : "Tag selection"}>
    <form className="selection-album__form" onSubmit={save}>
      <label>
        <span>{t.edits_keywords}</span>
        <input className="input" value={draft} onChange={event => {
          setDraft(event.target.value);
          setResult(null);
        }} disabled={pending} />
      </label>
      <button className="btn btn-primary" type="submit" disabled={pending || !ids.length || !keywords.length}>
        {pending ? t.loading : (es ? "Añadir palabras clave" : "Add keywords")}
      </button>
    </form>
    {error && <p className="error-text small" role="alert">{error}</p>}
    {result && <p className="muted small" role="status">{es
      ? `Fotos guardadas: ${result.updated.length}. Parciales: ${result.partial.length}. Sin guardar: ${result.failed.length}.`
      : `Photos saved: ${result.updated.length}. Partial: ${result.partial.length}. Unsaved: ${result.failed.length}.`}</p>}
  </section>;
}
