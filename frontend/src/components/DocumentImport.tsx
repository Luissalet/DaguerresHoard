import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { dict, type Dict } from "../i18n";
import "./selection-album.css";

export default function DocumentImport({ t, albumId, onImported }: {
  t: Dict;
  albumId?: string;
  onImported: (id: string, indexed: number, pages: number) => void;
}) {
  const es = t === dict.es;
  const [uri, setUri] = useState("");
  const [jobId, setJobId] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState(false);
  const onImportedRef = useRef(onImported);
  onImportedRef.current = onImported;

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const job = await api.getJob(jobId);
        if (!active) return;
        if (job.status === "running") {
          timer = setTimeout(check, 750);
        } else {
          setJobId("");
          const album = job.stats?.album_id;
          if (job.status === "done" && album) {
            const indexed = job.stats?.indexed ?? 0;
            onImportedRef.current(album, indexed, job.stats?.pages ?? indexed);
          } else setError(true);
        }
      } catch {
        if (active) {
          setError(true);
          setJobId("");
        }
      }
    }
    void check();
    return () => { active = false; clearTimeout(timer); };
  }, [jobId]);

  async function start(event: React.FormEvent) {
    event.preventDefault();
    setStarting(true);
    setError(false);
    try {
      const result = await api.importDocument(uri.trim(), albumId);
      setJobId(result.job_id);
    } catch {
      setError(true);
    } finally {
      setStarting(false);
    }
  }

  return <details className="selection-album">
    <summary>{albumId
      ? (es ? "Importar PDF de Kafka a este álbum" : "Import Kafka PDF into this album")
      : (es ? "Importar PDF de Kafka" : "Import PDF from Kafka")}</summary>
    <form className="selection-album__form" onSubmit={start}>
      <label>
        <span>{es ? "Dirección del documento" : "Document address"}</span>
        <input className="input" value={uri} onChange={event => setUri(event.target.value)} />
      </label>
      <button className="btn btn-primary" type="submit" disabled={!uri.trim() || starting || !!jobId}>
        {es ? "Importar páginas" : "Import pages"}
      </button>
    </form>
    {(starting || jobId) && <p className="muted small" role="status">{es ? "Importando páginas…" : "Importing pages…"}</p>}
    {error && <p className="error-text small" role="alert">{es ? "No se han podido importar las páginas. Comprueba la dirección y vuelve a intentarlo." : "Could not import the pages. Check the address and try again."}</p>}
  </details>;
}
