import { useState } from "react";
import { api, errorText, fileName } from "../api";
import { dict, type Dict } from "../i18n";
import type { Photo } from "../types";
import "./selection-album.css";

export default function ProductionSelection({ photos, t }: { photos: Photo[]; t: Dict }) {
  const es = t === dict.es;
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const board = await api.createProduction(title.trim() || (es ? "Selección de fotos" : "Photo selection"),
        photos.map(photo => photo.id));
      location.assign("/photos/?board=" + encodeURIComponent(board.id));
    } catch (failure) {
      setError(errorText(failure));
      setSaving(false);
    }
  }

  return <section className="selection-album">
    {photos.length > 0 ? <ol>{photos.map(photo => <li key={photo.id}>{fileName(photo.path)}</li>)}</ol>
      : <p className="muted">{t.export_choose}</p>}
    <form className="selection-album__form" onSubmit={create}>
      <label>
        <span>{es ? "Título del tablero" : "Board title"}</span>
        <input className="input" value={title} onChange={event => setTitle(event.target.value)} />
      </label>
      <button className="btn btn-primary" type="submit" disabled={saving || !photos.length}>
        {saving ? t.loading : (es ? "Crear tablero" : "Create board")}
      </button>
    </form>
    {error && <p className="error-text" role="alert">{error}</p>}
  </section>;
}
