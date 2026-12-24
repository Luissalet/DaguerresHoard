"""Files other apps can use, made from albums, boards and photos: PDF pages, a contact sheet, an MP4 animatic, a palette.

Everything here reads originals and writes under the profile's ``exports`` and ``previews`` folders. No module, model or
native engine is needed, so the family routes can use it while Photos sleeps.
"""

from __future__ import annotations

import colorsys
import hashlib
import io
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Iterable, Iterator

from PIL import Image, ImageDraw, ImageOps

from .contact_sheet import ContactSheetItem, _load_font, encode_jpeg_under
from .hoard_link.atomic import write_bytes_atomic

PAGE = (1754, 1240)  # A4 landscape at 150 dpi
FRAME = (1920, 1080)
INK, PAPER = (28, 31, 33), (255, 255, 255)


def key_of(*parts: Any) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()[:32]


def upright(path: Path, box: list[int] | None = None, long_edge: int = 0) -> Image.Image:
    """The picture as a person sees it: EXIF rotation applied, optional crop, longest side at most ``long_edge``."""
    with Image.open(path) as source:
        if long_edge and not box:
            source.draft("RGB", (long_edge, long_edge))
        image = ImageOps.exif_transpose(source)
        if box:
            image = image.crop(tuple(box))
        if long_edge:
            image.thumbnail((long_edge, long_edge), Image.LANCZOS)
        if image.mode in ("RGBA", "LA", "P"):
            image = image.convert("RGBA")
            flat = Image.new("RGB", image.size, PAPER)
            flat.paste(image, mask=image.getchannel("A"))
            return flat
        return image.convert("RGB")


def saved_jpeg(folder: Path, path: Path, long_edge: int, box: list[int] | None = None) -> Path:
    """A cached JPEG of ``path``; a changed file or crop gets a new name."""
    info = path.stat()
    out = folder / f"{key_of(str(path), info.st_mtime_ns, info.st_size, long_edge, box)}.jpg"
    if not out.is_file():
        folder.mkdir(parents=True, exist_ok=True)
        data = io.BytesIO()
        upright(path, box, long_edge).save(data, "JPEG", quality=88)
        write_bytes_atomic(out, data.getvalue())
    return out


def _lines(draw: ImageDraw.ImageDraw, text: str, font: Any, width: int, most: int) -> list[str]:
    out: list[str] = []
    for paragraph in str(text or "").splitlines():
        line = ""
        for word in paragraph.split():
            longer = f"{line} {word}".strip()
            if draw.textlength(longer, font=font) <= width or not line:
                line = longer
            else:
                out.append(line)
                line = word
            while len(line) > 1 and draw.textlength(line, font=font) > width:  # a word wider than the page goes on below
                fits = next((n for n in range(len(line) - 1, 1, -1) if draw.textlength(line[:n], font=font) <= width), 1)
                out.append(line[:fits])
                line = line[fits:]
        if line:
            out.append(line)
    if len(out) > most:
        out = out[:most]
        while out[-1] and draw.textlength(out[-1] + "…", font=font) > width:
            out[-1] = out[-1][:-1]
        out[-1] += "…"
    return out


