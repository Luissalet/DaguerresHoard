import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { api, errorText } from "../api";
import { dict, type Dict } from "../i18n";

const PICTURE = /\.(jpe?g|png|webp|heic|heif|tiff?|bmp|gif|mp4|mov|m4v|mkv|webm)$/i;

/** Copies files chosen on this device into the library. */
export default function ImportPhotos({ t, onImported }: { t: Dict; onImported: () => void }) {
  const es = t === dict.es;
  const picker = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function add(files: File[]) {
    const wanted = files.filter((f) => /^(image|video)\//.test(f.type) || PICTURE.test(f.name));
    setMessage(null);
    setError(null);
    if (!wanted.length) { if (files.length) setError(es ? "Solo se pueden añadir fotos y vídeos." : "Only photos and videos can be added."); return; }
    let done = 0;
    const failed: string[] = [];
    for (const file of wanted) {
      setProgress(es ? `Añadiendo ${done + failed.length + 1} de ${wanted.length}…` : `Adding ${done + failed.length + 1} of ${wanted.length}…`);
      try {
        await api.importPhoto(file);
        done++;
      } catch (e) {
        const why = errorText(e);
        failed.push(`${file.name} (${es && why.startsWith("The file could not be read") ? "no se puede leer como foto ni vídeo" : why})`);
      }
    }
    setProgress(null);
    if (done) {
      setMessage(es ? (done === 1 ? "1 añadida." : `${done} añadidas.`) : `${done} added.`);
      onImported();
    }
    if (failed.length) setError((es ? "No se han podido añadir: " : "Could not be added: ") + failed.slice(0, 3).join(", "));
  }

  return (
    <>
      <input ref={picker} type="file" accept="image/*,video/*" multiple hidden data-import-photos=""
        onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void add(files); }} />
      <button className="btn" type="button" disabled={progress !== null} onClick={() => picker.current?.click()}>
        <Upload size={14} /> {progress ?? (es ? "Importar fotos" : "Import photos")}
      </button>
      {message && <span className="muted small" role="status">{message}</span>}
      {error && <span className="error-text small" role="alert">{error}</span>}
    </>
  );
}
