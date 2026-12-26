import assert from "node:assert/strict";
import { writeFileSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { seal } from "./deploy-build.mjs";
import { unpack } from "./deploy-live.mjs";
import {
  sha,
  inspect,
  discard,
  verifyArchive,
  checkImages,
} from "./deploy-release.mjs";
import { hydrate } from "./deploy-index.mjs";
import { command } from "./production-command.mjs";

// Exercise the complete static inventory without inventing public releases or touching real media.
// Each synthetic work carries five metadata modules for its five production paths.
export async function scale({
  dir,
  id,
  docker,
  base,
  gallery,
  initial,
  op,
  active,
  diagnostic,
  confirm,
}) {
  await mkdir(".local/metrics", { recursive: true });
  await verifyArchive(initial.path, base);
  await docker(["image", "load", "-i", initial.path], discard);
  await checkImages(docker, base);
  const results = [];
  for (const n of [0, 10, 100, 1000, 2000, 5000, 10000]) {
    const tmp = await mkdtemp(dir + "/incoming-");
    const usage = process.resourceUsage();
    const peak = { rss: 0, heap: 0, external: 0, descriptors: 0 };
    function poll() {
      const { rss, heapUsed, external } = process.memoryUsage();
      for (const [k, v] of Object.entries({
        rss,
        heap: heapUsed,
        external,
        descriptors: readdirSync("/proc/self/fd").length,
      }))
        peak[k] = Math.max(peak[k], v);
    }
    const timer = setInterval(poll, 50);
    try {
      const start = performance.now();
      const m = structuredClone(base);
      const revision = n ? sha(base.sha + "scale" + n).slice(0, 40) : base.sha;
      if (n) {
        const assets = tmp + "/assets";
        await mkdir(assets);
        for (let i = 0; i < n; i++) {
          const slug = "synthetic-wallpaper-" + i;
          const paths = [
            "wallpapers/" + slug + "/index.html",
            "social/wallpapers-" + slug + "-1234567890123456.jpg",
            ...["thumb", "preview", "download"].map(
              (k) => "releases/collection/" + slug + "-v1-" + k + ".webp",
            ),
          ];
          for (const [j, key] of paths.entries()) {
            const content =
              "export default " +
              JSON.stringify({ slug, key, sha256: sha(key) }) +
              ";";
            writeFileSync(
              assets +
                "/metadata-" +
                slug +
                "-variant-" +
                j +
                "-" +
                sha(content).slice(0, 8) +
                ".js",
              content,
            );
          }
          if (i % 500 === 0) poll();
        }
        const ref = id + "-web:" + revision;
        await writeFile(
          tmp + "/Dockerfile",
          "FROM " +
            base.images.web.ref +
            "\nUSER root\nRUN cd /srv && find . -name index.html -exec sed -i 's/" +
            base.sha +
            "/" +
            revision +
            "/g' {} + && sed -i 's/" +
            base.sha +
            "/" +
            revision +
            "/g' revision.json\nCOPY assets/ /srv/assets/\nUSER nginx\n",
        );
        await docker(["build", "-t", ref, tmp], discard);
        m.images.web = await inspect(docker, ref);
        m.sha = revision;
      }
      const mark = performance.now();
      await seal(docker, tmp, m, gallery.required);
      const createMs = performance.now() - mark - m.packMs - m.serializeMs;
      poll();
      await command(
        "zip",
        [
          "-q",
          "-0",
          "bundle.zip",
          "release.json",
          "images.tar.gz",
          "site.index",
        ],
        { cwd: tmp },
      );
      const target = tmp + "/extract";
      await mkdir(target);
      const t = performance.now();
      const { release, path } = await unpack(
        tmp + "/bundle.zip",
        target,
        revision,
        base.build,
      );
      const readMs = performance.now() - t;
      const metrics = {};
      const req = {
        ...initial,
        target: revision,
        expected: n ? base.sha : null,
        release,
        path,
        metrics,
      };
      const publish = performance.now();
      await op(req);
      const deploymentMs = performance.now() - publish;
      await confirm("scale " + n);
      const verify = async () => {
        await hydrate(dir, await active());
        await verifyArchive(path, release);
      };
      const a = performance.now();
      await verify();
      const b = performance.now();
      await verify();
      const c = performance.now();
      const stateBytes = (await stat(dir + "/state.json")).size;
      assert.ok(stateBytes < 256 * 1024);
      const status = await diagnostic();
      assert.ok(status.site && status.media && status.api);
      if (n) {
        assert.ok(status.rollback);
        await op({ mode: "rollback", expected: revision, target: base.sha });
        await confirm("scale rollback " + n);
      }
      poll();
      const after = process.resourceUsage();
      const row = {
        n: n || gallery.works.length,
        kind: n ? "synthetic" : "public",
        files: m.site.count,
        manifestBytes: (await stat(tmp + "/release.json")).size,
        indexBytes: m.site.bytes,
        stateBytes,
        createMs: +createMs.toFixed(2),
        serializeMs: m.serializeMs,
        readMs: Math.round(readMs),
        verifyMs: Math.round(b - a),
        recheckMs: Math.round(c - b),
        deploymentMs: Math.round(deploymentMs),
        loadMs: metrics.loadMs,
        totalMs: Math.round(performance.now() - start),
        ...peak,
        cpuMs: Math.round(
          (after.userCPUTime +
            after.systemCPUTime -
            usage.userCPUTime -
            usage.systemCPUTime) /
            1000,
        ),
        fsRead: after.fsRead - usage.fsRead,
        fsWrite: after.fsWrite - usage.fsWrite,
      };
      results.push(row);
      console.log("SCALE", JSON.stringify(row));
      await writeFile(".local/metrics/scale.json", JSON.stringify(results));
    } finally {
      clearInterval(timer);
      await rm(tmp, { recursive: true, force: true });
    }
  }
}
