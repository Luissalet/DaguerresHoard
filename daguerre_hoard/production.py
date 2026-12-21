"""Ordered photo boards, retained originals and revisioned production references."""

from __future__ import annotations

import hashlib
import io
import json
import mimetypes
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote
from zipfile import ZipFile

from PIL import Image, ImageOps

from .hoard_link.fam_related import fold


_SHOT_DURATION_SQL = "COALESCE((SELECT SUM(json_extract(value, '$.duration_ms')) FROM json_each(v.shots)), 0)"


def fingerprint(data) -> str:
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def copy_with_digest(source: Path, destination: Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    with source.open("rb") as original, destination.open("wb") as copy:
        for chunk in iter(lambda: original.read(1024 * 1024), b""):
            copy.write(chunk)
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


class ProductionMixin:
    def suggest_production_photos(self, photo_ids: list[str]) -> dict:
        from .production_picks import suggest

        return suggest(self, photo_ids)

    def _production_original(self, photo_id: str) -> dict:
        from .library import NotFoundError

        photo = self._resolve_photo(photo_id, None)
        source = Path(photo["path"])
        folder = self.settings.data_dir / "production-originals"
        folder.mkdir(exist_ok=True)
        try:
            with TemporaryDirectory(dir=folder) as directory:
                copied = Path(directory) / "original"
                digest, size = copy_with_digest(source, copied)
                filename = digest + source.suffix.lower()
                original = folder / filename
                if not original.is_file():
                    copied.replace(original)
        except OSError as error:
            raise NotFoundError("The original photo is not reachable.") from error
        return {
            "source": {"uri": "hoard://daguerre/photo/" + quote(photo["id"], safe=""), "revision": digest},
            "name": source.name,
            "original": filename,
            "mime": mimetypes.guess_type(source.name)[0] or "application/octet-stream",
            "size_bytes": size,
            "caption": photo["caption"] or "",
        }

    def list_production_boards(self, q: str = "") -> list[dict]:
        query = fold(q.strip())
        rows = self.conn.execute(
            "SELECT b.id, b.title, b.revision, json_array_length(v.shots) AS shot_count, "
            f"{_SHOT_DURATION_SQL} AS duration_ms, "
            "json_extract(v.shots, '$[0].key') AS cover_key FROM production_boards b "
            "JOIN production_board_versions v ON v.board_id = b.id AND v.revision = b.revision "
            "ORDER BY b.rowid DESC"
        )
        result = []
        for row in rows:
            if query not in fold(row["title"]):
                continue
            item = dict(row)
            key = item.pop("cover_key")
            item["cover_url"] = self._production_asset_url(row["id"], key, row["revision"], "preview") if key else None
            result.append(item)
        return result

    @staticmethod
    def _production_asset_url(board_id: str, key: str, revision: str, asset: str) -> str:
        return f"/photos/api/production/{board_id}/shots/{key}/{asset}?revision={revision}"

    def _read_production_board(self, board_id: str, revision: str | None = None) -> dict:
        from .library import NotFoundError

        row = self.conn.execute(
            "SELECT b.title, v.revision, v.shots FROM production_boards b "
            "JOIN production_board_versions v ON v.board_id = b.id "
            "AND v.revision = COALESCE(?, b.revision) WHERE b.id = ?",
            (revision, board_id),
        ).fetchone()
        if row is None:
            raise NotFoundError("Production board or revision not found.")
        return {"id": board_id, "title": row["title"], "revision": row["revision"], "shots": json.loads(row["shots"])}

    @staticmethod
    def _production_ref(board_id: str, revision: str, shot: str | None = None) -> dict:
        locator = f"revision:{revision}"
        if shot is not None:
            locator += f"/shot:{shot}"
        return {"uri": f"hoard://daguerre/board/{board_id}", "revision": revision, "locator": locator}

    @staticmethod
    def _production_revision_uri(board_id: str, revision: str) -> str:
        return f"hoard://daguerre/board-revision/{board_id}-{revision}"

    def _production_delivery_summaries(self, board_id: str, revision: str | None = None) -> dict:
        deliveries = {}
        for row in self.conn.execute(
            "SELECT revision, target, json_extract(receipt, '$.status') AS status, "
            "json_extract(receipt, '$.result') AS result "
            "FROM production_sends WHERE board_id = ? AND (? IS NULL OR revision = ?) "
            "ORDER BY rowid DESC", (board_id, revision, revision),
        ):
            by_target = deliveries.setdefault(row["revision"], {})
            delivery = by_target.setdefault(row["target"], {"target": row["target"], "status": row["status"]})
            if row["status"] == "done" and row["result"] and "result" not in delivery:
                delivery["result"] = json.loads(row["result"])
        return deliveries

    def _confirmed_production_deliveries(self, board_id: str, revision: str) -> list[dict]:
        summaries = self._production_delivery_summaries(board_id, revision).get(revision, {})
        return [{"target": target, "ref": summary["result"]}
                for target, summary in sorted(summaries.items()) if "result" in summary]

    def list_production_revisions(self, board_id: str) -> list[dict]:
        self._read_production_board(board_id)
        deliveries = self._production_delivery_summaries(board_id)
        return [{
            "ref": self._production_ref(board_id, row["revision"]),
            "shot_count": row["shot_count"], "current": bool(row["current"]),
            "duration_ms": row["duration_ms"],
            "deliveries": list(deliveries.get(row["revision"], {}).values()),
        } for row in self.conn.execute(
            "SELECT v.revision, json_array_length(v.shots) AS shot_count, (b.revision = v.revision) AS current, "
            f"{_SHOT_DURATION_SQL} AS duration_ms "
            "FROM production_board_versions v JOIN production_boards b ON b.id = v.board_id "
            "WHERE v.board_id = ? ORDER BY v.rowid DESC", (board_id,),
        )]

    def get_production_board(self, board_id: str, revision: str | None = None) -> dict:
        board = self._read_production_board(board_id, revision)
        revision = board["revision"]
        board["ref"] = {"uri": f"hoard://daguerre/board/{board_id}", "revision": revision}
        board["revision_ref"] = self._production_ref(board_id, revision)
        board["revision_uri"] = self._production_revision_uri(board_id, revision)
        project = self.still_project_for_shots(board["shots"])
        if project is not None:
            board["source_project"] = project
        elapsed = 0
        shots = []
        for shot in board["shots"]:
            start = elapsed
            elapsed += shot["duration_ms"]
            shots.append({
                **{key: value for key, value in shot.items() if key != "original"},
                "start_ms": start, "end_ms": elapsed,
                "preview_url": self._production_asset_url(board_id, shot["key"], revision, "preview"),
                **({"frame_url": self._production_asset_url(board_id, shot["key"], revision, "frame.png")}
                   if "framing" in shot else {}),
                "original_url": self._production_asset_url(board_id, shot["key"], revision, "original"),
                "ref": self._production_ref(board_id, revision, shot["key"]),
            })
        board["total_duration_ms"] = elapsed
        board["shots"] = shots
        return board

    def related_production_revision(self, board_id: str, revision: str | None = None) -> dict:
        from .hoard_link import fam_related

        board = self._read_production_board(board_id, revision)
        result = fam_related.related(
            uri=self._production_revision_uri(board_id, board["revision"]), title=board["title"],
            text="\n".join(shot["caption"] for shot in board["shots"]),
            scope={"sphere": "personal"}, exclude_app="daguerre", timeout_s=4,
        )
        return {**result, "confirmed_deliveries": self._confirmed_production_deliveries(board_id, board["revision"])}

    def publish_production_revision(self, board_id: str, revision: str | None = None) -> dict:
        from .hoard_link import fam_know

        board = self._read_production_board(board_id, revision)
        ref = self._production_ref(board_id, board["revision"])
        uri = self._production_revision_uri(board_id, ref["revision"])
        text = [f"{index}. {shot['caption'] or shot['name']}" for index, shot in enumerate(board["shots"], 1)]
        deliveries = self._confirmed_production_deliveries(board_id, ref["revision"])
        for delivery in deliveries:
            destination = delivery["ref"]
            locator = destination.get("locator")
            address = destination["uri"] + ("#" + quote(locator, safe="") if locator else "")
            text.append(f"{delivery['target'].capitalize()} · {address}")
        item = {
            "uri": uri, "kind": "entity", "title": board["title"],
            "text": "\n".join(text),
            "scope": {"sphere": "personal"}, "by_app": "daguerre",
            "source": {**ref, "record_type": "production-revisions"},
            "meta": {"entity_type": "board", "revision": ref["revision"], "shot_count": len(board["shots"])},
        }
        if deliveries:
            item["meta"]["deliveries"] = deliveries
        result = fam_know.remember(item, idempotency_key="daguerre-board-" + fingerprint(item), timeout_s=5)
        return {"uri": uri, "revision": ref["revision"], "ok": result["ok"], "queued": result.get("queued", False),
                "delivery_count": len(deliveries)}

    def compare_production_versions(self, board_id: str, revision: str, against: str | None = None) -> dict:
        before = self.get_production_board(board_id, revision)
        after = self.get_production_board(board_id, against)
        prior = {shot["key"]: {**shot, "position": index} for index, shot in enumerate(before["shots"], 1)}
        later = {shot["key"]: {**shot, "position": index} for index, shot in enumerate(after["shots"], 1)}
        changes = []
        fields = {"position": "moved", "source": "photo", "caption": "caption", "duration_ms": "duration",
                  "frame_origin": "origin", "framing": "framing"}
        for key in dict.fromkeys([*later, *prior]):
            previous, current = prior.get(key), later.get(key)
            if previous is None:
                kinds = ["added"]
            elif current is None:
                kinds = ["removed"]
            else:
                kinds = [kind for field, kind in fields.items() if previous.get(field) != current.get(field)]
            if kinds:
                changes.append({"key": key, "kinds": kinds, "before": previous, "after": current})
        return {"before": before["revision_ref"], "after": after["revision_ref"], "changes": changes}

    def _save_production_version(self, conn, board_id: str, shots: list[dict]) -> str:
        revision = fingerprint(shots)
        conn.execute(
            "INSERT OR IGNORE INTO production_board_versions(board_id, revision, shots) VALUES (?, ?, ?)",
            (board_id, revision, json.dumps(shots, ensure_ascii=False)),
        )
        from .library import _now

        conn.execute("UPDATE production_boards SET revision = ?, updated_at = ? WHERE id = ?", (revision, _now(), board_id))
        return revision

    def _capture_production_shots(self, photo_ids: list[str], album_id: str | None = None) -> list[dict]:
        from .library import ValidationError

        if not photo_ids:
            raise ValidationError("Select at least one photo.")
        frames = {row["photo_id"]: json.loads(row["frame"]) for row in self.conn.execute(
            "SELECT photo_id, frame FROM album_frames WHERE album_id = ?", (album_id,),
        )} if album_id else {}
        shots = []
        for photo_id in photo_ids:
            shot = {"key": uuid.uuid4().hex, "duration_ms": 2000, **self._production_original(photo_id)}
            frame = frames.get(photo_id)
            if frame:
                shot["frame_origin"] = {"source": frame["source"], "at_ms": frame["at_ms"]}
            shots.append(shot)
        return shots

    def create_production_board(self, title: str, photo_ids: list[str], album_id: str | None = None) -> dict:
        return self._store_production_board(title, self._capture_production_shots(photo_ids, album_id))

    @staticmethod
    def _select_production_shots(shots: list[dict], shot_keys: list[str] | None) -> list[dict]:
        if shot_keys is None:
            return shots
        selected = set(shot_keys)
        return [shot for shot in shots if shot["key"] in selected]

    def copy_production_board(self, board_id: str, revision: str | None = None, title: str | None = None,
                              shot_keys: list[str] | None = None) -> dict:
        from .library import ValidationError

        board = self._read_production_board(board_id, revision)
        shots = self._select_production_shots(board["shots"], shot_keys)
        if shot_keys is not None and not shots:
            raise ValidationError("Select at least one shot from this revision.")
        return self._store_production_board(title or f"{board['title']} (copy)", shots)

    def _store_production_board(self, title: str, shots: list[dict]) -> dict:
        board_id = uuid.uuid4().hex
        with self.conn as conn:
            conn.execute("INSERT INTO production_boards(id, title, revision) VALUES (?, ?, '')",
                         (board_id, title.strip() or "Photo selection"))
            self._save_production_version(conn, board_id, shots)
        return self.get_production_board(board_id)

    def append_production_photos(self, board_id: str, photo_ids: list[str], album_id: str | None = None) -> dict:
        self._read_production_board(board_id)
        additions = self._capture_production_shots(photo_ids, album_id)
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            board = self._read_production_board(board_id)
            self._save_production_version(conn, board_id, [*board["shots"], *additions])
        return self.get_production_board(board_id)

    def append_production_board_shots(self, board_id: str, source_id: str, source_revision: str | None = None,
                                      shot_keys: list[str] | None = None) -> dict:
        from .library import ValidationError

        source = self._read_production_board(source_id, source_revision)
        selected = self._select_production_shots(source["shots"], shot_keys)
        if not selected:
            raise ValidationError("Select at least one shot from the source board.")
        additions = [{**shot, "key": uuid.uuid4().hex} for shot in selected]
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            board = self._read_production_board(board_id)
            revision = self._save_production_version(conn, board_id, [*board["shots"], *additions])
        result = self.get_production_board(board_id, revision)
        result["appended_shot_keys"] = [shot["key"] for shot in additions]
        return result

    def reorder_production_shots(self, board_id: str, keys: list[str],
                                 remove_keys: list[str] | None = None) -> dict:
        removed = set(remove_keys or ())
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            board = self._read_production_board(board_id)
            shots = {shot["key"]: shot for shot in board["shots"] if shot["key"] not in removed}
            ordered = [shots.pop(key) for key in dict.fromkeys(keys) if key in shots]
            self._save_production_version(conn, board_id, [*ordered, *shots.values()])
        return self.get_production_board(board_id)

    def duplicate_production_shot(self, board_id: str, key: str) -> dict:
        from .library import NotFoundError

        copied_key = uuid.uuid4().hex
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            shots = self._read_production_board(board_id)["shots"]
            index = next((position for position, shot in enumerate(shots) if shot["key"] == key), None)
            if index is None:
                raise NotFoundError("Shot not found.")
            shots.insert(index + 1, {**shots[index], "key": copied_key})
            self._save_production_version(conn, board_id, shots)
        return {**self.get_production_board(board_id), "copied_shot_key": copied_key}

    def restore_production_revision(self, board_id: str, revision: str) -> dict:
        saved = self.get_production_board(board_id, revision)
        with self.conn as conn:
            from .library import _now

            conn.execute("UPDATE production_boards SET revision = ?, updated_at = ? WHERE id = ?", (saved["revision"], _now(), board_id))
        return saved

    def restore_production_shot(self, board_id: str, key: str, revision: str) -> dict:
        from .library import NotFoundError

        previous = self._read_production_board(board_id, revision)["shots"]
        match = next(((index, shot) for index, shot in enumerate(previous) if shot["key"] == key), None)
        if match is None:
            raise NotFoundError("Shot not found in the selected revision.")
        position, original = match
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            shots = self._read_production_board(board_id)["shots"]
            current = next((index for index, shot in enumerate(shots) if shot["key"] == key), None)
            if current is None:
                shots.insert(position, original)
            else:
                shots[current] = original
            self._save_production_version(conn, board_id, shots)
        return self.get_production_board(board_id)

    def update_production_shot(self, board_id: str, key: str, *, photo_id: str | None = None,
                               caption: str | None = None, duration_ms: int | None = None) -> dict:
        from .library import NotFoundError

        replacement = self._production_original(photo_id) if photo_id is not None else {}
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            board = self._read_production_board(board_id)
            shot = next((entry for entry in board["shots"] if entry["key"] == key), None)
            if shot is None:
                raise NotFoundError("Shot not found.")
            if replacement and replacement["source"] != shot["source"]:
                shot.pop("frame_origin", None)
                shot.pop("framing", None)
            # The caption belongs to the shot: a new photo only brings its own when the shot had none.
            shot.update({**replacement, "caption": shot.get("caption") or replacement.get("caption", "")} if replacement else {})
            if caption is not None:
                shot["caption"] = caption.strip()
            if duration_ms is not None:
                shot["duration_ms"] = duration_ms
            self._save_production_version(conn, board_id, board["shots"])
        return self.get_production_board(board_id)

    def set_production_shot_durations(self, board_id: str, duration_ms: int,
                                      shot_keys: list[str] | None = None) -> dict:
        from .library import ValidationError

        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            shots = self._read_production_board(board_id)["shots"]
            selected = self._select_production_shots(shots, shot_keys)
            if not selected:
                raise ValidationError("Select at least one shot from this board.")
            for shot in selected:
                shot["duration_ms"] = duration_ms
            revision = self._save_production_version(conn, board_id, shots)
        return self.get_production_board(board_id, revision)

    def set_production_shot_captions(self, board_id: str, captions: dict[str, str]) -> dict:
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            shots = self._read_production_board(board_id)["shots"]
            for shot in shots:
                if shot["key"] in captions:
                    shot["caption"] = captions[shot["key"]].strip()
            revision = self._save_production_version(conn, board_id, shots)
        return self.get_production_board(board_id, revision)

    def export_production_board(self, board_id: str, revision: str | None = None) -> dict:
        from .library import NotFoundError

        board = self._read_production_board(board_id, revision)
        revision = board["revision"]
        ref = self._production_ref(board_id, revision)
        export_id = fingerprint(["production-package-v1", ref])[:32]
        folder = self.settings.data_dir / "exports" / export_id
        folder.mkdir(parents=True, exist_ok=True)
        archive = folder / "board.zip"
        if not archive.is_file():
            originals = self.settings.data_dir / "production-originals"
            manifest = {"v": 1, "title": board["title"], "board": ref, "shots": []}
            try:
                with TemporaryDirectory(dir=folder) as directory:
                    staged = Path(directory) / "board.zip"
                    with ZipFile(staged, "w") as package:
                        for position, shot in enumerate(board["shots"], 1):
                            original = originals / shot["original"]
                            filename = f"originals/{position:04d}{original.suffix}"
                            package.write(original, filename)
                            derivative = {}
                            if "framing" in shot:
                                framed = f"frames/{position:04d}.png"
                                package.writestr(framed, self._render_shot(original, shot["framing"], preview=False))
                                derivative["frame_file"] = framed
                            manifest["shots"].append({
                                **{key: value for key, value in shot.items() if key != "original"},
                                **derivative,
                                "ref": self._production_ref(board_id, revision, shot["key"]), "file": filename,
                            })
                        package.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
                    if not archive.is_file():
                        try:
                            staged.replace(archive)
                        except PermissionError:
                            if not archive.is_file():
                                raise
            except FileNotFoundError as error:
                raise NotFoundError("A retained original is not reachable.") from error
        return {"id": export_id, "board": ref, "shot_count": len(board["shots"]),
                "archive_url": f"/photos/api/exports/{export_id}/board.zip"}

    def _production_asset(self, board_id: str, key: str, revision: str | None) -> tuple[Path, dict]:
        from .library import NotFoundError

        board = self._read_production_board(board_id, revision)
        shot = next((entry for entry in board["shots"] if entry["key"] == key), None)
        if shot is None:
            raise NotFoundError("Shot not found.")
        path = self.settings.data_dir / "production-originals" / shot["original"]
        if not path.is_file():
            raise NotFoundError("The retained original is not reachable.")
        return path, shot

    def production_shot_file(self, board_id: str, key: str, revision: str | None = None) -> tuple[Path, str, str]:
        path, shot = self._production_asset(board_id, key, revision)
        return path, shot["name"], shot["mime"]

    def production_framing(self, board_id: str, key: str, revision: str, subject: list[float]) -> dict:
        from .production_framing import measure

        path, _, _ = self.production_shot_file(board_id, key, revision)
        return {**measure(path, subject), "ref": self._production_ref(board_id, revision, key)}

    def set_production_frame(self, board_id: str, key: str, revision: str, format: str,
                             subject: list[float] | None = None, placement: str = "subject") -> dict:
        from .library import NotFoundError, ValidationError

        framing = None
        if format != "original":
            report = self.production_framing(board_id, key, revision, subject or [])
            choice = next((item for item in report["choices"] if item["format"] == format), None)
            if not choice or placement not in ("center", "subject"):
                raise ValidationError("Choose an available format and a center or subject placement.")
            framing = {"format": format, "placement": placement, "subject": subject,
                       "size": report["size"], **choice[placement]}
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            board = self._read_production_board(board_id)
            if board["revision"] != revision:
                raise ValidationError("The board changed. Reopen the current shot before saving a frame.")
            shot = next((s for s in board["shots"] if s["key"] == key), None)
            if shot is None:
                raise NotFoundError("Shot not found.")
            if framing:
                shot["framing"] = framing
            else:
                shot.pop("framing", None)
            saved = self._save_production_version(conn, board_id, board["shots"])
        return self.get_production_board(board_id, saved)

    @staticmethod
    def _render_shot(path: Path, framing: dict | None, *, preview: bool) -> bytes:
        with Image.open(path) as source:
            image = ImageOps.exif_transpose(source)
            if framing:
                image = image.crop(framing["box"])
            result = io.BytesIO()
            if preview:
                image.thumbnail((360, 360))
                image.convert("RGB").save(result, format="JPEG", quality=83)
            else:
                mode = "RGBA" if "A" in image.getbands() or "transparency" in image.info else "RGB"
                output = image.convert(mode)
                output.info.clear()
                output.save(result, format="PNG")
        return result.getvalue()

    def production_preview(self, board_id: str, key: str, revision: str | None = None,
                           *, full: bool = False, frame: bool = False) -> bytes:
        from .library import NotFoundError

        path, shot = self._production_asset(board_id, key, revision)
        framing = shot.get("framing")
        if frame and framing is None:
            raise NotFoundError("The shot has no saved frame.")
        return self._render_shot(path, None if full else framing, preview=not frame)
