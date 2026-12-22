"""The library's side of developing: which picture stands for a photo once it has a recipe (``develop.py`` paints it)."""

from __future__ import annotations

import base64
from pathlib import Path
from typing import Any

from PIL import Image

from . import develop
from . import xmp as xmplib
from .contact_sheet import encode_jpeg_under
from .hoard_link.atomic import write_bytes_atomic
from .thumbnails import THUMB_LONG_SIDE, THUMB_QUALITY, thumb_path

FORMATS = {"jpg": "image/jpeg", "png": "image/png"}


def thumbnail(thumbs_dir: Path, photo_id: str, source: Path, recipe: dict[str, Any] | None) -> Path:
    """The thumbnail of the photo as it is developed: the plain one when it has no recipe or its drive is not there."""
    plain, name = thumb_path(thumbs_dir, photo_id), develop.mark(recipe)
    if not name:
        return plain
    path = plain.with_name(f"{photo_id}.{name}.webp")
    if path.is_file():
        return path
    try:
        image = develop.picture(source, recipe, THUMB_LONG_SIDE)
    except OSError:
        return plain
    import io
    data = io.BytesIO()
    image.save(data, "WEBP", quality=THUMB_QUALITY)
    forget(thumbs_dir, photo_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    write_bytes_atomic(path, data.getvalue(), fsync=False)
    return path


def forget(thumbs_dir: Path, photo_id: str) -> None:
    for old in thumb_path(thumbs_dir, photo_id).parent.glob(f"{photo_id}.*.webp"):
        old.unlink(missing_ok=True)


def finished(folder: Path, source: Path, recipe: dict[str, Any] | None, long_edge: int = 0, kind: str = "jpg") -> Path:
    """The developed photo as a file to hand over, made once for each recipe."""
    from .renders import key_of
    info = source.stat()
    path = folder / key_of("developed", str(source), info.st_mtime_ns, info.st_size, develop.mark(recipe), long_edge, kind) / f"photo.{kind}"
    if not path.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        partial = path.with_name("partial." + kind)
        develop.picture(source, recipe, long_edge).save(partial, **({"quality": 95 if not long_edge else 90, "subsampling": 0} if kind == "jpg" else {}))
        partial.replace(path)
    return path


class DevelopMixin:
    """Mixed into ``Library``: expects ``self.conn``, ``self.settings``, ``self._resolve_photo`` and the edits."""

    def recipe_of(self, photo_id: str) -> dict[str, Any]:
        return self._load_edits(photo_id)["recipe"]

    def thumbnail_url(self, photo_id: str) -> str:
        """The address changes with the recipe, so nobody keeps looking at the old picture."""
        row = self.conn.execute("SELECT recipe FROM photo_edits WHERE photo_id = ? AND recipe != '{}'", (photo_id,)).fetchone()
        name = develop.mark(self.recipe_of(photo_id)) if row else ""
        return f"/api/photos/{photo_id}/thumbnail" + (f"?v={name}" if name else "")

    def thumbnail_file(self, photo_id: str) -> Path:
        row = self._resolve_photo(photo_id, None)
        return thumbnail(self.settings.thumbs_dir, row["id"], Path(row["path"]), {} if row["video_id"] else self.recipe_of(row["id"]))

    def _original(self, photo_id: str) -> tuple[Any, Path]:
        from .library import NotFoundError
        row = self._resolve_photo(photo_id, None)
        path = Path(row["path"])
        if not path.is_file():
            raise NotFoundError(f"the original file is not reachable right now: {path}")
        return row, path

    def developed_file(self, photo_id: str, kind: str = "jpg", long_edge: int = 0) -> tuple[Path, str]:
        from .library import ValidationError
        if kind not in FORMATS:
            raise ValidationError("format is jpg or png.")
        row, path = self._original(photo_id)
        made = finished(self.settings.data_dir / "exports", path, self.recipe_of(row["id"]), max(0, min(int(long_edge or 0), 20000)), kind)
        return made, f"{path.stem}.{kind}"

    def _clean_recipe(self, patch: Any) -> dict[str, Any]:
        from .library import ValidationError
        try:
            return xmplib.validate_recipe_patch(patch)
        except xmplib.XmpError as error:
            raise ValidationError(str(error)) from None

    def suggest_recipe(self, photo_id: str) -> dict[str, Any]:
        """A moderate correction measured on the photo, on top of the crop and the rotation it already has."""
        row, path = self._original(photo_id)
        now = self.recipe_of(row["id"])
        return {**{k: now[k] for k in ("crop", "orientation") if k in now}, **develop.suggest(path, now.get("orientation"))}

    def develop_look(self, photo_id: str, recipe: dict[str, Any] | None = None, *, auto: bool = False, compare: bool = True, size: int = 1024) -> dict[str, Any]:
        """How the photo would look with some settings, without saving them."""
        row, path = self._original(photo_id)
        saved = self.recipe_of(row["id"])
        start = self.suggest_recipe(row["id"]) if auto else saved
        whole, _ = xmplib.merge_recipe(start, self._clean_recipe(recipe or {}))
        size = max(256, min(int(size or 1024), 1600))
        after = develop.picture(path, whole, size // 2 if compare else size)
        if compare:
            before = develop.picture(path, saved, size // 2)
            gap = 12
            both = Image.new("RGB", (before.width + gap + after.width, max(before.height, after.height)), (32, 32, 31))
            both.paste(before, (0, 0))
            both.paste(after, (before.width + gap, 0))
            after = both
        patch = {key: whole.get(key) for key in (*saved, *(k for k in whole if k not in saved)) if saved.get(key) != whole.get(key)}
        return {"ok": True, "photo_id": row["id"], "uri": f"hoard://daguerre/photo/{row['id']}", "saved": saved, "recipe": whole, "changes": patch,
                "shows": "left: as it is now; right: with these settings" if compare else "with these settings",
                "_image": {"data": base64.b64encode(encode_jpeg_under(after, 400_000)).decode("ascii"), "mime": "image/jpeg"}}

    def develop_many(self, photo_ids: list[str], recipe: dict[str, Any] | None = None, from_photo: str = "") -> dict[str, Any]:
        """The same light and colour on several photos. Crop and rotation belong to each photo and are left alone."""
        from .library import NotFoundError, ValidationError
        if not isinstance(photo_ids, list) or not photo_ids or len(photo_ids) > 500:
            raise ValidationError("photo_ids: from 1 to 500 photo ids.")
        if from_photo:
            source = self.recipe_of(self._resolve_photo(from_photo, None)["id"])
            patch = {key: source.get(key) for key in (*develop.LIGHT, *develop.COLOUR)}
        else:
            patch = {key: value for key, value in self._clean_recipe(recipe or {}).items() if key not in ("crop", "orientation")}
        if not patch:
            raise ValidationError("Give the settings to use (recipe) or the photo to copy them from (from_photo).")
        done, failed = [], []
        for photo_id in dict.fromkeys(photo_ids):
            try:
                self.set_edits(photo_id, {"recipe": patch})
                done.append(photo_id)
            except (NotFoundError, ValidationError, OSError):
                failed.append(photo_id)
        return {"ok": not failed, "updated": done, "failed": failed, "recipe": {k: v for k, v in patch.items() if v is not None}}
