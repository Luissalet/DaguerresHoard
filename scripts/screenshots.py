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
            document.querySelectorAll('[title]').forEach(el => { el.title = fix(el.title); });
        }""")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8814)
    parser.add_argument("--out", type=Path, default=REPO / "docs" / "media")
    parser.add_argument("--lang", choices=["en", "es"], default="en")
    parser.add_argument("--theme", choices=["light", "dark"], default="dark")
    parser.add_argument("--query", default="sunset over the sea")
    parser.add_argument("--photo", default="", help="a photo with a proposal waiting, for proposal.png")
    parser.add_argument("--board", default="", help="a board, for board.png")
    args = parser.parse_args()
    photos = f"http://127.0.0.1:{args.port}/photos/"
    args.out.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"])
        context = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1,
                                      locale="es-ES" if args.lang == "es" else "en-US")
        context.add_init_script(
            f"localStorage.setItem('daguerre-lang', '{args.lang}'); localStorage.setItem('daguerre-theme', '{args.theme}');"
        )
        page = context.new_page()

        def shot(name: str) -> None:
            page.wait_for_load_state("networkidle")
            page.wait_for_timeout(1200)
            mask_paths(page)
            save_png(page.screenshot(), args.out / f"{name}.png")

        def go(row: int) -> None:
            page.goto(photos, wait_until="networkidle")
            page.locator(".h-lateral > div:first-child .h-fila").nth(row).click()

        page.goto(photos, wait_until="networkidle")
        shot("library")
        page.locator(".foto-abrir").nth(4).click()
        page.wait_for_selector(".lienzo canvas:not([hidden])")
        page.locator(".revelado .linea .h-btn").first.click()   # Automatic
        page.wait_for_timeout(1200)
        page.locator(".revelado [aria-pressed]").first.click()  # Before and after
        shot("lightbox")
        page.locator(".revelado .final .h-btn").first.click()   # Back to the original
        page.wait_for_timeout(1000)
        go(1)
        page.locator(".buscador .h-campo").fill(args.query)
        page.keyboard.press("Enter")
        page.wait_for_selector(".foto")
        shot("search")
        go(2)
        shot("timeline")
        go(3)
        shot("places")
        go(7)
        page.locator(".cabeza .h-seg button").nth(1).click()
        shot("duplicates")
        page.goto(photos, wait_until="networkidle")
        page.locator(".abajo .h-fila").nth(1).click()
        shot("settings")
        if args.photo:
            page.goto(f"{photos}?photo={args.photo}", wait_until="networkidle")
            shot("proposal")
        if args.board:
            page.goto(f"{photos}?board={args.board}", wait_until="networkidle")
            shot("board")
        browser.close()


if __name__ == "__main__":
    main()
