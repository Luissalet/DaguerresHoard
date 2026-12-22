import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { dict, type Dict } from "../i18n";
import type { ProductionShot } from "../types";
import { formatProductionTime } from "./production-time";

export default function ProductionPreview({ shots, t, archived, onJump }: {
  shots: ProductionShot[];
  t: Dict;
  archived: boolean;
  onJump: (key: string) => void;
}) {
  const es = t === dict.es;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const remaining = useRef(shots[0]?.duration_ms ?? 0);
  const started = useRef<number | null>(null);
  const shot = shots[index];

  useEffect(() => {
    if (!playing || !shot) return;
    started.current = performance.now();
    const timer = window.setTimeout(() => {
      started.current = null;
      const next = shots[index + 1];
      if (next) {
        remaining.current = next.duration_ms;
        setIndex(index + 1);
      } else {
        setPlaying(false);
        setFinished(true);
      }
    }, remaining.current);
    return () => {
      window.clearTimeout(timer);
      started.current = null;
    };
  }, [index, playing, shot, shots]);

  function select(next: number) {
    remaining.current = shots[next].duration_ms;
    setFinished(false);
    setIndex(next);
  }

  function toggle() {
    if (playing) {
      if (started.current !== null) {
        remaining.current = Math.max(0, remaining.current - (performance.now() - started.current));
      }
      setPlaying(false);
    } else {
      if (finished) select(0);
      setPlaying(true);
    }
  }

  if (!shot) return null;
  return <section className="production-preview" aria-label={es ? "Previsualización del montaje" : "Storyboard preview"}>
    <figure>
      <img src={shot.preview_url} alt={shot.name} />
      <figcaption>{shot.caption || shot.name}</figcaption>
    </figure>
    <div className="toolbar">
      <button className="btn" type="button" disabled={index === 0} onClick={() => select(index - 1)}
        aria-label={es ? "Toma anterior" : "Previous shot"}><ChevronLeft size={16} aria-hidden /></button>
      <button className="btn" type="button" onClick={toggle}>
        {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
        {playing ? (es ? "Pausar montaje" : "Pause preview")
          : finished ? (es ? "Volver a reproducir" : "Play again") : (es ? "Reproducir montaje" : "Play preview")}
      </button>
      <button className="btn" type="button" disabled={index + 1 === shots.length} onClick={() => select(index + 1)}
        aria-label={es ? "Siguiente toma" : "Next shot"}><ChevronRight size={16} aria-hidden /></button>
      <span className="muted">{index + 1} / {shots.length} · {formatProductionTime(shot.duration_ms, t)}</span>
      <span className="muted production-preview__timing">
        {formatProductionTime(shot.start_ms, t)} – {formatProductionTime(shot.end_ms, t)}
      </span>
      <button className="btn" type="button" onClick={() => onJump(shot.key)}>
        {archived ? (es ? "Ver esta toma" : "View this shot") : (es ? "Editar esta toma" : "Edit this shot")}
      </button>
    </div>
  </section>;
}
