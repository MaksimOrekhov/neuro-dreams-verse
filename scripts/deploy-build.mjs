import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { planGallery } from "./production-catalog.mjs";
import history from "../app/src/content/published.json" with { type: "json" };
import {
  engine,
  validSHA,
  roles,
  inspect,
  discard,
  staticTree,
  configVersion,
  fingerprint,
  pack,
  journal,
} from "./deploy-release.mjs";
export async function seal(docker, dir, release, required) {
  release.site = await staticTree(docker, release.images.web.ref, required);
  await pack(docker, dir, release, roles);
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const {
    GITHUB_SHA: sha,
    GITHUB_RUN_ID: build,
    GITHUB_RUN_ATTEMPT: attempt,
  } = process.env;
  assert.ok(validSHA(sha) && /^\d+$/.test(build) && /^\d+$/.test(attempt));
  const id = "ndv42-" + randomBytes(10).toString("hex");
  const dir = ".local/release";
  await mkdir(dir, { recursive: true });
  const docker = await engine({ NDV_TAG: sha, NDV_SECRET_DIR: "/nonexistent" });
  const started = performance.now();
  await docker(
    [
      "compose",
      "--env-file",
      "scripts/acceptance.env",
      "-p",
      id,
      "-f",
      "compose.production.yaml",
      "-f",
      "compose.edge.yaml",
      "--profile",
      "maintenance",
      "build",
    ],
    discard,
  );
  const buildMs = Math.round(performance.now() - started);
  const images = {};
  for (const role of roles)
    images[role] = await inspect(docker, id + "-" + role + ":" + sha);
  const gallery = planGallery(history);

  const migrations = await journal();
  const run = (role, cmd) =>
    docker([
      "run",
      "--rm",
      "--network",
      "none",
      "--entrypoint",
      "sh",
      images[role].ref,
      "-ec",
      cmd,
    ]);
  const api = await run(
    "api",
    "(node -v && cat /etc/os-release /var/lib/dpkg/status && find dist drizzle package-lock.json -type f -exec sha256sum {} + | LC_ALL=C sort) | sha256sum",
  );
  const revision = JSON.parse(await run("web", "cat /srv/revision.json"));
  assert.equal(revision.revision, sha);
  const publication = fingerprint([gallery.editions, revision.releases]);
  const manifest = {
    format: 2,
    sha,
    build,
    attempt,
    created: new Date().toISOString(),
    buildMs,
    images,
    migrations,
    schema: {
      postgres: 17,
      minimum: migrations.length,
      maximum: migrations.length,
    },
    api: fingerprint(api),
    edge: fingerprint(
      await run(
        "edge",
        "sha256sum /usr/local/bin/ndv-edge /etc/caddy/Caddyfile /etc/alpine-release /etc/ssl/certs/ca-certificates.crt",
      ),
    ),
    config: await configVersion(),
    publication,
    rollback: {
      requires: ["config", "publication", "migrations", "mediaUUID"],
      database: false,
    },
    previous: null,
  };
  await seal(docker, dir, manifest, gallery.required);
  console.log(
    "NDV42_BUILD",
    JSON.stringify({
      sha,
      build,
      buildMs,
      archive: manifest.archive,
      site: manifest.site.sha256,
    }),
  );
}
