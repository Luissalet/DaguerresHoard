import { useEffect, useState } from "react";
import { api, errorText, fileName, formatBytes, parentFolder } from "../api";
import Lightbox from "../components/Lightbox";
import { useCopilotRefresh } from "../copilot-hooks";
import type { Dict } from "../i18n";
import type { DuplicatesResult, Photo } from "../types";

interface Props {
  t: Dict;
  platformIsWindows: boolean;
}

export default function DuplicatesPage({ t, platformIsWindows }: Props) {
  const [kind, setKind] = useState<"exact" | "near">("exact");
  const [data, setData] = useState<DuplicatesResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedGroup, setCopiedGroup] = useState<number | null>(null);
  const [open, setOpen] = useState<{ photos: Photo[]; index: number } | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api
      .duplicates(kind, 50)
      .then(setData)
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [kind]);

  // The assistant finished a turn: re-read the groups in place (not while a photo is open over them).
  useCopilotRefresh(() => {
    if (open) return;
    api
      .duplicates(kind, 50)
      .then((r) => setData(r))
      .catch(() => {});
  });

  function copyPaths(photos: Photo[], keeperId: string, idx: number) {
    // A2 (live report): copying every path (keeper included) meant pasting
    // the list into a delete command also deleted the copy to keep.
    const text = photos
      .filter((p) => p.id !== keeperId)
      .map((p) => p.path)
      .join("\n");
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedGroup(idx);
    setTimeout(() => setCopiedGroup(null), 1500);
  }

  const groups = data?.groups ?? [];

  return (
    <div>
      <div className="cabeza">
        <div className="h-seg" role="group" aria-label={t.nav_duplicates}>
          <button type="button" aria-pressed={kind === "exact"} onClick={() => setKind("exact")}>{t.exact_duplicates}</button>
          <button type="button" aria-pressed={kind === "near"} onClick={() => setKind("near")}>{t.near_duplicates}</button>
        </div>
        {data && data.total_groups > 0 && <span className="nota">{(kind === "near" ? t.dup_summary_near : t.dup_summary)(data.total_groups, formatBytes(data.reclaimable_bytes_total))}</span>}
      </div>

      {loading && <p className="nota aparte" role="status">{t.loading}</p>}
      {error && <p className="error-text aparte" role="alert">{error}</p>}
      {!loading && !error && groups.length === 0 && <div className="h-vacio"><b>{t.duplicates_none}</b></div>}

      {groups.map((g, idx) => <section className="copias" key={g.keeper_id}>
        <h3>{t.photos_count(g.photos.length)}<span>{(kind === "near" ? t.dup_group_reclaim_near : t.dup_group_reclaim)(formatBytes(g.reclaimable_bytes))}</span>
          <button className="h-btn h-btn-0 h-btn-s" type="button" onClick={() => copyPaths(g.photos, g.keeper_id, idx)}>{copiedGroup === idx ? t.copied : t.copy_paths}</button></h3>
        <div className="h-cosas" data-look="content">{g.photos.map((p, i) => <div key={p.id} className="h-cosa copia" data-hoard-thing={`hoard://daguerre/photo/${p.id}`} data-hoard-type="image" data-hoard-title={fileName(p.path)}>
          <button type="button" className="ver" onClick={() => setOpen({ photos: g.photos, index: i })} aria-label={fileName(p.path)}><img src={p.thumbnail_url} alt="" loading="lazy" /></button>
          <b title={p.path}>{fileName(p.path)}</b>
          <small title={p.path}>{[parentFolder(p.path), p.width && p.height ? `${p.width} × ${p.height}` : "", formatBytes(p.size)].filter(Boolean).join(", ")}</small>
          <small>{p.id === g.keeper_id && <span className="h-ins h-ins-ok">{t.keeper}</span>}
            {platformIsWindows && <button className="h-btn h-btn-0 h-btn-s" type="button" onClick={() => api.openInExplorer(p.id).catch(() => {})}>{t.open_folder}</button>}</small>
        </div>)}</div>
      </section>)}
      {open && (
        <Lightbox
          photos={open.photos}
          index={open.index}
          onClose={() => setOpen(null)}
          onIndexChange={(i) => setOpen({ photos: open.photos, index: i })}
          t={t}
          platformIsWindows={platformIsWindows}
        />
      )}
    </div>
  );
}
