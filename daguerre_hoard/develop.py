"""Develops a photo from its recipe: white balance, light, colour, straightening and crop. Nothing here writes a file.

The page paints the same thing while a slider moves (``frontend/src/components/developEngine.ts``): the steps, their order and every
number are the same in both, so what is seen is what is handed over. Change one and change the other.
"""

from __future__ import annotations

import hashlib
import io
import json
import math
import threading
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageCms, ImageOps

LOOK = 1                      # goes in the name of cached pictures: raise it when the maths changes
NEUTRAL_KELVIN = 5500         # a photo the camera already developed is taken as lit at this temperature
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)
BASE_SIDE, BASE_RADIUS, BASE_EPS = 256, 8, 0.01
BAND = 2_000_000              # pixels developed at a time
LIGHT = ("exposure", "contrast", "highlights", "shadows", "whites", "blacks", "clarity", "dehaze")
COLOUR = ("temperature", "tint", "vibrance", "saturation")
_heavy = threading.Semaphore(2)

# EXIF orientation -> what turns the stored picture upright
_TURNS = {2: Image.Transpose.FLIP_LEFT_RIGHT, 3: Image.Transpose.ROTATE_180, 4: Image.Transpose.FLIP_TOP_BOTTOM, 5: Image.Transpose.TRANSPOSE,
          6: Image.Transpose.ROTATE_270, 7: Image.Transpose.TRANSVERSE, 8: Image.Transpose.ROTATE_90}


def changes(recipe: dict[str, Any] | None) -> bool:
    """Whether a recipe changes the picture at all."""
    recipe = recipe or {}
    crop = recipe.get("crop") or {}
    framed = any(abs(float(crop.get(k, d)) - d) > 1e-4 for k, d in (("left", 0.0), ("top", 0.0), ("right", 1.0), ("bottom", 1.0), ("angle", 0.0)))
    return framed or "orientation" in recipe or "temperature" in recipe or any(recipe.get(k) for k in (*LIGHT, "tint", "vibrance", "saturation"))


def mark(recipe: dict[str, Any] | None) -> str:
    """A short name for how a recipe looks; empty when it changes nothing."""
    if not changes(recipe):
        return ""
    return hashlib.sha256(json.dumps([LOOK, recipe], sort_keys=True).encode()).hexdigest()[:12]


# ---- colour ----------------------------------------------------------------------------------------------------------
def _decode(v: np.ndarray) -> np.ndarray:
    return np.where(v <= 0.04045, v / 12.92, ((np.maximum(v, 0) + 0.055) / 1.055) ** 2.4).astype(np.float32)


def _encode(v: np.ndarray) -> np.ndarray:
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * np.maximum(v, 0.0031308) ** (1 / 2.4) - 0.055).astype(np.float32)


def _white(kelvin: float) -> np.ndarray:
    """Linear sRGB of a black body, after the usual cubic fits of its chromaticity."""
    t = min(max(float(kelvin), 1667.0), 25000.0)
    if t < 4000:
        x = -0.2661239e9 / t**3 - 0.2343589e6 / t**2 + 0.8776956e3 / t + 0.179910
    else:
        x = -3.0258469e9 / t**3 + 2.1070379e6 / t**2 + 0.2226347e3 / t + 0.240390
    if t < 2222:
        y = -1.1063814 * x**3 - 1.34811020 * x**2 + 2.18555832 * x - 0.20219683
    elif t < 4000:
        y = -0.9549476 * x**3 - 1.37418593 * x**2 + 2.09137015 * x - 0.16748867
    else:
        y = 3.0817580 * x**3 - 5.87338670 * x**2 + 3.75112997 * x - 0.37001483
    big_x, big_z = x / y, (1 - x - y) / y
    return np.array([3.2406 * big_x - 1.5372 - 0.4986 * big_z, -0.9689 * big_x + 1.8758 + 0.0415 * big_z, 0.0557 * big_x - 0.2040 + 1.0570 * big_z])


def gains(temperature: float | None, tint: float | None) -> np.ndarray:
    """What each channel is multiplied by. A higher temperature warms the picture, a positive tint takes it to magenta."""
    out = np.ones(3)
    if temperature:
        out = _white(NEUTRAL_KELVIN) / np.maximum(_white(temperature), 0.02)
    out[1] *= 2 ** (-(tint or 0) / 150 * 0.6)
    return (out / float(out @ LUMA)).astype(np.float32)


