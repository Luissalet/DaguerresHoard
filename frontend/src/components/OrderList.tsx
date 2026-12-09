import { useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { errorText } from "../api";
import type { Dict } from "../i18n";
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
  onSave: (keys: string[], removed: string[]) => Promise<void>;
}

export default function OrderList({ items, t, label, onCancel, onSave, removeLabel }: Props) {
  const [ordered, setOrdered] = useState(items);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const changed = ordered.length !== items.length || ordered.some((item, index) => items[index]?.key !== item.key);

  function move(index: number, offset: number) {
    setOrdered(current => {
      const updated = [...current];
      const next = index + offset;
      [updated[index], updated[next]] = [updated[next], updated[index]];
      return updated;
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
    <ol className={removeLabel ? "album-order album-order--with-remove" : "album-order"}>
      {ordered.map(({ key, name, preview }, index) => <li key={key}>
          <img src={preview} alt="" loading="lazy" />
          <span className="album-order__name">{index + 1}. {name}</span>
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
