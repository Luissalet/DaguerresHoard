import { useEffect, useState } from "react";
import { api, errorText, formatBytes } from "../api";
import Icon from "../icons";
import { loadBackend, missingReason, publishBackend, useBackend } from "../backendStatus";
import type { Dict } from "../i18n";
import type { BackendConfigInput, BackendStatus, LibraryStatus, ModelStatus, Root } from "../types";

interface Props {
  t: Dict;
  status: LibraryStatus | null;
  onChanged: () => void;
}

function BackendPanel({ t }: { t: Dict }) {
  const backend = useBackend();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [faustusUrl, setFaustusUrl] = useState("");
  const [faustusToken, setFaustusToken] = useState("");
  const [visionUrl, setVisionUrl] = useState("");
  const [visionModel, setVisionModel] = useState("");
  const [llmUrl, setLlmUrl] = useState("");
  const [llmModel, setLlmModel] = useState("");
  const [filled, setFilled] = useState(false);

  // Show what is already saved (never the token), so an override can be
  // edited or cleared by emptying its field.
  useEffect(() => {
    if (!backend || filled) return;
    setFaustusUrl(backend.overrides.faustus_url);
    setVisionUrl(backend.overrides.vision.url);
    setVisionModel(backend.overrides.vision.model);
    setLlmUrl(backend.overrides.llm.url);
    setLlmModel(backend.overrides.llm.model);
    setFilled(true);
  }, [backend, filled]);

  useEffect(() => {
    loadBackend(true).catch((e) => setError(errorText(e)));
  }, []);

  async function send(action: () => Promise<BackendStatus>, message?: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      publishBackend(await action());
      if (message) {
        setFlash(message);
        setTimeout(() => setFlash(null), 2500);
      }
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function saveOverrides(e: React.FormEvent) {
    e.preventDefault();
    // Every field is sent: an empty one clears that override. The token is
    // write-only, so it is only sent when something was typed.
    const body: BackendConfigInput = {
      faustus_url: faustusUrl,
      vision_url: visionUrl,
      vision_model: visionModel,
      llm_url: llmUrl,
      llm_model: llmModel,
    };
    if (faustusToken) body.faustus_token = faustusToken;
    void send(() => api.setBackendConfig(body), t.saved).then((ok) => {
      if (ok) setFaustusToken("");
    });
  }

  if (!backend) return null;

  const rows: { key: "vision" | "llm"; label: string; empty: string }[] = [
    { key: "vision", label: t.backend_row_vision, empty: t.no_vision_model},
    { key: "llm", label: t.backend_row_llm, empty: t.no_llm_model},
  ];

  return (
    <section className="seccion">
      <h3>{t.shared_models}</h3>
      <p className="nota">{t.shared_models_note}</p>
      {error && (
        <div className="h-aviso" data-t="mal" role="alert">
          <div>{error}</div>
        </div>
      )}
      {backend.config_error && (
        <div className="h-aviso" data-t="ojo">
          <div>{backend.config_error}</div>
        </div>
      )}
      {flash && <div className="h-aviso" data-t="bien" role="status">{flash}</div>}
      {rows.map((row) => {
        const res = backend[row.key];
        const ok = res.state === "resolved";
        return (
          <div className="backend-row" key={row.key} title={ok ? undefined : row.empty}>
            <div className="meta-row">
              <span className="k">
                {row.label}
              </span>
              <span className="v">
                <span className={ok ? "h-ins h-ins-ok" : "h-ins"}>
                  {ok ? t.backend_resolved : t.backend_unavailable}
                </span>
                {res.model ? `, ${res.model}` : ""}
              </span>
            </div>
            <p className="nota">{res.reason}</p>
          </div>
        );
      })}
      <div className="linea">
        <button className="h-btn h-btn-s" disabled={busy} onClick={() => send(() => api.recheckBackend())}>
          <Icon name="turn" /> {t.backend_recheck}
        </button>
      </div>

      <details><summary>{t.shared_models_other}</summary>
      <form className="formulario" onSubmit={saveOverrides}>
        <label>
          <span>{t.backend_faustus_url}</span>
          <input
            className="h-campo"
            placeholder="http://127.0.0.1:7000"
            value={faustusUrl}
            onChange={(e) => setFaustusUrl(e.target.value)}
          />
        </label>
        <label>
          <span>
            {t.backend_faustus_token} {backend.token_set && <span className="h-ins h-ins-ok">{t.backend_token_set}</span>}
          </span>
          <input
            className="h-campo"
            type="password"
            autoComplete="off"
            placeholder={t.backend_token_placeholder}
            value={faustusToken}
            onChange={(e) => setFaustusToken(e.target.value)}
          />
        </label>
        <label>
          <span>
            {t.backend_row_vision}, {t.backend_override_url}
          </span>
          <input className="h-campo" placeholder={backend.vision.url ?? ""} value={visionUrl} onChange={(e) => setVisionUrl(e.target.value)} />
        </label>
        <label>
          <span>
            {t.backend_row_vision}, {t.backend_override_model}
          </span>
          <input
            className="h-campo"
            placeholder={backend.vision.model ?? ""}
            value={visionModel}
            onChange={(e) => setVisionModel(e.target.value)}
          />
        </label>
        <label>
          <span>
            {t.backend_row_llm}, {t.backend_override_url}
          </span>
          <input className="h-campo" placeholder={backend.llm.url ?? ""} value={llmUrl} onChange={(e) => setLlmUrl(e.target.value)} />
        </label>
        <label>
          <span>
            {t.backend_row_llm}, {t.backend_override_model}
          </span>
          <input className="h-campo" placeholder={backend.llm.model ?? ""} value={llmModel} onChange={(e) => setLlmModel(e.target.value)} />
        </label>
        <div className="linea">
          <button className="h-btn h-btn-1" type="submit" disabled={busy}>
            {t.backend_save_overrides}
          </button>
          {backend.token_set && (
            <button
              className="h-btn"
              type="button"
              disabled={busy}
              onClick={() => send(() => api.setBackendConfig({ faustus_token: "" }), t.saved)}
            >
              {t.backend_forget_token}
            </button>
          )}
        </div>
      </form>
      </details>
    </section>
  );
}

function parseGlobs(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((g) => g.trim())
    .filter(Boolean);
}

export default function SettingsPage({ t, status, onChanged }: Props) {
  const [model, setModel] = useState<ModelStatus | null>(null);
  const [newPath, setNewPath] = useState("");
  const [newGlobs, setNewGlobs] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [ollamaUrl, setOllamaUrl] = useState("");
  const [ollamaModel, setOllamaModel] = useState("");
  const [ollamaMsg, setOllamaMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [translateSearch, setTranslateSearch] = useState<boolean | null>(null);
  const [xmpSidecars, setXmpSidecars] = useState<boolean | null>(null);
  const backend = useBackend();
  const noVision = missingReason(backend?.vision, t.no_vision_model);
  const noLlm = missingReason(backend?.llm, t.no_llm_model);

  useEffect(() => {
    if (status && !ollamaUrl && !ollamaModel) {
      setOllamaUrl(status.ollama.base_url);
      setOllamaModel(status.ollama.model);
    }
  }, [status, ollamaUrl, ollamaModel]);

  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        setTranslateSearch(s.translate_search);
        setXmpSidecars(s.xmp_sidecars);
      })
      .catch(() => {});
  }, []);

  const running = status?.recent_jobs.find((j) => j.status === "running");
  const lastIndex = status?.recent_jobs.find((j) => j.kind === "index" && j.status !== "running");

  useEffect(() => {
    api
      .modelStatus()
      .then(setModel)
      .catch(() => {});
  }, [running?.id, status?.embedder.name]);

  // keep polling while a job we care about runs (App polls the status too)
  useEffect(() => {
    if (!running) return;
    const id = setInterval(onChanged, 1500);
    return () => clearInterval(id);
  }, [running, onChanged]);

  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (done) {
        setFlash(done);
        setTimeout(() => setFlash(null), 2500);
      }
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function addFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!newPath.trim()) return;
    act(async () => {
      const root = await api.addRoot(newPath.trim(), parseGlobs(newGlobs));
      await api.startScan(root.id);
      setNewPath("");
      setNewGlobs("");
    }, t.job_started);
  }

  function saveGlobs(root: Root) {
    if (!editing) return;
    act(async () => {
      await api.updateRoot(root.id, parseGlobs(editing.text));
      setEditing(null);
    });
  }

  if (!status) return <p className="nota">{t.loading}</p>;

  return (
    <div className="ajustes">
      {error && (
        <div className="h-aviso" data-t="mal" role="alert">
          <div>{error}</div>
        </div>
      )}
      {flash && <div className="h-aviso" data-t="bien" role="status">{flash}</div>}

      <section className="seccion">
        <h3>{t.roots}</h3>
        {status.roots.length === 0 && <p className="nota">{t.empty_library_body}</p>}
        {status.roots.map((r) => (
          <div className="root-row" key={r.id}>
            <div className="root-main">
              <div className="path">{r.path}</div>
              <div className="nota">
                {t.photos_count(r.photo_count)}
                {!r.exists && <span className="h-ins h-ins-x">{t.folder_unreachable}</span>}
                {r.added_by === "agent" && <>, {t.by_assistant}</>}
              </div>
              {editing?.id === r.id ? (
                <div className="linea">
                  <input
                    className="h-campo"
                    value={editing.text}
                    placeholder={t.excluded_placeholder}
                    onChange={(e) => setEditing({ id: r.id, text: e.target.value })}
                  />
                  <button className="h-btn h-btn-s" onClick={() => saveGlobs(r)}>
                    {t.save}
                  </button>
                  <button className="h-btn h-btn-s" onClick={() => setEditing(null)}>
                    {t.cancel}
                  </button>
                </div>
              ) : (
                <div className="nota">
                  {t.excluded_globs}: {r.excluded_globs.length ? r.excluded_globs.join(", ") : "–"}{" "}
                  <button className="h-btn h-btn-0 h-btn-s" onClick={() => setEditing({ id: r.id, text: r.excluded_globs.join(", ") })}>
                    {t.edit}
                  </button>
                </div>
              )}
            </div>
            <div className="root-actions">
              <button className="h-btn h-btn-s" onClick={() => act(() => api.startScan(r.id), t.job_started)} disabled={busy}>
                <Icon name="turn" /> {t.scan_now}
              </button>
              {confirmRemove === r.id ? (
                <span className="linea">
                  {t.confirm_remove}
                  <button className="h-btn h-btn-s h-btn-x" onClick={() => act(() => api.removeRoot(r.id)).then(() => setConfirmRemove(null))}>
                    {t.yes_remove}
                  </button>
                  <button className="h-btn h-btn-s h-btn-0" onClick={() => setConfirmRemove(null)}>{t.cancel}</button>
                </span>
              ) : (
                <button className="h-btn h-btn-s h-btn-0" onClick={() => setConfirmRemove(r.id)}>
                  {t.remove}
                </button>
              )}
            </div>
          </div>
        ))}
        {running && (
          <div className="job-progress">
            <div className="h-prog" role="progressbar" aria-valuenow={Math.round(running.progress * 100)} style={{ "--v": running.progress } as React.CSSProperties} />
            <span className="nota">{running.message}</span>
          </div>
        )}
        {!running && lastIndex?.stats?.errors ? (
          <details className="nota job-errors">
            <summary>{t.job_errors(lastIndex.stats.errors)}</summary>
            <ul>
              {(lastIndex.stats.error_samples ?? []).map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </details>
        ) : null}
        {!status.heic_support && <p className="nota">{t.heic_missing}</p>}
        <form className="linea" onSubmit={addFolder}>
          <input
            className="h-campo"
            placeholder={t.folder_path_placeholder}
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
          />
          <input
            className="h-campo"
            placeholder={`${t.excluded_globs} (${t.excluded_placeholder})`}
            value={newGlobs}
            onChange={(e) => setNewGlobs(e.target.value)}
          />
          <button className="h-btn h-btn-1" type="submit" disabled={busy || !newPath.trim()}>
            <Icon name="plus" /> {t.add}
          </button>
        </form>
      </section>

      <BackendPanel t={t} />

      <section className="seccion">
        <h3>{t.model_status}</h3>
        <div className="meta-row">
          <span className="k">{t.model_active}</span>
          <span className="v">
            <span className={status.embedder.semantic ? "h-ins h-ins-ok" : "h-ins"}>
              {status.embedder.semantic ? t.model_semantic : t.model_fallback}
            </span>
          </span>
        </div>
        {status.embedder.stale_photos > 0 && !running && (
          <p className="nota">{t.stale_photos(status.embedder.stale_photos)}</p>
        )}
        {model?.clip_downloaded ? (
          <p className="nota">{t.model_downloaded(formatBytes(model.cache_bytes))}</p>
        ) : (
          <>
            <p className="nota">{t.model_note}</p>
            <button
              className="h-btn h-btn-1"
              disabled={busy || !!model?.downloading}
              onClick={() => act(() => api.downloadModel(), t.job_started)}
            >
              <Icon name="down" /> {model?.downloading ? t.model_downloading : t.model_download}
            </button>
          </>
        )}
      </section>

      <section className="seccion">
        <h3>{t.geocoder_status}</h3>
        <div className="meta-row">
          <span className="k">{t.geocoder_status}</span>
          <span className="v">
            {status.geocoder_source === "geonames-cities1000" ? t.geocoder_full : t.geocoder_bundled}
          </span>
        </div>
        {status.geocoder_source !== "geonames-cities1000" && (
          <>
            <p className="nota">{t.geocoder_note}</p>
            <button className="h-btn" disabled={busy} onClick={() => act(() => api.downloadGeocoder(), t.job_started)}>
              <Icon name="down" /> {t.download_geonames}
            </button>
          </>
        )}
      </section>

      <section className="seccion">
        <h3>{t.ollama_model}</h3>
        <div className="formulario">
          <label>
            <span>{t.ollama_url}</span>
            <input className="h-campo" value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} />
          </label>
          <label>
            <span>{t.ollama_model}</span>
            <input className="h-campo" value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)} />
          </label>
        </div>
        <div className="linea">
          <button
            className="h-btn h-btn-1"
            disabled={busy}
            onClick={() =>
              act(async () => {
                await api.setSettings({ ollama_base_url: ollamaUrl, ollama_model: ollamaModel });
                // These fields feed the vision capability; refresh its row.
                await loadBackend(true);
              }, t.saved)
            }
          >
            {t.save}
          </button>
          <button
            className="h-btn"
            onClick={async () => {
              setOllamaMsg(null);
              try {
                const r = await api.testOllama();
                setOllamaMsg({ ok: r.ok, text: r.ok ? t.connection_ok : `${t.connection_failed}: ${r.error ?? ""}` });
              } catch (e) {
                setOllamaMsg({ ok: false, text: errorText(e) });
              }
            }}
          >
            {t.test_connection}
          </button>
          {ollamaMsg && <span role="status" className={ollamaMsg.ok ? "h-ins h-ins-ok" : "h-ins h-ins-x"}>{ollamaMsg.text}</span>}
        </div>
        <p className="nota">{t.captions_note}</p>
        <button
          className="h-btn"
          disabled={busy || !!running || !!noVision}
          title={noVision ?? undefined}
          onClick={() => act(() => api.captionBatch(), t.job_started)}
        >
          {t.captions_batch}
        </button>
        {noVision && <p className="nota">{t.no_vision_model}</p>}
        {translateSearch !== null && (
          <label className="linea" title={noLlm ?? undefined}>
            <input
              type="checkbox"
              className="h-cas"
              disabled={!!noLlm}
              checked={translateSearch}
              onChange={(e) => {
                const next = e.target.checked;
                setTranslateSearch(next);
                act(() => api.setSettings({ translate_search: next }));
              }}
            />
            {t.translate_search_label}
          </label>
        )}
        {translateSearch !== null && noLlm && <p className="nota">{t.no_llm_model}</p>}
        {xmpSidecars !== null && (
          <>
            <label className="linea">
              <input
                type="checkbox"
              className="h-cas"
                checked={xmpSidecars}
                onChange={(e) => {
                  const next = e.target.checked;
                  setXmpSidecars(next);
                  act(() => api.setSettings({ xmp_sidecars: next }));
                }}
              />
              {t.settings_xmp_label}
            </label>
            <p className="nota">{t.settings_xmp_hint}</p>
          </>
        )}
      </section>
    </div>
  );
}