# ---- light -----------------------------------------------------------------------------------------------------------
def _box(a: np.ndarray, r: int) -> np.ndarray:
    """Mean over a square window, cut at the borders."""
    for axis in (0, 1):
        n = a.shape[axis]
        total = np.concatenate([np.zeros_like(np.take(a, [0], axis)), np.cumsum(a, axis, dtype=np.float64)], axis)
        hi, lo = np.minimum(np.arange(n) + r + 1, n), np.maximum(np.arange(n) - r, 0)
        shape = [-1 if k == axis else 1 for k in range(a.ndim)]
        a = (np.take(total, hi, axis) - np.take(total, lo, axis)) / (hi - lo).reshape(shape)
    return a


def base_of(image: Image.Image) -> tuple[np.ndarray, np.ndarray]:
    """Two small maps that turn a pixel's lightness into the lightness of the area it is in, without crossing edges."""
    scale = BASE_SIDE / max(image.size)
    size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
    small = np.asarray(image.resize(size, Image.Resampling.BOX), np.float32) / 255
    light = _encode(_decode(small) @ LUMA).astype(np.float64)
    mean = _box(light, BASE_RADIUS)
    spread = _box(light * light, BASE_RADIUS) - mean * mean
    a = spread / (spread + BASE_EPS)
    b = mean * (1 - a)
    return _box(a, BASE_RADIUS).astype(np.float32), _box(b, BASE_RADIUS).astype(np.float32)


def _grown(small: np.ndarray, width: int, top: int, rows: int, height: int) -> np.ndarray:
    """Bilinear, sampled at pixel centres as a texture is."""
    h, w = small.shape
    y = np.clip((np.arange(top, top + rows) + 0.5) / height * h - 0.5, 0, h - 1)
    x = np.clip((np.arange(width) + 0.5) / width * w - 0.5, 0, w - 1)
    y0, x0 = np.floor(y).astype(int), np.floor(x).astype(int)
    y1, x1 = np.minimum(y0 + 1, h - 1), np.minimum(x0 + 1, w - 1)
    fy, fx = (y - y0)[:, None].astype(np.float32), (x - x0)[None].astype(np.float32)
    over = small[y0][:, x0] * (1 - fx) + small[y0][:, x1] * fx
    under = small[y1][:, x0] * (1 - fx) + small[y1][:, x1] * fx
    return over * (1 - fy) + under * fy


def tones(pixels: np.ndarray, light: np.ndarray, recipe: dict[str, Any], gain: np.ndarray) -> np.ndarray:
    """``pixels`` as sRGB 0..1 and ``light``, the lightness of the area each is in. Returns sRGB 0..1."""
    v = {k: float(recipe.get(k) or 0) for k in (*LIGHT, "vibrance", "saturation")}
    push = np.float32(2 ** v["exposure"])
    veil = v["dehaze"] / 100 * 0.08

    def unveil(x: np.ndarray) -> np.ndarray:
        return np.maximum((x - veil) / (1 - veil), 0) if veil >= 0 else x * (1 + veil) - veil * 0.9

    rgb = unveil(_decode(pixels) * gain * push)
    grey = rgb @ LUMA
    tone = _encode(grey)
    area = _encode(unveil(_decode(light) * push))
    near = np.clip(area, 0, 1)
    flat = np.clip(tone, 0, 1)
    out = tone + v["shadows"] / 100 * 0.20 * np.exp(-(((near - 0.22) / 0.20) ** 2))
    out += v["highlights"] / 100 * 0.20 * np.exp(-(((near - 0.80) / 0.20) ** 2))
    out += min(v["highlights"], 0) / 100 * 0.6 * np.maximum(area - 1, 0)
    out += v["whites"] / 100 * 0.16 * flat**4 + v["blacks"] / 100 * 0.16 * (1 - flat) ** 4
    out += v["clarity"] / 100 * 0.7 * (tone - area) * (1 - (2 * near - 1) ** 2)
    x = np.clip(out, 0, 1)
    out += v["contrast"] / 100 * (0.75 if v["contrast"] > 0 else 0.6) * (x * x * (3 - 2 * x) - x)
    rgb = rgb * np.minimum(_decode(np.maximum(out, 0)) / np.maximum(grey, 1e-4), 24)[..., None]
    grey = (rgb @ LUMA)[..., None]
    high = rgb.max(-1, keepdims=True)
    chroma = (high - rgb.min(-1, keepdims=True)) / np.maximum(high, 1e-4)
    much = (1 + v["saturation"] / 100) * (1 + v["vibrance"] / 100 * 0.9 * (1 - chroma)) * (1 + 0.25 * max(v["dehaze"], 0) / 100)
    return _encode(np.clip(grey + (rgb - grey) * much, 0, 1))


