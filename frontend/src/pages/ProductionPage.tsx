import { createElement, useCallback, useEffect, useState } from "react";
import { api, errorText, fileName } from "../api";
import CopyFamilyAddress from "../components/CopyFamilyAddress";
import Menu from "../components/Menu";
import { Decision } from "../develop/DevelopPanel";
import { useProposed, type Change } from "../develop/proposals";
import { importFiles, toast, useThing } from "../family";
import Icon from "../icons";
import FamilyRelated from "../components/FamilyRelated";
import { MemoryPublication } from "../components/PhotoPublication";
import OrderList from "../components/OrderList";
import ProductionPreview from "../components/ProductionPreview";
import ProductionFraming from "../components/ProductionFraming";
import ProductionBoardSelection from "../components/ProductionBoardSelection";
import ProductionBoardAppend from "../components/ProductionBoardAppend";
import { formatProductionTime } from "../components/production-time";
import ProductionRevisionComparison from "../components/ProductionRevisionComparison";
import ProductionHandoffs from "../components/ProductionHandoffs";
import ProductionShotDeliveries from "../components/ProductionShotDeliveries";
import ProductionShotDurations from "../components/ProductionShotDurations";
import ProductionShotCaptions from "../components/ProductionShotCaptions";
import ProductionShotNavigation from "../components/ProductionShotNavigation";
import { FAMILY, PRODUCTION_APP_NAMES, familyReferenceAddress, productionBoardPath, productionListPath,
  productionShotAddress } from "../components/family-links";
import { useArrival } from "../components/use-arrival";
import { useCopilotRefresh } from "../copilot-hooks";
import { dict, type Dict } from "../i18n";
import type { Photo, ProductionBoard, ProductionBoardSummary, ProductionRevision, ProductionShot } from "../types";

