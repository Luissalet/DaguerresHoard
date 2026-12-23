import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { Crop } from "./recipe";

type Grip = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const GRIPS: Grip[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const SMALLEST = 0.05;
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** ``ratio`` is width over height in fractions of the picture. */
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

/** The crop drawn over the whole picture: drag it, or one of its corners and sides. Its parent is the picture's box. */
export default function CropFrame({ crop, ratio, onChange, label }: { crop: Crop; ratio: number | null; onChange: (crop: Crop) => void; label: string }) {
  const start = useRef<{ x: number; y: number; w: number; h: number; from: Crop; grip: Grip } | null>(null);
  const down = (grip: Grip) => (event: PointerEvent<HTMLElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.closest(".crop-box")!.parentElement!.getBoundingClientRect();
    start.current = { x: event.clientX, y: event.clientY, w: box.width, h: box.height, from: crop, grip };
  };
  const move = (event: PointerEvent) => {
    const s = start.current;
    if (s) onChange(dragged(s.from, s.grip, (event.clientX - s.x) / s.w, (event.clientY - s.y) / s.h, ratio));
  };
  const up = () => { start.current = null; };
  const key = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.05 : 0.01;
    const by = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(dragged(crop, "move", by[0], by[1], null));
  };
  return (
    <div className="crop-box">
      <div className="crop-frame" tabIndex={0} role="group" aria-label={label} onKeyDown={key}
        style={{ left: `${crop.left * 100}%`, top: `${crop.top * 100}%`, width: `${(crop.right - crop.left) * 100}%`, height: `${(crop.bottom - crop.top) * 100}%` }}
        onPointerDown={down("move")} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {GRIPS.map((grip) => <i key={grip} className={`crop-grip ${grip}`} data-grip={grip} onPointerDown={down(grip)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />)}
      </div>
    </div>
  );
}
