"""Suggest shots using the indexed previews. No model, source writes or persisted choices."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from .thumbnails import thumb_path


@dataclass
class Preview:
    aspect: float
    layout: np.ndarray
    detail: float
    clipped: float


def measure(path: Path) -> Preview | None:
    try:
        with Image.open(path) as source:
            image = source.convert("RGB")
    except (OSError, ValueError):
        return None
    # Compare colour and composition at low resolution so focus changes do not break a burst.
    layout = np.asarray(image.resize((24, 24), Image.Resampling.BOX), dtype=np.float32)
    image = ImageOps.contain(image, (320, 320), Image.Resampling.LANCZOS)
    gray = np.asarray(image.convert("L"), dtype=np.float32)
    if min(gray.shape) < 3:
        return None
    # A high percentile of local contrast changes is less sensitive to isolated bright pixels
    # than the maximum. Detail is relative to the other views of this same scene.
    laplace = (4 * gray[1:-1, 1:-1] - gray[:-2, 1:-1] - gray[2:, 1:-1]
               - gray[1:-1, :-2] - gray[1:-1, 2:])
    detail = float(np.percentile(np.abs(laplace), 95))
    clipped = float(((gray <= 5) | (gray >= 250)).mean())
    return Preview(image.width / image.height, layout, detail, clipped)


def same_scene(first: Preview, candidate: Preview) -> bool:
    if abs(first.aspect / candidate.aspect - 1) > 0.05:
        return False
    # A small mean error alone merges unlike shots against the same large backdrop.
    difference = np.abs(first.layout - candidate.layout).mean(axis=2)
    return bool(difference.mean() <= 14 and np.percentile(difference, 95) <= 38)


def suggest(library, photo_ids: list[str]) -> dict:
    from .library import ValidationError

    if not 1 <= len(photo_ids) <= 250 or len({p.strip().lower() for p in photo_ids}) != len(photo_ids):
        raise ValidationError("Select 1–250 distinct photo IDs in sequence order.")
    groups = []
    anchor = None
    for photo_id in photo_ids:
        photo = library._resolve_photo(photo_id, None)
        if photo["video_id"]:
            raise ValidationError("Choose indexed photos, not video frames.")
        rating = library._load_edits(photo["id"])["rating"] or 0
        preview = measure(thumb_path(library.settings.thumbs_dir, photo["id"]))
        # Anchor every comparison to the first shot, avoiding chains of progressively different views.
        if anchor is None or preview is None or not same_scene(anchor, preview):
            groups.append([])
            anchor = preview
        groups[-1].append({
            "photo_id": photo["id"], "rating": rating,
            "detail": preview.detail if preview else None,
            "clipped_pct": round(preview.clipped * 100, 1) if preview else None,
        })

    suggested = []
    for group in groups:
        available = [item for item in group if item["rating"] != -1]

        def quality(item):
            return (item["detail"] or 0) * (1 - (item["clipped_pct"] or 0) / 100)

        best = max(available, key=lambda item: (item["rating"], quality(item)), default=None)
        if best:
            suggested.append(best["photo_id"])
        for item in group:
            item["selected"] = item is best
            if item["rating"] == -1:
                reason = "rejected"
            elif item["detail"] is None:
                reason = "unmeasured"
            elif len(group) == 1:
                reason = "unique"
            elif item is not best:
                reason = "alternative"
            elif len(available) == 1:
                reason = "eligible"
            elif any(other["rating"] < best["rating"] for other in available):
                reason = "rating"
            elif all(quality(other) == quality(best) for other in available):
                reason = "first"
            else:
                reason = "quality"
            item["reason"] = reason
    return {"photo_ids": suggested, "groups": groups}
