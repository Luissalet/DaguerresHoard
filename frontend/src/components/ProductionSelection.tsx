import { useEffect, useState } from "react";
import { api, errorText, fileName, type ProductionPick } from "../api";
import { dict, type Dict } from "../i18n";
import type { Photo, ProductionBoardSummary } from "../types";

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
  const [analysing, setAnalysing] = useState(false);
  const [review, setReview] = useState<{ key: string; groups: ProductionPick[][]; ids: Set<string> } | null>(null);
  const key = JSON.stringify(photos.map(photo => photo.id));
  const active = review?.key === key ? review : null;
  const chosen = active ? photos.filter(photo => active.ids.has(photo.id)) : photos;
  const byId = new Map(photos.map(photo => [photo.id, photo]));
  const reasons = es
    ? { unique: "Toma única", rating: "Mayor valoración", quality: "Detalle y exposición", alternative: "Alternativa",
        rejected: "Rechazada", unmeasured: "Sin vista previa", eligible: "Única sin rechazar", first: "Empate en calidad" }
    : { unique: "Single shot", rating: "Higher rating", quality: "Detail and exposure", alternative: "Alternative",
        rejected: "Rejected", unmeasured: "No preview", eligible: "Only non-rejected shot", first: "Equal quality" };

  useEffect(() => { setReview(null); }, [key]);

  async function analyse() {
    setAnalysing(true);
    setError("");
    try {
      const result = await api.suggestProductionPhotos(photos.map(photo => photo.id));
      setReview({ key, groups: result.groups, ids: new Set(result.photo_ids) });
    } catch (failure) {
      setError(errorText(failure));
    } finally { setAnalysing(false); }
  }

  function change(id: string, group?: ProductionPick[]) {
    if (!active) return;
    const ids = new Set(active.ids);
    if (group) group.forEach(shot => ids.delete(shot.photo_id));
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    setReview({ ...active, ids });
  }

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
      const ids = chosen.map(photo => photo.id);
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
    {active ? <div data-production-review>
      <div className="toolbar">
        <strong aria-live="polite">{chosen.length} / {photos.length} {es ? "para el montaje" : "for production"}</strong>
        <button type="button" className="h-btn" disabled={saving} onClick={() => setReview(null)}>
          {es ? "Volver a todas" : "Use all photos"}
        </button>
      </div>
      <p className="muted">{es
        ? "Se comparan miniaturas consecutivas. Las estrellas tienen prioridad. Marca las fotos que quieras conservar, en el orden original."
        : "Adjacent previews are compared. Stars take priority. Check the photos to keep, in the original order."}</p>
      <div className="production-picks" role="region" aria-label={es ? "Comparar tomas" : "Compare shots"}>
        {active.groups.map((group, i) => <fieldset key={group[0].photo_id} disabled={saving} style={{ flexBasis: Math.min(group.length, 6) * 226 }}>
          <legend>{es ? "Grupo" : "Group"} {i + 1}, {group.length}</legend>
          <div className="production-picks__grid">
            {group.map(shot => {
              const photo = byId.get(shot.photo_id)!;
              const included = active.ids.has(photo.id);
              return <div key={photo.id} className="production-picks__item" data-included={included}>
                <label>
                  <img src={photo.thumbnail_url} alt="" loading="lazy" />
                  <span><input type="checkbox" className="h-cas" checked={included} onChange={() => change(photo.id)} />
                    {fileName(photo.path)}</span>
                </label>
                <span>{shot.selected && <b>{es ? "Sugerida" : "Suggested"}, </b>}{reasons[shot.reason]}</span>
                {shot.rating > 0 && <span className="production-picks__stars">{"★".repeat(shot.rating)}</span>}
                {shot.detail !== null && <small className="muted">
                  {es ? "Detalle" : "Detail"} {Math.round(shot.detail)}, {shot.clipped_pct}% {es ? "en tonos extremos" : "at tonal extremes"}
                </small>}
                {group.length > 1 && <button className="h-btn" type="button" onClick={() => change(photo.id, group)}>
                  {es ? "Solo esta del grupo" : "Only this one in group"}
                </button>}
              </div>;
            })}
          </div>
        </fieldset>)}
      </div>
    </div> : photos.length > 0 ? <>
      <ol className="selection-album__photos">{photos.map(photo => <li key={photo.id}><img src={photo.thumbnail_url} alt={fileName(photo.path)} title={fileName(photo.path)} loading="lazy" /></li>)}</ol>
      {photos.length <= 250 ? <button className="h-btn" type="button" disabled={saving || analysing} onClick={analyse}>
        {analysing ? t.loading : (es ? "Sugerir tomas" : "Suggest shots")}
      </button> : <p className="muted">{es ? "Selecciona hasta 250 fotos para comparar tomas." : "Select up to 250 photos to compare shots."}</p>}
    </> : <p className="muted">{t.export_choose}</p>}
    <form className="selection-album__form" onSubmit={save}>
      {!!boards?.length && <label>
        <span>{es ? "Tablero de destino" : "Destination board"}</span>
        <select className="h-sel" value={boardId} disabled={saving} onChange={event => setBoardId(event.target.value)}>
          <option value="">{es ? "Nuevo tablero" : "New board"}</option>
          {boards.map(board => <option key={board.id} value={board.id}>{board.title}</option>)}
        </select>
      </label>}
      {!boardId && <label>
        <span>{es ? "Título del tablero" : "Board title"}</span>
        <input className="h-campo" value={title} disabled={saving} onChange={event => setTitle(event.target.value)} />
      </label>}
      <button className="h-btn h-btn-1" type="submit" disabled={saving || analysing || !chosen.length}>
        {saving ? t.loading : boardId ? (es ? "Añadir al tablero" : "Add to board") : (es ? "Crear tablero" : "Create board")}
      </button>
    </form>
    {error && <p className="error-text" role="alert">{error}</p>}
  </section>;
}
