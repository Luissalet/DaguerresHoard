# Studio operations

The studio catalogue groups library and image-engine tools, vector aliases and
common studio operations. Discover it over MCP or with `GET /api/agent/tools`.
Use `visual_module_set` to activate a module explicitly before using its
native tools. Common projects retain native IDs and revisions. See
[STUDIO930.md](STUDIO930.md) for the transfer and export workflows.

`visual_project_figure(project, action, figure?, object_id?)` retains complete
`.vfigure` captures, reads and downloads them while modules are OFF, or explicitly
creates a native Vector/Layers raster copy. The source and selected revision,
page/state remain available; see [the full contract and limits](FIGURES.md).

# MCP tools

Daguerre's stdio adapter calls `POST /api/agent/<tool>` for library and
image-engine tools and `POST /api/agent/call` for vector and studio tools.
The shared dispatcher accepts `{"name":"<tool>","arguments":{}}` and the app
profile's bearer token. For photographic MCP results, the adapter converts
JPEG fields to MCP image content where appropriate.

Calls that reach the Photos library are logged under **Assistant activity**
with a tool name, argument summary, duration, and success or error.
Interface actions use separate routes.

## Operaciones de fototeca

### Comprobar exposición

`photos_exposure(photo_id, ev=0, previews=false, verify=false)` lee una foto
JPEG, PNG o WebP de la biblioteca, de hasta 32 MP y 96 MiB. Usa el original
orientado, convertido a sRGB con el perfil ICC incorporado cuando existe.
Multiplica la luz lineal por 2 elevado a ev, entre −2 y +2, y cuantiza a 8 bits.
Esta prueba no aplica otras recetas ni recupera información del sensor.

En `before` y `after`, `histogram` contiene 256 recuentos por canal. `visible`
excluye píxeles con alfa cero. `low` y `high` cuentan los valores 0 y 255 de
cada canal. `any` representa su unión sin duplicados y `both` cuenta píxeles
con ambos extremos. Con visión, `previews=true` añade tres imágenes PNG en
orden de original, ajuste y máscara. En la máscara, el cian indica 0, el rojo
255 y el magenta ambos extremos dentro de la misma celda de la vista reducida.

`GET /photos/api/photos/{photo_id}/exposure` acepta los mismos parámetros.
`POST /api/agent/photos_exposure` recibe el objeto completo con autenticación.
`verify=true` añade `verified_png_sha256` tras comprobar los píxeles, alfa e
histograma del PNG codificado y abierto de nuevo. La descarga mediante
`download_url` siempre realiza esa comprobación y devuelve la huella en
`X-Content-SHA256`. Si cambia el original, vuelve a comparar antes de descargar.
La operación no escribe en las carpetas de la biblioteca.

photos_production_send envía un tablero a Prospero, Vitruvius o Seurat. Con target=atlas guarda el ZIP de la revisión completa y devuelve la referencia confirmada del archivo. Con shot_keys envía solo las tomas elegidas en el orden del tablero. Si pasas poses para Seurat, ordénalas como las tomas elegidas. Usa photos_production_projects para elegir el proyecto de Atlas o de Vitruvius. photos_production_deliveries devuelve la referencia exacta de cada toma original en shots[].ref y las referencias que el destino haya confirmado en receipt.details.uses. photos_production_uses abre los usos de una foto en tableros y entregas confirmadas. photos_production_resend usa un recibo para enviar la revisión completa con las mismas opciones de destino. photos_production_retry usa los datos guardados para reintentar la misma petición. photos_production_delivery actualiza el recibo de un tablero enviado (board_id y request_id).

album_from_stills recibe un sobre de familia v1 con fotogramas de Atlas y devuelve el estado. family_delivery_get recupera el recibo de esa petición.

