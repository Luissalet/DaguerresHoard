import { useEffect, useState } from "react";
import { api } from "../api";
import { dict, type Dict } from "../i18n";

type Colour = { value: string; share: number; name: { es: string; en: string } };

/** The colours that make up a photo; a click copies its code. */
export default function PhotoPalette({ id, version, t }: { id: string; version: string; t: Dict }) {
  const es = t === dict.es;
  const [colours, setColours] = useState<Colour[]>([]);
  const [copied, setCopied] = useState("");
  useEffect(() => {
    let alive = true;
    api.photoPalette(id).then((found) => alive && setColours(found.colors)).catch(() => alive && setColours([]));
    return () => { alive = false; };
  }, [id, version]);
  if (!colours.length) return null;
  return (
    <section className="side-section" data-palette="">
      <div className="side-label">{es ? "Colores" : "Colours"}</div>
      {colours.map((colour) => (
        <button key={colour.value} type="button" className="btn btn-block palette-row" title={es ? "Copiar el código" : "Copy the code"}
          onClick={() => { navigator.clipboard?.writeText(colour.value).then(() => setCopied(colour.value)).catch(() => {}); }}>
          <span className="palette-swatch" style={{ background: colour.value }} />
          <span>{colour.name[es ? "es" : "en"]}</span>
          <span className="muted small">{colour.value} · {Math.round(colour.share * 100)} %</span>
        </button>
      ))}
      {copied && <p className="muted small" role="status">{es ? `Copiado ${copied}` : `${copied} copied`}</p>}
    </section>
  );
}
