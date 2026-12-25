// Run from app immediately after the static build. Reject unaccounted public files.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { live } from "../app/src/content/live.ts";
import { publicEditions } from "../app/src/content/publicCatalog.ts";
import history from "../app/src/content/published.json" with { type: "json" };
import { receipt } from "../app/scripts/receipt.ts";

const copies = new Set(["logo.svg", "notices.txt", "moonlit-valley.webp"]);
for (const work of live.works)
  for (const variant of Object.values(work.variants))
    copies.add(variant.url.replace(/^\.\//, ""));
const generated = new Set([
  "index.html",
  "audit/index.html",
  "design-system/index.html",
  "revision.json",
  "assets/licenses.md",
]);
async function scan(dir = "") {
  for (const entry of await readdir(join("dist", dir), {
    withFileTypes: true,
  })) {
    const file = dir + entry.name;
    if (entry.isDirectory()) {
      assert.match(
        file,
        /^(assets|audit|design-system|media|releases(?:\/[a-z0-9-]+)?)$/,
      );
      await scan(file + "/");
      continue;
    }
    assert.ok(entry.isFile(), file);
    const bytes = await readFile(join("dist", file));
    if (copies.delete(file)) {
      assert.ok(bytes.equals(await readFile(join("public", file))), file);
      continue;
    }
    if (!generated.delete(file))
      assert.match(file, /^assets\/[\w.-]+-[\w-]{8}\.(css|js|woff2)$/);
    assert.ok(
      !/\/api\/v1|ndv\.public|APPROVE-TEST-|Blue Finch|ndv_ci|PGPASSWORD|postgres(?:ql)?:\/\/|BEGIN [\w ]*PRIVATE KEY|github_pat_|ghp_[A-Za-z0-9]{36}|NDV_PRIVATE_CANARY/.test(
        bytes.toString(),
      ),
      "Unexpected private or API marker in " + file,
    );
  }
}
await scan();
assert.equal(copies.size + generated.size, 0);
assert.deepEqual(JSON.parse(await readFile("dist/revision.json", "utf8")), {
  revision: process.env.GITHUB_SHA || "local",
  releases: publicEditions(history).map((e) => receipt(e, "public")),
});
console.log(
  "Verified static asset inventory, public receipts and private markers",
);
