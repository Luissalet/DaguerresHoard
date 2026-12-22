import { fileName } from "../api";
import Icon, { type IconName } from "../icons";
import { dict, type Dict } from "../i18n";
import type { LibraryStatus } from "../types";

export type Page = "library" | "search" | "duplicates" | "timeline" | "places" | "albums" | "production" | "videos" | "settings" | "activity";

export const PLACES: { id: Page; icon: IconName; labelKey: keyof Dict }[] = [
  { id: "library", icon: "photos", labelKey: "nav_library" },
  { id: "search", icon: "search", labelKey: "nav_search" },
  { id: "timeline", icon: "time", labelKey: "nav_timeline" },
  { id: "places", icon: "place", labelKey: "nav_places" },
  { id: "albums", icon: "album", labelKey: "nav_albums" },
  { id: "production", icon: "board", labelKey: "nav_production" },
  { id: "videos", icon: "video", labelKey: "nav_videos" },
  { id: "duplicates", icon: "copies", labelKey: "nav_duplicates" },
];
const BELOW: typeof PLACES = [
  { id: "activity", icon: "eye", labelKey: "nav_activity" },
  { id: "settings", icon: "settings", labelKey: "nav_settings" },
];

export default function Sidebar({ page, folder, onNavigate, onFolder, t, status }: {
  page: Page;
  folder?: number;
  onNavigate: (page: Page) => void;
  onFolder: (id?: number) => void;
  t: Dict;
  status: LibraryStatus | null;
}) {
  const es = t === dict.es;
  const roots = status?.roots ?? [];
  const names = roots.map(root => { const name = fileName(root.path); return name === "imports" ? (es ? "Añadidas aquí" : "Added here") : name; });
  const number = new Intl.NumberFormat(es ? "es" : "en");
  const counts: Partial<Record<Page, number>> = { library: status?.photo_count, videos: status?.video_count };
  const row = ({ id, icon, labelKey }: (typeof PLACES)[number]) => <button key={id} type="button" className="h-fila"
    aria-current={page === id && (id !== "library" || folder === undefined) ? "page" : undefined} onClick={() => (id === "library" ? onFolder(undefined) : onNavigate(id))}>
    <Icon name={icon} /><span className="h-crece">{t[labelKey] as string}</span>{counts[id] !== undefined && <small>{number.format(counts[id]!)}</small>}
  </button>;
  return <nav className="h-lateral h-panel" aria-label={es ? "Secciones" : "Sections"}>
    <div>{PLACES.map(row)}</div>
    {roots.length > 0 && <div className="carpetas h-rueda">
      <div className="rotulo">{es ? "Carpetas" : "Folders"}</div>
      {roots.map((root, index) => <button key={root.id} type="button" className="h-fila" title={root.path} aria-current={page === "library" && folder === root.id ? "page" : undefined}
        onClick={() => onFolder(root.id)}>
        <Icon name="folder" /><span className="h-crece">{names.indexOf(names[index]) === names.lastIndexOf(names[index]) ? names[index] : root.path}</span>
        <small className={root.exists ? undefined : "falta"}>{root.exists ? number.format(root.photo_count) : (es ? "no está" : "missing")}</small>
      </button>)}
    </div>}
    <div className="abajo">{BELOW.map(row)}</div>
  </nav>;
}
