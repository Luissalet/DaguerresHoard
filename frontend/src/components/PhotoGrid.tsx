import { useMemo, useRef, type CSSProperties, type MouseEvent } from "react";
import { fileName } from "../api";
import Icon from "../icons";
import type { Photo } from "../types";

interface Props {
  photos: Photo[];
  onOpen: (index: number) => void;
  /** Choosing: a click marks the photo instead of opening it. */
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  /** Marks everything between the last photo marked and this one. */
  onSelectRange?: (ids: string[]) => void;
  /** Groups by day, with the date and the place over each group. */
  days?: boolean;
  lang?: string;
}

export const photoUri = (photo: Photo) => (photo.video_id ? `hoard://daguerre/video/${photo.video_id}` : `hoard://daguerre/photo/${photo.id}`);
const ratioOf = (photo: Photo) => Math.min(3.2, Math.max(0.45, photo.width && photo.height ? photo.width / photo.height : 1.5));

export function dayName(day: string, lang: string): string {
  if (!day) return lang === "es" ? "Sin fecha" : "No date";
  const date = new Date(`${day}T12:00:00`);
  return date.toLocaleDateString(lang, { weekday: "short", day: "numeric", month: "long", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

/** Photos in their own proportions, in rows of the same height that fill the width. */
export default function PhotoGrid({ photos, onOpen, selectable, selectedIds, onToggleSelect, onSelectRange, days, lang = document.documentElement.lang || "es" }: Props) {
  const anchor = useRef<number | null>(null);
  const groups = useMemo(() => {
    if (!days) return [{ day: null as string | null, places: [] as string[], items: photos.map((photo, index) => ({ photo, index })) }];
    const out: { day: string | null; places: string[]; items: { photo: Photo; index: number }[] }[] = [];
    photos.forEach((photo, index) => {
      const day = photo.taken_at?.slice(0, 10) ?? "";
      if (!out.length || out[out.length - 1].day !== day) out.push({ day, places: [], items: [] });
      const group = out[out.length - 1];
      group.items.push({ photo, index });
      const place = photo.place?.split(",")[0];
      if (place && !group.places.includes(place)) group.places.push(place);
    });
    return out;
  }, [photos, days]);

  function press(event: MouseEvent, photo: Photo, index: number, mark: boolean) {
    if (onToggleSelect && event.shiftKey && onSelectRange && anchor.current !== null) {
      event.preventDefault();
      const [from, to] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
      onSelectRange(photos.slice(from, to + 1).map(item => item.id));
    } else if (onToggleSelect && (mark || selectable || event.ctrlKey || event.metaKey)) onToggleSelect(photo.id);
    else { onOpen(index); return; }
    anchor.current = index;
  }

  return <div className={days ? "dias" : undefined}>{groups.map((group, at) => <section key={`${group.day}-${at}`} className="dia">
    {group.day !== null && <h3>{dayName(group.day, lang)}{group.places.length > 0 && <span>{group.places.slice(0, 3).join(", ")}</span>}</h3>}
    <div className="fotos" data-look="content">
      {group.items.map(({ photo, index }) => {
        const chosen = !!selectedIds?.has(photo.id), name = fileName(photo.path);
        return <div key={photo.id} className="foto" style={{ "--r": ratioOf(photo) } as CSSProperties} aria-selected={onToggleSelect ? chosen : undefined}
          data-hoard-thing={photoUri(photo)} data-hoard-type={photo.video_id ? "video" : "image"} data-hoard-title={photo.video_name ?? name}>
          <button type="button" className="foto-abrir" title={name} aria-label={name} onClick={event => press(event, photo, index, false)}>
            <img src={photo.thumbnail_url} alt="" loading="lazy" decoding="async" draggable={false} />
          </button>
          {onToggleSelect && <button type="button" className="foto-elegir" aria-pressed={chosen} aria-label={(lang === "es" ? "Elegir " : "Choose ") + name} onClick={event => press(event, photo, index, true)}><Icon name="check" /></button>}
          {photo.video_id && <span className="foto-dato">{photo.timestamp}</span>}
          {photo.relevance && photo.relevance !== "strong" && <span className="foto-dato foto-parecido">{lang === "es" ? (photo.relevance === "medium" ? "parecida" : "poco parecida") : photo.relevance === "medium" ? "similar" : "loosely similar"}</span>}
        </div>;
      })}
    </div>
  </section>)}</div>;
}