photos_production_picks(photo_ids) compara de 1 a 250 fotos indexadas distintas en orden de montaje. Equivale a POST /photos/api/production-picks con photo_ids. Devuelve photo_ids sugeridos y groups con photo_id, rating, selected, reason, detail y clipped_pct para cada candidata. No escribe valoraciones ni crea tableros. Los fotogramas de vídeo no se admiten.

Cada grupo compara el color y la composición de las miniaturas consecutivas con la primera. Se excluyen las rechazadas. A igualdad de estrellas se prioriza el detalle, ponderado por la fracción de tonos no extremos. El detalle mide el percentil 95 del contraste local de segundo orden. clipped_pct mide el porcentaje de luminancias de 0 a 5 y de 250 a 255 en la miniatura. Son indicadores relativos dentro del grupo. Una foto sin miniatura se conserva por separado salvo que esté rechazada. La interfaz permite sustituir y recuperar tomas. El orden de envío es el de entrada.

photos_production_framing(board_id, key, revision, subject) compara 16:9, 1:1, 4:5 y 9:16 cuando caben a resolución entera. subject es el rectángulo [izquierda, arriba, derecha, abajo] entre 0 y 1 de la foto completa orientada según EXIF. La vista completa se obtiene añadiendo &full=true a preview_url. Cada elemento de choices compara center y subject. box usa los límites de píxel con extremos derecho e inferior excluidos. clipped refleja cualquier recorte del motivo y lost_pct es el porcentaje de área del rectángulo que queda fuera. El ajuste centra el rectángulo hasta donde permite la foto. No identifica objetos automáticamente.

photos_production_set_frame(board_id, key, revision, format, subject, placement) guarda la elección en la revisión actual del tablero. placement admite subject (por defecto) o center. format original elimina el ajuste. Se devuelve frame_url para descargar el PNG. El ZIP conserva los originales y añade frame_file en las tomas ajustadas. Los envíos siguen usando los originales. Las rutas de interfaz son POST /photos/api/production/{board_id}/shots/{key}/framing y /frame, con los mismos argumentos salvo los dos de la ruta.

photos_production_create guarda una selección ordenada. photos_production_reorder ordena las tomas por clave y retira las de remove_keys de la nueva revisión. photos_production_append incorpora fotos al final de un tablero en el orden indicado. photos_production_append_board añade tomas ya preparadas de otro tablero con claves independientes. Pasa source_revision para usar una revisión guardada y shot_keys para limitar la selección. Usa album_id al crear o ampliar un tablero para conservar el instante y el origen de los fotogramas recibidos de ese álbum. photos_album_origin devuelve su recibo y las referencias de origen. En el tablero, source_project indica el proyecto único de los fotogramas recibidos. photos_production_list devuelve los tableros con su portada, número de tomas y duración total en duration_ms. Pasa q para buscar por título. photos_production_export devuelve archive_url para descargar el ZIP de la revisión con sus originales en orden, pies, duraciones y referencias. photos_production_copy duplica la revisión indicada y devuelve la referencia de la copia editable. Pasa shot_keys para copiar solo las tomas elegidas en el orden de la revisión. photos_production_related consulta elementos de otras apps a partir de la revisión abierta o indicada. confirmed_deliveries contiene las referencias locales confirmadas aunque la memoria no responda. photos_production_publish publica el título, los pies en orden y las referencias de las entregas confirmadas. Devuelve la URI de la revisión exacta y delivery_count. photos_production_duplicate_shot devuelve la revisión con una copia de la toma justo después de la original. photos_production_restore_revision recupera el tablero completo de una revisión anterior. photos_production_restore recupera una toma de una revisión anterior por su clave. photos_production_compare señala las tomas añadidas, retiradas o cambiadas respecto al tablero actual o la revisión against. photos_production_revisions lista las direcciones de las revisiones, su duración total en duration_ms, el último estado por destino y su último resultado confirmado en result. photos_production_deliveries devuelve style cuando hay una referencia de estilo enviada a Prospero. photos_production_shot_deliveries abre la referencia confirmada de una toma y señala si el destinatario usó la foto anterior. Pasa revision para acotar a la versión guardada. photos_production_get obtiene una revisión, su duración total y el localizador y tramo de cada toma en start_ms y end_ms con la descarga original_url. photos_production_edit actualiza el plano indicado por su clave. photos_production_set_captions guarda varios pies en una sola revisión a partir de un objeto con claves de toma. Pasa una cadena vacía para borrar un pie. photos_production_set_durations asigna una duración en milisegundos a todas las tomas del tablero actual o a las claves de shot_keys y devuelve una sola revisión.

