// What the page tells the family's gestures (Ctrl K, Space, the tray) and how files from the desktop come in.
import { useEffect } from "react";

export interface FamilyAction {
  id: string;
  title: { es: string; en: string };
  icon?: string;
  keys?: string;
  keywords?: string;
  when?: (things: { uri: string; kind: string; id: string }[]) => boolean;
  run: (things: { uri: string; kind: string; id: string }[]) => unknown;
}
interface Gestures {
  ctrlK?: boolean;
  actions?: unknown;
  toast?: (text: string, options?: { ms?: number; progress?: number; actions?: { title: string; run: () => void }[] }) => unknown;
}
declare global { interface Window { hoardGestures?: Gestures } }

const sources = new Map<string, () => FamilyAction[]>();

/** Adds commands to Ctrl K while they make sense; what comes back takes them away. */
export function familyActions(name: string, read: () => FamilyAction[]): () => void {
  sources.set(name, read);
  const gestures = (window.hoardGestures ??= {});
  gestures.ctrlK = true;
  gestures.actions = (things: { uri: string; kind: string; id: string }[]) =>
    [...sources.values()].flatMap(source => source()).filter(action => (action.when ? action.when(things) : !things.length));
  return () => { if (sources.get(name) === read) sources.delete(name); };
}

export function toast(text: string, options?: Parameters<NonNullable<Gestures["toast"]>>[1]) {
  window.hoardGestures?.toast?.(text, options);
}

/** Says which thing the page is about, for Space and Ctrl K without anything selected. */
export function useThing(uri: string | null) {
  useEffect(() => {
    if (!uri) return;
    const meta = document.createElement("meta");
    meta.name = "hoard-thing";
    meta.content = uri;
    document.head.append(meta);
    return () => meta.remove();
  }, [uri]);
}

export interface Destination { album_id?: string; board_id?: string }

/** Copies files from this computer into the library. Returns how many are there now. */
export async function importFiles(files: File[], es: boolean, to: Destination = {}): Promise<number> {
  const seen = files.filter(file => /^(image|video)\//.test(file.type) || /\.(jpe?g|png|webp|heic|heif|tiff?|bmp|gif|mp4|mov|m4v|mkv|webm)$/i.test(file.name));
  if (!seen.length) { if (files.length) toast(es ? "Solo se pueden añadir fotos y vídeos." : "Only photos and videos can be added."); return 0; }
  let done = 0;
  const failed: string[] = [];
  for (const file of seen) {
    if (seen.length > 1) toast(es ? `Añadiendo ${done + failed.length + 1} de ${seen.length}` : `Adding ${done + failed.length + 1} of ${seen.length}`, { progress: (done + failed.length) / seen.length, ms: 1500 });
    const query = new URLSearchParams({ name: file.name, ...(to as Record<string, string>) });
    try {
      const response = await fetch(`/photos/api/photos/import?${query}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
      if (!response.ok) throw new Error();
      done++;
    } catch {
      failed.push(file.name);
    }
  }
  if (done) toast(es ? (done === 1 ? "Foto añadida" : `${done} añadidas`) : done === 1 ? "Photo added" : `${done} added`);
  if (failed.length) toast((es ? "No se han podido añadir: " : "Could not be added: ") + failed.slice(0, 3).join(", "), { ms: 7000 });
  return done;
}
