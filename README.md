<img src="app-icon.png" width="96" alt="">

# Daguerre's Hoard

A local photo library with indexing, ranked search, duplicate finding, non-destructive editing and vector illustration, usable from a browser and from an assistant through MCP.

[Español](README.es.md) · [Quick start](#run-it) · [Connect to Faustus](#connect-to-faustus-and-other-assistants) · [MCP reference](docs/MCP.md)

![Daguerre's Hoard library grid with demo data](docs/media/library.png)

## What it is

Daguerre's Hoard indexes local photo and video folders and searches them by content, date, place, camera and similarity. MCP search returns short, numbered results with stable IDs and relevance bands for ranked matches. An assistant with vision can request a numbered contact sheet or individual images. Search returns text by default.

Indexing uses CLIP image embeddings through ONNX Runtime (no PyTorch, no cloud call), reads EXIF and GPS, reverse-geocodes offline and finds exact and near duplicates. Daguerre never modifies, moves or deletes an original. The only file it may write next to a photo is an optional `.xmp` sidecar with your ratings and retouch recipe, off by default.

The same app also hosts a visual studio (Photos, Layers, Develop and an illustration editor). Each module turns on when you open it and can be turned off from Projects.

## What it does

In the photo grid and search results, **Rate selection** applies a star rating, rejection or rating removal to the selected photos. Originals are preserved and the existing XMP preference still applies. Searches can be saved with their filters and repeated from the same browser.

**Library and indexing**
- Background, incremental scans skip unchanged image files and report unreadable ones. A move or rename with identical bytes can retain the photo's ID, embedding, caption and albums. JPEG, PNG, WebP, GIF, BMP and TIFF are supported, plus HEIC/HEIF when its decoder is available.
- Videos (MP4, MOV, MKV, AVI, WebM and others) use FFmpeg for key-frame indexing. Scene changes take priority, with a fallback every 30 s and a limit of 48 frames per video by default. Frames can appear in searches and open in the photo viewer. The Videos view can play the source at a selected timestamp. Set `DAGUERRE_FFMPEG` and optionally `DAGUERRE_FFPROBE` for executables outside `PATH`. Read or change the frame limit, interval and indexing with `GET` or `POST /photos/api/video-settings`.
- EXIF date with offset when available, camera, lens, exposure, ISO, focal length, orientation and GPS. File time is used as a flagged fallback.
- Thumbnail grid with infinite scroll and an indexed-folder filter, lightbox with zoom and pan on a large preview, EXIF panel, similar-photo strip, light and dark themes, English and Spanish.
- **Import photos** in the Library copies pictures and videos from this device. `/photos/?video={id}` opens that video.
- Files dropped anywhere on the Photos page join the library, and the open album or production board too. In an open photo: 1–5 rate it, `\` held shows the original, `y` draws before and after, Enter saves the crop. Escape leaves a selection, and order rows can be dragged.

**Develop**
- Open a photo and use **Suggested settings**, **Light and colour** (contrast, highlights, shadows, whites, blacks, vibrance, saturation, clarity, dehaze) and the exposure and white balance forms; the photo changes as a control moves and each group is saved with its own button. **Developed** / **Original** switches the view and **Before and after** puts a draggable line on the photo.
- **Framing** rotates, straightens, crops by dragging a frame over the photo (free or at a fixed proportion) or centred at a proportion.
- The developed photo is what the grid, albums, boards, PDFs, downloads and other apps receive. The original file is never touched and **Back to the original** removes the settings. Download it as JPEG or PNG.
- **Copy develop settings** and **Paste develop settings** take the light and colour of one photo to others, and **Develop selection** does it for several at once. Each keeps its own crop.
- What an agent proposes for a photo, an album or a board is decided on its page, one change at a time or all at once. On a photo, **Proposed** shows it with the suggested develop settings beside **Developed** and **Original**.
- **Colours** lists the palette of a photo; a click copies the code.

**Search**
- **Exact text** finds photos by filename, caption or keyword. It works with filters and saved searches.
- Filter by minimum stars, no stars or rejected photos. Saved searches keep the rating filter.
- Write, edit or clear a photo caption in the viewer. Updated captions are searchable.
- **File selection as PDF** creates a document in Kafka from oriented previews in selection order, with a link to its record. The two processes need access to the shared work folder.
- **Publish to central memory** makes a photo findable by its title, caption or keywords and opens it by its family address. Only its text record is published.
- **File original in Kafka** files the original photo and provides a link to the resulting document from the viewer. Kafka needs access to the source file.
- **Extract text** reads a sign, screenshot or video frame through Kafka's OCR service. Copy the text from the viewer. Photos and Kafka need access to the same temporary app folder.
- Text-to-image search with CLIP ViT-B/32, similar photos and filters by date, year, month, place, folder, camera, orientation, megapixels, GPS and whether to include video frames. Caption matches contribute to ranking when available. The interface can translate queries to English using Faustus. MCP callers supply the English query themselves.
- Use filters with an empty description for a chronological listing.
- The photo viewer pages through already indexed similar photos with relevance bands.
- Compare two photos side by side (A/B), and export a selection of up to 20 photos as a standalone HTML gallery, numbered JPEG contact sheet and JSON manifest.
- Until the image model (about 600 MB) is downloaded from Settings, the interface indicates that visual search falls back to colour. Saved caption matches can still contribute.

**Duplicates, places and time**
- Exact duplicates (BLAKE2b) and near duplicates (perceptual hash) with a suggested keeper and the space the extra copies use. Copy the extra paths or open the folder on Windows. The originals stay in place.
- Offline reverse geocoding with a bundled city table or the optional GeoNames `cities1000` download, countries and cities with photo counts, and a timeline by year and month with “on this day”.

**Albums, ratings and edits**
- **Tag selection** adds keywords to several photos while retaining existing ones. New keywords are available in **Exact text**.
- **Choose cover** changes the album thumbnail. You can restore its first photo as the cover.
- Stills received from Prospero open in a review album with their original sequence, source address and timestamp.
- **Import PDF from Kafka** creates an album with rendered pages or appends them to an open album. The album links to each source document. A page fragment imports that page alone. Daguerre and Kafka need shared storage for the handoff. Daguerre reads the rendered images from the document workshop.
- Search the album grid by part of a name and add a photo selection to an album in one step. **Reorder photos** sets the sequence in the album grid and viewer. **Rename album** keeps its existing address. **Duplicate album** opens a separately named copy with the same photo references, order and cover.
- Per photo: 0–5 stars or rejected, label, keywords and a non-destructive retouch recipe. In the Details tab you can mark a photo as rejected and clear the rejection (back to zero stars). The [sidecar section](#ratings-retouch-recipes-and-xmp-sidecars) lists all supported fields and how they are stored and read.
- Generate captions on request for one photo or as a background batch using Faustus's global model with vision. Saved captions are indexed for full-text search.
- Match global exposure and colour to a reference photo and export PNG copies with a manifest. From an indexed video, export an interval as a separate MP4 with a JSON receipt (FFmpeg required).

**Visual studio**
- In **Prepare for production**, use **Suggest shots** to compare up to 250 consecutive photos from a selection or album. The suggestion keeps one shot per similar group unless all are rejected. Star ratings take priority. Ties use visible detail and the proportion of extreme tones in the previews as indicators of focus and exposure. Review the groups before creating or extending a board. Check several photos, recover a rejected one, replace a pick or revert to all. Ratings and originals are unchanged.
- In a production board, open **Compare frames** on a shot. Mark the subject by dragging or entering percentages. Compare centered and adjusted crops at 16:9, 1:1, 4:5 and 9:16. Save the selected frame in a revision and download the PNG separately or in the board ZIP alongside the original. Deliveries still use the original.
- **Prepare for production** retains an ordered selection, captions, shot durations and originals. Add photos from the library or an album to an existing board. **Bring shots from another board** appends selected shots from its current or saved revision with independent shot keys. The board list includes cover previews, shot counts, total durations and title search. The list retains the search when you return from a board. Reorder, duplicate, remove, edit or replace shots on a production board and retrieve earlier revisions. In **Order shots**, select several shots to move them together to the start or end. Compare a saved revision with the current board and restore individual shots with their original assets and captions. Restore a whole revision to continue working from that version. Publish the open revision to central memory with its title, captions and the exact links to its confirmed deliveries. **Related** opens confirmed deliveries for this revision and searches for items from other apps using the captions and board title. Duplicate the open board or saved revision to work on a separate copy. **Create board from selected shots** keeps only the chosen shots in their original order. **Preview storyboard** plays the shots with their captions and durations. Jump from the preview to the displayed shot to edit or view it. The board shows its total duration and each shot’s position in time. **Edit shot captions** saves the changed captions together in one revision. **Set shot durations** previews the new total and saves a shared duration for the selected shots in one revision. Filter the shot selector by caption or filename to jump to the matching shot. The board address keeps the selected shot so reloads return to it. Download an individual shot’s retained original, or the open revision as a ZIP with an ordered manifest. Sending the revision to Atlas saves this ZIP in the chosen project and links the file in the receipt. **Send to family** shares a whole board or selected shots through Atlas and links to confirmed results from Prospero, Vitruvius or Seurat. A Prospero delivery can use a shot as its style reference. Its receipt opens the exact source revision and shot. Open and share a retained revision or an exact shot from the board. The revision history shows each revision’s total duration and delivery status, opens its last confirmed result and can show only revisions with a confirmed delivery. Received albums link back to the source production and project. The board keeps still timestamps and suggests that project when its received stills come from one project. The photo detail opens current and historical production uses, with links to confirmed deliveries. **Deliveries for this shot** opens exact destinations straight from the board and marks deliveries that used the previous photo. The delivery history shows every sent shot, including removed or replaced photos, and opens an exact destination shot when the receipt includes its address. It refreshes pending receipts and can retry the original delivery with its saved revision and settings. Send the entire current revision to the same destination from an earlier receipt.
- The studio at `/` links to Photos, including Layers and Develop, at `/photos/` and the vector editor at `/vector/`. Transfer a photo into an editable vector document, retain revisions and export a PNG back into the library. Projects retain complete diagram figures (`.vfigure`) for inspection and download, and can create raster copies in Vector or Layers. A supported raster subset of a Compositor package can be imported as an editable layered document.
- Photos and Illustration turn on when you open them. You can turn them off in Projects, and they stay off until you turn them on. Catalogues and project history are available while both are off. See the [studio manual](docs/STUDIO930.md), [layered-image engines](docs/CRAFT-ENGINES.md) and [native connections](docs/NATIVE-CONNECTIONS.md).

**Assistant activity**
- Photo and video agent calls that reach the library are logged under “Assistant activity”, with the tool, an argument summary, duration, and success or error. Interface actions use separate routes.

## Run it

Requires Python 3.11 or newer. To build the interface, use Node.js with npm. The Windows launcher recommends Node.js 22. Building Layers, Develop or the vector engine from source also requires the [native toolchain](docs/STUDIO930.md#build-and-launch-from-source). Download the image model from **Settings → Image model** when needed.

Windows (PowerShell):

```powershell
git clone https://github.com/Luissalet/DaguerresHoard.git
cd DaguerresHoard
.\scripts\start.ps1 -Demo      # first run: creates .venv, installs the lock, builds the UI, opens the browser
```

Or double-click **`Iniciar Daguerre.cmd`** to start and **`Detener Daguerre.cmd`** to stop. Use `.\scripts\start.ps1` for the regular profile, add `-Port 8820 -NoBrowser` for a different port without opening the browser, and use `.\scripts\stop.ps1 -Port 8820` to stop that instance. The launcher writes stdout and stderr logs under `data/logs/` or `data-demo/logs/` with `-Demo`.

Linux / macOS:

```bash
git clone https://github.com/Luissalet/DaguerresHoard.git
cd DaguerresHoard
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-lock.txt
.venv/bin/python -m pip install -e . --no-deps
.venv/bin/python scripts/build_studio_assets.py
.venv/bin/python -m daguerre_hoard --demo --no-browser
```

Open <http://127.0.0.1:8814>. Layers, Develop and the vector engine need two more commands, with the [native toolchain](docs/STUDIO930.md#build-and-launch-from-source) installed. Everything else works without them:

```bash
.venv/bin/python scripts/build_engines.py
.venv/bin/python daguerre_hoard/studio_native/durer/scripts/build_engine.py
```

For the demo, choose **Prepare the demo** in the menu of Projects. Add your own folders and optional exclusion patterns under Photos → Settings in the regular profile.

The app accepts `--port`, `--data-dir`, `--demo` and `--no-browser`. The profile holds the database, thumbnails, vectors, model cache and app logs. Its location is chosen in this order: `--data-dir`, `DAGUERRE_DATA_DIR`, then `data/` or `data-demo/` in a source checkout. The [Windows package](docs/STUDIO930.md#installed-windows-package) uses a separate profile by default.

## Connect to Faustus and other assistants

Daguerre declares its Faustus connection in `faustus-plugin.json`. For discovery, start the app and add it from Faustus's nearby apps. Its default address is `127.0.0.1:8814` and `GET /api/health` identifies the service. Connecting or listing tools leaves module activation to you.

**Open by address.** The family memory keeps photos, albums and places as `hoard://daguerre/photo/<id>`, `hoard://daguerre/album/<id>` and `hoard://daguerre/place/<key>`. The manifest's `x-family.open` maps them to `/photos/?photo=<id>` (the viewer on that photo), `/photos/?album=<id>` (the album) and `/photos/?place=<key>` (the photos at that exact place), so the Hub and the other apps open the exact item. `GET /photos/api/places/by-key/<key>` returns the place and its city group. Its `/photos` suffix lists the exact place's photos in pages. Photos must be switched on for these pages to open. In the album detail and selection receipt, you can copy the album address or publish its title and address to central memory. **File reference in Kafka** creates a text document with the album title and photo addresses, and links to the document. Album and photo details show related family items and open them in their apps. The viewer can copy a photo address.

For an MCP client using stdio, replace `<checkout>` with the full path to your checkout.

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

The source launcher installs the package in editable mode (`python -m pip install -e . --no-deps`). On Linux or macOS, use `.venv/bin/python` in the client configuration and install the package in the same environment. `DAGUERRE_URL` defaults to `http://127.0.0.1:8814` and accepts HTTP loopback addresses. For a demo or other custom profile, pass the app's `DAGUERRE_DATA_DIR` to the adapter or set `DAGUERRE_TOKEN_FILE` to that profile's token file. `DAGUERRE_TOKEN` supplies the bearer directly and takes precedence.

`GET /api/agent/tools` lists the app catalogue. Call tools via MCP or `POST /api/agent/call` with the app bearer token. See the [MCP reference](docs/MCP.md) for arguments, results and limits.

| Area | Tools |
| --- | --- |
| Search and viewing | `photos_search`, `photos_similar`, `photos_show` (up to 4 images, 200 KB each), `photos_describe`, `photos_timeline`, `photos_library` |
| Duplicates | `photos_duplicates` |
| Videos | `videos_list`, `videos_describe`, `videos_export_clip` |
| Library and albums | `photos_add_folder` (adds only), `photos_album` (adds only), `photos_export` |
| Develop, edits and sidecars | `photo_develop` (shows the photo with some settings, without saving them), `photos_develop_batch`, `photos_edits`, `photos_set_edits`, `photos_sidecar`, `photos_match_reference` |
| Layers and Develop | `image_engines`, `image_tools`, `image_call`, `image_develop_photo`, `image_create_layered_document`, `image_create_layered_photo`, `image_import_compositor`, `image_open_editor`. The reference also lists the equivalent `craft_*` names |
| Studio and vector | `visual_modules`, `visual_module_set`, `visual_projects`, `visual_project_create`, `visual_project_photo`, `visual_project_export`, `visual_project_figure`, `visual_demo_prepare` and the [vector tools](daguerre_hoard/studio_native/durer/mcp-catalog.json) |

Agents can add library folders and albums. The Photos interface handles removal and the opt-in for sidecar writing. See [`skills/find-photos/SKILL.md`](skills/find-photos/SKILL.md) for the photo workflow.

**Skills and compatibility.** `faustus-plugin.json` requests `photo-library-curation`, `image-composition` and `revision-aware-media`. When the shared skills shelf is available, `skills_list` and `skill_read` let an agent find and read its skills, and `skills_library` and `skills_assign` let it browse and manage the shelf. The former vector identity (`durer`) connects through `daguerre_hoard.compat_mcp --module vector` with its [own manifest](compatibility/durer/faustus-plugin.json) and skills.

**Shared models.** On-demand captions and automatic query translation use Faustus's selected global model through Hoard Link. Captioning requires a model that advertises vision. If translation fails, the search uses the original query and reports the translation error. CLIP image search runs locally. Set `HOARD_FAUSTUS_URL` to configure the Faustus address explicitly, with `HOARD_FAUSTUS_TOKEN` if required.

**Floating assistant.** The shared Hoard Link launcher opens the Faustus panel. In Photos, the panel can receive context from the open photo, album, video or supported form, including unsaved edits. Supported views refresh in place after a turn and keep locally edited fields.

## Check exposure

Open an indexed JPEG, PNG or WebP still and choose **Check exposure**. Move the
slider from −2 to +2 EV and select **Compare**. The two RGB histograms use the
same logarithmic scale. **Show clipping** marks areas reaching 0 in cyan, 255
in red and both in magenta. The tables count visible pixels at full resolution.
**Download PNG** checks the source fingerprint and reopens the new copy to
verify its pixels, alpha and histogram. The original and editing recipe stay
untouched.

The check uses an upright, rendered 8-bit sRGB image and adjusts exposure in
linear light. It cannot restore sensor data or apply other recipe settings.
Single frames up to 32 MP and 96 MiB are supported. The exported PNG omits
source metadata.

## Ratings, retouch recipes and .xmp sidecars

Daguerre stores edits in its database and keeps the photo file intact. Use the viewer (**Rating and retouch**), `PUT /photos/api/photos/{photo_id}/edits`, or `photos_set_edits`.

| Recipe field | Range | XMP property |
| --- | --- | --- |
| `exposure` | -5 to +5 EV | `crs:Exposure2012` |
| `contrast`, `highlights`, `shadows`, `whites`, `blacks`, `clarity` | -100 to 100 | `crs:*2012` |
| `vibrance`, `saturation`, `dehaze` | -100 to 100 | `crs:Vibrance`, `Saturation`, `Dehaze` |
| `temperature` (K), `tint` | 2000-50000, -150 to 150 | `crs:Temperature`, `crs:Tint` |
| `crop` `{left, top, right, bottom, angle}` | edges 0-1, angle -45 to 45 | `crs:Crop*`, `HasCrop` |
| `orientation` | EXIF 1-8 | `tiff:Orientation` |
| rating, label, keywords | -1/0-5, text, list | `xmp:Rating`, `xmp:Label`, `dc:subject` |
| whole recipe | | `daguerre:Recipe` (JSON), so nothing is lost on a round trip |

- **Writing is opt-in** (Settings → *Write .xmp sidecars next to edited photos*). When enabled, supported edits can also be saved to `IMG_0001.xmp` next to `IMG_0001.jpg`. If another file shares the name, Daguerre uses `IMG_0001.jpg.xmp`.
- Daguerre merges its fields into valid existing sidecars and writes the result atomically. It backs up sidecars created or changed by another program in `xmp-backups/` under the profile. Invalid XMP is left intact.
- **Reading is always on.** Scans read new or changed sidecars and check embedded XMP for new or changed photos without a sidecar. Unapplied imported settings, for example tone curves, HSL and masks, are listed and retained in the source.
- XML from files is untrusted: DOCTYPE and entity declarations are rejected and size, depth and node count are capped.
- Daguerre develops the whole recipe and also keeps it as metadata for other developers. The maths are its own: another program may give a similar result, not an identical one. The library indexes the image and video formats above.

## Architecture

An ASGI studio hosts the FastAPI photo library and the vector editor. The photo library uses a plain-Python engine, SQLite (WAL) and a React 19 + Vite interface. The MCP adapter calls the studio over HTTP. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```mermaid
flowchart LR
    UI["Studio and React Photos UI"] -->|"HTTP (UI routes)"| API["Studio ASGI owner<br/>127.0.0.1:8814"]
    AI["AI assistant<br/>(Faustus or any MCP client)"] -->|"MCP stdio"| MCP["mcp_server.py"]
    MCP -->|"HTTP /api/agent/*"| API
    API --> ENG["Photos module (FastAPI)"]
    ENG --> DB[("SQLite (WAL)<br/>index, albums, audit")]
    ENG --> CLIP["CLIP ViT-B/32<br/>ONNX Runtime"]
    ENG -->|"read originals, optional XMP sidecar"| PICS[/"Your photo folders"/]
    ENG --> HL["HoardLink"] --> LLM["Faustus global model"]
```

| Path | Contents |
| --- | --- |
| `daguerre_hoard/` | Python package: API, library engine, scanning, embeddings, duplicates, geocoding, XMP, MCP adapter, studio |
| `frontend/` | React 19 + Vite interface |
| `native/`, `daguerre_hoard/studio_native/` | Layered-image, develop and vector engines and desktop editors |
| `docs/` | Architecture, MCP reference, use cases, studio and engine manuals |
| `skills/` | Skills for connecting agents |
| `scripts/` | Launchers, builders, demo and screenshot tooling |
| `tests/` | pytest suite |

## Development

```bash
.venv/bin/python -m pytest -q            # local tests, no model downloads or GPU
.venv/bin/python -m pytest -q -m model   # opt-in test with the real CLIP model
cd frontend && npm test                  # frontend behaviour tests
```

On Windows use `.venv/Scripts/python.exe` for the Python commands.

## Privacy and security

- Binds to `127.0.0.1`. The shared guard checks `Host`, origin and browser fetch metadata. `DAGUERRE_ALLOWED_HOSTS` adds allowed host names to that guard and the listener remains on loopback. Agent tool calls use the app profile's `mcp-token`.
- Settings can explicitly download the CLIP model from Hugging Face and the GeoNames dataset. Captioning and automatic query translation connect to the configured Faustus service.
- Originals are only read. Removing a folder in Settings forgets Daguerre's own data about it, never the files.
- Place names come from [GeoNames](https://www.geonames.org/) (CC BY 4.0) when the full dataset is downloaded.

## Known limits

- Scans run on demand. Start a rescan in Settings or add a folder to queue an initial scan.
- Vector search uses brute-force cosine similarity over the indexed vectors.
- A near-duplicate group can chain look-alike photos, so its space is shown as "up to".
- Treat search relevance bands as guidance for inspecting ranked results.
- A few reasons and country names still appear in English in the Spanish interface.

<details>
<summary>Screens</summary>

![Search for "sunset over the sea"](docs/media/search.png)
![A photo with its develop settings](docs/media/lightbox.png)
![A board of shots](docs/media/board.png)
![Timeline by year and month](docs/media/timeline.png)
![Places grouped by country and city](docs/media/places.png)
![Settings](docs/media/settings.png)

All captured from the demo library of generated images.
</details>

## License

[MIT](LICENSE).
