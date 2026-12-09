import { useState } from "react";
import { Link2 } from "lucide-react";
import { dict, type Dict } from "../i18n";

export default function AlbumShare({ id, t, showOpen = false }: { id: string; t: Dict; showOpen?: boolean }) {
  const es = t === dict.es;
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const album = encodeURIComponent(id);
  const uri = `hoard://daguerre/album/${album}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(uri);
      setNotice(es ? "Dirección copiada." : "Address copied.");
    } catch {
      setNotice(es ? "No se ha podido copiar la dirección." : "The address could not be copied.");
    }
  }

  async function publish() {
    setPending(true);
    setNotice("");
    try {
      const response = await fetch("/api/studio/album-publication", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ album_id: id }),
      });
      const result = await response.json();
      if (response.ok && result.ok) {
        setNotice(es ? "Álbum publicado en la memoria central." : "Album published to central memory.");
      } else if (response.ok && result.queued) {
        setNotice(es ? "Publicación pendiente. Vuelve a pulsar para reintentar." : "Publication queued. Press again to retry.");
      } else {
        throw new Error();
      }
    } catch {
      setNotice(es ? "No se ha podido publicar. Puedes reintentarlo." : "Could not publish. You can retry.");
    } finally {
      setPending(false);
    }
  }

  return <div>
    <div className="toolbar">
      {showOpen && <a className="btn" href={`/photos/?album=${album}`}>{es ? "Abrir álbum" : "Open album"}</a>}
      <button className="btn" type="button" onClick={copy}><Link2 size={14} /> {es ? "Copiar dirección" : "Copy address"}</button>
      <button className="btn" type="button" onClick={publish} disabled={pending}>{pending ? t.loading : es ? "Publicar en la memoria central" : "Publish to central memory"}</button>
    </div>
    <p className="muted small" role="status">{notice}</p>
  </div>;
}