# ---- frame -----------------------------------------------------------------------------------------------------------
def straighten_scale(width: float, height: float, angle: float) -> float:
    """How much a turned picture grows so that it still covers its whole frame."""
    a = abs(math.radians(angle))
    return math.cos(a) + math.sin(a) * max(width / height, height / width)


def frame(image: Image.Image, crop: dict[str, float] | None) -> Image.Image:
    crop = crop or {}
    width, height = image.size
    left, top, right, bottom = (float(crop.get(k, d)) for k, d in (("left", 0), ("top", 0), ("right", 1), ("bottom", 1)))
    angle = float(crop.get("angle") or 0)
    box = (round(left * width), round(top * height), max(round(right * width), round(left * width) + 1), max(round(bottom * height), round(top * height) + 1))
    if not angle:
        return image if box == (0, 0, width, height) else image.crop(box)
    grow, turn = straighten_scale(width, height, angle), math.radians(angle)
    cos, sin = math.cos(turn) / grow, math.sin(turn) / grow
    cx, cy, ox, oy = width / 2, height / 2, box[0], box[1]
    # where each pixel of the result comes from: a positive angle turns the picture clockwise
    matrix = (cos, sin, cx + cos * (ox - cx) + sin * (oy - cy), -sin, cos, cy - sin * (ox - cx) + cos * (oy - cy))
    return image.transform((box[2] - box[0], box[3] - box[1]), Image.Transform.AFFINE, matrix, Image.Resampling.BICUBIC)


def opened(path: Path, long_edge: int = 0, orientation: int | None = None) -> Image.Image:
    """The photo upright and in sRGB. ``orientation`` takes the place of the one in the file."""
    with Image.open(path) as source:
        if long_edge:
            source.draft("RGB", (long_edge, long_edge))
        profile = source.info.get("icc_profile")
        if orientation:
            source.load()
            image = source.transpose(_TURNS[orientation]) if orientation in _TURNS else source.copy()
        else:
            image = ImageOps.exif_transpose(source)
        if long_edge:
            image.thumbnail((long_edge, long_edge), Image.Resampling.LANCZOS)
        if image.mode in ("RGBA", "LA", "P"):
            image = image.convert("RGBA")
            flat = Image.new("RGB", image.size, (255, 255, 255))
            flat.paste(image, mask=image.getchannel("A"))
            image = flat
        if profile and image.mode in ("RGB", "L", "CMYK"):
            try:
                return ImageCms.profileToProfile(image, io.BytesIO(profile), ImageCms.createProfile("sRGB"), outputMode="RGB")
            except (ImageCms.PyCMSError, OSError):
                pass
        return image.convert("RGB")


