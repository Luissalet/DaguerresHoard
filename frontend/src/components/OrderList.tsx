import { useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { errorText } from "../api";
import { dict, type Dict } from "../i18n";
import "./album-order.css";

interface OrderItem {
  key: string;
  name: string;
  preview: string;
}

interface Props {
  items: OrderItem[];
  t: Dict;
  label: string;
  onCancel: () => void;
  removeLabel?: string;
  batchMove?: boolean;
  onSave: (keys: string[], removed: string[]) => Promise<void>;
}

export default function OrderList({ items, t, label, onCancel, onSave, removeLabel, batchMove = false }: Props) {
  const es = t === dict.es;
  const [ordered, setOrdered] = useState(items);
  const [picked, setPicked] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const changed = ordered.length !== items.length || ordered.some((item, index) => items[index]?.key !== item.key);
  const selected = new Set(picked);
  const canMoveGroup = ordered.some(item => selected.has(item.key));

  function move(index: number, offset: number) {
    setOrdered(current => {
      const updated = [...current];
      const next = index + offset;
      [updated[index], updated[next]] = [updated[next], updated[index]];
      return updated;
    });
  }

  // a row dragged over another takes its place
  function place(key: string, over: string) {
    setOrdered(current => {
      const from = current.findIndex(item => item.key === key);
      const to = current.findIndex(item => item.key === over);
      if (from < 0 || to < 0 || from === to) return current;
      const updated = [...current];
      updated.splice(to, 0, ...updated.splice(from, 1));
      return updated;
    });
  }

  function moveGroup(toStart: boolean) {
    setOrdered(current => {
      const group = current.filter(item => selected.has(item.key));
      const rest = current.filter(item => !selected.has(item.key));
      return toStart ? [...group, ...rest] : [...rest, ...group];
    });
  }

  async function save() {
    setPending(true);
    setError("");
    try {
      const keys = ordered.map(item => item.key);
      const remaining = new Set(keys);
      await onSave(keys, items.filter(item => !remaining.has(item.key)).map(item => item.key));
    } catch (failure) {
      setError(errorText(failure));
      setPending(false);
    }
  }

  return <section aria-label={label}>
    {ordered.length === 0 && <p className="muted" role="status">{t.photos_count(0)}</p>}
    {batchMove && ordered.length > 1 && <div className="toolbar album-order__batch">
      <button className="btn" type="button" disabled={pending || !canMoveGroup} onClick={() => moveGroup(true)}>
        {es ? "Mover al principio" : "Move to start"}
      </button>
      <button className="btn" type="button" disabled={pending || !canMoveGroup} onClick={() => moveGroup(false)}>
        {es ? "Mover al final" : "Move to end"}
      </button>
    </div>}
    <ol className={removeLabel ? "album-order album-order--with-remove" : "album-order"}>
      {ordered.map(({ key, name, preview }, index) => <li key={key} draggable={!pending} data-dragging={dragging === key || undefined}
          onDragStart={event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", key); setDragging(key); }}
          onDragOver={event => { if (dragging) { event.preventDefault(); if (dragging !== key) place(dragging, key); } }}
          onDrop={event => { if (dragging) event.preventDefault(); }} onDragEnd={() => setDragging(null)}>
          <img src={preview} alt="" loading="lazy" draggable={false} />
          {batchMove && ordered.length > 1 ? <label className="album-order__name album-order__pick">
            <input type="checkbox" checked={selected.has(key)} disabled={pending} onChange={event => {
              const checked = event.target.checked;
              setPicked(current => checked ? [...current, key] : current.filter(item => item !== key));
            }} />
            <span>{index + 1}. {name}</span>
          </label> : <span className="album-order__name">{index + 1}. {name}</span>}
          <button className="btn" type="button" aria-label={t.album_order_up + ": " + name}
            disabled={pending || index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
          <button className="btn" type="button" aria-label={t.album_order_down + ": " + name}
            disabled={pending || index === ordered.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
          {removeLabel && <button className="btn" type="button" aria-label={removeLabel + ": " + name} title={removeLabel}
            disabled={pending} onClick={() => setOrdered(current => current.filter(item => item.key !== key))}><X size={16} /></button>}
        </li>)}
    </ol>
    <div className="toolbar">
      <button className="btn btn-primary" type="button" onClick={save} disabled={pending || !changed}>
        {pending ? t.loading : removeLabel ? t.save : t.album_order_save}
      </button>
      <button className="btn" type="button" disabled={pending} onClick={onCancel}>{t.cancel}</button>
    </div>
    {error && <p className="error-text small" role="alert">{error}</p>}
  </section>;
}
