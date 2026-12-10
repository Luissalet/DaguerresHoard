import { useState } from "react";
import { api, errorText } from "../api";
import { dict, type Dict } from "../i18n";
import type { ProductionBoard, ProductionComparison, ProductionShotVersion } from "../types";
import { productionBoardPath } from "./family-links";

const labels = {
  es: { added: "Añadida", removed: "Retirada", moved: "Cambio de orden", photo: "Foto sustituida",
    caption: "Cambio de pie", duration: "Cambio de duración", origin: "Cambio de origen" },
  en: { added: "Added", removed: "Removed", moved: "Order changed", photo: "Photo replaced",
    caption: "Caption changed", duration: "Duration changed", origin: "Source changed" },
};

function ShotVersion({ boardId, shot, label, lang, returnQuery }: {
  boardId: string; shot: ProductionShotVersion; label: string; lang: "es" | "en"; returnQuery: string;
}) {
  return <figure>
    <img src={shot.preview_url} alt="" loading="lazy" />
    <figcaption>
      <a href={productionBoardPath(boardId, shot.ref.revision, shot.key, returnQuery)}>{label} · {shot.position}. {shot.name}</a>
      {shot.caption && <p>{shot.caption}</p>}
      <span className="muted">{new Intl.NumberFormat(lang).format(shot.duration_ms / 1000)} s</span>
    </figcaption>
  </figure>;
}

export default function ProductionRevisionComparison({ board, t, returnQuery }: {
  board: ProductionBoard; t: Dict; returnQuery: string;
}) {
  const lang = t === dict.es ? "es" : "en";
  const es = lang === "es";
  const [comparison, setComparison] = useState<ProductionComparison | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      setComparison(await api.compareProduction(board.id, board.revision));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoading(false);
    }
  }

  return <details className="selection-album production-comparison" onToggle={event => {
    if (event.currentTarget.open && !loading) void load();
  }}>
    <summary>{es ? "Comparar con el tablero actual" : "Compare with current board"}</summary>
    {loading && <p className="muted" role="status">{t.loading}</p>}
    {error && <p className="error-text" role="alert">{error}{" "}
      <button className="btn" type="button" onClick={() => void load()}>{t.albums_search_retry}</button>
    </p>}
    {!loading && !error && comparison?.changes.length === 0 &&
      <p className="muted" role="status">{es ? "Las tomas coinciden con el tablero actual." : "The shots match the current board."}</p>}
    {!loading && !error && !!comparison?.changes.length && <ul>
      {comparison.changes.map(change => <li key={change.key}>
        <strong>{change.kinds.map(kind => labels[lang][kind]).join(" · ")}</strong>
        <div className="production-comparison__versions">
          {change.before && <ShotVersion boardId={board.id} shot={change.before} label={es ? "Antes" : "Before"} lang={lang} returnQuery={returnQuery} />}
          {change.after && <ShotVersion boardId={board.id} shot={change.after} label={es ? "Ahora" : "After"} lang={lang} returnQuery={returnQuery} />}
        </div>
      </li>)}
    </ul>}
  </details>;
}
