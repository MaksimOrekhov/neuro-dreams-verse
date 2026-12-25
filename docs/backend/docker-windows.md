# Windows Docker acceptance guide

Use a clean checkout and a local Linux container engine. Windows Docker Desktop was unavailable on the review PC. Native Windows tests and Linux Docker results are separate in the [report](acceptance.md).

## Preflight in PowerShell

```powershell
git status --short
node --version
wsl --status
wsl --list --verbose
docker version
docker compose version
docker context show
docker info --format '{{.OSType}} {{.CgroupVersion}} {{.NCPU}} {{.MemTotal}}'
Get-PSDrive C,E -ErrorAction SilentlyContinue
docker system df
```

Use Node 22.22.0, Docker Compose v2 or newer with `up --wait`, Linux and cgroup v2. Check both the checkout disk and the Docker VM disk. Allow extra space for image layers, three browser engines, database WAL and temporary copies. A reasonable planning allowance is 15 GiB free in the VM, 4 logical CPUs and 6 GiB VM memory for the largest profile plus overhead. These are estimates. No local PostgreSQL, host npm install or host ports are required. The build downloads base images, locked npm dependencies and browser packages.

If Docker is absent, stop and obtain approval before installation or changes to virtualization. Review [Docker Desktop Windows requirements](https://docs.docker.com/desktop/setup/install/windows-install/) and licensing. A missing WSL distribution alone does not establish whether the machine supports virtualization. Never enable Windows features or modify firmware as a test fallback. Linux CI is an independent way to run the suite.

## One command from the repository root

```powershell
node scripts/acceptance.mjs
```

Expect a functional run, four pressure profiles and at least 30 minutes of stability traffic. Run `node scripts/acceptance.mjs functional` for the restart and recovery drill alone. Other selectors are `1x1`, `1x2`, `2x2`, `2x4` and `soak`. A nonzero exit means the selected run did not pass. Use only a trusted local socket with the default local builder. No production settings, keys or Studio exports belong here.

## Diagnose and recover

- If the engine is unreachable or reports Windows containers, check Desktop status and the active context. Do not select a remote daemon. A failed quota assertion indicates a different cgroup layout or unenforced limits. Do not use that run as a benchmark.
- For a failed build, check access to Docker Hub, Debian, npm and the Playwright CDN. Do not disable certificate checks. For an unhealthy service check `docker compose ls`, then `docker ps -a --filter label=com.docker.compose.project=PROJECT` with the exact generated name. Check health and OOM state via `docker inspect --format '{{.State.Status}} {{.State.OOMKilled}}' CONTAINER`. Avoid dumping environment variables, cookies, database statements or vault contents.
- For a stalled test, identify the last milestone in the log. During `DB_OFF` the database intentionally stops. Expect `DB_ON` and a successful readiness check. After a successful `resume` the driver removes the source volumes and boots a clean cluster. `Verified recover` and `RECOVERY37` follow the old-session rejection, fresh login, downloads and next publication.
- Normal completion and handled failures attempt scoped cleanup. After a hard interruption inspect `docker volume ls` and project labels. The name must match `ndv37-` followed by 20 lowercase hexadecimal characters. The external test vault must also carry `ndv.acceptance=PROJECT`. Only remove individual confirmed disposable resources after stopping that run. Never use global prune, remove unrelated volumes or reuse an abandoned vault. Repeat from scratch with a new project.
- The lab's synthetic credentials and proof are transient. For actual recovery use the [clean-host procedure](disaster-recovery.md), including verification, an isolated restore target and rollback to the preserved source pair. The acceptance command never operates on an existing backup.
