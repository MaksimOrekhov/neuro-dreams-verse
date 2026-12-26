"""Read numeric counters for one disposable Compose slice only."""
import json
import re
import sys
from pathlib import Path

name = sys.argv[1]
assert re.fullmatch(r"ndv42[a-f0-9]{20}\.slice", name)
root = Path("/sys/fs/cgroup") / name
pids = set()
for file in root.glob("*/cgroup.procs"):
    try:
        pids.update(file.read_text().split())
    except FileNotFoundError:
        # A short-lived Compose run can exit between listing and opening.
        continue
fds = connections = rss = 0
seen = set()
for pid in pids:
    proc = Path("/proc") / pid
    try:
        fds += len(list((proc / "fd").iterdir()))
        rss += int((proc / "statm").read_text().split()[1]) * 4096
        ns = (proc / "ns/net").readlink()
        if ns not in seen:
            for file in ("tcp", "tcp6"):
                connections += sum(row.split()[3] == "01" for row in (proc / "net" / file).read_text().splitlines()[1:])
            seen.add(ns)
    except (OSError, IndexError):
        continue
cpu = dict(row.split() for row in (root / "cpu.stat").read_text().splitlines())
print(json.dumps(dict(processes=len(pids), fds=fds, connections=connections,
                      rssMiB=round(rss/1048576, 2), cpuUs=int(cpu["usage_usec"]),
                      memoryMiB=round(int((root / "memory.current").read_text())/1048576, 2))))
