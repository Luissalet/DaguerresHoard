// What was proposed for a photo, an album or a board, kept by the family's shared store (window.hoardProposals).
import { useCallback, useEffect, useState } from "react";
import { patched, type Recipe, type RecipePatch } from "./recipe";

export interface Change {
  id: string;
  path: string;
  op?: string;
  before?: unknown;
  after?: unknown;
  label?: string;
  reason?: string;
  status: "pending" | "stale" | "kept" | "discarded" | string;
}
interface Proposal { id: string; request?: string; title?: string; agent?: string; summary?: string; counts: { kept: number; discarded: number }; changes?: Change[] }
interface Store {
  changes: Change[];
  proposals: Proposal[];
  current: string | null;
  subscribe(listen: () => void): () => void;
  decide(what: { keep?: string[] | "all"; discard?: string[] | "all" }): Promise<unknown>;
  undo(): Promise<unknown>;
  select(id: string): void;
}
declare global { interface Window { hoardProposals?: { store(uri: string): Store } } }

export const waits = (change: Change) => change.status === "pending" || change.status === "stale";
const SCRIPT = "/api/family/proposals.js";

function whenReady(run: () => void): () => void {
  if (window.hoardProposals) { run(); return () => {}; }
  let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT}"]`);
  if (!script) {
    script = document.createElement("script");
    script.type = "module";
    script.src = SCRIPT;
    document.head.append(script);
  }
  script.addEventListener("load", run);
  return () => script!.removeEventListener("load", run);
}

export interface Proposed {
  /** Still to be decided. */
  waiting: Change[];
  request: string;
  agent: string;
  summary: string;
  settled: boolean;
  current: string | null;
  keep(ids: string[] | "all"): void;
  discard(ids: string[] | "all"): void;
  undo(): void;
  select(id: string): void;
}
const NOTHING: Proposed = { waiting: [], request: "", agent: "", summary: "", settled: false, current: null, keep() {}, discard() {}, undo() {}, select() {} };

/** The proposals about one address. ``onApplied`` runs when something was kept or undone, to read the thing again. */
export function useProposed(uri: string | null, onApplied: () => void): Proposed {
  const [state, setState] = useState<Proposed>(NOTHING);
  useEffect(() => {
    setState(NOTHING);
    if (!uri) return;
    let stop = () => {};
    const forget = whenReady(() => {
      const store = window.hoardProposals?.store(uri);
      if (!store) return;
      const read = () => {
        const waiting = store.changes.filter(waits);
        const first = store.proposals.find(proposal => proposal.changes?.some(waits)) ?? store.proposals[0];
        setState({
          waiting, request: first?.request || first?.title || "", agent: first?.agent ?? "", summary: first?.summary ?? "",
          settled: store.proposals.some(proposal => proposal.counts.kept + proposal.counts.discarded > 0), current: store.current,
          keep: ids => void store.decide({ keep: ids }), discard: ids => void store.decide({ discard: ids }), undo: () => void store.undo(), select: id => store.select(id),
        });
      };
      stop = store.subscribe(read);
      read();
    });
    document.addEventListener("hoard-proposal-select", refresh);
    function refresh() { setState(now => ({ ...now, current: window.hoardProposals?.store(uri!).current ?? null })); }
    return () => { forget(); stop(); document.removeEventListener("hoard-proposal-select", refresh); };
  }, [uri]);
  const applied = useCallback(onApplied, [onApplied]);
  useEffect(() => {
    document.addEventListener("hoard-proposal-applied", applied);
    return () => document.removeEventListener("hoard-proposal-applied", applied);
  }, [applied]);
  return state;
}

/** The recipe with what is still to be decided. */
export function withProposed(recipe: Recipe, waiting: Change[]): Recipe {
  const patch: RecipePatch = {};
  let crop = recipe.crop as Record<string, number> | undefined;
  for (const change of waiting) {
    const [place, key, part] = change.path.split("/");
    if (place !== "recipe" || !key) continue;
    const value = change.op === "delete" ? null : change.after;
    if (key === "crop" && part) { crop = { left: 0, top: 0, right: 1, bottom: 1, angle: 0, ...crop, [part]: Number(value) }; patch.crop = crop as never; }
    else (patch as Record<string, unknown>)[key] = value ?? null;
  }
  return patched(recipe, patch);
}
