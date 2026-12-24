import { ADDED } from "../components/DropPhotos";
import { useRef, createElement, useEffect, useState } from "react";
import { ArrowLeft, Bot, FolderOpen, Plus, Trash2, X } from "lucide-react";
import { api, ApiError, errorText } from "../api";
import Lightbox from "../components/Lightbox";
import { useCopilotForm, useCopilotOpen, useCopilotRefresh } from "../copilot-hooks";
import PhotoGrid from "../components/PhotoGrid";
import AlbumShare from "../components/AlbumShare";
import AlbumOrder from "../components/AlbumOrder";
import FamilyRelated from "../components/FamilyRelated";
import { FAMILY, familyAddress, familyReferenceAddress, loadScript } from "../components/family-links";
import Proposals from "../components/Proposals";
import DocumentImport from "../components/DocumentImport";
import SelectionExport from "../components/SelectionExport";
import ProductionSelection from "../components/ProductionSelection";
import { dict, type Dict } from "../i18n";
import { useArrival } from "../components/use-arrival";
import type { Album } from "../types";

interface Props {
  t: Dict;
  platformIsWindows: boolean;
  /** An album to open at once (the page was reached through ?album=<id>). */
  initialAlbumId?: string | null;
}

export default function AlbumsPage({ t, platformIsWindows, initialAlbumId }: Props) {
  const [albumQuery, setAlbumQuery] = useState("");
  const [albumList, setAlbumList] = useState<{ query: string; albums: Album[] } | null>(null);
  const [albumListError, setAlbumListError] = useState(false);
  const [listVersion, setListVersion] = useState(0);
  const query = albumQuery.trim();
  const albums = albumList?.query === query ? albumList.albums : null;
  const [openAlbum, setOpenAlbum] = useState<Album | null>(null);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [arrivalPending, setArrivalPending] = useState(Boolean(initialAlbumId));
  const [arrivalError, setArrivalError] = useState<"missing" | "error" | null>(null);
  const titleRef = useArrival(Boolean(initialAlbumId && openAlbum?.id === initialAlbumId));
  const es = t === dict.es;
  const [confirmDelete, setConfirmDelete] = useState(false);
  // A6 (live report): the album view had only "Delete album" -- a single
  // photo could not be removed, though the endpoint and the skill both
  // say the owner can.
  const [importReceipt, setImportReceipt] = useState<{ id: string; indexed: number; pages: number } | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [productionAlbum, setProductionAlbum] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState<{ action: "rename" | "copy"; value: string } | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState("");
  const [choosingCover, setChoosingCover] = useState(false);
  const [savingCover, setSavingCover] = useState(false);
  const [coverNotice, setCoverNotice] = useState<"saved" | "error" | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmRemove, setConfirmRemove] = useState(false);

  function refresh() {
    setListVersion(version => version + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    setAlbumListError(false);
    const timer = window.setTimeout(() => {
      api.listAlbums(query, controller.signal)
        .then(albums => { if (!controller.signal.aborted) setAlbumList({ query, albums }); })
        .catch(() => { if (!controller.signal.aborted) setAlbumListError(true); });
    }, query ? 120 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, listVersion]);
  useEffect(() => {
    if (!initialAlbumId) return;
    let current = true;
    setArrivalPending(true);
    setArrivalError(null);
    api.getAlbum(initialAlbumId)
      .then(album => { if (current) setOpenAlbum(album); })
      .catch(error => { if (current) setArrivalError(error instanceof ApiError && error.code === "not_found" ? "missing" : "error"); })
      .finally(() => { if (current) setArrivalPending(false); });
    return () => { current = false; };
  }, [initialAlbumId]);

  // The shared assistant panel: the open album, a reload in place when it finishes a turn, and the new-album form.
  useCopilotOpen("album", openAlbum ? openAlbum.id : null, openAlbum?.id ?? "");
  const reread = useRef(() => {});
  useEffect(() => {
    const added = () => reread.current();
    window.addEventListener(ADDED, added);
    return () => window.removeEventListener(ADDED, added);
  }, []);
  useCopilotRefresh(reread.current = () => {
    refresh();
    const id = openAlbum?.id;
    if (!id) return;
    api
      .getAlbum(id)
      .then((fresh) => {
        setOpenAlbum((cur) => (cur && cur.id === id ? fresh : cur));
        // keep the user's selection to what is still in the album
        const still = new Set((fresh.photos ?? []).map((p) => p.id));
        setSelected((prev) => new Set([...prev].filter((p) => still.has(p))));
      })
      .catch((e) => {
        // the server said no such album (deleted meanwhile); a network blip leaves the view alone
        if (e instanceof ApiError) setOpenAlbum((cur) => (cur && cur.id === id ? null : cur));
      });
  });
  useCopilotForm(() =>
    openAlbum ? null : { kind: "album-new", object_id: null, dirty: newName.trim() !== "", fields: newName.trim() ? { name: newName.trim() } : {} },
  );

  async function openDetail(album: Pick<Album, "id">) {
    try {
      setOpenAlbum(await api.getAlbum(album.id));
      setOrdering(false);
      setNameDraft(null);
      setNameError("");
      setChoosingCover(false);
      setCoverNotice(null);
      setConfirmDelete(false);
      setSelecting(false);
      setSelected(new Set());
      setConfirmRemove(false);
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function saveAlbumName(event: React.FormEvent) {
    event.preventDefault();
    if (!openAlbum || !nameDraft?.value.trim()) return;
    setSavingName(true);
    setNameError("");
    const name = nameDraft.value.trim();
    try {
      if (nameDraft.action === "copy") {
        const copy = await api.duplicateAlbum(openAlbum.id, name);
        location.assign("/photos/?album=" + encodeURIComponent(copy.id));
        return;
      }
      const updated = await api.renameAlbum(openAlbum.id, name);
      setOpenAlbum(current => current?.id === updated.id ? updated : current);
      setNameDraft(null);
      refresh();
    } catch (failure) {
      setNameError(failure instanceof ApiError && failure.code === "invalid_argument"
        ? t.album_name_taken : errorText(failure));
    } finally {
      setSavingName(false);
    }
  }

  async function saveCover(id: string | null) {
    if (!openAlbum || savingCover) return;
    const editingAlbum = openAlbum.id;
    setSavingCover(true);
    setCoverNotice(null);
    try {
      const updated = await api.setAlbumCover(editingAlbum, id);
      setOpenAlbum(current => current?.id === editingAlbum ? updated : current);
      setChoosingCover(false);
      setCoverNotice("saved");
      refresh();
    } catch {
      setCoverNotice("error");
    } finally {
      setSavingCover(false);
    }
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function removeSelected() {
    if (!openAlbum || selected.size === 0) return;
    try {
      const updated = await api.albumRemove(openAlbum.id, [...selected]);
      setOpenAlbum(updated);
      setSelected(new Set());
      setConfirmRemove(false);
      setSelecting(false);
      refresh();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function createAlbum(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      await api.albumAdd(newName.trim(), []);
      setNewName("");
      refresh();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function deleteAlbum(album: Album) {
    try {
      await api.deleteAlbum(album.id);
      setOpenAlbum(null);
      refresh();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const sources = openAlbum?.source_documents;
  const frames = openAlbum?.frames;
  const stillSource = openAlbum?.still_delivery?.details;
  const hasSources = Boolean(sources?.length || frames?.length || stillSource);
  useEffect(() => {
    if (hasSources) loadScript("uri-links");
  }, [hasSources]);

  function onDocumentImported(id: string, indexed: number, pages: number) {
    setImportReceipt({ id, indexed, pages });
    void openDetail({ id });
    refresh();
  }

  if (arrivalPending) return <p className="muted" role="status">{t.loading}</p>;

  if (openAlbum) {
    const photos = openAlbum.photos ?? [];
    const selectedPhotos = [...selected].flatMap(id => {
      const photo = photos.find(item => item.id === id);
      return photo ? [photo] : [];
    });
    const productionPhotos = (selecting ? selectedPhotos : photos).filter(photo => !photo.video_id);
    return (
      <div data-drop-album={openAlbum.id}>
        <div className="toolbar">
          <button className="btn" onClick={() => {
            setOpenAlbum(null);
            setOrdering(false);
            setNameDraft(null);
            setNameError("");
          }}>
            <ArrowLeft size={14} /> {t.nav_albums}
          </button>
          <h2 data-hoard-thing={`hoard://daguerre/album/${openAlbum.id}`} data-hoard-type="image" data-hoard-title={openAlbum.name} className="section-title" ref={titleRef} tabIndex={-1}>{openAlbum.name}</h2>
          <span className="muted">{t.photos_count(photos.length)}</span>
          {selecting && selected.size > 0 && <span className="muted">· {t.selected} {selected.size}</span>}
          <span className="spacer" />
          {ordering || nameDraft !== null ? null : confirmRemove ? (
            <span className="confirm-inline">
              {t.confirm_remove_from_album(selected.size)}
              <button onClick={removeSelected}>{t.yes_remove}</button>
              <button onClick={() => setConfirmRemove(false)}>{t.cancel}</button>
            </span>
          ) : confirmDelete ? (
            <span className="confirm-inline">
              {t.confirm_delete_album}
              <button onClick={() => deleteAlbum(openAlbum)}>{t.yes_delete}</button>
              <button onClick={() => setConfirmDelete(false)}>{t.cancel}</button>
            </span>
          ) : choosingCover ? (
            <>
              {openAlbum.cover_photo_id && <button className="btn" type="button" disabled={savingCover} onClick={() => void saveCover(null)}>
                {es ? "Restaurar portada" : "Reset cover"}
              </button>}
              <button className="btn" type="button" onClick={() => setChoosingCover(false)}>{t.cancel}</button>
            </>
          ) : (
            <>
              {!selecting && <button className="btn" type="button" onClick={() => {
                setNameDraft({ action: "rename", value: openAlbum.name });
                setNameError("");
              }}>{t.album_rename}</button>}
              {!selecting && <button className="btn" type="button" onClick={() => {
                setNameDraft({ action: "copy", value: t.album_copy_suggestion(openAlbum.name) });
                setNameError("");
              }}>{t.album_copy}</button>}
              {!selecting && photos.length > 1 && <button className="btn" type="button" onClick={() => setOrdering(true)}>
                {t.album_order}
              </button>}
              {!selecting && photos.length > 0 && <button className="btn" type="button" onClick={() => {
                setCoverNotice(null);
                setChoosingCover(true);
              }}>{es ? "Elegir portada" : "Choose cover"}</button>}
              {selecting && selected.size > 0 && (
                <button className="btn btn-danger" onClick={() => setConfirmRemove(true)}>
                  <X size={14} /> {t.remove_selected(selected.size)}
                </button>
              )}
              <button
                className="btn"
                onClick={() => {
                  setSelecting((v) => !v);
                  setSelected(new Set());
                }}
              >
                {selecting ? t.cancel : t.select_photos}
              </button>
              {!selecting && (
                <button className="btn btn-danger" onClick={() => setConfirmDelete(true)}>
                  <Trash2 size={14} /> {t.delete_album}
                </button>
              )}
            </>
          )}
        </div>
        {nameDraft && <form className="toolbar" onSubmit={saveAlbumName}>
          <input className="input" style={{ maxWidth: 280 }} autoFocus aria-label={t.album_name_placeholder}
            value={nameDraft.value} disabled={savingName} onChange={event => {
              setNameDraft({ ...nameDraft, value: event.target.value });
              setNameError("");
            }} />
          <button className="btn btn-primary" type="submit"
            disabled={savingName || !nameDraft.value.trim() || nameDraft.value.trim() === openAlbum.name}>
            {savingName ? t.loading : nameDraft.action === "copy" ? t.album_create_copy : t.album_save_name}
          </button>
          <button className="btn" type="button" disabled={savingName} onClick={() => setNameDraft(null)}>{t.cancel}</button>
        </form>}
        {nameDraft && nameError && <p className="error-text small" role="alert">{nameError}</p>}
        {openAlbum.id === initialAlbumId && <span className="sr-only" role="status">
          {es ? "Abierto desde la familia: " : "Opened from the family: "}{openAlbum.name}
        </span>}
        <Proposals key={"proposals-" + openAlbum.id} uri={familyAddress("album", openAlbum.id)} lang={es ? "es" : "en"} onApplied={() => reread.current()} />
        {importReceipt?.id === openAlbum.id && (
          <p className="muted small" role="status">{es
            ? `Se han importado ${importReceipt.indexed} de ${importReceipt.pages} páginas.`
            : `Imported ${importReceipt.indexed} of ${importReceipt.pages} pages.`}</p>
        )}
        {!!sources?.length && <div className="toolbar">
          {sources?.map(document => createElement("hoard-links", {
            key: document.uri, endpoint: FAMILY + "/open", lang: es ? "es" : "en",
          }, <a href={document.uri}>
            {es ? "Abrir PDF de origen en Kafka" : "Open source PDF in Kafka"}
            {sources.length > 1 && document.title && " · " + document.title}
          </a>))}
        </div>}
        {stillSource && <div className="toolbar album-still-origin">
          {stillSource.origin && createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
            <a className="btn" href={familyReferenceAddress(stillSource.origin)}>{es ? "Abrir montaje de origen" : "Open source production"}</a>)}
          {stillSource.project && createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
            <a className="btn" href={familyReferenceAddress(stillSource.project)}>{es ? "Abrir proyecto de origen" : "Open source project"}</a>)}
        </div>}
        {selecting && selected.size > 0 && <SelectionExport
          photos={selectedPhotos} t={t} initialTitle={openAlbum.name} />}
        {!ordering && !choosingCover && productionPhotos.length > 0 && <details className="selection-album"
          key={"production-" + openAlbum.id} onToggle={event => setProductionAlbum(event.currentTarget.open ? openAlbum.id : null)}>
          <summary>{es ? "Preparar para producción" : "Prepare for production"}</summary>
          {productionAlbum === openAlbum.id && <ProductionSelection photos={productionPhotos} t={t} initialTitle={openAlbum.name} albumId={openAlbum.id} />}
        </details>}
        {choosingCover && <p className="muted small" role="status">{es ? "Pulsa una foto para usarla de portada." : "Select a photo to use it as the cover."}</p>}
        {coverNotice === "saved" && <p className="muted small" role="status">{es ? "Portada actualizada." : "Cover updated."}</p>}
        {coverNotice === "error" && <p className="error-text small" role="alert">{es ? "No se ha podido cambiar la portada." : "Could not update the cover."}</p>}
        {ordering ? <AlbumOrder key={openAlbum.id} album={openAlbum} t={t}
          onCancel={() => setOrdering(false)}
          onSaved={album => {
            setOpenAlbum(current => current?.id === album.id ? album : current);
            setOrdering(false);
            refresh();
          }} />
          : photos.length === 0 ? (
          <p className="muted">{t.no_results}</p>
        ) : (
          <PhotoGrid
            photos={photos}
            onOpen={setOpenIndex}
            selectable={selecting || choosingCover}
            selectedIds={choosingCover ? new Set(openAlbum.cover_photo_id ? [openAlbum.cover_photo_id] : []) : selected}
            onToggleSelect={choosingCover ? id => void saveCover(id) : toggleSelect}
          />
        )}
        {!!frames?.length && <details className="selection-album">
          <summary>{es ? "Origen de los fotogramas" : "Frame sources"}</summary>
          <ol>{frames.map(frame => <li key={frame.photo_id}>
            {createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
              <a href={frame.source.uri + (frame.source.locator ? "#" + encodeURIComponent(frame.source.locator) : "")}>
                {es ? "Abrir origen" : "Open source"} · {new Intl.NumberFormat(es ? "es" : "en").format(frame.at_ms / 1000)} s
              </a>)}
          </li>)}</ol>
        </details>}
        <DocumentImport key={openAlbum.id} t={t} albumId={openAlbum.id} onImported={onDocumentImported} />
        <AlbumShare key={`share-${openAlbum.id}`} id={openAlbum.id} t={t} />
        <FamilyRelated key={`related-${openAlbum.id}`} uri={familyAddress("album", openAlbum.id)} title={openAlbum.name} t={t} />
        {openIndex !== null && photos.length > 0 && (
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

  return (
    <div>
      {arrivalError && <p className="error-text" role="alert">
        {arrivalError === "missing" ? (es ? "Este álbum ya no está." : "This album is no longer available.")
          : (es ? "No se ha podido abrir este álbum." : "This album could not be opened.")}
      </p>}
      <form className="toolbar" onSubmit={createAlbum}>
        <input
          className="input"
          style={{ maxWidth: 280 }}
          placeholder={t.album_name_placeholder}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <button className="btn btn-primary" type="submit" disabled={!newName.trim()}>
          <Plus size={14} /> {t.create}
        </button>
      </form>
      {error && <p className="error-text">{error}</p>}

      <DocumentImport t={t} onImported={onDocumentImported} />

      <div className="toolbar">
        <input
          className="input"
          type="search"
          style={{ maxWidth: 280 }}
          aria-label={t.albums_search}
          placeholder={t.albums_search}
          value={albumQuery}
          onChange={event => setAlbumQuery(event.target.value)}
        />
        {albumQuery && <button className="btn" type="button" onClick={() => setAlbumQuery("")}>
          {t.albums_clear_search}
        </button>}
        {query && albums && !albumListError && <span className="muted small" role="status">
          {t.albums_count(albums.length)}
        </span>}
      </div>
      {albumListError ? (
        <div className="toolbar">
          <p className="error-text" role="alert">{t.albums_search_error}</p>
          <button className="btn" type="button" onClick={refresh}>{t.albums_search_retry}</button>
        </div>
      ) : !albums ? (
        <p className="muted" role="status">{t.loading}</p>
      ) : albums.length === 0 ? (
        <div className="empty-state">
          <FolderOpen size={40} />
          <h3>{query ? t.albums_no_matches : t.albums_empty}</h3>
        </div>
      ) : (
        <div className="album-grid">
          {albums.map((a) => (
            <button data-hoard-thing={`hoard://daguerre/album/${a.id}`} data-hoard-type="image" data-hoard-title={a.name} key={a.id} className="album-card" onClick={() => openDetail(a)}>
              <div className="album-cover">
                {a.cover_thumbnail_url ? <img src={a.cover_thumbnail_url} alt="" /> : <FolderOpen size={28} />}
              </div>
              <div className="album-info">
                <strong>{a.name}</strong>
                <span className="muted small">
                  {t.photos_count(a.photo_count)}
                  {a.created_by === "agent" && (
                    <>
                      {" · "}
                      <Bot size={12} /> {t.by_assistant}
                    </>
                  )}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
