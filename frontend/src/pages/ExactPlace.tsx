import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import Lightbox from "../components/Lightbox";
import PhotoSelection from "../components/PhotoSelection";
import Icon from "../icons";
import { useArrival } from "../components/use-arrival";
import { dict, type Dict } from "../i18n";

interface Props {
  placeKey: string;
  t: Dict;
  platformIsWindows: boolean;
  onBack: () => void;
}

type PlacePage = Awaited<ReturnType<typeof api.photosAtPlace>>;

export default function ExactPlace({ placeKey, t, platformIsWindows, onBack }: Props) {
  const es = t === dict.es;
  const [result, setResult] = useState<PlacePage | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<"missing" | "failed" | null>(null);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const titleRef = useArrival(result !== null);
  const revision = useRef(0);
  const load = useCallback(async (offset = 0) => {
    const loading = ++revision.current;
    setPending(true);
    setError(null);
    try {
      const next = await api.photosAtPlace(placeKey, offset);
      if (loading !== revision.current) return;
      setResult(current => !offset || !current ? next : { ...next, results: [...current.results, ...next.results] });
    } catch (failure) {
      if (loading === revision.current) setError(failure instanceof ApiError && failure.code === "not_found" ? "missing" : "failed");
    } finally {
      if (loading === revision.current) setPending(false);
    }
  }, [placeKey]);

  useEffect(() => {
    void load();
    return () => { revision.current += 1; };
  }, [load]);

  return (
    <div>
      <div className="cabeza">
        <button className="h-btn h-btn-0 h-btn-i" type="button" onClick={onBack} aria-label={t.nav_places} title={t.nav_places}><Icon name="back" /></button>
        {result && <>
          <h2 ref={titleRef} tabIndex={-1}>{result.place.label}</h2>
          <span className="nota">{t.photos_count(result.count)}</span>
        </>}
      </div>
      {pending && <p className="nota aparte" role="status">{t.loading}</p>}
      {error && <div role="alert" className="aparte">
        <p className="error-text">{error === "missing"
          ? (es ? "Este lugar ya no está en la fototeca." : "This place is no longer in the library.")
          : (es ? "No se han podido cargar las fotos del lugar." : "The photos from this place could not be loaded.")}</p>
        <button className="h-btn" type="button" onClick={() => void load(result?.next_offset ?? 0)}>{es ? "Reintentar" : "Retry"}</button>
      </div>}
      {result && (!result.results.length
        ? <p className="nota aparte">{t.no_results}</p>
        : <PhotoSelection photos={result.results} onOpen={setOpenIndex} t={t} days />)}
      {result?.next_offset != null && !error && <button className="h-btn aparte" type="button" disabled={pending}
        onClick={() => void load(result.next_offset!)}>{es ? "Cargar más fotos" : "Load more photos"}</button>}
      {result && openIndex !== null && <Lightbox photos={result.results} index={openIndex} onIndexChange={setOpenIndex}
        onClose={() => setOpenIndex(null)} t={t} platformIsWindows={platformIsWindows} />}
    </div>
  );
}
