# Architecture

## Modules (`daguerre_hoard/`)

- `video_export.py` creates one CPU-transcoded interval through `VideoMixin`.
  It probes the source duration, uses the existing FFmpeg resolver/process helper,
  validates the output container and a decoded frame, and retains an MP4/JSON
  receipt under `data/exports/<id>`. UI and agent routes call the same Library
  method; only agent calls append the existing log. First video/optional first
  audio, H.264/AAC; original video/frame index, recipes and sidecars are untouched.
  The native process helper's existing frame timeout applies to encoding and
  validation. The MCP bridge retains its existing 120-second request timeout.
  Closing the keyed video export form only retires its UI response; it does not
  cancel the native work. Requested and measured durations remain separate.

- `figures.py` validates complete portable diagram captures and decodes PNG pixels
  without native engines or network calls. `studio_projects.py` retains immutable
  complete-source snapshots with an explicit import transaction; `studio.py`
  serves their PNG/source while OFF and owns explicit Vector/Layers copies through
  the destination module's lease. See [FIGURES.md](FIGURES.md).

- `config.py` -- paths, port, supported extensions. One `Settings`
  dataclass; only the two entry points (`__main__.py`, `mcp_server.py`)
  read environment variables.
- `db.py` -- SQLite schema (stdlib `sqlite3`, WAL), in-place migrations
  for databases created by older builds, and `ThreadLocalConnections`:
  one connection per thread.
- `scanning.py` -- the `os.scandir` walker: stable order, skips
  dot-folders, Windows Hidden/System folders, symlinked folders and
  junctions, known system folders, files under 8 KB, excluded globs, and
  Daguerre's own data folders.
- `formats.py` -- registers `pillow-heif` when installed so HEIC/HEIF
  decode everywhere; without it those extensions are not listed at all.
- `hashing.py` -- streamed BLAKE2b content hash (the shared `imaging.content_hash`).
- `metadata.py` -- the `PhotoMetadata` record over the shared `imaging.read_exif`: IFD0 (make, model, orientation), the
  Exif sub-IFD (DateTimeOriginal + OffsetTimeOriginal, exposure, ISO,
  focal length, lens) and the GPS IFD (DMS -> signed decimal). Tuple
  values, zeroed dates and 0,0 fixes are handled. `taken_at` falls back to
  the file time with `date_source = "file_mtime"`.
- `thumbnails.py` -- EXIF-rotated WebP thumbnails (shared `imaging.thumbnail`: JPEG `draft()` decode, transparency
  kept), 512 px long side, q80, written atomically to `data/thumbs/<id[:2]>/<id>.webp`.
- `video_frames.py` / `videos.py` -- video key frames. `video_frames.py` plans timestamps (scene changes first, then a grid frame every 30 s where no scene frame is within 2 s, capped at 48; pure `plan_times`) and extracts them with ffmpeg/ffprobe (`DAGUERRE_FFMPEG`/`DAGUERRE_FFPROBE` or PATH; no ffmpeg -> `available = False`). `videos.py` (`VideoMixin` of `Library`) runs as a pass of the scan between the photo pass and embedding: a `videos` row per file (size, mtime, head+tail hash, extraction params) and one `photos` row per frame (`video_id`, `frame_ts`; JPEG under `data/frames/<video id>/`), so frames reuse thumbnails, pHash, embeddings, full-text and albums. Photo-only views (grid, duplicates, timeline, places, counts) filter `video_id IS NULL`; search and similar include frames. Re-scans are incremental (unchanged stat -> skip; same hash -> refresh stat; moved -> keep id and frames; changed params or content -> rebuild; ffmpeg appearing later retries `no_extractor` videos). Videos are only read.
- `phash.py` -- 64-bit pHash (the shared `imaging.phash`, bit-identical to the `imagehash` values already stored; the
  `imagehash`/SciPy dependency is gone) and an exact multi-index near-duplicate lookup (below), plus union-find.
