import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../api";
import Lightbox from "../components/Lightbox";
import { useCopilotRefresh } from "../copilot-hooks";
import PhotoSelection from "../components/PhotoSelection";
import type { Dict } from "../i18n";
import type { LibraryStatus, Photo } from "../types";

interface Props {
  t: Dict;
  platformIsWindows: boolean;
  status: LibraryStatus | null;
  rootId?: number;
  /** Grows when files dropped on the page have joined the library. */
  arrivals: number;
  onOpenSettings: () => void;
}

const PAGE = 90;

export default function LibraryPage(props: Props) {
  const { status, rootId } = props;
  const active = status?.roots.find(root => root.id === rootId);
  return <LibraryGrid key={rootId ?? "all"} {...props} photoCount={active?.photo_count ?? status?.photo_count ?? 0} />;
}

function LibraryGrid({ t, platformIsWindows, status, onOpenSettings, rootId, arrivals, photoCount }: Props & { photoCount: number }) {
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
  }, [photoCount, indexing, arrivals, loadMore]);

  // Re-read what is already loaded (same photos, fresh data) without jumping the scroll: after a turn of the assistant or
  // when something was changed from here.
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
  const wasOpen = useRef(false);
  useEffect(() => {
    if (openIndex === null && wasOpen.current) reread(); // it may look different now
    wasOpen.current = openIndex !== null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openIndex]);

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
    return <div className="h-vacio">
      <b>{error ? t.error_generic : indexing ? t.indexing_now : rootId ? t.library_empty_folder : t.empty_library_title}</b>
      {error && <span role="alert">{error}</span>}
      {error && <button className="h-btn" type="button" onClick={() => void loadMore(0, true)}>{t.albums_search_retry}</button>}
      {!error && !indexing && !rootId && <button className="h-btn" type="button" onClick={onOpenSettings}>{t.add_folder}</button>}
    </div>;
  }

  return (
    <div>
      <PhotoSelection photos={photos} onOpen={setOpenIndex} t={t} days onChanged={reread} />
      <div ref={sentinelRef} style={{ height: 1 }} />
      {loading && <p className="nota aparte" role="status">{t.loading}</p>}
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
