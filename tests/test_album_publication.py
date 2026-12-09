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
