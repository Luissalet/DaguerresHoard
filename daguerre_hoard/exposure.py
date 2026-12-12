"""Exposure checks on a rendered still. Never writes to the source directory."""
from __future__ import annotations

import base64
import hashlib
import io
import math
import threading
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms, ImageOps

# Bound peak memory even when several clients request a full-resolution PNG.
_render_slot = threading.Lock()
_MAX_BYTES = 96 * 1024 * 1024
_MAX_PIXELS = 32_000_000


def _curve(ev: float) -> list[int]:
    """Apply the EV multiplier to linear light, then quantize back to sRGB."""
    def sample(v):
        s = v / 255
        linear = s / 12.92 if s <= .04045 else ((s + .055) / 1.055) ** 2.4
        value = min(1., linear * 2 ** ev)
        code = value * 12.92 if value <= .0031308 else 1.055 * value ** (1 / 2.4) - .055
        return round(code * 255)
    return [sample(v) for v in range(256)]


def _read(source: bytes) -> Image.Image:
    with Image.open(io.BytesIO(source), formats=["PNG", "JPEG", "WEBP"]) as opened:
        if opened.width * opened.height > _MAX_PIXELS or getattr(opened, "is_animated", False):
            raise ValueError("Select a single still up to 32 MP.")
        if opened.mode not in ("RGB", "RGBA", "P", "L", "LA"):
            raise ValueError("Select an RGB or greyscale photo.")
        oriented = ImageOps.exif_transpose(opened)
    alpha = "A" in oriented.mode or "transparency" in oriented.info
    photo = oriented.convert("RGBA" if alpha else "RGB")
    if profile := oriented.info.get("icc_profile"):
        color = oriented.convert("L" if oriented.mode in ("L", "LA") else "RGB")
        rgb = ImageCms.profileToProfile(color, io.BytesIO(profile), ImageCms.createProfile("sRGB"), outputMode="RGB")
        if alpha:
            rgb.putalpha(photo.getchannel("A"))
        photo = rgb
    # In particular don't copy old EXIF orientation, GPS, colour keys or profiles.
    photo.info.clear()
    return photo


def _inspect(photo: Image.Image, make_mask: bool) -> tuple[dict, str | None]:
    totals = np.zeros(2, dtype=np.int64)
    histogram = np.zeros((3, 256), dtype=np.int64)
    visible = overlap = 0
    size = photo.copy() if make_mask else None
    if size is not None:
        size.thumbnail((768, 768))
        guide = ImageOps.grayscale(size.convert("RGB")).point(lambda x: x * .48).convert("RGB")
        codes = np.zeros((guide.height, guide.width), dtype=np.uint8)
        x_edges = np.arange(guide.width) * photo.width // guide.width
    for top in range(0, photo.height, 128):
        part = np.asarray(photo.crop((0, top, photo.width, min(photo.height, top + 128))))
        valid = part[:, :, 3] > 0 if photo.mode == "RGBA" else np.ones(part.shape[:2], dtype=bool)
        visible += int(valid.sum())
        flags = np.zeros(valid.shape, dtype=np.uint8)
        for channel in range(3):
            histogram[channel] += np.bincount(part[:, :, channel][valid], minlength=256)
        for i, level in enumerate((0, 255)):
            event = (part[:, :, :3] == level) & valid[:, :, None]
            any_channel = event.any(axis=2)
            totals[i] += any_channel.sum()
            flags[any_channel] |= 1 << i
        overlap += int((flags == 3).sum())
        if size is not None:
            # Pool flags instead of resizing an overlay: even one hot pixel survives.
            rows = ((np.arange(top, top + len(flags)) + 1) * guide.height - 1) // photo.height
            np.bitwise_or.at(codes, rows, np.bitwise_or.reduceat(flags, x_edges, axis=1))
    mask = None
    if size is not None:
        for i, color in enumerate(("#00dfff", "#ff493d", "#ef4dff"), 1):
            guide.paste(color, (0, 0, *guide.size), Image.fromarray(codes == i))
        mask = _preview(guide)
    result = {key: dict(zip(("r", "g", "b"), histogram[:, level].tolist()), any=int(totals[i]))
              for i, (key, level) in enumerate((("low", 0), ("high", 255)))}
    hist = dict(zip(("r", "g", "b"), histogram.tolist()))
    return {**result, "visible": visible, "both": overlap, "histogram": hist}, mask


def _preview(photo: Image.Image) -> str:
    reduced = photo.copy()
    reduced.thumbnail((768, 768))
    output = io.BytesIO()
    reduced.save(output, "PNG")
    return base64.b64encode(output.getvalue()).decode("ascii")


def render(path: Path, ev: float, *, previews: bool, verify: bool, expected: str | None = None):
    if not math.isfinite(ev) or not -2 <= ev <= 2:
        raise ValueError("EV must be between -2 and +2.")
    with _render_slot:
        with path.open("rb") as file:
            source = file.read(_MAX_BYTES + 1)
        if len(source) > _MAX_BYTES:
            raise ValueError("Select a still up to 96 MiB.")
        digest = hashlib.sha256(source).hexdigest()
        if expected is not None and digest != expected:
            raise ValueError("Photo changed. Refresh the preview before downloading.")
        original = _read(source)
        before, _ = _inspect(original, False)
        if not before["visible"]:
            raise ValueError("There are no visible pixels.")
        table = _curve(ev) * 3
        if original.mode == "RGBA":
            table.extend(range(256))
        result = original.point(table)
        after, mask = _inspect(result, previews)
        report = {
            "width": result.width, "height": result.height, "source_sha256": digest, "ev": ev,
            "before": before, "after": after,
            "scope": "Rendered 8-bit sRGB channels at 0 and 255. No RAW sensor recovery.",
        }
        if previews:
            report["previews"] = {"before": _preview(original), "after": _preview(result), "mask": mask}
        original.close()
        png = None
        if verify:
            output = io.BytesIO()
            result.save(output, "PNG")
            png = output.getvalue()
            with Image.open(io.BytesIO(png)) as check:
                if check.mode != result.mode or check.size != result.size:
                    raise ValueError("Unexpected PNG layout.")
                for y in range(0, result.height, 128):
                    box = (0, y, result.width, min(y + 128, result.height))
                    if check.crop(box).tobytes() != result.crop(box).tobytes():
                        raise ValueError("PNG verification failed.")
                if _inspect(check, False)[0] != after:
                    raise ValueError("PNG histogram verification failed.")
            report["verified_png_sha256"] = hashlib.sha256(png).hexdigest()
        return report, png
