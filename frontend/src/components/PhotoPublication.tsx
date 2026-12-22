import { useState } from "react";
import { api } from "../api";
import { dict, type Dict } from "../i18n";

export default function PhotoPublication({ id, t }: { id: string; t: Dict }) {
  return <MemoryPublication t={t} save={() => api.publishPhoto(id)} />;
}

export function MemoryPublication({ t, save, revision = false }: {
  t: Dict;
  save: () => Promise<{ ok: boolean; queued: boolean; delivery_count?: number }>;
  revision?: boolean;
}) {
  const es = t === dict.es;
  const [state, setState] = useState<"idle" | "saving" | "saved" | "queued" | "failed">("idle");
  const [deliveryCount, setDeliveryCount] = useState(0);

  async function publish() {
    setState("saving");
    try {
      const result = await save();
      setDeliveryCount(result.delivery_count ?? 0);
      setState(result.ok ? "saved" : result.queued ? "queued" : "failed");
    } catch {
      setState("failed");
    }
  }

  return <section className={revision ? "production-publication" : "side-section"}>
    <button className={revision ? "btn" : "btn btn-block"} type="button" disabled={state === "saving"} onClick={publish}>
      {state === "saving" ? (es ? "Publicando…" : "Publishing…")
        : revision ? (es ? "Publicar revisión" : "Publish revision")
          : (es ? "Publicar en la memoria central" : "Publish to central memory")}
    </button>
    {state === "saved" && <p className="muted small" role="status">
      {revision ? (es ? "Revisión publicada en la memoria central." : "Revision published to central memory.")
        : (es ? "Foto publicada en la memoria central." : "Photo published to central memory.")}
      {deliveryCount > 0 && (es
        ? (deliveryCount === 1 ? " Incluye una entrega confirmada." : ` Incluye ${deliveryCount} entregas confirmadas.`)
        : (deliveryCount === 1 ? " Includes one confirmed delivery." : ` Includes ${deliveryCount} confirmed deliveries.`))}
    </p>}
    {state === "queued" && <p className="muted small" role="status">
      {es ? "Publicación en cola." : "Publication queued."}
    </p>}
    {state === "failed" && <p className="error-text small" role="alert">
      {revision ? (es ? "No se ha podido publicar la revisión. Puedes reintentarlo." : "Could not publish the revision. You can try again.")
        : (es ? "No se ha podido publicar la foto. Puedes reintentarlo." : "Could not publish the photo. You can try again.")}
    </p>}
  </section>;
}
