import { createElement, useState } from "react";
import { api, errorText } from "../api";
import { dict, type Dict } from "../i18n";
import type { ProductionPhotoUses } from "../types";
import { FAMILY, PRODUCTION_APP_NAMES, familyReferenceAddress, loadScript, productionBoardPath } from "./family-links";

export default function PhotoProductionUses({ id, t }: { id: string; t: Dict }) {
  const es = t === dict.es;
  const [uses, setUses] = useState<ProductionPhotoUses | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      loadScript("uri-links");
      setUses(await api.photoProductionUses(id));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoading(false);
    }
  }

  return <details className="side-section photo-production-uses" onToggle={event => {
    if (event.currentTarget.open && !uses && !loading) void load();
  }}>
    <summary>{es ? "Usos en producción" : "Production uses"}</summary>
    {loading && <p className="muted" role="status">{t.loading}</p>}
    {error && <p className="error-text" role="alert">{error}{" "}
      <button className="btn" type="button" onClick={() => void load()}>{t.albums_search_retry}</button>
    </p>}
    {uses && !uses.boards.length && !uses.deliveries.length &&
      <p className="muted">{es ? "Esta foto aún no se ha usado en producción." : "This photo has no production uses yet."}</p>}
    {!!uses?.boards.length && <ul>
      {uses.boards.map(use => <li key={use.shot.uri + use.shot.locator}>
        <a href={productionBoardPath(use.board_id, use.shot.revision, use.key)}>{use.title} · {es ? "Toma" : "Shot"} {use.position}</a>
        <span className="muted"> · {use.current ? (es ? "Actual" : "Current") : (es ? "Revisión anterior" : "Past revision")}</span>
      </li>)}
    </ul>}
    {!!uses?.deliveries.length && <>
      <h4>{es ? "Entregas confirmadas" : "Confirmed deliveries"}</h4>
      <ul>
        {uses.deliveries.map(use => <li key={use.request_id + use.key}>
          {createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
            <a href={familyReferenceAddress(use.destination)}>{use.label || (es ? "Abrir entrega" : "Open delivery")} · {PRODUCTION_APP_NAMES[use.target]}</a>)}
          <a href={productionBoardPath(use.board_id, use.shot.revision, use.key)}>{es ? "Ver toma enviada" : "View sent shot"}</a>
        </li>)}
      </ul>
    </>}
  </details>;
}
