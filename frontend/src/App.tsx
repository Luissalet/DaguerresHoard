import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import Sidebar, { type Page } from "./components/Sidebar";
import Lightbox from "./components/Lightbox";
import Menu from "./components/Menu";
import { setPage as setCopilotPage } from "./copilot-context";
import { useCopilotRefresh } from "./copilot-hooks";
import { familyActions, importFiles, useThing } from "./family";
import { detectLang, dict, type Lang } from "./i18n";
import Icon from "./icons";
import ActivityPage from "./pages/ActivityPage";
import AlbumsPage from "./pages/AlbumsPage";
import DuplicatesPage from "./pages/DuplicatesPage";
import ExactPlace from "./pages/ExactPlace";
import LibraryPage from "./pages/LibraryPage";
import PlacesPage from "./pages/PlacesPage";
import ProductionPage from "./pages/ProductionPage";
import SearchPage from "./pages/SearchPage";
import SettingsPage from "./pages/SettingsPage";
import TimelinePage from "./pages/TimelinePage";
import VideosPage from "./pages/VideosPage";
import type { LibraryStatus, PhotoDetail } from "./types";

type Theme = "light" | "dark";

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // best-effort only: a private window or blocked storage should not break the app
  }
}

const initialTheme = (): Theme => (readStored("daguerre-theme") === "light" ? "light" : "dark");

function initialLang(): Lang {
  const stored = readStored("daguerre-lang");
  return stored === "en" || stored === "es" ? stored : detectLang();
}

