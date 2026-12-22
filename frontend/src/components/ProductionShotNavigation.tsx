import { useState } from "react";
import { dict, type Dict } from "../i18n";
import type { ProductionBoard } from "../types";
import { formatProductionTime } from "./production-time";

function fold(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export default function ProductionShotNavigation({ board, selected, onSelect, t }: {
  board: ProductionBoard;
  selected: string | null;
  onSelect: (key: string) => void;
  t: Dict;
}) {
  const es = t === dict.es;
  const [query, setQuery] = useState("");
  const words = fold(query).trim().split(/\s+/).filter(Boolean);
  const matches = board.shots.flatMap((shot, index) => {
    if (!words.length) return [{ shot, index }];
    const text = fold(shot.caption + " " + shot.name);
    return words.every(word => text.includes(word)) ? [{ shot, index }] : [];
  });
  const selectedIsVisible = matches.some(({ shot }) => shot.key === selected);

  return <div className="production-shot-navigation">
    {board.shots.length > 1 && <label>
      <span>{es ? "Buscar toma" : "Find a shot"}</span>
      <input className="input" type="search" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && words.length && matches.length === 1) {
            event.preventDefault();
            onSelect(matches[0].shot.key);
          }
        }} />
    </label>}
    <label>
      <span>{es ? "Ir a una toma" : "Go to a shot"}</span>
      <select className="input" value={selectedIsVisible ? selected ?? "" : ""} disabled={!matches.length}
        onChange={event => onSelect(event.target.value)}>
        <option value="" disabled>{es ? "Elegir toma" : "Choose a shot"}</option>
        {matches.map(({ shot, index }) => <option value={shot.key} key={shot.key}>
          {index + 1}. {shot.caption || shot.name} · {formatProductionTime(shot.start_ms, t)}
        </option>)}
      </select>
    </label>
    {!matches.length && <p className="muted production-shot-navigation__empty" role="status">
      {es ? "No hay tomas que coincidan." : "No shots match your search."}
    </p>}
    <p className="muted">{es ? "Duración total" : "Total duration"} · {formatProductionTime(board.total_duration_ms, t)}</p>
  </div>;
}
