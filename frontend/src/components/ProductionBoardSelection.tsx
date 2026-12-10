import { useState } from "react";
import { dict, type Dict } from "../i18n";
import type { ProductionBoard } from "../types";

export default function ProductionBoardSelection({ board, t, pending, create }: {
  board: ProductionBoard;
  t: Dict;
  pending: boolean;
  create: (keys: string[], title: string) => void;
}) {
  const es = t === dict.es;
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState(board.title + (es ? " (selección)" : " (selection)"));
  const keys = board.shots.filter(shot => picked.includes(shot.key)).map(shot => shot.key);

  return <details className="selection-album production-copy-selection">
    <summary>{es ? "Crear tablero con tomas elegidas" : "Create board from selected shots"}</summary>
    <form className="production-send__form" onSubmit={event => {
      event.preventDefault();
      create(keys, title);
    }}>
      <label>{es ? "Nombre del nuevo tablero" : "New board name"}
        <input className="input" value={title} onChange={event => setTitle(event.target.value)} />
      </label>
      <fieldset>
        <legend>{es ? "Tomas del tablero" : "Board shots"}</legend>
        {board.shots.map((shot, index) => <label key={shot.key} className="production-shot-option">
          <input type="checkbox" checked={picked.includes(shot.key)} onChange={event => {
            const checked = event.target.checked;
            setPicked(current => checked ? [...current, shot.key] : current.filter(key => key !== shot.key));
          }} />
          <img src={shot.preview_url} alt="" loading="lazy" />
          <span>{index + 1}. {shot.caption || shot.name}</span>
        </label>)}
      </fieldset>
      <button className="btn btn-primary" type="submit" disabled={pending || !keys.length}>
        {pending ? t.loading : (es ? "Crear tablero" : "Create board")}
      </button>
    </form>
  </details>;
}
