import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ExternalLink, FolderPlus, Minus, Plus, Sparkles, X } from "lucide-react";
import { api, errorText, fileName, formatBytes, type CraftArtifact, type CraftEngineStatus } from "../api";
import { missingReason, useBackend } from "../backendStatus";
import { dict, type Dict } from "../i18n";
import { useCopilotForm, useCopilotOpen, useCopilotRefresh } from "../copilot-hooks";
import EditsPanel from "./EditsPanel";
import ReferenceMatch from "./ReferenceMatch";
import FrameStrip from "./FrameStrip";
import SimilarPhotos from "./SimilarPhotos";
import { frameAsPhoto, type Album, type Photo, type PhotoDetail, type VideoDetail } from "../types";

import { useArrival } from "./use-arrival";
import PhotoText from "./PhotoText";
import PhotoArchive from "./PhotoArchive";
import PhotoPublication from "./PhotoPublication";
import CaptionEditor from "./CaptionEditor";
import CopyFamilyAddress from "./CopyFamilyAddress";
import PhotoProductionUses from "./PhotoProductionUses";
import PhotoExposure from "./PhotoExposure";
import PhotoPalette from "./PhotoPalette";
import LiveStage from "./LiveStage";
import Proposals, { useProposedRecipe } from "./Proposals";
import { hasUnsaved, resetLive, setLive, tryOut, useLive } from "./liveDevelop";
import FamilyRelated from "./FamilyRelated";
import { familyAddress } from "./family-links";

interface Props {
  arrived?: boolean;
  photos: Photo[];
  index: number;
  onClose: () => void;
  onIndexChange: (i: number) => void;
  t: Dict;
  platformIsWindows: boolean;
}

const MAX_ZOOM = 8;

