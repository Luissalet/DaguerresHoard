import { useEffect, useState } from "react";
import { api, errorText } from "../api";
import { dict, type Dict } from "../i18n";
import type { ProductionBoard, ProductionBoardSummary, ProductionRevision } from "../types";
import ProductionShotPicker from "./ProductionShotPicker";

export default function ProductionBoardAppend({ boardId, t, onSaved }: {
  boardId: string;
  t: Dict;
  onSaved: (board: ProductionBoard, firstShot: string) => void;
}) {
  const es = t === dict.es;
  const [open, setOpen] = useState(false);
  const [boards, setBoards] = useState<ProductionBoardSummary[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [sourceRevision, setSourceRevision] = useState("");
  const [revisions, setRevisions] = useState<ProductionRevision[]>([]);
  const [source, setSource] = useState<ProductionBoard | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setError("");
    api.listProduction().then(items => {
      if (active) setBoards(items.filter(item => item.id !== boardId));
    }).catch(failure => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, [open, boardId, attempt]);

  useEffect(() => {
    if (!open || !sourceId) return;
    let active = true;
    setError("");
    setSource(null);
    Promise.all([
      api.getProduction(sourceId, sourceRevision || undefined),
      api.listProductionRevisions(sourceId),
    ]).then(([board, versions]) => {
      if (!active) return;
      setSource(board);
      setRevisions(versions);
      setPicked(board.shots.map(shot => shot.key));
    }).catch(failure => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, [open, sourceId, sourceRevision, attempt]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!source || !picked.length) return;
    setPending(true);
    setSaveError("");
    try {
      const { appended_shot_keys, ...board } = await api.appendProductionBoard(boardId, {
        source_id: source.id, source_revision: source.revision, shot_keys: picked,
      });
      setOpen(false);
      onSaved(board, appended_shot_keys[0]);
    } catch (failure) {
      setSaveError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return <details className="selection-album production-shot-selection production-board-append" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{es ? "Traer tomas de otro tablero" : "Bring shots from another board"}</summary>
    {open && <form className="production-send__form" onSubmit={save}>
      {boards?.length === 0 && <p role="status">{es ? "Todavía no hay otros tableros." : "There are no other boards yet."}</p>}
      {!!boards?.length && <label>{es ? "Tablero de origen" : "Source board"}
        <select className="input" value={sourceId} onChange={event => {
          setSourceId(event.target.value);
          setSourceRevision("");
          setRevisions([]);
          setSource(null);
          setSaveError("");
        }}>
          <option value="">{es ? "Elegir tablero" : "Choose board"}</option>
          {boards.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
        </select>
      </label>}
      {!!revisions.length && sourceId && <label>{es ? "Revisión de origen" : "Source revision"}
        <select className="input" value={sourceRevision} onChange={event => {
          setSourceRevision(event.target.value);
          setSource(null);
          setSaveError("");
        }}>
          <option value="">{es ? "Actual" : "Current"}</option>
          {revisions.filter(item => !item.current || item.ref.revision === sourceRevision).map(item =>
            <option key={item.ref.revision} value={item.ref.revision}>{item.ref.revision.slice(0, 8)}</option>)}
        </select>
      </label>}
      {!error && (!boards || (sourceId && !source)) && <p role="status">{t.loading}</p>}
      {error && <p className="error-text" role="alert">{error}{" "}
        <button className="btn" type="button" onClick={() => setAttempt(value => value + 1)}>{t.albums_search_retry}</button>
      </p>}
      {source && !source.shots.length && <p role="status">{es ? "Esta revisión no tiene tomas." : "This revision has no shots."}</p>}
      {source && !!source.shots.length && <>
        <ProductionShotPicker shots={source.shots} selected={picked} onChange={setPicked} t={t} shortcuts />
        <button className="btn btn-primary" type="submit" disabled={pending || !picked.length}>
          {pending ? t.loading : (es ? "Añadir tomas al tablero" : "Add shots to board")}
        </button>
      </>}
      {saveError && <p className="error-text" role="alert">{saveError}</p>}
    </form>}
  </details>;
}
