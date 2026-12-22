import { createElement, useEffect, useState } from "react";
import { api, ApiError, errorText, fileName } from "../api";
import Lightbox from "../components/Lightbox";
import { useCopilotForm, useCopilotOpen, useCopilotRefresh } from "../copilot-hooks";
import Menu from "../components/Menu";
import PhotoGrid from "../components/PhotoGrid";
import PhotoSelection from "../components/PhotoSelection";
import AlbumShare from "../components/AlbumShare";
import AlbumOrder from "../components/AlbumOrder";
import FamilyRelated from "../components/FamilyRelated";
import { FAMILY, familyAddress, familyReferenceAddress, loadScript } from "../components/family-links";
import DocumentImport from "../components/DocumentImport";
import ProductionSelection from "../components/ProductionSelection";
import { Decision } from "../develop/DevelopPanel";
import { useProposed, type Change } from "../develop/proposals";
import { importFiles, toast, useThing } from "../family";
import { dict, type Dict } from "../i18n";
import Icon from "../icons";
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
  const [importReceipt, setImportReceipt] = useState<{ id: string; indexed: number; pages: number } | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [productionAlbum, setProductionAlbum] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState<{ action: "rename" | "copy"; value: string } | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState("");
  const [choosingCover, setChoosingCover] = useState(false);
  const [savingCover, setSavingCover] = useState(false);
  const [coverNotice, setCoverNotice] = useState<"saved" | "error" | null>(null);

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
  useCopilotRefresh(() => {
    refresh();
    const id = openAlbum?.id;
    if (!id) return;
    api
      .getAlbum(id)
      .then((fresh) => {
        setOpenAlbum((cur) => (cur && cur.id === id ? fresh : cur));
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

  async function reread(id: string) {
    try { const fresh = await api.getAlbum(id); setOpenAlbum(cur => (cur?.id === id ? fresh : cur)); } catch { /* it stays as it was */ }
  }

  async function remove(ids: string[]) {
    if (!openAlbum) return;
    try {
      const { id, name } = openAlbum;
      setOpenAlbum(await api.albumRemove(id, ids));
      refresh();
      toast(es ? (ids.length === 1 ? "Foto quitada del álbum" : `${ids.length} fotos quitadas del álbum`) : ids.length === 1 ? "Photo taken out of the album" : `${ids.length} photos taken out of the album`,
        { actions: [{ title: es ? "Deshacer" : "Undo", run: () => { void api.albumAdd(name, ids).then(() => reread(id)); } }] });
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

  const albumUri = openAlbum ? familyAddress("album", openAlbum.id) : null;
  useThing(albumUri);
  const proposed = useProposed(albumUri, () => { if (openAlbum) { void reread(openAlbum.id); refresh(); } });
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

  if (arrivalPending) return <p className="nota aparte" role="status">{t.loading}</p>;

  if (openAlbum) {
    const photos = openAlbum.photos ?? [];
    const stills = photos.filter(photo => !photo.video_id);
    const back = () => { setOpenAlbum(null); setOrdering(false); setNameDraft(null); setNameError(""); if (initialAlbumId) history.replaceState(null, "", "/photos/"); };
    const titleOf = (id: string) => { const found = photos.find(photo => photo.id === id); return found ? fileName(found.path) : es ? "una foto nueva" : "a new photo"; };
    const said = (change: Change) => {
      const [place, id, what] = change.path.split("/");
      if (place === "name") return <>{es ? "Llamarlo " : "Call it "}<b>{String(change.after)}</b></>;
      if (place === "cover") return <>{es ? "Portada: " : "Cover: "}<b>{titleOf(String(change.after))}</b></>;
      if (change.op === "delete") return <>{es ? "Quitar " : "Take out "}<b>{titleOf(id)}</b></>;
      if (change.op === "insert") return <>{es ? "Añadir " : "Add "}<b>{titleOf(id)}</b></>;
      return <>{es ? "Mover " : "Move "}<b>{titleOf(id)}</b>{what && change.after ? <>{es ? " detrás de " : " after "}{titleOf(String(change.after))}</> : es ? " al principio" : " to the start"}</>;
    };
    return (
      <div onDrop={event => {
        const files = [...event.dataTransfer.files];
        if (!files.length) return;
        event.preventDefault();
        const id = openAlbum.id;
        void importFiles(files, es, { album_id: id }).then(count => { if (count) void reread(id); });
      }}>
        <div className="cabeza">
          <button className="h-btn h-btn-0 h-btn-i" type="button" aria-label={t.nav_albums} title={t.nav_albums} onClick={back}><Icon name="back" /></button>
          <h2 ref={titleRef} tabIndex={-1}>{openAlbum.name}</h2>
          <span className="nota">{t.photos_count(photos.length)}</span>
          <span className="h-crece" />
          {ordering || nameDraft ? null : confirmDelete ? <>
            <span>{t.confirm_delete_album}</span>
            <button className="h-btn h-btn-x" type="button" onClick={() => deleteAlbum(openAlbum)}>{t.yes_delete}</button>
            <button className="h-btn h-btn-0" type="button" onClick={() => setConfirmDelete(false)}>{t.cancel}</button>
          </> : choosingCover ? <>
            <span>{es ? "Pulsa la foto de portada" : "Click the cover photo"}</span>
            {openAlbum.cover_photo_id && <button className="h-btn" type="button" disabled={savingCover} onClick={() => void saveCover(null)}>{es ? "Usar la primera" : "Use the first one"}</button>}
            <button className="h-btn h-btn-0" type="button" onClick={() => setChoosingCover(false)}>{t.cancel}</button>
          </> : <>
            {stills.length > 0 && <button className="h-btn" type="button" aria-expanded={productionAlbum === openAlbum.id} onClick={() => setProductionAlbum(productionAlbum ? null : openAlbum.id)}>{es ? "Llevar a un tablero" : "Take to a board"}</button>}
            <a className="h-btn" href={`/api/family/material?uri=${encodeURIComponent(albumUri!)}&type=document/pdf&raw=1`} download>PDF</a>
            <Menu label={es ? "Más" : "More"} items={[
              { text: t.album_rename, run: () => { setNameDraft({ action: "rename", value: openAlbum.name }); setNameError(""); } },
              { text: t.album_copy, run: () => { setNameDraft({ action: "copy", value: t.album_copy_suggestion(openAlbum.name) }); setNameError(""); } },
              { text: t.album_order, disabled: photos.length < 2, run: () => setOrdering(true) },
              { text: es ? "Elegir portada" : "Choose cover", disabled: !photos.length, run: () => { setCoverNotice(null); setChoosingCover(true); } },
              null,
              { text: t.delete_album, danger: true, run: () => setConfirmDelete(true) },
            ]} />
          </>}
        </div>
        {proposed.waiting.length > 0 && <div className="pedido">
          <b>{proposed.request || (es ? "Cambios propuestos" : "Proposed changes")}</b>
          <div className="linea"><button type="button" className="h-btn h-btn-0 h-btn-s" onClick={() => proposed.discard("all")}>{es ? "Descartar todo" : "Discard all"}</button>
            <button type="button" className="h-btn h-btn-1 h-btn-s" onClick={() => proposed.keep("all")}>{es ? "Conservar todo" : "Keep all"}</button></div>
          {proposed.waiting.map(change => <Decision key={change.id} change={change} proposed={proposed} lang={es ? "es" : "en"}>{said(change)}</Decision>)}
        </div>}
        {nameDraft && <form className="linea aparte" onSubmit={saveAlbumName}>
          <input className="h-campo corto" autoFocus aria-label={t.album_name_placeholder}
            value={nameDraft.value} disabled={savingName} onChange={event => {
              setNameDraft({ ...nameDraft, value: event.target.value });
              setNameError("");
            }} />
          <button className="h-btn h-btn-1" type="submit"
            disabled={savingName || !nameDraft.value.trim() || nameDraft.value.trim() === openAlbum.name}>
            {savingName ? t.loading : nameDraft.action === "copy" ? t.album_create_copy : t.album_save_name}
          </button>
          <button className="h-btn h-btn-0" type="button" disabled={savingName} onClick={() => setNameDraft(null)}>{t.cancel}</button>
        </form>}
        {nameDraft && nameError && <p className="error-text aparte" role="alert">{nameError}</p>}
        {openAlbum.id === initialAlbumId && <span className="sr-only" role="status">
          {es ? "Abierto desde la familia: " : "Opened from the family: "}{openAlbum.name}
        </span>}
        {importReceipt?.id === openAlbum.id && (
          <p className="nota aparte" role="status">{es
            ? `Se han importado ${importReceipt.indexed} de ${importReceipt.pages} páginas.`
            : `Imported ${importReceipt.indexed} of ${importReceipt.pages} pages.`}</p>
        )}
        {(!!sources?.length || stillSource) && <div className="linea aparte">
          {sources?.map(document => createElement("hoard-links", {
            key: document.uri, endpoint: FAMILY + "/open", lang: es ? "es" : "en",
          }, <a href={document.uri}>
            {es ? "Abrir PDF de origen en Kafka" : "Open source PDF in Kafka"}
            {sources.length > 1 && document.title && ", " + document.title}
          </a>))}
          {stillSource?.origin && createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
            <a href={familyReferenceAddress(stillSource.origin)}>{es ? "Abrir montaje de origen" : "Open source production"}</a>)}
          {stillSource?.project && createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
            <a href={familyReferenceAddress(stillSource.project)}>{es ? "Abrir proyecto de origen" : "Open source project"}</a>)}
        </div>}
        {productionAlbum === openAlbum.id && !ordering && <div className="aparte bloque"><ProductionSelection photos={stills} t={t} initialTitle={openAlbum.name} albumId={openAlbum.id} /></div>}
        {coverNotice === "saved" && <p className="nota aparte" role="status">{es ? "Portada actualizada." : "Cover updated."}</p>}
        {coverNotice === "error" && <p className="error-text aparte" role="alert">{es ? "No se ha podido cambiar la portada." : "Could not update the cover."}</p>}
        {error && <p className="error-text aparte" role="alert">{error}</p>}
        {ordering ? <div className="aparte"><AlbumOrder key={openAlbum.id} album={openAlbum} t={t}
          onCancel={() => setOrdering(false)}
          onSaved={album => {
            setOpenAlbum(current => current?.id === album.id ? album : current);
            setOrdering(false);
            refresh();
          }} /></div>
          : photos.length === 0 ? <div className="h-vacio"><b>{es ? "Álbum vacío" : "Empty album"}</b><span>{es ? "Suelta aquí fotos, o elígelas en la biblioteca y llévalas al álbum." : "Drop photos here, or choose them in the library and take them to the album."}</span></div>
          : choosingCover ? <div className="balda"><PhotoGrid photos={photos} onOpen={() => {}} selectable selectedIds={new Set(openAlbum.cover_photo_id ? [openAlbum.cover_photo_id] : [])} onToggleSelect={id => void saveCover(id)} /></div>
          : <PhotoSelection photos={photos} onOpen={setOpenIndex} t={t} onChanged={() => void reread(openAlbum.id)}
              extra={[{ text: es ? "Quitar del álbum" : "Take out of the album", danger: true, run: ids => void remove(ids) }]} />}
        <div className="pie-pagina">
          {!!frames?.length && <details>
            <summary>{es ? "Origen de los fotogramas" : "Frame sources"}</summary>
            <ol>{frames.map(frame => <li key={frame.photo_id}>
              {createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
                <a href={frame.source.uri + (frame.source.locator ? "#" + encodeURIComponent(frame.source.locator) : "")}>
                  {es ? "Abrir origen" : "Open source"}, {new Intl.NumberFormat(es ? "es" : "en").format(frame.at_ms / 1000)} s
                </a>)}
            </li>)}</ol>
          </details>}
          <DocumentImport key={openAlbum.id} t={t} albumId={openAlbum.id} onImported={onDocumentImported} />
          <AlbumShare key={`share-${openAlbum.id}`} id={openAlbum.id} t={t} />
          <FamilyRelated key={`related-${openAlbum.id}`} uri={familyAddress("album", openAlbum.id)} title={openAlbum.name} t={t} />
        </div>
        {openIndex !== null && photos.length > 0 && (
          <Lightbox
            photos={photos}
            index={openIndex}
            onClose={() => { setOpenIndex(null); void reread(openAlbum.id); }}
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
      <div className="cabeza">
        <input className="h-campo corto" type="search" aria-label={t.albums_search} placeholder={t.albums_search} value={albumQuery} onChange={event => setAlbumQuery(event.target.value)} />
        {query && albums && !albumListError && <span className="nota" role="status">{t.albums_count(albums.length)}</span>}
        <span className="h-crece" />
        <form className="linea" onSubmit={createAlbum}>
          <input className="h-campo corto" aria-label={t.album_name_placeholder} placeholder={t.album_name_placeholder} value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button className="h-btn" type="submit" disabled={!newName.trim()}>{t.create}</button>
        </form>
      </div>
      {arrivalError && <p className="error-text aparte" role="alert">
        {arrivalError === "missing" ? (es ? "Este álbum ya no está." : "This album is no longer available.")
          : (es ? "No se ha podido abrir este álbum." : "This album could not be opened.")}
      </p>}
      {error && <p className="error-text aparte" role="alert">{error}</p>}
      {albumListError ? <div className="linea aparte">
          <p className="error-text" role="alert">{t.albums_search_error}</p>
          <button className="h-btn" type="button" onClick={refresh}>{t.albums_search_retry}</button>
        </div>
        : !albums ? <p className="nota aparte" role="status">{t.loading}</p>
        : albums.length === 0 ? <div className="h-vacio"><b>{query ? t.albums_no_matches : t.albums_empty}</b>{query && <button className="h-btn" type="button" onClick={() => setAlbumQuery("")}>{t.albums_clear_search}</button>}</div>
        : <div className="h-cosas" data-look="content">{albums.map((a) => <button key={a.id} type="button" className="h-cosa album" onClick={() => openDetail(a)}
            data-hoard-thing={familyAddress("album", a.id)} data-hoard-type="image" data-hoard-title={a.name}>
            {a.cover_thumbnail_url ? <img src={a.cover_thumbnail_url} alt="" loading="lazy" /> : <span className="hueco" />}
            <b>{a.name}</b><small>{t.photos_count(a.photo_count)}{a.created_by === "agent" && `, ${t.by_assistant}`}</small>
          </button>)}</div>}
      <div className="pie-pagina"><DocumentImport t={t} onImported={onDocumentImported} /></div>
    </div>
  );
}
