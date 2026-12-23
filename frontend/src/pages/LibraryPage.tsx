import { ADDED } from "../components/DropPhotos";
import { useCallback, useEffect, useRef, useState } from "react";
import { Images, Settings } from "lucide-react";
import { api, errorText, fileName } from "../api";
import Lightbox from "../components/Lightbox";
import { useCopilotRefresh } from "../copilot-hooks";
import PhotoSelection from "../components/PhotoSelection";
import { DEVELOPED } from "../components/recipe";
import ImportPhotos from "../components/ImportPhotos";
import type { Dict } from "../i18n";
import type { LibraryStatus, Photo } from "../types";
import "./library-folder.css";

interface Props {
  t: Dict;
  platformIsWindows: boolean;
  status: LibraryStatus | null;
  onOpenSettings: () => void;
  onImported: () => void;
}

const PAGE = 90;

export default function LibraryPage(props: Props) {
  const { status, t } = props;
  const [folder, setFolder] = useState<number>();
  const roots = status?.roots ?? [];
  const active = roots.find(root => root.id === folder);
  const names = roots.map(root => fileName(root.path));
  const [arrivals, setArrivals] = useState(0);
  const { onImported } = props;
  useEffect(() => {
    const added = () => { setArrivals(n => n + 1); onImported(); };
    window.addEventListener(ADDED, added);
    return () => window.removeEventListener(ADDED, added);
  }, [onImported]);

  return <>
    <div className="toolbar">
      <ImportPhotos t={t} onImported={() => { setArrivals(n => n + 1); props.onImported(); }} />
    </div>
    {roots.length > 0 && <label className="toolbar library-folder">
      <span>{t.library_folder}</span>
      <select className="input" value={active?.id ?? ""}
        onChange={event => setFolder(event.target.value ? Number(event.target.value) : undefined)}>
        <option value="">{t.library_all_folders}</option>
        {roots.map((root, index) => {
          const label = names.indexOf(names[index]) === names.lastIndexOf(names[index]) ? names[index] : root.path;
          return <option key={root.id} value={root.id}>{label}</option>;
        })}
      </select>
    </label>}
    <LibraryGrid key={`${active?.id ?? "all"}:${arrivals}`} {...props} rootId={active?.id}
      photoCount={active?.photo_count ?? status?.photo_count ?? 0} />
  </>;
}

function LibraryGrid({ t, platformIsWindows, status, onOpenSettings, rootId, photoCount }:
  Props & { rootId?: number; photoCount: number }) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const busy = useRef(false);

  const loadMore = useCallback(
    async (offset: number | null, replace = false) => {
      if (busy.current || offset === null) return;
      busy.current = true;
      setLoading(true);
      try {
        const result = await api.listPhotos({ offset, limit: PAGE, root_id: rootId });
        setPhotos((prev) => (replace ? result.results : [...prev, ...result.results]));
        setNextOffset(result.next_offset);
        setError(null);
      } catch (e) {
        setError(errorText(e));
      } finally {
        busy.current = false;
        setLoading(false);
      }
    },
    [rootId],
  );

  // First page, then refresh as a scan adds photos -- but only while the
  // first page is not full yet or when the scan ends, so a long scan does
  // not keep throwing the user back to the top. Never under the lightbox.
  const indexing = status?.indexing ?? false;
  const loadedCount = useRef(0);
  loadedCount.current = photos.length;
  useEffect(() => {
    if (openIndex !== null) return;
    if (indexing && loadedCount.current >= PAGE) return;
    loadMore(0, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoCount, indexing, loadMore]);

  // The assistant finished a turn: re-read what is already loaded (same photos, fresh data) without jumping the scroll.
  const reread = () => {
    if (busy.current || openIndex !== null) return; // the open photo refreshes itself; the list behind it must not shift
    api
      .listPhotos({ offset: 0, limit: Math.min(500, Math.max(PAGE, loadedCount.current)), root_id: rootId })
      .then((r) => {
        if (busy.current) return;
        setPhotos(r.results);
        setNextOffset(r.next_offset);
      })
      .catch(() => {});
  };
  useCopilotRefresh(reread);

  // Photos developed here: their thumbnails are read again once the lightbox is not over the grid.
  const stale = useRef(false);
  const [developed, setDeveloped] = useState(0);
  useEffect(() => {
    const on = () => { stale.current = true; setDeveloped(n => n + 1); };
    window.addEventListener(DEVELOPED, on);
    return () => window.removeEventListener(DEVELOPED, on);
  }, []);
  useEffect(() => {
    if (!stale.current || openIndex !== null) return;
    stale.current = false;
    reread();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [developed, openIndex]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) loadMore(nextOffset);
      },
      { rootMargin: "600px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadMore, nextOffset]);

  if (photos.length === 0 && !loading) {
    return (
      <div className="empty-state">
        <Images size={40} />
        <h3>{error ? t.error_generic : indexing ? t.indexing_now : rootId ? t.library_empty_folder : t.empty_library_title}</h3>
        {error ? <p role="alert">{error}</p> : !rootId && <p>{t.empty_library_body}</p>}
        {error && <button className="btn" type="button" onClick={() => void loadMore(0, true)}>{t.albums_search_retry}</button>}
        {!error && !indexing && !rootId && (
          <button className="btn btn-primary" onClick={onOpenSettings}>
            <Settings size={14} /> {t.open_settings}
          </button>
        )}
      </div>
    );
  }

  return (
    <div>
      <PhotoSelection photos={photos} onOpen={setOpenIndex} t={t} />
      <div ref={sentinelRef} style={{ height: 1 }} />
      {loading && <p className="muted center" role="status">{t.loading}</p>}
      {error && <p className="error-text">{error}</p>}
      {openIndex !== null && (
        <Lightbox
          photos={photos}
          index={openIndex}
          onClose={() => setOpenIndex(null)}
          onIndexChange={setOpenIndex}
          t={t}
          platformIsWindows={platformIsWindows}
        />
      )}
    </div>
  );
}
