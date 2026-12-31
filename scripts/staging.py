"""Assemble Pages without changing the production payload or Studio receipts."""
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import json
import re
import sys
import tarfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "production/public-site"))
import publish as prod


def stamp(root, main, head):
    prod.require(prod.SHA.fullmatch(main) and prod.SHA.fullmatch(head), "invalid ref")
    prod.require(json.loads((root / "revision.json").read_bytes())["revision"] == main,
                 "wrong catalog revision")
    for item in root.rglob("*"):
        prod.require(not item.is_symlink() and (item.is_file() or item.is_dir())
                     and not item.name.startswith("."), "unsafe Pages tree")
    prod.require(not (root / "ndv-public").exists(), "reserved delivery path")
    prod.require((root / "index.html").is_file(), "missing entry point")
    # The legacy design fixtures are needed by local tests only.
    for i in range(8):
        (root / f"art{i}.webp").unlink(missing_ok=True)
        for size in ("thumb", "preview"):
            (root / "media" / f"art{i}-v1-{size}.webp").unlink(missing_ok=True)
    when = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    label = f"STAGING · {head[:8]} · {when}"
    badge = ('<aside style="position:fixed;bottom:env(safe-area-inset-bottom,0);'
             'left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;'
             'white-space:nowrap;border-radius:6px 6px 0 0;background:#191428e6;'
             'color:#e1caff;font:10px/15px monospace;padding:0 6px">'
             + label + '</aside>')
    meta = '<meta name="robots" content="noindex,nofollow"><meta name="ndv-staging" content="' + head + '">'
    for path in root.rglob("*.html"):
        html = path.read_text(encoding="utf-8")
        prod.require("</head>" in html and "</body>" in html and "ndv-staging" not in html,
                     "unexpected document")
        html = re.sub(r'<meta\s+name=["\x27]robots["\x27][^>]*>', '', html, flags=re.I)
        path.write_text(html.replace("</head>", meta + "</head>", 1)
                        .replace("</body>", badge + "</body>", 1), encoding="utf-8")


def preserve(root, main, get=prod.fetch):
    # The source and filenames are fixed by main. Never use a develop-supplied URL.
    raw = get(prod.PAGES + "current.json?t=" + str(time.time_ns()), 4096)
    d = prod.descriptor(raw)
    prod.require(d["revision"] == main, "Pages has not published this main yet")
    name = d["sha256"] + ".tar"
    data = get(prod.PAGES + name, d["bytes"])
    prod.require(len(data) == d["bytes"] and hashlib.sha256(data).hexdigest() == d["sha256"],
                 "production archive changed")
    delivery = root / "ndv-public"
    delivery.mkdir()
    archive = delivery / name
    archive.write_bytes(data)
    # Catalog receipts are read by NeuroStudio on the Pages origin.
    with tarfile.open(archive, "r:") as tar:
        for path in ("revision.json", "desktop/catalog.json"):
            members = [m for m in tar if m.name.removeprefix("./") == path]
            local = root / path
            if path == "desktop/catalog.json" and not members and not local.exists():
                continue
            prod.require(len(members) == 1 and members[0].isfile()
                         and tar.extractfile(members[0]).read() == local.read_bytes(),
                         "catalog differs from production")
    (delivery / "current.json").write_bytes(raw)


def readback(main, head):
    base = prod.PAGES.removesuffix("ndv-public/")
    for _ in range(10):
        suffix = "?stage=" + str(time.time_ns())
        html = prod.fetch(base + suffix).decode()
        raw = prod.fetch(prod.PAGES + "current.json" + suffix, 4096)
        if (f'name="ndv-staging" content="{head}"' in html
                and f'name="ndv-revision" content="{main}"' in html
                and 'content="noindex,nofollow"' in html
                and prod.descriptor(raw)["revision"] == main):
            return
        time.sleep(5)
    raise RuntimeError("Published staging or production revision mismatch")


if __name__ == "__main__":
    action, base, revision = sys.argv[1:]
    if action == "readback":
        readback(base, revision)
    else:
        prod.require(action in ("fallback", "compose"), "unknown action")
        site = Path(sys.argv[0]).resolve().parents[1] / "app/dist"
        stamp(site, base, revision)
        if action == "compose":
            preserve(site, base)
