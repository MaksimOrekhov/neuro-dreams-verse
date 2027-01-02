"""Static-only deployment for ndverse.net. No GitHub secret or privileged daemon."""
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import socket
import ssl
import sys
import tarfile
import tempfile
import time
import urllib.request

REPO = "MaksimOrekhov/neuro-dreams-verse"
API = "https://api.github.com/repos/" + REPO
PAGES = "https://maksimorekhov.github.io/neuro-dreams-verse/ndv-public/"
STATE = Path("/var/lib/ndv-public")
DOMAIN = "ndverse.net"
LIMIT = 256 * 1024 * 1024
BASE = {"quality", "backend"}
FULL = BASE | {"deployment", "local-stack", "acceptance", "production", "edge"}
SHA = re.compile("[0-9a-f]{40}")
PATH = re.compile(
    r"(?:index\.html|revision\.json|robots\.txt|sitemap\.xml|"
    r"desktop/(?:catalog\.json|media/[a-f0-9]{64}\.png)|"
    r"notices\.txt|devices\.json|moonlit-valley\.webp|brand/[a-z-]+\.(?:svg|png)|"
    r"(?:collections|wallpapers)/[a-z0-9-]+/index\.html|assets/licenses\.md|"
    r"assets/[\w.-]+-[\w-]{8}\.(?:js|css|woff2)|assets/ndv-[a-z0-9-]+-[\w-]{8}\.webp|"
    r"releases/[a-z0-9-]+/[a-z0-9-]+-v[1-9][0-9]*-(?:thumb|preview|download)\.webp|"
    r"social/[a-z0-9-]+-[a-f0-9]{16}\.jpg)", re.ASCII
)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def fetch(url, limit=4 * 1024 * 1024):
    req = urllib.request.Request(url, headers={"User-Agent": "NDV-public-site",
                                               "Cache-Control": "no-cache"})
    with urllib.request.urlopen(req, timeout=45) as response:
        require(response.status == 200 and response.url == url, "unexpected response")
        data = response.read(limit + 1)
        require(0 < len(data) <= limit, "unexpected length")
        return data


def github(path):
    return json.loads(fetch(API + path))


def descriptor(data):
    d = json.loads(data)
    require(SHA.fullmatch(d["revision"]) and re.fullmatch("[a-f0-9]{64}", d["sha256"])
            and d["mode"] in ("fast", "full")
            and all(re.fullmatch("[1-9][0-9]{0,20}", d[k]) for k in ("run", "attempt"))
            and type(d["bytes"]) is int and 0 < d["bytes"] <= LIMIT
            and type(d["count"]) is int and 0 < d["count"] <= 100000, "bad release metadata")
    return d


def cleared(d, get=None):
    get = get or github
    sha = d["revision"]
    result = get("/actions/runs?event=push&branch=main&per_page=100&head_sha=" + sha)
    require(result["total_count"] == len(result["workflow_runs"]), "ambiguous run list")
    need = BASE if d["mode"] == "fast" else FULL
    runs = {}
    for run in result["workflow_runs"]:
        if (run["event"] != "push" or run["head_sha"] != sha or run["head_branch"] != "main"
                or run["head_repository"]["full_name"] != REPO):
            continue
        name = run["path"].removeprefix(".github/workflows/").removesuffix(".yml")
        if name in FULL and run["path"] == ".github/workflows/" + name + ".yml":
            if name not in runs or runs[name]["id"] < run["id"]:
                runs[name] = run
    if not need.issubset(runs) or any(
        r["status"] != "completed" or r["conclusion"] != "success" for r in runs.values()
    ):
        return False
    if str(runs["quality"]["id"]) != d["run"] or int(d["attempt"]) > runs["quality"]["run_attempt"]:
        return False
    # The digest is independently published by the successful Actions run.
    label = "-".join(("ndv-static", sha, d["attempt"], d["mode"], d["sha256"]))
    artifacts = get("/actions/runs/" + d["run"] + "/artifacts?name=" + label)
    return any(a["name"] == label and not a["expired"] for a in artifacts["artifacts"])


