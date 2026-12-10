import { useState } from "react";
import { api, errorText } from "../api";
import { dict, type Dict } from "../i18n";
import type { ProductionBoard } from "../types";
import ProductionShotPicker from "./ProductionShotPicker";
import { formatProductionTime } from "./production-time";

export default function ProductionShotDurations({ board, t, onSaved }: {
  board: ProductionBoard;
  t: Dict;
  onSaved: (board: ProductionBoard) => void;
}) {
  const es = t === dict.es;
  const [picked, setPicked] = useState(() => board.shots.map(shot => shot.key));
  const [seconds, setSeconds] = useState(() => String(board.shots[0].duration_ms / 1000));
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const chosen = new Set(picked);
  const shots = board.shots.filter(shot => chosen.has(shot.key));
  const duration = Math.round(Number(seconds) * 1000);
  const total = shots.reduce((time, shot) => time + duration - shot.duration_ms, board.total_duration_ms);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setSaved(false);
    setError("");
    try {
      onSaved(await api.setProductionShotDurations(board.id, duration, shots.map(shot => shot.key)));
      setSaved(true);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return <details className="selection-album production-shot-selection production-shot-durations">
    <summary>{es ? "Ajustar duración de tomas" : "Set shot durations"}</summary>
    <form className="production-send__form" onSubmit={save}>
      <label>{es ? "Duración por toma (s)" : "Duration per shot (s)"}
        <input className="input" type="number" min="0" step="0.001" required value={seconds}
          onChange={event => { setSeconds(event.target.value); setSaved(false); }} />
      </label>
      <ProductionShotPicker shots={board.shots} selected={picked} t={t} shortcuts
        onChange={keys => { setPicked(keys); setSaved(false); }} />
      {seconds !== "" && <output className="muted">{es ? "Duración total tras el cambio" : "Total duration after the change"}
        {" · "}{formatProductionTime(total, t)}
      </output>}
      <button className="btn btn-primary" type="submit" disabled={pending || !shots.length}>
        {pending ? t.loading : (es ? "Aplicar duración" : "Apply duration")}
      </button>
      {saved && <p role="status">{es ? "Duración guardada." : "Duration saved."}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </form>
  </details>;
}
