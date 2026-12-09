import { createElement, useState } from "react";
import { Archive } from "lucide-react";
import { api } from "../api";
import { dict, type Dict } from "../i18n";
import { FAMILY, loadScript } from "./family-links";

export default function PhotoArchive({ id, t }: { id: string; t: Dict }) {
  const es = t === dict.es;
  const [pending, setPending] = useState(false);
  const [filed, setFiled] = useState<{ uri: string; created: boolean } | null>(null);
  const [error, setError] = useState(false);

  async function archive() {
    setPending(true);
    setError(false);
    try {
      const result = await api.filePhotoOriginal(id);
      if (!result.ok || !result.uri) throw new Error();
      loadScript("uri-links");
      setFiled({ uri: result.uri, created: !!result.created });
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return <section className="side-section">
    <button className="btn btn-block" type="button" onClick={archive} disabled={pending}>
      <Archive size={14} /> {pending ? (es ? "Archivando original…" : "Filing original…")
        : (es ? "Archivar original en Kafka" : "File original in Kafka")}
    </button>
    {filed && <>
      <p className="muted small" role="status">{filed.created
        ? (es ? "Original archivado." : "Original filed.")
        : (es ? "El original ya estaba archivado." : "The original was already filed.")}</p>
      {createElement("hoard-links", { endpoint: `${FAMILY}/open`, lang: es ? "es" : "en" },
        <a href={filed.uri}>{es ? "Abrir documento en Kafka" : "Open document in Kafka"}</a>)}
    </>}
    {error && <p className="error-text small" role="alert">{es ? "Kafka no ha podido archivar el original." : "Kafka could not file the original."}</p>}
  </section>;
}
