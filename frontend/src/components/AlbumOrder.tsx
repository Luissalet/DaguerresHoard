import { api, fileName } from "../api";
import type { Dict } from "../i18n";
import type { Album } from "../types";
import OrderList from "./OrderList";

interface Props {
  album: Album;
  t: Dict;
  onCancel: () => void;
  onSaved: (album: Album) => void;
}

export default function AlbumOrder({ album, t, onCancel, onSaved }: Props) {
  return <OrderList
    items={(album.photos ?? []).map(photo => ({ key: photo.id, name: fileName(photo.path), preview: photo.thumbnail_url }))}
    t={t} label={t.album_order} onCancel={onCancel}
    onSave={async keys => onSaved(await api.setAlbumOrder(album.id, keys))} />;
}
