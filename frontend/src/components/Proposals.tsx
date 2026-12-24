import { createElement, useEffect, useState } from "react";
import type { Recipe } from "./recipe";

interface Change { path: string; op?: string; after?: unknown; status: string }
interface Store { changes: Change[]; subscribe(listen: () => void): () => void }
declare global { interface Window { hoardProposals?: { store(uri: string): Store } } }

const SCRIPT = "/api/family/proposals.js";

function load() {
  if (document.querySelector(`script[src="${SCRIPT}"]`)) return;
  const script = document.createElement("script");
  script.type = "module";
  script.src = SCRIPT;
  document.head.append(script);
}

/** The changes an agent proposes for a photo, an album or a board, to keep or discard one by one. It takes no room when there are none. */
export default function Proposals({ uri, lang, onApplied }: { uri: string; lang: "es" | "en"; onApplied: () => void }) {
  useEffect(load, []);
  useEffect(() => {
    const applied = (event: Event) => { if ((event as CustomEvent<{ uri?: string }>).detail?.uri === uri) onApplied(); };
    document.addEventListener("hoard-proposal-applied", applied);
    return () => document.removeEventListener("hoard-proposal-applied", applied);
  });
  return createElement("hoard-proposal", { uri, lang, class: "proposals" });
}

/** The recipe of a photo with what is still to be decided, or null when nothing proposed changes how it looks. */
export function useProposedRecipe(uri: string | null, recipe: string): Recipe | null {
  const [waiting, setWaiting] = useState<Change[]>([]);
  useEffect(() => {
    setWaiting([]);
    if (!uri) return;
    load();
    let gone = false, stop = () => {};
    void customElements.whenDefined("hoard-proposal").then(() => {
      const store = window.hoardProposals?.store(uri);
      if (gone || !store) return;
      const read = () => setWaiting(store.changes.filter((change) => change.status === "pending" && change.path.startsWith("recipe/")));
      stop = store.subscribe(read);
      read();
    });
    return () => { gone = true; stop(); };
  }, [uri]);
  if (!waiting.length) return null;
  const out: Recipe = recipe ? JSON.parse(recipe) : {};
  for (const change of waiting) {
    const [, key, part] = change.path.split("/");
    const value = change.op === "delete" ? null : change.after ?? null;
    if (part) out[key] = { left: 0, top: 0, right: 1, bottom: 1, angle: 0, ...(out[key] as object | undefined), [part]: value };
    else if (value === null) delete out[key];
    else out[key] = value;
  }
  return out;
}
