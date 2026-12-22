import type {
  Album,
  AlbumAddResult,
  AgentCall,
  BackendConfigInput,
  BackendStatus,
  FrameFormat,
  FramePlacement,
  FrameReport,
  DuplicatesResult,
  Job,
  LibraryStatus,
  ModelStatus,
  PhotoDetail,
  ExposureReport,
  PhotoEdits,
  PhotoListResult,
  ProductionBoard,
  ProductionBoardSummary,
  ProductionComparison,
  ProductionDelivery,
  ProductionPhotoUses,
  ProductionProject,
  ProductionRevision,
  ProductionReceipt,
  ProductionSendInput,
  ProductionShotDelivery,
  Root,
  SearchResult,
  TimelineResult,
  VideoDetail,
  VideoListResult,
} from "./types";

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!resp.ok) {
    let code = "error";
    let message = resp.statusText;
    try {
      const body = await resp.json();
      code = body.error ?? code;
      message = body.message ?? message;
    } catch {
      // not JSON: keep the status text
    }
    throw new ApiError(code, message);
  }
  return resp.json() as Promise<T>;
}

const post = <T>(path: string, body: unknown = {}) =>
  request<T>(path, { method: "POST", body: JSON.stringify(body) });

export type Params = Record<string, string | number | boolean | undefined>;

export interface CraftEngineStatus {
  engines: Record<string, { available: boolean; executable: string | null; capability: string }>;
}
export interface CraftArtifact {
  id: string;
  engine: string;
  output_url?: string;
  preview_url?: string;
  native_format?: string;
  original_modified?: boolean;
}

export interface ReferenceMatchResult {
  id: string;
  manifest_url: string;
  photos: { n: number; id: string; path: string; output_url: string }[];
  omitted: { id: string; reason: string }[];
}

export interface SelectionExportResult {
  id: string;
  title: string;
  requested: number;
  returned: number;
  complete: boolean;
  omitted: { id: string; requested_n: number; reason: string }[];
}

export interface VideoClipResult {
  id: string;
  video_id: string;
  source_name: string;
  requested: { start_s: number; end_s: number; duration_s: number };
  measured: { duration_s: number; width: number; height: number };
  format: { container: string; video_codec: string; audio_policy: string };
  bytes: number;
  video_url: string;
  manifest_url: string;
}

function qs(params: Params): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  return q.toString();
}

export interface ProductionPick {
  photo_id: string;
  rating: number;
  selected: boolean;
  reason: "unique" | "rating" | "quality" | "alternative" | "rejected" | "unmeasured" | "eligible" | "first";
  detail: number | null;
  clipped_pct: number | null;
}

