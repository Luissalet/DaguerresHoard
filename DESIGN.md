# Daguerre: how it looks and why

The picture is the page. Everything else stays at its edges, in the look the whole family shares, and gets out of the way
when a photo opens. The family theme (`frontend/src/hoard-theme.css`, a generated copy) gives surfaces, type, controls and
the amber accent; `frontend/src/index.css` only adds what this app has and the family does not.

## Rules

- **Photos keep their proportions.** Rows of one height fill the width; nothing is cropped to a square and nothing sits in
  a card. Where a picture stands for something else (an album, a place, a board), it is still the picture.
- **What you see is what you get.** The grid, the viewer, a PDF and what another app receives show the same developed photo.
  The live preview (`develop/engine.ts`, WebGL2) and the server (`develop.py`) do the same maths. Change them together and
  compare them: beyond resampling, the mean difference is under one level out of 255.
- **Neutral around the photo.** The stage is a plain grey without hue in both themes, so the interface does not tint the eye.
- **One accent.** Amber marks the main action, what is chosen and what waits for a decision. Settings in use are white.
- **A proposal is seen where it belongs.** The photo shows it, the mark on each slider says where it would go, and the
  decision sits under its setting. The bar at the top says who asked for what and decides everything at once.
- **Choosing shows the bar.** Nothing about selection is on screen until a photo is chosen.

## Parts

| Part | Where | Note |
| --- | --- | --- |
| Grid by day | `PhotoGrid.tsx`, `.balda`, `.foto` | `--r` is the photo's ratio and `--alto` the row height |
| Viewer | `Lightbox.tsx`, `.visor-foto` | stage, film strip and four tabs: Develop, Details, Related, Do |
| Stage | `PhotoStage.tsx`, `CropFrame.tsx` | zoom, before and after, crop; a plain image when there is no WebGL2 |
| Settings | `DevelopPanel.tsx`, `.ajuste`, `.pista` | `--v` the value, `--c` its rest, `--p` what is proposed |
| Board | `ProductionPage.tsx`, `.regla`, `.tomas` | the strip gives each shot the width of its time |
| Projects and modules | `daguerre_hoard/studio_ui/` | plain HTML, CSS and JavaScript |
| Illustration | `studio_native/durer/durer_hoard/static/` | sheet in the middle, tools on the left, objects on the right |

## Phone

Four destinations at the bottom, controls of 40 px. An open photo fills the screen; **Develop** splits it, with the photo
above and its settings below, so a change is always seen while it is made. The assistant's key moves out of the way of the
bar of chosen photos and of the settings.
