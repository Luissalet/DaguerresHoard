#!/usr/bin/env python3
"""Capture real screenshots of the running --demo app for the READMEs.

Usage: start the app with `python -m daguerre_hoard --demo --no-browser --port <p>`,
then run `python scripts/screenshots.py --port <p> [--out docs/media] [--lang en]`.
Requires the `playwright` package (not a project dependency) and a cached
Chromium (PLAYWRIGHT_BROWSERS_PATH). Output: 1440x900 PNGs, each under
400 KB (palette-quantised with Pillow when a plain PNG is larger).
"""
from __future__ import annotations

import argparse
import io
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[1]
MAX_BYTES = 400_000


def save_png(raw: bytes, path: Path) -> None:
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    for colors in (None, 256, 192, 128):
        buf = io.BytesIO()
        out = img if colors is None else img.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        out.save(buf, format="PNG", optimize=True)
        if buf.tell() <= MAX_BYTES:
            break
    path.write_bytes(buf.getvalue())
    print(f"{path.name}: {path.stat().st_size // 1024} KB")


def mask_paths(page) -> None:
    """Show the indexed folders under neutral example paths instead of the real ones of this machine."""
    page.evaluate(
        r"""async () => {
            const status = await (await fetch('/photos/api/library')).json();
            const roots = (status.roots || []).map(r => [r.path, 'C:\\Users\\me\\Pictures\\' + r.path.split(/[\\/]/).pop()]);
            const fix = t => roots.reduce((out, [real, shown]) => out.split(real).join(shown), t);
            const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            while (w.nextNode()) { const n = w.currentNode, f = fix(n.nodeValue); if (f !== n.nodeValue) n.nodeValue = f; }
            document.querySelectorAll('input').forEach(el => { if (el.value) el.value = fix(el.value); });
            document.querySelectorAll('[title]').forEach(el => { el.title = fix(el.title); });
        }""")


def nav(page, label: str) -> None:
    page.locator(".sidebar-item", has_text=label).first.click()
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(500)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8814)
    parser.add_argument("--out", type=Path, default=REPO / "docs" / "media")
    parser.add_argument("--lang", choices=["en", "es"], default="en")
    parser.add_argument("--theme", choices=["light", "dark"], default="dark")
    parser.add_argument("--query", default="sunset over the sea")
    parser.add_argument("--board", default="", help="a production board, for board.png")
    args = parser.parse_args()
    base = f"http://127.0.0.1:{args.port}/photos"
    args.out.mkdir(parents=True, exist_ok=True)
    labels = {
        "en": ["Search", "Duplicates", "Near duplicates", "Timeline", "Places", "Settings"],
        "es": ["Buscar", "Duplicados", "Duplicados aproximados", "Cronología", "Lugares", "Ajustes"],
    }[args.lang]

    with sync_playwright() as p:
        # the live develop preview needs WebGL
        browser = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"])
        context = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1,
                                      locale="es-ES" if args.lang == "es" else "en-US")
        context.add_init_script(
            f"localStorage.setItem('daguerre-lang', '{args.lang}'); localStorage.setItem('daguerre-theme', '{args.theme}');"
        )
        page = context.new_page()

        page.goto(f"{base}/", wait_until="networkidle")
        page.wait_for_selector(".grid .thumb")
        page.wait_for_timeout(900)
        mask_paths(page); save_png(page.screenshot(), args.out / "library.png")

        nav(page, labels[0])
        page.locator(".search-input-wrap input").fill(args.query)
        page.locator("form.search-bar button[type=submit]").click()
        page.wait_for_selector(".grid .thumb")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(700)
        mask_paths(page); save_png(page.screenshot(), args.out / "search.png")

        page.locator(".grid .thumb").first.click()
        page.wait_for_selector("[data-develop]")
        page.locator("[data-develop] button").first.click()   # suggested settings
        page.wait_for_timeout(1500)
        page.locator(".develop-view [aria-pressed]").last.click()   # before and after
        page.wait_for_selector(".split-line")
        page.locator("[data-develop] summary").first.click()
        page.locator("[data-develop]").evaluate("e => e.scrollIntoView()")
        page.wait_for_timeout(900)
        mask_paths(page); save_png(page.screenshot(), args.out / "lightbox.png")
        page.locator("[data-develop] > button", has_text={"en": "Back to the original", "es": "Volver al original"}[args.lang]).click()
        page.wait_for_timeout(1000)
        page.locator(".lightbox-close").click()

        nav(page, labels[3])
        mask_paths(page); save_png(page.screenshot(), args.out / "timeline.png")

        nav(page, labels[4])
        mask_paths(page); save_png(page.screenshot(), args.out / "places.png")

        nav(page, labels[5])
        mask_paths(page); save_png(page.screenshot(), args.out / "settings.png")

        if args.board:
            page.goto(f"{base}/?board={args.board}", wait_until="networkidle")
            page.wait_for_timeout(1500)
            mask_paths(page); save_png(page.screenshot(), args.out / "board.png")

        browser.close()


if __name__ == "__main__":
    main()
