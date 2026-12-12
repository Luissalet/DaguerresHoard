import { useRef, useState } from "react";
import { api, errorText } from "../api";
import { dict, type Dict } from "../i18n";
import type { ExposureReport, ExposureStats } from "../types";
import "./photo-exposure.css";

const formatEV = (ev: number) => (ev > 0 ? "+" : "") + ev.toFixed(1) + " EV";

function Histogram({ stats, scale }: { stats: ExposureStats; scale: number }) {
  return <svg viewBox="0 0 256 50" preserveAspectRatio="none" aria-hidden="true">
    {(["r", "g", "b"] as const).map(channel => (
      <polyline key={channel} className={channel}
        points={stats.histogram[channel].map((n, i) => `${i},${49 - Math.log1p(n) * scale}`).join(" ")} />
    ))}
  </svg>;
}

function Comparison({ report, es }: { report: ExposureReport; es: boolean }) {
  const [mask, setMask] = useState(false);
  const number = new Intl.NumberFormat(es ? "es-ES" : "en-US");
  const { before, after, previews } = report;
  const peak = Math.max(...[before, after].flatMap(s => Object.values(s.histogram).flat()));
  const scale = 48 / Math.log1p(peak);
  const original = "Original";
  const adjusted = formatEV(report.ev);
  return <>
    <div className="ev-pair">
      <figure>
        <figcaption>{original}</figcaption>
        <img alt={original} src={`data:image/png;base64,${previews.before}`} />
        <Histogram stats={before} scale={scale} />
      </figure>
      <figure>
        <figcaption>{mask ? (es ? "Máscara" : "Mask") + " · " : ""}{adjusted}</figcaption>
        <img alt={mask ? (es ? "Máscara del ajuste" : "Adjustment mask") : adjusted}
          src={`data:image/png;base64,${mask ? previews.mask : previews.after}`} />
        <Histogram stats={after} scale={scale} />
      </figure>
    </div>
    <div className="ev-row">
      <label><input type="checkbox" checked={mask} onChange={e => setMask(e.target.checked)} />
        {es ? " Ver recortes" : " Show clipping"}</label>
      <span>{report.width} × {report.height} · {number.format(after.visible)} {es ? "píxeles visibles" : "visible pixels"}</span>
    </div>
    {mask && <p className="ev-key">
      <span>{es ? "Cian · 0" : "Cyan · 0"}</span>
      <span>{es ? "Rojo · 255" : "Red · 255"}</span>
      <span>{es ? "Magenta · ambos en la zona" : "Magenta · both in area"}</span>
    </p>}
    <div className="ev-pair ev-stats">
      {(["low", "high"] as const).map(level => (
        <table key={level}>
          <caption>{level === "high" ? (es ? "Canales a 255" : "Channels at 255") : (es ? "Canales a 0" : "Channels at 0")}</caption>
          <thead><tr><th>RGB</th><th>{original}</th><th>{adjusted}</th></tr></thead>
          <tbody>{(["r", "g", "b", "any"] as const).map(key => (
            <tr key={key}>
              <th scope="row">{key === "any" ? (es ? "Alguno" : "Any") : key.toUpperCase()}</th>
              <td>{number.format(before[level][key])}</td>
              <td>{number.format(after[level][key])}</td>
            </tr>
          ))}</tbody>
        </table>
      ))}
    </div>
    <p>{es
      ? "Histogramas RGB en escala logarítmica. Cada píxel cuenta una vez en «Alguno», aunque alcance el límite en varios canales."
      : "RGB histograms use a logarithmic scale. Any counts each pixel once, even when several channels reach the limit."}</p>
  </>;
}

export default function PhotoExposure({ id, t }: { id: string; t: Dict }) {
  const es = t === dict.es;
  const dialog = useRef<HTMLDialogElement>(null);
  const [ev, setEv] = useState(0);
  const [report, setReport] = useState<ExposureReport>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = es ? "Comprobar exposición" : "Check exposure";

  async function measure(value: number) {
    setError("");
    setBusy(true);
    setReport(undefined);
    try {
      setReport(await api.exposure(id, value));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    if (!report || ev !== report.ev) return;
    setError("");
    setBusy(true);
    try {
      const response = await fetch(report.download_url);
      if (!response.ok) throw new Error(es
        ? "No se pudo verificar la copia. Comprueba el original y vuelve a comparar."
        : "Could not verify the copy. Check the original and compare again.");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = `exposure-${id}-${formatEV(ev)}.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button className="btn btn-block" disabled={busy} type="button" onClick={() => {
      dialog.current?.showModal();
      void measure(ev);
    }}>{heading}</button>
    <dialog className="photo-exposure" ref={dialog} aria-label={heading} onClose={() => setReport(undefined)}>
      <div className="ev-row">
        <h3>{heading}</h3>
        <button type="button" className="btn" onClick={() => dialog.current?.close()}>{es ? "Cerrar" : "Close"}</button>
      </div>
      <p>{es
        ? "Se ajusta solo la exposición de la foto ya revelada en sRGB de 8 bits. No recupera datos del sensor ni modifica el original."
        : "Only exposure is adjusted on the rendered 8-bit sRGB photo. This cannot recover sensor data. The original stays untouched."}</p>
      <div className="ev-controls">
        <label>{formatEV(ev)}
          <input type="range" min="-2" max="2" step="0.1" value={ev} disabled={busy}
            aria-label={es ? "Exposición de prueba" : "Test exposure"} onChange={e => setEv(Number(e.target.value))} />
        </label>
        <button className="btn" type="button" disabled={busy} onClick={() => measure(ev)}>{es ? "Comparar" : "Compare"}</button>
        <button className="btn btn-primary" type="button" disabled={busy || report?.ev !== ev} onClick={download}>
          {es ? "Descargar PNG" : "Download PNG"}
        </button>
      </div>
      {busy && <p role="status">{es ? "Comprobando píxeles…" : "Checking pixels…"}</p>}
      {error && <p role="alert">{error}</p>}
      {report && <Comparison es={es} report={report} />}
    </dialog>
  </>;
}
