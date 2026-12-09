import { useState } from "react";
import { ScanText } from "lucide-react";
import { api } from "../api";
import { dict, type Dict } from "../i18n";

export default function PhotoText({ id, t }: { id: string; t: Dict }) {
  const es = t === dict.es;
  const [pending, setPending] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<"unavailable" | "failed" | null>(null);
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed" | null>(null);

  async function extract() {
    setPending(true);
    setError(null);
    setCopyStatus(null);
    try {
      const result = await api.readPhotoText(id, es ? "es" : "en");
      if (result.ok) setText(result.text?.trim() ?? "");
      else setError(["hub_down", "app_down", "app_missing", "tool_missing"].includes(result.kind ?? "") ? "unavailable" : "failed");
    } catch {
      setError("failed");
    } finally {
      setPending(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text ?? "");
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  const title = es ? "Texto de la imagen" : "Image text";
  return (
    <section className="side-section" aria-label={title} aria-busy={pending}>
      <button className="btn btn-block" type="button" disabled={pending} onClick={extract}>
        <ScanText size={14} /> {pending ? (es ? "Leyendo texto…" : "Reading text…") : (es ? "Extraer texto" : "Extract text")}
      </button>
      {error && <p role="alert" className="error-text small">
        {error === "unavailable" ? (es ? "El servicio de documentos no está disponible." : "The document service is unavailable.")
          : (es ? "No se ha podido leer el texto. Puedes reintentarlo." : "Text could not be read. You can retry.")}
      </p>}
      {text === "" && <p className="muted small" role="status">{es ? "No se ha encontrado texto." : "No text was found."}</p>}
      {text && <>
        <textarea className="input btn-block" aria-label={title} value={text} readOnly rows={5} />
        <button className="btn btn-block" type="button" onClick={copy}>{es ? "Copiar texto" : "Copy text"}</button>
      </>}
      {copyStatus && <p className="muted small" role="status">{copyStatus === "copied"
        ? (es ? "Texto copiado." : "Text copied.")
        : (es ? "Selecciona el texto para copiarlo." : "Select the text to copy it.")}</p>}
    </section>
  );
}
