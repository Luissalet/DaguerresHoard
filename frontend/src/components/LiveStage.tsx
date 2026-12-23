import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { api } from "../api";
import { dict, type Dict } from "../i18n";
import CropFrame from "./CropFrame";
import { DevelopEngine } from "./developEngine";
import { setLive, tryOut, type Live } from "./liveDevelop";
import { WHOLE_FRAME, type Crop } from "./recipe";

interface Props {
  id: string;
  recipe: Record<string, unknown>;
  live: Live;
  /** Show the photo as it was. */
  original: boolean;
  onReady: (ready: boolean) => void;
  t: Dict;
}

/** The photo developed on this device while a control moves, with the crop frame or the before and after line. */
export default function LiveStage({ id, recipe, live, original, onReady, t }: Props) {
  const es = t === dict.es;
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<DevelopEngine | null>(null);
  const [loaded, setLoaded] = useState("");
  const [failed, setFailed] = useState(false);
  const [split, setSplit] = useState(0.5);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const orientation = recipe.orientation as number | undefined;
  const source = `${api.previewUrl(id)}&original=true${orientation ? `&orientation=${orientation}` : ""}`;
  const shown = loaded === source;

  useLayoutEffect(() => {
    const node = area.current!;
    const measure = () => setRoom({ w: node.clientWidth, h: node.clientHeight });
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    measure();
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    try { engine.current = new DevelopEngine(canvas.current!); } catch { setFailed(true); }
    return () => { engine.current?.dispose(); engine.current = null; setLoaded(""); onReady(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let current = true;
    const image = new Image();
    image.onload = () => { if (current && engine.current) { engine.current.load(image); setLoaded(source); onReady(true); } };
    image.onerror = () => { if (current) setFailed(true); };
    image.src = source;
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  // room for the buttons above and the frame's handles
  const [w, h] = shown && engine.current ? engine.current.shape(recipe, live.cropping) : [3, 2];
  const narrow = room.w < 560;
  const fit = Math.max(0, Math.min((room.w - (narrow ? 24 : 120)) / w, (room.h - (narrow ? 112 : 96)) / h));
  const size = { width: Math.round(w * fit), height: Math.round(h * fit) };

  useEffect(() => {
    if (!shown || !engine.current || !size.width) return;
    engine.current.paint({
      recipe, whole: live.cropping, original: original && !live.cropping,
      split: live.compare && !live.cropping ? split : 0,
      longest: Math.max(size.width, size.height) * Math.min(devicePixelRatio, 2),
    });
  }, [shown, recipe, live.cropping, live.compare, original, split, size.width, size.height]);

  const within = (value: number) => Math.min(0.98, Math.max(0.02, value));
  function slide(event: PointerEvent<HTMLElement>) {
    if (!(event.buttons & 1)) return;
    const box = event.currentTarget.parentElement!.getBoundingClientRect();
    setSplit(within((event.clientX - box.left) / box.width));
  }
  const ratio = live.ratio && engine.current?.width ? live.ratio * (engine.current.height / engine.current.width) : null;

  return (
    <div ref={area} className="live-stage" data-live="" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {failed && <p className="error-text live-failed" role="alert">{es ? "Este navegador no puede enseñar el cambio en vivo; se ve al guardar." : "This browser cannot show the change live; save to see it."}</p>}
      <div className="live-picture" style={{ ...size, visibility: shown ? "visible" : "hidden" }}>
        <canvas ref={canvas} aria-label={es ? "Vista previa del revelado" : "Develop preview"} role="img" />
        {shown && live.compare && !live.cropping && !original && (
          <div className="split-line" style={{ left: `${split * 100}%` }} role="slider" tabIndex={0} aria-label={es ? "Antes y después" : "Before and after"}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(split * 100)}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={slide}
            onKeyDown={(e) => {
              const by = e.key === "ArrowLeft" ? -0.02 : e.key === "ArrowRight" ? 0.02 : 0;
              if (by) { e.preventDefault(); e.stopPropagation(); setSplit(within(split + by)); }
            }}>
            <span>{es ? "Antes" : "Before"}</span><span>{es ? "Después" : "After"}</span>
          </div>
        )}
        {shown && live.cropping && (
          <CropFrame crop={{ ...WHOLE_FRAME, ...(recipe.crop as Partial<Crop> | undefined) }} ratio={ratio} onChange={(crop) => tryOut({ crop })}
            label={es ? "Encuadre: arrástralo o muévelo con las flechas" : "Crop: drag it or move it with the arrows"} />
        )}
      </div>
      {failed && <button type="button" className="btn btn-sm" onClick={() => setLive({ compare: false, cropping: false })}>{t.cancel}</button>}
    </div>
  );
}
