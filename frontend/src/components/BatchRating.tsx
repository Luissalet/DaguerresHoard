import { useState } from "react";
import { errorText } from "../api";
import { dict, type Dict } from "../i18n";
import type { Photo } from "../types";
import "./selection-album.css";

interface RatingResult {
  updated: string[];
  failed: string[];
}

export default function BatchRating({ photos, t }: { photos: Photo[]; t: Dict }) {
  const es = t === dict.es;
  const [rating, setRating] = useState("5");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<RatingResult | null>(null);
  const [error, setError] = useState("");
  const ids = photos.filter(photo => !photo.video_id).map(photo => photo.id);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setResult(null);
    setError("");
    try {
      const response = await fetch("/photos/api/photos/rating", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photo_ids: ids, rating: rating === "" ? null : Number(rating) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      setResult(data);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="selection-album" aria-label={es ? "Valorar selección" : "Rate selection"}>
      <form className="selection-album__form" onSubmit={save}>
        <label>
          <span>{t.edits_rating}</span>
          <select className="input" value={rating} onChange={event => setRating(event.target.value)} disabled={pending}>
            {[5, 4, 3, 2, 1, 0].map(value => <option key={value} value={value}>{value} {es ? "estrellas" : "stars"}</option>)}
            <option value="-1">{es ? "Rechazada" : "Rejected"}</option>
            <option value="">{es ? "Quitar valoración" : "Clear rating"}</option>
          </select>
        </label>
        <button type="submit" className="btn btn-primary" disabled={pending || !ids.length}>
          {pending ? t.loading : es ? `Guardar en ${ids.length} fotos` : `Save to ${ids.length} photos`}
        </button>
      </form>
      {error && <p role="alert" className="error-text">{error}</p>}
      {result && <p role="status">{es
        ? `Fotos guardadas: ${result.updated.length}. Sin guardar: ${result.failed.length}.`
        : `Photos saved: ${result.updated.length}. Unsaved: ${result.failed.length}.`}</p>}
    </section>
  );
}
