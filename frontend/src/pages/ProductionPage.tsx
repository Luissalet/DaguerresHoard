import { useEffect, useState } from "react";
import { api, errorText, fileName } from "../api";
import CopyFamilyAddress from "../components/CopyFamilyAddress";
import ProductionHandoffs from "../components/ProductionHandoffs";
import { useArrival } from "../components/use-arrival";
import { dict, type Dict } from "../i18n";
import type { Photo, ProductionBoard, ProductionBoardSummary, ProductionShot } from "../types";
import "./production.css";

function ShotEditor({ boardId, shot, index, t, onSaved }: {
  boardId: string;
  shot: ProductionShot;
  index: number;
  t: Dict;
  onSaved: (board: ProductionBoard) => void;
}) {
  const es = t === dict.es;
  const [caption, setCaption] = useState(shot.caption);
  const [seconds, setSeconds] = useState(String(shot.duration_ms / 1000));
  const [replacing, setReplacing] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Photo[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!replacing) return;
    let active = true;
    setMatches(null);
    const timer = window.setTimeout(() => {
      api.listPhotos({ limit: 18, text: query.trim() }).then(result => {
        if (active) setMatches(result.results);
      }).catch(failure => { if (active) setError(errorText(failure)); });
    }, query ? 120 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, replacing]);

  async function update(photoId?: string) {
    setPending(true);
    setError("");
    try {
      const updated = await api.updateShot(boardId, shot.key, photoId
        ? { photo_id: photoId }
        : { caption, duration_ms: Math.round(Number(seconds) * 1000) });
      onSaved(updated);
      setReplacing(false);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return <li className="production-shot">
    <img className="production-shot__preview" src={shot.preview_url} alt="" loading="lazy" />
    <div>
      <h3>{index + 1}. {shot.name}</h3>
      <form className="toolbar production-shot__fields" onSubmit={event => { event.preventDefault(); void update(); }}>
        <label><span>{es ? "Pie de foto" : "Caption"}</span>
          <input className="input" value={caption} onChange={event => setCaption(event.target.value)} />
        </label>
        <label><span>{es ? "Duración (s)" : "Duration (s)"}</span>
          <input className="input" type="number" min="0" step="0.001" required value={seconds}
            onChange={event => setSeconds(event.target.value)} />
        </label>
        <button className="btn" type="submit" disabled={pending || (caption === shot.caption && Number(seconds) * 1000 === shot.duration_ms)}>
          {t.save}
        </button>
      </form>
      <button className="btn" type="button" onClick={() => { setReplacing(!replacing); setError(""); }}
        aria-expanded={replacing} disabled={pending}>
        {es ? "Sustituir foto" : "Replace photo"}
      </button>
      {replacing && <div className="production-replace">
        <input className="input" type="search" aria-label={es ? "Buscar foto para sustituir" : "Find a replacement photo"}
          placeholder={es ? "Nombre o descripción" : "Name or caption"} value={query} onChange={event => setQuery(event.target.value)} autoFocus />
        <div className="production-replace__list">
          {matches?.map(photo => <button key={photo.id} className="btn" type="button" disabled={pending}
            onClick={() => void update(photo.id)}>
            <img src={photo.thumbnail_url} alt="" loading="lazy" />{fileName(photo.path)}
          </button>)}
        </div>
        {!matches && !error && <p className="muted" role="status">{t.loading}</p>}
        {matches?.length === 0 && <p className="muted">{t.no_results}</p>}
      </div>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  </li>;
}

export default function ProductionPage({ t, initialId }: { t: Dict; initialId: string | null }) {
  const es = t === dict.es;
  const [board, setBoard] = useState<ProductionBoard | null>(null);
  const [boards, setBoards] = useState<ProductionBoardSummary[] | null>(null);
  const [error, setError] = useState("");
  const titleRef = useArrival(Boolean(initialId && board));

  useEffect(() => {
    if (initialId) {
      api.getProduction(initialId).then(setBoard).catch(failure => setError(errorText(failure)));
    } else {
      api.listProduction().then(setBoards).catch(failure => setError(errorText(failure)));
    }
  }, [initialId]);

  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (board) return <section>
    <div className="toolbar">
      <a className="btn" href="/photos/?view=production">{t.nav_production}</a>
      <h2 className="section-title" ref={titleRef} tabIndex={-1}>{board.title}</h2>
      <CopyFamilyAddress uri={board.ref.uri} t={t} />
    </div>
    <ol className="production-shots">
      {board.shots.map((shot, index) => <ShotEditor key={shot.key + shot.source.revision + shot.caption + shot.duration_ms}
        boardId={board.id} shot={shot} index={index} t={t} onSaved={setBoard} />)}
    </ol>
    <ProductionHandoffs board={board} t={t} />
  </section>;
  if (!boards) return <p className="muted" role="status">{t.loading}</p>;
  return <section>
    {boards.length === 0 && <p className="muted">{es ? "Selecciona fotos en la biblioteca para crear un tablero." : "Select photos in the library to create a board."}</p>}
    {boards.map(item => <p key={item.id}>
      <a href={"/photos/?board=" + encodeURIComponent(item.id)}>{item.title}</a>
    </p>)}
  </section>;
}
