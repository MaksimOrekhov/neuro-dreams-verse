import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import publish as p

A, B = "a" * 40, "b" * 40


def release(sha=B, mode="full", extra=None):
    files = {"index.html": b'<link rel="canonical" href="https://ndverse.net/">',
             "sitemap.xml": b"https://ndverse.net/",
             "revision.json": json.dumps({"revision": sha}).encode()}
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w") as tar:
        for path, data in files.items():
            entry = tarfile.TarInfo("./" + path)
            entry.size = len(data)
            tar.addfile(entry, io.BytesIO(data))
        if extra:
            tar.addfile(extra)
    buf = stream.getvalue()
    return dict(revision=sha, run="10", attempt="1", mode=mode, count=3,
                bytes=len(buf), sha256=hashlib.sha256(buf).hexdigest()), buf


def github(d, bad=None, missing=None, wrong_name=False, latest=B):
    jobs = p.BASE if d["mode"] == "fast" else p.FULL
    rows = [dict(head_sha=d["revision"], event="push", head_branch="main",
                 head_repository={"full_name": p.REPO}, status="completed", run_attempt=1,
                 conclusion="failure" if job == bad else "success",
                 path=".github/workflows/" + job + ".yml", id=10 if job == "quality" else 11)
            for job in jobs if job != missing]
    label = "-".join(("ndv-static", d["revision"], "1", d["mode"], d["sha256"]))
    def get(path):
        if path.startswith("/actions/runs?"):
            return dict(workflow_runs=rows, total_count=len(rows))
        if path.startswith("/actions/runs/10/artifacts?"):
            return {"artifacts": [dict(name="unknown" if wrong_name else label, expired=False)]}
        if path == "/git/ref/heads/main":
            return {"object": {"sha": latest}}
        raise AssertionError(path)
    return get


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_full_and_neurostudio(self):
        for mode in ("full", "fast"):
            d, _ = release(mode=mode)
            self.assertTrue(p.cleared(d, github(d)))
            for workflow in p.BASE if mode == "fast" else p.FULL:
                self.assertFalse(p.cleared(d, github(d, bad=workflow)))
                self.assertFalse(p.cleared(d, github(d, missing=workflow)))
            self.assertFalse(p.cleared(d, github(d, wrong_name=True)))

    def test_alien_run(self):
        d, _ = release()
        for change in (dict(head_sha=A), dict(event="pull_request"), dict(head_branch="x"),
                       dict(head_repository={"full_name": "other/repo"}), dict(status="queued")):
            get = github(d)
            get("/actions/runs?")["workflow_runs"][0].update(change)
            self.assertFalse(p.cleared(d, get))

    def test_corruption_and_private_paths(self):
        archive = self.root / "archive"
        d, buf = release()
        archive.write_bytes(b"x" + buf[1:])
        with self.assertRaisesRegex(ValueError, "digest"):
            p.extract(archive, self.root, d)
        for i, path in enumerate(("../escape", "private/secret", "assets/original.webp", "brand/x.svg")):
            entry = tarfile.TarInfo(path)
            if path == "brand/x.svg":
                entry.type = tarfile.SYMTYPE
                entry.linkname = "/etc/passwd"
            d, buf = release(extra=entry)
            d["count"] += 1
            archive.write_bytes(buf)
            with self.assertRaisesRegex(ValueError, "static entry"):
                p.extract(archive, self.root / str(i), d)

    def test_rollback_and_interruption(self):
        for sha in [A, B]:
            (self.root / sha).mkdir()
        p.activate(self.root, A)
        with self.assertRaises(RuntimeError):
            p.activate(self.root, B, lambda sha: False)
        self.assertEqual(p.target(self.root, "current"), A)
        p.point(self.root, "current", B)
        with self.assertRaises(RuntimeError):
            p.sync(self.root)
        self.assertEqual(p.target(self.root, "current"), A)

    def test_probe_exception(self):
        for sha in [A, B]:
            (self.root / sha).mkdir()
        p.activate(self.root, A)
        with patch.object(p, "probe", side_effect=OSError), self.assertRaises(OSError):
            p.activate(self.root, B)
        self.assertEqual(p.target(self.root, "current"), A)

    def test_update_from_pages(self):
        def run(rev, mode, latest):
            d, buf = release(rev, mode)
            def fetch(url, limit):
                return buf if url.endswith(".tar") else json.dumps(d).encode()
            with patch.object(p, "fetch", fetch), patch.object(p, "github", github(d, latest=latest)), \
                 patch.object(p, "probe", lambda sha: True):
                p.sync(self.root, rev == A)
        run(A, "full", A)
        with self.assertRaisesRegex(ValueError, "superseded"):
            run(B, "fast", A)
        self.assertEqual(p.target(self.root, "current"), A)
        run(B, "fast", B)
        self.assertEqual(p.target(self.root, "current"), B)
        self.assertEqual(p.target(self.root, "previous"), A)


class DesktopPublication(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        digest = hashlib.sha256(b"png").hexdigest()
        self.file = dict(path=f"media/{digest}.png", bytes=3, sha256=digest)
        self.work = dict(thumb=self.file, preview=self.file,
                         downloads=dict(qhd=self.file, fullHd=self.file))
        self.edition = dict(version=1, orientation="desktop", works=[self.work])
        self.catalog = self.root / "desktop/catalog.json"
        self.png = self.catalog.parent / self.file["path"]

    def write(self):
        self.png.parent.mkdir(parents=True, exist_ok=True)
        self.png.write_bytes(b"png")
        self.catalog.write_text(json.dumps(dict(schemaVersion=1, editions=[self.edition])))

    def test_optional_and_shared_media(self):
        self.assertEqual(p.desktop_files(self.root), {})
        self.write()
        self.assertEqual(set(p.desktop_files(self.root)), {self.catalog, self.png})
        self.catalog.write_text('{"schemaVersion":1,"editions":[]}')
        with self.assertRaisesRegex(ValueError, "unlisted"):
            p.desktop_files(self.root)
        self.png.unlink()
        self.assertEqual(set(p.desktop_files(self.root)), {self.catalog})

    def test_missing_and_tampered(self):
        self.write()
        self.png.write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "digest"):
            p.desktop_files(self.root)
        self.png.unlink()
        with self.assertRaisesRegex(ValueError, "missing"):
            p.desktop_files(self.root)

    def test_premium_publication_only(self):
        self.edition["version"] = 2
        self.write()
        with self.assertRaisesRegex(ValueError, "unpublished"):
            p.desktop_files(self.root)
        self.edition["publication"] = "desktop.premiumQhd.publish.v1"
        self.write()
        self.assertEqual(len(p.desktop_files(self.root)), 2)
        self.work["proof"] = {}
        self.write()
        with self.assertRaisesRegex(ValueError, "private"):
            p.desktop_files(self.root)
