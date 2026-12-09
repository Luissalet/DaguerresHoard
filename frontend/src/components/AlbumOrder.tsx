import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { api, errorText, fileName } from "../api";
import type { Dict } from "../i18n";
import type { Album } from "../types";
import "./album-order.css";

interface Props {
  album: Album;
  t: Dict;
  onCancel: () => void;
  onSaved: (album: Album) => void;
}

export default function AlbumOrder({ album, t, onCancel, onSaved }: Props) {
  const [photos, setPhotos] = useState(album.photos ?? []);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const changed = photos.some((photo, index) => album.photos?.[index]?.id !== photo.id);

  function move(index: number, offset: number) {
    setPhotos(current => {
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
      onSaved(await api.setAlbumOrder(album.id, photos.map(photo => photo.id)));
    } catch (failure) {
      setError(errorText(failure));
      setPending(false);
    }
  }

  return <section aria-label={t.album_order}>
    <ol className="album-order">
      {photos.map((photo, index) => {
        const name = fileName(photo.path);
        return <li key={photo.id}>
          <img src={photo.thumbnail_url} alt="" loading="lazy" />
          <span className="album-order__name">{index + 1}. {name}</span>
          <button className="btn" type="button" aria-label={t.album_order_up + ": " + name}
            disabled={pending || index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
          <button className="btn" type="button" aria-label={t.album_order_down + ": " + name}
            disabled={pending || index === photos.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
        </li>;
      })}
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
