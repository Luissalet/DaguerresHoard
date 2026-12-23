import { useState } from "react";
import { api, errorText, fileName } from "../api";
import { dict, type Dict } from "../i18n";
import type { Photo } from "../types";
import { announceDeveloped, asLook, copiedDevelop } from "./recipe";

/** The same light and colour on the chosen photos: taken from one of them, from what was copied, or measured on each. */
export default function SelectionDevelop({ photos, t }: { photos: Photo[]; t: Dict }) {
  const es = t === dict.es;
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ids = photos.map((p) => p.id);
  const copied = copiedDevelop();
  const source = ids.includes(from) ? from : "";
  const said = (n: number, failed: number) => (es ? `Revelado aplicado a ${n} ${n === 1 ? "foto" : "fotos"}` : `Develop settings applied to ${n} ${n === 1 ? "photo" : "photos"}`)
    + (failed ? (es ? `; ${failed} sin poder` : `; ${failed} failed`) : "") + ".";

  async function run(work: () => Promise<{ updated: string[]; failed: string[] }>) {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const { updated, failed } = await work();
      setMessage(said(updated.length, failed.length));
      announceDeveloped();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  // Each photo measured on its own.
  const suggestEach = async () => {
    const updated: string[] = [], failed: string[] = [];
    for (const id of ids) {
      try {
        const { recipe } = await api.developSuggestion(id);
        await api.setEdits(id, { recipe: asLook(recipe) });
        updated.push(id);
      } catch {
        failed.push(id);
      }
    }
    return { updated, failed };
  };

  if (!photos.length) return <div className="toolbar"><span className="muted">{es ? "Elige las fotos en la cuadrícula." : "Choose the photos in the grid."}</span></div>;
  return (
    <div className="toolbar" data-selection-develop="">
      <button className="btn" type="button" disabled={busy} onClick={() => void run(suggestEach)}>{es ? "Ajustes sugeridos a cada una" : "Suggested settings on each"}</button>
      <button className="btn" type="button" disabled={busy || !copied} onClick={() => void run(() => api.developMany(ids, { recipe: asLook(copied!) }))}>{es ? "Pegar revelado copiado" : "Paste copied settings"}</button>
      <select className="input" style={{ width: "auto", maxWidth: "100%" }} value={source} onChange={(e) => setFrom(e.target.value)} aria-label={es ? "Copiar el revelado de" : "Copy the settings of"}>
        <option value="">{es ? "Copiar el revelado de…" : "Copy the settings of…"}</option>
        {photos.map((p) => <option key={p.id} value={p.id}>{fileName(p.path)}</option>)}
      </select>
      <button className="btn" type="button" disabled={busy || !source || ids.length < 2}
        onClick={() => void run(() => api.developMany(ids.filter((id) => id !== source), { from_photo: source }))}>{es ? "Aplicar a las demás" : "Apply to the others"}</button>
      {message && <span className="muted" role="status">{message}</span>}
      {error && <span className="error-text" role="alert">{error}</span>}
    </div>
  );
}
