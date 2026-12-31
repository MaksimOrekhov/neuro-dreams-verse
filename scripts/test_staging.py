from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import io
import json
import sys
import tarfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import staging

MAIN, HEAD = "a" * 40, "b" * 40
HTML = f'<html><head><meta name="ndv-revision" content="{MAIN}"></head><body></body></html>'


class Staging(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for name in ("index.html", "wallpapers/test/index.html"):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(HTML)
        self.marker = json.dumps(dict(revision=MAIN, releases=[])).encode()
        (self.root / "revision.json").write_bytes(self.marker)
        self.archive()

    def archive(self, desktop=None):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w") as tar:
            for name, content in [("./revision.json", self.marker), ("desktop/catalog.json", desktop)]:
                if content is not None:
                    info = tarfile.TarInfo(name)
                    info.size = len(content)
                    tar.addfile(info, io.BytesIO(content))
        self.data = data.getvalue()
        self.digest = hashlib.sha256(self.data).hexdigest()
        self.raw = json.dumps(dict(revision=MAIN, bytes=len(self.data), sha256=self.digest,
                                   run="121", attempt="1", mode="fast", count=1 + int(desktop is not None))).encode()

    def get(self, url, limit=0):
        self.assertTrue(url.startswith(staging.prod.PAGES))
        if "current.json?" in url:
            return self.raw
        self.assertEqual(url, staging.prod.PAGES + self.digest + ".tar")
        self.assertEqual(limit, len(self.data))
        return self.data

    def test_fallback_is_marked_on_all_routes(self):
        staging.stamp(self.root, MAIN, MAIN)
        for page in self.root.rglob("*.html"):
            self.assertIn('content="noindex,nofollow"', page.read_text())
            self.assertIn("STAGING · aaaaaaaa", page.read_text())
        self.assertFalse((self.root / "ndv-public").exists())

    def test_preserves_production_bytes_and_studio_marker(self):
        staging.stamp(self.root, MAIN, HEAD)
        staging.preserve(self.root, MAIN, self.get)
        folder = self.root / "ndv-public"
        self.assertEqual((folder / "current.json").read_bytes(), self.raw)
        self.assertEqual((folder / (self.digest + ".tar")).read_bytes(), self.data)
        self.assertEqual((self.root / "revision.json").read_bytes(), self.marker)
        html = (self.root / "index.html").read_text()
        self.assertIn("STAGING · bbbbbbbb", html)
        with patch.object(staging.prod, "fetch", side_effect=[html.encode(), self.raw]):
            staging.readback(MAIN, HEAD)

    def test_remove_prototype_only(self):
        media = self.root / "media"
        media.mkdir()
        (self.root / "art0.webp").touch()
        (media / "art7-v1-preview.webp").touch()
        (media / "published.webp").touch()
        staging.stamp(self.root, MAIN, HEAD)
        self.assertFalse((self.root / "art0.webp").exists())
        self.assertFalse((media / "art7-v1-preview.webp").exists())
        self.assertTrue((media / "published.webp").exists())

    def test_reserved_path(self):
        (self.root / "ndv-public").mkdir()
        with self.assertRaises(ValueError):
            staging.stamp(self.root, MAIN, HEAD)

    def test_symlink(self):
        (self.root / "alias").symlink_to("index.html")
        with self.assertRaises(ValueError):
            staging.stamp(self.root, MAIN, HEAD)

    def test_stale_main(self):
        with self.assertRaises(ValueError):
            staging.preserve(self.root, HEAD, self.get)

    def test_changed_bytes(self):
        self.data = b"x" + self.data[1:]
        with self.assertRaises(ValueError):
            staging.preserve(self.root, MAIN, self.get)

    def test_mobile_drift(self):
        (self.root / "revision.json").write_bytes(b"{}")
        with self.assertRaises(ValueError):
            staging.preserve(self.root, MAIN, self.get)

    def test_desktop_drift(self):
        self.archive(b"catalog")
        (self.root / "desktop").mkdir()
        (self.root / "desktop/catalog.json").write_bytes(b"stale")
        with self.assertRaises(ValueError):
            staging.preserve(self.root, MAIN, self.get)

    def test_ref_injection(self):
        with self.assertRaises(ValueError):
            staging.stamp(self.root, MAIN, "<script>")

    def test_mismatched_readback(self):
        with patch.object(staging.prod, "fetch", side_effect=[HTML.encode(), self.raw] * 10), \
                patch.object(staging.time, "sleep"):
            with self.assertRaises(RuntimeError):
                staging.readback(MAIN, HEAD)


if __name__ == "__main__":
    unittest.main()