- `photos_search(root_id=...)` filtra por el identificador de una carpeta indexada de `photos_library()`.

- `photos_album_copy(album_id, name)` duplica un álbum bajo otro nombre y devuelve su identificador.

- `photos_album_rename(album_id, name)` renombra un álbum identificado por su dirección estable.

- `photos_publish(photo_id)` publica una ficha de texto en la memoria central con la dirección de familia de la foto. Devuelve el estado de publicación.

- `photos_album_order(album_id, photo_ids)` guarda el orden de las fotos del álbum. Las indicadas quedan primero y el resto conserva su orden relativo.

- `visual_albums_find(q)` busca álbumes por nombre parcial. Omite `q` para listarlos todos.

- `visual_photo_add_keywords(photo_ids, keywords)` añade palabras clave a varias fotos sin sustituir sus metadatos.

- `visual_selection_file_pdf(photo_ids, title)` archiva un PDF de las vistas previas en orden de selección. Devuelve dirección, páginas y fotos omitidas.

- `visual_album_set_cover(album_id, photo_id)` elige la portada de un álbum. Usa `null` para restaurar la primera foto.

- `visual_photo_file_original(photo_id)` archiva el original en Kafka y devuelve la dirección del documento.

- `visual_document_import(uri, album_id?)` importa páginas de un PDF de Kafka. Indica el álbum para añadirlas al final de uno existente. Consulta `visual_document_import_status(job_id)` para recuperar el álbum y los recuentos de páginas.

- `visual_photo_related(photo_id)` busca referencias en otras apps a partir de los metadatos de texto de la foto.

- `visual_photo_set_caption(photo_id, caption)` edita la descripción guardada. La cadena vacía la borra.

- `visual_place_photos(place_key, limit, offset)` lista las fotos del lugar exacto de una dirección de familia.

- `visual_photo_ocr(photo_id, lang)` devuelve el texto que reconoce el servicio documental en la foto o fotograma. `lang` usa `es` por defecto.

- `visual_photo_rate(photo_ids, rating)` valora fotos en lote. Devuelve `updated` y `failed`. Usa `-1` para rechazar y `null` para quitar la valoración.
- `visual_album_publish(album_id)` publica una referencia de un álbum en la memoria central y devuelve `uri`, `ok` y `queued`. Usa el mismo identificador que devuelve `photos_album`.

- `visual_album_related(album_id)` busca elementos relacionados en otras aplicaciones.
- `visual_album_file_reference(album_id)` archiva una ficha de texto con las direcciones del álbum y sus fotos, y devuelve la dirección del documento.

## Connecting

`photos_match_reference(reference_id, ids, strength=1, long_edge=1600)` creates
owned PNG derivatives with global exposure/colour matched to a reference from
the indexed library. Use 1–20 comparable photos, strength 0–1 and long edge
256–4096. Original pixels are the inputs; stored retouch recipes stay separate.
The response includes output URLs, original fingerprints, per-photo parameters,
measured before/after statistics and omissions. No local tone or semantic style
matching is implied. See [the capability and limits](REFERENCE_MATCHING.md).

```json
{
  "mcpServers": {
    "daguerre": {
      "command": "<checkout>/.venv/Scripts/python.exe",
      "args": ["-I", "-m", "daguerre_hoard.mcp_server"],
      "env": { "DAGUERRE_URL": "http://127.0.0.1:8814" }
    }
  }
}
```