def desktop_files(root):
    folder = root / "desktop"
    if not folder.exists():
        return {}
    catalog = folder / "catalog.json"
    snapshot = json.loads(catalog.read_bytes())
    require(snapshot["schemaVersion"] == 1 and isinstance(snapshot["editions"], list),
            "invalid Desktop catalog")
    files = {catalog: hashlib.sha256(catalog.read_bytes()).hexdigest()}
    for edition in snapshot["editions"]:
        require(edition["version"] in (1, 2) and edition["orientation"] == "desktop",
                "invalid Desktop edition")
        if edition["version"] == 2:
            require(edition.get("publication") == "desktop.premiumQhd.publish.v1",
                    "unpublished Desktop edition")
        for work in edition["works"]:
            require("proof" not in work, "private Desktop evidence")
            downloads = work["downloads"]
            require({"qhd", "fullHd"} <= downloads.keys() <= {"qhd", "fullHd", "uhd"},
                    "invalid Desktop downloads")
            for item in (work["thumb"], work["preview"], *downloads.values()):
                digest = item["sha256"]
                require(re.fullmatch("[a-f0-9]{64}", digest)
                        and item["path"] == f"media/{digest}.png", "invalid Desktop path")
                path = folder / item["path"]
                require(path.is_file() and path.stat().st_size == item["bytes"],
                        "missing or truncated Desktop media")
                if path not in files:
                    with path.open("rb") as stream:
                        require(hashlib.file_digest(stream, "sha256").hexdigest() == digest,
                                "Desktop digest mismatch")
                    files[path] = digest
    require({p for p in folder.rglob("*") if p.is_file()} == files.keys(),
            "unlisted Desktop file")
    return files


def extract(archive, root, d):
    require(archive.stat().st_size == d["bytes"], "archive length")
    with archive.open("rb") as stream:
        require(hashlib.file_digest(stream, "sha256").hexdigest() == d["sha256"], "archive digest")
    count = size = 0
    with tarfile.open(archive, "r:") as tar:
        for member in tar:
            if member.isdir():
                continue
            path = member.name.removeprefix("./")
            size += member.size
            count += 1
            require(PATH.fullmatch(path) and member.type in (tarfile.REGTYPE, tarfile.AREGTYPE)
                    and member.sparse is None and 0 <= size <= LIMIT and count <= d["count"],
                    "unexpected static entry")
            target = root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as src, target.open("xb") as dst:
                shutil.copyfileobj(src, dst)
            require(target.stat().st_size == member.size, "short entry")
    require(count == d["count"], "missing entries")
    desktop_files(root)
    require(json.loads((root / "revision.json").read_bytes())["revision"] == d["revision"],
            "revision mismatch")
    require('rel="canonical" href="https://ndverse.net/"' in (root / "index.html").read_text()
            and "https://ndverse.net/" in (root / "sitemap.xml").read_text(), "wrong origin")


def target(root, name):
    link = root / name
    if not link.is_symlink():
        return None
    value = os.readlink(link)
    require(SHA.fullmatch(value) and (root / value).is_dir(), "invalid site link")
    return value


def point(root, name, sha):
    require(SHA.fullmatch(sha) and (root / sha).is_dir(), "unknown release")
    tmp = root / ("." + name)
    tmp.unlink(missing_ok=True)
    tmp.symlink_to(sha)
    os.replace(tmp, root / name)


def check_desktop_https(root):
    files = desktop_files(root)
    if not files:
        return
    context = ssl.create_default_context()
    # Check the public manifest and one actual PNG through the local TLS edge.
    # All media hashes have already been checked before switching symlinks.
    for path in list(files)[:2]:
        with socket.create_connection(("127.0.0.1", 443), timeout=6) as sock:
            with context.wrap_socket(sock, server_hostname=DOMAIN) as tls:
                uri = "/" + path.relative_to(root).as_posix()
                tls.sendall(f"GET {uri} HTTP/1.1\r\nHost: {DOMAIN}\r\nConnection: close\r\n\r\n".encode())
                response = http.client.HTTPResponse(tls)
                response.begin()
                if response.status != 200 or hashlib.sha256(response.read(path.stat().st_size + 1)).hexdigest() != files[path]:
                    raise ValueError("Desktop HTTPS mismatch")


