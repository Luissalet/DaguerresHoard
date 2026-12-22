"""The first page is where there is something of the person's, and an illustration keeps its picture without the drawing engine."""
import hashlib
import json
import sqlite3
from contextlib import closing
from types import SimpleNamespace

import pytest

from daguerre_hoard.studio import Studio
from daguerre_hoard.studio_native.durer.durer_hoard import thumbnails


def landing(root):
    return Studio.landing(SimpleNamespace(root=root))


def test_a_picture_drawn_before_is_shown_without_the_engine(tmp_path, monkeypatch):
    def missing():
        raise RuntimeError("Build the engine")
    monkeypatch.setattr(thumbnails, "executable", missing)
    project = tmp_path / "project.durer"
    project.write_bytes(b"drawing")
    with pytest.raises(FileNotFoundError):
        thumbnails.thumbnail(project)
    kept = tmp_path / "cache" / "thumbnail-1.png"
    kept.write_bytes(b"png")
    (tmp_path / "cache" / "thumbnail.json").write_text(json.dumps({"source_sha256": hashlib.sha256(b"drawing").hexdigest(), "engine": ["elsewhere", 1, 2], "file": kept.name}))
    assert thumbnails.thumbnail(project) == (kept, True)
    project.write_bytes(b"drawing, changed since")
    assert thumbnails.thumbnail(project) == (kept, True)               # the last picture there is
