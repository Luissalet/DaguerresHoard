import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../api";

/** Told to the page on screen after files were dropped on it, so it reads its photos again. */
export const ADDED = "daguerre:added";

const PICTURE = /\.(jpe?g|png|webp|heic|heif|tiff?|bmp|gif|mp4|mov|m4v|mkv|webm)$/i;
const where = () => ({
  album_id: document.querySelector<HTMLElement>("[data-drop-album]")?.dataset.dropAlbum,
  board_id: document.querySelector<HTMLElement>("[data-drop-board]")?.dataset.dropBoard,
});

/** Photos dropped anywhere on the page join the library, and the open album or production board if there is one. */
export default function DropPhotos({ es }: { es: boolean }) {
  const [over, setOver] = useState("");
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const inside = useRef(false); // a drag that began in the page is not a file from outside
  const busy = useRef(false);

  useEffect(() => {
    let gone = 0;
    const files = (e: DragEvent) => !inside.current && [...(e.dataTransfer?.types ?? [])].includes("Files");
    const start = () => { inside.current = true; };
    const end = () => { inside.current = false; };
    const hide = () => { window.clearTimeout(gone); setOver(""); };
    const overPage = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      const to = where();
      setOver(to.album_id ? (es ? "Suelta para añadir al álbum" : "Drop to add to the album")
        : to.board_id ? (es ? "Suelta para añadir al tablero" : "Drop to add to the board")
          : es ? "Suelta para añadir a la biblioteca" : "Drop to add to the library");
      // dragover keeps coming while the files are over the page; when it stops they have left
      window.clearTimeout(gone);
      gone = window.setTimeout(() => setOver(""), 250);
    };
    const drop = async (e: DragEvent) => {
      hide();
      if (!files(e) || e.defaultPrevented) return;
      e.preventDefault();
      const all = [...e.dataTransfer!.files];
      const wanted = all.filter((f) => /^(image|video)\//.test(f.type) || PICTURE.test(f.name));
      if (!wanted.length) { if (all.length) setSaid({ text: es ? "Solo se pueden añadir fotos y vídeos." : "Only photos and videos can be added.", bad: true }); return; }
      if (busy.current) { setSaid({ text: es ? "Espera a que terminen las anteriores." : "Wait for the previous ones to finish.", bad: true }); return; }
      busy.current = true;
      const to = where();
      let done = 0;
      const failed: string[] = [];
      for (const file of wanted) {
        setSaid({ text: es ? `Añadiendo ${done + failed.length + 1} de ${wanted.length}…` : `Adding ${done + failed.length + 1} of ${wanted.length}…` });
        try { await api.importPhoto(file, to); done++; } catch (failure) {
          const why = errorText(failure);
          failed.push(`${file.name} (${es && why.startsWith("The file could not be read") ? "no se puede leer como foto ni vídeo" : why})`);
        }
      }
      busy.current = false;
      if (done) window.dispatchEvent(new Event(ADDED));
      if (failed.length) setSaid({ text: (es ? "No se han podido añadir: " : "Could not be added: ") + failed.slice(0, 3).join(", "), bad: true });
      else setSaid({ text: es ? (done === 1 ? "1 añadida." : `${done} añadidas.`) : `${done} added.` });
    };
    document.addEventListener("dragstart", start);
    document.addEventListener("dragend", end);
    document.addEventListener("dragover", overPage);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragstart", start);
      document.removeEventListener("dragend", end);
      document.removeEventListener("dragover", overPage);
      document.removeEventListener("drop", drop);
      window.clearTimeout(gone);
    };
  }, [es]);

  useEffect(() => {
    if (!said || busy.current) return;
    const timer = window.setTimeout(() => setSaid(null), said.bad ? 7000 : 4000);
    return () => window.clearTimeout(timer);
  }, [said]);

  if (!over && !said) return null;
  return <div className={`notice drop-notice${!over && said?.bad ? " notice-error" : ""}`} role="status">{over || said?.text}</div>;
}
