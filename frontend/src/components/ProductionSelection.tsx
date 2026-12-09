import { useEffect, useState } from "react";
import { api, errorText, fileName } from "../api";
import { dict, type Dict } from "../i18n";
import type { Photo, ProductionBoardSummary } from "../types";
import "./selection-album.css";

export default function ProductionSelection({ photos, t, initialTitle = "", albumId }: {
  photos: Photo[];
  t: Dict;
  initialTitle?: string;
  albumId?: string;
}) {
  const es = t === dict.es;
  const [title, setTitle] = useState(initialTitle);
  const [boards, setBoards] = useState<ProductionBoardSummary[] | null>(null);
  const [boardId, setBoardId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.listProduction().then(items => { if (active) setBoards(items); })
      .catch(failure => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const ids = photos.map(photo => photo.id);
      const board = boardId
        ? await api.appendProductionPhotos(boardId, ids, albumId)
        : await api.createProduction(title.trim() || (es ? "Selección de fotos" : "Photo selection"), ids, albumId);
      location.assign("/photos/?board=" + encodeURIComponent(board.id));
    } catch (failure) {
      setError(errorText(failure));
      setSaving(false);
    }
  }

  return <section className="selection-album">
    {photos.length > 0 ? <ol>{photos.map(photo => <li key={photo.id}>{fileName(photo.path)}</li>)}</ol>
      : <p className="muted">{t.export_choose}</p>}
    <form className="selection-album__form" onSubmit={save}>
      {!!boards?.length && <label>
        <span>{es ? "Tablero de destino" : "Destination board"}</span>
        <select className="input" value={boardId} disabled={saving} onChange={event => setBoardId(event.target.value)}>
          <option value="">{es ? "Nuevo tablero" : "New board"}</option>
          {boards.map(board => <option key={board.id} value={board.id}>{board.title}</option>)}
        </select>
      </label>}
      {!boardId && <label>
        <span>{es ? "Título del tablero" : "Board title"}</span>
        <input className="input" value={title} disabled={saving} onChange={event => setTitle(event.target.value)} />
      </label>}
      <button className="btn btn-primary" type="submit" disabled={saving || !photos.length}>
        {saving ? t.loading : boardId ? (es ? "Añadir al tablero" : "Add to board") : (es ? "Crear tablero" : "Create board")}
      </button>
    </form>
    {error && <p className="error-text" role="alert">{error}</p>}
  </section>;
}
