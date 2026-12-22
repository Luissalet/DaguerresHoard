import { useEffect, useState, type CSSProperties } from "react";
import { api, errorText } from "../api";
import { familyActions, toast } from "../family";
import Icon from "../icons";
import { dict, type Dict } from "../i18n";
import type { Photo } from "../types";
import BatchKeywords from "./BatchKeywords";
import BatchRating from "./BatchRating";
import Menu from "./Menu";
import PhotoComparison from "./PhotoComparison";
import PhotoGrid from "./PhotoGrid";
import ProductionSelection from "./ProductionSelection";
import SelectionAlbum from "./SelectionAlbum";
import SelectionExport from "./SelectionExport";
import { copiedDevelop } from "../develop/clipboard";

type Panel = "export" | "album" | "rating" | "keywords" | "production";
const readHeight = () => { try { return Number(localStorage.getItem("daguerre-alto")) || 190; } catch { return 190; } };

/** A grid whose photos can be chosen right there; what can be done with them comes up from below. */
export default function PhotoSelection({ photos, onOpen, t, days, onChanged, extra = [] }: {
  photos: Photo[]; onOpen: (index: number) => void; t: Dict; days?: boolean; onChanged?: () => void;
  /** What else a page can do with the chosen photos. */
  extra?: { text: string; danger?: boolean; run: (ids: string[]) => void }[];
}) {
  const es = t === dict.es;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [height, setHeight] = useState(readHeight);
  const available = new Map(photos.map(photo => [photo.id, photo]));
  const chosen = selected.flatMap(id => available.has(id) ? [available.get(id)!] : []);
  const stills = chosen.filter(photo => !photo.video_id);
  const clear = () => { setSelected([]); setPanel(null); };
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);

  useEffect(() => {
    if (!chosen.length) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open], [role=dialog], [role=menu]")) return;
      if (panel) setPanel(null); else clear();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useEffect(() => { if (!chosen.length) setPanel(null); }, [chosen.length]);

  async function paste() {
    const recipe = copiedDevelop();
    if (!recipe) { toast(es ? "Copia antes el revelado de una foto." : "Copy the develop settings of a photo first."); return; }
    try {
      const { updated } = await api.developMany(stills.map(photo => photo.id), recipe);
      toast(es ? (updated.length === 1 ? "Revelado pegado en 1 foto" : `Revelado pegado en ${updated.length} fotos`) : `Develop settings pasted on ${updated.length}`);
      onChanged?.();
    } catch (failure) { toast(errorText(failure)); }
  }

  const doing: [Panel, string][] = [["album", es ? "A un álbum" : "To an album"], ...(stills.length ? [["production", es ? "A un tablero" : "To a board"], ["rating", es ? "Valorar" : "Rate"], ["keywords", es ? "Etiquetar" : "Tag"]] as [Panel, string][] : []),
    ["export", es ? "Exportar" : "Export"]];
  useEffect(() => familyActions("selection", () => chosen.length ? doing.map(([id, title]) => ({ id: `selection-${id}`, title: { es: title, en: title }, when: () => true, run: () => setPanel(id) })) : []));

  return <>
    <div className="herr-fotos">
      <button className="h-btn h-btn-0" type="button" aria-pressed={comparing} onClick={() => setComparing(!comparing)}>{t.compare_title}</button>
      <button className="h-btn h-btn-0" type="button" disabled={!photos.length} onClick={() => setSelected(photos.map(photo => photo.id))}>{es ? "Elegir todas" : "Choose all"}</button>
      <label className="tamano"><span>{es ? "Tamaño" : "Size"}</span><input type="range" className="h-des" min={90} max={380} step={10} value={height} onChange={event => {
        setHeight(Number(event.target.value));
        try { localStorage.setItem("daguerre-alto", event.target.value); } catch { /* private window */ }
      }} /></label>
    </div>
    <PhotoComparison photos={photos} onOpen={onOpen} open={comparing} onClose={() => setComparing(false)} t={t} />
    <div className="balda" style={{ "--alto": `${height}px` } as CSSProperties}>
      <PhotoGrid photos={photos} onOpen={onOpen} selectable={chosen.length > 0} selectedIds={new Set(selected)} onToggleSelect={toggle} days={days} lang={es ? "es" : "en"}
        onSelectRange={ids => setSelected(current => [...new Set([...current, ...ids])])} />
    </div>
    {chosen.length > 0 && <div className="elegidas">
      {panel && <div className="h-suelto hoja" role="dialog" aria-label={doing.find(([id]) => id === panel)?.[1]}>
        <button type="button" className="h-btn h-btn-0 h-btn-i cerrar" aria-label={t.close} onClick={() => setPanel(null)}><Icon name="x" /></button>
        {panel === "export" && <SelectionExport photos={chosen} t={t} />}
        {panel === "production" && <ProductionSelection photos={stills} t={t} />}
        {panel === "album" && <SelectionAlbum photos={chosen} t={t} />}
        {panel === "rating" && <BatchRating key={chosen.map(photo => photo.id).join(",")} photos={chosen} t={t} />}
        {panel === "keywords" && <BatchKeywords key={chosen.map(photo => photo.id).join(",")} photos={chosen} t={t} />}
      </div>}
      <div className="h-flot h-suelto" role="toolbar" aria-label={es ? "Fotos elegidas" : "Chosen photos"}>
        <b>{chosen.length} {es ? (chosen.length === 1 ? "elegida" : "elegidas") : "chosen"}</b>
        {doing.map(([id, text]) => <button key={id} type="button" className="h-btn h-btn-0" aria-pressed={panel === id} onClick={() => setPanel(panel === id ? null : id)}>{text}</button>)}
        {(stills.length > 0 || extra.length > 0) && <Menu label={es ? "Más" : "More"} items={[
          ...(stills.length ? [{ text: es ? "Pegar revelado" : "Paste develop settings", disabled: !copiedDevelop(), run: () => void paste() }] : []),
          ...extra.map(item => ({ text: item.text, danger: item.danger, run: () => { item.run(chosen.map(photo => photo.id)); clear(); } })),
        ]} />}
        <button type="button" className="h-btn h-btn-0 h-btn-i" aria-label={es ? "Dejar de elegir" : "Clear"} onClick={clear}><Icon name="x" /></button>
      </div>
    </div>}
  </>;
}
