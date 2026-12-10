"""Native photo handoffs using the family relay and Atlas file references."""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory

from .hoard_link import fam_open, family
from .production import copy_with_digest, fingerprint


class DeliveryError(Exception):
    def __init__(self, code: str, retryable: bool = True):
        super().__init__(code)
        self.code = code
        self.retryable = retryable


def relay(app: str, tool: str, payload: dict) -> dict:
    response = family.call(app, tool, payload)
    result = response.get("result")
    if not response.get("ok") or not isinstance(result, dict):
        raise DeliveryError(f"{app}_unavailable")
    if result.get("ok") is False:
        raise DeliveryError(f"{app}_failed")
    return result


def ref_id(uri: str, app: str, kind: str) -> str:
    parsed = fam_open.parse(uri)
    if not parsed or (parsed["app"], parsed["kind"]) != (app, kind) or not parsed["id"]:
        raise DeliveryError(f"expected_{app}_{kind}", retryable=False)
    return parsed["id"]


def stage_still(asset: dict, directory: Path, position: int) -> Path:
    file = asset["file"]
    args = {"file_id": ref_id(file["uri"], "atlas", "file")}
    download = relay("atlas", "atlas_file_download", args)
    registered = relay("atlas", "atlas_file_resolve", args)["file"]
    if str(registered["revision"]) != file["revision"]:
        raise DeliveryError("revision_unavailable", retryable=False)
    target = directory / (f"{position:08d}" + Path(download["filename"]).suffix.lower())
    try:
        digest, size = copy_with_digest(Path(registered["path"]), target)
    except OSError as error:
        raise DeliveryError("asset_unreachable") from error
    if digest != asset["sha256"] or size != asset["size_bytes"]:
        raise DeliveryError("revision_unavailable", retryable=False)
    return target


def failed(request_id: str, code: str, retryable: bool = True) -> dict:
    return {"status": "failed", "request_id": request_id, "code": code, "retryable": retryable}


