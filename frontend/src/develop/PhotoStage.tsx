import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { api, fileName } from "../api";
import type { Photo } from "../types";
import CropFrame from "./CropFrame";
import { DevelopEngine } from "./engine";
import type { Crop, Recipe } from "./recipe";

const MAX_ZOOM = 8;

export interface StageView { zoom: number; x: number; y: number }
export const FIT: StageView = { zoom: 1, x: 0, y: 0 };

/** The open photo, developed while its settings move. Without a graphics card it shows what the server developed. */
export default function PhotoStage({ photo, recipe, ready, original, split, onSplit, cropping, ratio, onCrop, view, onView, onPainted, onMissing, es }: {
  photo: Photo;
  recipe: Recipe;
  ready: boolean;
  original: boolean;
  split: number | null;
  onSplit: (at: number) => void;
  cropping: boolean;
  ratio: number | null;
  onCrop: (crop: Crop, done: boolean) => void;
  view: StageView;
  onView: (view: StageView) => void;
  onPainted: (engine: DevelopEngine) => void;
  onMissing: () => void;
  es: boolean;
}) {
  const area = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<DevelopEngine | null>(null);
  const [plain, setPlain] = useState(false); // no graphics card, or a frame of a video: pictures made by the server
  const [loaded, setLoaded] = useState("");
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const drag = useRef<{ x: number; y: number; from: StageView } | null>(null);
  const still = !photo.video_id;
  const big = view.zoom > 1.6;
  const source = `${api.previewUrl(photo.id, big ? 4096 : 1600)}&original=1${recipe.orientation ? `&orientation=${recipe.orientation}` : ""}`;
  const at = `${photo.id}|${recipe.orientation ?? ""}`;

  useLayoutEffect(() => {
    const node = area.current!;
    const measure = () => setRoom({ w: node.clientWidth, h: node.clientHeight });
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    measure();
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (!still || plain || !canvas.current) return;
    try { engine.current = new DevelopEngine(canvas.current); } catch { setPlain(true); }
    return () => { engine.current?.dispose(); engine.current = null; setLoaded(""); };
  }, [still, plain]);

  useEffect(() => {
    if (!still || plain || !ready) return;
    let current = true;
    const image = new Image();
    image.onload = () => { if (current && engine.current) { engine.current.load(image); setLoaded(`${at}|${source}`); } };
    image.onerror = () => { if (current) onMissing(); };
    image.src = source;
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still, plain, ready, source, at]);

  const shown = loaded.startsWith(`${at}|`);
  const pad = room.w < 600 ? 8 : 24;
  const [w, h] = shown && engine.current ? engine.current.shape(recipe, cropping) : [photo.width || 3, photo.height || 2];
  const fit = Math.min((room.w - 2 * pad) / w, (room.h - 2 * pad) / h, shown ? 2.5 : Infinity);
  const size = { width: Math.max(1, Math.round(w * fit * view.zoom)), height: Math.max(1, Math.round(h * fit * view.zoom)) };

  useEffect(() => {
    if (!shown || !engine.current || !room.w) return;
    engine.current.paint({ recipe, whole: cropping, original: original && !cropping, split: split ?? 0, longest: Math.max(size.width, size.height) * Math.min(devicePixelRatio, 2) });
    onPainted(engine.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, loaded, recipe, cropping, original, split, size.width, size.height]);

  // wheel and trackpad pinch, towards the pointer
  const latest = useRef({ view, onView });
  latest.current = { view, onView };
  useEffect(() => {
    const node = area.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const { view: now, onView: tell } = latest.current;
      const zoom = Math.min(MAX_ZOOM, Math.max(1, now.zoom * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015))));
      if (zoom === 1) { tell(FIT); return; }
      const box = node.getBoundingClientRect(), px = event.clientX - box.left - box.width / 2, py = event.clientY - box.top - box.height / 2, k = zoom / now.zoom;
      tell({ zoom, x: px - (px - now.x) * k, y: py - (py - now.y) * k });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, []);

  function down(event: PointerEvent) {
    if (cropping || view.zoom <= 1 || (event.target as Element).closest("button, .partidor")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, from: view };
  }
  function move(event: PointerEvent) {
    if (drag.current) onView({ ...view, x: drag.current.from.x + event.clientX - drag.current.x, y: drag.current.from.y + event.clientY - drag.current.y });
  }
  function slide(event: PointerEvent<HTMLElement>) {
    if (!(event.buttons & 1)) return;
    const box = event.currentTarget.parentElement!.getBoundingClientRect();
    onSplit(Math.min(0.98, Math.max(0.02, (event.clientX - box.left) / box.width)));
  }

  const place: CSSProperties = { width: size.width, height: size.height, transform: `translate(${view.x}px, ${view.y}px)` };
  return <div ref={area} className={`escena${view.zoom > 1 ? " cerca" : ""}`} data-look="content" onPointerDown={down} onPointerMove={move}
    onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
    onDoubleClick={event => { if (!cropping && !(event.target as Element).closest("button")) onView(view.zoom > 1 ? FIT : { zoom: 2.5, x: 0, y: 0 }); }}>
    <div className="lienzo" style={place}>
      {!shown && <img src={photo.thumbnail_url} alt="" draggable={false} />}
      {still && !plain && <canvas ref={canvas} hidden={!shown} role="img" aria-label={fileName(photo.path)} />}
      {(!still || plain) && <img key={`${photo.id}${photo.thumbnail_url}`} src={`${api.previewUrl(photo.id)}${original ? "&original=1" : ""}&v=${encodeURIComponent(photo.thumbnail_url)}`} alt={fileName(photo.path)} draggable={false} onError={onMissing} />}
      {shown && split !== null && !cropping && <div className="partidor" style={{ left: `${split * 100}%` }} role="slider" tabIndex={0} aria-label={es ? "Antes y después" : "Before and after"} aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={Math.round(split * 100)} onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)} onPointerMove={slide}
        onKeyDown={event => { const by = event.key === "ArrowLeft" ? -0.02 : event.key === "ArrowRight" ? 0.02 : 0; if (by) { event.preventDefault(); event.stopPropagation(); onSplit(Math.min(0.98, Math.max(0.02, split + by))); } }}>
        <span>{es ? "Antes" : "Before"}</span><span>{es ? "Después" : "After"}</span></div>}
      {shown && cropping && engine.current && <CropFrame crop={recipe.crop} ratio={ratio && ratio * (engine.current.height / engine.current.width)} onChange={onCrop} es={es} />}
    </div>
  </div>;
}
