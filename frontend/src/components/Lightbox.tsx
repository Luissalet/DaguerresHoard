import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorText, fileName, formatBytes, type CraftArtifact, type CraftEngineStatus } from "../api";
import { missingReason, useBackend } from "../backendStatus";
import { useCopilotForm, useCopilotOpen, useCopilotRefresh } from "../copilot-hooks";
import DevelopPanel, { Decision, RATIOS, type Bins } from "../develop/DevelopPanel";
import PhotoStage, { FIT } from "../develop/PhotoStage";
import { useProposed, withProposed } from "../develop/proposals";
import { withCrop } from "../develop/recipe";
import { useDevelop } from "../develop/useDevelop";
import { familyActions, toast, useThing } from "../family";
import { dict, type Dict, type Lang } from "../i18n";
import Icon from "../icons";
import { frameAsPhoto, type Album, type Photo, type PhotoDetail, type VideoDetail } from "../types";
import CaptionEditor from "./CaptionEditor";
import CopyFamilyAddress from "./CopyFamilyAddress";
import EditsPanel from "./EditsPanel";
import { FAMILY, familyAddress, loadScript } from "./family-links";
import FamilyRelated from "./FamilyRelated";
import FrameStrip from "./FrameStrip";
import PhotoArchive from "./PhotoArchive";
import { dayName } from "./PhotoGrid";
import PhotoProductionUses from "./PhotoProductionUses";
import PhotoPublication from "./PhotoPublication";
import PhotoText from "./PhotoText";
import ReferenceMatch from "./ReferenceMatch";
import SimilarPhotos from "./SimilarPhotos";
import { useArrival } from "./use-arrival";

interface Props {
  arrived?: boolean;
  photos: Photo[];
  index: number;
  onClose: () => void;
  onIndexChange: (i: number) => void;
  t: Dict;
  platformIsWindows: boolean;
}

type Tab = "develop" | "details" | "related" | "do";
const AROUND = 14;
let lastTab: Tab = "develop"; // the next photo opens on the same side

