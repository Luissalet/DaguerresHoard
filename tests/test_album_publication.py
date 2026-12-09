from daguerre_hoard.hoard_link import fam_know


def test_publish_album_uses_the_importers_stable_reference(library, monkeypatch):
    album = library.album("Lunar Harbor")
    sent = []
    def remember(item, *, idempotency_key, timeout_s):
        sent.append((item, idempotency_key))
        return {"ok": False, "queued": True}

    monkeypatch.setattr(fam_know, "remember", remember)
    result = library.publish_album(album["id"])
    assert result == {
        "ok": False, "queued": True, "title": "Lunar Harbor",
        "uri": f"hoard://daguerre/album/{album['id']}",
    }
    item, key = sent[0]
    assert set(item) == {"title", "kind", "uri", "scope", "by_app", "source", "meta"}
    assert item["source"] == {"uri": result["uri"], "record_type": "albums"}
    library.publish_album(album["id"])
    assert sent[1][1] == key


def test_file_album_reference_creates_document_and_returns_its_address(library, monkeypatch, tmp_path):
    from daguerre_hoard.hoard_link import family
    from tests.conftest import make_image
    from tests.test_library import _index_sync

    source = make_image(tmp_path / "source" / "sample.jpg")
    _index_sync(library, source.parent)
    photo_id = library.list_photos()["results"][0]["id"]
    album = library.album("Lunar Harbor", [photo_id])

    def call(app, tool, arguments, *, timeout):
        assert (app, tool) == ("kafka", "doc_add_text")
        assert arguments["title"] == "Lunar Harbor"
        assert arguments["text"].splitlines()[-1] == f"hoard://daguerre/photo/{photo_id}"
        assert f"hoard://daguerre/album/{album['id']}" in arguments["text"]
        assert source.name not in arguments["text"]
        return {"ok": True, "result": {"documents": [{"id": "d_sample"}], "created": True}}

    monkeypatch.setattr(family, "call", call)
    assert library.file_album_reference(album["id"]) == {
        "ok": True, "created": True, "uri": "hoard://kafka/document/d_sample",
    }
