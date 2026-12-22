import { createElement, useEffect, useRef, useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { api, errorText, fileName, type SelectionExportResult } from "../api";
import { dict, type Dict } from "../i18n";
import { FAMILY, loadScript } from "./family-links";
import type { Photo } from "../types";
import "./selection-export.css";

export default function SelectionExport({ photos, t, initialTitle }: { photos: Photo[]; t: Dict; initialTitle?: string }) {
  const [title, setTitle] = useState(initialTitle ?? "");
  const es = t === dict.es;
  const [busy, setBusy] = useState<"gallery" | "pdf" | null>(null);
  const [pdf, setPdf] = useState<Awaited<ReturnType<typeof api.fileSelectionPdf>> | null>(null);
  const [result, setResult] = useState<SelectionExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const signature = photos.map(photo => photo.id).join(",");
  useEffect(() => { request.current++; setResult(null); setPdf(null); setError(null); }, [signature]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    const version = ++request.current;
    setBusy("gallery"); setError(null); setResult(null); setPdf(null);
    try {
      const output = await api.exportSelection(photos.map(photo => photo.id), title.trim());
      if (request.current === version) setResult(output);
    } catch (failure) {
      if (request.current === version) setError(errorText(failure));
    } finally { setBusy(null); }
  }

  async function filePdf() {
    const version = ++request.current;
    setBusy("pdf");
    setError(null);
    setResult(null);
    setPdf(null);
    try {
      const receipt = await api.fileSelectionPdf(photos.map(photo => photo.id), title.trim());
      if (request.current !== version) return;
      if (receipt.ok && receipt.uri) {
        loadScript("uri-links");
        setPdf(receipt);
      } else {
        setError(es ? "Kafka no ha podido archivar el PDF." : "Kafka could not file the PDF.");
      }
    } catch (failure) {
      if (request.current === version) setError(errorText(failure));
    } finally {
      setBusy(null);
    }
  }

  const base = result ? `/photos/api/exports/${result.id}` : "";
  return <section className="selection-export" aria-label={t.export_selection}>
    <h3>{t.export_selection} <span className="muted">· {photos.length} {t.selected}</span></h3>
    <p className="muted small">{t.export_note}</p>
    <ol className="selection-export__photos" aria-label={t.export_choose}>
      {photos.map((photo, index) => <li key={photo.id}>
        <img src={photo.thumbnail_url} alt="" />
        <span title={fileName(photo.path)}>{index + 1}. {fileName(photo.path)}</span>
      </li>)}
    </ol>
    <form onSubmit={create} className="selection-export__form">
      <label><span>{t.export_title}</span><input className="input" required maxLength={160} value={title}
        disabled={!!busy} onChange={event => { setTitle(event.target.value); setResult(null); setPdf(null); }} /></label>
      <button className="btn btn-primary" type="submit" disabled={!!busy || photos.length < 1 || photos.length > 20 || !title.trim()}>
        <Download size={14} /> {busy === "gallery" ? t.export_working : t.export_selection}
      </button>
    </form>
    <div className="toolbar">
      <button className="btn" type="button" disabled={!!busy} onClick={filePdf}>
        {busy === "pdf" ? (es ? "Archivando PDF…" : "Filing PDF…") : (es ? "Archivar PDF de la selección" : "File selection as PDF")}
      </button>
    </div>
    {pdf?.uri && <div>
      <p className="muted small" role="status">{es ? `Páginas archivadas: ${pdf.pages}.` : `Pages filed: ${pdf.pages}.`}</p>
      {pdf.omitted.length > 0 && <p className="muted small">{t.export_omitted(pdf.omitted.length)}</p>}
      {createElement("hoard-links", { endpoint: `${FAMILY}/open`, lang: es ? "es" : "en" },
        <a href={pdf.uri}>{es ? "Abrir PDF en Kafka" : "Open PDF in Kafka"}</a>)}
    </div>}
    {error && <p role="alert" className="error-text">{error}</p>}
    <div aria-live="polite" aria-atomic="true">
      {result && <div className="selection-export__result">
        <p>{t.export_result(result.returned, result.requested)} · {result.title}</p>
        {!result.complete && <p className="muted">{t.export_omitted(result.omitted.length)}</p>}
        <div className="toolbar">
          <a className="btn btn-primary" href={`${base}/gallery.html`} target="_blank" rel="noreferrer"><ExternalLink size={14} /> {t.export_gallery}</a>
          <a className="btn" href={`${base}/gallery.html`} download>{t.export_download}</a>
          <a className="btn" href={`${base}/contact-sheet.jpg`} download>{t.export_sheet}</a>
          <a className="btn" href={`${base}/manifest.json`} download>{t.export_manifest}</a>
        </div>
        <img className="selection-export__sheet" src={`${base}/contact-sheet.jpg`} alt={result.title} />
      </div>}
    </div>
  </section>;
}
