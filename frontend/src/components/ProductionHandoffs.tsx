import { createElement, useEffect, useState } from "react";
import { api, errorText } from "../api";
import { FAMILY, PRODUCTION_APP_NAMES, familyReferenceAddress, loadScript, productionBoardPath } from "./family-links";
import { dict, type Dict } from "../i18n";
import type { ProductionBoard, ProductionDelivery, ProductionProject, ProductionRef, ProductionTarget } from "../types";

function destinationLink(ref: ProductionRef, label: string, es: boolean) {
  return createElement("hoard-links", { endpoint: FAMILY + "/open", lang: es ? "es" : "en" },
    <a href={familyReferenceAddress(ref)}>{label}</a>);
}

export default function ProductionHandoffs({ board, t, revisionOnly = false, returnQuery = "", onDeliveriesChanged }: {
  board: ProductionBoard;
  t: Dict;
  revisionOnly?: boolean;
  returnQuery?: string;
  onDeliveriesChanged: (hasShotLinks: boolean) => void;
}) {
  const es = t === dict.es;
  const [delivering, setDelivering] = useState(false);
  const [target, setTarget] = useState<ProductionTarget>("prospero");
  const [projects, setProjects] = useState<ProductionProject[] | null>(null);
  const [designs, setDesigns] = useState<ProductionProject[] | null>(null);
  const [projectUri, setProjectUri] = useState("");
  const [designUri, setDesignUri] = useState("");
  const [frameRate, setFrameRate] = useState("24");
  const [styleShotKey, setStyleShotKey] = useState("");
  const [unit, setUnit] = useState("m");
  const [poses, setPoses] = useState<Record<string, string>>({});
  const [excluded, setExcluded] = useState<string[]>([]);
  const selected = board.shots.filter(shot => !excluded.includes(shot.key));
  const style = board.shots.find(shot => shot.key === styleShotKey)?.ref;
  const [deliveries, setDeliveries] = useState<ProductionDelivery[]>([]);
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [projectError, setProjectError] = useState("");
  const deliveryStatuses = deliveries.map(({ receipt }) => receipt.request_id + ":" + receipt.status).join(",");
  const hasShotLinks = deliveries.some(({ revision, receipt }) =>
    (!revisionOnly || revision === board.revision) && receipt.status === "done"
    && Array.isArray(receipt.details?.uses) && receipt.details.uses.some(use => use.ref));

  useEffect(() => onDeliveriesChanged(hasShotLinks), [deliveryStatuses, hasShotLinks, onDeliveriesChanged]);

  useEffect(() => {
    loadScript("uri-links");
    api.listProductionDeliveries(board.id).then(setDeliveries).catch(failure => setError(errorText(failure)));
  }, [board.id]);

  useEffect(() => {
    const waiting = deliveries.filter(item => item.receipt.status === "pending" && item.receipt.job_id);
    if (!waiting.length) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      const updated = await Promise.all(waiting.map(async item => {
        try {
          return await api.refreshProductionDelivery(board.id, item.receipt.request_id);
        } catch {
          return item.receipt;
        }
      }));
      if (active) setDeliveries(current => current.map(item => {
        const receipt = updated.find(reply => reply.request_id === item.receipt.request_id);
        return receipt && item.receipt.status === "pending" ? { ...item, receipt } : item;
      }));
    }, 1800);
    return () => { active = false; window.clearTimeout(timer); };
  }, [board.id, deliveries]);

  async function loadProjects(app: "atlas" | "vitruvius") {
    setProjectError("");
    try {
      const result = await api.listProductionProjects(app);
      if (app === "atlas") {
        setProjects(result);
        const source = result.find(project => project.ref.uri === board.source_project?.uri);
        if (source) setProjectUri(current => current || source.ref.uri);
      } else setDesigns(result);
    } catch {
      setProjectError(es ? "No se han podido cargar los proyectos." : "Could not load projects.");
    }
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const project = projects?.find(entry => entry.ref.uri === projectUri);
    const design = designs?.find(entry => entry.ref.uri === designUri);
    if (!project?.scope || (target === "vitruvius" && !design)) return;
    setPending(true);
    setError("");
    try {
      await api.sendProduction(board.id, {
        target, project: project.ref, scope: project.scope, revision: board.revision,
        ...(target !== "atlas" && selected.length !== board.shots.length && { shot_keys: selected.map(shot => shot.key) }),
        ...(target === "prospero" && { frame_rate: Number(frameRate), style }),
        ...(target === "vitruvius" && { design_project: design?.ref }),
        ...(target === "seurat" && { unit, poses: selected.map(shot => poses[shot.key]?.trim() || shot.name) }),
      });
      setDeliveries(await api.listProductionDeliveries(board.id));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPending(false);
    }
  }

  async function refresh(requestId: string, retry = false) {
    setError("");
    setChecking(requestId);
    try {
      const receipt = await (retry ? api.retryProductionDelivery : api.refreshProductionDelivery)(board.id, requestId);
      setDeliveries(current => current.map(item => item.receipt.request_id === requestId ? { ...item, receipt } : item));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setChecking(null);
    }
  }

  async function sendCurrentRevision(requestId: string) {
    setChecking(requestId);
    setError("");
    try {
      await api.resendProductionDelivery(board.id, requestId, board.revision);
      setDeliveries(await api.listProductionDeliveries(board.id));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setChecking(null);
    }
  }

  const visible = revisionOnly ? deliveries.filter(item => item.revision === board.revision) : deliveries;

  const currentShots = new Map(board.shots.map(shot => [shot.key, shot.source]));

  return <section className="production-handoffs">
    {board.shots.length > 0 && <button className="h-btn" type="button" onClick={() => {
      setDelivering(!delivering);
      if (!delivering && !projects) void loadProjects("atlas");
    }} aria-expanded={delivering}>
      {es ? "Enviar a la familia" : "Send to family"}
    </button>}
    {delivering && board.shots.length > 0 && <form className="production-send__form" onSubmit={send}>
      <label>{es ? "Destino" : "Destination"}
        <select className="h-sel" value={target} onChange={event => {
          const value = event.target.value as ProductionTarget;
          setTarget(value);
          if (value === "vitruvius" && !designs) void loadProjects("vitruvius");
        }}>
          {Object.entries(PRODUCTION_APP_NAMES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <label>{es ? "Proyecto de Atlas" : "Atlas project"}
        <select className="h-sel" value={projectUri} onChange={event => setProjectUri(event.target.value)} required>
          <option value="">{projects ? (es ? "Seleccionar proyecto" : "Select project") : t.loading}</option>
          {projects?.map(item => <option key={item.ref.uri} value={item.ref.uri}>{item.name}</option>)}
        </select>
      </label>
      {target === "prospero" && <>
        <label>{es ? "Fotogramas por segundo" : "Frames per second"}
          <input className="h-campo" type="number" step="any" min="1" required
            value={frameRate} onChange={event => setFrameRate(event.target.value)} />
        </label>
        <label className="production-send__style">{es ? "Estilo de referencia" : "Style reference"}
          <select className="h-sel" value={style ? styleShotKey : ""} onChange={event => setStyleShotKey(event.target.value)}>
            <option value="">{es ? "Sin referencia de estilo" : "No style reference"}</option>
            {board.shots.map((shot, index) => <option value={shot.key} key={shot.key}>
              {index + 1}. {shot.caption || shot.name}
            </option>)}
          </select>
        </label>
      </>}
      {target === "vitruvius" && <label>{es ? "Proyecto de Vitruvius" : "Vitruvius project"}
        <select className="h-sel" value={designUri} onChange={event => setDesignUri(event.target.value)} required>
          <option value="">{designs ? (es ? "Seleccionar proyecto" : "Select project") : t.loading}</option>
          {designs?.map(item => <option key={item.ref.uri} value={item.ref.uri}>{item.name}</option>)}
        </select>
      </label>}
      {target === "atlas" && <p className="muted">{es ? "Se guardará el ZIP de la revisión completa." : "The ZIP includes the whole revision."}</p>}
      {target !== "atlas" && board.shots.length > 1 && <details className="production-send__selection">
        <summary>{es ? "Tomas del envío" : "Shots to send"} ({selected.length}/{board.shots.length})</summary>
        {board.shots.map((shot, index) => <label className="production-shot-option" key={shot.key}>
          <input type="checkbox" className="h-cas" checked={!excluded.includes(shot.key)} disabled={pending}
            onChange={event => {
              const checked = event.target.checked;
              setExcluded(current => checked ? current.filter(key => key !== shot.key) : [...current, shot.key]);
            }} />
          <img src={shot.preview_url} alt="" loading="lazy" />
          <span>{index + 1}. {shot.name}</span>
        </label>)}
      </details>}
      {target === "seurat" && <>
        <label>{es ? "Unidad" : "Unit"}
          <select className="h-sel" value={unit} onChange={event => setUnit(event.target.value)}>
            <option>mm</option><option>cm</option><option>m</option>
          </select>
        </label>
        {selected.map((shot, index) => <label key={shot.key}>Pose {index + 1}
          <input className="h-campo" value={poses[shot.key] ?? shot.name}
            onChange={event => setPoses(current => ({ ...current, [shot.key]: event.target.value }))} />
        </label>)}
      </>}
      {projectError && <p className="error-text" role="alert">{projectError} <button type="button" className="h-btn"
        onClick={() => void loadProjects(!projects ? "atlas" : "vitruvius")}>{t.albums_search_retry}</button></p>}
      <button className="h-btn h-btn-1" type="submit"
        disabled={pending || (target !== "atlas" && !selected.length) || !projectUri || (target === "vitruvius" && !designUri)}>
        {pending ? t.loading : target === "atlas" ? (es ? "Guardar paquete en Atlas" : "Save package to Atlas")
          : selected.length === board.shots.length ? (es ? "Enviar tablero" : "Send board")
          : (es ? "Enviar selección" : "Send selection")}
      </button>
    </form>}
    {error && <p className="error-text" role="alert">{error}</p>}
    {visible.length > 0 && <section>
      <h3>{es ? "Entregas" : "Deliveries"}</h3>
      <ul className="production-receipts">
        {visible.map(({ target: destination, receipt, revision, shots, has_settings: hasSettings, style: sentStyle }) => {
          const uses = Array.isArray(receipt.details?.uses) ? receipt.details.uses : [];
          const byKey = new Map(uses.flatMap(use => use.key ? [[use.key, use] as const] : []));
          const byPosition = new Map(uses.flatMap(use => use.position === undefined ? [] : [[use.position, use] as const]));
          const sent = shots.map(used => {
            const current = currentShots.get(used.key);
            const replaced = current && (current.uri !== used.source.uri || current.revision !== used.source.revision);
            const status = !current ? (es ? "Toma retirada" : "Shot removed")
              : replaced ? (es ? "Foto sustituida" : "Photo replaced") : "";
            return { used, status, actual: byKey.get(used.key) ?? byPosition.get(used.position) };
          });
          return <li key={receipt.request_id}>
            <strong>{PRODUCTION_APP_NAMES[destination]}</strong>
            {sentStyle && <p className="production-receipts__style">
              {destinationLink(sentStyle, es ? "Abrir referencia de estilo" : "Open style reference", es)}
            </p>}
            {receipt.status === "done" && receipt.result && <div>
              <div className="toolbar">
                {destinationLink(receipt.result, destination === "atlas" ? (es ? "Abrir archivo" : "Open file")
                  : (es ? "Abrir entrega" : "Open delivery"), es)}
                <a href={productionBoardPath(board.id, revision, undefined, returnQuery)}>{es ? "Ver revisión enviada" : "View sent revision"}</a>
              </div>
              {!revisionOnly && revision !== board.revision && hasSettings && !!board.shots.length &&
                <button className="h-btn h-btn-0 h-btn-s production-receipts__resend" type="button" disabled={checking !== null}
                  onClick={() => void sendCurrentRevision(receipt.request_id)}>
                  {checking === receipt.request_id ? t.loading
                    : (es ? "Enviar revisión actual al mismo destino" : "Send current revision to the same destination")}
                </button>}
              {!!sent.length && <details className="production-uses" open={sent.some(shot => shot.status) || undefined}>
                <summary>{es ? "Dónde se usó" : "Where it was used"} ({sent.length})</summary>
                <ol>
                  {sent.map(({ used, status, actual }) => {
                    const kind = destination === "vitruvius" ? (es ? "Lámina" : "Sheet")
                      : destination === "seurat" ? "Pose" : destination === "atlas" ? (es ? "Archivo" : "File")
                      : (es ? "Plano" : "Shot");
                    const position = destination === "seurat" && used.pose ? used.pose : used.position;
                    const label = actual?.label ?? kind + " " + position;
                    return <li key={used.key}>
                      {actual?.ref ? destinationLink(actual.ref, label, es) : label}, {used.name}
                      {status && <span className="muted">, {status}</span>}
                      <div><a href={productionBoardPath(board.id, used.ref.revision, used.key, returnQuery)}>{es ? "Ver toma enviada" : "View sent shot"}</a></div>
                    </li>;
                  })}
                </ol>
              </details>}
            </div>}
            {receipt.status === "failed" && <p className="error-text" role="alert">
              {es ? "No se ha podido completar la entrega." : "Could not complete the delivery."} {receipt.code}
            </p>}
            {receipt.status === "pending" && <p role="status">{es ? "Entrega pendiente" : "Delivery pending"}</p>}
            {receipt.status !== "done" && <div className="toolbar">
              <button className="h-btn" type="button" disabled={checking !== null} onClick={() => void refresh(receipt.request_id)}>
                {checking === receipt.request_id ? t.loading : (es ? "Consultar entrega" : "Check delivery")}
              </button>
              {hasSettings && receipt.retryable !== false &&
                <button className="h-btn" type="button" disabled={checking !== null} onClick={() => void refresh(receipt.request_id, true)}>
                  {es ? "Reintentar entrega" : "Retry delivery"}
                </button>}
            </div>}
          </li>;
        })}
      </ul>
    </section>}
  </section>;
}