def probe(sha):
    # Connect to the local public listener with real TLS trust and domain SNI.
    for _ in range(3):
        try:
            with socket.create_connection(("127.0.0.1", 443), timeout=6) as sock:
                with ssl.create_default_context().wrap_socket(sock, server_hostname=DOMAIN) as tls:
                    tls.sendall(b"GET /revision.json HTTP/1.1\r\nHost: ndverse.net\r\nConnection: close\r\n\r\n")
                    response = http.client.HTTPResponse(tls)
                    response.begin()
                    if response.status == 200 and json.load(response)["revision"] == sha:
                        check_desktop_https(STATE / sha)
                        return True
        except (OSError, ValueError, http.client.HTTPException, KeyError):
            pass
        time.sleep(2)
    return False


def activate(root, sha, check=None):
    check = check or probe
    old = target(root, "current")
    if old == sha:
        return
    if old:
        point(root, "previous", old)
        point(root, "pending", sha)
    point(root, "current", sha)
    if old:
        try:
            if not check(sha):
                raise RuntimeError("HTTPS verification failed, restored previous site")
            (root / "pending").unlink()
        except BaseException:
            point(root, "current", old)
            raise
    print("Selected", sha, flush=True)


def sync(root, bootstrap=False):
    old = target(root, "current")
    if target(root, "pending"):
        point(root, "current", target(root, "previous"))
        raise RuntimeError("Recovered interrupted deployment. Review pending before resuming.")
    require(bootstrap == (old is None), "wrong initial state")
    d = descriptor(fetch(PAGES + "current.json?t=" + str(int(time.time()) // 120), 4096))
    sha = d["revision"]
    if old == sha:
        return
    if not cleared(d):
        print("Awaiting successful checks", sha)
        return
    if shutil.disk_usage(root).free < 2 * d["bytes"] + 256 * 1024 * 1024:
        raise RuntimeError("insufficient free space")
    with tempfile.TemporaryDirectory(dir=root, prefix=".incoming-") as tmp:
        archive = Path(tmp) / "site.tar"
        site = Path(tmp) / "site"
        site.mkdir()
        archive.write_bytes(fetch(PAGES + d["sha256"] + ".tar", d["bytes"]))
        extract(archive, site, d)
        require(github("/git/ref/heads/main")["object"]["sha"] == sha, "superseded release")
        # Never overwrite a release still used by either nginx root.
        if (root / sha).exists():
            require(sha != target(root, "previous"), "use manual rollback")
            shutil.rmtree(root / sha)
        site.rename(root / sha)
        activate(root, sha)
    for child in root.iterdir():
        if SHA.fullmatch(child.name) and child.name not in (sha, old) and child.is_dir():
            shutil.rmtree(child)


def main():
    if sys.argv[1:2] == ["check-bundle"]:
        src = Path(sys.argv[2])
        d = descriptor((src / "current.json").read_bytes())
        with tempfile.TemporaryDirectory() as tmp:
            extract(src / (d["sha256"] + ".tar"), Path(tmp), d)
        print("Verified", d["count"], "public files for", d["revision"])
        return
    os.umask(0o022)
    with (STATE / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        mode, = sys.argv[1:]
        if mode == "rollback":
            old, prior = target(STATE, "current"), target(STATE, "previous")
            require(prior and old and not target(STATE, "pending"), "no safe rollback")
            activate(STATE, prior)
        else:
            require(mode in ("sync", "bootstrap"), "unknown mode")
            sync(STATE, mode == "bootstrap")
            require(target(STATE, "current"), "no approved release")


if __name__ == "__main__":
    main()
