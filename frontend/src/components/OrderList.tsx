import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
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
  onSave: (keys: string[]) => Promise<void>;
}

export default function OrderList({ items, t, label, onCancel, onSave }: Props) {
  const [ordered, setOrdered] = useState(items);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const changed = ordered.some((item, index) => items[index]?.key !== item.key);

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
      await onSave(ordered.map(item => item.key));
    } catch (failure) {
      setError(errorText(failure));
      setPending(false);
    }
  }

  return <section aria-label={label}>
    <ol className="album-order">
      {ordered.map(({ key, name, preview }, index) => <li key={key}>
          <img src={preview} alt="" loading="lazy" />
          <span className="album-order__name">{index + 1}. {name}</span>
          <button className="btn" type="button" aria-label={t.album_order_up + ": " + name}
            disabled={pending || index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
          <button className="btn" type="button" aria-label={t.album_order_down + ": " + name}
            disabled={pending || index === ordered.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
        </li>)}
    </ol>
    <div className="toolbar">
      <button className="btn btn-primary" type="button" onClick={save} disabled={pending || !changed}>
        {pending ? t.loading : t.album_order_save}
      </button>
      <button className="btn" type="button" disabled={pending} onClick={onCancel}>{t.cancel}</button>
    </div>
    {error && <p className="error-text small" role="alert">{error}</p>}
  </section>;
}
