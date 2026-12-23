import { useEffect, useState } from "react";
import { Columns2, Download, FolderPlus, Star, Tag, Wand2, X } from "lucide-react";
import type { Photo } from "../types";
import { dict, type Dict } from "../i18n";
import PhotoGrid from "./PhotoGrid";
import SelectionExport from "./SelectionExport";
import PhotoComparison from "./PhotoComparison";
import SelectionAlbum from "./SelectionAlbum";
import BatchRating from "./BatchRating";
import BatchKeywords from "./BatchKeywords";
import ProductionSelection from "./ProductionSelection";
import SelectionDevelop from "./SelectionDevelop";

export default function PhotoSelection({ photos, onOpen, t }: { photos: Photo[]; onOpen: (index: number) => void; t: Dict }) {
  const [mode, setMode] = useState<"export" | "album" | "rating" | "keywords" | "production" | "develop" | null>(null);
  const es = t === dict.es;
  const hasStillPhotos = photos.some(photo => !photo.video_id);
  const selecting = mode !== null;
  const [selected, setSelected] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const available = new Map(photos.map(photo => [photo.id, photo]));
  const chosen = selected.flatMap(id => available.has(id) ? [available.get(id)!] : []);
  function toggle(id: string) { setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]); }
  // Escape leaves the selection
  useEffect(() => {
    if (!selecting) return;
    const key = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.key !== "Escape" || e.defaultPrevented || at.closest?.("input, textarea, select") || document.querySelector(".lightbox, dialog[open], [role=dialog]")) return;
      setMode(null); setSelected([]);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selecting]);
  return <>
    <div className="toolbar selection-toolbar">
      <button className="btn" type="button" aria-pressed={comparing} onClick={() => setComparing(!comparing)}><Columns2 size={14} /> {t.compare_title}</button>
      <button className="btn" type="button" aria-pressed={mode === "export"} onClick={() => setMode("export")}>
        <Download size={14} /> {t.export_selection}
      </button>
      <button className="btn" type="button" aria-pressed={mode === "album"} onClick={() => setMode("album")}><FolderPlus size={14} /> {t.album_selection}</button>
      {hasStillPhotos && <button className="btn" type="button" aria-pressed={mode === "rating"} onClick={() => setMode("rating")}><Star size={14} /> {es ? "Valorar selección" : "Rate selection"}</button>}
      {hasStillPhotos && <button className="btn" type="button" aria-pressed={mode === "keywords"} onClick={() => setMode("keywords")}>
        <Tag size={14} /> {es ? "Etiquetar selección" : "Tag selection"}
      </button>}
      {hasStillPhotos && <button className="btn" type="button" aria-pressed={mode === "production"} onClick={() => setMode("production")}>
        {es ? "Preparar para producción" : "Prepare for production"}
      </button>}
      {hasStillPhotos && <button className="btn" type="button" aria-pressed={mode === "develop"} onClick={() => setMode("develop")}>
        <Wand2 size={14} /> {es ? "Revelar selección" : "Develop selection"}
      </button>}
      {selecting && <>
        <button className="btn" type="button" onClick={() => { setMode(null); setSelected([]); }}><X size={14} /> {t.cancel}</button>
        <span className="muted">{chosen.length} {t.selected}{mode === "export" ? ` · ${t.export_choose}` : ""}</span>
        <button className="btn" type="button" onClick={() => setSelected(photos.slice(0, 20).map(photo => photo.id))}>{t.export_first}</button>
        {chosen.length > 0 && <button className="btn" type="button" onClick={() => setSelected([])}>{t.export_clear}</button>}
      </>}
    </div>
    {mode === "export" && chosen.length > 0 && <SelectionExport photos={chosen} t={t} />}
    {mode === "develop" && <SelectionDevelop photos={chosen.filter(photo => !photo.video_id)} t={t} />}
    {mode === "production" && <ProductionSelection photos={chosen.filter(photo => !photo.video_id)} t={t} />}
    {mode === "album" && <SelectionAlbum photos={chosen} t={t} />}
    {mode === "rating" && <BatchRating key={chosen.map(photo => photo.id).join(",")} photos={chosen} t={t} />}
    {mode === "keywords" && <BatchKeywords key={chosen.map(photo => photo.id).join(",")} photos={chosen} t={t} />}
    <PhotoComparison photos={photos} onOpen={onOpen} open={comparing} onClose={() => setComparing(false)} t={t} />
    <PhotoGrid photos={photos} onOpen={onOpen} selectable={selecting} selectedIds={new Set(selected)} onToggleSelect={toggle} />
  </>;
}
