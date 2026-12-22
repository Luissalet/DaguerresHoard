import { useRef, type PointerEvent } from "react";
import { WHOLE_FRAME, type Crop } from "./recipe";

type Grip = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const GRIPS: Grip[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const SMALLEST = 0.05;
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** The largest frame of a proportion (width over height, in fractions of the picture) around the middle of another. */
export function framed(crop: Crop, ratio: number): Crop {
  const cx = (crop.left + crop.right) / 2, cy = (crop.top + crop.bottom) / 2;
  let w = crop.right - crop.left, h = crop.bottom - crop.top;
  const area = w * h;
  w = Math.sqrt(area * ratio); h = w / ratio;
  const shrink = Math.min(1, 1 / w, 1 / h);
  w *= shrink; h *= shrink;
  const left = clamp(cx - w / 2, 0, 1 - w), top = clamp(cy - h / 2, 0, 1 - h);
  return { ...crop, left, top, right: left + w, bottom: top + h };
}

function dragged(from: Crop, grip: Grip, dx: number, dy: number, ratio: number | null): Crop {
  let { left, top, right, bottom } = from;
  if (grip === "move") {
    const x = clamp(dx, -left, 1 - right), y = clamp(dy, -top, 1 - bottom);
    return { ...from, left: left + x, right: right + x, top: top + y, bottom: bottom + y };
  }
  if (grip.includes("w")) left = clamp(left + dx, 0, right - SMALLEST);
  if (grip.includes("e")) right = clamp(right + dx, left + SMALLEST, 1);
  if (grip.includes("n")) top = clamp(top + dy, 0, bottom - SMALLEST);
  if (grip.includes("s")) bottom = clamp(bottom + dy, top + SMALLEST, 1);
  if (ratio) {
    if (grip === "n" || grip === "s") {
      const w = Math.min((bottom - top) * ratio, 1), middle = clamp((left + right) / 2, w / 2, 1 - w / 2);
      left = middle - w / 2; right = middle + w / 2;
      if (grip === "n") top = bottom - w / ratio; else bottom = top + w / ratio;
    } else {
      const room = grip.includes("n") ? bottom : grip === "e" || grip === "w" ? 1 : 1 - top;
      const w = Math.min(right - left, room * ratio), h = w / ratio;
      if (grip.includes("w")) left = right - w; else right = left + w;
      if (grip.includes("n")) top = bottom - h;
      else if (grip.includes("s")) bottom = top + h;
      else { const middle = clamp((top + bottom) / 2, h / 2, 1 - h / 2); top = middle - h / 2; bottom = middle + h / 2; }
    }
  }
  return { ...from, left, top, right, bottom };
}

export default function CropFrame({ crop = WHOLE_FRAME, ratio, onChange, es }: { crop?: Crop; ratio: number | null; onChange: (crop: Crop, done: boolean) => void; es: boolean }) {
  const start = useRef<{ x: number; y: number; w: number; h: number; from: Crop; grip: Grip } | null>(null);
  const down = (grip: Grip) => (event: PointerEvent<HTMLElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.closest(".recorte")!.parentElement!.getBoundingClientRect();
    start.current = { x: event.clientX, y: event.clientY, w: box.width, h: box.height, from: crop, grip };
  };
  const at = (event: PointerEvent) => {
    const s = start.current!;
    return dragged(s.from, s.grip, (event.clientX - s.x) / s.w, (event.clientY - s.y) / s.h, ratio);
  };
  const move = (event: PointerEvent) => { if (start.current) onChange(at(event), false); };
  const up = (event: PointerEvent) => { if (start.current) { onChange(at(event), true); start.current = null; } };
  const key = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 0.05 : 0.01, by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(dragged(crop, "move", by[0], by[1], null), true);
  };
  return <div className="recorte"><div className="marco" tabIndex={0} aria-label={es ? "Encuadre: arrástralo o muévelo con las flechas" : "Crop: drag it or move it with the arrows"} role="group" onKeyDown={key}
    style={{ left: `${crop.left * 100}%`, top: `${crop.top * 100}%`, width: `${(crop.right - crop.left) * 100}%`, height: `${(crop.bottom - crop.top) * 100}%` }}
    onPointerDown={down("move")} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
    {GRIPS.map(grip => <i key={grip} className={`asa ${grip}`} onPointerDown={down(grip)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />)}
  </div></div>;
}