export default function Lightbox({ photos, index, onClose, onIndexChange, t, platformIsWindows, arrived = false }: Props) {
  // A photo opened from the "Similar" strip may not be in `photos`; show it
  // on its own until the user navigates with the arrows again.
  const [detached, setDetached] = useState<Photo | null>(null);
  const photo = detached ?? photos[index];
  const titleRef = useArrival(arrived);
  const [detail, setDetail] = useState<PhotoDetail | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [fullLoaded, setFullLoaded] = useState(false);
  const [fullFailed, setFullFailed] = useState(false);
  // the saved develop recipe of the open photo, and whether the original is being looked at instead
  const [look, setLook] = useState<{ id: string; mark: string } | null>(null);
  const [original, setOriginal] = useState(false);
  // the photo as it would be with what an agent proposes for it
  const [suggested, setSuggested] = useState(false);
  const live = useLive();
  const [liveReady, setLiveReady] = useState(false);
  const [captioning, setCaptioning] = useState(false);
  const [captionError, setCaptionError] = useState<string | null>(null);
  const [video, setVideo] = useState<VideoDetail | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playerFailed, setPlayerFailed] = useState(false);
  const playerRef = useRef<HTMLVideoElement | null>(null);
  const backend = useBackend();
  const noVision = missingReason(backend?.vision, t.no_vision_model);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [albumName, setAlbumName] = useState("");
  const [albumMsg, setAlbumMsg] = useState<string | null>(null);
  const [craftStatus, setCraftStatus] = useState<CraftEngineStatus | null>(null);
  const [craftBusy, setCraftBusy] = useState(false);
  const [craftExposure, setCraftExposure] = useState(0.7);
  const [craftResult, setCraftResult] = useState<CraftArtifact | null>(null);
  const [craftError, setCraftError] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const relatedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.listAlbums().then(setAlbums).catch(() => {});
    api.craftStatus().then(setCraftStatus).catch(() => {});
  }, []);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDetail(null);
    setFullLoaded(false);
    setFullFailed(false);
    setOriginal(false);
    setSuggested(false);
    resetLive();
    setCaptionError(null);
    setAlbumMsg(null);
    setCraftResult(null);
    setCraftError(null);
    if (!photo) return;
    api.getPhoto(photo.id).then(fresh => {
      if (openId.current === fresh.id) setDetail(fresh);
    }).catch(() => {});
  }, [photo?.id]);

  // A key frame of a video: load the video's other frames, and keep an open player on this frame's time.
  useEffect(() => {
    setVideo(null);
    if (!photo?.video_id) return;
    let alive = true;
    api
      .getVideo(photo.video_id)
      .then((v) => alive && setVideo(v))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [photo?.video_id]);

  useEffect(() => {
    if (playing && playerRef.current && photo?.frame_ts !== undefined) playerRef.current.currentTime = photo.frame_ts;
  }, [photo?.id, playing]);

  useEffect(() => resetLive, []);
  // the browser's own way out: reload, back or closing the window
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => { if (hasUnsaved()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, []);

  function mayLeave() {
    return !hasUnsaved() || window.confirm(t === dict.es ? "Hay cambios sin guardar en esta foto. ¿Descartarlos?" : "This photo has changes that are not saved. Discard them?");
  }

  function close() {
    if (mayLeave()) onClose();
  }

  function go(delta: number) {
    const next = index + delta;
    if (next < 0 || next >= photos.length || !mayLeave()) return;
    setDetached(null);
    onIndexChange(next);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (document.querySelector("dialog.photo-exposure[open]")) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // a still with something to compare: «\» held shows it as it was, «y» draws the before and after line, 1–5 rate it
      if (!photo?.video_id && photo) {
        if (/^[1-5]$/.test(e.key) && !e.repeat) { void rate(Number(e.key)); return; }
        if (e.key === "\\" && recipeMark) { setOriginal(true); return; }
        if (e.key.toLowerCase() === "y" && recipeMark && !live.cropping) { setOriginal(false); setLive({ compare: !live.compare }); return; }
      }
      if (e.key === "Enter" && live.cropping && !(e.target instanceof HTMLButtonElement)) { document.querySelector<HTMLButtonElement>("[data-save-crop]")?.click(); return; }
      if (e.key === "Escape" && live.cropping) { setLive({ cropping: false }); tryOut({ crop: undefined }); }
      else if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "+" || e.key === "=") setZoom((z) => Math.min(MAX_ZOOM, z * 1.25));
      else if (e.key === "-") setZoom((z) => Math.max(1, z / 1.25));
      else if (e.key === "0") {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    }
    const up = (e: KeyboardEvent) => { if (e.key === "\\") setOriginal(false); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", up); };
  });
  async function rate(stars: number) {
    const id = photo.id;
    try {
      const now = (await api.getEdits(id)).rating ?? 0;
      await api.setEdits(id, { rating: now === stars ? 0 : stars });
      window.dispatchEvent(new Event("daguerre:edits"));
    } catch { /* the stars in the panel stay as they were */ }
  }

  // Wheel / trackpad-pinch zoom needs a non-passive listener to stop the page scrolling.
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    function onWheel(e: WheelEvent) {
      e.preventDefault();
      setZoom((z) => {
        const next = Math.min(MAX_ZOOM, Math.max(1, z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
        if (next === 1) setPan({ x: 0, y: 0 });
        return next;
      });
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // The shared assistant panel: which photo is open, a reload when it finishes a turn, and the album field as a form.
  useCopilotOpen(
    "photo",
    photo
      ? { id: photo.id, name: fileName(photo.path), video_id: photo.video_id, video_name: photo.video_name, timestamp: photo.timestamp }
      : null,
    photo?.id ?? "",
  );
  useCopilotRefresh(() => {
    const id = photo?.id;
    if (!id) return;
    api
      .getPhoto(id)
      .then((fresh) => {
        if (openId.current === id) setDetail(fresh);
      })
      .catch(() => {});
    api.listAlbums().then(setAlbums).catch(() => {});
  });
  const openId = useRef<string | undefined>(undefined);
  openId.current = photo?.id;
  useCopilotForm(() =>
    photo ? { kind: "photo-album-add", object_id: photo.id, dirty: albumName.trim() !== "", fields: albumName.trim() ? { album: albumName.trim() } : {} } : null,
  );

  const recipeMark = photo && look?.id === photo.id ? look.mark : "";
  const proposed = useProposedRecipe(photo && !photo.video_id ? familyAddress("photo", photo.id) : null, recipeMark);
  // what is being tried by hand comes before what is proposed
  const seeing = suggested && !!proposed && !live.cropping && !Object.keys(live.draft).length;

  if (!photo) return null;

  function onPointerDown(e: React.PointerEvent) {
    if (zoom <= 1) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!drag.current) return;
    setPan({ x: drag.current.panX + e.clientX - drag.current.x, y: drag.current.panY + e.clientY - drag.current.y });
  }
  function onPointerUp() {
    drag.current = null;
  }

  async function generateCaption() {
    const id = photo.id;
    setCaptioning(true);
    setCaptionError(null);
    try {
      const updated = await api.caption(id);
      if (openId.current !== id) return;
      setDetail(updated);
      if (updated.caption_error) setCaptionError(updated.caption_error);
    } catch (e) {
      if (openId.current === id) setCaptionError(errorText(e));
    } finally {
      setCaptioning(false);
    }
  }

  async function addToAlbum(e: React.FormEvent) {
    e.preventDefault();
    const name = albumName.trim();
    if (!name) return;
    try {
      const album = await api.albumAdd(name, [photo.id]);
      setAlbumMsg(t.added_to(album.name));
      setAlbumName("");
      api.listAlbums().then(setAlbums).catch(() => {});
    } catch (err) {
      setAlbumMsg(errorText(err));
    }
  }

  async function runCraft(operation: "photo" | "develop") {
    setCraftBusy(true);
    setCraftError(null);
    setCraftResult(null);
    try {
      const result = operation === "photo"
        ? await api.craftFromPhoto(photo.id)
        : await api.craftDevelop(photo.id, craftExposure);
      setCraftResult(result);
    } catch (err) {
      setCraftError(errorText(err));
    } finally {
      setCraftBusy(false);
    }
  }

  const d = detail?.id === photo.id ? detail : null;
  let version = 0;
  for (const c of recipeMark) version = (version * 31 + c.charCodeAt(0)) | 0;
  const shown = api.previewUrl(photo.id) + (recipeMark ? (original ? "&original=true" : `&v=${version >>> 0}`) : "");
  // Something is being tried or compared: the picture is developed here instead of asked of the server.
  const trying = !photo.video_id && (Object.keys(live.draft).length > 0 || live.cropping || live.compare || seeing);
  const tried: Record<string, unknown> = {};
  if (trying) for (const [key, value] of Object.entries(seeing ? proposed : { ...(recipeMark ? JSON.parse(recipeMark) : {}), ...live.draft })) if (value !== null) tried[key] = value;
  const covered = trying && liveReady;
  const photoUri = photo.video_id ? null : familyAddress("photo", photo.id);
  const exposure = [
    d?.f_number ? `f/${d.f_number}` : null,
    d?.exposure_time ?? null,
    d?.iso ? `ISO ${d.iso}` : null,
    d?.focal_length ? `${d.focal_length} mm` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const hasPrev = !detached && index > 0;
  const hasNext = !detached && index < photos.length - 1;

  return (
    <div className="lightbox-overlay" role="dialog" aria-modal="true">
      <div
        className={`lightbox-image-area${zoom > 1 ? " zoomed" : ""}`}
        ref={areaRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => {
          setZoom((z) => (z > 1 ? 1 : 2.5));
          setPan({ x: 0, y: 0 });
        }}
      >
        <button className="lightbox-close" onClick={close} aria-label={t.close}>
          <X size={18} />
        </button>
        {hasPrev && (
          <button className="lightbox-nav-btn left" onClick={() => go(-1)} aria-label="Previous">
            <ChevronLeft />
          </button>
        )}
        {hasNext && (
          <button className="lightbox-nav-btn right" onClick={() => go(1)} aria-label="Next">
            <ChevronRight />
          </button>
        )}
        <div
          className="lightbox-stage"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, visibility: covered ? "hidden" : "visible" }}
        >
          {!fullLoaded && <img src={photo.thumbnail_url} alt="" draggable={false} className="lightbox-img" />}
          {!fullFailed && (
            <img
              key={photo.id}
              src={shown}
              alt={fileName(photo.path)}
              draggable={false}
              className="lightbox-img"
              style={{ display: fullLoaded ? "block" : "none" }}
              onLoad={() => setFullLoaded(true)}
              onError={() => setFullFailed(true)}
            />
          )}
        </div>
        {trying && <LiveStage key={`live:${photo.id}`} id={photo.id} recipe={tried} live={live} original={original} onReady={setLiveReady} t={t} />}
        {(recipeMark || trying || proposed) && !live.cropping && (
          <div className="develop-view" role="group" aria-label={t === dict.es ? "Vista" : "View"} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            <button type="button" className="btn btn-sm" aria-pressed={!original && !seeing} onClick={() => { setOriginal(false); setSuggested(false); }}>{t === dict.es ? "Revelada" : "Developed"}</button>
            {proposed && <button type="button" className="btn btn-sm" aria-pressed={seeing && !original} onClick={() => { setOriginal(false); setSuggested(true); }}>{t === dict.es ? "Propuesta" : "Proposed"}</button>}
            <button type="button" className="btn btn-sm" aria-pressed={original} onClick={() => setOriginal(true)}>Original</button>
            <button type="button" className="btn btn-sm" aria-pressed={live.compare} onClick={() => { setOriginal(false); setLive({ compare: !live.compare }); }}>{t === dict.es ? "Antes y después" : "Before and after"}</button>
          </div>
        )}
        <div className="zoom-controls" style={covered ? { display: "none" } : undefined}>
          <button onClick={() => setZoom((z) => Math.max(1, z / 1.25))} aria-label="Zoom out">
            <Minus size={15} />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z * 1.25))} aria-label="Zoom in">
            <Plus size={15} />
          </button>
        </div>
      </div>
      <aside className="lightbox-side">
        <h3 data-hoard-thing={photoUri ? `hoard://daguerre/photo/${photo.id}` : undefined} data-hoard-type="image" data-hoard-title={fileName(photo.path)} className="lightbox-title" title={photo.path} ref={titleRef} tabIndex={arrived ? -1 : undefined}>
          {photo.video_id ? `${photo.video_name ?? fileName(photo.path)} · ${photo.timestamp}` : fileName(photo.path)}
        </h3>
        {photoUri && <div className="toolbar">
          <CopyFamilyAddress key={photoUri} uri={photoUri} t={t} />
          <button className="btn" type="button" onClick={() => {
            relatedRef.current?.focus({ preventScroll: true });
            relatedRef.current?.scrollIntoView({ block: "nearest" });
          }}>{t === dict.es ? "Relacionado" : "Related"}</button>
        </div>}
        {photoUri && <Proposals key={"proposals-" + photo.id} uri={photoUri} lang={t === dict.es ? "es" : "en"} onApplied={() => {
          window.dispatchEvent(new Event("daguerre:edits"));
          api.getPhoto(photo.id).then(fresh => { if (openId.current === fresh.id) setDetail(fresh); }).catch(() => {});
        }} />}
        {photoUri && <PhotoExposure key={"ev-" + photo.id} id={photo.id} t={t} />}
        {photoUri && <PhotoProductionUses key={"production-" + photo.id} id={photo.id} t={t} />}
        {photoUri && <PhotoPublication key={photo.id} id={photo.id} t={t} />}
        <section className="side-section">
          <div className="side-label">{t.caption}</div>
          {d?.caption ? (
            <p className="caption-text">{d.caption}</p>
          ) : (
            <>
              <button
                className="btn btn-block"
                onClick={generateCaption}
                disabled={captioning || !!noVision}
                title={noVision ?? undefined}
              >
                <Sparkles size={14} /> {captioning ? t.generating : t.generate_caption}
              </button>
              {noVision && <p className="muted small">{t.no_vision_model}</p>}
            </>
          )}
          {d && <CaptionEditor key={photo.id} id={photo.id} caption={d.caption ?? ""} t={t} onSaved={updated => {
            if (openId.current === updated.id) {
              setDetail(updated);
              setCaptionError(null);
            }
          }} />}
          {captionError && <p className="error-text small">{captionError}</p>}
        </section>
        {photoUri && <PhotoArchive key={photo.id} id={photo.id} t={t} />}
        <PhotoText key={photo.id} id={photo.id} t={t} />
        {fullFailed && <p className="error-text">{t.missing_file}</p>}
        {photo.video_id && (
          <section className="side-section">
            <div className="side-label">
              {photo.video_name} · {photo.timestamp}
            </div>
            {video && video.frames.length > 0 && (
              <>
                <div className="muted small">{t.video_key_frames}</div>
                <FrameStrip
                  frames={video.frames}
                  activeId={photo.id}
                  onPick={(f) => {
                    if (!mayLeave()) return;
                    const i = photos.findIndex((p) => p.id === f.id);
                    if (i >= 0) {
                      setDetached(null);
                      onIndexChange(i);
                    } else {
                      setDetached(frameAsPhoto(video, f));
                    }
                  }}
                />
              </>
            )}
            {playing ? (
              <>
                <video
                  ref={(el) => {
                    playerRef.current = el;
                    if (el && photo.frame_ts !== undefined && el.readyState === 0) {
                      const ts = photo.frame_ts;
                      el.addEventListener("loadedmetadata", () => (el.currentTime = ts), { once: true });
                    }
                  }}
                  className="video-player"
                  src={api.videoStreamUrl(photo.video_id)}
                  controls
                  preload="metadata"
                  onError={() => setPlayerFailed(true)}
                />
                {playerFailed && <p className="error-text small">{t.video_player_failed}</p>}
                <button className="btn btn-block" onClick={() => setPlaying(false)}>
                  {t.video_hide_player}
                </button>
              </>
            ) : (
              <button className="btn btn-block" onClick={() => setPlaying(true)}>
                {t.video_play_from(photo.timestamp ?? "00:00")}
              </button>
            )}
          </section>
        )}
        <div className="meta-row">
          <span className="k">{t.taken}</span>
          <span className="v">
            {photo.taken_at ? `${photo.taken_at.slice(0, 10)} · ${photo.taken_at.slice(11, 16)}` : "–"}
            {d?.date_source === "file_mtime" && <span className="muted small"> ({t.file_date})</span>}
          </span>
        </div>
        {photo.place && (
          <div className="meta-row">
            <span className="k">{t.filter_place}</span>
            <span className="v">{photo.place}</span>
          </div>
        )}
        {(d?.make || d?.model) && (
          <div className="meta-row">
            <span className="k">{t.camera}</span>
            <span className="v">{[d?.make, d?.model].filter(Boolean).join(" ")}</span>
          </div>
        )}
        {d?.lens && (
          <div className="meta-row">
            <span className="k">{t.lens}</span>
            <span className="v">{d.lens}</span>
          </div>
        )}
        {exposure && (
          <div className="meta-row">
            <span className="k">{t.exposure}</span>
            <span className="v">{exposure}</span>
          </div>
        )}
        <div className="meta-row">
          <span className="k">{t.path}</span>
          <span className="v path-value" title={photo.path}>
            {photo.path}
          </span>
        </div>
        <div className="meta-row">
          <span className="k">{photo.width && photo.height ? `${photo.width} × ${photo.height}` : ""}</span>
          <span className="v">{photo.video_id ? "" : formatBytes(photo.size)}</span>
        </div>

        {platformIsWindows && (
          <button className="btn btn-block" onClick={() => api.openInExplorer(photo.id).catch(() => {})}>
            <ExternalLink size={14} /> {t.open_in_explorer}
          </button>
        )}

        {!photo.video_id && <PhotoPalette key={`colours:${photo.id}`} id={photo.id} version={recipeMark} t={t} />}
        {!photo.video_id && <EditsPanel photoId={photo.id} t={t} onExposure={setCraftExposure} onRecipe={(mark) => setLook({ id: photo.id, mark })} />}
        {!photo.video_id && <ReferenceMatch photo={photo} photos={photos} t={t} />}

        <section className="side-section craft-actions">
          <div className="side-label">{t.craft_tools}</div>
          <button
            className="btn btn-block"
            onClick={() => runCraft("photo")}
            disabled={craftBusy || !craftStatus?.engines.layers?.available}
            title={!craftStatus?.engines.layers?.available ? t.craft_unavailable : undefined}
          >
            {craftBusy ? t.craft_working : t.craft_photo_editable}
          </button>
          <label className="craft-exposure">
            <span>{t.craft_exposure} · {craftExposure > 0 ? "+" : ""}{craftExposure.toFixed(1)} EV</span>
            <input type="range" min="-3" max="3" step="0.1" value={craftExposure} onChange={(e) => setCraftExposure(Number(e.target.value))} />
          </label>
          <button
            className="btn btn-block"
            onClick={() => runCraft("develop")}
            disabled={craftBusy || !craftStatus?.engines.develop?.available}
            title={!craftStatus?.engines.develop?.available ? t.craft_unavailable : undefined}
          >
            {craftBusy ? t.craft_working : t.craft_develop}
          </button>
          <p className="muted small">{t.craft_original_safe}</p>
          {craftError && <p className="error-text small">{t.craft_failed}: {craftError}</p>}
          {craftResult && (
            <div className="craft-result">
              <button className="btn btn-block" onClick={() => api.imageOpenEditor(craftResult.id, craftResult.engine).catch((err) => setCraftError(errorText(err)))}>{t.craft_open_editor}</button>
              {craftResult.output_url && <img className="craft-result-preview" src={craftResult.output_url} alt={t.craft_view_export} />}
              {craftResult.preview_url && <img className="craft-result-preview" src={craftResult.preview_url} alt={t.craft_view_export} />}
              {craftResult.native_format && <a className="link-btn" href={`/photos/api/craft/artifacts/${craftResult.id}${craftResult.native_format}`} download>{t.craft_open_project}</a>}
              {(craftResult.output_url || craftResult.preview_url) && <a className="link-btn" href={craftResult.output_url ?? craftResult.preview_url} target="_blank" rel="noreferrer">{t.craft_view_export}</a>}
            </div>
          )}
        </section>


        <section className="side-section">
          <div className="side-label">{t.add_to_album}</div>
          <form className="inline-form" onSubmit={addToAlbum}>
            <input
              className="input"
              list="daguerre-albums"
              placeholder={t.album_input_placeholder}
              value={albumName}
              onChange={(e) => setAlbumName(e.target.value)}
            />
            <datalist id="daguerre-albums">
              {albums.map((a) => (
                <option key={a.id} value={a.name} />
              ))}
            </datalist>
            <button className="btn" type="submit" disabled={!albumName.trim()} aria-label={t.add_to_album}>
              <FolderPlus size={14} />
            </button>
          </form>
          {albumMsg && (
            <p className="muted small">
              <Check size={12} /> {albumMsg}
            </p>
          )}
        </section>

        <SimilarPhotos key={photo.id} photo={photo} t={t} onOpen={(s) => {
          if (!mayLeave()) return;
          const i = photos.findIndex((p) => p.id === s.id);
          if (i >= 0) { setDetached(null); onIndexChange(i); }
          else setDetached(s);
        }} />
        {photoUri && <div ref={relatedRef} tabIndex={-1}>
          <FamilyRelated key={photoUri} uri={photoUri} title={d?.caption || fileName(photo.path)} t={t} />
        </div>}
      </aside>
    </div>
  );
}