export const api = {
  fileSelectionPdf: (ids: string[], title: string) =>
    post<{ ok: boolean; uri?: string; created?: boolean; pages: number; omitted: string[] }>(
      "/photos/api/photos/selection-pdf", { ids, title },
    ),
  exportSelection: (ids: string[], title: string) => post<SelectionExportResult>("/photos/api/photos/export", { ids, title }),
  matchReference: (reference_id: string, ids: string[], strength: number) => post<ReferenceMatchResult>("/photos/api/photos/match-reference", { reference_id, ids, strength }),
  developSuggestion: (id: string) =>
    request<{ recipe: Record<string, unknown> }>(`/photos/api/photos/${encodeURIComponent(id)}/develop-suggestion`).then(answer => answer.recipe),
  developMany: (photo_ids: string[], recipe: object) =>
    post<{ ok: boolean; updated: string[]; failed: string[] }>("/photos/api/photos/develop", { photo_ids, recipe }),
  photoPalette: (id: string) =>
    request<{ colors: { value: string; share: number; name: { es: string; en: string } }[] }>(`/photos/api/photos/${encodeURIComponent(id)}/palette`),
  renameProduction: (id: string, title: string) =>
    request<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify({ title }) }),
  productionVideo: (id: string, input: { revision?: string; captions: boolean; format: string }) =>
    post<{ path: string; video_url: string; duration_ms: number; bytes: number }>("/photos/api/production/" + encodeURIComponent(id) + "/video", input),
  craftStatus: () => request<CraftEngineStatus>("/photos/api/image-engine/status"),
  craftFromPhoto: (photo_id: string) => post<CraftArtifact>("/photos/api/image-engine/from-photo", { photo_id }),
  craftDevelop: (photo_id: string, exposure: number) => post<CraftArtifact>("/photos/api/image-engine/develop", { photo_id, exposure, output_format: "png" }),
  imageOpenEditor: (artifact_id: string, engine: string) => post<{ pid: number }>("/photos/api/image-engine/editor", { artifact_id, engine }),
  libraryStatus: () => request<LibraryStatus>("/photos/api/library"),
  places: () =>
    request<{
      countries: Record<string, { city: string; count: number; sample_thumbnail_url: string }[]>;
      approximate_count: number;
      note?: string;
    }>("/photos/api/places"),
  placeByKey: (key: string) =>
    request<{ key: string; city: string | null; region: string | null; country: string | null; label: string; open: string | null; count: number }>(
      `/photos/api/places/by-key/${encodeURIComponent(key)}`,
    ),
  photosAtPlace: (key: string, offset = 0) =>
    request<PhotoListResult & { place: { label: string } }>(
      `/photos/api/places/by-key/${encodeURIComponent(key)}/photos?${qs({ offset })}`,
    ),
  listPhotos: (params: Params) => request<PhotoListResult>(`/photos/api/photos?${qs(params)}`),
  getPhoto: (id: string) => request<PhotoDetail>(`/photos/api/photos/${id}`),
  exposure: (id: string, ev: number) =>
    request<ExposureReport>(`/photos/api/photos/${id}/exposure?previews=true&ev=${ev}`),
  caption: (id: string) => post<PhotoDetail>(`/photos/api/photos/${id}/caption`),
  setPhotoCaption: (id: string, caption: string) =>
    request<PhotoDetail>(`/photos/api/photos/${encodeURIComponent(id)}/caption`, {
      method: "PUT", body: JSON.stringify({ caption }),
    }),
  photoProductionUses: (id: string) =>
    request<ProductionPhotoUses>(`/photos/api/photos/${encodeURIComponent(id)}/production-uses`),
  publishPhoto: (id: string) =>
    post<{ uri: string; ok: boolean; queued: boolean }>("/photos/api/photos/" + encodeURIComponent(id) + "/publication"),
  filePhotoOriginal: (id: string) =>
    post<{ ok: boolean; uri?: string; created?: boolean }>(`/photos/api/photos/${encodeURIComponent(id)}/document`),
  addPhotoKeywords: (photo_ids: string[], keywords: string[]) =>
    post<{ updated: string[]; partial: string[]; failed: string[] }>("/photos/api/photos/keywords", { photo_ids, keywords }),
  readPhotoText: (id: string, lang: string) =>
    post<{ ok: boolean; text?: string; kind?: string }>(`/photos/api/photos/${encodeURIComponent(id)}/ocr?${qs({ lang })}`),
  getEdits: (id: string) => request<PhotoEdits>(`/photos/api/photos/${id}/edits`),
  setEdits: (
    id: string,
    body: { rating?: number | null; label?: string | null; keywords?: string[] | null; recipe?: Record<string, unknown> | null },
  ) => request<PhotoEdits>(`/photos/api/photos/${id}/edits`, { method: "PUT", body: JSON.stringify(body) }),
  readSidecar: (id: string) => post<PhotoEdits>(`/photos/api/photos/${id}/sidecar/read`),
  writeSidecar: (id: string) => post<PhotoEdits>(`/photos/api/photos/${id}/sidecar/write`),
  previewUrl: (id: string, size = 1600) => `/photos/api/photos/${id}/preview?size=${size}`,
  openInExplorer: (id: string) => post<{ ok: boolean }>(`/photos/api/photos/${id}/open`),
  addRoot: (path: string, excluded_globs: string[] = []) => post<Root>("/photos/api/roots", { path, excluded_globs }),
  updateRoot: (id: number, excluded_globs: string[]) =>
    request<Root>(`/photos/api/roots/${id}`, { method: "PUT", body: JSON.stringify({ excluded_globs }) }),
  removeRoot: (id: number) => request<{ ok: boolean }>(`/photos/api/roots/${id}`, { method: "DELETE" }),
  startScan: (root_id?: number) => post<{ job_id: string }>("/photos/api/scan", { root_id }),
  getJob: (id: string) => request<Job>(`/photos/api/jobs/${id}`),
  search: (query: string, filters: Record<string, unknown>, limit = 50) =>
    post<SearchResult>("/photos/api/search", { query, filters, limit }),
  similar: (photo_id: string, limit = 12, offset = 0) => post<SearchResult>("/photos/api/similar", { photo_id, limit, offset }),
  duplicates: (kind: "exact" | "near", limit = 50) => post<DuplicatesResult>("/photos/api/duplicates", { kind, limit }),
  listVideos: (params: Params = {}) => request<VideoListResult>(`/photos/api/videos?${qs(params)}`),
  getVideo: (id: string) => request<VideoDetail>(`/photos/api/videos/${id}`),
  videoStreamUrl: (id: string) => `/photos/api/videos/${id}/stream`,
  exportVideoClip: (id: string, start_s: number, end_s: number) => post<VideoClipResult>(`/photos/api/videos/${id}/export`, { video_id: id, start_s, end_s }),
  timeline: () => request<TimelineResult>("/photos/api/timeline?samples=4"),
  duplicateAlbum: (id: string, name: string) =>
    post<Album>("/photos/api/albums/" + encodeURIComponent(id) + "/copy", { name }),
  listProductionProjects: (app: "atlas" | "vitruvius") =>
    request<ProductionProject[]>("/photos/api/production-projects?" + qs({ app })),
  listProductionDeliveries: (id: string) =>
    request<ProductionDelivery[]>("/photos/api/production/" + encodeURIComponent(id) + "/deliveries"),
  sendProduction: (id: string, input: ProductionSendInput) =>
    post<ProductionReceipt>("/photos/api/production/" + encodeURIComponent(id) + "/send", input),
  refreshProductionDelivery: (id: string, requestId: string) =>
    post<ProductionReceipt>("/photos/api/production/" + encodeURIComponent(id) + "/deliveries/" + encodeURIComponent(requestId)),
  resendProductionDelivery: (id: string, requestId: string, revision: string) =>
    post<ProductionReceipt>("/photos/api/production/" + encodeURIComponent(id) + "/deliveries/" + encodeURIComponent(requestId) + "/resend?" + qs({ revision })),
  retryProductionDelivery: (id: string, requestId: string) =>
    post<ProductionReceipt>("/photos/api/production/" + encodeURIComponent(id) + "/deliveries/" + encodeURIComponent(requestId) + "/retry"),
  suggestProductionPhotos: (photo_ids: string[]) =>
    post<{ photo_ids: string[]; groups: ProductionPick[][] }>("/photos/api/production-picks", { photo_ids }),
  listProduction: (q = "") => request<ProductionBoardSummary[]>("/photos/api/production" + (q ? "?" + qs({ q }) : "")),
  getProduction: (id: string, revision?: string) =>
    request<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + (revision ? "?" + qs({ revision }) : "")),
  publishProduction: (id: string, revision: string) =>
    post<{ uri: string; ok: boolean; queued: boolean; delivery_count: number }>(
      "/photos/api/production/" + encodeURIComponent(id) + "/publication?" + qs({ revision })),
  compareProduction: (id: string, revision: string) =>
    request<ProductionComparison>("/photos/api/production/" + encodeURIComponent(id) + "/compare?" + qs({ revision })),
  listProductionRevisions: (id: string) =>
    request<ProductionRevision[]>("/photos/api/production/" + encodeURIComponent(id) + "/revisions"),
  createProduction: (title: string, photo_ids: string[], album_id?: string) =>
    post<ProductionBoard>("/photos/api/production", { title, photo_ids, album_id }),
  exportProduction: (id: string, revision: string) =>
    post<{ archive_url: string }>("/photos/api/production/" + encodeURIComponent(id) + "/export?" + qs({ revision })),
  copyProduction: (id: string, input: { revision: string; title: string; shot_keys?: string[] }) =>
    post<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + "/copy", input),
  appendProductionPhotos: (id: string, photo_ids: string[], album_id?: string) =>
    post<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + "/shots", { photo_ids, album_id }),
  reorderProduction: (id: string, keys: string[], remove_keys: string[]) =>
    request<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + "/order",
      { method: "PUT", body: JSON.stringify({ keys, remove_keys }) }),
  restoreProductionRevision: (id: string, revision: string) =>
    post<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + "/restore", { revision }),
  duplicateProductionShot: (id: string, key: string) =>
    post<ProductionBoard & { copied_shot_key: string }>("/photos/api/production/" + encodeURIComponent(id) + "/shots/" + encodeURIComponent(key) + "/copy"),
  compareFrames: (id: string, key: string, revision: string, subject: number[]) =>
    post<FrameReport>("/photos/api/production/" + encodeURIComponent(id) + "/shots/" + encodeURIComponent(key) + "/framing",
      { revision, subject }),
  setShotFrame: (id: string, key: string, revision: string, format: FrameFormat | "original",
    subject: number[], placement: FramePlacement) =>
    post<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + "/shots/" + encodeURIComponent(key) + "/frame",
      { revision, format, subject, placement }),
  appendProductionBoard: (id: string, input: { source_id: string; source_revision: string; shot_keys: string[] }) =>
    post<ProductionBoard & { appended_shot_keys: string[] }>(
      "/photos/api/production/" + encodeURIComponent(id) + "/shots/from-board", input),
  listProductionShotDeliveries: (id: string, key: string, revision?: string) =>
    request<ProductionShotDelivery[]>("/photos/api/production/" + encodeURIComponent(id) + "/shots/" + encodeURIComponent(key)
      + "/deliveries" + (revision ? "?revision=" + encodeURIComponent(revision) : "")),
  restoreProductionShot: (id: string, key: string, revision: string) =>
    post<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + "/shots/" + encodeURIComponent(key) + "/restore", { revision }),
  updateShot: (id: string, key: string, patch: { photo_id?: string; caption?: string; duration_ms?: number }) =>
    request<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + "/shots/" + encodeURIComponent(key),
      { method: "PATCH", body: JSON.stringify(patch) }),
  setProductionShotDurations: (id: string, duration_ms: number, shot_keys: string[]) =>
    request<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + "/duration",
      { method: "PATCH", body: JSON.stringify({ duration_ms, shot_keys }) }),
  setProductionShotCaptions: (id: string, captions: Record<string, string>) =>
    request<ProductionBoard>("/photos/api/production/" + encodeURIComponent(id) + "/captions",
      { method: "PATCH", body: JSON.stringify({ captions }) }),
  renameAlbum: (id: string, name: string) =>
    request<Album>("/photos/api/albums/" + encodeURIComponent(id), {
      method: "PATCH", body: JSON.stringify({ name }),
    }),
  setAlbumOrder: (id: string, ids: string[]) =>
    request<Album>("/photos/api/albums/" + encodeURIComponent(id) + "/order", {
      method: "PUT", body: JSON.stringify({ photo_ids: ids }),
    }),
  setAlbumCover: (id: string, photoId: string | null) =>
    request<Album>(`/photos/api/albums/${encodeURIComponent(id)}/cover`, {
      method: "PUT", body: JSON.stringify({ photo_id: photoId }),
    }),
  importDocument: (uri: string, album_id?: string) =>
    post<{ job_id: string }>("/photos/api/albums/document-import", { uri, album_id }),
  listAlbums: (query = "", signal?: AbortSignal) =>
    request<Album[]>(query ? `/photos/api/albums?${qs({ q: query })}` : "/photos/api/albums", { signal }),
  getAlbum: (id: string) => request<Album>(`/photos/api/albums/${id}`),
  albumAdd: (name: string, photo_ids: string[]) => post<AlbumAddResult>("/photos/api/albums", { name, photo_ids }),
  albumRemove: (id: string, photo_ids: string[]) => post<Album>(`/photos/api/albums/${id}/remove`, { photo_ids }),
  deleteAlbum: (id: string) => request<{ ok: boolean }>(`/photos/api/albums/${id}`, { method: "DELETE" }),
  getSettings: () =>
    request<{ ollama_base_url: string; ollama_model: string; translate_search: boolean; xmp_sidecars: boolean }>("/photos/api/settings"),
  setSettings: (body: { ollama_base_url?: string; ollama_model?: string; translate_search?: boolean; xmp_sidecars?: boolean }) =>
    post<{ ollama_base_url: string; ollama_model: string; translate_search: boolean; xmp_sidecars: boolean }>("/photos/api/settings", body),
  testOllama: () => post<{ ok: boolean; error: string | null }>("/photos/api/settings/ollama/test"),
  captionBatch: (limit = 500) => post<{ job_id: string }>("/photos/api/captions/batch", { limit }),
  modelStatus: () => request<ModelStatus>("/photos/api/model"),
  downloadModel: () => post<{ job_id: string }>("/photos/api/model/download"),
  downloadGeocoder: () => post<{ job_id: string }>("/photos/api/geocoder/download"),
  agentCalls: (limit = 50) => request<AgentCall[]>(`/photos/api/agent-calls?limit=${limit}`),
  getBackend: () => request<BackendStatus>("/photos/api/backend"),
  setBackendConfig: (body: BackendConfigInput) =>
    request<BackendStatus>("/photos/api/backend/config", { method: "PUT", body: JSON.stringify(body) }),
  recheckBackend: () => post<BackendStatus>("/photos/api/backend/recheck"),
};

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function fileName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

// A2 (live report): exact-duplicate tiles showed only the file name, which
// is identical within a group, so the folder that tells the copies apart
// was visible only in the hover title.
export function parentFolder(path: string): string {
  // Re-walk: a camera roll's "07" said nothing next to "Copia movil 2024";
  // climb past year/month folders to the first named one ("Camera
  // Roll/2024/07").
  const parts = path.split(/[\\/]/).filter(Boolean).slice(0, -1);
  const out: string[] = [];
  while (parts.length) {
    const seg = parts.pop() as string;
    out.unshift(seg);
    if (!/^\d+$/.test(seg)) break;
  }
  return out.join("/");
}
