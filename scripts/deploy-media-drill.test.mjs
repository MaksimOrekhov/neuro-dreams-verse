import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { rehearseMedia, verifyMedia } from "./deploy-media-drill.mjs";

test("migration copies more than 32 MiB outside tmpfs and detects damaged restores", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "ndv-media-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "media");
  const scratch = join(root, "scratch");
  await mkdir(join(source, "nested"), { recursive: true });
  await mkdir(scratch);
  await writeFile(join(source, ".ndv-media"), "id");
  await writeFile(
    join(source, "nested", "large file"),
    Buffer.alloc(33 * 1024 ** 2, 42),
  );
  const shell = (script) =>
    execFileSync("sh", ["-ec", script, "media-drill", source, scratch]);
  await rehearseMedia((...args) => {
    assert.deepEqual(args.slice(0, 6), [
      "--volume",
      "/home/node",
      "--entrypoint",
      "sh",
      "maintenance",
      "-ec",
    ]);
    assert.deepEqual(args.slice(7), [
      "media-drill",
      "/data/media",
      "/home/node",
    ]);
    shell(args[6]);
  });
  const marker = join(scratch, "restore", ".ndv-media");
  await writeFile(marker, "xx");
  assert.throws(() => shell(verifyMedia));
  await rm(marker);
  assert.throws(() => shell(verifyMedia));
  await writeFile(marker, "id");
  await writeFile(join(scratch, "restore", "extra"), "");
  assert.throws(() => shell(verifyMedia));
});