function ShotEditor({ boardId, shot, index, t, onSaved, archived, arrived, arrivalAttempt, deliveryChanges }: {
  boardId: string;
  shot: ProductionShot;
  index: number;
  t: Dict;
  archived: boolean;
  arrived: boolean;
  arrivalAttempt: number;
  deliveryChanges?: number;
  onSaved: (board: ProductionBoard, selectedKey?: string) => void;
}) {
  const es = t === dict.es;
  const heading = useArrival(arrived, arrivalAttempt);
  const [caption, setCaption] = useState(shot.caption);
  const [seconds, setSeconds] = useState(String(shot.duration_ms / 1000));
  const [replacing, setReplacing] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Photo[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!replacing) return;
    let active = true;
    setMatches(null);
    const timer = window.setTimeout(() => {
      api.listPhotos({ limit: 18, text: query.trim() }).then(result => {
        if (active) setMatches(result.results);
      }).catch(failure => { if (active) setError(errorText(failure)); });
    }, query ? 120 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, replacing]);

  async function update(photoId?: string) {
    setPending(true);
    setError("");
    try {
      const updated = await api.updateShot(boardId, shot.key, photoId
        ? { photo_id: photoId }
        : { caption, duration_ms: Math.round(Number(seconds) * 1000) });
      onSaved(updated);
      setReplacing(false);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  async function duplicate() {
    setPending(true);
    setError("");
    try {
      const updated = await api.duplicateProductionShot(boardId, shot.key);
      onSaved(updated, updated.copied_shot_key);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  return <section className="toma-ficha">
    <h3 ref={heading} tabIndex={arrived ? -1 : undefined}>{index + 1}. {shot.name}</h3>
      <p className="nota">{formatProductionTime(shot.start_ms, t)} {es ? "a" : "to"} {formatProductionTime(shot.end_ms, t)}</p>
      {shot.frame_origin && createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
        <a href={familyReferenceAddress(shot.frame_origin.source)}>
          {es ? "Abrir origen de la toma" : "Open shot source"}, {new Intl.NumberFormat(es ? "es" : "en").format(shot.frame_origin.at_ms / 1000)} s
        </a>)}
      {archived ? <>
        {shot.caption && <p>{shot.caption}</p>}
        <p className="muted">{formatProductionTime(shot.duration_ms, t)}</p>
      </> : <>
        <form className="formulario" onSubmit={event => { event.preventDefault(); void update(); }}>
          <label><span>{es ? "Pie de foto" : "Caption"}</span>
            <input className="h-campo" value={caption} onChange={event => setCaption(event.target.value)} />
          </label>
          <label><span>{es ? "Duración (s)" : "Duration (s)"}</span>
            <input className="h-campo" type="number" min="0" step="0.001" required value={seconds}
              onChange={event => setSeconds(event.target.value)} />
          </label>
          <button className="h-btn" type="submit" disabled={pending || (caption === shot.caption && Number(seconds) * 1000 === shot.duration_ms)}>
            {t.save}
          </button>
        </form>
        <button className="h-btn" type="button" onClick={() => { setReplacing(!replacing); setError(""); }}
          aria-expanded={replacing} disabled={pending}>
          {es ? "Sustituir foto" : "Replace photo"}
        </button>
        {replacing && <div className="production-replace">
          <input className="h-campo" type="search" aria-label={es ? "Buscar foto para sustituir" : "Find a replacement photo"}
            placeholder={es ? "Nombre o descripción" : "Name or caption"} value={query} onChange={event => setQuery(event.target.value)} autoFocus />
          <div className="production-replace__list">
            {matches?.map(photo => <button key={photo.id} className="h-btn" type="button" disabled={pending}
              onClick={() => void update(photo.id)}>
              <img src={photo.thumbnail_url} alt="" loading="lazy" />{fileName(photo.path)}
            </button>)}
          </div>
          {!matches && !error && <p className="muted" role="status">{t.loading}</p>}
          {matches?.length === 0 && <p className="muted">{t.no_results}</p>}
        </div>}
        {error && <p className="error-text" role="alert">{error}</p>}
      </>}
      <div className="linea">
        {!archived && <button className="h-btn h-btn-0 h-btn-s production-shot__duplicate" type="button" disabled={pending} onClick={() => void duplicate()}>
          {es ? "Duplicar toma" : "Duplicate shot"}
        </button>}
        <a className="h-btn h-btn-0 h-btn-s production-shot__download" href={shot.original_url} download>
          {es ? "Descargar original" : "Download original"}
        </a>
        {shot.frame_url && <a className="h-btn h-btn-0 h-btn-s production-shot__download" href={shot.frame_url} download>
          {es ? "Descargar recorte" : "Download crop"}, {shot.framing?.format}
        </a>}
        <CopyFamilyAddress uri={familyReferenceAddress(shot.ref)} t={t}
          label={es ? "Copiar enlace de la toma" : "Copy shot link"} />
      </div>
      {deliveryChanges !== undefined && <ProductionShotDeliveries boardId={boardId} shotKey={shot.key}
        savedRevision={archived ? shot.ref.revision : undefined} change={deliveryChanges} t={t} />}
    {!archived && <ProductionFraming key={shot.ref.revision} boardId={boardId} shot={shot} es={es}
      onSaved={onSaved} />}
  </section>;
}

export default function ProductionPage({ t, initialId, initialRevision, initialShot }: {
  t: Dict;
  initialId: string | null;
  initialRevision: string | null;
  initialShot: string | null;
}) {
  const es = t === dict.es;
  const [board, setBoard] = useState<ProductionBoard | null>(null);
  const [boards, setBoards] = useState<ProductionBoardSummary[] | null>(null);
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("q") ?? "");
  const [listError, setListError] = useState("");
  const [listAttempt, setListAttempt] = useState(0);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [restoringRevision, setRestoringRevision] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmedOnly, setConfirmedOnly] = useState(false);
  const [relatedOpen, setRelatedOpen] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [selectedShot, setSelectedShot] = useState(initialShot);
  const [arrivalAttempt, setArrivalAttempt] = useState(0);
  const [history, setHistory] = useState<ProductionRevision[] | null>(null);
  const visibleHistory = confirmedOnly ? history?.filter(item => item.deliveries.some(delivery => delivery.result)) : history;
  const [historyError, setHistoryError] = useState("");
  const [deliveryChanges, setDeliveryChanges] = useState(0);
  const [hasShotLinks, setHasShotLinks] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [filming, setFilming] = useState(false);
  const [film, setFilm] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const refreshHistory = useCallback((hasDestinations: boolean) => {
    setHasShotLinks(hasDestinations);
    setDeliveryChanges(changes => changes + 1);
  }, []);
  const deliveryLabels = es
    ? { done: "Enviada", pending: "Pendiente", failed: "Fallida", missing: "Sin estado" }
    : { done: "Sent", pending: "Pending", failed: "Failed", missing: "Status unavailable" };
  const arrivedShot = board?.shots.some(shot => shot.key === selectedShot);
  const titleRef = useArrival(Boolean(initialId && board && !arrivedShot));
  const boardId = board?.id;
  const revision = board?.revision;
  const confirmedDeliveries = history?.find(item => item.ref.revision === revision)?.deliveries.flatMap(
    ({ target, result }) => result ? [{ target, result }] : [],
  ) ?? [];

  useEffect(() => {
    let active = true;
    const failure = (reason: unknown) => { if (active) setError(errorText(reason)); };
    if (initialId) {
      api.getProduction(initialId, initialRevision ?? undefined)
        .then(result => { if (active) setBoard(result); }).catch(failure);
    }
    return () => { active = false; };
  }, [initialId, initialRevision]);

  useEffect(() => {
    if (initialId) return;
    let active = true;
    setBoards(null);
    setListError("");
    const timer = window.setTimeout(() => {
      api.listProduction(query.trim()).then(items => { if (active) setBoards(items); })
        .catch(failure => { if (active) setListError(errorText(failure)); });
    }, query ? 120 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [initialId, query, listAttempt]);

  useEffect(() => {
    if (!boardId || (!historyOpen && !relatedOpen)) return;
    let active = true;
    setHistoryError("");
    api.listProductionRevisions(boardId).then(items => { if (active) setHistory(items); })
      .catch(failure => { if (active) setHistoryError(errorText(failure)); });
    return () => { active = false; };
  }, [boardId, revision, historyOpen, relatedOpen, deliveryChanges]);

  useThing(board ? board.ref.uri : null);
  const reread = useCallback(() => { if (boardId && !initialRevision) api.getProduction(boardId).then(setBoard).catch(() => {}); }, [boardId, initialRevision]);
  const proposed = useProposed(board && !initialRevision ? `hoard://daguerre/board/${board.id}` : null, reread);
  useCopilotRefresh(reread);

  async function rename(event: React.FormEvent) {
    event.preventDefault();
    const title = renaming?.trim();
    if (!board || !title) return;
    try { await api.renameProduction(board.id, title); setRenaming(null); reread(); } catch (failure) { toast(errorText(failure)); }
  }

  async function makeFilm(format: string) {
    if (!board) return;
    setFilming(true);
    setFilm("");
    try {
      const made = await api.productionVideo(board.id, { revision: initialRevision ?? undefined, captions: true, format });
      setFilm(made.video_url.startsWith("/photos/") ? made.video_url : "/photos" + made.video_url);
    } catch (failure) { toast(errorText(failure)); } finally { setFilming(false); }
  }

  async function moveBefore(key: string, target: string) {
    if (!board || key === target) return;
    const keys = board.shots.map(shot => shot.key).filter(item => item !== key);
    const from = board.shots.findIndex(shot => shot.key === key), to = board.shots.findIndex(shot => shot.key === target);
    keys.splice(keys.indexOf(target) + (from < to ? 1 : 0), 0, key);
    try { setBoard(await api.reorderProduction(board.id, keys, [])); } catch (failure) { toast(errorText(failure)); }
  }

  function changeQuery(value: string) {
    setQuery(value);
    window.history.replaceState(window.history.state, "", productionListPath(value));
  }

  function arriveAtShot(key: string | null) {
    setSelectedShot(key);
    setArrivalAttempt(attempt => attempt + 1);
    window.history.replaceState(window.history.state, "", productionShotAddress(window.location.href, key));
  }

  async function downloadBoard(source: ProductionBoard) {
    setExporting(true);
    setExportError("");
    try {
      const receipt = await api.exportProduction(source.id, source.revision);
      window.location.assign(receipt.archive_url);
    } catch (failure) {
      setExportError(errorText(failure));
    } finally {
      setExporting(false);
    }
  }

  async function restoreRevision(source: ProductionBoard) {
    setRestoringRevision(true);
    setRestoreError("");
    try {
      await api.restoreProductionRevision(source.id, source.revision);
      window.location.assign(productionBoardPath(source.id, undefined, undefined, query));
    } catch (failure) {
      setRestoreError(errorText(failure));
      setRestoringRevision(false);
    }
  }

  async function copyBoard(source: ProductionBoard, shotKeys?: string[], title?: string) {
    setCopying(true);
    setCopyError("");
    try {
      const copy = await api.copyProduction(source.id, {
        revision: source.revision, title: title?.trim() || source.title + (es ? " (copia)" : " (copy)"),
        shot_keys: shotKeys,
      });
      window.location.assign(productionBoardPath(copy.id, undefined, undefined, query));
    } catch (failure) {
      setCopying(false);
      setCopyError(errorText(failure));
    }
  }

  if (error) return <div className="h-vacio">
    <b role="alert">{error}</b>
    {initialId && initialRevision && <a className="h-btn" href={productionBoardPath(initialId, undefined, undefined, query)}>{es ? "Ver tablero actual" : "View current board"}</a>}
    <a className="h-btn" href={productionListPath(query)}>{t.nav_production}</a>
  </div>;

  if (board) {
    const chosen = board.shots.find(shot => shot.key === selectedShot) ?? board.shots[0];
    const total = Math.max(1, board.total_duration_ms);
    const changesOf = (key: string) => proposed.waiting.filter(change => change.path.startsWith(`shots/${key}`));
    const elsewhere = proposed.waiting.filter(change => !board.shots.some(shot => change.path.startsWith(`shots/${shot.key}`)));
    const nameOf = (key: unknown) => { const at = board.shots.findIndex(shot => shot.key === key); return at < 0 ? (es ? "la toma nueva" : "the new shot") : `${es ? "la toma" : "shot"} ${at + 1}`; };
    const said = (change: Change) => {
      const what = change.path.split("/")[2];
      if (change.path === "title") return <>{es ? "Llamarlo " : "Call it "}<b>{String(change.after)}</b></>;
      if (change.op === "delete") return es ? "Quitarla" : "Take it out";
      const photo = change.op === "insert" ? (change.after as { photo?: string }).photo : what === "photo" ? change.after as string : null;
      const picture = photo && <img src={`/photos/api/photos/${photo}/thumbnail`} alt="" />;
      if (change.op === "insert") return <>{picture} {es ? "Toma nueva" : "New shot"}{(change.after as { caption?: string })?.caption && <>: <b>{(change.after as { caption: string }).caption}</b></>}</>;
      if (what === "caption") return <>{es ? "Pie: " : "Caption: "}<b>{String(change.after || (es ? "sin pie" : "none"))}</b></>;
      if (what === "duration_ms") return <>{es ? "Dura " : "Lasts "}<b>{formatProductionTime(Number(change.after), t)}</b></>;
      if (what === "photo") return <>{picture} {es ? "Otra foto" : "Another photo"}</>;
      if (what === "framing") return es ? "Otro encuadre" : "Another crop";
      return change.after ? <>{es ? "Detrás de " : "After "}{nameOf(change.after)}</> : es ? "Al principio" : "To the start";
    };
    return <section className="tablero">
      <div className="cabeza">
        <a className="h-btn h-btn-0 h-btn-i" href={productionListPath(query)} aria-label={t.nav_production} title={t.nav_production}><Icon name="back" /></a>
        {renaming === null ? <h2 ref={titleRef} tabIndex={-1}>{board.title}</h2> : <form className="linea" onSubmit={rename}>
          <input className="h-campo corto" autoFocus aria-label={es ? "Título del tablero" : "Board title"} value={renaming} onChange={event => setRenaming(event.target.value)} />
          <button className="h-btn h-btn-1" type="submit" disabled={!renaming.trim() || renaming.trim() === board.title}>{t.save}</button>
          <button className="h-btn h-btn-0" type="button" onClick={() => setRenaming(null)}>{t.cancel}</button></form>}
        <span className="nota">{board.shots.length} {es ? (board.shots.length === 1 ? "toma" : "tomas") : (board.shots.length === 1 ? "shot" : "shots")}, {formatProductionTime(board.total_duration_ms, t)}</span>
        <span className="h-crece" />
        {!ordering && <>
          {board.shots.length > 0 && <button className="h-btn" type="button" aria-expanded={previewing} onClick={() => setPreviewing(open => !open)}><Icon name="play" />{es ? "Reproducir" : "Play"}</button>}
          {board.shots.length > 0 && <Menu label={es ? "Sacar" : "Take out"} className="h-btn" items={[
            { text: es ? "Vídeo 16:9" : "Video 16:9", disabled: filming, run: () => void makeFilm("16:9") },
            { text: es ? "Vídeo vertical 9:16" : "Vertical video 9:16", disabled: filming, run: () => void makeFilm("9:16") },
            { text: "PDF", run: () => window.location.assign(`/api/family/material?uri=${encodeURIComponent(`hoard://daguerre/board/${board.id}`)}&type=document/pdf&raw=1`) },
            { text: es ? "Paquete con los originales" : "Package with the originals", disabled: exporting, run: () => void downloadBoard(board) },
          ]}>{filming ? (es ? "Montando…" : "Rendering…") : exporting ? t.loading : (es ? "Exportar" : "Export")}</Menu>}
          <Menu label={es ? "Más" : "More"} items={[
            ...(!initialRevision ? [{ text: es ? "Cambiar el título" : "Change the title", run: () => setRenaming(board.title) },
              { text: es ? "Ordenar o quitar tomas" : "Order or remove shots", disabled: !board.shots.length, run: () => { setPreviewing(false); setOrdering(true); } }] : []),
            { text: initialRevision ? (es ? "Duplicar revisión" : "Duplicate revision") : (es ? "Duplicar tablero" : "Duplicate board"), disabled: copying, run: () => void copyBoard(board) },
          ]} />
        </>}
      </div>
      {initialRevision && <div className="h-aviso">
        <span className="h-crece">{es ? "Revisión guardada" : "Saved revision"}</span>
        <a className="h-btn h-btn-0 h-btn-s" href={productionBoardPath(board.id, undefined, undefined, query)}>{es ? "Ver tablero actual" : "View current board"}</a>
        <button className="h-btn h-btn-s" type="button" disabled={restoringRevision} onClick={() => void restoreRevision(board)}>{restoringRevision ? t.loading : (es ? "Recuperar como tablero actual" : "Restore as current board")}</button>
      </div>}
      {[restoreError, exportError, copyError].filter(Boolean).map(text => <p key={text} className="error-text aparte" role="alert">{text}</p>)}
      {selectedShot && !arrivedShot && <p className="nota aparte" role="status">{es ? "Esta revisión no contiene la toma enlazada." : "This revision does not contain the linked shot."}</p>}
      {film && <div className="aparte pelicula"><video className="video-player" src={film} controls autoPlay muted /><div className="linea"><a className="h-btn" href={film} download><Icon name="down" />{es ? "Descargar vídeo" : "Download video"}</a>
        <button className="h-btn h-btn-0" type="button" onClick={() => setFilm("")}>{t.close}</button></div></div>}
      {previewing && <ProductionPreview key={board.revision} shots={board.shots} t={t} archived={!!initialRevision}
        onJump={key => {
          setPreviewing(false);
          arriveAtShot(key);
        }} />}
      {ordering ? <div className="aparte"><OrderList
        items={board.shots.map(shot => ({ key: shot.key, name: shot.name, preview: shot.preview_url }))}
        t={t} label={es ? "Ordenar tomas" : "Order shots"} onCancel={() => setOrdering(false)}
        batchMove
        removeLabel={es ? "Quitar toma" : "Remove shot"}
        onSave={async (keys, removed) => {
          const updated = await api.reorderProduction(board.id, keys, removed);
          setBoard(updated);
          if (selectedShot && !updated.shots.some(shot => shot.key === selectedShot)) arriveAtShot(null);
          setOrdering(false);
        }} /></div>
      : <div className="mesa">
        <div className="mesa-tomas" onDrop={event => {
          const files = [...event.dataTransfer.files];
          if (!files.length || initialRevision) return;
          event.preventDefault();
          void importFiles(files, es, { board_id: board.id }).then(count => { if (count) reread(); });
        }}>
          {proposed.waiting.length > 0 && <div className="pedido">
            <b>{proposed.request || (es ? "Cambios propuestos" : "Proposed changes")}</b>
            <div className="linea"><button type="button" className="h-btn h-btn-0 h-btn-s" onClick={() => proposed.discard("all")}>{es ? "Descartar todo" : "Discard all"}</button>
              <button type="button" className="h-btn h-btn-1 h-btn-s" onClick={() => proposed.keep("all")}>{es ? "Conservar todo" : "Keep all"}</button></div>
            {elsewhere.map(change => <Decision key={change.id} change={change} proposed={proposed} lang={es ? "es" : "en"}>{said(change)}</Decision>)}
          </div>}
          {board.shots.length > 0 && <div className="regla" data-look="content" role="group" aria-label={es ? "Montaje" : "Sequence"}>{board.shots.map((shot, index) => <button key={shot.key} type="button"
            style={{ flexGrow: Math.max(shot.duration_ms / total, 0.015) * 1000 }} aria-current={shot.key === chosen?.key ? "true" : undefined}
            aria-label={`${index + 1}. ${shot.caption || shot.name}`} title={formatProductionTime(shot.start_ms, t)} onClick={() => arriveAtShot(shot.key)}><img src={shot.preview_url} alt="" loading="lazy" draggable={false} /></button>)}</div>}
          {board.shots.length > 0 && <ol className="tomas" data-look="content">{board.shots.map((shot, index) => <li key={shot.key} data-hoard-drag="off" data-encima={dragging && dragging !== shot.key ? "" : undefined}
            onDragOver={event => { if (dragging) event.preventDefault(); }} onDrop={event => { if (dragging) { event.preventDefault(); event.stopPropagation(); void moveBefore(dragging, shot.key); setDragging(null); } }}>
            <button type="button" className="h-cosa toma" aria-selected={shot.key === chosen?.key} draggable={!initialRevision} onDragStart={event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", shot.key); setDragging(shot.key); }} onDragEnd={() => setDragging(null)} onClick={() => arriveAtShot(shot.key)}>
              <img src={shot.preview_url} alt="" loading="lazy" draggable={false} />
              <b>{index + 1}. {shot.caption || shot.name}</b><small>{formatProductionTime(shot.duration_ms, t)}</small>
            </button>
            {changesOf(shot.key).map(change => <Decision key={change.id} change={change} proposed={proposed} lang={es ? "es" : "en"}>{said(change)}</Decision>)}
          </li>)}</ol>}
          {board.shots.length === 0 && <div className="h-vacio"><b>{es ? "Este tablero no tiene tomas" : "This board has no shots"}</b>{!initialRevision && <a className="h-btn" href="/photos/">{es ? "Elegir fotos de la biblioteca" : "Choose photos from the library"}</a>}</div>}
        </div>
        <aside className="mesa-lado">
          {chosen && <ShotEditor key={chosen.key + chosen.source.revision + chosen.caption + chosen.duration_ms}
            boardId={board.id} shot={chosen} index={board.shots.indexOf(chosen)} t={t} onSaved={(updated, selectedKey) => {
              setBoard(updated);
              if (selectedKey) arriveAtShot(selectedKey);
            }}
            archived={!!initialRevision} arrived={chosen.key === selectedShot && arrivalAttempt === 0} arrivalAttempt={arrivalAttempt}
            deliveryChanges={hasShotLinks ? deliveryChanges : undefined} />}
          {board.shots.length > 8 && <ProductionShotNavigation board={board} selected={selectedShot} onSelect={arriveAtShot} t={t} />}
          <h3>{es ? "Tablero" : "Board"}</h3>
          {!initialRevision && <ProductionBoardAppend key={"append-" + board.id} boardId={board.id} t={t}
            onSaved={(updated, firstShot) => { setBoard(updated); arriveAtShot(firstShot); }} />}
          {!initialRevision && board.shots.length > 1 && <ProductionShotDurations key={"duration-" + board.id} board={board} t={t} onSaved={setBoard} />}
          {!initialRevision && board.shots.length > 1 && <ProductionShotCaptions key={"captions-" + board.id} board={board} t={t} onSaved={setBoard} />}
          {!!board.shots.length && <ProductionBoardSelection key={board.id} board={board} t={t}
            pending={copying} create={(keys, title) => void copyBoard(board, keys, title)} />}
          <ProductionHandoffs board={board} t={t} revisionOnly={!!initialRevision} returnQuery={query} onDeliveriesChanged={refreshHistory} />
          {initialRevision && <ProductionRevisionComparison board={board} t={t} returnQuery={query} />}
          <details onToggle={event => setHistoryOpen(event.currentTarget.open)}>
            <summary>{es ? "Historial de revisiones" : "Revision history"}</summary>
            {!history && !historyError && <p className="nota" role="status">{t.loading}</p>}
            {historyError && <p className="error-text" role="alert">{historyError}</p>}
            {history && <label className="linea">
              <input type="checkbox" className="h-cas" checked={confirmedOnly} onChange={event => setConfirmedOnly(event.target.checked)} />
              {es ? "Solo con entrega confirmada" : "Only with a confirmed delivery"}
            </label>}
            {confirmedOnly && visibleHistory?.length === 0 && <p className="nota" role="status">
              {es ? "Todavía no hay revisiones con entregas confirmadas." : "No revisions have confirmed deliveries yet."}
            </p>}
            {!!visibleHistory?.length && <ul className="historial">
              {visibleHistory.map(item => <li key={item.ref.revision}>
                <a href={productionBoardPath(board.id, item.ref.revision, undefined, query)}>{es ? "Revisión" : "Revision"} {item.ref.revision.slice(0, 8)}</a>
                <small>{item.current ? (es ? "Actual, " : "Current, ") : ""}{t.photos_count(item.shot_count)}, {formatProductionTime(item.duration_ms, t)}</small>
                {item.deliveries.map(delivery => {
                  const state = PRODUCTION_APP_NAMES[delivery.target] + ", " + deliveryLabels[delivery.status];
                  return <span key={delivery.target}>
                    {(!delivery.result || delivery.status !== "done") && <span>{state} </span>}
                    {delivery.result && createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
                      <a href={familyReferenceAddress(delivery.result)}>
                        {delivery.status === "done" ? state : (es ? "Abrir última entrega" : "Open last delivery")}
                      </a>)}
                  </span>;
                })}
              </li>)}
            </ul>}
          </details>
          <details onToggle={event => setRelatedOpen(event.currentTarget.open)}>
            <summary>{es ? "Relacionado" : "Related"}</summary>
            {relatedOpen && <>
              {confirmedDeliveries.length > 0 && <div className="linea">
                {confirmedDeliveries.map(({ target, result }) => createElement("hoard-links", {
                  key: target, endpoint: FAMILY + "/open", lang: es ? "es" : "en",
                }, <a href={familyReferenceAddress(result)}>{PRODUCTION_APP_NAMES[target]}</a>))}
              </div>}
              <FamilyRelated key={board.revision_uri} uri={board.revision_uri} title={board.title} t={t} />
            </>}
          </details>
          <div className="linea">
            <MemoryPublication key={board.revision} t={t} revision save={() => api.publishProduction(board.id, board.revision)} />
            {initialRevision
              ? <CopyFamilyAddress uri={familyReferenceAddress(board.revision_ref)} t={t} label={es ? "Copiar enlace de la revisión" : "Copy revision link"} />
              : <CopyFamilyAddress uri={board.ref.uri} t={t} />}
          </div>
        </aside>
      </div>}
    </section>;
  }
  if (initialId) return <p className="nota aparte" role="status">{t.loading}</p>;

  return <section>
    <div className="cabeza"><input className="h-campo corto" type="search" aria-label={es ? "Buscar tablero" : "Find a board"} placeholder={es ? "Buscar tablero" : "Find a board"} value={query} onChange={event => changeQuery(event.target.value)} /></div>
    {listError && <div className="linea aparte"><p className="error-text" role="alert">{listError}</p>
      <button className="h-btn" type="button" onClick={() => setListAttempt(attempt => attempt + 1)}>{t.albums_search_retry}</button></div>}
    {!boards && !listError && <p className="nota aparte" role="status">{t.loading}</p>}
    {boards?.length === 0 && <div className="h-vacio"><b>{query.trim() ? (es ? "Ningún tablero con ese nombre" : "No board with that name") : (es ? "Todavía no hay tableros" : "No boards yet")}</b>
      {!query.trim() && <a className="h-btn" href="/photos/">{es ? "Elegir fotos" : "Choose photos"}</a>}</div>}
    {!!boards?.length && <div className="h-cosas" data-look="content">
      {boards.map(item => <a key={item.id} className="h-cosa album" href={productionBoardPath(item.id, undefined, undefined, query)} data-hoard-thing={`hoard://daguerre/board/${item.id}`} data-hoard-type="slides" data-hoard-title={item.title}>
        {item.cover_url ? <img src={item.cover_url} alt="" loading="lazy" /> : <span className="hueco" />}
        <b>{item.title}</b><small>{item.shot_count} {es ? (item.shot_count === 1 ? "toma" : "tomas") : (item.shot_count === 1 ? "shot" : "shots")}, {formatProductionTime(item.duration_ms, t)}</small>
      </a>)}
    </div>}
  </section>;
}
