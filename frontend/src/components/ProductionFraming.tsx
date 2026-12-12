import { useRef, useState, type PointerEvent } from "react";
import { api, errorText } from "../api";
import type { FrameFormat, FramePlacement, FrameReport, ProductionBoard, ProductionShot } from "../types";
import "./production-framing.css";

function point(event: PointerEvent<HTMLDivElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  const bounded = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
  return [bounded((event.clientX - box.left) / box.width), bounded((event.clientY - box.top) / box.height)];
}

export default function ProductionFraming({ boardId, shot, es, onSaved }: {
  boardId: string; shot: ProductionShot; es: boolean; onSaved: (board: ProductionBoard) => void;
}) {
  const [subject, setSubject] = useState(shot.framing?.subject ?? [.25, .25, .75, .75]);
  const [placement, setPlacement] = useState<FramePlacement>(shot.framing?.placement ?? "subject");
  const [report, setReport] = useState<FrameReport | null>(null);
  const [pending, setPending] = useState(false);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState("");
  const start = useRef<number[] | null>(null);
  const [left, top, right, bottom] = subject;
  const valid = left < right && top < bottom && subject.every(n => n >= 0 && n <= 1);
  const photo = shot.preview_url + "&full=true";
  const labels = es ? ["Izquierda", "Arriba", "Derecha", "Abajo"] : ["Left", "Top", "Right", "Bottom"];

  function mark(values: number[]) {
    setReport(null);
    setError("");
    setSubject(values);
  }
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!start.current || pending) return;
    const [x0, y0] = start.current;
    const [x, y] = point(event);
    mark([Math.min(x0, x), Math.min(y0, y), Math.max(x0, x), Math.max(y0, y)]);
  }
  async function submit(format?: FrameFormat | "original") {
    setPending(true);
    setError("");
    try {
      if (format) onSaved(await api.setShotFrame(boardId, shot.key, shot.ref.revision, format, subject, placement));
      else setReport(await api.compareFrames(boardId, shot.key, shot.ref.revision, subject));
    } catch (failure) {
      setError(errorText(failure));
    } finally { setPending(false); }
  }
  function loss(value: number) {
    return new Intl.NumberFormat(es ? "es" : "en", { maximumFractionDigits: 2 }).format(value) + "%";
  }

  return <details className="production-framing" onToggle={e => setOpened(e.currentTarget.open)}>
    <summary>{es ? "Comparar encuadres" : "Compare frames"}{shot.framing && " · " + shot.framing.format}</summary>
    {opened && <>
      <div className="framing-editor">
        <div className="framing-source" onPointerDown={event => {
          if (pending || !event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          start.current = point(event);
        }} onPointerMove={drag} onPointerUp={event => { drag(event); start.current = null; }}
          onPointerCancel={() => { start.current = null; }}>
          <img src={photo} alt={shot.name} draggable={false} />
          {valid && <span style={{ left: left * 100 + "%", top: top * 100 + "%",
            width: (right - left) * 100 + "%", height: (bottom - top) * 100 + "%" }} />}
        </div>
        <div>
          <p>{es ? "Arrastra sobre la foto para marcar el motivo o ajusta los límites en porcentaje."
            : "Drag on the photo to mark the subject or adjust the edges as percentages."}</p>
          <div className="framing-limits">
            {labels.map((label, index) => <label key={label}>{label} (%)
              <input className="input" type="number" step="0.1" min="0" max="100" disabled={pending}
                value={Number((subject[index] * 100).toFixed(2))}
                onChange={e => mark(subject.map((v, i) => i === index ? Number(e.target.value) / 100 : v))} />
            </label>)}
          </div>
          {!valid && <p role="alert">{es ? "Marca un rectángulo dentro de la foto." : "Mark a rectangle inside the photo."}</p>}
          <div className="toolbar">
            <button type="button" className="btn" disabled={!valid || pending} onClick={() => void submit()}>
              {es ? "Comparar formatos" : "Compare formats"}
            </button>
            {shot.framing && <button type="button" className="btn" disabled={pending} onClick={() => void submit("original")}>
              {es ? "Quitar recorte" : "Remove crop"}
            </button>}
          </div>
        </div>
      </div>
      {report && <>
        <div className="toolbar">
          <button type="button" className="btn" aria-pressed={placement === "center"} onClick={() => setPlacement("center")}>
            {es ? "Centrar foto" : "Center photo"}
          </button>
          <button type="button" className="btn" aria-pressed={placement === "subject"} onClick={() => setPlacement("subject")}>
            {es ? "Proteger motivo" : "Protect subject"}
          </button>
        </div>
        {!report.choices.length && <p>{es ? "Imagen demasiado pequeña." : "Image too small."}</p>}
        <div className="framing-choices" aria-live="polite">
          {report.choices.map(choice => {
            const crop = choice[placement];
            const [x, y, x1, y1] = crop.box;
            return <div key={choice.format}>
              <svg viewBox={[x, y, x1 - x, y1 - y].join(" ")} aria-label={choice.format} role="img">
                <svg x={x} y={y} width={x1 - x} height={y1 - y}>
                  <image href={photo} x={-x} y={-y} width={report.size[0]} height={report.size[1]} preserveAspectRatio="none" />
                </svg>
              </svg>
              <strong>{choice.format} · {x1 - x} × {y1 - y}</strong>
              <span className={crop.clipped ? "framing-loss" : ""}>{crop.clipped
                ? (es ? "Se pierde " : "Cropped out ") + (crop.lost_pct ? loss(crop.lost_pct) : "< " + loss(.01))
                : es ? "Motivo completo" : "Subject intact"}</span>
              <small className="muted">{placement === "subject"
                ? (es ? "Al centrar " : "Centered loss ") + loss(choice.center.lost_pct)
                : (es ? "Al proteger " : "Adjusted loss ") + loss(choice.subject.lost_pct)}</small>
              <button type="button" className="btn" disabled={pending} onClick={() => void submit(choice.format)}>
                {es ? "Guardar " : "Save "}{choice.format}
              </button>
            </div>;
          })}
        </div>
        <p className="muted">{es ? "La revisión incluye el recorte en la vista previa y el ZIP. Los envíos siguen usando el original."
          : "The revision includes the crop in the preview and ZIP. Deliveries still use the original."}</p>
      </>}
      {error && <p role="alert" className="error-text">{error}</p>}
    </>}
  </details>;
}