class StillDeliveryMixin:
    def still_album_receipt(self, album_id: str) -> dict | None:
        row = self.conn.execute(
            "SELECT receipt FROM still_deliveries WHERE json_extract(receipt, '$.result.uri') = ? "
            "ORDER BY rowid DESC LIMIT 1", (f"hoard://daguerre/album/{album_id}",),
        ).fetchone()
        return json.loads(row["receipt"]) if row else None

    def still_project_for_shots(self, shots: list[dict]) -> dict | None:
        photos = [shot["source"]["uri"].rsplit("/", 1)[-1] for shot in shots if shot.get("frame_origin")]
        if not photos:
            return None
        rows = self.conn.execute(
            "SELECT json_extract(d.receipt, '$.details.project') AS project "
            "FROM still_deliveries d JOIN album_frames a "
            "ON json_extract(d.receipt, '$.result.uri') = 'hoard://daguerre/album/' || a.album_id "
            "WHERE a.photo_id IN (SELECT value FROM json_each(?)) ORDER BY d.rowid", (json.dumps(photos),),
        )
        projects = {}
        for row in rows:
            if row["project"]:
                project = json.loads(row["project"])
                projects[project["uri"]] = project
        return next(iter(projects.values())) if len(projects) == 1 else None

    def family_delivery_get(self, request_id: str) -> dict:
        row = self.conn.execute(
            "SELECT job_id, receipt FROM still_deliveries WHERE request_id = ?", (request_id,)
        ).fetchone()
        if row is None:
            return {"status": "missing", "request_id": request_id}
        if row["receipt"]:
            return json.loads(row["receipt"])
        job = self.jobs.get(row["job_id"]) if row["job_id"] else None
        if job and job["status"] == "running":
            return {"status": "pending", "request_id": request_id, "job_id": row["job_id"]}
        # Re-read after the job status, since the worker commits its receipt first.
        row = self.conn.execute("SELECT receipt FROM still_deliveries WHERE request_id = ?", (request_id,)).fetchone()
        if row["receipt"]:
            return json.loads(row["receipt"])
        return failed(request_id, "delivery_interrupted")

    def album_from_stills(self, envelope: dict) -> dict:
        request_id = envelope["request_id"]
        digest = fingerprint(envelope)
        with self._still_delivery_lock:
            row = self.conn.execute(
                "SELECT fingerprint FROM still_deliveries WHERE request_id = ?", (request_id,)
            ).fetchone()
            if row:
                if row["fingerprint"] != digest:
                    return failed(request_id, "request_mismatch", retryable=False)
                current = self.family_delivery_get(request_id)
                if current["status"] != "failed" or not current["retryable"]:
                    return current
            with self.conn as conn:
                conn.execute(
                    "INSERT INTO still_deliveries(request_id, fingerprint) VALUES (?, ?) "
                    "ON CONFLICT(request_id) DO UPDATE SET receipt = NULL, job_id = NULL",
                    (request_id, digest),
                )
            job_id = self.jobs.start("album_from_stills", lambda handle: self._receive_stills(envelope, handle))
            with self.conn as conn:
                conn.execute("UPDATE still_deliveries SET job_id = ? WHERE request_id = ?", (job_id, request_id))
        return self.family_delivery_get(request_id)

    def _receive_stills(self, envelope: dict, handle) -> None:
        request_id = envelope["request_id"]
        frames = envelope["payload"]["frames"]
        root = self.settings.data_dir / "received-stills"
        destination = root / fingerprint(request_id)
        try:
            with TemporaryDirectory(dir=self.settings.data_dir) as directory:
                paths = []
                for index, frame in enumerate(frames):
                    handle.progress(index / len(frames), "receiving Atlas originals")
                    paths.append(stage_still(frame["image"], Path(directory), index))
                destination.mkdir(parents=True, exist_ok=True)
                retained = [path.replace(destination / path.name) for path in paths]
            root_id = self.add_root(str(root))["id"]
            self._run_index(root_id, handle)
            photo_ids = []
            for path in retained:
                row = self.conn.execute("SELECT id FROM photos WHERE path = ? AND missing = 0", (str(path),)).fetchone()
                if row is None:
                    raise DeliveryError("unreadable_frame", retryable=False)
                photo_ids.append(row["id"])
            self._commit_still_album(envelope, photo_ids)
        except DeliveryError as error:
            with self.conn as conn:
                conn.execute("UPDATE still_deliveries SET receipt = ? WHERE request_id = ?", (
                    json.dumps(failed(request_id, error.code, error.retryable)), request_id,
                ))

    def _commit_still_album(self, envelope: dict, photo_ids: list[str]) -> None:
        from .library import _fold_album_name, _now

        request_id = envelope["request_id"]
        payload = envelope["payload"]
        title = self._clean_album_name(payload["album_title"])
        album_id = uuid.uuid4().hex
        with self.conn as conn:
            conn.execute("BEGIN IMMEDIATE")
            names = {_fold_album_name(row["name"]) for row in conn.execute("SELECT name FROM albums")}
            name, number = title, 2
            while _fold_album_name(name) in names:
                suffix = f" ({number})"
                name = title[:100 - len(suffix)] + suffix
                number += 1
            conn.execute("INSERT INTO albums(id, name, created_at, created_by) VALUES (?, ?, ?, 'agent')",
                         (album_id, name, _now()))
            for index, (photo_id, frame) in enumerate(zip(photo_ids, payload["frames"], strict=True)):
                conn.execute("INSERT INTO album_photos(album_id, photo_id, added_at, position) VALUES (?, ?, ?, ?)",
                             (album_id, photo_id, _now(), index))
                conn.execute("INSERT INTO album_frames(album_id, photo_id, frame) VALUES (?, ?, ?)",
                             (album_id, photo_id, json.dumps(frame)))
            revision = fingerprint({"name": name, "frames": payload["frames"], "photos": photo_ids})
            result = {"uri": f"hoard://daguerre/album/{album_id}", "revision": revision}
            receipt = {"status": "done", "request_id": request_id, "result": result, "outputs": [],
                       "details": {"album_title": name, "frame_count": len(photo_ids), "origin": envelope["origin"],
                                   "project": envelope["project"], "scope": envelope["scope"], "flow_id": envelope["flow_id"]}}
            conn.execute("UPDATE still_deliveries SET receipt = ? WHERE request_id = ?", (json.dumps(receipt), request_id))