Replace `<checkout>` with the full path to the checkout. Use a Python environment with the package installed. `DAGUERRE_URL`
accepts HTTP loopback addresses (`127.0.0.1` or `localhost`). For a custom
profile, set `DAGUERRE_DATA_DIR` to that profile or `DAGUERRE_TOKEN_FILE` to
its token file. An explicit `DAGUERRE_TOKEN` takes precedence. The stdio
adapter ignores system proxy settings for its HTTP calls to the app.

## Conventions

- Text results are **compact JSON** (no indentation, UTF-8), about a third
  fewer tokens than pretty-printed JSON.
- Every photo has a stable `id` (32 hex characters) that survives renames
  and moves (same bytes at a new path keep their id). Pass it back to any
  other tool.
- Search results carry `n` (1, 2, 3...), the number printed on the
  matching cell of the contact sheet.
- `score` is the cosine similarity between the query and the photo
  (roughly 0.2-0.35 for a good CLIP match; only the ranking matters).
- When the image model is not downloaded, results carry `"embedder":
  "fake-colorhist-v1"` and a `note` saying search only understands colour
  words. The model should pass that on instead of trusting the ranking.
- Lists are short by default and say when there is more (`has_more`,
  `total_groups`, `on_this_day_count`).
- Agent results never carry `thumbnail_url` (a relative URL no agent can
  fetch); the UI's own routes keep it for rendering.
- `photos_search`/`photos_similar` return `returned` (this call) and
  `indexed_total` (every ranked photo that passed the filters, not a match
  count -- ranking is by similarity, never a filter) plus a per-result
  `relevance` band (`strong`/`medium`/`weak`, calibrated per embedder);
  trust `relevance` over the raw `score`. `contact_sheet` defaults to
  `false` -- set it, or call `photos_show`, only when you can see images.

