import { useState } from "react";
import { api, errorText } from "../api";
import { dict, type Dict } from "../i18n";
import type { ProductionBoard } from "../types";

export default function ProductionShotCaptions({ board, t, onSaved }: {
  board: ProductionBoard;
  t: Dict;
  onSaved: (board: ProductionBoard) => void;
}) {
  const es = t === dict.es;
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const changes = board.shots.flatMap(({ key, caption }) => (
    drafts[key] !== undefined && drafts[key].trim() !== caption ? [[key, drafts[key]] as const] : []
  ));

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      onSaved(await api.setProductionShotCaptions(board.id, Object.fromEntries(changes)));
      setDrafts({});
      setSaved(true);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return <details className="selection-album production-shot-selection production-shot-captions"
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{es ? "Editar pies de tomas" : "Edit shot captions"}</summary>
    {open && <form className="production-send__form" onSubmit={save}>
      {board.shots.map((shot, index) => <label key={shot.key}>
        <span>{index + 1}. {shot.name}</span>
        <input className="input" value={drafts[shot.key] ?? shot.caption} disabled={pending}
          onChange={event => {
            const value = event.target.value;
            setDrafts(current => ({ ...current, [shot.key]: value }));
            setSaved(false);
          }} />
      </label>)}
      <button className="btn btn-primary" type="submit" disabled={pending || !changes.length}>
        {pending ? t.loading : (es ? "Guardar pies" : "Save captions")}
      </button>
      {saved && <p role="status">{es ? "Pies guardados." : "Captions saved."}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </form>}
  </details>;
}
