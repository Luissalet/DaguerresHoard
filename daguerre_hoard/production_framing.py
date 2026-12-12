"""Measure a subject against common output frames in oriented image coordinates."""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image


FORMATS = {"16:9": (16, 9), "1:1": (1, 1), "4:5": (4, 5), "9:16": (9, 16)}


def measure(path: Path, subject: list[float]) -> dict:
    from .library import ValidationError

    if (len(subject) != 4 or not all(math.isfinite(n) for n in subject)
            or not 0 <= subject[0] < subject[2] <= 1 or not 0 <= subject[1] < subject[3] <= 1):
        raise ValidationError("Set subject to [left, top, right, bottom] in 0–1 with positive width and height.")
    with Image.open(path) as source:
        width, height = source.size
        if source.getexif().get(274, 1) in (5, 6, 7, 8):
            width, height = height, width

    # A decimal boundary such as 0.29 × 100 should start at pixel 29.
    x0 = math.floor(round(subject[0] * width, 9))
    y0 = math.floor(round(subject[1] * height, 9))
    x1 = math.ceil(round(subject[2] * width, 9))
    y1 = math.ceil(round(subject[3] * height, 9))
    area = (x1 - x0) * (y1 - y0)
    if not area:
        raise ValidationError("Select a visible area of the photo.")

    def framing(w, h, cx, cy):
        left = min(width - w, max(0, round(cx - w / 2)))
        top = min(height - h, max(0, round(cy - h / 2)))
        right, bottom = left + w, top + h
        retained = max(0, min(x1, right) - max(x0, left)) * max(0, min(y1, bottom) - max(y0, top))
        return {"box": [left, top, right, bottom], "clipped": retained < area,
                "lost_pct": round(100 * (area - retained) / area, 2)}

    choices = []
    for name, (a, b) in FORMATS.items():
        scale = min(width // a, height // b)
        if not scale:
            continue
        w, h = scale * a, scale * b
        choices.append({"format": name, "center": framing(w, h, width / 2, height / 2),
                        "subject": framing(w, h, (x0 + x1) / 2, (y0 + y1) / 2)})
    return {"size": [width, height], "subject": subject, "choices": choices}