| tool | read-only | idempotent | purpose |
| --- | --- | --- | --- |
| `photos_search` | yes | yes | text (English) -> photos; contact sheet only on request |
| `photos_similar` | yes | yes | photos that look like a given photo |
| `photos_show` | yes | yes | up to 4 images for close inspection |
| `photos_describe` | yes* | yes | EXIF, place, path; optional local caption |
| `photos_duplicates` | yes | yes | exact / near duplicate groups + keeper |
| `photos_timeline` | yes | yes | counts per year/month, on this day |
| `photos_library` | yes | yes | folders, counts, model, running jobs |
| `videos_list` | yes | yes | indexed videos with duration and key-frame count |
| `videos_describe` | yes | yes | one video and its key frames with timestamps |
| `photos_add_folder` | no (adds) | yes | register a folder and index it |
| `photos_album` | no (adds) | yes | create or extend an album |
| `photos_export` | no (derived files) | yes | ordered portable gallery, contact sheet and manifest |
| `photos_edits` | yes | yes | rating, label, keywords, recipe and `.xmp` sidecar state of one photo |
| `photos_set_edits` | no (Daguerre's data; the `.xmp` only if the owner enabled it) | yes | set rating, label, keywords or recipe settings |
| `photos_sidecar` | no (Daguerre's data; the `.xmp` only if the owner enabled it) | yes | `read` or `write` the photo's `.xmp` now |
| `craft_engines` | yes | yes | incorporated engine availability |
| `craft_tools` | yes | yes | live incorporated engine MCP tools and schemas for one engine |
| `craft_call` | no (isolated workspace) | yes | batch calls to the complete native MCP surface |
| `photo_develop` | yes | no | show the photo with some develop settings, without saving them |
| `photos_develop_batch` | no (Daguerre's data; the `.xmp` only if the owner enabled it) | yes | the same light and colour on several photos |
| `craft_develop_photo` | no (derived image + develop library) | yes | non-destructive Daguerre Develop exposure edit by Daguerre photo id |
| `craft_create_layered_document` | no (native document + preview) | yes | editable Daguerre Layers `.dglayers` plus PNG |
| `craft_create_layered_photo` | no (native project + preview) | yes | open an indexed photo copy in Daguerre Layers and keep its overlay editable |

See [Local Craft engines](CRAFT-ENGINES.md) for portable discovery, file
boundaries, artifact workflows and opt-in real-binary tests.

\* `photos_describe(caption=true)` stores the generated caption in Daguerre's
own database (the photo file is never touched). All annotations set
`destructiveHint=false` and `openWorldHint=false`.

## photos_search

`text` busca un fragmento literal en nombres de archivo, descripciones y palabras clave. Omite `query` para identificar las coincidencias sin clasificación visual.

`rating` acepta `unrated`, `rejected` o las cadenas de `1` a `5` para pedir una valoración mínima.

| param | type | default | notes |
| --- | --- | --- | --- |
| `query` | string | none | describe the photo **in English**; leave empty (with filters) for a plain chronological listing |
| `taken_after` / `taken_before` | ISO date or datetime | none | inclusive; a plain date covers the whole day |
| `year` | int | none | 1800-2200 |
| `month` | int | none | 1-12 |
| `place` | string | none | substring of the place, the city it belongs to ("Lisbon" finds Alfama and Restelo) or the country |
| `folder` | string | none | substring of the path, either slash direction |
| `camera` | string | none | substring of make or model |
| `orientation` | `"landscape"` or `"portrait"` | none | |
| `min_megapixels` | float | none | |
| `has_gps` | bool | none | `false` finds photos without GPS |
| `limit` | int | 12 | 1-50 (a higher value is clamped; `limit_clamped`/`requested_limit` say so) |
| `offset` | int | 0 | page past the first `limit` results |
| `min_score` | float | none | drop results below this cosine score |
| `contact_sheet` | bool | false | set `true`, or call `photos_show`, only if you can see images |

Returns
`{query, returned, indexed_total, has_more, next_offset?, embedder, results: [{n, id, path, taken_at, place, size, width, height, score, relevance, caption_match?}], note?}`
and, only when `contact_sheet=true`, one JPEG `ImageContent` (5 columns, at
most 20 cells, at most 200 KB). `indexed_total` is every ranked photo that
passed the filters, not a match count. `relevance` is `strong`/`medium`/
`weak`, calibrated per embedder (the colour fallback never returns
`strong`); a top-level `note` flags things like no strong match, a
non-English query, or filters that excluded every photo (naming the one
filter whose removal alone brings photos back, e.g. `without
min_megapixels=2 alone, 40 would`). There is no bare `count` in agent
results: a model quoted it as "I found 87 photos". When `query` is
empty and filters are given, the result is a plain chronological listing
(`mode: "filtered_listing"`, no `score`/`relevance`) instead of a ranked
search. When captions exist, ranking is hybrid: 0.8 x normalised cosine +
0.2 x normalised BM25 over the captions (`caption_match: true` marks those
hits).

Bad input is an error the model can fix, e.g.
`invalid_argument: unknown filter(s): city. Valid filters: taken_after, ...`
or `invalid_argument: month must be 1-12, got 13`.

## photos_similar

`photo_id` (preferred) or `path` (absolute), `limit` (1-50, default 12),
`offset` (default 0), `min_score` (none), `contact_sheet` (default
**false** -- set it, or call `photos_show`, only if you can see images).
Returns `{photo_id, returned, indexed_total, has_more, next_offset?,
embedder, results: [{..., relevance}]}` with the photo itself excluded,
plus a contact sheet only when requested.

## photos_show

`ids` (list; first 4 distinct ids used), `size` (128-1024, default 768,
long side in pixels). Returns `{shown: [{id, path, taken_at}], not_found:
[...], unreadable?: [...], ignored_ids?: [...]}` followed by one JPEG per
shown photo, each at most 200 KB (quality, then size, is lowered to fit).
EXIF rotation is applied.

## photos_describe

`photo_id` (required), `caption` (default false). Returns `{id, path,
taken_at, date_source, place, size, width, height, make,
model, lens, f_number, exposure_time, iso, focal_length, orientation,
gps_lat, gps_lon, city, region, country, caption}`; fields without data
are omitted. `date_source` is `exif` or `file_mtime` (no EXIF date). With
`caption=true` and no caption yet, the photo (downscaled to 1024 px) is
sent to the exact configured Faustus global vision model, with endpoint/model/
connection revision pinned for the job (see the README's "Shared models" section).
If the global service is unavailable or its completion is incomplete, the result carries
`caption_error` instead of failing the call.

## photos_duplicates

`kind` (`"exact"` default, or `"near"`), `limit` (1-50 groups, default
10), `include_ids` (default false). Returns `{kind, count, total_groups,
has_more, reclaimable_bytes_total, note?, groups: [{kind, keeper_id, keeper_path,
count, max_distance, reclaimable_bytes, other_paths (up to 3),
more_paths?, photo_ids? (only with include_ids=true)}]}`, groups with the
most wasted space first. Each group is summarised (not every member's
full record) to fit a small context; set `include_ids=true` only when you
need every photo's id (e.g. to build an album from a group). Exact =
identical BLAKE2b content hash; near = perceptual hash (pHash) within
Hamming distance 6, grouped with union-find (pure exact-copy groups are
left to `kind="exact"`). Keeper: largest resolution, then oldest
`taken_at`, then earliest file time, away from a folder that looks like a
backup/copy/WhatsApp, then shortest path. Daguerre never deletes anything.
A near group can join different photos that look alike (several scans of
one album, receipts), so `kind="near"` carries a `note` saying its bytes
are an upper bound and the owner must check each group before deleting.

## photos_timeline

`year` (optional). Without it: `{years: {"2024": 812}, months: {"2024":
{"03": 40}}, on_this_day: [{id, taken_at, place}],
on_this_day_count}`. With it: `{year, total, months: {"2024": {...}},
on_this_day, on_this_day_count}`. `on_this_day` lists at most 10 photos
taken on today's month and day in earlier years.

## photos_library

No parameters. Returns `{roots: [{id, path, photo_count, exists}],
photo_count, missing_count, indexing, embedder: {name, dim, semantic,
stale_photos}, geocoder_source, heic_support, recent_jobs: [{id, kind,
status, progress, message}], note?}`. `semantic: false` means content
search needs the model download; `stale_photos` are photos still to be
embedded with the active model.

## videos_list

`folder` (optional substring of the path), `limit` 1-200 (default 20), `offset`.
Returns `{count, returned, has_more, next_offset?, note?, results: [{id, path,
name, taken_at, duration, duration_label, width, height, frame_count, status,
error?}]}`, newest first. `status` is `ok`, `no_extractor` (ffmpeg not found:
listed without frames, retried on the next scan) or `error` (no frame could be
read). Videos found under the registered folders are indexed by the scan, never
modified.

## videos_describe

`video_id` (from `videos_list`; a frame's `video_id` from `photos_search` works
too), `frames_limit` (optional). Returns the video fields plus `frames: [{id,
ts, timestamp, width, height, caption}]` in time order (`ts` in seconds,
`timestamp` as `01:23`, or `1:02:03` past an hour) and `has_more_frames`. Frames
are picked at scene changes plus one every ~30 s (up to 48 per video), so they
mark where something changes, not a continuous transcript. Each frame `id` is a
normal photo id: `photos_show` renders it, `photos_similar` and `photos_album`
accept it. A key frame that appears in `photos_search` results also carries
`video_id`, `frame_ts`, `timestamp`, `video_name`, and its `path` is the video.
`photos_search` has a `frames` filter: text queries include frames by default
(`only` = just frames, `exclude` = just photos); a filter-only listing excludes
them unless `frames=include|only` is given.

## photos_add_folder

`path` (absolute, existing folder, not inside Daguerre's data folder).
Registers the root (or finds the existing one) and starts an index job.
Returns `{root: {id, path, photo_count}, job_id, next}`. There is no tool
to remove a folder: that is a human action in Settings.

## photos_album

`name` (1-100 characters, matched case- and accent-insensitively), `photo_ids` (up to
500). Creates the album or adds to it; nothing is ever removed. Returns
`{id, name, created_by, created, added, unknown_ids, photo_count,
has_more, photos: [first 10]}`.

## photos_export

`ids` (1-20 photo IDs, in desired order), `title` (1-160 characters, default
`"Photo selection"`). Keeps deliberate repeated IDs. Writes only under
`data/exports/<content-id>/`: `gallery.html` with embedded 512-pixel JPEG previews,
`contact-sheet.jpg` (at most 200 KB), and `manifest.json` with ordered source IDs,
paths, current content hashes, dimensions, preview dimensions, dates and captions.
All cells have matching 1-based `n`, `row` and `column`; `requested_n` preserves
the original position if a missing entry was omitted. Indexed metadata that
predates changed original bytes is flagged as `indexed_metadata_stale`.

Returns `{id, title, requested, returned, complete, omitted, photos, files,
gallery_url}`. `files` contains absolute paths; the gallery works offline when
copied alone. Full-resolution originals are referenced in the manifest, not
copied. Unavailable/unreadable/changed-during-read files are reported in `omitted`;
an entirely unreadable selection is `invalid_argument`. Identical title, ordered
selection, photo bytes and exported metadata reuse the same export; changing
order, pixels or captions creates another export.
The MCP response has text only. The export creates no album and changes no root.

## photos_edits

`photo_id`. Returns `{photo_id, rating, label, keywords, recipe, source,
sidecar: {path, exists, changed_on_disk?, written_by?}, write_sidecars,
imported_not_applied?, note}`. A sidecar that changed on disk is read first.
`rating` is -1 (rejected), 0-5 or null; `source` is where the values came from
(`daguerre`, `sidecar`, `embedded`); `written_by` is `daguerre`, `foreign` or
`invalid`. `imported_not_applied.crs` holds develop settings found in a sidecar
(or in embedded XMP) that Daguerre does not apply, such as tone curves.

## photos_set_edits

`photo_id` plus any of `recipe`, `rating`, `label`, `keywords`; only what is
passed changes. `recipe` is merged setting by setting and a setting set to `null`
is cleared. Settings: `exposure` (EV -5..5), `contrast`, `highlights`, `shadows`,
`whites`, `blacks`, `vibrance`, `saturation`, `clarity`, `dehaze` (-100..100),
`temperature` (K 2000..50000), `tint` (-150..150), `crop`
`{left, top, right, bottom, angle}` (edges 0..1 with right > left and bottom > top,
angle -45..45), `orientation` (EXIF 1..8). `rating` -1 or 0..5; `label` up to 64
characters; `keywords` is the whole list. A bad value is a 400 `invalid_argument`
that lists what is accepted. Returns the `photos_edits` object plus
`sidecar_write`: `{written: true, path, created, merged, bytes,
backup_of_original?}` when the owner enabled *Write .xmp sidecars*, otherwise
`{written: false, reason}` (the edit is still saved in Daguerre), or
`{written: false, error}` if the file could not be written.

## photo_develop

`photo_id`, plus `recipe` (the same settings as `photos_set_edits`, tried on top of the saved ones), `auto`, `compare`
(default true) and `size` (256..1600). Read-only: it returns the photo developed with those settings as an image, next to
how it looks now, together with `saved`, `recipe` and `changes`, the patch to give `photos_set_edits`. With `auto` it starts
from a moderate correction measured on the photo. Use it to look before proposing a retouch.

## photos_develop_batch

`photo_ids` (1..500) and either `recipe` or `from_photo`, a photo to copy the light and colour from. Crop and rotation are
never copied. Returns `updated`, `failed` and `recipe`. In a proposal it becomes one change per photo and setting.

## photos_sidecar

`photo_id`, `action` = `read` (default) or `write`. `read` re-reads the sidecar
(or, without one, the embedded XMP) and merges it into the edits; returns the
`photos_edits` object plus `read` (`sidecar`, `embedded` or why nothing was
found). `write` writes or merges the stored edits into `<photo name>.xmp` (`<photo name>.<ext>.xmp` when another file in the folder has the same name, so two files never share a sidecar); it
needs the owner's *Write .xmp sidecars* setting (no tool enables it, and the HTTP settings route refuses the assistant's token for that key),
something to write, and a sidecar that is valid XMP if one exists. A sidecar
Daguerre did not write, or that changed since Daguerre's last write, is copied to
`data/xmp-backups/` first and merged, never replaced. If the generated XMP would
not parse, nothing is written. The photo file is never modified.

## craft_import_compositor

`source_path` selects an existing local `.comp` directory. `preflight_only=true`
returns a report without writing or launching the native engine. Supports a
strict ungrouped raster subset (8-bit unprofiled RGB/RGBA PNG, Normal blend,
opacity, visibility, names, native size and integer offsets); rejects groups,
masks, adjustments, text, effects, shapes, guides and unsupported transforms.
Check `status`: `ready`, `blocked`, `imported` or `failed`. Only `imported`
provides editable `.dglayers`, PNG, native readback and JSON receipt. Original
manifest/assets stay unchanged; UUID mappings and omitted source selection
are recorded. Full limits and verification are in [CRAFT-ENGINES](CRAFT-ENGINES.md#import-a-compositor-package).

## Errors

Tool failures raise `ToolError` with `<code>: <message>`, taken from the
app's `{error, message}` response:

| code | when |
| --- | --- |
| `invalid_argument` | a parameter is missing or out of range; the message lists what is accepted |
| `not_found` | unknown photo id / path / album; the message says where valid ids come from |
| `internal_error` | an unexpected failure (also recorded in Assistant activity) |
| `daguerre_unavailable` | the app is not running: "Start it from Faustus (Apps) or with 'Iniciar Daguerre.cmd', then retry." |
| `daguerre_timeout` | no answer within 120 s (a big scan may be running); retry once |

## Limits

Default result sizes are 10-12 items, at most 50; contact sheets show at
most 20 photos and weigh at most 200 KB; `photos_show` returns at most 4
images of at most 200 KB each. Vector search computes cosine scores for the
indexed vectors that pass the filters, using a memory-mapped float32 matrix.
Results are ranked before pagination.

## Preferred incorporated-engine tools

The seven `image_*` names mirror their `craft_*` counterparts: `image_engines`, `image_tools`, `image_call`, `image_develop_photo`, `image_create_layered_document`, `image_create_layered_photo`, `image_import_compositor`. Both name sets use the same implementation. `image_open_editor(artifact_id, engine)` opens the complete own desktop editor for a generated copy. Engine keys are `layers` and `develop`; historical keys remain aliases. Discover the registered names through MCP or `GET /api/agent/tools`. See [owned engines](OWNED-ENGINES.md).

## Video interval export

`videos_export_clip(video_id, start_s, end_s)` creates a new MP4 and JSON receipt
under Daguerre data. Obtain the ID with `videos_list`/`videos_describe`. Seconds
must be finite and satisfy `0 <= start_s < end_s` within the freshly probed
source duration. Uses the existing optional FFmpeg, CPU H.264 and first audio as
AAC if present; no subtitles, extra tracks, lossless/HDR guarantee or original
edit. Returns the source ID/name, requested interval, measured output duration
and dimensions, bytes, `video_url` and `manifest_url`. Frame/container timing can
differ from the requested duration. Annotation: write, non-destructive,
non-idempotent, local-only. Each explicit call creates a new export. A started
export may finish after the caller closes its view.
