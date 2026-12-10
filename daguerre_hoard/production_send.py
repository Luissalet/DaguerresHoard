"""Send retained board versions through Atlas and keep downstream receipts."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from urllib.parse import quote

from .hoard_link import fam_open
from .production import fingerprint
from .production_delivery import DeliveryError, failed, ref_id, relay

DESTINATIONS = {
    "prospero": "production_from_board",
    "vitruvius": "design_from_references",
    "seurat": "voxel_reference_set",
}
UPLOAD_CHUNK = 256 * 1024


def _receipt(result: dict, request_id: str) -> dict:
    if result.get("request_id") != request_id:
        raise DeliveryError("unexpected_receipt")
    match result.get("status"):
        case "done":
            ref = result.get("result")
            if not isinstance(ref, dict) or not fam_open.parse(ref.get("uri")) or not ref.get("revision"):
                raise DeliveryError("missing_result_reference")
        case "pending":
            if not result.get("job_id"):
                raise DeliveryError("missing_job")
        case "failed" | "missing":
            pass
        case _:
            raise DeliveryError("unexpected_receipt")
    return result


class ProductionSendMixin:
    def list_production_projects(self, app: str = "atlas") -> list[dict]:
        if app == "vitruvius":
            result = relay("vitruvius", "app_project_list", {"archived": False})
            return [{
                "name": item.get("title") or item.get("name") or item["id"],
                "ref": {"uri": "hoard://vitruvius/project/" + quote(item["id"], safe=""),
                        "revision": str(item["revision"])},
            } for item in result["projects"] if item.get("revision") is not None]
        result = relay("atlas", "atlas_projects", {"state": "active"})
        return [{
            "name": item["name"],
            "ref": {
                "uri": "hoard://atlas/project/" + quote(item["id"], safe=""),
                "revision": str(item.get("revision") or fingerprint({
                    key: item.get(key) for key in ("id", "name", "state", "sphere", "goal")
                })),
            },
            "scope": {"sphere": item.get("sphere") or "personal", "project": item["id"]},
        } for item in result["projects"]]

    def _upload_production_file(self, project_id: str, original: Path, name: str, upload_id: str, size: int) -> dict:
        arguments = {"project_id": project_id, "upload_id": upload_id, "name": name, "size": size}
        offset = 0
        with original.open("rb") as stream:
            while chunk := stream.read(UPLOAD_CHUNK):
                result = relay("atlas", "atlas_file_upload", {
                    **arguments, "offset": offset, "data": base64.b64encode(chunk).decode("ascii"),
                })
                file = result.get("file")
                if file:
                    return {"uri": file["uri"], "revision": str(file["revision"])}
                offset += len(chunk)
        raise DeliveryError("atlas_upload_incomplete")

    def _upload_shot(self, shot: dict, project_id: str) -> dict:
        source_revision = shot["source"]["revision"]
        original = self.settings.data_dir / "production-originals" / shot["original"]
        upload_id = fingerprint([project_id, source_revision, shot["name"]])
        file = self._upload_production_file(project_id, original, shot["name"], upload_id, shot["size_bytes"])
        return {"file": file, "mime": shot["mime"], "size_bytes": shot["size_bytes"], "sha256": source_revision}

    def _publish_production_package(self, board: dict, settings: dict, request_id: str) -> dict:
        export = self.export_production_board(board["id"], board["revision"])
        project_id = ref_id(settings["project"]["uri"], "atlas", "project")
        archive = self.settings.data_dir / "exports" / export["id"] / "board.zip"
        name = f"production-{board['id'][:8]}-{board['revision'][:12]}.zip"
        upload_id = fingerprint([project_id, export["id"], name])
        file = self._upload_production_file(project_id, archive, name, upload_id, archive.stat().st_size)
        return _receipt({"status": "done", "request_id": request_id, "result": file}, request_id)

    def production_deliveries(self, board_id: str) -> list[dict]:
        return [{
            "target": row["target"], "revision": row["revision"],
            "shots": [
                {**shot, "ref": self._production_ref(board_id, row["revision"], shot["key"])}
                for shot in json.loads(row["shots"])
            ],
            "receipt": json.loads(row["receipt"]),
            "has_settings": bool(row["settings"]),
            **({"style": json.loads(row["style"])} if row["style"] else {}),
        } for row in self.conn.execute(
            "SELECT target, revision, shots, receipt, settings, json_extract(settings, '$.style') AS style "
            "FROM production_sends WHERE board_id = ? ORDER BY rowid DESC",
            (board_id,),
        )]

    @staticmethod
    def _recorded_production_use(receipt: dict, shot: dict) -> dict:
        uses = (receipt.get("details") or {}).get("uses") or []
        recorded = next((use for use in uses if use.get("key") == shot["key"]), None)
        if recorded is not None:
            return recorded
        return next((use for use in uses if use.get("position") == shot["position"]), {})

    def production_shot_deliveries(self, board_id: str, key: str, revision: str | None = None) -> list[dict]:
        from .library import NotFoundError

        board = self._read_production_board(board_id, revision)
        shot = next((shot for shot in board["shots"] if shot["key"] == key), None)
        if shot is None:
            raise NotFoundError("Shot not found.")
        deliveries = []
        rows = self.conn.execute(
            "SELECT d.target, d.revision, d.receipt, entry.value AS shot "
            "FROM production_sends d CROSS JOIN json_each(d.shots) entry "
            "WHERE d.board_id = ? AND json_extract(entry.value, '$.key') = ? "
            "AND json_extract(d.receipt, '$.status') = 'done' AND (? IS NULL OR d.revision = ?) "
            "ORDER BY d.rowid DESC", (board_id, key, revision, revision),
        )
        for row in rows:
            used = json.loads(row["shot"])
            receipt = json.loads(row["receipt"])
            recorded = self._recorded_production_use(receipt, used)
            if recorded.get("ref"):
                deliveries.append({
                    "target": row["target"], "request_id": receipt["request_id"],
                    "destination": recorded["ref"], "label": recorded.get("label"),
                    "source": used["source"], "shot": self._production_ref(board_id, row["revision"], key),
                    "photo_replaced": used["source"] != shot["source"],
                })
        return deliveries

    def production_photo_uses(self, photo_id: str) -> dict:
        photo = self._resolve_photo(photo_id, None)
        uri = "hoard://daguerre/photo/" + quote(photo["id"], safe="")
        rows = self.conn.execute(
            "SELECT b.id, b.title, v.revision, (b.revision = v.revision) AS current, "
            "entry.key + 1 AS position, entry.value AS shot "
            "FROM production_board_versions v JOIN production_boards b ON b.id = v.board_id "
            "CROSS JOIN json_each(v.shots) entry WHERE json_extract(entry.value, '$.source.uri') = ? "
            "ORDER BY current DESC, v.rowid DESC, entry.key", (uri,),
        )
        boards = []
        seen = set()
        for row in rows:
            shot = json.loads(row["shot"])
            identity = (row["id"], shot["key"], shot["source"]["revision"])
            if identity in seen:
                continue
            seen.add(identity)
            boards.append({"board_id": row["id"], "title": row["title"], "key": shot["key"],
                           "position": row["position"], "current": bool(row["current"]),
                           "shot": self._production_ref(row["id"], row["revision"], shot["key"])})

        deliveries = []
        for row in self.conn.execute(
            "SELECT b.id, b.title, d.revision, d.target, d.receipt, entry.value AS shot "
            "FROM production_sends d JOIN production_boards b ON b.id = d.board_id "
            "CROSS JOIN json_each(d.shots) entry WHERE json_extract(d.receipt, '$.status') = 'done' "
            "AND json_extract(entry.value, '$.source.uri') = ? ORDER BY d.rowid DESC, entry.key", (uri,),
        ):
            shot = json.loads(row["shot"])
            receipt = json.loads(row["receipt"])
            recorded = self._recorded_production_use(receipt, shot)
            deliveries.append({"board_id": row["id"], "title": row["title"], "key": shot["key"],
                               "position": shot["position"], "target": row["target"],
                               "request_id": receipt["request_id"], "label": recorded.get("label"),
                               "destination": recorded.get("ref") or receipt["result"],
                               "shot": self._production_ref(row["id"], row["revision"], shot["key"])})
        return {"boards": boards, "deliveries": deliveries}

    def _save_production_receipt(self, request_id: str, receipt: dict) -> dict:
        with self.conn as conn:
            conn.execute("UPDATE production_sends SET receipt = ? WHERE request_id = ?", (json.dumps(receipt), request_id))
        return receipt

    def _remote_production_receipt(self, target: str, request_id: str) -> dict:
        if target == "atlas":
            return {"status": "missing", "request_id": request_id}
        return _receipt(relay(target, "family_delivery_get", {"request_id": request_id}), request_id)

    def refresh_production_delivery(self, board_id: str, request_id: str) -> dict:
        with self._production_send_lock:
            row = self.conn.execute(
                "SELECT target, receipt FROM production_sends WHERE board_id = ? AND request_id = ?", (board_id, request_id)
            ).fetchone()
            if row is None:
                return {"status": "missing", "request_id": request_id}
            receipt = json.loads(row["receipt"])
            if receipt["status"] == "done":
                return receipt
            try:
                reply = self._remote_production_receipt(row["target"], request_id)
            except DeliveryError:
                return receipt
            if reply["status"] == "missing":
                return receipt
            return self._save_production_receipt(request_id, reply)

    def retry_production_delivery(self, board_id: str, request_id: str) -> dict:
        row = self.conn.execute(
            "SELECT revision, settings, receipt FROM production_sends WHERE board_id = ? AND request_id = ?",
            (board_id, request_id),
        ).fetchone()
        if row is None:
            return {"status": "missing", "request_id": request_id}
        receipt = json.loads(row["receipt"])
        if receipt["status"] == "done":
            return receipt
        if not row["settings"]:
            return failed(request_id, "delivery_settings_unavailable", retryable=False)
        settings = {**json.loads(row["settings"]), "request_id": request_id, "revision": row["revision"]}
        return self.send_production_board(board_id, settings)

    def resend_production_delivery(self, board_id: str, request_id: str, revision: str | None = None) -> dict:
        row = self.conn.execute(
            "SELECT settings, shots FROM production_sends WHERE board_id = ? AND request_id = ?",
            (board_id, request_id),
        ).fetchone()
        if row is None:
            return {"status": "missing", "request_id": request_id}
        if not row["settings"]:
            return failed(request_id, "delivery_settings_unavailable", retryable=False)
        board = self._read_production_board(board_id, revision)
        settings = json.loads(row["settings"])
        settings["revision"] = board["revision"]
        settings.pop("shot_keys", None)
        if settings["target"] == "seurat":
            poses = {shot["key"]: shot["pose"] for shot in json.loads(row["shots"])}
            settings["poses"] = [poses.get(shot["key"], shot["name"]) for shot in board["shots"]]
        return self.send_production_board(board_id, settings)

    def send_production_board(self, board_id: str, settings: dict) -> dict:
        from .library import NotFoundError, ValidationError

        target = settings["target"]
        board = self._read_production_board(board_id, settings.get("revision"))
        shots = board["shots"]
        saved_settings = {key: value for key, value in settings.items() if key not in {"request_id", "revision", "shot_keys"}}
        if target != "atlas" and settings.get("shot_keys") is not None:
            requested = set(settings["shot_keys"])
            shots = [shot for shot in shots if shot["key"] in requested]
            if not shots:
                raise ValidationError("Select at least one shot from this revision.")
            if len(shots) != len(board["shots"]):
                saved_settings["shot_keys"] = [shot["key"] for shot in shots]
        digest = fingerprint({**saved_settings, "board": board_id, "revision": board["revision"]})
        request_id = settings.get("request_id") or digest
        with self._production_send_lock:
            row = self.conn.execute(
                "SELECT fingerprint, receipt, settings, envelope FROM production_sends WHERE request_id = ?", (request_id,)
            ).fetchone()
            if row:
                if row["fingerprint"] != digest:
                    return failed(request_id, "request_mismatch", retryable=False)
                receipt = json.loads(row["receipt"])
                if receipt["status"] == "done" or (receipt["status"] == "failed" and not receipt.get("retryable", True)):
                    return receipt
                if row["settings"] is None:
                    with self.conn as conn:
                        conn.execute("UPDATE production_sends SET settings = ? WHERE request_id = ?",
                                     (json.dumps(saved_settings), request_id))
                try:
                    remote = self._remote_production_receipt(target, request_id)
                except DeliveryError:
                    remote = {"status": "missing"}
                if remote["status"] in {"done", "pending"} or (remote["status"] == "failed" and not remote.get("retryable", True)):
                    return self._save_production_receipt(request_id, remote)
            else:
                poses = settings.get("poses") if target == "seurat" else None
                usage = [{"key": shot["key"], "name": shot["name"], "source": shot["source"],
                          "position": index + 1, "pose": poses[index] if poses and index < len(poses) else shot["name"]}
                         for index, shot in enumerate(shots)]
                with self.conn as conn:
                    conn.execute(
                        "INSERT INTO production_sends(board_id, request_id, fingerprint, target, revision, shots, receipt, settings) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (board_id, request_id, digest, target, board["revision"], json.dumps(usage),
                         json.dumps({"status": "pending", "request_id": request_id}), json.dumps(saved_settings)),
                    )
            try:
                if target == "atlas":
                    receipt = self._publish_production_package(board, settings, request_id)
                    return self._save_production_receipt(request_id, receipt)
                if row and row["envelope"]:
                    envelope = json.loads(row["envelope"])
                else:
                    envelope = {
                        "v": 1, "request_id": request_id, "flow_id": settings.get("flow_id") or board_id,
                        "origin": {"uri": f"hoard://daguerre/board/{board_id}", "revision": board["revision"]},
                        "scope": settings["scope"], "project": settings["project"],
                        "payload": self._production_payload(target, shots, settings),
                    }
                    with self.conn as conn:
                        conn.execute("UPDATE production_sends SET envelope = ? WHERE request_id = ?",
                                     (json.dumps(envelope), request_id))
                receipt = _receipt(relay(target, DESTINATIONS[target], envelope), request_id)
                if receipt["status"] == "missing":
                    receipt = failed(request_id, "missing_destination_receipt")
            except DeliveryError as error:
                receipt = failed(request_id, error.code, error.retryable)
            except (NotFoundError, OSError):
                receipt = failed(request_id, "original_unreachable")
            return self._save_production_receipt(request_id, receipt)

    def _production_payload(self, target: str, shots: list[dict], settings: dict) -> dict:
        design = settings.get("design_project")
        poses = settings.get("poses") or [shot["name"] for shot in shots]
        if target == "vitruvius" and not design:
            raise DeliveryError("missing_design_project", retryable=False)
        if target == "seurat" and len(poses) != len(shots):
            raise DeliveryError("pose_count_mismatch", retryable=False)
        project_id = ref_id(settings["project"]["uri"], "atlas", "project")
        images = [self._upload_shot(shot, project_id) for shot in shots]
        if target == "seurat":
            return {"references": images, "poses": poses, "unit": settings["unit"]}
        origins = [shot.get("frame_origin", shot)["source"] for shot in shots]
        if target == "vitruvius":
            return {"project": design, "images": images, "origins": origins}
        payload = {
            "shots": [{"key": shot["key"], "source": origin, "image": image,
                       "duration_ms": shot["duration_ms"], **({"caption": shot["caption"]} if shot["caption"] else {})}
                      for shot, image, origin in zip(shots, images, origins, strict=True)],
            "frame_rate": settings["frame_rate"],
        }
        if settings.get("style"):
            payload["style"] = settings["style"]
        return payload
