import time
from pathlib import Path

from PIL import Image

from daguerre_hoard.hoard_link import fam_docs


def test_import_document_pages_reuses_album_and_keeps_page_order(library, monkeypatch):
    address = "hoard://kafka/document/d_fixture"

    def render(document_id, *, pages, out_dir):
        assert document_id == "d_fixture"
        for page in [int(pages)] if pages else [1, 2]:
            Image.new("RGB", (72, 72), color=(page * 50, 80, 120)).save(Path(out_dir) / f"Sample Notes_p{page}.png")
        return {"ok": True}

    def completed(job_id):
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            job = library.jobs.get(job_id)
            if job["status"] != "running":
                assert job["status"] == "done", job["message"]
                return job["stats"]
            time.sleep(.02)
        raise AssertionError("Import job did not finish")

    monkeypatch.setattr(fam_docs, "pdf_to_images", render)
    one = completed(library.start_document_import(address + "#page:2"))
    whole = completed(library.start_document_import(address))
    assert one["album_id"] == whole["album_id"]
    assert one["indexed"] == 1 and whole["indexed"] == 2
    album = library.get_album(whole["album_id"])
    assert album["source_uri"] == address
    assert [Path(photo["path"]).name for photo in album["photos"]] == ["page-00000001.png", "page-00000002.png"]
