import { ADDED } from "../components/DropPhotos";
import { createElement, useCallback, useEffect, useState } from "react";
import { api, errorText, fileName } from "../api";
import CopyFamilyAddress from "../components/CopyFamilyAddress";
import FamilyRelated from "../components/FamilyRelated";
import { MemoryPublication } from "../components/PhotoPublication";
import OrderList from "../components/OrderList";
import Proposals from "../components/Proposals";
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
import { dict, type Dict } from "../i18n";
import type { Photo, ProductionBoard, ProductionBoardSummary, ProductionRevision, ProductionShot } from "../types";
import "./production.css";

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

  return <li className="production-shot">
    <img className="production-shot__preview" src={shot.preview_url} alt="" loading="lazy" />
    <div>
      <h3 ref={heading} tabIndex={arrived ? -1 : undefined}>{index + 1}. {shot.name}</h3>
      <p className="muted production-shot__timing">
        {es ? "En el montaje" : "In the sequence"} · {formatProductionTime(shot.start_ms, t)} – {formatProductionTime(shot.end_ms, t)}
      </p>
      {shot.frame_origin && createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
        <a href={familyReferenceAddress(shot.frame_origin.source)}>
          {es ? "Abrir origen de la toma" : "Open shot source"} · {new Intl.NumberFormat(es ? "es" : "en").format(shot.frame_origin.at_ms / 1000)} s
        </a>)}
      {archived ? <>
        {shot.caption && <p>{shot.caption}</p>}
        <p className="muted">{formatProductionTime(shot.duration_ms, t)}</p>
      </> : <>
        <form className="toolbar production-shot__fields" onSubmit={event => { event.preventDefault(); void update(); }}>
          <label><span>{es ? "Pie de foto" : "Caption"}</span>
            <input className="input" value={caption} onChange={event => setCaption(event.target.value)} />
          </label>
          <label><span>{es ? "Duración (s)" : "Duration (s)"}</span>
            <input className="input" type="number" min="0" step="0.001" required value={seconds}
              onChange={event => setSeconds(event.target.value)} />
          </label>
          <button className="btn" type="submit" disabled={pending || (caption === shot.caption && Number(seconds) * 1000 === shot.duration_ms)}>
            {t.save}
          </button>
        </form>
        <button className="btn" type="button" onClick={() => { setReplacing(!replacing); setError(""); }}
          aria-expanded={replacing} disabled={pending}>
          {es ? "Sustituir foto" : "Replace photo"}
        </button>
        {replacing && <div className="production-replace">
          <input className="input" type="search" aria-label={es ? "Buscar foto para sustituir" : "Find a replacement photo"}
            placeholder={es ? "Nombre o descripción" : "Name or caption"} value={query} onChange={event => setQuery(event.target.value)} autoFocus />
          <div className="production-replace__list">
            {matches?.map(photo => <button key={photo.id} className="btn" type="button" disabled={pending}
              onClick={() => void update(photo.id)}>
              <img src={photo.thumbnail_url} alt="" loading="lazy" />{fileName(photo.path)}
            </button>)}
          </div>
          {!matches && !error && <p className="muted" role="status">{t.loading}</p>}
          {matches?.length === 0 && <p className="muted">{t.no_results}</p>}
        </div>}
        {error && <p className="error-text" role="alert">{error}</p>}
      </>}
      <div className="toolbar production-shot__address">
        {!archived && <button className="btn production-shot__duplicate" type="button" disabled={pending} onClick={() => void duplicate()}>
          {es ? "Duplicar toma" : "Duplicate shot"}
        </button>}
        <a className="btn production-shot__download" href={shot.original_url} download>
          {es ? "Descargar original" : "Download original"}
        </a>
        {shot.frame_url && <a className="btn production-shot__download" href={shot.frame_url} download>
          {es ? "Descargar recorte" : "Download crop"} · {shot.framing?.format}
        </a>}
        <CopyFamilyAddress uri={familyReferenceAddress(shot.ref)} t={t}
          label={es ? "Copiar enlace de la toma" : "Copy shot link"} />
      </div>
      {deliveryChanges !== undefined && <ProductionShotDeliveries boardId={boardId} shotKey={shot.key}
        savedRevision={archived ? shot.ref.revision : undefined} change={deliveryChanges} t={t} />}
    </div>
    {!archived && <ProductionFraming key={shot.ref.revision} boardId={boardId} shot={shot} es={es}
      onSaved={onSaved} />}
  </li>;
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

  useEffect(() => {
    if (!boardId || initialRevision) return;
    const added = () => { api.getProduction(boardId).then(setBoard).catch(failure => setError(errorText(failure))); };
    window.addEventListener(ADDED, added);
    return () => window.removeEventListener(ADDED, added);
  }, [boardId, initialRevision]);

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

  if (error) return <div>
    <p className="error-text" role="alert">{error}</p>
    {initialId && initialRevision && <a className="btn" href={productionBoardPath(initialId, undefined, undefined, query)}>
      {es ? "Ver tablero actual" : "View current board"}
    </a>}
  </div>;
  if (board) return <section data-drop-board={initialRevision ? undefined : board.id}>
    <div className="toolbar">
      <a className="btn" href={productionListPath(query)}>{t.nav_production}</a>
      <h2 data-hoard-thing={`hoard://daguerre/board/${board.id}`} data-hoard-type="image" data-hoard-title={board.title} className="section-title" ref={titleRef} tabIndex={-1}>{board.title}</h2>
      {initialRevision
        ? <CopyFamilyAddress uri={familyReferenceAddress(board.revision_ref)} t={t}
            label={es ? "Copiar enlace de la revisión" : "Copy revision link"} />
        : <CopyFamilyAddress uri={board.ref.uri} t={t} />}
    </div>
    {initialRevision && <div className="toolbar production-revision-actions">
      <span>{es ? "Revisión guardada" : "Saved revision"}</span>
      <a className="btn" href={productionBoardPath(board.id, undefined, undefined, query)}>{es ? "Ver tablero actual" : "View current board"}</a>
      <button className="btn" type="button" disabled={restoringRevision} onClick={() => void restoreRevision(board)}>
        {restoringRevision ? t.loading : (es ? "Recuperar como tablero actual" : "Restore as current board")}
      </button>
    </div>}
    {restoreError && <p className="error-text" role="alert">{restoreError}</p>}
    {!initialRevision && <Proposals key={"proposals-" + board.id} uri={`hoard://daguerre/board/${board.id}`} lang={es ? "es" : "en"}
      onApplied={() => { api.getProduction(board.id).then(setBoard).catch(failure => setError(errorText(failure))); }} />}
    {initialRevision && <ProductionRevisionComparison board={board} t={t} returnQuery={query} />}
    {selectedShot && !arrivedShot && <p role="status">{es ? "Esta revisión no contiene la toma enlazada." : "This revision does not contain the linked shot."}</p>}
    <details className="selection-album" onToggle={event => setHistoryOpen(event.currentTarget.open)}>
      <summary>{es ? "Historial de revisiones" : "Revision history"}</summary>
      {!history && !historyError && <p className="muted" role="status">{t.loading}</p>}
      {historyError && <p className="error-text" role="alert">{historyError}</p>}
      {history && <label className="production-history__filter">
        <input type="checkbox" checked={confirmedOnly} onChange={event => setConfirmedOnly(event.target.checked)} />
        {es ? "Solo con entrega confirmada" : "Only with a confirmed delivery"}
      </label>}
      {confirmedOnly && visibleHistory?.length === 0 && <p role="status">
        {es ? "Todavía no hay revisiones con entregas confirmadas." : "No revisions have confirmed deliveries yet."}
      </p>}
      {!!visibleHistory?.length && <ul>
        {visibleHistory.map(item => <li key={item.ref.revision}>
          <a href={productionBoardPath(board.id, item.ref.revision, undefined, query)}>
            {es ? "Revisión" : "Revision"} {item.ref.revision.slice(0, 8)}
          </a>
          {" · "}{t.photos_count(item.shot_count)}{" · "}
          <span className="production-history__duration">{formatProductionTime(item.duration_ms, t)}</span>
          {item.current && (es ? " · Actual" : " · Current")}
          {item.deliveries.length > 0 && <ul className="production-history__deliveries">
            {item.deliveries.map(delivery => {
              const status = PRODUCTION_APP_NAMES[delivery.target] + " · " + deliveryLabels[delivery.status];
              return <li className="production-history__delivery" key={delivery.target}>
                {(!delivery.result || delivery.status !== "done") && <span>{status}</span>}
                {delivery.result && createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
                  <a href={familyReferenceAddress(delivery.result)}>
                    {delivery.status === "done" ? status : (es ? "Abrir última entrega" : "Open last delivery")}
                  </a>)}
              </li>;
            })}
          </ul>}
        </li>)}
      </ul>}
    </details>
    {!ordering && <div className="toolbar">
      {!initialRevision && board.shots.length > 0 &&
        <button className="btn" type="button" onClick={() => { setPreviewing(false); setOrdering(true); }}>
          {es ? "Ordenar tomas" : "Order shots"}
        </button>}
      {board.shots.length > 0 && <button className="btn" type="button" aria-expanded={previewing}
        onClick={() => setPreviewing(open => !open)}>
        {es ? "Previsualizar montaje" : "Preview storyboard"}
      </button>}
      <button className="btn" type="button" disabled={exporting} onClick={() => void downloadBoard(board)}>
        {exporting ? t.loading : (es ? "Descargar paquete" : "Download package")}
      </button>
      <button className="btn" type="button" disabled={copying} onClick={() => void copyBoard(board)}>
        {copying ? t.loading : initialRevision
          ? (es ? "Duplicar revisión" : "Duplicate revision") : (es ? "Duplicar tablero" : "Duplicate board")}
      </button>
    </div>}
    {exportError && <p className="error-text" role="alert">{exportError}</p>}
    {!ordering && !initialRevision && <ProductionBoardAppend key={"append-" + board.id} boardId={board.id} t={t}
      onSaved={(updated, firstShot) => { setBoard(updated); arriveAtShot(firstShot); }} />}
    {!ordering && !initialRevision && board.shots.length > 1 &&
      <ProductionShotDurations key={"duration-" + board.id} board={board} t={t} onSaved={setBoard} />}
    {!ordering && !initialRevision && board.shots.length > 1 &&
      <ProductionShotCaptions key={"captions-" + board.id} board={board} t={t} onSaved={setBoard} />}
    {!ordering && !!board.shots.length && <ProductionBoardSelection key={board.id} board={board} t={t}
      pending={copying} create={(keys, title) => void copyBoard(board, keys, title)} />}
    {copyError && <p className="error-text" role="alert">{copyError}</p>}
    {!ordering && <MemoryPublication key={board.revision} t={t} revision save={() => api.publishProduction(board.id, board.revision)} />}
    <details className="selection-album production-related" onToggle={event => setRelatedOpen(event.currentTarget.open)}>
      <summary>{es ? "Relacionado" : "Related"}</summary>
      {relatedOpen && <>
        {confirmedDeliveries.length > 0 && <div className="production-related__deliveries">
          <h3>{es ? "Entregas confirmadas" : "Confirmed deliveries"}</h3>
          <div className="toolbar">
            {confirmedDeliveries.map(({ target, result }) => createElement("hoard-links", {
              key: target, endpoint: FAMILY + "/open", lang: es ? "es" : "en",
            }, <a href={familyReferenceAddress(result)}>{PRODUCTION_APP_NAMES[target]}</a>))}
          </div>
        </div>}
        <FamilyRelated key={board.revision_uri} uri={board.revision_uri} title={board.title} t={t} />
      </>}
    </details>
    {previewing && <ProductionPreview key={board.revision} shots={board.shots} t={t} archived={!!initialRevision}
      onJump={key => {
        setPreviewing(false);
        arriveAtShot(key);
      }} />}
    {!ordering && !!board.shots.length && <ProductionShotNavigation board={board} selected={selectedShot}
      onSelect={arriveAtShot} t={t} />}
    {ordering ? <OrderList
      items={board.shots.map(shot => ({ key: shot.key, name: shot.name, preview: shot.preview_url }))}
      t={t} label={es ? "Ordenar tomas" : "Order shots"} onCancel={() => setOrdering(false)}
      batchMove
      removeLabel={es ? "Quitar toma" : "Remove shot"}
      onSave={async (keys, removed) => {
        const updated = await api.reorderProduction(board.id, keys, removed);
        setBoard(updated);
        if (selectedShot && !updated.shots.some(shot => shot.key === selectedShot)) arriveAtShot(null);
        setOrdering(false);
      }} /> : <ol className="production-shots">
      {board.shots.map((shot, index) => <ShotEditor key={shot.key + shot.source.revision + shot.caption + shot.duration_ms}
        boardId={board.id} shot={shot} index={index} t={t} onSaved={(updated, selectedKey) => {
          setBoard(updated);
          if (selectedKey) arriveAtShot(selectedKey);
        }}
        archived={!!initialRevision} arrived={shot.key === selectedShot} arrivalAttempt={arrivalAttempt}
        deliveryChanges={hasShotLinks ? deliveryChanges : undefined} />)}
    </ol>}
    {!ordering && board.shots.length === 0 && <p role="status">
      {es ? "Este tablero no tiene tomas." : "This board has no shots."}{!initialRevision && <>{" "}
        <a href="/photos/">{es ? "Elegir fotos de la biblioteca" : "Choose photos from the library"}</a>
      </>}
    </p>}
    <ProductionHandoffs board={board} t={t} revisionOnly={!!initialRevision} returnQuery={query}
      onDeliveriesChanged={refreshHistory} />
  </section>;
  if (initialId) return <p className="muted" role="status">{t.loading}</p>;
  return <section>
    <label className="production-board-search">
      <span>{es ? "Buscar tablero" : "Find a board"}</span>
      <input className="input" type="search" value={query} onChange={event => changeQuery(event.target.value)} />
    </label>
    {listError && <p className="error-text" role="alert">{listError}{" "}
      <button className="btn" type="button" onClick={() => setListAttempt(attempt => attempt + 1)}>{t.albums_search_retry}</button>
    </p>}
    {!boards && !listError && <p className="muted" role="status">{t.loading}</p>}
    {boards?.length === 0 && <p className="muted" role="status">{query.trim()
      ? (es ? "No hay tableros que coincidan." : "No boards match your search.")
      : <a href="/photos/">{es ? "Elegir fotos para crear un tablero" : "Choose photos to create a board"}</a>}
    </p>}
    {!!boards?.length && <ul className="production-board-list">
      {boards.map(item => <li key={item.id} data-hoard-thing={`hoard://daguerre/board/${item.id}`} data-hoard-title={item.title}>
        <a href={productionBoardPath(item.id, undefined, undefined, query)}>
          {item.cover_url ? <img src={item.cover_url} alt="" loading="lazy" /> : <span aria-hidden="true" />}
          <span><strong>{item.title}</strong><br />
            <span className="muted">{item.shot_count} {es ? (item.shot_count === 1 ? "toma" : "tomas") : (item.shot_count === 1 ? "shot" : "shots")}
              {" · "}<span className="production-board-list__duration">{formatProductionTime(item.duration_ms, t)}</span>
            </span>
          </span>
        </a>
      </li>)}
    </ul>}
  </section>;
}
