import DropPhotos from "./components/DropPhotos";
import { useCallback, useEffect, useState } from "react";
import { Languages, Moon, Sun } from "lucide-react";
import { api } from "./api";
import Sidebar, { type Page } from "./components/Sidebar";
import { setPage as setCopilotPage } from "./copilot-context";
import { useCopilotRefresh } from "./copilot-hooks";
import { detectLang, dict, type Lang } from "./i18n";
import ActivityPage from "./pages/ActivityPage";
import AlbumsPage from "./pages/AlbumsPage";
import ProductionPage from "./pages/ProductionPage";
import DuplicatesPage from "./pages/DuplicatesPage";
import LibraryPage from "./pages/LibraryPage";
import Lightbox from "./components/Lightbox";
import type { PhotoDetail } from "./types";
import PlacesPage from "./pages/PlacesPage";
import ExactPlace from "./pages/ExactPlace";
import SearchPage from "./pages/SearchPage";
import SettingsPage from "./pages/SettingsPage";
import TimelinePage from "./pages/TimelinePage";
import VideosPage from "./pages/VideosPage";
import type { LibraryStatus } from "./types";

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

function initialTheme(): Theme {
  const stored = readStored("daguerre-theme");
  if (stored === "light" || stored === "dark") return stored;
  return "dark"; // dark by default; the toggle still switches to light
}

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
  const [lang, setLang] = useState<Lang>(initialLang);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [status, setStatus] = useState<LibraryStatus | null>(null);
  const [linkedPhoto,setLinkedPhoto] = useState<PhotoDetail | null>(null);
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
  const [linkedAlbum] = useState<string | null>(() => new URLSearchParams(location.search).get("album"));
  const [linkedPlace, setLinkedPlace] = useState(() => new URLSearchParams(location.search).get("place"));
  // ?video=<id> opens that video (where hoard://daguerre/video links land).
  const [linkedVideo, setLinkedVideo] = useState(() => new URLSearchParams(location.search).get("video"));
  const [platformIsWindows] = useState(() => navigator.userAgent.toLowerCase().includes("windows"));

  const t = dict[lang];

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = t.appName;
  }, [lang, t.appName]);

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

  const titleByPage: Record<Page, string> = {
    library: t.nav_library,
    search: t.nav_search,
    duplicates: t.nav_duplicates,
    timeline: t.nav_timeline,
    places: t.nav_places,
    albums: t.nav_albums,
    production: t.nav_production,
    videos: t.nav_videos,
    settings: t.nav_settings,
    activity: t.nav_activity,
  };

  const runningJob = status?.recent_jobs.find((j) => j.status === "running");

  return (
    <div className="app-shell">
      <Sidebar page={page} onNavigate={next => { setLinkedPlace(null); setLinkedVideo(null); setPage(next); }} t={t} status={status} />
      <div className="main">
        <header className="topbar">
          <div className="topbar-title">
            <h1>{titleByPage[page]}</h1>
            {status && (
              <span className="topbar-sub">
                {t.library_count(status.photo_count)}
                {runningJob && (
                  <>
                    {" · "}
                    <span className="topbar-busy">{t.indexing_now}</span> {Math.round(runningJob.progress * 100)}%
                  </>
                )}
              </span>
            )}
          </div>
          <div className="topbar-actions">
            <button className="icon-btn" onClick={toggleLang} title={t.lang_switch} aria-label="Language">
              <Languages size={16} />
              <span className="icon-btn-label">{t.lang_switch}</span>
            </button>
            <button
              className="icon-btn"
              onClick={toggleTheme}
              title={theme === "light" ? t.theme_dark : t.theme_light}
              aria-label="Theme"
            >
              {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
            </button>
          </div>
        </header>
        <main className="content">
          {linkedPhotoState === "loading" && <p className="muted" role="status">{t.loading}</p>}
          {linkedPhotoState === "error" && <p role="alert" className="error-text">
            {lang === "es" ? "No se ha podido abrir esta foto." : "This photo could not be opened."}
            {" "}<button className="btn" type="button" onClick={() => setLinkedPhotoState(null)}>{t.nav_library}</button>
          </p>}
          {page === "library" && (
            <LibraryPage
              t={t}
              platformIsWindows={platformIsWindows}
              status={status}
              onOpenSettings={() => setPage("settings")}
              onImported={refreshStatus}
            />
          )}
          {page === "search" && (
            <SearchPage t={t} platformIsWindows={platformIsWindows} onOpenSettings={() => setPage("settings")} />
          )}
          {page === "duplicates" && <DuplicatesPage t={t} platformIsWindows={platformIsWindows} />}
          {page === "timeline" && <TimelinePage t={t} platformIsWindows={platformIsWindows} />}
          {page === "places" && (linkedPlace
            ? <ExactPlace key={linkedPlace} placeKey={linkedPlace} t={t} platformIsWindows={platformIsWindows}
                onBack={() => setLinkedPlace(null)} />
            : <PlacesPage t={t} platformIsWindows={platformIsWindows} onOpenSettings={() => setPage("settings")} />)}
          {page === "albums" && <AlbumsPage t={t} platformIsWindows={platformIsWindows} initialAlbumId={linkedAlbum} />}
          {page === "production" && <ProductionPage t={t} initialId={linkedBoard}
            initialRevision={linkedRevision} initialShot={linkedShot} />}
          {page === "videos" && <VideosPage t={t} platformIsWindows={platformIsWindows} status={status} initialId={linkedVideo} />}
          {page === "settings" && <SettingsPage t={t} status={status} onChanged={refreshStatus} />}
          {page === "activity" && <ActivityPage t={t} />}
          <DropPhotos es={lang === "es"} />
          {linkedPhoto && <Lightbox arrived photos={[linkedPhoto]} index={0} onIndexChange={()=>{}} onClose={()=>setLinkedPhoto(null)} t={t} platformIsWindows={platformIsWindows} />}
        </main>
      </div>
    </div>
  );
}
