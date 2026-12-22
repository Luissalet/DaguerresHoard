import { dict, type Dict } from "../i18n";
import type { ProductionShot } from "../types";

export default function ProductionShotPicker({ shots, selected, onChange, t, shortcuts = false }: {
  shots: ProductionShot[];
  selected: string[];
  onChange: (keys: string[]) => void;
  t: Dict;
  shortcuts?: boolean;
}) {
  const es = t === dict.es;
  const chosen = new Set(selected);
  return <fieldset>
    <legend>{es ? "Tomas del tablero" : "Board shots"}</legend>
    {shortcuts && <div className="toolbar production-shot-picker__shortcuts">
      <button className="h-btn" type="button" onClick={() => onChange(shots.map(shot => shot.key))}>
        {es ? "Marcar todas" : "Select all"}
      </button>
      <button className="h-btn" type="button" onClick={() => onChange([])}>
        {es ? "Desmarcar todas" : "Deselect all"}
      </button>
    </div>}
    {shots.map((shot, index) => <label key={shot.key} className="production-shot-option">
      <input type="checkbox" className="h-cas" checked={chosen.has(shot.key)} onChange={event => {
        onChange(event.target.checked ? [...selected, shot.key] : selected.filter(key => key !== shot.key));
      }} />
      <img src={shot.preview_url} alt="" loading="lazy" />
      <span>{index + 1}. {shot.caption || shot.name}</span>
    </label>)}
  </fieldset>;
}