def _page(image: Image.Image, caption: str, corner: str) -> Image.Image:
    page = Image.new("RGB", PAGE, PAPER)
    draw = ImageDraw.Draw(page)
    margin, font, small = 60, _load_font(28), _load_font(20)
    lines = _lines(draw, caption, font, PAGE[0] - 2 * margin - 160, 3)
    foot = max(1, len(lines)) * 38 + 24
    area = (PAGE[0] - 2 * margin, PAGE[1] - 2 * margin - foot)
    shown = ImageOps.contain(image, area, Image.LANCZOS)
    page.paste(shown, ((PAGE[0] - shown.width) // 2, margin + (area[1] - shown.height) // 2))
    top = PAGE[1] - margin - foot + 24
    for index, line in enumerate(lines):
        draw.text((margin, top + index * 38), line, font=font, fill=INK)
    draw.text((PAGE[0] - margin, top + 6), corner, font=small, fill=(110, 118, 120), anchor="ra")
    return page


def pdf(out: Path, pages: Iterable[tuple[Path, list[int] | None, str, str]], title: str) -> int:
    """One picture per page with its caption under it. ``pages``: (file, crop box, caption, corner note)."""

    def drawn() -> Iterator[Image.Image]:
        for path, box, caption, corner in pages:
            try:
                yield _page(upright(path, box, 2000), caption, corner)
            except OSError:
                continue

    made = drawn()
    first = next(made, None)
    if first is None:
        raise FileNotFoundError("None of these pictures can be read right now.")
    count = 1

    def rest() -> Iterator[Image.Image]:
        nonlocal count
        for page in made:
            count += 1
            yield page

    out.parent.mkdir(parents=True, exist_ok=True)
    partial = out.with_suffix(".partial.pdf")
    try:
        first.save(partial, "PDF", resolution=150, save_all=True, append_images=rest(), title=title)
        partial.replace(out)
    finally:
        partial.unlink(missing_ok=True)
    return count


def sheet(out: Path, items: list[tuple[Path, str]], title: str) -> Path:
    """Every picture of an album on one JPEG, in order."""
    cols = 1
    while cols * cols * 0.75 < len(items):
        cols += 1
    cols = max(2, min(cols, 12))
    cell = max(120, 2000 // cols)
    rows = (len(items) + cols - 1) // cols
    page = Image.new("RGB", (cols * cell + 40, rows * (cell * 3 // 4 + 34) + 90), PAPER)
    draw = ImageDraw.Draw(page)
    draw.text((24, 22), title, font=_load_font(30), fill=INK)
    small = _load_font(14)
    for index, (path, caption) in enumerate(items):
        x, y = 20 + index % cols * cell, 74 + index // cols * (cell * 3 // 4 + 34)
        try:
            shown = ImageOps.contain(upright(path, None, cell * 2), (cell - 8, cell * 3 // 4 - 4), Image.LANCZOS)
        except OSError:
            continue
        page.paste(shown, (x + (cell - 8 - shown.width) // 2 + 4, y + (cell * 3 // 4 - shown.height)))
        label = _lines(draw, f"{index + 1}  {caption}", small, cell - 12, 1)
        draw.text((x + 6, y + cell * 3 // 4 + 6), label[0] if label else str(index + 1), font=small, fill=(90, 98, 100))
    write_bytes_atomic(out, encode_jpeg_under(page, 6_000_000, quality=88))
    return out


def _frame(image: Image.Image, caption: str, size: tuple[int, int]) -> Image.Image:
    frame = Image.new("RGB", size, (0, 0, 0))
    shown = ImageOps.contain(image, size, Image.LANCZOS)
    frame.paste(shown, ((size[0] - shown.width) // 2, (size[1] - shown.height) // 2))
    if caption:
        draw = ImageDraw.Draw(frame)
        font = _load_font(max(18, size[1] // 27))
        step = size[1] // 20
        lines = _lines(draw, caption, font, int(size[0] * 0.8), 2)
        top = size[1] - int(size[1] * 0.05) - step * len(lines)
        for index, line in enumerate(lines):
            draw.text((size[0] // 2, top + index * step), line, font=font, fill=(255, 255, 255), anchor="ma",
                      stroke_width=max(2, size[1] // 360), stroke_fill=(0, 0, 0))
    return frame


def animatic(ffmpeg: str, out: Path, shots: list[tuple[Path, list[int] | None, str, int]], *, captions: bool = True,
             size: tuple[int, int] = FRAME, fps: int = 25) -> dict:
    """Play the shots one after another, each for its own time. ``shots``: (file, crop box, caption, milliseconds)."""
    out.parent.mkdir(parents=True, exist_ok=True)
    partial = out.with_suffix(".partial.mp4")
    with TemporaryDirectory(prefix="animatic-", dir=out.parent) as folder:
        plan = ["ffconcat version 1.0"]
        elapsed = 0
        last = ""
        for index, (path, box, caption, duration) in enumerate(shots):
            last = f"{index:05d}.png"
            _frame(upright(path, box, max(size)), caption if captions else "", size).save(Path(folder) / last, compress_level=1)
            plan += [f"file '{last}'", f"duration {duration / 1000:.3f}"]
            elapsed += duration
        plan.append(f"file '{last}'")  # the concat demuxer ignores the time of the last entry
        (Path(folder) / "plan.txt").write_text("\n".join(plan), encoding="utf-8")
        try:
            from .video_frames import FfmpegExtractor
            done = FfmpegExtractor(ffmpeg)._run([
                ffmpeg, "-hide_banner", "-nostdin", "-v", "error", "-y", "-f", "concat", "-safe", "0",
                "-i", str(Path(folder) / "plan.txt"), "-vf", f"fps={fps},tpad=stop_mode=clone:stop_duration=600", "-t", f"{elapsed / 1000:.3f}", "-c:v", "libx264",
                "-preset", "veryfast", "-crf", "19", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
                str(partial),
            ], max(120, 60 + 4 * len(shots)))
            if done.returncode or not partial.is_file() or not partial.stat().st_size:
                raise ValueError("FFmpeg could not make the video: " + (done.stderr or b"").decode("utf-8", "replace").strip()[-400:])
            partial.replace(out)
        except subprocess.SubprocessError as error:
            raise ValueError(f"FFmpeg could not make the video: {error}") from None
        finally:
            partial.unlink(missing_ok=True)
    return {"path": str(out), "duration_ms": elapsed, "width": size[0], "height": size[1], "shots": len(shots), "bytes": out.stat().st_size}


# ---- colour ----------------------------------------------------------------------------------------------------------
_HUES = ((15, "rojo", "red"), (42, "naranja", "orange"), (68, "amarillo", "yellow"), (160, "verde", "green"),
         (195, "turquesa", "teal"), (255, "azul", "blue"), (290, "violeta", "violet"), (340, "rosa", "pink"), (361, "rojo", "red"))


def colour_name(rgb: tuple[int, int, int]) -> dict[str, str]:
    h, l, s = colorsys.rgb_to_hls(*(v / 255 for v in rgb))
    spread = max(rgb) - min(rgb)
    if l > 0.93 and spread < 24:
        return {"es": "blanco", "en": "white"}
    if l < 0.09:
        return {"es": "negro", "en": "black"}
    tone = ("claro", "light") if l > 0.68 else ("oscuro", "dark") if l < 0.32 else ("", "")
    if spread < 22 or s < 0.1:
        base = ("gris", "grey")
    else:
        base = next((es, en) for top, es, en in _HUES if h * 360 < top)
        if base[1] in ("orange", "red", "yellow") and l < 0.42 and s < 0.65:
            base = ("marrón", "brown")
    es, en = " ".join(filter(None, (base[0], tone[0]))), " ".join(filter(None, (tone[1], base[1])))
    return {"es": es, "en": en}


def palette(path: Path, count: int = 6) -> list[dict]:
    """The colours that make up a picture, by the share they cover: ``[{name, value, share}]``. Near-equal ones are merged."""
    count = max(2, min(int(count), 16))
    image = upright(path, None, 200)
    few = image.quantize(colors=min(64, count * 6), method=Image.Quantize.MAXCOVERAGE, dither=Image.Dither.NONE)
    table = few.getpalette() or []
    total = image.width * image.height
    found = [(n, tuple(table[i * 3:i * 3 + 3])) for n, i in sorted(few.getcolors() or [], reverse=True)]
    groups: list[list[Any]] = []

    def apart(a: Iterable[float], b: Iterable[float]) -> float:
        (r1, g1, b1), (r2, g2, b2) = a, b
        mean = (r1 + r2) / 2
        return ((2 + mean / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - mean) / 256) * (b1 - b2) ** 2) ** 0.5

    for amount, colour in found:
        near = min(groups, key=lambda g: apart(g[1], colour), default=None)
        if near is not None and apart(near[1], colour) < 55:
            both = near[0] + amount
            near[1] = tuple((x * near[0] + y * amount) / both for x, y in zip(near[1], colour))
            near[0] = both
        else:
            groups.append([amount, colour])
    # A small vivid colour says more about a picture than a third shade of its background.
    def weight(group: list[Any]) -> float:
        rgb = group[1]
        return (group[0] / total) ** 0.5 * (1 + (max(rgb) - min(rgb)) / 160)

    chosen = sorted(sorted(groups, key=weight, reverse=True)[:count], key=lambda g: -g[0])
    out, used = [], {}
    for amount, colour in chosen:
        rgb = tuple(int(round(v)) for v in colour)
        name = colour_name(rgb)
        used[name["es"]] = used.get(name["es"], 0) + 1
        if used[name["es"]] > 1:
            name = {k: f"{v} {used[name['es']]}" for k, v in name.items()}
        out.append({"name": name, "value": "#%02x%02x%02x" % rgb, "share": round(amount / total, 4)})
    return out


def style(title: str, colours: list[dict], lang: str = "es") -> dict:
    """The palette as the family's ``style/json`` material."""
    return {"title": title, "colors": [{"name": c["name"][lang], "names": c["name"], "value": c["value"], "share": c["share"]} for c in colours]}


__all__ = ["ContactSheetItem", "animatic", "colour_name", "key_of", "palette", "pdf", "saved_jpeg", "sheet", "style", "upright"]
