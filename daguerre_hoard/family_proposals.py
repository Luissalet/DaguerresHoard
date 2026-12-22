"""What an agent proposes for a photo, an album or a board, to keep or discard one change at a time.

The contract is docs/commons/proposals.md of the hub. Daguerre's writes commit on their own, so they are not rehearsed:
``translate`` says which changes each call means, and a call it does not know is kept whole.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Callable

from .hoard_link import fam_proposals
from .hoard_link.agentkit import AppError
from .hoard_link.fam_proposals import AFTER, MISSING

URI = "hoard://daguerre/"
SETTINGS = {"exposure": "exposición", "contrast": "contraste", "highlights": "altas luces", "shadows": "sombras", "whites": "blancos", "blacks": "negros",
            "clarity": "claridad", "vibrance": "intensidad", "saturation": "saturación", "dehaze": "neblina", "temperature": "temperatura", "tint": "matiz",
            "crop": "encuadre", "orientation": "giro"}


def _known(work: Callable[[], Any]) -> Any:
    from .library import NotFoundError, ValidationError
    try:
        return work()
    except NotFoundError as error:
        raise AppError("not_found", str(error)) from None
    except ValidationError as error:
        raise AppError("invalid_arguments", str(error)) from None


# ---- photo -----------------------------------------------------------------------------------------------------------
def load_photo(lib: Any, photo_id: str) -> dict:
    row = _known(lambda: lib._resolve_photo(photo_id, None))
    edits = lib._load_edits(row["id"])
    return {"caption": row["caption"] or "", "rating": edits["rating"], "label": edits["label"], "keywords": edits["keywords"] or [], "recipe": dict(edits["recipe"])}


def apply_photo(lib: Any, ref: fam_proposals.Ref, value: Any) -> None:
    place, value = ref.parts[0], None if value is MISSING else value
    if place == "caption":
        _known(lambda: lib.set_photo_caption(ref.id, str(value or "")))
    elif place == "recipe" and len(ref.parts) > 1:
        if len(ref.parts) > 2:  # a part of the crop
            whole = dict(lib._load_edits(ref.id)["recipe"].get(ref.parts[1]) or {})
            whole[ref.parts[2]] = value
            value = whole
        _known(lambda: lib.set_edits(ref.id, {"recipe": {ref.parts[1]: value}}))
    elif place in ("rating", "label", "keywords"):
        _known(lambda: lib.set_edits(ref.id, {place: value}))
    else:
        raise AppError("invalid_arguments", f"A photo has no {ref.path}.")


def label_photo(doc: Any, path: str) -> str:
    parts = fam_proposals.split_path(path)
    if parts and parts[0] == "recipe":
        return "Revelado, " + SETTINGS.get(parts[1], parts[1]) if len(parts) > 1 else "Revelado"
    return {"caption": "Descripción", "rating": "Valoración", "label": "Etiqueta", "keywords": "Palabras clave"}.get(parts[0] if parts else "", path)


# ---- album -----------------------------------------------------------------------------------------------------------
def load_album(lib: Any, album_id: str) -> dict:
    album = _known(lambda: lib.get_album(album_id))
    return {"name": album["name"], "cover": album.get("cover_photo_id"), "photos": [{"id": p["id"], "title": Path(p["path"]).stem} for p in album["photos"]]}


def _moved(order: list[str], item: str, after: str | None) -> list[str]:
    rest = [i for i in order if i != item]
    at = rest.index(after) + 1 if after in rest else 0
    return [*rest[:at], item, *rest[at:]]


def apply_album(lib: Any, ref: fam_proposals.Ref, value: Any) -> None:
    place = ref.parts[0]
    if place == "name":
        _known(lambda: lib.rename_album(ref.id, str(value)))
        return
    if place == "cover":
        _known(lambda: lib.set_album_cover(ref.id, None if value is MISSING else value))
        return
    if place != "photos" or len(ref.parts) < 2:
        raise AppError("invalid_arguments", f"An album has no {ref.path}.")
    photo = ref.parts[1]
    if len(ref.parts) == 2 and value is MISSING:
        lib.remove_from_album(ref.id, [photo])
        return
    order = [p["id"] for p in load_album(lib, ref.id)["photos"]]
    if len(ref.parts) == 2:
        _known(lambda: lib._resolve_photo(photo, None))
        _known(lambda: lib.album(lib.album_reference(ref.id)["title"], [photo]))
        _known(lambda: lib.set_album_order(ref.id, _moved(order, photo, ref.after)))
        return
    if ref.parts[2] == AFTER:
        _known(lambda: lib.set_album_order(ref.id, _moved(order, photo, value)))


def label_album(doc: Any, path: str) -> str:
    parts = fam_proposals.split_path(path)
    if parts and parts[0] == "photos" and len(parts) > 1:
        rows = (doc or {}).get("photos") or [] if isinstance(doc, dict) else []
        found = next((p for p in rows if p["id"] == parts[1]), None)
        return (found["title"] if found else "Foto nueva") + (" · orden" if parts[-1] == AFTER else "")
    return {"name": "Nombre del álbum", "cover": "Portada"}.get(parts[0] if parts else "", path)


# ---- board -----------------------------------------------------------------------------------------------------------
def load_board(lib: Any, board_id: str) -> dict:
    board = _known(lambda: lib._read_production_board(board_id))
    return {"title": board["title"], "shots": [
        {"id": s["key"], "photo": s["source"]["uri"].rsplit("/", 1)[-1], "caption": s["caption"], "duration_ms": s["duration_ms"],
         **({"framing": s["framing"]} if s.get("framing") else {})} for s in board["shots"]]}


def apply_board(lib: Any, ref: fam_proposals.Ref, value: Any) -> Any:
    if ref.parts[0] == "title":
        _known(lambda: lib.rename_production_board(ref.id, str(value)))
        return None
    if ref.parts[0] != "shots" or len(ref.parts) < 2:
        raise AppError("invalid_arguments", f"A board has no {ref.path}.")
    key = ref.parts[1]
    if len(ref.parts) == 2:
        if value is MISSING:
            _known(lambda: lib.reorder_production_shots(ref.id, [], [key]))
            return None
        if not isinstance(value, dict) or not value.get("photo"):
            raise AppError("invalid_arguments", "A new shot needs photo (the id of a photo).")
        made = _known(lambda: lib.insert_production_shot(ref.id, value["photo"], ref.after, caption=value.get("caption"),
                                                         duration_ms=value.get("duration_ms") or 2000, framing=value.get("framing")))
        return "shots/" + made
    field = ref.parts[2]
    if field == AFTER:
        order = [s["key"] for s in lib._read_production_board(ref.id)["shots"]]
        _known(lambda: lib.reorder_production_shots(ref.id, _moved(order, key, value)))
    elif field == "photo":
        _known(lambda: lib.update_production_shot(ref.id, key, photo_id=str(value)))
    elif field == "caption":
        _known(lambda: lib.update_production_shot(ref.id, key, caption=str("" if value is MISSING else value)))
    elif field == "duration_ms":
        _known(lambda: lib.update_production_shot(ref.id, key, duration_ms=int(value)))
    elif field == "framing":
        if len(ref.parts) > 3:
            shot = next(s for s in load_board(lib, ref.id)["shots"] if s["id"] == key)
            value = {**(shot.get("framing") or {}), ref.parts[3]: value}
        _known(lambda: lib.put_production_shot(ref.id, key, framing=None if value is MISSING else value))
    else:
        raise AppError("invalid_arguments", f"A shot has no {field}.")
    return None


def label_board(doc: Any, path: str) -> str:
    parts = fam_proposals.split_path(path)
    if len(parts) > 1 and parts[0] == "shots":
        rows = (doc or {}).get("shots") or [] if isinstance(doc, dict) else []
        at = next((i for i, s in enumerate(rows, 1) if s["id"] == parts[1]), None)
        name = f"Toma {at}" if at else "Toma nueva"
        what = {"caption": "pie", "duration_ms": "duración", "photo": "foto", "framing": "encuadre", AFTER: "orden"}
        return f"{name} · {what.get(parts[2], parts[2])}" if len(parts) > 2 else name
    return "Título" if parts and parts[0] == "title" else path


# ---- calls -> changes ------------------------------------------------------------------------------------------------
def _order_changes(uri: str, listing: str, before: list[str], after: list[str]) -> list[dict]:
    """The moves that turn one order into the other, as few as possible."""
    out, now = [], list(before)
    for at, item in enumerate(after):
        if now[at] == item:
            continue
        # Moving one item away is cheaper than moving every item that follows it.
        if at + 1 < len(now) and now[at + 1] == item:
            stray = now[at]
            goal = after.index(stray)
            previous = after[goal - 1]
            out.append({"uri": uri, "path": f"{listing}/{stray}/{AFTER}", "after": previous})
            now = _moved(now, stray, previous) if previous in now else now
            if now[at] == item:
                continue
        previous = after[at - 1] if at else None
        out.append({"uri": uri, "path": f"{listing}/{item}/{AFTER}", "after": previous})
        now = _moved(now, item, previous)
    return out


def _projected(proposals: fam_proposals.Proposals | None, uri: str, listing: str, now: list[str]) -> list[str]:
    """The order as the open proposal leaves it, so a second call builds on the first one."""
    order = list(now)
    for row in proposals.list(uri=uri, status="open")["proposals"] if proposals is not None else []:
        for change in proposals.get(row["id"], check=False)["changes"]:
            parts = fam_proposals.split_path(change["path"])
            if change["status"] != "pending" or change["uri"] != uri or len(parts) < 2 or parts[0] != listing:
                continue
            if change["op"] == "delete":
                order = [i for i in order if i != parts[1]]
            elif change["op"] == "insert":
                order = _moved(order, parts[1], (change.get("position") or {}).get("after"))
            elif parts[-1] == AFTER:
                order = _moved(order, parts[1], change["after"])
    return order


def translate(lib: Any, name: str, a: dict, proposals: fam_proposals.Proposals | None = None) -> dict | None:
    photo = lambda ident: URI + "photo/" + str(ident)  # noqa: E731
    board = URI + "board/" + str(a.get("board_id") or "")
    if name == "photos_set_edits":
        changes = [{"path": key, "after": [] if key == "keywords" and a[key] is None else a[key]} for key in ("rating", "label", "keywords") if key in a]
        now = load_photo(lib, a["photo_id"])["recipe"]
        for key, value in (a.get("recipe") or {}).items():
            if value is not None:
                changes.append({"path": f"recipe/{key}", "after": value, "split": False})
            elif key in now:
                changes.append({"path": f"recipe/{key}", "op": "delete"})
        return {"uri": photo(a["photo_id"]), "changes": changes}
    if name == "photos_develop_batch":
        from .develop import COLOUR, LIGHT
        source = load_photo(lib, a["from_photo"])["recipe"] if a.get("from_photo") else None
        wanted = {k: source.get(k) for k in (*LIGHT, *COLOUR)} if source is not None else {k: v for k, v in lib._clean_recipe(a.get("recipe") or {}).items() if k not in ("crop", "orientation")}
        changes = []
        for ident in dict.fromkeys(a.get("photo_ids") or []):
            now = load_photo(lib, ident)["recipe"]
            for key, value in wanted.items():
                if value is not None and now.get(key) != value:
                    changes.append({"uri": photo(ident), "path": f"recipe/{key}", "after": value, "split": False})
                elif value is None and key in now:
                    changes.append({"uri": photo(ident), "path": f"recipe/{key}", "op": "delete"})
        return {"uri": changes[0]["uri"], "changes": changes} if changes else None
    if name == "visual_photo_set_caption":
        return {"uri": photo(a["photo_id"]), "changes": [{"path": "caption", "after": a["caption"].strip(), "split": False}]}
    if name in ("visual_photo_rate", "visual_photo_add_keywords"):
        changes = []
        for ident in dict.fromkeys(a.get("photo_ids") or []):
            if name == "visual_photo_rate":
                changes.append({"uri": photo(ident), "path": "rating", "after": a.get("rating")})
            else:
                now = load_photo(lib, ident)["keywords"]
                have = {w.casefold() for w in now}
                fresh = [w for w in dict.fromkeys(a.get("keywords") or []) if w.casefold() not in have]
                if fresh:
                    changes.append({"uri": photo(ident), "path": "keywords", "after": [*now, *fresh]})
        return {"uri": changes[0]["uri"], "changes": changes} if changes else None
    if name == "photos_production_edit":
        changes = [{"path": f"shots/{a['key']}/{field}", "after": a[given], "split": False}
                   for given, field in (("photo_id", "photo"), ("caption", "caption"), ("duration_ms", "duration_ms")) if a.get(given) is not None]
        return {"uri": board, "changes": changes}
    if name == "photos_production_set_captions":
        return {"uri": board, "changes": [{"path": f"shots/{key}/caption", "after": text.strip(), "split": False} for key, text in a["captions"].items()]}
    if name == "photos_production_set_durations":
        keys = a.get("shot_keys") or [s["id"] for s in load_board(lib, a["board_id"])["shots"]]
        return {"uri": board, "changes": [{"path": f"shots/{key}/duration_ms", "after": a["duration_ms"]} for key in keys]}
    if name == "photos_production_reorder":
        now = _projected(proposals, board, "shots", [s["id"] for s in load_board(lib, a["board_id"])["shots"]])
        gone = [k for k in a.get("remove_keys") or [] if k in now]
        rest = [k for k in now if k not in gone]
        first = [k for k in dict.fromkeys(a.get("keys") or []) if k in rest]
        after = [*first, *(k for k in rest if k not in first)]
        return {"uri": board, "changes": [*_order_changes(board, "shots", rest, after), *({"path": f"shots/{k}", "op": "delete"} for k in gone)]}
    if name == "photos_production_append":
        now = _projected(proposals, board, "shots", [s["id"] for s in load_board(lib, a["board_id"])["shots"]])
        changes, last = [], now[-1] if now else None
        for at, ident in enumerate(a.get("photo_ids") or []):
            row = _known(lambda: lib._resolve_photo(ident, None))
            key = f"nueva-{len(now) + at + 1}-{row['id'][:8]}"
            changes.append({"path": f"shots/{key}", "after": {"photo": row["id"], "caption": row["caption"] or "", "duration_ms": 2000},
                            "position": {"after": last}, "op": "insert", "ref": key, **({"depends_on": [last]} if changes else {})})
            last = key
        return {"uri": board, "changes": changes}
    if name == "board_rename":
        return {"uri": board, "changes": [{"path": "title", "after": a["title"]}]}
    if name in ("photos_album_rename", "photos_album_order", "visual_album_set_cover"):
        uri = URI + "album/" + str(a["album_id"])
        if name == "photos_album_rename":
            return {"uri": uri, "changes": [{"path": "name", "after": a["name"]}]}
        if name == "visual_album_set_cover":
            return {"uri": uri, "changes": [{"path": "cover", "after": a.get("photo_id")}]}
        now = _projected(proposals, uri, "photos", [p["id"] for p in load_album(lib, a["album_id"])["photos"]])
        first = [i for i in dict.fromkeys(a.get("photo_ids") or []) if i in now]
        return {"uri": uri, "changes": _order_changes(uri, "photos", now, [*first, *(i for i in now if i not in first)])}
    if name == "photos_album":
        from .library import _fold_album_name
        wanted = _fold_album_name(" ".join(str(a.get("name") or "").split()))
        row = next((r for r in lib.conn.execute("SELECT id, name FROM albums") if _fold_album_name(r["name"]) == wanted), None)
        if row is None:
            return None  # a new album: the whole call waits
        now = {p["id"] for p in load_album(lib, row["id"])["photos"]}
        return {"uri": URI + "album/" + row["id"], "changes": [{"path": f"photos/{i}", "op": "insert", "position": {"after": None}, "after": {
            "title": Path(_known(lambda: lib._resolve_photo(i, None))["path"]).stem}} for i in a.get("photo_ids") or [] if i not in now]}
    return None


def create(root: Path, library: Callable[[], Any], call: Callable[[str, dict], Any], tools: dict[str, Any]) -> fam_proposals.Proposals:
    proposals = fam_proposals.Proposals(root, app="daguerre", ctx=library)
    proposals.kind("photo", load=load_photo, apply=apply_photo, label=label_photo, url=lambda i, _p: f"/photos/?photo={i}",
                   title=lambda lib, i: Path(_known(lambda: lib._resolve_photo(i, None))["path"]).stem)
    proposals.kind("album", load=load_album, apply=apply_album, label=label_album, url=lambda i, _p: f"/photos/?album={i}",
                   title=lambda lib, i: _known(lambda: lib.album_reference(i))["title"])
    proposals.kind("board", load=load_board, apply=apply_board, label=label_board, url=lambda i, _p: f"/photos/?board={i}",
                   title=lambda lib, i: _known(lambda: lib._read_production_board(i))["title"])
    proposals.tools(tools, call=lambda _lib, name, arguments: call(name, arguments), propose=lambda lib, name, arguments: translate(lib, name, arguments, proposals))
    return proposals