def develop(image: Image.Image, recipe: dict[str, Any] | None) -> Image.Image:
    """``image`` comes from :func:`opened` with the recipe's own orientation."""
    recipe = recipe or {}
    if any(recipe.get(k) for k in (*LIGHT, "tint", "vibrance", "saturation")) or "temperature" in recipe:
        slope, rest = base_of(image)
        gain = gains(recipe.get("temperature"), recipe.get("tint"))
        source = np.asarray(image)
        height, width = source.shape[:2]
        out = np.empty_like(source)
        rows = max(1, BAND // width)
        for top in range(0, height, rows):
            part = source[top:top + rows].astype(np.float32) / 255
            tone = _encode(_decode(part) @ LUMA)
            light = _grown(slope, width, top, len(part), height) * tone + _grown(rest, width, top, len(part), height)
            out[top:top + rows] = np.rint(tones(part, np.clip(light, 0, 1), recipe, gain) * 255).astype(np.uint8)
        image = Image.fromarray(out)
    return frame(image, recipe.get("crop"))


def picture(path: Path, recipe: dict[str, Any] | None, long_edge: int = 0) -> Image.Image:
    """The developed photo with its longest side at most ``long_edge``."""
    recipe = recipe or {}
    crop = recipe.get("crop") or {}
    kept = min(float(crop.get("right", 1)) - float(crop.get("left", 0)), float(crop.get("bottom", 1)) - float(crop.get("top", 0)))
    with _heavy:
        # a tight crop is read larger, so that what is left still has the size asked for
        image = develop(opened(path, round(long_edge / max(kept, 0.1)) if long_edge else 0, recipe.get("orientation")), recipe)
    if long_edge:
        image.thumbnail((long_edge, long_edge), Image.Resampling.LANCZOS)
    return image


def jpeg(image: Image.Image, quality: int = 88) -> bytes:
    data = io.BytesIO()
    image.save(data, "JPEG", quality=quality, **({"subsampling": 0} if quality >= 95 else {}))
    return data.getvalue()


# ---- a starting point ------------------------------------------------------------------------------------------------
def suggest(path: Path, orientation: int | None = None) -> dict[str, Any]:
    """A moderate correction read from the photo: how light it is, how much of the range it uses and its colour cast."""
    pixels = _decode(np.asarray(opened(path, 512, orientation), np.float32) / 255).reshape(-1, 3)
    grey = pixels @ LUMA
    low, dark, middle, bright, high = np.percentile(grey, (0.5, 10, 50, 90, 99.5))
    recipe: dict[str, Any] = {}
    # the middle goes half way to a normal exposure, and the lightest parts are not burnt to get there
    wanted = 0.5 * math.log2(0.18 / max(float(middle), 1e-3))
    room = math.log2(1.25 / max(float(high), 1e-3))
    exposure = float(np.clip(min(wanted, max(room, 0)), -1.0, 1.5))
    push = 2**exposure
    ends = {k: float(_encode(np.array(v * push))) for k, v in (("low", low), ("dark", dark), ("bright", bright), ("high", high))}
    if abs(exposure) >= 0.05:
        recipe["exposure"] = round(exposure, 2)
    for key, value in (("shadows", (0.22 - ends["dark"]) * 220), ("highlights", (0.86 - ends["bright"]) * 260 if ends["bright"] > 0.86 else 0),
                       ("blacks", -ends["low"] * 260 if ends["low"] > 0.04 else 0), ("whites", (0.97 - ends["high"]) * 220 if ends["high"] < 0.97 else 0),
                       ("contrast", (0.62 - (ends["bright"] - ends["dark"])) * 60)):
        value = int(round(float(np.clip(value, -45, 45))))
        if abs(value) >= 4:
            recipe[key] = value
    spread = pixels.max(1) - pixels.min(1)
    calm = pixels[(spread < np.percentile(spread, 60)) & (grey > 0.02) & (grey < 0.9)]     # the least coloured part tells the light
    if len(calm) > 200:
        cast = calm.mean(0)
        best = min(range(3600, 8600, 100), key=lambda t: abs(math.log(max(cast[0] * _white(NEUTRAL_KELVIN)[0] / _white(t)[0], 1e-6)
                                                                     / max(cast[2] * _white(NEUTRAL_KELVIN)[2] / _white(t)[2], 1e-6))))
        kelvin = int(round((NEUTRAL_KELVIN + (best - NEUTRAL_KELVIN) * 0.5) / 50) * 50)
        if abs(kelvin - NEUTRAL_KELVIN) >= 150:
            recipe["temperature"] = kelvin
    colour = float(((pixels.max(1) - pixels.min(1)) / np.maximum(pixels.max(1), 1e-4)).mean())
    if colour > 0.06:                                      # not a black and white photo
        recipe["vibrance"] = int(round(float(np.clip((0.55 - colour) * 50, 0, 25))))
        if not recipe["vibrance"]:
            del recipe["vibrance"]
    return recipe