export default function App() {
  const [page, setPage] = useState<Page>(() => {
    const address = new URLSearchParams(location.search);
    if (address.get("board") || address.get("view") === "production") return "production";
    if (address.get("place")) return "places";
    if (address.get("video")) return "videos";
    return address.get("album") ? "albums" : "library";
  });
  const [visit, setVisit] = useState(0); // choosing a section again takes it back to its start
  const [folder, setFolder] = useState<number>();
  const [panel, setPanel] = useState("");
  const [lang, setLang] = useState<Lang>(initialLang);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [status, setStatus] = useState<LibraryStatus | null>(null);
  const [linkedPhoto, setLinkedPhoto] = useState<PhotoDetail | null>(null);
  const [linkedPhotoState, setLinkedPhotoState] = useState<"loading" | "error" | null>(
    () => new URLSearchParams(location.search).get("photo") ? "loading" : null,
  );
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("photo");
    if (!id) return;
    let current = true;
    api.getPhoto(id).then(photo => {
      if (!current) return;
      setLinkedPhoto(photo);
      setLinkedPhotoState(null);
    }).catch(() => { if (current) setLinkedPhotoState("error"); });
    return () => { current = false; };
  }, []);
  // ?album=<id> and ?place=<key> open that album or place (where the family's hoard://daguerre/album|place links land).
  const [linkedBoard] = useState(() => new URLSearchParams(location.search).get("board"));
  const [linkedRevision] = useState(() => new URLSearchParams(location.search).get("revision"));
  const [linkedShot] = useState(() => new URLSearchParams(location.search).get("shot"));
  const [linkedAlbum, setLinkedAlbum] = useState<string | null>(() => new URLSearchParams(location.search).get("album"));
  const [linkedVideo, setLinkedVideo] = useState<string | null>(() => new URLSearchParams(location.search).get("video"));
  const [linkedPlace, setLinkedPlace] = useState(() => new URLSearchParams(location.search).get("place"));
  const [platformIsWindows] = useState(() => navigator.userAgent.toLowerCase().includes("windows"));

  const t = dict[lang];
  const es = lang === "es";

  useEffect(() => {
    if (theme === "light") document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = "Daguerre";
  }, [lang]);

  const refreshStatus = useCallback(() => {
    api
      .libraryStatus()
      .then(setStatus)
      .catch(() => {});
  }, []);

  useEffect(refreshStatus, [refreshStatus]);
  useEffect(() => setCopilotPage(page), [page]);
  useCopilotRefresh(refreshStatus);

  // While a scan or model download runs, keep the counts and progress fresh.
  useEffect(() => {
    if (!status?.indexing) return;
    const id = setInterval(refreshStatus, 1500);
    return () => clearInterval(id);
  }, [status?.indexing, refreshStatus]);

  function go(next: Page, root?: number) {
    if (linkedBoard && next !== "production") history.replaceState(null, "", "/photos/");
    if (linkedBoard && next === "production") { location.assign("/photos/?view=production"); return; }
    setLinkedPlace(null); setLinkedAlbum(null); setLinkedVideo(null);
    setFolder(root); setPage(next); setPanel(""); setVisit(n => n + 1);
  }

  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    writeStored("daguerre-theme", next);
  }

  function toggleLang() {
    const next = lang === "en" ? "es" : "en";
    setLang(next);
    writeStored("daguerre-lang", next);
  }

  // Ctrl K: every section and what the page can do
  const latest = useRef(go);
  latest.current = go;
  useEffect(() => familyActions("app", () => [
    ...(["library", "search", "timeline", "places", "albums", "production", "videos", "duplicates", "settings"] as Page[]).map(id => ({
      id: `go-${id}`, title: { es: dict.es[`nav_${id}` as keyof typeof dict.es] as string, en: dict.en[`nav_${id}` as keyof typeof dict.en] as string }, when: () => true, run: () => latest.current(id) })),
    { id: "import", title: { es: "Añadir fotos", en: "Add photos" }, icon: "plus", keywords: "importar import subir", run: () => picker.current?.click() },
  ]), []);

  // files dropped anywhere join the library
  const picker = useRef<HTMLInputElement>(null);
  const [arrivals, setArrivals] = useState(0);
  const add = useCallback(async (files: File[]) => {
    if (await importFiles(files, document.documentElement.lang === "es")) { refreshStatus(); setArrivals(n => n + 1); }
  }, [refreshStatus]);
  useEffect(() => {
    const files = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes("Files");
    const over = (event: DragEvent) => { if (files(event)) event.preventDefault(); };
    const drop = (event: DragEvent) => {
      if (!files(event) || event.defaultPrevented) return;
      event.preventDefault();
      void add([...event.dataTransfer!.files]);
    };
    document.addEventListener("dragover", over);
    document.addEventListener("drop", drop);
    return () => { document.removeEventListener("dragover", over); document.removeEventListener("drop", drop); };
  }, [add]);
  useThing(linkedPhoto && !linkedPhoto.video_id ? `hoard://daguerre/photo/${linkedPhoto.id}` : null);

  const running = status?.recent_jobs.find(job => job.status === "running");
  const number = new Intl.NumberFormat(lang);
  const places: { ve: string; page?: Page; text: string }[] = [
    { ve: "", page: "library", text: es ? "Fotos" : "Photos" }, { ve: "", page: "search", text: t.nav_search }, { ve: "", page: "albums", text: t.nav_albums }, { ve: "lateral", text: es ? "Todo" : "All" },
  ];
  const settings = () => go("settings");

  return <div className="h-app" data-sin="inspector" data-ve={panel}>
    <header className="h-barra h-arriba">
      <i className="h-canal" /><b className="marca">Daguerre</b>
      <nav className="modulos" aria-label={es ? "Módulos" : "Modules"}>
        <a href="/photos/" aria-current="page">{es ? "Fotos" : "Photos"}</a><a href="/vector/">{es ? "Ilustración" : "Illustration"}</a><a href="/projects">{es ? "Proyectos" : "Projects"}</a>
      </nav>
      <span className="h-crece" />
      {running && <span className="trabajo" role="status"><span>{t.indexing_now} {Math.round(running.progress * 100)} %</span>
        <span className="h-prog" style={{ "--v": running.progress } as React.CSSProperties} /></span>}
      <button type="button" className="h-btn" aria-label={es ? "Añadir fotos" : "Add photos"} onClick={() => picker.current?.click()}><Icon name="plus" /><span>{es ? "Añadir fotos" : "Add photos"}</span></button>
      <input ref={picker} type="file" accept="image/*,video/*" multiple hidden onChange={event => { void add([...(event.target.files ?? [])]); event.target.value = ""; }} />
      <Menu label={es ? "Más" : "More"} items={[
        { text: theme === "light" ? t.theme_dark : t.theme_light, run: toggleTheme },
        { text: t.lang_switch, run: toggleLang },
      ]} />
    </header>
    <Sidebar page={page} folder={folder} onNavigate={go} onFolder={id => go("library", id)} t={t} status={status} />
    <main className="h-centro">
      {linkedPhotoState === "loading" && <p className="nota aparte" role="status">{t.loading}</p>}
      {linkedPhotoState === "error" && <div className="h-aviso" role="alert"><span className="h-crece">{es ? "No se ha podido abrir esta foto." : "This photo could not be opened."}</span>
        <button className="h-btn h-btn-0 h-btn-s" type="button" onClick={() => setLinkedPhotoState(null)}>{t.close}</button></div>}
      <div className="pagina" key={`${page}-${visit}`}>
        {page === "library" && <LibraryPage t={t} platformIsWindows={platformIsWindows} status={status} rootId={folder} arrivals={arrivals} onOpenSettings={settings} />}
        {page === "search" && <SearchPage t={t} platformIsWindows={platformIsWindows} onOpenSettings={settings} />}
        {page === "duplicates" && <DuplicatesPage t={t} platformIsWindows={platformIsWindows} />}
        {page === "timeline" && <TimelinePage t={t} platformIsWindows={platformIsWindows} />}
        {page === "places" && (linkedPlace
          ? <ExactPlace key={linkedPlace} placeKey={linkedPlace} t={t} platformIsWindows={platformIsWindows}
              onBack={() => setLinkedPlace(null)} />
          : <PlacesPage t={t} platformIsWindows={platformIsWindows} onOpenSettings={settings} />)}
        {page === "albums" && <AlbumsPage t={t} platformIsWindows={platformIsWindows} initialAlbumId={linkedAlbum} />}
        {page === "production" && <ProductionPage t={t} initialId={linkedBoard}
          initialRevision={linkedRevision} initialShot={linkedShot} />}
        {page === "videos" && <VideosPage t={t} platformIsWindows={platformIsWindows} status={status} initialVideoId={linkedVideo} />}
        {page === "settings" && <SettingsPage t={t} status={status} onChanged={refreshStatus} />}
        {page === "activity" && <ActivityPage t={t} />}
      </div>
      {linkedPhoto && <Lightbox arrived photos={[linkedPhoto]} index={0} onIndexChange={() => {}} onClose={() => { setLinkedPhoto(null); history.replaceState(null, "", "/photos/"); }} t={t} platformIsWindows={platformIsWindows} />}
    </main>
    <footer className="h-estado h-barra h-abajo">
      {status && <>
        <span>{t.library_count(status.photo_count)}</span>
        {status.video_count > 0 && <span>{number.format(status.video_count)} {es ? (status.video_count === 1 ? "vídeo" : "vídeos") : (status.video_count === 1 ? "video" : "videos")}</span>}
        {status.missing_count > 0 && <span className="falta">{number.format(status.missing_count)} {es ? "sin su disco" : "with their drive away"}</span>}
        <span className="h-crece" />
        <button type="button" title={status.embedder.semantic ? t.model_semantic : t.model_fallback} onClick={settings}>
          {status.embedder.semantic ? (es ? "Busca por lo que se ve" : "Searches by what is seen") : t.fallback_title}</button>
      </>}
    </footer>
    <nav className="destinos" aria-label={es ? "Destinos" : "Places"}>
      {places.map(place => <button key={place.text} type="button" aria-pressed={place.ve ? panel === place.ve : !panel && page === place.page}
        onClick={() => (place.page ? go(place.page) : setPanel(panel ? "" : place.ve))}>{place.text}</button>)}
    </nav>
  </div>;
}