- `duplicates.py` -- exact and near groups and the keeper rule.
- `embeddings.py` -- the `Embedder` protocol; `FakeEmbedder` (colour
  histogram, deterministic across processes); `ClipEmbedder` (fastembed /
  ONNX Runtime CLIP ViT-B/32, 512-d, no PyTorch); `VectorStore`.
- `geocode.py` -- offline reverse geocoding: bundled 10-city fixture, or
  GeoNames `cities1000` once the user downloads it. With `cities1000` a
  neighbourhood's `region` is the city it belongs to, read from the admin
  codes; `GEOCODER_VERSION` is stamped in settings so a library labelled
  by an older version is relabelled once at start.
- `captions.py` -- `LinkCaptioner` (what `Library._captioner()` returns:
  captions through Hoard Link's `vision` capability) plus the original
  `OllamaCaptioner` (a direct connection to one Ollama server, kept for
  standalone use and exercised by its own tests); both downscale to
  1024 px, and the shared helper bypasses system proxies for loopback.
- `backend.py` -- `Backend`: builds the vendored Hoard Link `Link` from
  `data/backend.json` plus environment overrides, and maps the legacy
  `ollama_base_url`/`ollama_model` settings into the `vision` capability's
  saved configuration once the owner has actually saved one. GlobalLink does
  not use it to select inference; see "Shared model backend" below.
- `lang.py` -- a dependency-free stopword heuristic (`detect_non_english`)
  that decides whether the UI should offer to translate a search query.
- `hoard_link/` -- vendored copy of the shared Hoard Link library (never
  edited; see `VENDORED.txt`).
- `contact_sheet.py` -- numbered JPEG grid (at most 20 cells, 200 KB) and
  the shared "encode JPEG under N bytes" helper.
- `selection_export.py` -- ordered preview exports under `data/exports/<content-id>`:
  a self-contained gallery HTML, contact-sheet JPEG and JSON source manifest.
  Reuses the preview renderer and contact-sheet renderer, preserves repeats,
  reads current original bytes for the fingerprint, and reports omitted files.
  Identical exports reuse their directory; thumbnails and originals are not edited.
- `craft_engines.py` -- owned Daguerre Layers/Daguerre Develop executables, live MCP
  schema and tool proxy, isolated child processes, and real editable artifact
  workflows. Imported originals are copied below `data/` first.
- `compositor.py` -- bounded read-only `.comp` package preflight and immutable
  manifest/PNG snapshot; per-layer unsupported-property and conversion reports.
  Native import/save/reopen is composed through `CraftEngines`.
- `develop.py` -- pure module (numpy and Pillow): the whole recipe turned into pixels. Exposure and white balance act in
  linear light; highlights, shadows, whites and blacks are weighed by a blurred, edge-keeping copy of the picture
  (a guided filter at 256 px), so an area moves as a whole; then contrast, veil, clarity and colour. It also crops,
  straightens without empty corners and suggests a correction. `frontend/src/develop/engine.ts` does the same maths in
  a WebGL2 shader for the live preview: change both together.
- `developing.py` -- where the developed picture is used: thumbnails whose address carries a mark of the recipe, previews,
  downloads, family materials, `photo_develop` and `photos_develop_batch`.
- `xmp.py` -- pure module (no database, no FastAPI): the retouch recipe model
  and its validation, the mapping to and from the `crs:` / `xmp:` / `dc:` /
  `tiff:` properties and Daguerre's own `daguerre:Recipe`, a safe XMP parser
  (expat with DOCTYPE and entity declarations rejected, size/node/depth caps)
  that keeps namespace prefixes, the merge that updates only the properties
  Daguerre owns, and extraction of XMP embedded in JPEG/TIFF/PNG/WebP.
- `edits.py` -- `EditsMixin` of `Library`: the `photo_edits` table, the opt-in
  `xmp_sidecars` setting, reading sidecars at scan time (signature = path +
  mtime + size, so unchanged files cost a `stat`), writing/merging sidecars
  atomically with a backup (named by content hash) of foreign or externally
  changed ones in `data/xmp-backups/`. A name shared by several files in a folder
  makes the sidecar `<name.ext>.xmp`; the written XMP is re-parsed before it
  replaces anything.
- `jobs.py` -- `JobManager` / `JobHandle`: a daemon thread per job,
  progress and stats in the `jobs` table.
- `library.py` -- the engine (no FastAPI import): indexing pipeline and
  every operation the UI and the agent use.
- `api.py` -- FastAPI app: the shared guard (`hoard_link.guard`, `DAGUERRE_ALLOWED_HOSTS` opens a LAN name or a tailnet),
  UI routes, audited `/api/agent/<tool>` routes (they need the bearer token in `data/mcp-token`), flat `{error, message}` errors, static
  files confined to `frontend/dist`.
- `mcp_server.py` -- standalone stdio adapter (stdlib + httpx + mcp).
- `demo.py` -- synthetic demo library for `--demo`.

## Data model

`reference_matching.py` implements `Library.match_photos`: robust log-linear RGB
matching on sRGB original pixels. UI and agent API/MCP share it. PNG derivatives
and a manifest live under `data/reference-matches/<id>`; originals, indexed
metadata and stored XMP/retouch recipes are read without writes.

`data/daguerre.db` (SQLite, WAL): `roots`, `photos` (one row per file; `id`
is a random 32-hex id that survives moves), `photos_fts` (FTS5 over
captions), `albums` / `album_photos`, `photo_edits` (rating, label, keywords,
recipe JSON, what a sidecar carried that Daguerre does not apply, the sidecar's
signature), `jobs`, `agent_calls`, `settings`.
Vectors live in `data/vectors.f32`, a float32 matrix addressed by
`photos.embed_row`; `photos.embed_model` records which embedder wrote the
vector, and search only compares vectors of the active model. The CLIP
cache is `data/models`, GeoNames data `data/geodata`, logs
`data/logs/app.log` (rotating).

## Indexing pipeline

`Library._run_index`, in a job thread. Index runs are serialised by a
lock: a second request waits for the first instead of racing it.

1. Walk every registered root (`walk_images`). An unreachable root is
   reported in the job stats and its photos are left alone.
2. In chunks of 64 files:
   - stat each file; same `(size, mtime_ns)` as the stored row -> skip
     without reading it (incremental rescans cost one `stat` per file);
   - stream-hash the rest in a thread pool;
   - same hash as the stored row -> refresh size/mtime only; same hash as
     a row whose file no longer exists -> a moved or renamed file: update
     the path, keep the id, vector, caption and album memberships;
   - otherwise, in the thread pool (Pillow releases the GIL): EXIF,
     thumbnail, pHash; then write the row on the job thread. New content
     at a known path keeps the id but drops the old caption.
   - any exception is recorded for that file (count + first five
     messages in the job stats) and the scan continues.
3. Embed new, changed and stale photos from their thumbnails, 32 at a
   time. "Stale" = no vector, or a vector from another embedder (for
   example photos indexed before the CLIP model was downloaded).
4. Rows under reachable roots whose file vanished (and was not found as
   moved) are flagged `missing` -- hidden, never deleted, so an unplugged
   drive does not lose albums or captions.

Progress (files/s and ETA) and stats are written to the job row and
polled by the UI. In the studio, prior running jobs are shown as held without
rewriting their historical rows. Legacy recovery is explicit automatic maintenance.

Daguerre never opens an original for writing and never renames, moves or
deletes anything under a root; all writes go to the data folder. Tested
by `test_full_index_preserves_original_files`.

## Near duplicates: exact multi-index lookup

The 64-bit pHash is split into four 16-bit chunks with one bucket table
each. If two hashes differ in at most `t` bits, at least one chunk
differs in at most `floor(t/4)` bits (pigeonhole), so probing every chunk
with its exact value and every value within `floor(t/4)` flipped bits
(17 probes per chunk for `t = 6`) finds every true neighbour. Candidates
are confirmed with a real Hamming distance, then joined with union-find.
`test_chunk_index_is_exact_without_brute_force_fallback` checks this on
8,000 random hashes with planted 2+2+1+1 neighbours against brute force.

## Search

Filters become one SQL `WHERE` clause (validated first: unknown names and
bad values are errors that list what is accepted). The query text is
embedded once and scored against the filtered rows' vectors with one
matrix product (brute force; fine to about 200k photos). If captions
exist, the rank is `0.8 * cosine_norm + 0.2 * bm25_norm`; the reported
`score` is always the raw cosine.

## Threads and processes

One process. uvicorn's thread pool serves the sync routes; each job runs
in its own daemon thread, and the index job uses a small thread pool for
hashing and decoding. Every thread has its own SQLite connection (WAL,
10 s busy timeout), so transactions never interleave. The vector store is
guarded by a lock; it grows by closing the mapping, extending the file
and re-mapping (Windows cannot replace a mapped file). The CLIP model is
a per-cache-directory singleton, loaded once per process with
`local_files_only` at start-up; downloading is an explicit user action
(`/api/model/download`), after which the library is re-embedded.

No `multiprocessing`. Subprocesses are limited to `explorer /select,` on
Windows for "Open in Explorer" and explicitly configured local Daguerre Layers or
Daguerre Develop CLIs, each launched with isolated application data and file paths.

## HTTP surface

- `/api/health` -- `{service: "daguerres-hoard", name, version, status,
  photo_count, roots, embedder}`.
- `/api/agent/<tool>` -- the registered MCP tools, audited in `agent_calls`.
- `/api/photos/{id}/edits` (GET, PUT), `/api/photos/{id}/sidecar/read` and
  `/sidecar/write` (POST) -- ratings, recipe and `.xmp` sidecars for the UI (not
  audited); `/api/settings` carries `xmp_sidecars`.
- `/api/exports/{id}/{filename}` -- locally serves the gallery, source manifest
  and contact-sheet files of an export (only these three filenames).
- `/api/craft/status` -- owned executable status; `/api/craft/artifacts/{filename}`
  serves only generated ID-named raster outputs and `.dglayers` documents.
- UI routes (not audited): `/api/photos`, `/api/photos/{id}`,
  `/thumbnail`, `/preview` (large JPEG, developed; `original=1` leaves the recipe out;
  also for HEIC/TIFF), `/developed` (full size, JPEG or PNG), `/develop-suggestion`, `/api/photos/develop` (POST, several photos), `/open`, `/caption`, `/api/search` (auto-translates
  a non-English query -- see "Shared model backend" below), `/api/similar`,
  `/api/duplicates`, `/api/timeline`, `/api/places`, `/api/roots`,
  `/api/scan`, `/api/jobs`, `/api/albums`, `/api/settings`, `/api/model`,
  `/api/geocoder/download`, `/api/captions/batch`, `/api/agent-calls`,
  `/api/backend` (GET: Hoard Link's resolution for every capability plus
  the local CLIP status), `/api/backend/config` (PUT: Faustus URL/token
  and per-capability overrides, persisted to `data/backend.json`; the
  token is never read back), `/api/backend/recheck` (POST: rebuilds the
  `Link`, which also clears its 30 s probe cache).
- Guard: requests whose `Host` is not `127.0.0.1:<port>` or
  `localhost:<port>` get 403; non-GET requests with a foreign `Origin` or
  `Sec-Fetch-Site: cross-site` get 403. No CORS headers.
- Static files: only files whose resolved path is inside `frontend/dist`;
  every other non-API path gets `index.html`.

## Shared model backend (Hoard Link)

Daguerre uses `vision` for captions and `llm` for UI query translation. The
owned `Backend` retains backend.json/environment and legacy saved settings, but
constructs `GlobalLink`: the unchanged SDK is composed with the exact Faustus938
GET descriptor and authenticated POST completion contract. The first call in a
request/job pins endpoint ID, model and connection revision, including any repair
calls. No local override, fallback model, provider credential or model-load request
participates in this inference path. Native creative engines are independent.

`Library._captioner()` returns `LinkCaptioner`, calling the owned sync facade with
JPEG bytes. A stale/malformed/truncated completion becomes BackendError, preserving
native caption_error behaviour and never saving partial text. Query translation
retains its existing translate_error/original-search-text behaviour on backend
errors; it does not select another model. The batch wait interface remains present,
but global provider scheduling belongs to Faustus: the consumer does not probe
individual servers or claim it can measure their idle slots.

Reload builds a fresh owned Link, retains the180-second retirement grace period,
and strictly joins retired/current sync loops at shutdown. A malformed backend.json
reports config_error and uses global Faustus configuration from the environment.
Legacy local URLs/model names remain saved/readable without affecting global
selection. `GET /api/backend` preserves all eight capability fields: only the two
used modalities resolve the global descriptor, while unused capabilities are
reported as unused without probes. Token presence, saved overrides without token,
configuration errors and local image-search status remain in the same response.

The full studio lifecycle, path layout and source build instructions are in
`STUDIO930.md`; actual data movement has not been performed.

## Key decisions

- **A thread and a SQLite table instead of a task queue.** One local user
  does not need more infrastructure.
- **Brute-force vector search.** A matrix product over 200k x 512 float32
  is a few hundred milliseconds; an ANN index can sit behind
  `VectorStore` later.
- **Fallback embedder until the model is downloaded.** The app and every
  default test work offline; the agent is told (a `note` in results) that
  the fallback only understands colours.
- **HTTP between the MCP adapter and the app.** The adapter needs nothing
  from the app's environment, and the same logic is tested through
  FastAPI's `TestClient`.
- **`link.sync.*`, never `await link.*`, from the FastAPI routes.** Every
  route in `api.py` is a plain `def`, matching the rest of the app (SQLite
  calls, `Library` methods); Hoard Link's synchronous facade runs its own
  event-loop thread instead of asking the whole app to become async for
  two capabilities.
- **A saved-row check, not just "is `vision` explicit", to migrate the
  legacy Ollama fields.** `get_setting(..., default=None)` distinguishes
  "the owner configured this" from "nothing was ever saved", so a fresh
  install does not invent a saved legacy setting. Effective inference is
  always the configured Faustus global selection.

## Incorporated native image engines

`native/layers` and `native/develop` contain complete detached Rust engines and desktop editors with their own crates, formats and resource namespaces. `scripts/build_engines.py` builds owned executables in `native/bin`; `CraftEngines` selects only these paths. No external app, repository or CLI discovery remains. The public historical keys and tool names remain aliases. New layered bundles use `.dglayers`; historical format readers and one-way catalog/preferences copy preserve original data. Full engine schemas and operations remain discoverable, and generated copies open in full owned editors with native tools connected to the live editor.
# Visual owner930

`studio.py` is the cold ASGI entry point. It reads frozen catalogues and creates
neither photo nor vector engine until explicit activation. The original photo
FastAPI factory remains intact inside Photos, including Layers, Develop and
reference matching. The incorporated vector factory owns its full client and
native runtime under `/vector/`. `studio_lifecycle.py` owns request leases and
joined transitions; `studio_projects.py` persists native IDs, snapshots, revisions
and transfer receipts. `global_model.py` composes the unchanged SDK with the exact
authenticated Faustus938 descriptor/completion contract. See `STUDIO930.md` for
build instructions, data placement and verification limits.
