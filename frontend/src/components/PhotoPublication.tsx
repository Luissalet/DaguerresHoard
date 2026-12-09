import { useState } from "react";
import { api } from "../api";
import { dict, type Dict } from "../i18n";

export default function PhotoPublication({ id, t }: { id: string; t: Dict }) {
  const es = t === dict.es;
  const [state, setState] = useState<"idle" | "saving" | "saved" | "queued" | "failed">("idle");

  async function publish() {
    setState("saving");
    try {
      const result = await api.publishPhoto(id);
      setState(result.ok ? "saved" : result.queued ? "queued" : "failed");
    } catch {
      setState("failed");
    }
  }

  return <section className="side-section">
    <button className="btn btn-block" type="button" disabled={state === "saving"} onClick={publish}>
      {state === "saving" ? (es ? "Publicando…" : "Publishing…")
        : (es ? "Publicar en la memoria central" : "Publish to central memory")}
    </button>
    {state === "saved" && <p className="muted small" role="status">
      {es ? "Foto publicada en la memoria central." : "Photo published to central memory."}
    </p>}
    {state === "queued" && <p className="muted small" role="status">
      {es ? "Publicación en cola." : "Publication queued."}
    </p>}
    {state === "failed" && <p className="error-text small" role="alert">
      {es ? "No se ha podido publicar la foto. Puedes reintentarlo." : "Could not publish the photo. You can try again."}
    </p>}
  </section>;
}
