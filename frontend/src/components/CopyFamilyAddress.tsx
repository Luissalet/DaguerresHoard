import { useState } from "react";
import { dict, type Dict } from "../i18n";

export default function CopyFamilyAddress({ uri, t, label }: { uri: string; t: Dict; label?: string }) {
  const es = t === dict.es;
  const [status, setStatus] = useState<"copied" | "failed" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(uri);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return <>
    <button className="h-btn" type="button" onClick={copy}>
      {label ?? (es ? "Copiar dirección" : "Copy address")}
    </button>
    {status && <span className="nota" role="status">{status === "copied"
      ? (es ? "Dirección copiada." : "Address copied.")
      : (es ? "No se ha podido copiar la dirección." : "The address could not be copied.")}</span>}
  </>;
}
