import { createElement, useEffect, useState } from "react";
import { api, errorText } from "../api";
import { FAMILY, familyReferenceAddress, loadScript, PRODUCTION_APP_NAMES } from "./family-links";
import { dict, type Dict } from "../i18n";
import type { ProductionShotDelivery } from "../types";

export default function ProductionShotDeliveries({ boardId, shotKey, savedRevision, change, t }: {
  boardId: string;
  shotKey: string;
  savedRevision?: string;
  change: number;
  t: Dict;
}) {
  const es = t === dict.es;
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [deliveries, setDeliveries] = useState<ProductionShotDelivery[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    setError("");
    loadScript("uri-links");
    api.listProductionShotDeliveries(boardId, shotKey, savedRevision)
      .then(items => { if (active) setDeliveries(items); })
      .catch(failure => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, [open, boardId, shotKey, savedRevision, change, attempt]);

  return <details className="production-shot-deliveries" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{es ? "Entregas de esta toma" : "Deliveries for this shot"}</summary>
    {!deliveries && !error && <p role="status">{t.loading}</p>}
    {error && <p className="error-text" role="alert">{error} <button type="button" className="btn"
      onClick={() => setAttempt(value => value + 1)}>{t.albums_search_retry}</button></p>}
    {!error && deliveries?.length === 0 && <p role="status">
      {es ? "Esta toma aún no tiene un enlace de destino." : "This shot has no destination link yet."}
    </p>}
    {!!deliveries?.length && <ul>
      {deliveries.map(delivery => <li key={delivery.request_id}>
        {createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
          <a href={familyReferenceAddress(delivery.destination)}>
            {PRODUCTION_APP_NAMES[delivery.target]} · {delivery.label || (es ? "Abrir toma" : "Open shot")}
          </a>)}
        {delivery.photo_replaced && <span className="muted">{es ? " · Foto anterior" : " · Previous photo"}</span>}
      </li>)}
    </ul>}
  </details>;
}