/** The open photo: the picture fills the page, its settings and its data are at its side. */
export default function Lightbox({ photos, index, onClose, onIndexChange, t, platformIsWindows, arrived = false }: Props) {
  const es = t === dict.es, lang: Lang = es ? "es" : "en";
  // A photo opened from the "Similar" strip may not be in `photos`; show it
  // on its own until the user navigates with the arrows again.
  const [detached, setDetached] = useState<Photo | null>(null);
  const photo = detached ?? photos[index];
  const still = !!photo && !photo.video_id;
  const uri = still ? familyAddress("photo", photo.id) : null;
  const titleRef = useArrival(arrived);
  const [detail, setDetail] = useState<PhotoDetail | null>(null);
  const [tab, setTab] = useState<Tab>(lastTab);
  const [ficha, setFicha] = useState(false); // on a phone the side covers the picture, so it is opened
  const [view, setView] = useState(FIT);
  const [missing, setMissing] = useState(false);
  const [bins, setBins] = useState<Bins | null>(null);
  const [original, setOriginal] = useState(false);
  const [split, setSplit] = useState<number | null>(null);
  const [cropping, setCropping] = useState(false);
  const [ratioId, setRatioId] = useState("free");
  const [now, setNow] = useState(false); // while something is proposed: look at the photo as it is
  const [editsVersion, setEditsVersion] = useState(0);
  const openId = useRef<string | undefined>(undefined);
  openId.current = photo?.id;

  const reload = useCallback((id = openId.current) => {
    if (!id) return;
    api.getPhoto(id).then(fresh => { if (openId.current === id) setDetail(fresh); }).catch(() => {});
  }, []);
  const develop = useDevelop(still ? photo.id : null);
  const { reload: rereadRecipe } = develop;
  const applied = useCallback(() => { rereadRecipe(); reload(); setEditsVersion(n => n + 1); }, [rereadRecipe, reload]);
  const proposed = useProposed(uri, applied);
  const lookChanges = proposed.waiting.filter(change => change.path.startsWith("recipe/"));
  const otherChanges = proposed.waiting.filter(change => !change.path.startsWith("recipe/"));
  const recipe = useMemo(() => (lookChanges.length && !now && !cropping ? withProposed(develop.recipe, lookChanges) : develop.recipe),
    [develop.recipe, proposed.waiting, now, cropping]); // eslint-disable-line react-hooks/exhaustive-deps

  function choose(next: Tab) { setTab(next); lastTab = next; setCropping(false); }
  const shownTab: Tab = tab === "develop" && !still ? "details" : tab;
  useEffect(() => { if (proposed.waiting.length) choose(lookChanges.length ? "develop" : "details"); }, [proposed.waiting.length > 0, uri]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setView(FIT); setDetail(null); setMissing(false); setCropping(false); setNow(false); setBins(null);
    if (photo) reload(photo.id);
  }, [photo?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function go(delta: number) {
    const next = index + delta;
    if (next < 0 || next >= photos.length) return;
    setDetached(null);
    onIndexChange(next);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector("dialog[open], .h-menu, .h-vistazo, .h-paleta")) return;
      if ((e.target instanceof HTMLInputElement && e.target.type !== "range") || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      const command = e.ctrlKey || e.metaKey;
      if (command && e.key.toLowerCase() === "z" && still) { e.preventDefault(); if (e.shiftKey) develop.redo(); else develop.undo(); return; }
      if (command || e.altKey) return;
      if (e.key === "Escape") { if (cropping) setCropping(false); else if (ficha) setFicha(false); else onClose(); }
      else if (e.key === "Enter" && cropping) setCropping(false);
      else if (e.key === "ArrowLeft" && !(e.target instanceof HTMLInputElement)) go(-1);
      else if (e.key === "ArrowRight" && !(e.target instanceof HTMLInputElement)) go(1);
      else if (e.key === "+" || e.key === "=") setView(v => ({ ...v, zoom: Math.min(8, v.zoom * 1.25) }));
      else if (e.key === "-") setView(v => (v.zoom / 1.25 <= 1 ? FIT : { ...v, zoom: v.zoom / 1.25 }));
      else if (e.key === "0") setView(FIT);
      else if (e.key === "\\" && still) setOriginal(true);
      else if (e.key.toLowerCase() === "y" && still) setSplit(at => (at === null ? 0.5 : null));
      else if (/^[1-5]$/.test(e.key) && still) void rate(Number(e.key));
      else return;
      e.preventDefault();
    }
    const up = (e: KeyboardEvent) => { if (e.key === "\\") setOriginal(false); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", up); };
  });
  async function rate(stars: number) {
    try {
      await api.setEdits(photo.id, { rating: stars });
      setEditsVersion(n => n + 1);
      toast(es ? (stars === 1 ? "1 estrella" : `${stars} estrellas`) : stars === 1 ? "1 star" : `${stars} stars`);
    } catch (failure) { toast(errorText(failure)); }
  }

  // The shared assistant panel: which photo is open, a reload when it finishes a turn, and the album field as a form.
  useCopilotOpen(
    "photo",
    photo
      ? { id: photo.id, name: fileName(photo.path), video_id: photo.video_id, video_name: photo.video_name, timestamp: photo.timestamp }
      : null,
    photo?.id ?? "",
  );
  useCopilotRefresh(() => reload());
  useThing(uri ?? (photo?.video_id ? `hoard://daguerre/video/${photo.video_id}` : null));
  const doing = useRef({ develop, setCropping, setSplit, choose });
  doing.current = { develop, setCropping, setSplit, choose };
  useEffect(() => still ? familyActions("photo", () => [
    { id: "crop", title: { es: "Encuadrar la foto", en: "Crop the photo" }, when: () => true, run: () => { doing.current.choose("develop"); doing.current.setCropping(true); } },
    { id: "before", title: { es: "Antes y después", en: "Before and after" }, icon: "eye", keys: "Y", when: () => true, run: () => doing.current.setSplit(at => (at === null ? 0.5 : null)) },
    { id: "develop-undo", title: { es: "Deshacer el último ajuste", en: "Undo the last setting" }, keys: "Ctrl Z", when: () => doing.current.develop.canUndo, run: () => doing.current.develop.undo() },
  ]) : undefined, [still]);

  const film = useRef<HTMLDivElement>(null);
  useEffect(() => { film.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [photo?.id]);

  if (!photo) return null;
  const d = detail?.id === photo.id ? detail : null;
  const from = Math.max(0, index - AROUND), around = detached ? [] : photos.slice(from, index + AROUND + 1);
  const name = photo.video_id ? `${photo.video_name ?? fileName(photo.path)}, ${photo.timestamp}` : fileName(photo.path);
  const size: [number, number] = [photo.width || 3, photo.height || 2];
  const tabs: [Tab, string][] = [...(still ? [["develop", es ? "Revelado" : "Develop"] as [Tab, string]] : []), ["details", es ? "Ficha" : "Details"], ["related", es ? "Relacionado" : "Related"], ["do", es ? "Hacer" : "Do"]];
  const changeName = (path: string) => ({ caption: t.caption, rating: t.edits_rating, label: es ? "Etiqueta" : "Label", keywords: es ? "Palabras clave" : "Keywords" })[path.split("/")[0]] ?? path;
  const said = (value: unknown) => (Array.isArray(value) ? value.join(", ") : value === null || value === undefined || value === "" ? (es ? "nada" : "nothing") : String(value));

  return <div className="visor-foto" role="dialog" aria-modal="true" aria-label={name} data-ficha={ficha || undefined}>
    <div className="h-barra h-arriba">
      <button className="h-btn h-btn-0 h-btn-i" type="button" onClick={onClose} aria-label={t.close} title={es ? "Volver (Esc)" : "Back (Esc)"}><Icon name="back" /></button>
      <h2 ref={titleRef} tabIndex={arrived ? -1 : undefined} title={photo.path}>{name}</h2>
      {!detached && photos.length > 1 && <span className="nota">{index + 1} {es ? "de" : "of"} {photos.length}</span>}
      <span className="h-crece" />
      {develop.saving && <span className="nota" role="status">{es ? "Guardando" : "Saving"}</span>}
      {still && shownTab === "develop" && <span className="zoom">
        <button type="button" className="h-btn h-btn-0 h-btn-i" disabled={!develop.canUndo} aria-label={es ? "Deshacer" : "Undo"} title={es ? "Deshacer (Ctrl Z)" : "Undo (Ctrl Z)"} onClick={develop.undo}><Icon name="undo" /></button>
        <button type="button" className="h-btn h-btn-0 h-btn-i" disabled={!develop.canRedo} aria-label={es ? "Rehacer" : "Redo"} title={es ? "Rehacer (Ctrl Mayús Z)" : "Redo (Ctrl Shift Z)"} onClick={develop.redo}><Icon name="redo" /></button>
      </span>}
      <span className="zoom"><button className="h-btn h-btn-0 h-btn-i" type="button" disabled={view.zoom <= 1} onClick={() => setView(v => (v.zoom / 1.25 <= 1 ? FIT : { ...v, zoom: v.zoom / 1.25 }))} aria-label={es ? "Alejar" : "Zoom out"}><Icon name="minus" /></button>
        <button className="h-btn h-btn-0" type="button" onClick={() => setView(FIT)} title={es ? "Ajustar (0)" : "Fit (0)"}>{view.zoom === 1 ? (es ? "Ajustada" : "Fit") : `${Math.round(view.zoom * 100)} %`}</button>
        <button className="h-btn h-btn-0 h-btn-i" type="button" onClick={() => setView(v => ({ ...v, zoom: Math.min(8, v.zoom * 1.25) }))} aria-label={es ? "Acercar" : "Zoom in"}><Icon name="plus" /></button></span>
      <button className="h-btn abre-ficha" type="button" aria-expanded={ficha} onClick={() => setFicha(!ficha)}>{ficha ? (es ? "Foto" : "Photo") : (still ? (es ? "Revelar" : "Develop") : es ? "Ficha" : "Details")}</button>
    </div>
    <div className="centro-foto">
      <PhotoStage photo={photo} recipe={recipe} ready={!still || develop.ready} original={original} split={split} onSplit={setSplit} cropping={cropping} es={es}
        ratio={RATIOS.find(item => item.id === ratioId)!.of(...size)} onCrop={(crop, done) => { develop.change(withCrop(develop.recipe, crop), false); if (done) develop.settle(); }}
        view={view} onView={setView} onMissing={() => setMissing(true)} onPainted={engine => setBins(engine.histogram())} />
      {lookChanges.length > 0 && !cropping && <div className="h-seg cual" role="group" aria-label={es ? "Revelado que se ve" : "Settings shown"}>
        <button type="button" aria-pressed={now} onClick={() => setNow(true)}>{es ? "Ahora" : "Now"}</button><button type="button" aria-pressed={!now} onClick={() => setNow(false)}>{es ? "Propuesta" : "Proposed"}</button></div>}
      {original && <span className="h-suelto aviso-original">{es ? "Original" : "Original"}</span>}
      {!detached && index > 0 && <button className="h-btn h-btn-i paso izq" type="button" onClick={() => go(-1)} aria-label={es ? "Anterior" : "Previous"}><Icon name="left" /></button>}
      {!detached && index < photos.length - 1 && <button className="h-btn h-btn-i paso der" type="button" onClick={() => go(1)} aria-label={es ? "Siguiente" : "Next"}><Icon name="right" /></button>}
      {missing && <p className="h-suelto h-toast falta-archivo" role="alert">{t.missing_file}</p>}
    </div>
    {around.length > 1 && <div className="carrete" ref={film} data-look="content">{around.map((item, i) => <button key={item.id} type="button" aria-current={item.id === photo.id ? "true" : undefined} aria-label={fileName(item.path)}
      style={{ "--r": Math.min(2.2, Math.max(0.6, item.width && item.height ? item.width / item.height : 1.5)) } as React.CSSProperties} onClick={() => { setDetached(null); onIndexChange(from + i); }}><img src={item.thumbnail_url} alt="" loading="lazy" draggable={false} /></button>)}</div>}
    <aside className="h-panel lado-foto">
      <div className="h-tabs" role="tablist">{tabs.map(([id, text]) => <button key={id} type="button" role="tab" aria-selected={shownTab === id} onClick={() => choose(id)}>{text}</button>)}</div>
      <div className="h-rueda" role="tabpanel">
        {proposed.waiting.length > 0 && !cropping && <div className="pedido">
          <b>{proposed.request || (es ? "Cambios propuestos" : "Proposed changes")}</b>
          {(proposed.agent || proposed.summary) && <small>{[proposed.agent, proposed.summary].filter(Boolean).join(", ")}</small>}
          <div className="linea"><button type="button" className="h-btn h-btn-0 h-btn-s" onClick={() => proposed.discard("all")}>{es ? "Descartar todo" : "Discard all"}</button>
            <button type="button" className="h-btn h-btn-1 h-btn-s" onClick={() => proposed.keep("all")}>{es ? "Conservar todo" : "Keep all"}</button>
            {proposed.settled && <button type="button" className="h-btn h-btn-0 h-btn-s" onClick={proposed.undo}>{es ? "Deshacer" : "Undo"}</button>}</div>
        </div>}
        {shownTab === "develop" && still && <DevelopPanel key={photo.id} photoId={photo.id} stored={d?.orientation ?? 1} size={size} develop={develop} proposed={proposed} bins={bins} t={t} lang={lang} comparing={split !== null}
          onCompare={on => setSplit(on ? 0.5 : null)} onOriginal={setOriginal} cropping={cropping} onCropping={on => { setView(FIT); setCropping(on); }} ratioId={ratioId} onRatio={setRatioId} />}
        {shownTab === "details" && <>
          {otherChanges.map(change => <Decision key={change.id} change={change} proposed={proposed} lang={lang}><b>{changeName(change.path)}</b>: {said(change.after)}</Decision>)}
          <Details key={photo.id} photo={photo} d={d} t={t} es={es} lang={lang} platformIsWindows={platformIsWindows} onDetail={updated => { if (openId.current === updated.id) setDetail(updated); }} editsVersion={editsVersion} onPickFrame={(video, frame) => {
            const i = photos.findIndex(p => p.id === frame.id);
            if (i >= 0) { setDetached(null); onIndexChange(i); } else setDetached(frameAsPhoto(video, frame));
          }} />
        </>}
        {shownTab === "related" && <>
          <SimilarPhotos key={photo.id} photo={photo} t={t} onOpen={(s) => {
            const i = photos.findIndex((p) => p.id === s.id);
            if (i >= 0) { setDetached(null); onIndexChange(i); }
            else setDetached(s);
          }} />
          {uri && <PhotoProductionUses key={"production-" + photo.id} id={photo.id} t={t} />}
          {uri && <FamilyRelated key={uri} uri={uri} title={d?.caption || fileName(photo.path)} t={t} />}
        </>}
        {shownTab === "do" && <Doing key={photo.id} photo={photo} photos={photos} uri={uri} exposure={develop.recipe.exposure ?? 0} t={t} es={es} />}
      </div>
    </aside>
  </div>;
}

function Details({ photo, d, t, es, lang, platformIsWindows, onDetail, editsVersion, onPickFrame }: {
  photo: Photo; d: PhotoDetail | null; t: Dict; es: boolean; lang: Lang; platformIsWindows: boolean; editsVersion: number;
  onDetail: (detail: PhotoDetail) => void; onPickFrame: (video: VideoDetail, frame: VideoDetail["frames"][number]) => void;
}) {
  const backend = useBackend(), noVision = missingReason(backend?.vision, t.no_vision_model);
  const [captioning, setCaptioning] = useState(false);
  const [captionError, setCaptionError] = useState<string | null>(null);
  const [video, setVideo] = useState<VideoDetail | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playerFailed, setPlayerFailed] = useState(false);
  const playerRef = useRef<HTMLVideoElement | null>(null);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [albumName, setAlbumName] = useState("");
  const [albumMsg, setAlbumMsg] = useState<string | null>(null);
  const [colours, setColours] = useState<{ value: string; share: number; name: { es: string; en: string } }[]>([]);

  useEffect(() => { api.listAlbums().then(setAlbums).catch(() => {}); if (d?.origin) loadScript("uri-links"); }, [d?.origin?.uri]);
  useEffect(() => { if (!photo.video_id) api.photoPalette(photo.id).then(found => setColours(found.colors)).catch(() => {}); }, [photo.id, photo.thumbnail_url, photo.video_id]);
  // A key frame of a video: load the video's other frames, and keep an open player on this frame's time.
  useEffect(() => {
    if (!photo.video_id) return;
    let alive = true;
    api.getVideo(photo.video_id).then(v => alive && setVideo(v)).catch(() => {});
    return () => { alive = false; };
  }, [photo.video_id]);
  useEffect(() => {
    if (playing && playerRef.current && photo.frame_ts !== undefined) playerRef.current.currentTime = photo.frame_ts;
  }, [photo.id, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  useCopilotRefresh(() => { api.listAlbums().then(setAlbums).catch(() => {}); });
  useCopilotForm(() => ({ kind: "photo-album-add", object_id: photo.id, dirty: albumName.trim() !== "", fields: albumName.trim() ? { album: albumName.trim() } : {} }));

  async function generateCaption() {
    setCaptioning(true);
    setCaptionError(null);
    try {
      const updated = await api.caption(photo.id);
      onDetail(updated);
      if (updated.caption_error) setCaptionError(updated.caption_error);
    } catch (e) {
      setCaptionError(errorText(e));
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

  const camera = [d?.make && !d.model?.includes(d.make) ? d.make : null, d?.model].filter(Boolean).join(" ");
  const exposure = [d?.focal_length ? `${d.focal_length} mm` : null, d?.f_number ? `f/${d.f_number}` : null, d?.exposure_time ? `${d.exposure_time} s` : null, d?.iso ? `ISO ${d.iso}` : null].filter(Boolean).join(", ");
  const facts: [string, React.ReactNode][] = [
    [t.taken, photo.taken_at ? <>{dayName(photo.taken_at.slice(0, 10), lang)}, {photo.taken_at.slice(11, 16)}{d?.date_source === "file_mtime" && <small> {t.file_date}</small>}</> : null],
    [t.filter_place, photo.place], [t.camera, camera], [t.lens, d?.lens], [es ? "Toma" : "Exposure", exposure],
    [es ? "Tamaño" : "Size", [photo.width && photo.height ? `${photo.width} × ${photo.height}` : "", photo.video_id || !photo.size ? "" : formatBytes(photo.size)].filter(Boolean).join(", ")],
    [es ? "Viene de" : "Comes from", d?.origin && createElement("hoard-links", { endpoint: `${FAMILY}/open`, lang }, <a href={d.origin.uri}>{d.origin.app.charAt(0).toUpperCase() + d.origin.app.slice(1)}</a>)],
    [t.path, <span className="path" title={photo.path}>{photo.path}</span>],
  ];
  return <div className="ficha">
    <section>
      {d?.caption ? <p className="pie-foto" data-look="content">{d.caption}</p> : null}
      <div className="linea">
        {d && !d.caption && <button className="h-btn h-btn-s" type="button" onClick={generateCaption} disabled={captioning || !!noVision} title={noVision ?? undefined}>{captioning ? t.generating : t.generate_caption}</button>}
        {d && <CaptionEditor key={photo.id} id={photo.id} caption={d.caption ?? ""} t={t} onSaved={updated => { onDetail(updated); setCaptionError(null); }} />}
      </div>
      {captionError && <p className="error-text">{captionError}</p>}
    </section>
    {!photo.video_id && <EditsPanel key={`${photo.id}-${editsVersion}`} photoId={photo.id} t={t} />}
    {photo.video_id && <section>
      {playing ? <>
        <video ref={(el) => {
          playerRef.current = el;
          if (el && photo.frame_ts !== undefined && el.readyState === 0) {
            const ts = photo.frame_ts;
            el.addEventListener("loadedmetadata", () => (el.currentTime = ts), { once: true });
          }
        }} className="video-player" src={api.videoStreamUrl(photo.video_id)} controls preload="metadata" onError={() => setPlayerFailed(true)} />
        {playerFailed && <p className="error-text">{t.video_player_failed}</p>}
        <button className="h-btn" type="button" onClick={() => setPlaying(false)}>{t.video_hide_player}</button>
      </> : <button className="h-btn" type="button" onClick={() => setPlaying(true)}>{t.video_play_from(photo.timestamp ?? "00:00")}</button>}
      {video && video.frames.length > 0 && <FrameStrip frames={video.frames} activeId={photo.id} onPick={frame => onPickFrame(video, frame)} />}
    </section>}
    <dl>{facts.filter(([, value]) => value).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    {colours.length > 0 && <div className="colores" data-look="data">{colours.map(colour => <button key={colour.value} type="button" style={{ background: colour.value, flexGrow: Math.max(0.06, colour.share) }} title={`${colour.name[lang]}, ${colour.value}`}
      aria-label={`${colour.name[lang]} ${colour.value}`} onClick={() => { void navigator.clipboard?.writeText(colour.value).then(() => toast(es ? `${colour.value} copiado` : `${colour.value} copied`)); }} />)}</div>}
    <form className="linea" onSubmit={addToAlbum}>
      <input className="h-campo" list="daguerre-albums" aria-label={t.add_to_album} placeholder={t.album_input_placeholder} value={albumName} onChange={(e) => setAlbumName(e.target.value)} />
      <datalist id="daguerre-albums">{albums.map((a) => <option key={a.id} value={a.name} />)}</datalist>
      <button className="h-btn" type="submit" disabled={!albumName.trim()}>{t.add}</button>
    </form>
    {albumMsg && <p className="nota" role="status">{albumMsg}</p>}
    {platformIsWindows && <button className="h-btn h-btn-0" type="button" onClick={() => api.openInExplorer(photo.id).catch(() => {})}>{t.open_in_explorer}</button>}
  </div>;
}

function Doing({ photo, photos, uri, exposure, t, es }: { photo: Photo; photos: Photo[]; uri: string | null; exposure: number; t: Dict; es: boolean }) {
  const [craftStatus, setCraftStatus] = useState<CraftEngineStatus | null>(null);
  const [craftBusy, setCraftBusy] = useState(false);
  const [craftExposure, setCraftExposure] = useState(Math.max(-3, Math.min(3, exposure)));
  const [craftResult, setCraftResult] = useState<CraftArtifact | null>(null);
  const [craftError, setCraftError] = useState<string | null>(null);
  useEffect(() => { api.craftStatus().then(setCraftStatus).catch(() => {}); }, []);

  async function runCraft(operation: "photo" | "develop") {
    setCraftBusy(true);
    setCraftError(null);
    setCraftResult(null);
    try {
      setCraftResult(operation === "photo" ? await api.craftFromPhoto(photo.id) : await api.craftDevelop(photo.id, craftExposure));
    } catch (err) {
      setCraftError(errorText(err));
    } finally {
      setCraftBusy(false);
    }
  }
  const layers = craftStatus?.engines.layers?.available, raw = craftStatus?.engines.develop?.available;
  return <div className="hacer">
    {uri && <CopyFamilyAddress key={uri} uri={uri} t={t} />}
    <PhotoText key={photo.id} id={photo.id} t={t} />
    {uri && <PhotoArchive id={photo.id} t={t} />}
    {uri && <PhotoPublication id={photo.id} t={t} />}
    {!photo.video_id && <ReferenceMatch photo={photo} photos={photos} t={t} />}
    <section aria-label={t.craft_tools}>
      <h4>{es ? "Copia para editar aparte" : "A copy to edit apart"}</h4>
      <div className="linea"><button className="h-btn" type="button" onClick={() => runCraft("photo")} disabled={craftBusy || !layers} title={!layers ? t.craft_unavailable : undefined}>{craftBusy ? t.craft_working : t.craft_photo_editable}</button></div>
      <label className="ajuste"><span className="nombre">{t.craft_exposure}</span><span className="pista"><input type="range" className="h-des" min="-3" max="3" step="0.1" value={craftExposure} onChange={(e) => setCraftExposure(Number(e.target.value))} /></span>
        <span className="h-num">{craftExposure > 0 ? "+" : ""}{craftExposure.toFixed(1)} EV</span></label>
      <div className="linea"><button className="h-btn" type="button" onClick={() => runCraft("develop")} disabled={craftBusy || !raw} title={!raw ? t.craft_unavailable : undefined}>{craftBusy ? t.craft_working : t.craft_develop}</button></div>
      {craftError && <p className="error-text">{t.craft_failed}: {craftError}</p>}
      {craftResult && <div className="craft-result">
        <button className="h-btn" type="button" onClick={() => api.imageOpenEditor(craftResult.id, craftResult.engine).catch((err) => setCraftError(errorText(err)))}>{t.craft_open_editor}</button>
        {(craftResult.output_url || craftResult.preview_url) && <img className="craft-result-preview" src={craftResult.output_url ?? craftResult.preview_url} alt={t.craft_view_export} />}
        {craftResult.native_format && <a href={`/photos/api/craft/artifacts/${craftResult.id}${craftResult.native_format}`} download>{t.craft_open_project}</a>}
        {(craftResult.output_url || craftResult.preview_url) && <a href={craftResult.output_url ?? craftResult.preview_url} target="_blank" rel="noreferrer">{t.craft_view_export}</a>}
      </div>}
    </section>
  </div>;
}
