import { createElement, useState } from "react";
import { FAMILY, loadScript } from "./family-links";
import { Link2 } from "lucide-react";
import { dict, type Dict } from "../i18n";

export default function AlbumShare({ id, t, showOpen = false }: { id: string; t: Dict; showOpen?: boolean }) {
  const es = t === dict.es;
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [filing, setFiling] = useState(false);
  const [documentUri, setDocumentUri] = useState("");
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
      const response = await fetch(`/photos/api/albums/${album}/publication`, {
        method: "POST",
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

  async function fileReference() {
    setFiling(true);
    setNotice("");
    try {
      const response = await fetch(`/photos/api/albums/${album}/document`, { method: "POST" });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error();
      loadScript("uri-links");
      setDocumentUri(result.uri);
      setNotice(result.created
        ? (es ? "Ficha creada en Kafka." : "Reference filed in Kafka.")
        : (es ? "La ficha ya estaba archivada." : "The reference was already filed."));
    } catch {
      setNotice(es ? "Kafka no ha podido archivar el álbum. Puedes reintentarlo." : "Kafka could not file the album. You can retry.");
    } finally {
      setFiling(false);
    }
  }

  return <div>
    <div className="toolbar">
      {showOpen && <a className="btn" href={`/photos/?album=${album}`}>{es ? "Abrir álbum" : "Open album"}</a>}
      <button className="btn" type="button" onClick={copy}><Link2 size={14} /> {es ? "Copiar dirección" : "Copy address"}</button>
      <button className="btn" type="button" onClick={publish} disabled={pending}>{pending ? t.loading : es ? "Publicar en la memoria central" : "Publish to central memory"}</button>
      <button className="btn" type="button" onClick={fileReference} disabled={filing}>{filing ? t.loading : es ? "Crear ficha en Kafka" : "File reference in Kafka"}</button>
    </div>
    {documentUri && createElement("hoard-links", { endpoint: `${FAMILY}/open`, lang: es ? "es" : "en" },
      <a href={documentUri}>{es ? "Abrir ficha en Kafka" : "Open reference in Kafka"}</a>)}
    <p className="muted small" role="status">{notice}</p>
  </div>;
}
